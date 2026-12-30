#!/bin/bash
# The recovery244 installation has its own service, application tree and ledger.
# Pin this tool independently. Only the pinned, hash-verified installer may replace this entry.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $UID == 0 && ( $# == 2 || ( $# == 3 && $1 == update && $3 =~ ^[0-9a-f]{64}$ ) ) ]] || exit 64
[[ ( $1 == update || $1 == diagnose || $1 == install ) && $2 =~ ^[0-9a-f]{40}$ ]] || exit 64
mode=$1
B=$2
tool_pin=${3:-}
candidate=
cache_tmp=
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
maintenance=0
snapshot=0
exposed=0
source_hash=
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

act, v, b, r, A, B, build, stamp, want, next_hash, source_hash = sys.argv[1:]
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


# The installed manifest is independently pinned by the site's SHA256SUMS.
# The candidate is pinned by Git and must have both existing maintenance approvals.
import json

ledger_file = P("apps/api/src/platform/migration-manifest.json")
anchor = "323e94c9b0aa41551d5a609878ec4cb150dbbf40480fe8d67da0ac840b1c3619"


def ledger_hash(rows):
    return h("".join(row["version"] + "|" + row["checksum"] + "\n" for row in rows).encode())


def history(root):
    rows = json.loads((root / ledger_file).read_text())["migrations"]
    assert len(rows) >= 244 and ledger_hash(rows[:244]) == anchor
    files = root / "apps/api/migrations"
    assert {p.name for p in files.iterdir()} == {row["version"] + ".sql" for row in rows}
    for i, row in enumerate(rows, 1):
        version = row["version"]
        assert re.fullmatch("%04d_[a-z0-9_]+" % i, version)
        path = files / (version + ".sql")
        assert not path.is_symlink() and h(path.read_bytes()) == row["checksum"]
    return rows


def upgrade_rows(code, old):
    rows = history(code)
    assert rows[:len(old)] == old, "migration history changed"
    plans = json.loads((code / "scripts/deploy/main-maintenance-plans.json").read_text())
    acceptance = json.loads((code / "scripts/deploy/acceptance-migration-requirements.json").read_text())
    for row in rows[244:]:
        key = row["version"]
        plan, = [p for p in plans if p["version"] == key]
        assert plan["strategy"] == "quiesce-backup-transactional-ddl"
        assert plan["onlineCompatible"] is False
        assert plan["checksum"] == row["checksum"] == acceptance[key]["checksum"]
    return rows


def update_launcher(launch, old, rows):
    a, z = str(len(old)), str(len(rows))
    for before, after in (
        ("files.length===" + a, "files.length===" + z),
        ("rows.length===" + a, "rows.length===" + z),
        ("PG " + a + "/" + a, "PG " + z + "/" + z),
        (ledger_hash(old), ledger_hash(rows)),
    ):
        assert launch.count(before) == 1
        launch = launch.replace(before, after)
    return launch


def report_pattern(rows):
    n = str(len(rows))
    return ("PG " + n + "/" + n + " " + ledger_hash(rows) + " UAT identities (0|[1-9][0-9]*)").encode()


# Maintenance runs with the API stopped. Never run initdb, seed or prepare-empty.
def cold_digest(root):
    assert not (root / "postmaster.pid").exists()
    assert (root / "PG_VERSION").read_text().strip() == "16"
    total = hashlib.sha256()
    for file in sorted(root.rglob("*")):
        own(file, file.is_dir())
        total.update(str(file.relative_to(root)).encode() + b"\0")
        if file.is_file():
            digest = hashlib.sha256()
            with file.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
            total.update(digest.digest())
    return total.hexdigest()


def offline(action, out):
    own(out, True)
    data = P("pgdata")
    backup = out / "pg16"
    marker = out / "pg16.sha256"
    control = [pg + "/pg_ctl", "-D", str(data.resolve()), "-w", "-t", "90"]
    assert not os.path.lexists(str(data / "postmaster.pid"))
    if action == "snapshot":
        original = cold_digest(data)
        size = sum(p.stat().st_size for p in data.rglob("*") if p.is_file())
        assert shutil.disk_usage(".").free > 2 * size + 512 * 1024 * 1024
        shutil.copytree(str(data), str(backup), symlinks=True)
        assert cold_digest(backup) == original
        marker.write_text(original)
        os.sync()
        return
    own(backup, True)
    own(marker)
    if action == "rollback-db":
        expected = marker.read_text()
        assert cold_digest(backup) == expected
        # Retain the failed state too. Preserve the original data directory inode.
        failed = out / "failed-pg16"
        failed.mkdir(mode=0o700)
        for item in list(data.iterdir()):
            item.rename(failed / item.name)
        for item in list(backup.iterdir()):
            item.rename(data / item.name)
        assert cold_digest(data) == expected
        os.sync()
        return
    js = r"""
const fs = require('fs'), assert = require('assert/strict')
const {Client} = require('./site244/node_modules/pg')
const db = 'postgresql://acc244_app:' + fs.readFileSync('state/app','utf8').trim() +
  '@127.0.0.1:55434/dx_rework_acceptance_recovery244'
;(async()=>{
 const c = new Client({connectionString:db,connectionTimeoutMillis:4000})
 await c.connect()
 try {
  const pid = fs.readFileSync('pgdata/postmaster.pid','utf8').split('\n')
  assert.equal(pid[1],process.cwd()+'/pgdata')
  assert.equal(fs.readFileSync('/proc/'+c.processID+'/status','utf8').match(/^PPid:\s+(\d+)/m)[1],pid[0])
  const ident = await c.query("select 1 from pg_roles where rolname=current_user and current_user='acc244_app' and current_database()='dx_rework_acceptance_recovery244' and inet_server_addr()='127.0.0.1' and inet_server_port()=55434 and current_setting('server_version_num')::int/10000=16 and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls) and current_setting('track_counts')='on' and exists(select 1 from public.access_security_policy where policy_key='primary' and dingtalk_corp_id='uat-recovery244')")
  assert.equal(ident.rowCount,1)
  const old=JSON.parse(fs.readFileSync('site244/apps/api/src/platform/migration-manifest.json')).migrations
  const target=process.argv[3]==='migrate'?JSON.parse(fs.readFileSync(process.argv[2]+'/next/apps/api/src/platform/migration-manifest.json')).migrations:old
  const ledger=async()=> (await c.query('select version,checksum from public.schema_migrations order by version collate "C"')).rows
  if(process.argv[3]==='migrate'){
    assert.deepEqual(await ledger(),old)
    assert.deepEqual(target.slice(0,old.length),old)
    const {applyMigrations}=await import('./'+process.argv[2]+'/next/scripts/migration-lib.mjs')
    const result=await applyMigrations(db)
    assert.deepEqual(result.applied,target.slice(old.length).map(r=>r.version))
  }
  assert.deepEqual(await ledger(),target)
  const writes=await c.query("select stats_reset::text,tup_inserted,tup_updated,tup_deleted from pg_stat_database where datname=current_database()")
  assert.equal(writes.rowCount,1)
  console.log(JSON.stringify(writes.rows[0]))
 } finally {await c.end()}
})().catch(()=>{process.exitCode=1})
"""
    assert sp.call([pg + "/pg_ctl", "-D", str(data.resolve()), "status"], stdout=sp.DEVNULL) == 3
    sp.check_call(control + ["-l", str(P("state/postgres.log").resolve()), "start"])
    try:
        result = sp.check_output([node, "-", str(out), action], input=js.encode(), timeout=300)
        stamp_file = out / "writes"
        if action == "migrate":
            stamp_file.write_bytes(result)
        elif result != stamp_file.read_bytes():
            sys.exit("STOP new writes after migration; retain both copies for reconciliation")
    finally:
        sp.check_call(control + ["-m", "fast", "stop"])


def prepare():
    assert shutil.disk_usage(".").free > 512 * 1024 * 1024
    directory = P(tempfile.mkdtemp(prefix=".update244-", dir="."))
    new = directory / "next"
    shutil.copytree(str(S), str(new))
    code = P(build)
    old = history(S)
    rows = upgrade_rows(code, old)
    assert h((code / ledger_file).read_bytes()) == source_hash
    for row in rows[len(old):]:
        path = P("apps/api/migrations") / (row["version"] + ".sql")
        shutil.copyfile(str(code / path), str(new / path))
    shutil.copyfile(str(code / ledger_file), str(new / ledger_file))
    assert history(new) == rows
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
    launch = update_launcher(launch, old, rows)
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
    assert json.loads((new / "apps/api/dist/platform/migration-manifest.json").read_text())["migrations"] == rows
    print(directory.name, h(data), int(len(rows) > len(old)), rows[-1]["version"])


public = P("public")
own(public, True)
own(public / "assets", True)
if act in ("check", "stage", "apply", "before-page", "plan-receipt"):
    current()
if act in ("snapshot", "migrate", "rollback-db", "check-writes"):
    assert re.fullmatch(r"\.update244-[\w-]+", b)
    if act in ("migrate", "check-writes"):
        verify(S, want)
    if act == "migrate":
        verify(P(b) / "next", next_hash)
    offline(act, P(b))
elif act == "stage":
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
elif act not in ("check", "before-page", "plan-receipt"):
    sys.exit(64)

if act in ("check", "before-page", "plan-receipt"):
    if act == "plan-receipt":
        assert re.fullmatch(r"\.update244-[\w-]+", b)
        old_rows = history(S)
        cost_review = old_rows[-1]["version"] == "0251_cost_fee_defaults"
        if cost_review:
            assert history(P(b) / "next") == old_rows + [{
                "version": "0252_cost_sheet_reviews",
                "checksum": "6404240e4eff52eceba6f58a8e93fe3d9d58070b6d733ea2a51d9ad4da4ce327",
            }]
        else:
            assert old_rows[-1]["version"] == "0247_tail_supervisor_order_receiving"
            assert history(P(b) / "next") == old_rows + [{
                "version": "0248_restore_warehouse_receiving",
                "checksum": "0f3861cc2eafc36651a4fb8ee73c79478f9f49239fbd359b0d5f8fb8431e9bd4",
            }]
    report = sp.check_output(["./ops", "verify"], timeout=30).strip()
    match = re.fullmatch(report_pattern(history(S)), report)
    if not match:
        sys.exit("STOP ledger or ops report")
    js = r"""
const fs=require("fs"),a=require("assert/strict"),{Client}=require("./site244/node_modules/pg")
const c=new Client({host:"127.0.0.1",port:55434,user:"acc244_app",database:"dx_rework_acceptance_recovery244",password:fs.readFileSync("state/app","utf8").trim(),options:"-c default_transaction_read_only=on -c statement_timeout=5000"})
// Only 0247 has the extra grant. Reuse the installed session reader against
// that same snapshot minus the one mapping, including checks on grantors.
async function projectReceipt(rows,c,store){
 const projected={query:(sql,params)=>c.query(/\brole_capabilities\b/.test(sql)
   ? `WITH role_capabilities AS (
        SELECT * FROM role_capabilities
        WHERE NOT (role_code='tail_supervisor' AND capability='receiving:create')
      ) ${sql}` : sql,params)}
 for(const row of rows){
   if(!row.capabilities.includes("receiving:create"))continue
   const auth=await store.loadAuthorization(projected,row.user_id)
   for(const key of ["capabilities","effectiveWriteCapabilities"]){
     const expected=auth[key].slice().sort()
     if(!expected.includes("receiving:create"))row[key]=row[key].filter(x=>x!=="receiving:create")
     a.deepEqual(row[key],expected)
   }
 }
}
// 0252 adds a previously unknown capability to one enabled role only.
// Keep role membership, payroll permissions, delegations and every other field intact.
function projectCostReview(rows){
 for(const row of rows){
   for(const key of ["capabilities","effectiveWriteCapabilities"]){
     a.ok(!row[key].includes("cost_sheet:review"))
     if(row.businessRoles.includes("finance_director"))row[key].push("cost_sheet:review")
     row[key].sort()
   }
 }
}
async function verifyUsers(rows,required,corp,store,c){
 const users=new Set()
 for(const row of rows){
   const alias=row.provider_user_id.slice(4)
   a.equal(row.provider,"dingtalk");a.equal(row.corp_id,corp)
   a.match(row.provider_user_id,/^uat-[a-z0-9][a-z0-9_-]{0,63}$/)
   a.equal(row.union_id,"uat-union-"+alias)
   a.equal(row.root,alias==="root")
   a.ok(!users.has(row.user_id));users.add(row.user_id)
   // Use the same enabled roles, delegations and module policy as a real session.
   const auth=await store.loadAuthorization(c,row.user_id)
   for(const key of ["businessRoles","capabilities","effectiveWriteCapabilities","readOnlyModules"]){
     a.ok(Array.isArray(auth[key]));row[key]=auth[key].slice().sort()
   }
   if(required.has(alias)){
     a.ok(row.active && row.employed && row.enabled && !row.manual_access_disabled)
     a.ok(row.businessRoles.includes(required.get(alias)))
     required.delete(alias)
   }
 }
 a.equal(required.size,0)
}
;(async()=>{
 await c.connect()
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
 const p=fs.readFileSync("pgdata/postmaster.pid","utf8").split("\n")
 a.equal(p[1],process.cwd()+"/pgdata");a.equal(p[3],"55434")
 a.equal(fs.readFileSync("/proc/"+c.processID+"/status","utf8").match(/^PPid:\s+(\d+)/m)[1],p[0])
 const q=await c.query("select oid from pg_database where datname=current_database() and current_user='acc244_app' and current_setting('transaction_read_only')='on' and not exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls or rolcreatedb or rolcreaterole)) and exists(select 1 from public.access_security_policy where policy_key='primary' and dingtalk_corp_id='uat-recovery244')")
 a.equal(q.rowCount,1)
 const corp="uat-recovery244"
 const hash=data=>require("crypto").createHash("sha256").update(data).digest("hex")
 // Read only the audited installer's JSON array. Never import or run seed.mjs.
 const seed=fs.readFileSync("site244/seed.mjs")
 a.equal(hash(seed),"be8c3cb3658a6712e9b40ff8a9ed21c7b15ab8d78a7eb72cc2a4d34939c93552")
 const catalog=JSON.parse(seed.toString().match(/^var STANDARD_ACCEPTANCE_USERS = (\[[\s\S]*?\n\]);/m)[1])
 const required=new Map(catalog.map(([alias,,role])=>[alias,role]))
 const {PostgresAuthStore}=await import("./site244/apps/api/dist/auth/postgres-store.js")
 const store=new PostgresAuthStore(c,corp,"uat-root")
 const rows=(await c.query(`SELECT i.id,i.user_id,i.provider,i.corp_id,i.provider_user_id,i.union_id,
   i.active,i.employed,u.enabled,u.manual_access_disabled,access_is_root_actor(i.user_id) AS root,
   ARRAY(SELECT capability FROM user_capabilities WHERE user_id=i.user_id ORDER BY capability) AS direct
   FROM identity_mappings i JOIN app_users u ON u.id=i.user_id ORDER BY i.id`)).rows
 await verifyUsers(rows,required,corp,store,c)
 const grants=(await c.query(`SELECT delegation_id,grantor_user_id,grantee_user_id,capability,scope_type,
   scope_id,valid_from,valid_until, valid_from<=CURRENT_TIMESTAMP AND valid_until>CURRENT_TIMESTAMP AS effective
   FROM delegated_authorizations WHERE revoked_at IS NULL ORDER BY delegation_id`)).rows
 const original=hash(JSON.stringify([rows,grants]))
 if(process.argv[2]==="plan-receipt"){
   if(process.argv[3]==="0252")projectCostReview(rows)
   else await projectReceipt(rows,c,store)
 }
 await c.query("COMMIT")
 const count=rows.filter(row=>row.active && row.employed).length
 console.log(q.rows[0].oid,count,hash(JSON.stringify([rows,grants])),original)
})().catch(()=>process.exitCode=1).finally(()=>c.end())
"""
    try:
        oid, count, identities, original = sp.check_output(
            [node, "-", act, "0252" if act == "plan-receipt" and cost_review else "-"], input=js.encode(), timeout=30
        ).split()
    except (sp.SubprocessError, ValueError):
        sys.exit("STOP database, UAT identity or authorization check")
    if not re.fullmatch(rb"[0-9a-f]{64}", identities) or count != match.group(1):
        sys.exit("STOP inconsistent UAT report")
    with open("pgdata/global/pg_control", "rb") as f:
        ident = f.read(8)
    assert oid.isdigit() and len(ident) == 8
    ids = [
        (os.stat(f).st_dev, os.stat(f).st_ino)
        for f in ["state", "state/attachments", "pgdata"]
    ]
    config = repr(ids + [h(P(f).read_bytes()) for f in cfg]).encode()
    assert re.fullmatch(rb"[0-9a-f]{64}", original)
    assert act == "plan-receipt" or original == identities
    result = [count.decode(), history(S)[-1]["version"], h(oid + ident + original + config)]
    if act == "plan-receipt":
        result.append(h(oid + ident + identities + config))
    print(*result)
PY
)
 runuser -u dxacceptance -- env -i PATH="$PATH" /usr/bin/python3 -IBS -c "$worker" "$1" "$2" "$bak" "$R" "$A" "$B" "$build" "$stamp" "$3" "$next_hash" "$source_hash" 7<&- 8>&- 9>&-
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
assert v["schemaVersion"]==v["expectedSchemaVersion"] and re.fullmatch("[0-9]{4}_[a-z0-9_]+",v["schemaVersion"])
if sys.argv[1]: assert v["schemaVersion"]==sys.argv[1]
print(v["gitSha"])' "$schema"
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
 local limit=300
 if [[ $1 == fetch ]];then limit=3600;fi
 runuser -u dxrework -- env -i HOME=/home/dxrework PATH="$PATH" GIT_TERMINAL_PROMPT=0 \
  GIT_SSH_COMMAND='ssh -i /home/dxrework/.ssh/github_dx_rework -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=12 -o ServerAliveInterval=15 -o ServerAliveCountMax=4' \
  timeout -k 30 "$limit" git -C "${repository:-/}" "$@" 7<&- 8>&- 9>&-
}
# Import objects and a single verified ref only. Never reuse checkout config,
# hooks or credentials. The root-only store supplies stdin to the Git account.
load_source_cache(){
 local row tip
 [[ -f $cache && ! -L $cache && $(stat -c '%u:%a:%h' "$cache") == "$UID:600:1" ]] || return 1
 row=$(git_remote bundle unbundle - <"$cache") || return 1
 tip=${row%% *}
 [[ $tip =~ ^[0-9a-f]{40}$ && $row == "$tip $ref" ]] || return 1
 git_remote fsck --full --no-reflogs "$tip" >/dev/null || return 1
 git_remote update-ref "$ref" "$tip" || return 1
 cached=$tip
}
save_source_cache(){
 cache_tmp=$(mktemp "$store/source.XXXXXXXXXX") || return 1
 git_remote -c pack.threads=1 -c pack.windowMemory=32m bundle create --quiet - "$ref" >"$cache_tmp" || return 1
 mv -Tf -- "$cache_tmp" "$cache" || return 1
 cache_tmp=
}
pin(){
 local result
 result=$(git_remote ls-remote --exit-code "$remote" "refs/heads/$branch") || { echo 'STOP source unavailable';return 1; }
 [[ $result == "$B"$'\t'"refs/heads/$branch" ]] || { echo 'STOP candidate changed';return 1; }
}
cleanup(){
 # Only the mktemp paths from this invocation.
 if [[ -n ${cache_tmp:-} && $cache_tmp == "$store"/source.?????????? ]];then
  rm -f -- "$cache_tmp" || echo 'WARN cache cleanup' >&2
 fi
 if [[ $repository =~ ^/tmp/dx-update-git\.[a-zA-Z0-9]{10}$ ]];then
  rm -rf --one-file-system -- "$repository" || echo "WARN cleanup $repository" >&2
 fi
 if [[ $build =~ ^/tmp/dx-acceptance-source\.[a-zA-Z0-9]{10}$ ]];then
  rm -rf --one-file-system -- "$build" || echo "WARN cleanup $build" >&2
 fi
}
# A terminated shell can miss EXIT. Under the three update locks, reclaim
# only identifiable 244 workspaces, as their owners, before the space check.
reclaim_stale(){
 local account
 for account in dxacceptance dxrework;do
  runuser -u "$account" -- env -i PATH="$PATH" /usr/bin/python3 -IBS - "$account" "$branch" 7<&- 8>&- 9>&- <<'PY244' || echo "WARN cleanup $account" >&2
import hashlib, os, re, shutil, stat, sys, time
from pathlib import Path
build = sys.argv[1] == "dxacceptance"
prefix = "dx-acceptance-source" if build else "dx-update-git"
cutoff = time.time() - 3600
with open("/proc/self/mountinfo") as info:
    mounts = {line.split()[4] for line in info}

def marker(path):
    if path.resolve() != path or not path.is_file() or path.stat().st_size > 262144:
        return b""
    return path.read_bytes()

def ours(path):
    st = path.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_gid != 0:
        return False
    if stat.S_IMODE(st.st_mode) != 0o700 or st.st_mtime >= cutoff:
        return False
    if any(m == str(path) or m.startswith(str(path) + "/") for m in mounts):
        return False
    if not build:
        head = marker(path / ".git/HEAD").strip()
        return (os.listdir(str(path)) == [".git"] and re.fullmatch(b"[0-9a-f]{40}", head)
                and marker(path / ".git/refs/remotes/origin" / sys.argv[2]).strip() == head)
    if set(os.listdir(str(path))) & {".acceptance-preflight", ".git", "site244", "state", "pg16", "prior"}:
        return False
    deploy = path / "scripts/deploy"
    return (b"U=dx-acceptance-recovery244.service" in marker(deploy / "update-recovery244.sh")
            and hashlib.sha256(marker(deploy / "prepare-acceptance-dependencies.mjs")).hexdigest()
            == "a5bc50f708934fb9414866c8f4faca3a9e22a910aa97226b91de327e7dab6b06")

for path in Path("/tmp").iterdir():
    if re.fullmatch(prefix + r"\.[A-Za-z0-9]{10}", path.name):
        try:
            if shutil.rmtree.avoids_symlink_attacks and ours(path):
                shutil.rmtree(str(path))
                print("CLEANED", path)
        except (OSError, RuntimeError):
            print("WARN retained", path, file=sys.stderr)
PY244
 done
}
start_site(){
 if [[ $(systemctl show -p LoadState --value "$U") == not-found ]];then
  systemd-run --unit=dx-acceptance-recovery244 --uid=dxacceptance --property=KillMode=mixed --property=TimeoutStopSec=120s /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /bin/bash "$R/ops" serve 7<&- 8>&- 9>&-
 else
  systemctl restart "$U" 7<&- 8>&- 9>&-
 fi
}
recover(){
 local rc=$?
 trap - EXIT
 trap '' HUP INT TERM
 # Bash does not run a second EXIT trap from inside EXIT. Recovery uses the
 # staged site and its backup, never the temporary source or Git checkout.
 cleanup
 if [[ -n ${candidate:-} && $candidate == "$store"/installer.* ]];then
  rm -f -- "$candidate" || echo 'WARN installer cleanup' >&2
 fi
 if ((rc != 0));then
  echo "STOP $phase" >&2
  if ((dirty || maintenance));then
   echo "RESTORE $R/$bak" >&2
   if ((maintenance && exposed));then
    if systemctl is-active --quiet "$U";then systemctl stop "$U" 7<&- 8>&- 9>&- || exit 2;fi
    work check-writes "$B" "$next_hash" || { echo 'STOP review post-switch writes; keep the matching application and database';exit 2; }
   fi
   if ((dirty));then work restore "$A" "$old" || { echo 'STOP restore-files';exit 2; };fi
   if ((snapshot));then
    work rollback-db "$A" "$old" || { echo 'STOP restore-db';exit 2; }
   fi
   schema=$old_schema
   if ((maintenance)) || [[ $phase == restart || $phase == verify ]] || ! online "$A" "$old" 2>/dev/null;then
    start_site || { echo 'STOP restore-unit';exit 2; }
   fi
   if wait_live "$A" "$old" && same_site check "$A" "$old";then
    echo "RESTORED $A | SAME PG16 $schema | API + HTTPS OK"
   else echo 'STOP restore-verify';exit 2;fi
  fi
 fi
 exit "$rc"
}
trap recover EXIT
trap 'exit 130' HUP INT TERM
next_proof=
plan_receipt(){
 local predicted
 if [[ $old_schema == 0247_tail_supervisor_order_receiving && $target_schema == 0248_restore_warehouse_receiving ]] ||
    [[ $old_schema == 0251_cost_fee_defaults && $target_schema == 0252_cost_sheet_reviews ]];then
  predicted=$(work plan-receipt "$A" "$old") || return 1
  [[ ${predicted% *} == "$proof" && ${predicted##* } =~ ^[0-9a-f]{64}$ ]] || return 1
  next_proof="${proof% *} ${predicted##* }"
 fi
}
same_site(){
 local observed expected=$proof
 if [[ $schema != "$old_schema" && -n ${next_proof:-} ]];then expected=$next_proof;fi
 observed=$(work "$@") || return 1
 [[ $observed == "${expected/ $old_schema / $schema }" ]] || { echo 'STOP site, UAT identity or authorization changed' >&2; return 1; }
}
echo '正在核对测试站、数据库和账号'
phase=preflight-service
service_ok
phase=preflight-version
schema=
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
[[ $proof =~ ^[0-9]+[[:space:]]([0-9]{4}_[a-z0-9_]+)[[:space:]][0-9a-f]{64}$ ]]
schema=${BASH_REMATCH[1]}
old_schema=$schema
online "$A" "$old"
echo "VERIFIED $A | PG16 55434 | $schema | ${proof%% *} UAT | API 3206 + HTTPS"
if [[ $mode == diagnose && $A == "$B" ]];then exit 0;fi
phase=source
echo '正在核对远端分支和目标版本'
pin
if [[ $mode == install ]];then
 [[ $(realpath "$0") == "$0" && $(stat -c "%u:%a:%h" "$0") == 0:700:1 ]]
 # Only upgrade a known deployed entry. Retain its exact backup.
 prior=$(sha256sum "$entry"|cut -d' ' -f1)
 if cmp -s "$0" "$entry";then echo 'ALREADY INSTALLED dx-acceptance-244';exit 0;fi
 [[ $prior == c37dba37b80f5a4c7c5f658ff8fadc16cbfad94a41f31a43b9be9836735de2e0 || $prior == f8e55e1751fa7bd56697bbb4ac94d75b91d4e4a6a76f07816c109626781471f6 || $prior == 197ca02cbc5c7617378124162904e132b9c9530f75aeffbc4232ee7dff237354 || $prior == 5bfa88af9f3b58cb97349e7aa345b26b37c698c734557e51f9d530c3f0259d92 || $prior == 477411880c4779658bc16f9508edfe1817d58fc0abee4bc26e4fa29556526195 || $prior == 7f60f8b31505c7c707416f8c1eac503f980f9aaa839e2fb8b00d893e846090c8 || $prior == e5f3f7d0f5f2b00d528f2fb6957d1abf092fca5682fa36b2ac7ddc4090506322 || $prior == 80572ab1f8b121681b66dce39d4ede86c203d2a6ec46edc3a487ef1dc2e24ad2 || $prior == 265d7a2fb6cbd4c8b553c93b41935b0ade25d9566cd9eaaed8b0c334846c66fd || $prior == 9820c1c4d2f6c88356b40828a3ee984f11a0111ffaf72959c0601f9a90858b2b || $prior == 190348c78f7a49fa4a5ee23dc97cd97ec099ffc7936be1cbd093750a39056812 ]]
 if [[ ! -e $store/$prior.entry ]];then cp -p "$entry" "$store/$prior.entry";fi
 [[ $(sha256sum "$store/$prior.entry" | cut -d" " -f1) == "$prior" ]]
 same_site check "$A" "$old"
 launcher=$(mktemp /usr/local/bin/.dx-acceptance-244.XXXXXXXX)
 install -m 700 "$0" "$launcher"
 mv -Tf "$launcher" "$entry"
 echo 'INSTALLED dx-acceptance-244'
 exit 0
fi
if [[ $mode == update ]];then reclaim_stale;fi
if [[ $A == "$B" && -z $tool_pin ]];then echo "READY $B | ALREADY CURRENT";exit 0;fi
phase=disk
tmp_kib=$(df -Pk /tmp | awk 'END{print $4}')
site_kib=$(df -Pk "$R" | awk 'END{print $4}')
if [[ $tmp_kib -lt 2500000 || $site_kib -lt 600000 ]];then
 phase="disk | /tmp $tmp_kib/2500000 KiB | $R $site_kib/600000 KiB (free/required)"
 exit 1
fi
phase=source
init_source(){
 repository=$(mktemp -d /tmp/dx-update-git.XXXXXXXXXX)
 chown dxrework "$repository"
 git_remote init --quiet --template=
}
ref=refs/remotes/origin/$branch
cache=$store/source.bundle
cached=
init_source
if [[ -e $cache || -L $cache ]];then
 echo '正在校验本地源码缓存'
 if ! load_source_cache;then
  echo 'WARN 源码缓存不可用，重新完整下载' >&2
  cleanup
  init_source
 fi
fi
if [[ -n $cached ]];then
 echo "增量下载 ${cached:0:8} → ${B:0:8}"
else
 echo "首次完整下载 ${B:0:8}"
fi
if git_remote fetch --progress --no-tags "$remote" "refs/heads/$branch:$ref";then
 echo '下载完成，正在核对版本和完整性'
else
 rc=$?
 if [[ $rc == 124 ]];then echo '下载超时（60 分钟），未切换站点' >&2;fi
 exit "$rc"
fi
[[ $(git_remote rev-parse --verify "$ref^{commit}") == "$B" ]]
git_remote update-ref --no-deref HEAD "$B"
git_remote fsck --full --no-reflogs >/dev/null
git_remote merge-base --is-ancestor "$baseline" "$A"
git_remote merge-base --is-ancestor "$A" "$B"
if [[ $mode == update && $cached != "$B" ]];then
 echo '正在保存已校验的源码缓存'
 save_source_cache || echo 'WARN 本次缓存未保存，原缓存保持不变' >&2
fi
# A tool upgrade requires an independent caller-supplied digest. Never trust
# a changed root installer merely because it occurs in an application commit.
if [[ -n $tool_pin ]];then
 phase=installer
 candidate=$(mktemp "$store/installer.XXXXXXXXXX")
 git_remote show "$B:scripts/deploy/update-recovery244.sh" >"$candidate"
 [[ $(sha256sum "$candidate"|cut -d' ' -f1) == "$tool_pin" ]] || { echo 'STOP installer checksum';exit 1; }
 chmod 700 "$candidate"
 # Both commands reacquire the same locks and recheck the site and branch.
 cleanup
 repository=
 exec 7<&- 8>&- 9>&-
 /bin/bash "$candidate" install "$B"
 [[ $(sha256sum "$entry"|cut -d' ' -f1) == "$tool_pin" ]]
 /bin/bash "$candidate" update "$B"
 exit 0
fi
# A schema, dependency or host adapter change needs its own maintenance review.
phase=compatibility
echo '正在核对升级范围和迁移记录'
changes=$(git_remote diff --name-only --no-renames "$baseline" "$B")
# Reject any rewrite of installed SQL. Only additions with a matching manifest
# and both maintenance inventories may reach the offline maintenance step.
source_hash=$(git_remote show "$B:apps/api/src/platform/migration-manifest.json" | sha256sum | cut -d' ' -f1)
added=$(git_remote diff --name-only --no-renames --diff-filter=A "$baseline" "$B" -- apps/api/migrations/)
while read -r path;do
 case "$path" in
  apps/api/migrations/*.sql) grep -Fxq "$path" <<<"${added:-}" || exit 1;;
  apps/api/src/platform/migration-manifest.json) [[ -n ${added:-} ]] || exit 1;;
  apps/api/src/assets/*|apps/api/src/server.ts|*/.npmrc|*/package.json) echo "STOP runtime change";exit 1;;
  apps/web/src/*|apps/api/src/*|packages/contracts/src/*|packages/ui/src/*|packages/domain/src/*|packages/config/src/*|docs/*|tests/*|scripts/*|.github/*|AGENTS.md|README.md|"") ;;
  vitest.config.ts|vitest.business-chain.config.ts)
    # Only the reviewed SQL asset pairs through 0245, 0249, 0259 and 0262. Never mix the two test runners.
    case "$(git_remote rev-parse "$B:vitest.config.ts"):$(git_remote rev-parse "$B:vitest.business-chain.config.ts")" in
      c8b16a51c511b32a2a92003817fa02f46c57a578:0f2a817a889f3730c94aa1046a9408d66bccddde|\
      55391f4f175c80bb565e14e7ac96d38511079141:383e1e6bd1d2e4bf0b23a3ed19e90ed9aa90b155|\
      8e1432d365c187aef9ff62b37dfd3b848b5a0b6d:b37c780c1024d5846cba494e9a10076e2e9cff19|\
      1226b3906347f3d5a1ed838fcc813609f4648aff:b227bdc6b06e031ca9a75f8a42eebc4f18de8d41) ;;
      *) echo "STOP unreviewed test config";exit 1;;
    esac;;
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
 echo "正在准备构建依赖" >&3
 npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
 node scripts/deploy/prepare-acceptance-dependencies.mjs
 npm ls --depth=0
 echo "正在构建公共组件" >&3
 npm run build:packages
 echo "正在构建后端" >&3
 npm run build --workspace @dx-rework/api
 echo "正在构建前端" >&3
 npm run build --workspace @dx-rework/web -- --assetsDir "assets/${3:0:8}"
 ' -- "$R" "$build" "$B" 7<&- 8>&- 9>&- 3>&1 >"$log" 2>&1 || { echo "STOP build | $log"; exit 1; }
phase=stage
echo '正在准备回退文件并复核站点'
result=$(work stage "$A" "$old")
read -r bak next_hash upgrade target_schema <<<"$result"
[[ $bak =~ ^\.update244-[a-zA-Z0-9_-]+$ && $next_hash =~ ^[0-9a-f]{64}$ ]]
[[ $upgrade =~ ^[01]$ && $target_schema =~ ^[0-9]{4}_[a-z0-9_]+$ ]]
pin
online "$A" "$old"
plan_receipt
same_site check "$A" "$old"
echo "BACKUP $R/$bak/prior"
if ((upgrade));then
 phase=quiesce
 maintenance=1
 systemctl stop "$U" 7<&- 8>&- 9>&-
 phase=backup
 echo '正在备份测试库'
 work snapshot "$A" "$old"
 snapshot=1
 phase=migrate
 echo "正在升级数据库 $schema → $target_schema"
 work migrate "$A" "$old"
fi
phase=switch
echo '正在切换测试站并重启服务'
dirty=1
work apply "$A" "$old"
schema=$target_schema
phase=restart
if ((maintenance));then
 exposed=1
 start_site
else
 service_ok
 systemctl restart "$U" 7<&- 8>&- 9>&-
fi
phase=verify
echo '正在验证 API、HTTPS、页面和原账号'
for i in {1..50};do
 if [[ $(api 2>/dev/null || true) == "$B" ]] && [[ $(web api/version 2>/dev/null | version 2>/dev/null || true) == "$B" ]] && service_ok;then break;fi
 sleep 1
done
[[ $(api) == "$B" && $(web api/version | version) == "$B" ]]
same_site before-page "$B" "$next_hash"
work publish "$B" "$next_hash"
wait_live "$B" "$next_hash"
same_site check "$B" "$next_hash"
printf '%s\n' "$next_hash" >"$store/$B.site.tmp"
mv -T "$store/$B.site.tmp" "$store/$B.site"
maintenance=0
dirty=0
echo "READY $B | SAME PG16 55434 | $schema | API 3206 + HTTPS | 30d"
