#!/bin/bash
# The recovery244 installation has its own service, application tree and ledger.
# Pin this tool independently. Only the pinned, hash-verified installer may replace this entry.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $UID == 0 && $# == 2 && ( $1 == update || $1 == diagnose || $1 == install ) && $2 =~ ^[0-9a-f]{40}$ ]] || exit 64
mode=$1
B=$2
cd /
U=dx-acceptance-recovery244.service
R=/opt/dx-rework-acceptance/recovery244
H=staging-api.dxerp.org.cn
entry=/usr/local/bin/dx-acceptance-244
store=/usr/local/lib/dx-acceptance-244
baseline=b02d6dfb800bc6d90462b99c29b7dfbe5142a85d
branch=unified-p-release-recovery-20261214
remote=git@github.com:lizhonghao31-crypto/dx-rework.git
[[ -d $store && $(realpath "$store") == "$store" && $(stat -c '%u:%a' "$store") == 0:700 ]]
[[ -f $entry && $(realpath "$entry") == "$entry" && $(stat -c '%u:%a:%h' "$entry") == 0:700:1 ]]
[[ $(realpath "$R") == "$R" && $(stat -c %U "$R") == dxacceptance ]]
[[ -f /opt/dx-rework/locks/release.lock && ! -L /opt/dx-rework/locks/release.lock ]] || { echo 'STOP missing release lock';exit 1; }
[[ ! -L /run/lock/dx-acceptance-update.lock && ! -L /run/dx-acceptance-recovery244.lock ]]
exec 7</opt/dx-rework/locks/release.lock
exec 8>>/run/lock/dx-acceptance-update.lock
exec 9>>/run/dx-acceptance-recovery244.lock
for fd in 7 8 9; do flock -n "$fd" || { echo 'STOP busy';exit 1; };done
phase=preflight
dirty=0
bak=
build=
repository=
next_hash=
stamp=$(date -u +%FT%TZ)
# The worker runs under the original test account, never the Git or root identity.
work(){
 local worker
 worker=$(cat <<'PY'
"""Run with the site UID. Check the installation before touching any application file."""

import os
import sys
import stat
import subprocess as sp
import hashlib
import tempfile
import shutil
import re
from pathlib import Path as P

act, v, b, r, A, B, build, stamp, want, next_hash = sys.argv[1:]
if not __debug__:
    sys.exit("checks required")
os.chdir(r)
assert os.getuid() != 0 and str(P.cwd()) == r
S = P("site244")
M = "SHA256SUMS"


def h(x):
    return hashlib.sha256(x).hexdigest()


def own(f, d=False):
    p = P(f)
    s = p.lstat()
    assert p.resolve() == P(r) / p and s.st_uid == os.getuid() and not s.st_mode & 0o022
    assert stat.S_ISDIR(s.st_mode) if d else stat.S_ISREG(s.st_mode) and s.st_nlink == 1


for f in [".", "state", "state/attachments", "pgdata"]:
    own(f, True)
cfg = ["settings", "state/app", "state/lab", "state/session"]
for f in cfg + ["ops", "prepared", "pgdata/PG_VERSION"]:
    own(f)
assert (
    h(P("ops").read_bytes())
    == "ecda10dd1451e4b2fefb27461adf75af870a2f1d6728e56905e0271d170f33c2"
)
pg, node, url = P("settings").read_text().splitlines()
assert pg == "/usr/pgsql-16/bin" and url == "https://staging-api.dxerp.org.cn"
assert (
    P("pgdata/PG_VERSION").read_text().strip() == "16"
    and node.startswith("/")
    and sp.check_output([node, "-v"]).startswith(b"v22.")
)


def manifest(root):
    rows = []
    for p in sorted(root.rglob("*"), key=lambda f: str(f)):
        own(p, p.is_dir())
        if p.is_dir() or p == root / M:
            continue
        n = str(p.relative_to(root))
        assert p.is_file() and not any(c in n for c in "\n\r\\")
        rows.append(h(p.read_bytes()) + "  ./" + n + "\n")
    return "".join(rows).encode()


def verify(root, want):
    own(root / M)
    data = (root / M).read_bytes()
    assert h(data) == want and data == manifest(root)
    assert (
        h((root / "apps/api/dist/server.js").read_bytes())
        == "016f50f8a3525d7e03e5b5f113f115168862e070df3fe2e27249c955d3408875"
    )
    return data


def current():
    own(S, True)
    verify(S, want)
    assert ("GIT_SHA:'" + v + "'") in (S / "acceptance.mjs").read_text()
    if act == "before-page":
        assert (P(b) / "prior/web/index.html").read_bytes() == (
            public / "index.html"
        ).read_bytes()
    for f in (S / "web").rglob("*"):
        if f == S / "web/index.html" and act == "before-page":
            continue
        target = public / f.relative_to(S / "web")
        own(target, f.is_dir())
        if f.is_file():
            assert f.read_bytes() == target.read_bytes()


def webproof():
    assert h((S / M).read_bytes()) == want
    index = (S / "web/index.html").read_bytes()
    print(h(index), "ui/acceptance-lab")
    script = re.search(
        rb'src="/acceptance/(assets/[0-9a-f]+/index-[\w-]+\.js)"', index
    )[1].decode()
    print(h((S / "web" / script).read_bytes()), script)
    for asset in sorted((S / "web" / script).parent.glob("digital-*.js")):
        if not asset.name.startswith(("digital-detail-route-", "digital-development-create-form-")):
            continue
        print(h(asset.read_bytes()), str(asset.relative_to(S / "web")))


def set_page(source):
    with tempfile.NamedTemporaryFile(
        dir="public", prefix=".index-", delete=False
    ) as tmp:
        tmp.write((source / "web/index.html").read_bytes())
        tmp.flush()
        os.fchmod(tmp.fileno(), 0o644)
        os.fsync(tmp.fileno())
    os.replace(tmp.name, "public/index.html")


def prepare():
    assert shutil.disk_usage(".").free > 512 * 1024 * 1024
    directory = P(tempfile.mkdtemp(prefix=".update244-", dir="."))
    new = directory / "next"
    shutil.copytree(str(S), str(new))
    code = P(build)
    # Preserve the installed 0244 attachment adapter and runtime dependencies.
    for path in (
        "apps/api",
        "packages/contracts",
        "packages/config",
        "packages/domain",
    ):
        src = code / path / "dist"
        dst = (
            new
            / (
                path
                if path == "apps/api"
                else "node_modules/@dx-rework/" + P(path).name
            )
            / "dist"
        )
        assert (src / ("server.js" if path == "apps/api" else "index.js")).is_file()
        shutil.rmtree(str(dst))
        for f in src.rglob("*"):
            assert not f.is_symlink()
            if f.is_dir() or f.name.endswith((".map", ".d.ts")):
                continue
            dest = dst / f.relative_to(src)
            dest.parent.mkdir(parents=True, exist_ok=True)
            content = f.read_bytes()
            if path == "apps/api" and f.suffix == ".js":
                if f == src / "server.js":
                    assert (
                        h(content)
                        == "8f4cd87062c57225e1e812dbe42aa5f48a098d71127b8c3c33c94f085da64e6c"
                    )
                    content = (S / "apps/api/dist/server.js").read_bytes()
                else:
                    content = content.split(b"//# sourceMappingURL=")[0]
            dest.write_bytes(content)
    html = (code / "apps/web/dist/index.html").read_bytes()
    prefix = "assets/" + B[:8]
    assert not os.path.lexists(str(public / prefix))
    (new / "web/index.html").write_bytes(html)
    assets = code / "apps/web/dist" / prefix
    assert assets.is_dir() and not assets.is_symlink()
    (new / "web" / prefix).mkdir()
    for f in assets.iterdir():
        assert f.is_file() and not f.is_symlink()
        if f.suffix == ".map":
            continue
        assert re.fullmatch(
            r"[a-zA-Z0-9_][.a-zA-Z0-9_-]*\.(js|css|png|webp|jpg|svg|woff2?)", f.name
        )
        data = f.read_bytes()
        if f.suffix == ".js":
            data = re.sub(rb"(?m)^//# sourceMappingURL=[^\r\n]+[\r\n]*\Z", b"", data)
        (new / "web" / prefix / f.name).write_bytes(data)
    links = re.findall(r'(?:src|href)="([^"]+)"', html.decode())
    assert links and all(
        url.startswith("/acceptance/" + prefix + "/")
        and (new / "web" / prefix / P(url).name).is_file()
        for url in links
    )
    shutil.copytree(str(new / "web" / prefix), str(directory / "assets"))
    (directory / "assets").chmod(0o755)
    for f in (directory / "assets").iterdir():
        f.chmod(0o644)
    # #921 supplies both cookies and revocation. Only select the Lab TTL here.
    launch = (new / "acceptance.mjs").read_text()
    assert launch.count(A) == 1 and launch.count("SESSION_COOKIE_SECURE:'true'") == 1
    if "SESSION_TTL_SECONDS" not in launch:
        launch = launch.replace(
            "SESSION_COOKIE_SECURE:'true'",
            "SESSION_COOKIE_SECURE:'true',SESSION_TTL_SECONDS:'2592000'",
        )
    assert launch.count("SESSION_TTL_SECONDS:'2592000'") == 1
    launch, count = re.subn(
        r"BUILD_TIME:'[0-9TZ:-]+'", "BUILD_TIME:'" + stamp + "'", launch.replace(A, B)
    )
    assert count == 1
    (new / "acceptance.mjs").write_text(launch)
    sp.check_call([node, "--check", str(new / "acceptance.mjs")])
    data = manifest(new)
    (new / M).write_bytes(data)
    verify(new, h(data))
    print(directory.name, h(data))


public = P("public")
own(public, True)
own(public / "assets", True)
if act in ("check", "stage", "apply", "before-page"):
    current()
if act == "stage":
    prepare()
elif act in ("apply", "publish", "restore"):
    assert re.fullmatch(r"\.update244-[\w-]+", b)
    out = P(b)
    own(out, True)
    prior = out / "prior"
    assets = public / "assets" / B[:8]
    if act == "apply":
        verify(out / "next", next_hash)
        assert not os.path.lexists(str(assets)) and not prior.exists()
        os.rename(str(out / "assets"), str(assets))
        os.rename(str(S), str(prior))
        os.rename(str(out / "next"), str(S))
        verify(S, next_hash)
    if act == "publish":
        verify(S, next_hash)
        set_page(S)
    if act == "restore":
        if prior.exists():
            verify(prior, want)
            set_page(prior)
            if S.exists():
                os.rename(str(S), str(out / "failed"))
            os.rename(str(prior), str(S))
        if not (out / "assets").exists() and assets.exists():
            os.rename(str(assets), str(out / "reverted-assets"))
        current()
elif act == "web":
    webproof()
elif act not in ("check", "before-page"):
    sys.exit(64)

if act in ("check", "before-page"):
    assert (
        sp.check_output(["./ops", "verify"], timeout=30).strip()
        == b"PG 244/244 323e94c9b0aa41551d5a609878ec4cb150dbbf40480fe8d67da0ac840b1c3619 UAT identities 27"
    )
    js = r"""
const fs=require("fs"),a=require("assert/strict"),{Client}=require("./site244/node_modules/pg")
const c=new Client({host:"127.0.0.1",port:55434,user:"acc244_app",database:"dx_rework_acceptance_recovery244",password:fs.readFileSync("state/app","utf8").trim(),options:"-c default_transaction_read_only=on -c statement_timeout=5000"})
;(async()=>{
 await c.connect()
 const p=fs.readFileSync("pgdata/postmaster.pid","utf8").split("\n")
 a.equal(p[1],process.cwd()+"/pgdata");a.equal(p[3],"55434")
 a.equal(fs.readFileSync("/proc/"+c.processID+"/status","utf8").match(/^PPid:\s+(\d+)/m)[1],p[0])
 const q=await c.query("select oid from pg_database where datname=current_database() and current_user='acc244_app' and current_setting('transaction_read_only')='on' and not exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls or rolcreatedb or rolcreaterole)) and exists(select 1 from public.access_security_policy where policy_key='primary' and dingtalk_corp_id='uat-recovery244')")
 a.equal(q.rowCount,1);console.log(q.rows[0].oid)
})().catch(()=>process.exitCode=1).finally(()=>c.end())
"""
    oid = sp.check_output([node, "-"], input=js.encode(), timeout=18).strip()
    with open("pgdata/global/pg_control", "rb") as f:
        ident = f.read(8)
    assert oid.isdigit() and len(ident) == 8
    ids = [
        (os.stat(f).st_dev, os.stat(f).st_ino)
        for f in ["state", "state/attachments", "pgdata"]
    ]
    print(h(oid + ident + repr(ids + [h(P(f).read_bytes()) for f in cfg]).encode()))
PY
)
 runuser -u dxacceptance -- env -i PATH="$PATH" /usr/bin/python3 -IBS -c "$worker" "$1" "$2" "$bak" "$R" "$A" "$B" "$build" "$stamp" "$3" "$next_hash" 7<&- 8>&- 9>&-
}
service_ok(){
 systemctl is-active --quiet "$U" || return 1
 [[ $(systemctl show -p User --value "$U") == dxacceptance && $(systemctl show -p KillMode --value "$U") == mixed ]] || return 1
 local pid cmd child found=0
 pid=$(systemctl show -p MainPID --value "$U") || return 1
 [[ $pid =~ ^[1-9][0-9]*$ ]] || return 1
 cmd=$(tr '\0' ' ' <"/proc/$pid/cmdline") || return 1
 [[ $cmd == "/bin/bash $R/ops serve " ]] || return 1
 for child in $(pgrep -P "$pid"); do
  cmd=$(tr '\0' ' ' <"/proc/$child/cmdline") || continue
  if [[ $cmd == *" $R/site244/acceptance.mjs start " ]];then found=1;fi
 done
 [[ $found == 1 ]] || return 1
 [[ $(systemctl show -p ExecStart --value "$U") == *"/bin/bash $R/ops serve"* ]]
}
web(){
 curl -q --noproxy '*' --resolve "$H:443:127.0.0.1" --connect-timeout 2 --max-time 6 -fsS "https://$H/acceptance/$1"
}
version(){
 /usr/bin/python3 -IBS -c 'import sys,json,re
v=json.load(sys.stdin)
assert v["service"]=="dx-rework-acceptance-api" and re.fullmatch("[0-9a-f]{40}",v["gitSha"])
assert v["schemaVersion"]==v["expectedSchemaVersion"]=="0244_release_auxiliary_catalog_access"
print(v["gitSha"])'
}
api(){
 curl -q --noproxy '*' -fsS --max-time 4 http://127.0.0.1:3206/version | version
}
online(){
 local a h expected route rows actual
 a=$(api) && [[ $a == "$1" ]] || return 1
 h=$(web api/version | version) && [[ $h == "$1" ]] || return 1
 rows=$(work web "$1" "$2") && [[ -n $rows ]] || return 1
 while read -r expected route;do
  [[ $expected =~ ^[0-9a-f]{64}$ && $route =~ ^(ui/acceptance-lab|assets/[a-f0-9]{8}/[a-zA-Z0-9_-]+\.js)$ ]] || return 1
  actual=$(web "$route"|sha256sum) && [[ $actual == "$expected  -" ]] || return 1
 done <<<"$rows"
 service_ok
}
wait_live(){
 for i in {1..50};do if online "$1" "$2" 2>/dev/null;then return 0;fi;sleep 1;done
 return 1
}
# PR04 original repository, original read identity and explicit immutable target.
git_remote(){
 runuser -u dxrework -- env -i HOME=/home/dxrework PATH="$PATH" GIT_TERMINAL_PROMPT=0 \
  GIT_SSH_COMMAND='ssh -i /home/dxrework/.ssh/github_dx_rework -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=12' \
  timeout 300 git -C "${repository:-/}" "$@" 7<&- 8>&- 9>&-
}
pin(){
 local result
 result=$(git_remote ls-remote --exit-code "$remote" "refs/heads/$branch") || { echo 'STOP source unavailable';return 1; }
 [[ $result == "$B"$'\t'"refs/heads/$branch" ]] || { echo 'STOP candidate changed';return 1; }
}
cleanup(){
 [[ $repository != /tmp/dx-update-git.?????????? ]] || rm -rf -- "$repository"
 [[ $build != /tmp/dx-acceptance-source.?????????? ]] || rm -rf -- "$build"
}
recover(){
 local rc=$?
 trap - EXIT
 trap cleanup EXIT
 trap '' HUP INT TERM
 if ((rc != 0));then
  echo "STOP $phase" >&2
  if ((dirty));then
   echo "RESTORE $R/$bak/prior" >&2
   work restore "$A" "$old" || { echo 'STOP restore-files';exit 2; }
   if [[ $phase == restart || $phase == verify ]] || ! online "$A" "$old" 2>/dev/null;then
    if [[ $(systemctl show -p LoadState --value "$U") == not-found ]];then
     systemd-run --unit=dx-acceptance-recovery244 --uid=dxacceptance --property=KillMode=mixed --property=TimeoutStopSec=120s /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /bin/bash "$R/ops" serve 7<&- 8>&- 9>&- || { echo 'STOP restore-unit';exit 2; }
    else
     systemctl restart "$U" 7<&- 8>&- 9>&- || { echo 'STOP restore-restart';exit 2; }
    fi
   fi
   if wait_live "$A" "$old" && again=$(work check "$A" "$old") && [[ $again == "$proof" ]];then
    echo "RESTORED $A | SAME PG16 0244 | API + HTTPS OK"
   else echo 'STOP restore-verify';exit 2;fi
  fi
 fi
 exit "$rc"
}
trap recover EXIT
trap 'exit 130' HUP INT TERM
phase=preflight-service
service_ok
phase=preflight-version
A=$(api)
if [[ $A == "$baseline" ]];then
 old=9ea6cd1677740513857aabbe0c37c21b8225d787b51e06a00028f69f2b739042
else
 old=$(cat "$store/$A.site")
 [[ $old =~ ^[0-9a-f]{64}$ ]]
fi
online "$A" "$old"
phase=preflight-site
proof=$(work check "$A" "$old")
[[ $proof =~ ^[0-9a-f]{64}$ ]]
echo "VERIFIED $A | PG16 55434 | 0244 | 27 UAT | API 3206 + HTTPS"
if [[ $mode == diagnose && $A == "$B" ]];then exit 0;fi
phase=source
pin
if [[ $mode == install ]];then
 [[ $(realpath "$0") == "$0" && $(stat -c "%u:%a:%h" "$0") == 0:700:1 ]]
 [[ $(sha256sum "$entry"|cut -d' ' -f1) == 9894b1ffcf41f91f7ef89dffa7dfb8a6a932d8a3a31939ce4756130e58f666fc ]] || cmp -s "$0" "$entry"
 if [[ ! -e $store/previous-entry ]];then cp -p "$entry" "$store/previous-entry";fi
 [[ $(sha256sum "$store/previous-entry" | cut -d" " -f1) == 9894b1ffcf41f91f7ef89dffa7dfb8a6a932d8a3a31939ce4756130e58f666fc ]]
 launcher=$(mktemp /usr/local/bin/.dx-acceptance-244.XXXXXXXX)
 install -m 700 "$0" "$launcher"
 mv -Tf "$launcher" "$entry"
 echo 'INSTALLED dx-acceptance-244'
 exit 0
fi
if [[ $A == "$B" ]];then echo "READY $B | ALREADY CURRENT";exit 0;fi
[[ $(df -Pk /tmp|awk 'END{print $4}') -ge 2500000 && $(df -Pk "$R"|awk 'END{print $4}') -ge 600000 ]]
repository=$(mktemp -d /tmp/dx-update-git.XXXXXXXXXX)
chown dxrework "$repository"
git_remote init --quiet --template=
git_remote fetch --quiet --no-tags "$remote" "refs/heads/$branch:refs/remotes/origin/$branch"
[[ $(git_remote rev-parse --verify "refs/remotes/origin/$branch^{commit}") == "$B" ]]
git_remote update-ref --no-deref HEAD "$B"
git_remote fsck --full --no-reflogs >/dev/null
git_remote merge-base --is-ancestor "$baseline" "$A"
git_remote merge-base --is-ancestor "$A" "$B"
# A schema, dependency or host adapter change needs its own maintenance review.
phase=compatibility
changes=$(git_remote diff --name-only --no-renames "$baseline" "$B")
while read -r path;do
 case "$path" in
  apps/api/src/assets/*|apps/api/src/server.ts|apps/api/src/platform/migration-manifest.json|*/.npmrc|*/package.json) echo "STOP runtime change";exit 1;;
  apps/web/src/*|apps/api/src/*|packages/contracts/src/*|packages/ui/src/*|packages/domain/src/*|packages/config/src/*|docs/*|tests/*|scripts/*|.github/*|AGENTS.md|README.md|"") ;;
  *) echo "STOP maintenance review required";exit 1;;
 esac
done <<<"$changes"
[[ $(git_remote rev-parse "$B:scripts/deploy/prepare-acceptance-dependencies.mjs") == bfdcf9c2dfa491d50af89e0448ad043329eba7a9 ]]
types=$(git_remote ls-tree -r "$B"|awk '$1!="100644" && $1!="100755"{n++}END{print n+0}')
[[ $types == 0 ]]
if [[ $mode == diagnose ]];then echo "SOURCE OK $B";exit 0;fi
build=$(mktemp -d /tmp/dx-acceptance-source.XXXXXXXXXX)
chown dxacceptance "$build"
git_remote archive "$B" | runuser -u dxacceptance -- tar xf - -C "$build" 7<&- 8>&- 9>&-
phase=build
log=$(mktemp "$store/build.XXXXXXXXXX")
echo "BUILD $B"
runuser -u dxacceptance -- env -i PATH="$PATH" HOME=/home/dxacceptance APP_BASE_PATH=/acceptance/ VITE_BASE_PATH=/acceptance/ \
 timeout 1200 /bin/bash -euo pipefail -c '
 node=$(sed -n "2p" "$1/settings")
 export PATH="$(dirname "$node"):/usr/local/bin:$PATH"
 [[ $(command -v node) == "$node" && $(node -v) == v22.* && $(npm -v) == 10.* ]]
 cd "$2"
 # Share only the existing test account dependency cache, never its database or PM2 state.
 cache=/opt/dx-rework-acceptance/build/npm-cache
 if [[ -d $cache && -O $cache && -w $cache && $(realpath "$cache") == "$cache" ]];then export npm_config_cache="$cache";fi
 export npm_config_fetch_retries=1
 npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
 node scripts/deploy/prepare-acceptance-dependencies.mjs
 npm ls --depth=0
 npm run build:packages
 npm run build --workspace @dx-rework/api
 npm run build --workspace @dx-rework/web -- --assetsDir "assets/${3:0:8}"
 ' -- "$R" "$build" "$B" 7<&- 8>&- 9>&- >"$log" 2>&1 || { echo "STOP build | $log"; exit 1; }
phase=stage
result=$(work stage "$A" "$old")
read -r bak next_hash <<<"$result"
[[ $bak =~ ^\.update244-[a-zA-Z0-9_-]+$ && $next_hash =~ ^[0-9a-f]{64}$ ]]
pin
online "$A" "$old"
[[ $(work check "$A" "$old") == "$proof" ]]
echo "BACKUP $R/$bak/prior"
phase=switch
dirty=1
work apply "$A" "$old"
service_ok
phase=restart
systemctl restart "$U" 7<&- 8>&- 9>&-
phase=verify
for i in {1..50};do
 if [[ $(api 2>/dev/null || true) == "$B" ]] && [[ $(web api/version 2>/dev/null | version 2>/dev/null || true) == "$B" ]] && service_ok;then break;fi
 sleep 1
done
[[ $(api) == "$B" && $(web api/version | version) == "$B" ]]
[[ $(work before-page "$B" "$next_hash") == "$proof" ]]
work publish "$B" "$next_hash"
wait_live "$B" "$next_hash"
[[ $(work check "$B" "$next_hash") == "$proof" ]]
printf '%s\n' "$next_hash" >"$store/$B.site.tmp"
mv -T "$store/$B.site.tmp" "$store/$B.site"
dirty=0
echo "READY $B | SAME PG16 55434 | 0244 | API 3206 + HTTPS | 30d"
