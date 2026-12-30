import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { describe, expect, it } from "vitest";

const path = "scripts/deploy/update-recovery244.sh";
const tool = readFileSync(path, "utf8");
const before = "b02d6dfb800bc6d90462b99c29b7dfbe5142a85d";
const next = "5c208b82431b445c872d5c87b154f70c16030be5";

describe("0244 existing Acceptance update", () => {
  it.each(["", "main", "5c208b82", "../" + next, next.toUpperCase()])("rejects incomplete revision %s before site access", sha => {
    expect(spawnSync("bash", [path, "update", sha]).status).toBe(64);
  });

  it("pins just the approved remote head and rejects another branch at the same commit", () => {
    const fn = tool.slice(tool.indexOf("pin(){"), tool.indexOf("cleanup(){"));
    const probe = (ref: string, sha: string) => spawnSync("bash", ["-ec",
      'branch=unified-p-release-recovery-20261214; remote=fixture; B="$1"; row="$2"; git_remote(){ echo "$row"; }\n' + fn + "\npin",
      "--", next, sha + "\trefs/heads/" + ref,
    ]).status;
    expect(probe("unified-p-release-recovery-20261214", next)).toBe(0);
    expect(probe("main", next)).not.toBe(0);
    expect(probe("unified-p-release-recovery-20261214", before)).not.toBe(0);
  });

  it("refuses a different ledger, dependency or site adapter before building", () => {
    const rules = tool.slice(tool.indexOf('while read -r path;do'), tool.indexOf('[[ $(git_remote rev-parse "$B:scripts/'));
    const probe = (diff: string) => spawnSync("bash", ["-ec", 'changes="$1"\n' + rules, "--", diff]).status;
    const ui = "apps/web/src/development-document-fields.tsx";
    expect(probe(ui + "\npackages/contracts/src/digital-development.ts")).toBe(0);
    for (const file of ["apps/api/migrations/0245_change.sql", "apps/api/src/platform/migration-manifest.json",
      "apps/api/src/server.ts", "package-lock.json", "apps/api/package.json", ".npmrc"]) {
      expect(probe(ui + "\n" + file)).not.toBe(0);
    }
  });

  it("accepts the installed pre-fix launcher and refuses unknown predecessors", () => {
    const check = tool.slice(tool.indexOf(" [[ $prior =="), tool.indexOf(" if [[ ! -e $store/$prior.entry"));
    const probe = (sha: string) => spawnSync("bash", ["-ec", 'prior="$1"\n' + check, "--", sha]).status;
    expect(probe("f8e55e1751fa7bd56697bbb4ac94d75b91d4e4a6a76f07816c109626781471f6")).toBe(0);
    expect(probe("197ca02cbc5c7617378124162904e132b9c9530f75aeffbc4232ee7dff237354")).toBe(0);
    expect(probe("5bfa88af9f3b58cb97349e7aa345b26b37c698c734557e51f9d530c3f0259d92")).toBe(0);
    expect(probe("80572ab1f8b121681b66dce39d4ede86c203d2a6ec46edc3a487ef1dc2e24ad2")).toBe(0);
    expect(probe("265d7a2fb6cbd4c8b553c93b41935b0ade25d9566cd9eaaed8b0c334846c66fd")).toBe(0);
    expect(probe("7f60f8b31505c7c707416f8c1eac503f980f9aaa839e2fb8b00d893e846090c8")).toBe(0);
    const installed = "c37dba37b80f5a4c7c5f658ff8fadc16cbfad94a41f31a43b9be9836735de2e0";
    expect(probe(installed)).toBe(0);
    expect(probe(installed.slice(0, -1) + "1")).not.toBe(0);
    expect(probe("0".repeat(64))).not.toBe(0);
  });

  it("requires both reviewed Vitest blobs and blocks any unreviewed root config", () => {
    const rules = tool.slice(tool.indexOf("while read -r path;do"), tool.indexOf('[[ $(git_remote rev-parse "$B:scripts/'));
    const files = ["vitest.config.ts", "vitest.business-chain.config.ts"];
    const probe = (diff: string, changed = "") => spawnSync("bash", ["-euc",
      'B=candidate; changes="$1"; changed="$2"; git_remote(){\n' +
      'if [[ "$2" == "candidate:$changed" ]]; then echo unreviewed; return; fi\n' +
      'case "$2" in\n' +
      'candidate:vitest.config.ts) echo c8b16a51c511b32a2a92003817fa02f46c57a578;;\n' +
      'candidate:vitest.business-chain.config.ts) echo 0f2a817a889f3730c94aa1046a9408d66bccddde;;\n' +
      '*) return 1;; esac; }\n' + rules, "--", diff, changed,
    ], { encoding: "utf8" });
    expect(probe(files.join("\n")).status).toBe(0);
    const pins = files.map(file => execFileSync("git", ["hash-object", file], {encoding:"utf8"}).trim());
    const actual = (a:string,b:string) => spawnSync("bash", ["-euc",
      'B=candidate; changes="$1"; git_remote(){ if [[ "$2" == candidate:vitest.config.ts ]];then echo "$ordinary";else echo "$business";fi; }\n' + rules,
      "--", files.join("\n")], {env:{...process.env,ordinary:a,business:b}}).status;
    expect(actual(pins[0]!,pins[1]!)).toBe(0);
    expect(actual("8e1432d365c187aef9ff62b37dfd3b848b5a0b6d","b37c780c1024d5846cba494e9a10076e2e9cff19")).toBe(0);
    expect(actual("55391f4f175c80bb565e14e7ac96d38511079141","383e1e6bd1d2e4bf0b23a3ed19e90ed9aa90b155")).toBe(0);
    expect(actual(pins[0]!,"383e1e6bd1d2e4bf0b23a3ed19e90ed9aa90b155")).not.toBe(0);
    expect(actual("55391f4f175c80bb565e14e7ac96d38511079141",pins[1]!)).not.toBe(0);
    expect(actual(pins[0]!,"0f2a817a889f3730c94aa1046a9408d66bccddde")).not.toBe(0);
    expect(actual("c8b16a51c511b32a2a92003817fa02f46c57a578",pins[1]!)).not.toBe(0);
    for (const file of files) {
      for (const changed of files) {
        const rejected = probe(file, changed);
        expect(rejected.status).not.toBe(0);
        expect(rejected.stdout).toContain("STOP unreviewed test config");
      }
    }
    expect(probe("vitest.unreviewed.config.ts").status).not.toBe(0);
  });

  it("sets the existing #921 TTL exactly once and rejects a conflicting setting", () => {
    const worker = tool.split("<<'PY'\n")[1].split("\nPY\n")[0];
    execFileSync("python3", ["-IBS", "-c", "import sys,ast;ast.parse(sys.stdin.read(),feature_version=(3,6))"], {input: worker});
    const block = worker.slice(worker.indexOf("    assert launch.count(A)"), worker.indexOf('    (new / "acceptance.mjs").write_text'));
    const program = 'import sys,re\ndef select(launch,A,B,stamp):\n' + block + '    return launch\n' +
      'a,b=sys.argv[1:]\ns=sys.stdin.read()\nfor x,y in ((a,b),(b,a)):s=select(s,x,y,"2026-12-16T07:00:00Z")\nprint(s)';
    const apply = (input: string) => spawnSync("python3", ["-IBS", "-c", program, before, next], {input,encoding:"utf8"});
    const initial = "GIT_SHA:'"+before+"',BUILD_TIME:'2026-12-16T01:00:00Z',SESSION_COOKIE_SECURE:'true'";
    const result = apply(initial);
    expect(result.status).toBe(0);
    expect(result.stdout.match(/SESSION_TTL_SECONDS:'2592000'/g)).toHaveLength(1);
    expect(apply(initial+",SESSION_TTL_SECONDS:'28800'").status).not.toBe(0);
  });
});

describe("0244 identity continuity", () => {
  const ledger = "PG 244/244 323e94c9b0aa41551d5a609878ec4cb150dbbf40480fe8d67da0ac840b1c3619 UAT identities ";
  const history = tool.slice(tool.indexOf("import json"),tool.indexOf("# Maintenance runs"));
  const report = tool.slice(tool.indexOf("    match = re.fullmatch("), tool.lastIndexOf('    js = r"""'));
  const parse = (line: string) => spawnSync("python3", ["-IBS", "-c",
    'import re,sys,hashlib\nfrom pathlib import Path as P\nh=lambda data:hashlib.sha256(data).hexdigest()\nS=P(".")\n'+history+'\ncurrent=history(S)[:244]\nhistory=lambda _:current\nreport=sys.stdin.buffer.read()\nif True:\n' + report + '    print(match.group(1).decode())',
  ], {input:line,encoding:"utf8"});
  it("accepts the actual ops count without relaxing the pinned ledger", () => {
    for(const count of ["27","28","103"]) expect(parse(ledger+count).stdout.trim()).toBe(count);
    for(const bad of [ledger,ledger+"28 extra",ledger+"-1",ledger.replace("244/244","243/244")+"28",
      ledger.replace("323e","320e")+"28",ledger+"27\n"+ledger+"28"]) expect(parse(bad).status).not.toBe(0);
  });
  const guard = tool.slice(tool.indexOf("async function verifyUsers("),tool.lastIndexOf(";(async()=>{"));
  const digest = tool.slice(tool.indexOf(" const count=rows.filter"),tool.lastIndexOf("})().catch("));
  const read = (change = "") => spawnSync(process.execPath, ["-e", `
    const a=require('assert/strict'),hash=data=>require('crypto').createHash('sha256').update(data).digest('hex')
    const corp='uat-recovery244',q={rows:[{oid:1}]},grants=[],required=new Map([['root','owner_group']])
    const rows=['root','extra'].map((alias,id)=>({id,user_id:id,provider:'dingtalk',corp_id:corp,
      provider_user_id:'uat-'+alias,union_id:'uat-union-'+alias,root:id===0,active:true,employed:true,enabled:true,manual_access_disabled:false}))
    const auth=[['owner_group'],['new_role']].map(businessRoles=>({businessRoles,capabilities:['read','write'],
      effectiveWriteCapabilities:['write'],readOnlyModules:[]}))
    ${guard}
    ;(async()=>{
      ${change}
      await verifyUsers(rows,required,corp,{loadAuthorization:async(_,id)=>auth[id]},null)
      const original=hash(JSON.stringify([rows,grants]))
      ${digest}
    })().catch(()=>process.exitCode=1)
  `],{encoding:"utf8"});
  it("compares the same account, availability, assigned work and effective authority even at equal counts", () => {
    const original=read();
    expect(original.status).toBe(0);
    expect(read("auth[1].capabilities.reverse()").stdout).toBe(original.stdout);
    for (const change of ["rows.pop()","rows[1].id=42","rows[1].enabled=false","rows[1].manual_access_disabled=true",
      "rows[1].active=false","rows[1].employed=false","auth[1].businessRoles=['other_role']",
      "auth[1].capabilities.pop()","auth[1].effectiveWriteCapabilities=[]","auth[1].readOnlyModules=['sourcing']",
      "grants.push({scope_id:'other'})"]) {
      const result=read(change);
      expect(result.status,change).toBe(0);
      expect(result.stdout,change).not.toBe(original.stdout);
    }
  });
  it("requires standard identities, their active role, correct root and isolated bindings", () => {
    for(const change of ["rows.shift()","auth[0].businessRoles=[]","rows[0].enabled=false","rows[0].root=false",
      "rows[1].user_id=0","rows[1].corp_id='foreign'","rows[1].union_id='foreign'","rows[1].provider_user_id='foreign'"])
      expect(read(change).status,change).not.toBe(0);
  });
  it("rejects a changed proof before switch, before publishing, after publishing and during recovery", () => {
    const same=tool.slice(tool.indexOf("same_site(){"),tool.indexOf("phase=preflight-service"));
    const probe=(after:string)=>spawnSync("bash",["-ec",'schema=old;old_schema=old;proof="28 a";work(){ echo "$out"; }\n'+same+'\nsame_site check'],{env:{out:after}});
    expect(probe("28 a").status).toBe(0);
    expect(probe("28 b").status).not.toBe(0);
    expect(tool).toContain('same_site check "$A" "$old"\necho "BACKUP');
    expect(tool).toContain('same_site before-page "$B" "$next_hash"\nwork publish');
    expect(tool).toContain('same_site check "$B" "$next_hash"\nprintf');
    expect(tool).toContain('wait_live "$A" "$old" && same_site check "$A" "$old"');
  });
});

describe("approved recovery244 upgrade", () => {
  const block = tool.slice(tool.indexOf("import json"), tool.indexOf("# Maintenance runs"));
  const check = (change: string) => spawnSync("python3", ["-IBS", "-c", `
import re, hashlib
from pathlib import Path as P
h=lambda data:hashlib.sha256(data).hexdigest()
${block}
old=history(P("."))[:244]
v="0245_example"
row=dict(version=v, checksum=h(b"example"))
plan=dict(**row,strategy="quiesce-backup-transactional-ddl",onlineCompatible=False)
targets=[*old,row]
history=lambda _: targets
class Source:
    def __truediv__(self,key):
        self.key=key
        return self
    def read_text(self):
        return json.dumps([plan] if "main-maintenance" in self.key else {v:row})
${change}
new=upgrade_rows(Source(),old)
launch="files.length===244 rows.length===244 PG 244/244 "+anchor
value=update_launcher(launch,old,new)
assert ("PG 245/245 "+ledger_hash(new)) in value
assert re.fullmatch(report_pattern(new),("PG 245/245 "+ledger_hash(new)+" UAT identities 28").encode())
assert not re.fullmatch(report_pattern(old),("PG 245/245 "+ledger_hash(new)+" UAT identities 28").encode())
assert update_launcher(value,new,new)==value
`]);
  it("binds both approvals to the extension while pinning the full old history and repeated launcher", () => {
    expect(check("").status).toBe(0);
    for (const change of ["plan['checksum']='0'*64", "plan['onlineCompatible']=True",
      "targets[0]=row", "targets.pop(1)", "targets.append(dict(version='0246_unapproved',checksum='a'*64))",
      "row['checksum']='1'*64"]) expect(check(change).status,change).not.toBe(0);
  });
  it("requires the backup before migration and checks post-switch writes before database rollback", () => {
    expect(tool.indexOf('work snapshot "')).toBeGreaterThan(tool.indexOf('phase=quiesce'));
    expect(tool.indexOf('work migrate "')).toBeGreaterThan(tool.indexOf('work snapshot "'));
    expect(tool.indexOf('work rollback-db "')).toBeGreaterThan(tool.indexOf('work check-writes "'));
    expect(tool).toContain("assert cold_digest(backup) == expected");
    expect(tool).not.toContain("ops prepare-empty");
  });
});

describe("0248 restores warehouse-only receiving at the recovery244 boundary", () => {
  it("removes only the withdrawn authority, retaining valid shared roles and independent grants", () => {
    const project = tool.slice(tool.indexOf("async function projectReceipt"), tool.indexOf("async function verifyUsers"));
    const check = spawnSync(process.execPath, ["-e", `
      const a=require('assert/strict')
      ${project}
      ;(async()=>{
        const row=(user_id,roles)=>({businessRoles:roles,user_id,capabilities:["old","receiving:create"],effectiveWriteCapabilities:["old","receiving:create"]})
        const rows=[row(1,["warehouse_receiver"]),row(2,["tail_supervisor"]),row(3,["tail_supervisor","warehouse_receiver"]),row(4,["worker"])]
        const original=structuredClone(rows)
        const db={query:async(sql,[id])=>{
          a.match(sql,/WITH role_capabilities AS/)
          a.ok(sql.includes("role_code='tail_supervisor' AND capability='receiving:create'"))
          return id===2 ? {capabilities:["old"],effectiveWriteCapabilities:["old"]} : original[id-1]
        }}
        const store={loadAuthorization:(db,id)=>db.query("SELECT * FROM role_capabilities",[id])}
        await projectReceipt(rows,db,store)
        a.deepEqual(rows[1],{...original[1],capabilities:["old"],effectiveWriteCapabilities:["old"]})
        for(const i of [0,2,3])a.deepEqual(rows[i],original[i])
        await a.rejects(()=>projectReceipt(rows,db,{loadAuthorization:async()=>({capabilities:[],effectiveWriteCapabilities:[]})}))
      })().catch(()=>process.exitCode=1)
    `]);
    expect(check.status).toBe(0);
  });
  it("requires the original proof before stopping and on rollback, and the projected proof only on the target", () => {
    const functions = tool.slice(tool.indexOf("next_proof="), tool.indexOf("phase=preflight-service"));
    const check = (step:string) => spawnSync("bash", ["-euc", `
      A=a;old=b;old_schema=0247_tail_supervisor_order_receiving;schema=$old_schema
      target_schema=0248_restore_warehouse_receiving; proof="29 $schema before"; digest=${'f'.repeat(64)}
      proposed="$proof $digest"; out=$proof
      work(){ if [[ $1 == plan-receipt ]]; then echo "$proposed";else echo "$out";fi; }
      ${functions}
      ${step}
    `]).status;
    const run = 'plan_receipt; same_site check; schema=$target_schema; out="29 $schema $digest"; same_site before-page; ';
    expect(check(run+'schema=$old_schema; out=$proof; same_site check')).toBe(0);
    expect(check('proposed="changed $digest"; plan_receipt')).not.toBe(0);
    expect(check('target_schema=0248_other; '+run+'true')).not.toBe(0);
    expect(check('old_schema=0246_po_customer_delivery_date; proof="29 $old_schema before"; plan_receipt; schema=$target_schema; out="29 $schema before"; same_site check')).toBe(0);
    expect(check('old_schema=0246_po_customer_delivery_date; proof="29 $old_schema before"; plan_receipt; schema=$target_schema; out="29 $schema $digest"; same_site check')).not.toBe(0);
    expect(check(run+'out="29 $schema changed"; same_site check')).not.toBe(0);
    expect(check(run+'schema=$old_schema; out="29 $schema $digest"; same_site check')).not.toBe(0);
  });
});

describe("0252 finance review on the existing Acceptance site", () => {
  it("accepts the 0251 launcher and pins the one added migration to the reviewed SQL", () => {
    const prior=tool.slice(tool.indexOf(" [[ $prior =="),tool.indexOf(" if [[ ! -e $store/$prior.entry"));
    expect(spawnSync("bash",["-ec","prior=477411880c4779658bc16f9508edfe1817d58fc0abee4bc26e4fa29556526195\n"+prior]).status).toBe(0);
    const plan=tool.slice(tool.indexOf("        old_rows = history(S)\n",tool.indexOf('if act == "plan-receipt":')),tool.indexOf('    report = sp.check_output(["./ops"'));
    const verify=(tamper:string)=>spawnSync("python3",["-IBS","-c",`
from pathlib import Path as P
import hashlib
v="0252_cost_sheet_reviews"
old=[{"version":"0251_cost_fee_defaults"}]
new=old+[{"version":v,"checksum":hashlib.sha256(P("apps/api/migrations/"+v+".sql").read_bytes()).hexdigest()}]
S=P("site244")
b="backup"
history=lambda x:old if x==S else new
${tamper}
if True:
    if True:
${plan}
assert cost_review
`]).status;
    expect(verify("")).toBe(0);
    for(const drift of ['new[-1]["checksum"]="0"*64','new.append(new[-1])','old[0]["version"]="other"'])expect(verify(drift)).not.toBe(0);
  });
  it("projects only the enabled director role, leaves all other grants untouched and rejects prior grants", () => {
    const project=tool.slice(tool.indexOf("function projectCostReview"),tool.indexOf("async function verifyUsers"));
    execFileSync(process.execPath,["-e",`
      const a=require("assert/strict")
      ${project}
      const roles=[["finance_director","staff"],["finance_read"],["factory_payables"],["owner_group"]]
      const rows=roles.map(businessRoles=>({businessRoles,capabilities:["a","z"],effectiveWriteCapabilities:["z"],direct:[],readOnlyModules:["sourcing"]}))
      const expected=structuredClone(rows)
      expected[0].capabilities.splice(1,0,"cost_sheet:review")
      expected[0].effectiveWriteCapabilities.unshift("cost_sheet:review")
      projectCostReview(rows)
      a.deepEqual(rows,expected)
      a.throws(()=>projectCostReview(rows))
    `]);
  });
  it("accepts the predicted proof only on 0252 and requires the old identity set after rollback", () => {
    const functions=tool.slice(tool.indexOf("next_proof="),tool.indexOf("phase=preflight-service"));
    const run=(before:string,after:string)=>spawnSync("bash",["-euc",`
      A=a; old=b; old_schema=0251_cost_fee_defaults; schema=$old_schema
      target_schema=0252_cost_sheet_reviews; proof="30 $schema before"; digest=${"d".repeat(64)}; out=$proof
      work(){ if [[ $1 == plan-receipt ]];then echo "$proof $digest";else echo "$out";fi; }
      ${functions}
      ${before}
      plan_receipt; same_site check; schema=$target_schema; out="30 $schema $digest"; same_site before-page
      ${after}
    `]).status;
    expect(run("","schema=$old_schema; out=$proof; same_site check")).toBe(0);
    expect(run("target_schema=0253_other","")).not.toBe(0);
    for(const change of ['out="30 $schema drift"','out="29 $schema $digest"','schema=$old_schema; out="30 $schema $digest"'])
      expect(run("",change+"; same_site check")).not.toBe(0);
  });
});

describe("recovery244 temporary build lifecycle", () => {
  // Use the real EXIT and signal handlers. Only simulate services and the worker.
  const handlers=tool.slice(tool.indexOf("cleanup(){"),tool.indexOf("next_proof="));
  const run=(command:string,code:number,keepGit=false)=>{
    const root=mkdtempSync(join(tmpdir(),"recovery244-"));
    try{
      const probe=spawnSync("bash",["-c",`
        set -Eeuo pipefail
        cd "$1"
        A=previous B=next old=previous-hash next_hash=target-hash
        R=$PWD bak=.update244-test old_schema=old phase=build U=test
        dirty=0 maintenance=0 snapshot=0 exposed=0
        repository=$PWD/dx-update-git.1234567890
        build=$PWD/dx-acceptance-source.ABc1234567
        mkdir -p "$repository" "$build/node_modules" dx-acceptance-source.0000000000 "$bak/prior" "$bak/pg16" state/attachments
        touch "$bak/prior/original" "$bak/pg16/backup" state/attachments/keep
        ln -s "$PWD/state" "$build/node_modules/link"
        ${handlers.replaceAll('/tmp/',root+'/')}
        work(){ echo "work $1"; }
        start_site(){ echo restart; }
        wait_live(){ return 0; }
        same_site(){ return 0; }
        ${command}
      `,"--",root],{encoding:"utf8"});
      expect(probe.status,probe.stderr).toBe(code);
      for(const p of ["dx-acceptance-source.0000000000",".update244-test/prior/original",
        ".update244-test/pg16/backup","state/attachments/keep"])
        expect(existsSync(join(root,p)),p).toBe(true);
      expect(existsSync(join(root,"dx-update-git.1234567890"))).toBe(keepGit);
      expect(existsSync(join(root,"dx-acceptance-source.ABc1234567"))).toBe(false);
      return probe;
    }finally{rmSync(root,{recursive:true,force:true});}
  };
  it("removes both workspaces on success and preserves the original build failure code",()=>{
    run("true",0);
    expect(run("exit 17",17).stderr).toContain("STOP build");
  });
  it("cleans interrupted work and retains the service recovery order and failure status",()=>{
    run("kill -TERM $$",130);
    const live="dirty=1;maintenance=1;snapshot=1;phase=verify;";
    expect(run(live+"exit 9",9).stdout).toContain("work restore\nwork rollback-db\nrestart\nRESTORED");
    expect(run(live+"work(){ return 1; };exit 9",2).stdout).toContain("STOP restore-files");
  });
  it("does not let cleanup errors mask recovery or skip the other directory",()=>{
    const p=run('rm(){ if [[ "$*" == *dx-update-git.* ]];then return 1;fi;command rm "$@"; };dirty=1;maintenance=1;exit 7',7,true);
    expect(p.stderr).toContain("WARN");
    expect(p.stdout).toContain("RESTORED");
  });
  it("identifies insufficient space before fetch and accepts the exact original limits",()=>{
    const check=tool.slice(tool.indexOf('if [[ $A == "$B" && -z $tool_pin'),tool.indexOf("init_source(){"));
    const probe=(tmp:number,site:number)=>spawnSync("bash",["-euc",`
      A=old B=next R=/site phase=source tool_pin=
      df(){ if [[ $2 == /tmp ]];then echo x x x ${tmp};else echo x x x ${site};fi; }
      trap 'echo "$phase"' EXIT
      ${check}
    `],{encoding:"utf8"});
    expect(probe(2500000,600000).status).toBe(0);
    for(const p of [probe(2499999,600000),probe(2500000,599999)]){
      expect(p.status).not.toBe(0);
      expect(p.stdout+p.stderr).toContain("disk");
    }
  });
});

describe("recovery244 interrupted builds and pinned tool upgrades",()=>{
  it("reclaims only old matching builds and Git directories",()=>{
    const root=mkdtempSync(join(tmpdir(),"recovery244-stale-"));
    try{
      const code=tool.slice(tool.indexOf("reclaim_stale(){"),tool.indexOf("start_site(){"));
      const branch="unified-p-release-recovery-20261214";
      const run=spawnSync("bash",["-ec",`
        root=$1 branch=$2
        cd "$root"
        umask 077
        for id in abc1234567 incomplete differentF short1 hasMount01 hasBackup1 justMade01 badMode001;do
          p=dx-acceptance-source.$id
          mkdir -p "$p/scripts/deploy" "$p/node_modules"
          cp "$3" "$p/scripts/deploy/prepare-acceptance-dependencies.mjs"
          cp "$4" "$p/scripts/deploy/update-recovery244.sh"
          if [[ $id == incomplete ]];then rm "$p/scripts/deploy/update-recovery244.sh";fi
          if [[ $id == differentF ]];then echo changed >> "$p/scripts/deploy/prepare-acceptance-dependencies.mjs";fi
          if [[ $id == badMode001 ]];then chmod 755 "$p";fi
          if [[ $id == hasBackup1 ]];then mkdir "$p/.acceptance-preflight";fi
          if [[ $id != justMade01 ]];then touch -d '3 hours ago' "$p";fi
        done
        mkdir state
        touch state/receipt
        ln -s "$root/state" dx-acceptance-source.abc1234567/node_modules/link
        ln -s "$root/state" dx-acceptance-source.symlink001
        for id in original01 otherRef01;do
          p=dx-update-git.$id
          mkdir -p "$p/.git/refs/remotes/origin"
          echo ${before} >"$p/.git/HEAD"
          echo ${before} >"$p/.git/refs/remotes/origin/$branch"
          if [[ $id == otherRef01 ]];then mv "$p/.git/refs/remotes/origin/$branch" "$p/.git/refs/remotes/origin/main";fi
          touch -d '3 hours ago' "$p"
        done
        echo "1 2 3 4 $root/dx-acceptance-source.hasMount01/node_modules " >mountinfo
        runuser(){ shift 3; "$@"; }
        ${code.replaceAll('"/tmp"','"'+root+'"').replace('"/proc/self/mountinfo"','"'+root+'/mountinfo"').replace('st_gid != 0','st_gid != os.getgid()').replaceAll("7<&- 8>&- 9>&-","")}
        reclaim_stale
        reclaim_stale
      `,"--",root,branch,join(process.cwd(),"scripts/deploy/prepare-acceptance-dependencies.mjs"),join(process.cwd(),path)],{encoding:"utf8"});
      expect(run.status,run.stderr).toBe(0);
      expect(existsSync(join(root,"dx-acceptance-source.abc1234567"))).toBe(false);
      expect(existsSync(join(root,"dx-update-git.original01"))).toBe(false);
      for(const id of ["incomplete","differentF","short1","hasMount01","hasBackup1","justMade01","badMode001","symlink001"]){
        expect(existsSync(join(root,"dx-acceptance-source."+id)),id).toBe(true);
      }
      for(const item of ["state/receipt","dx-update-git.otherRef01"])expect(existsSync(join(root,item))).toBe(true);
    }finally{rmSync(root,{recursive:true,force:true});}
  });
  it("rejects an invalid installer pin and never upgrades during diagnostics or installation",()=>{
    for(const [mode,pin] of [["install","a".repeat(64)],["diagnose","a".repeat(64)],["update","abc"],["update",""],["update","A".repeat(64)]]){
      expect(spawnSync("bash",[path,mode,next,pin]).status).toBe(64);
    }
  });
  it("checks the exact SHA256 before handing the target to the installer and updater",()=>{
    const block=tool.slice(tool.indexOf('if [[ -n $tool_pin ]]'),tool.indexOf("# A schema, dependency"));
    const root=mkdtempSync(join(tmpdir(),"recovery244-pin-"));
    try{
      const script=`set -euo pipefail
        store=$1 B=$2 entry=$1/entry
        touch "$entry"
        cd "$store"
        echo 'echo "$1 $2" >>log; if [[ $1 == install ]];then cp "$0" "$entry";fi' >code
        export entry
        tool_pin=$(sha256sum code|cut -d' ' -f1)
        git_remote(){ test "$1 $2" = "show $B:scripts/deploy/update-recovery244.sh";cat code; }
        build= repository= candidate= phase=installer dirty=0 maintenance=0
        ${tool.slice(tool.indexOf("cleanup(){"),tool.indexOf("next_proof="))}
        if [[ $3 == bad ]];then echo '#changed' >>code;fi
        ${block}
        exit 13`;
      const probe=(pin:string)=>spawnSync("bash",["-c",script,"--",root,next,pin],{encoding:"utf8"});
      expect(probe("bad").status).toBe(1);
      expect(existsSync(join(root,"log"))).toBe(false);
      expect(readdirSync(root).filter(p=>p.startsWith("installer."))).toEqual([]);
      const ok=probe("ok");
      expect(ok.status,ok.stderr).toBe(0);
      expect(readdirSync(root).filter(p=>p.startsWith("installer."))).toEqual([]);
      expect(readFileSync(join(root,"log"),"utf8")).toBe("install "+next+"\nupdate "+next+"\n");
    }finally{rmSync(root,{recursive:true,force:true});}
  });
});

describe("recovery244 incremental source", () => {
  const gitFns = tool.slice(tool.indexOf("git_remote(){"), tool.indexOf("reclaim_stale(){"));
  const fetchSource = tool.slice(tool.indexOf("init_source(){"),tool.indexOf("# A tool upgrade"));
  const branch = "unified-p-release-recovery-20261214";
  // Only replace the two OS accounts and SSH transport. Execute the real Git
  // commands, timeout, pin, ancestry, integrity, cache and cleanup paths.
  const exercise = (check: (run: (mode: string, sha?: string) => SpawnSyncReturns<string>,
    root: string, a: string, b: string) => void) => {
    const root = mkdtempSync(join(tmpdir(), "recovery244-local-"));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", ...args], {encoding:"utf8"}).trim();
    const probe = (mode: string, sha = "") => spawnSync("bash", ["-c", `
      set -Eeuo pipefail
      umask 077
      store=$1 branch=$2 A=$3 B=$4 test_mode=$5
      baseline=$A remote=file://$store mode=update build= repository= cache_tmp=
      exec 7</dev/null 8>/dev/null 9>/dev/null
      chown(){ [[ $1 == dxrework ]]; }
      runuser(){
        while [[ $1 != timeout ]];do shift;done
        if [[ $8 == fetch ]];then
          echo "fetch $4 $9"
          if [[ $test_mode == timeout ]];then return 124;fi
          export GIT_TRACE_PACKFILE="$store/$test_mode.pack"
        elif [[ $4 != 300 ]];then return 92
        elif [[ $test_mode == save-error && "$*" == *"bundle create"* ]];then return 93
        fi
        "$@"
      }
      ${gitFns.replaceAll("/tmp/",root+"/")}
      trap cleanup EXIT
      pin
      ${fetchSource.replaceAll("/tmp/",root+"/")}
      git_remote rev-parse HEAD
    `, "--", root, branch, a, sha || git("rev-parse","HEAD"), mode], {encoding:"utf8"});
    const a = (() => {
      git("init","-q","--template=","-b",branch);
      git("commit","-q","--allow-empty","-m","first");
      return git("rev-parse","HEAD");
    })();
    try {
      const initial = probe("first");
      expect(initial.status, initial.stderr).toBe(0);
      expect(initial.stdout).toContain("首次完整下载");
      expect(initial.stdout).toContain("fetch 3600 --progress");
      git("commit","-q","--allow-empty","-m","second");
      check(probe, root, a, git("rev-parse","HEAD"));
      expect(readdirSync(root).filter(p=>p.startsWith("dx-update-git.") || (p.startsWith("source.") && p!=="source.bundle"))).toEqual([]);
    } finally { rmSync(root,{recursive:true,force:true}); }
  };
  it("imports only the verified ref, downloads the delta and reuses it after cleanup",()=>{
    exercise((run,root,a,b)=>{
      const delta=run("delta");
      expect(delta.status,delta.stderr).toBe(0);
      expect(delta.stdout).toContain("增量下载 "+a.slice(0,8));
      expect(delta.stdout).toContain(b);
      // The wire pack carries only the second commit, not its parent/tree.
      expect(readFileSync(join(root,"delta.pack")).readUInt32BE(8)).toBe(1);
      const repeat=run("repeat");
      expect(repeat.status,repeat.stderr).toBe(0);
      expect(repeat.stdout).toContain("增量下载 "+b.slice(0,8));
      const trace=join(root,"repeat.pack");
      expect(existsSync(trace) ? readFileSync(trace).length : 0).toBe(0);
    });
  });
  it("rejects a moved pin, keeps the last verified cache on timeout or save failure and permits retry",()=>{
    exercise((run,root,a,b)=>{
      const bundle=join(root,"source.bundle");
      const original=readFileSync(bundle);
      expect(run("moved",a).status).not.toBe(0);
      const timed=run("timeout");
      expect(timed.status).toBe(124);
      expect(timed.stderr).toContain("下载超时");
      expect(readFileSync(bundle)).toEqual(original);
      const failed=run("save-error");
      expect(failed.status,failed.stderr).toBe(0);
      expect(failed.stdout).toContain(b);
      expect(failed.stderr).toContain("未保存");
      expect(readFileSync(bundle)).toEqual(original);
      const retry=run("retry");
      expect(retry.status,retry.stderr).toBe(0);
      expect(retry.stdout).toContain("增量下载 "+a.slice(0,8));
    });
  });
  it("falls back to a new empty repository after a damaged bundle, then checks the exact head",()=>{
    exercise((run,root,_a,b)=>{
      writeFileSync(join(root,"source.bundle"),"invalid bundle");
      const fresh=run("fresh");
      expect(fresh.status,fresh.stderr).toBe(0);
      expect(fresh.stderr).toContain("缓存不可用");
      expect(fresh.stdout).toContain("首次完整下载");
      expect(fresh.stdout).toContain(b);
      expect(run("next").stdout).toContain("增量下载 "+b.slice(0,8));
    });
  });
});
