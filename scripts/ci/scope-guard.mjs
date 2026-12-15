import {execFileSync} from 'node:child_process';
import {lstatSync, readdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadMigrationManifest} from '../migration-lib.mjs';

const manifest = 'apps/api/src/platform/migration-manifest.json';
const dir = 'apps/api/migrations';
const git = (...args) => execFileSync('git',args,{encoding:'utf8'});
const entries = (base,format,...extra) =>
  git('diff','--no-renames','-z',format,...extra,base,'--').split('\0').filter(Boolean);

async function assertAppendOnly(base, changed) {
  const previous = JSON.parse(git('show',base+':'+manifest)).migrations;
  const locked = new Set(previous.map(row=>dir+'/'+row.version+'.sql'));
  for (const path of changed) {
    if (locked.has(path)) throw Error('registered SQL changed or moved: '+path);
  }
  if (!lstatSync(manifest).isFile() || !lstatSync(dir).isDirectory()) throw Error('expected a regular manifest and migrations directory');
  const rows = await loadMigrationManifest(manifest);
  for (const [i, row] of previous.entries()) {
    if (rows[i]?.version!==row.version || rows[i].checksum!==row.checksum)
      throw Error('registered migration changed at '+(i+1)+': '+row.version);
  }
  const names = new Set(rows.map(row=>row.version+'.sql'));
  for (const file of readdirSync(dir,{withFileTypes:true})) {
    if (file.isDirectory() || file.isSymbolicLink() || (/\.sql$/i.test(file.name) && !names.has(file.name)))
      throw Error('unexpected migration entry: '+file.name);
  }
  // Use the repository's sequence, SQL and checksum checks on this checkout only.
  execFileSync(process.execPath,[fileURLToPath(new URL('../check-migrations.mjs',import.meta.url))],{
    env:{...process.env,DX_REWORK_MIGRATIONS_DIR:resolve(dir),DX_REWORK_MIGRATION_MANIFEST:resolve(manifest)}
  });
}

export async function checkScope(base) {
  const changed = [];
  for (const row of entries(base,'--numstat')) {
    const [,added,deleted,path] = /^([^\t]+)\t([^\t]+)\t(.*)$/s.exec(row);
    changed.push(path);
    if (!/^(?:apps|packages)\/.*\.[cm]?[jt]sx?$/.test(path) || added==='-') continue;
    const delta = Number(added)-Number(deleted);
    const content = lstatSync(path,{throwIfNoEntry:false})?.isFile() ? readFileSync(path,'utf8') : '';
    const after = content.split('\n').length - Number(content.endsWith('\n'));
    const before = after-delta;
    if (Math.max(before,after)>=1000)
      console.error('LARGE_SOURCE',JSON.stringify(path),'+'+added,'-'+deleted,'delta='+delta,before+'→'+after,'核对原依据、必要调用与下一岗，禁止无关重构或膨胀');
  }
  if (changed.some(path=>/\.sql$/i.test(path))) {
    // A declared purpose helps review. Only the normal authorization check can approve it.
    const record = 'docs/engineering/construction-evidence.json';
    const scope = lstatSync(record,{throwIfNoEntry:false})?.isFile()
      ? JSON.parse(readFileSync(record,'utf8')).authorizationScope : [];
    for (const path of entries(base,'--name-only','--diff-filter=A')) {
      if (!/\.sql$/i.test(path)) continue;
      const purpose = Array.isArray(scope) && scope.find(item=>item?.path===path && item.action==='added')?.behavior;
      console.error('NEW_SQL',JSON.stringify(path),JSON.stringify(purpose || '须说明用途'),'核对授权、表和触发器影响及维护计划');
    }
  }
  if (changed.some(path=>path===manifest || path===dir || path.startsWith(dir+'/'))) {
    try { await assertAppendOnly(base,changed); }
    catch (err) { throw Error('MIGRATION_GUARD: '+err.message); }
  }
}
