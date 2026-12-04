#!/usr/bin/env bash
# Called only by the root controller, with root-owned Git files and a verified live identity.
set -Eeuo pipefail
[[ "$(id -u)" == 0 && $# -ge 2 ]]
mode="$2"
case "$mode" in
  preflight|apply|same-capacity-basis) [[ $# == 2 ]];;
  capacity-plan) [[ $# == 3 && "$3" =~ ^(backup|stop)$ ]];;
  *) exit 64;;
esac
tool_root="$(cd "$(dirname "$0")/../.." && pwd -P)"
snapshot="$(realpath "$1")"
[[ "$snapshot" == /tmp/dx-acceptance-source.* && "$(stat -c %U "$snapshot")" == root ]]
readarray -t tools < <(python3 - <<'PY'
import os,pathlib,shutil,stat
p=pathlib.Path('/opt/dx-rework-acceptance/shared/deploy.env')
config={}
for line in p.read_text().splitlines():
    if line and not line.startswith('#') and '=' in line:
        key,value=line.split('=',1);config[key]=value
node=config.get('DX_REWORK_NODE_BIN','')
pg=config.get('DX_REWORK_PG_BIN_DIR','')
psql=str(pathlib.Path(pg)/'psql') if pg else shutil.which('psql')
for value in (node,psql):
    if not value or not pathlib.Path(value).is_absolute(): raise SystemExit('Approved maintenance tool unavailable')
    path=pathlib.Path(value).resolve(strict=True)
    for part in (path,*path.parents):
        info=part.stat()
        if info.st_uid!=0 or info.st_mode & 0o022: raise SystemExit('Maintenance tool is not root controlled')
    if not path.is_file() or not os.access(path,os.X_OK): raise SystemExit('Maintenance tool is not executable')
    print(path)
PY
)
[[ "${#tools[@]}" == 2 ]]
node="${tools[0]}"; psql="${tools[1]}"
[[ "$("$node" -p 'process.versions.node.split(".")[0]')" == 22 ]]
[[ "$("$psql" --version)" == *PostgreSQL* ]]
metadata="$snapshot/.acceptance-preflight"
policy="$tool_root/scripts/deploy/acceptance-update-policy.mjs"
case "$mode" in
  capacity-plan) exec "$node" "$policy" capacity-plan "$metadata/storage-$3.json" "$snapshot";;
  same-capacity-basis) exec "$node" "$policy" same-capacity-basis "$metadata/migration-backup.json" "$metadata/migration-stop.json";;
esac
identity="$snapshot/acceptance-identity.json"
port="$(python3 - "$identity" <<'PY'
import json,sys
data=json.load(open(sys.argv[1]))
if data.get('database')!='dx_rework_acceptance' or type(data.get('port')) is not int or not 1<=data['port']<=65535: raise SystemExit('Invalid Acceptance identity')
print(data['port'])
PY
)"
history="$snapshot/maintenance-history.json"
install -o postgres -g postgres -m 0600 /dev/null "$history"
budget=()
if [[ "$mode" == apply ]]; then
  pinned="$snapshot/.acceptance-preflight/migration-stop.json"
  [[ -f "$pinned" && ! -L "$pinned" && "$(stat -c %U "$pinned")" == root ]]
  mode_num="$(stat -c %a "$pinned")"
  (( (8#$mode_num & 8#022) == 0 ))
  budget=("$pinned")
fi
python3 "$tool_root/scripts/deploy/prepare-acceptance-migration.py" "$snapshot" "$identity" "$node" "$history" "$snapshot/maintenance.sql" "$mode" "$tool_root" "${budget[@]}"
chmod 0644 "$snapshot/maintenance.sql"
# Existing local peer-authenticated maintenance route; never use a default port.
# The session immediately drops database superuser authority to the fixed owner.
runuser -u postgres -- env -i PATH=/usr/bin:/bin "$psql" -X --port="$port" --dbname=dx_rework_acceptance --file="$snapshot/maintenance.sql"
