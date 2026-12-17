#!/bin/bash
# One fixed synthetic worker for recovery244. Never update, repair or reuse any existing identity.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID == 0 && $# == 0 ]] || exit 64
cd /
R=/opt/dx-rework-acceptance/recovery244
tool=/usr/local/bin/dx-acceptance-244
[[ $(sha256sum "$tool"|cut -d' ' -f1) == 9820c1c4d2f6c88356b40828a3ee984f11a0111ffaf72959c0601f9a90858b2b ]] ||
 { echo 'STOP install #1250 first';exit 1; }
version(){
 curl -qfsS --noproxy '*' --max-time 5 http://127.0.0.1:3206/version |
 /usr/bin/python3 -IBS -c 'import json,sys;print(json.load(sys.stdin)["gitSha"])'
}
live=$(version)
case "$live" in
 3953bc62810da6f1beef4015ed3eda2e94ff450e|e520db552224bc1b6771802885599cf2c9a49d94) ;;
 *) echo 'STOP unexpected application version';exit 1;;
esac
"$tool" diagnose "$live"
(
 exec 9>>/run/dx-acceptance-recovery244.lock
 flock -n 9 || { echo 'STOP busy';exit 1; }
 [[ $(version) == "$live" && $(realpath "$R") == "$R" ]]
 cd "$R"
 runuser -u dxacceptance -- env -i PATH="$PATH" "$(sed -n '2p' settings)" - 9>&- <<'JS'
const fs=require("node:fs"), {randomUUID}=require("node:crypto")
const {Client}=require("./site244/node_modules/pg")
const corp="uat-recovery244",userId="5c64708b-e912-44ef-a096-afb9cca29e74"
const name="[UAT] 板房师傅乙",role="pattern_room_worker"
const provider="uat-pattern-room-worker-b",union="uat-union-pattern-room-worker-b"
const db=new Client({host:"127.0.0.1",port:55434,user:"acc244_app",database:"dx_rework_acceptance_recovery244",
 password:fs.readFileSync("state/app","utf8").trim(),connectionTimeoutMillis:4000,
 options:"-c statement_timeout=8000 -c lock_timeout=4000 -c idle_in_transaction_session_timeout=15000"})
let step="site"
const check=truth=>{if(!truth)throw Error("guard")}
const rows=async(sql,params=[])=>(await db.query(sql,params)).rows
const person=()=>rows("SELECT person_type,active,app_user_id,display_name FROM business_people WHERE app_user_id=$1 OR display_name=$2",[userId,name])
const bindings=()=>rows(`SELECT i.user_id,i.provider,i.provider_user_id,i.union_id,i.corp_id,i.active,i.employed,
 u.display_name,u.enabled,u.manual_access_disabled FROM identity_mappings i JOIN app_users u ON u.id=i.user_id
 WHERE i.user_id=$1 OR i.provider_user_id=$2 OR i.union_id=$3 OR u.display_name=$4`,[userId,provider,union,name])
// The installed role service uses independent transactions. Nest them under the identity transaction.
const scope={
 query:db.query.bind(db),
 connect:async()=>({
   release(){},
   query(sql,args){
     if(sql==="BEGIN") return db.query("SAVEPOINT role_service")
     if(sql==="COMMIT") return db.query("RELEASE SAVEPOINT role_service")
     if(sql==="ROLLBACK") return db.query("ROLLBACK TO SAVEPOINT role_service")
     return db.query(sql,args)
   }
 })
}
async function run(){
 check(process.getuid()!==0 && process.cwd()==="/opt/dx-rework-acceptance/recovery244")
 const dir="./site244/apps/api/dist/"
 const {WorkerAwareAccessMasterDataService}=await import(dir+"access/worker-aware-access-service.js")
 const {OperationEventRepository}=await import(dir+"tools/repositories.js")
 const {DigitalProductionAccessPolicy}=await import(dir+"production-platform/access-policy.js")
 const {PostgresAuthStore}=await import(dir+"auth/postgres-store.js")
 await db.connect()
 await db.query("BEGIN ISOLATION LEVEL SERIALIZABLE")
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended('recovery244:second-maker',0))")
 const pid=fs.readFileSync("pgdata/postmaster.pid","utf8").split("\n")
 check(pid[1]===process.cwd()+"/pgdata" && pid[3]==="55434" &&
   fs.readFileSync("/proc/"+db.processID+"/status","utf8").match(/^PPid:\s+(\d+)/m)[1]===pid[0])
 const root=await rows(`SELECT b.user_id FROM owner_bootstrap_consumptions b JOIN access_security_policy p
 ON p.dingtalk_corp_id=b.corp_id AND p.policy_key='primary' WHERE b.singleton AND b.corp_id=$1
 AND b.provider_user_id='uat-root' AND access_is_root_actor(b.user_id)
 AND current_database()='dx_rework_acceptance_recovery244' AND current_user='acc244_app'
 AND inet_server_addr()='127.0.0.1' AND inet_server_port()=55434 AND current_setting('server_version_num')::int/10000=16
 AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole))`,[corp])
 check(root.length===1)
 const ledger=await rows('SELECT version,checksum FROM schema_migrations ORDER BY version COLLATE "C"')
 check(ledger.length===244 && require("node:crypto").createHash("sha256")
   .update(ledger.map(r=>r.version+"|"+r.checksum+"\n").join("")).digest("hex")==="323e94c9b0aa41551d5a609878ec4cb150dbbf40480fe8d67da0ac840b1c3619")
 step="another maker exists or original unavailable"
 const policy=new DigitalProductionAccessPolicy(db)
 const original=await rows(`SELECT user_id FROM identity_mappings WHERE corp_id=$1 AND provider='dingtalk'
   AND provider_user_id='uat-pattern-room-worker' AND union_id='uat-union-pattern-room-worker'`,[corp])
 check(original.length===1 && original[0].user_id!==userId && await policy.lockActiveRole(original[0].user_id,role))
 check(!(await rows(`SELECT 1 FROM user_role_assignments a JOIN identity_mappings i USING(user_id)
   JOIN app_users u ON u.id=i.user_id WHERE a.role_code=$1 AND a.revoked_at IS NULL AND i.corp_id=$2
   AND i.active AND i.employed AND u.enabled AND NOT u.manual_access_disabled AND i.user_id NOT IN ($3,$4)`,
   [role,corp,original[0].user_id,userId])).length)
 step="account or personnel conflict"
 const existing=await bindings()
 const users=await rows("SELECT id FROM app_users WHERE id=$1 OR display_name=$2",[userId,name])
 const create=!existing.length
 if(create){
   check(!users.length && !(await person()).length)
   step="new synthetic identity"
   const actor={actorId:root[0].user_id,actorRoles:["root_superuser","owner_group"],
     authorizationCapability:"access:admin",requestId:randomUUID()}
   const reason="0244 隔离验收第二位板房师傅，仅用于主管改派与补做验收"
   await db.query("INSERT INTO app_users(id,display_name,enabled,manual_access_disabled) VALUES($1,$2,true,false)",[userId,name])
   await db.query(`INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at)
     VALUES($1,$2,'dingtalk',$3,$4,$5,true,true,CURRENT_TIMESTAMP)`,[randomUUID(),userId,corp,provider,union])
   await new OperationEventRepository().append(db,actor,{action:"acceptance.pattern_worker.created",entityType:"app_user",entityId:userId,
     after:{alias:"pattern-room-worker-b",roleCode:role},reason})
   step="role and personnel"
   await new WorkerAwareAccessMasterDataService(scope,corp).assignRole({...actor,requestId:randomUUID()},{userId,roleCode:role,reason})
 }else check(users.length===1 && users[0].id===userId)
 step="identity or permissions conflict"
 const links=await bindings(),people=await person()
 const i=links[0],p=people[0]
 check(links.length===1 && i.user_id===userId && i.provider==="dingtalk" && i.corp_id===corp && i.provider_user_id===provider &&
   i.union_id===union && i.display_name===name && i.active && i.employed && i.enabled && !i.manual_access_disabled)
 check(people.length===1 && p.person_type==="internal" && p.active && p.app_user_id===userId && p.display_name===name)
 const roles=await rows("SELECT role_code FROM user_role_assignments WHERE user_id=$1 AND revoked_at IS NULL",[userId])
 check(roles.length===1 && roles[0].role_code===role && await policy.lockActiveRole(userId,role))
 check(!(await rows(`SELECT 1 FROM user_capabilities WHERE user_id=$1 UNION ALL
   SELECT 1 FROM delegated_authorizations WHERE (grantor_user_id=$1 OR grantee_user_id=$1) AND revoked_at IS NULL`,[userId])).length)
 const auth=await new PostgresAuthStore(scope,corp,"uat-root").loadAuthorization(db,userId)
 check(auth.businessRoles.length===1 && auth.businessRoles[0]===role && auth.effectiveWriteCapabilities.length>0)
 step="commit"
 await db.query("COMMIT")
 console.log((create?"CREATED":"ALREADY EXISTS")+" | "+name+" | pattern_room_worker | personnel OK")
}
run().catch(async err=>{
 await db.query("ROLLBACK").catch(()=>{})
 console.error("STOP",step,err.code||"check");process.exitCode=1
}).finally(()=>db.end())
JS
)
"$tool" diagnose "$live"
echo 'READY [UAT] 板房师傅乙'
