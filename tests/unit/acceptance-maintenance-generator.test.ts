import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('Acceptance owner maintenance generator', () => {
  it('has exact permission inventories for every migration beyond shared history', () => {
    const manifest=JSON.parse(readFileSync('apps/api/src/platform/migration-manifest.json','utf8')).migrations as {version:string;checksum:string}[];
    const inventory=JSON.parse(readFileSync('scripts/deploy/acceptance-migration-requirements.json','utf8'));
    for(const entry of manifest.filter(row=>Number(row.version.slice(0,4))>217))expect(inventory[entry.version]?.checksum,entry.version).toBe(entry.checksum);
    const removed=['attachment_bindings','documents','image_copies','preparations','quote_conversions','versions'].map(name=>'digital_budget_'+name);
    expect(inventory['0241_release_recovery_structure'].creates).toEqual(expect.arrayContaining(removed));
    expect(inventory['0258_retire_budget']).toMatchObject({
      tables:['attachments',...removed,'digital_cost_history'],references:['attachments','digital_production_orders'],
      functions:['guard_customer_quotation_budget_publication'],creates:['digital_cost_history_sources'],
      execute:['digital_journey_register_change','guard_production_order_root_immutable']
    });
    expect(inventory['0222_sourcing_cutting_approved_line_identity']).toMatchObject({
      tables:['cutting_orders','sourcing_approval_snapshots'],references:['sourcing_approval_snapshots'],creates:[],sequences:[],insert:[],update:[]
    });
  });
  it('pins the local live identity, drops privilege and checks history under the migration lock', () => {
    const result = execFileSync('python3', ['-B','-c', `
import importlib.util,json,pathlib
spec=importlib.util.spec_from_file_location('maintenance','scripts/deploy/prepare-acceptance-migration.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
identity={'database':'dx_rework_acceptance','port':5544,'oid':123,'address':'127.0.0.1'}
sql=m.generate(pathlib.Path.cwd(),identity,'/usr/bin/node','/tmp/history.json')
assert sql.index('SET SESSION AUTHORIZATION') < sql.index('pg_advisory_lock') < sql.index('\\\\set acceptance_history_signal')
assert "current_setting('port')::integer<>5544" in sql
assert 'if acceptance_history_result=$(' in sql and 'DX_ACCEPTANCE_HISTORY_FAILED' in sql
assert 'DX_ACCEPTANCE_HISTORY_VALID' in sql and 'SHELL_ERROR' not in sql and '\\\\quit 1' not in sql
assert 'oid::bigint' in sql
assert 'BEGIN READ ONLY;' in sql
assert 'sourcing_contract_return_submissions' in sql and 'acceptance_permissions' in sql
assert 'has_table_privilege' in sql
assert 'm.inherit_option' not in sql and 'm.set_option' not in sql
assert 'not_applicable' in sql and 'member_rolinherit' in sql and 'server_version_num' in sql
assert 'Missing application default' not in sql
assert 'ALTER DEFAULT PRIVILEGES' not in sql
assert 'GRANT SELECT ON SEQUENCE public.digital_factory_qc_sequence_seq' in sql
assert 'GRANT USAGE' not in sql
assert 'Created relations differ from checksum-bound grant inventory' in sql
assert "'kind','new_view','object','digital_development_source_lifecycle','required','ABSENT_BEFORE_MIGRATION'" in sql
# The consolidated migration creates this view once. Check owner before granting read access.
assert "GRANT SELECT ON public.digital_development_source_lifecycle TO dx_rework_acceptance_app;" in sql
assert "relkind='v' AND relowner=current_user::regrole" in sql
assert "Expected owner view and original SELECT grant were not created: digital_development_source_lifecycle" in sql
assert "GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.digital_development_source_lifecycle" not in sql

# The maintenance login creates the effective receipt view. The application only reads it.
view='sourcing_effective_receipt_links'
grant=f'GRANT SELECT ON public.{view} TO dx_rework_acceptance_app;'
assert sql.count(grant)==1
assert sql.index(grant)<sql.index(f'Expected owner view and original SELECT grant were not created: {view}')
assert [line for line in sql.splitlines() if line.startswith('GRANT ') and view in line]==[grant]
checks=json.load(open('scripts/deploy/acceptance-migration-requirements.json'))['0262_factory_receipt_scope']
assert grant not in m.grant_sql(dict(checks, checksum='0'*64))
assert not any('GRANT SELECT ON public.unrelated_view' in s for s in m.grant_sql(dict(checks, createsViews=['unrelated_view'])))

assert sql.count('BEGIN;') == len(json.load(open('apps/api/src/platform/migration-manifest.json'))['migrations'])
for change in ({'database':'production'},{'address':'192.0.2.1'},{'port':True},{'oid':True},{'oid':4294967296},{'port':0}):
    try: m.generate(pathlib.Path.cwd(),dict(identity,**change),'/usr/bin/node','/tmp/history.json')
    except ValueError: pass
    else: raise AssertionError(change)
pre=m.generate(pathlib.Path.cwd(),identity,'/usr/bin/node','/tmp/history.json','preflight')
assert '\\\\ir ' not in pre and 'BEGIN;' not in pre
assert 'sourcing_contract_return_submissions' in pre
assert 'GRANT SELECT' not in pre and 'ALTER TABLE' not in pre
print('verified')
`], { encoding: 'utf8' });
    expect(result.trim()).toBe('verified');
  });
});
