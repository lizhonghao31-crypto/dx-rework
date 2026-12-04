#!/usr/bin/env python3
"""Container-only real runuser / statvfs fixture. No host deployment or PG writes.

Use isolated 4 GiB workspace and 800 MiB log tmpfs mounts, with distinct local
dxacceptance and postgres users. The mounts' size limits are not allocations.
"""
import hashlib
import json
import os
from pathlib import Path
import pwd
import shutil
import subprocess
import tempfile
import unittest

REPOSITORY = Path(__file__).resolve().parents[2]
MIB = 1024 ** 2
SHA = 'a' * 40
WORK = Path('/work-cap')
LOG = Path('/log-cap')


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data)


class Permissions(unittest.TestCase):
    def setUp(self):
        self.assertEqual(os.getuid(), 0)
        self.assertTrue(all(os.path.ismount(str(path)) for path in (WORK, LOG)))
        self.assertNotEqual(WORK.stat().st_dev, LOG.stat().st_dev)
        self.postgres = pwd.getpwnam('postgres')
        self.worker = pwd.getpwnam('dxacceptance')
        self.assertNotEqual(self.postgres.pw_uid, self.worker.pw_uid)
        self.workspace = Path(tempfile.mkdtemp(dir=str(WORK)))
        self.external = Path(tempfile.mkdtemp(dir=str(LOG)))
        for path in (self.workspace, self.external):
            path.chmod(0o755)
            self.addCleanup(shutil.rmtree, str(path))
        self.source = self.workspace / 'source'
        self.tool = self.workspace / 'tool'
        self.root = self.workspace / 'acceptance'
        self.code = self.tool / 'scripts/deploy/acceptance-capacity.py'
        code = (REPOSITORY / 'scripts/deploy/acceptance-capacity.py').read_text()
        write(self.code, code.replace('/opt/dx-rework-acceptance', str(self.root))
              .replace('/opt/dx-rework/source', str(self.workspace / 'local-production-fixture')))
        write(self.tool / 'TOOL_SHA', SHA + '\n')
        write(self.source / 'package-lock.json', '{}')
        write(self.root / 'current/package-lock.json', '{}')
        write(self.root / 'current/node_modules/dependency', 'fixture dependency')
        write(self.source / 'apps/api/src/platform/migration-manifest.json', '{"migrations":[]}')
        write(self.root / 'build' / ('update-' + SHA) / 'node_modules/dependency', 'fixture dependency')
        candidate = self.root / 'candidates' / SHA
        for part in ('', 'api', 'frontend'):
            write(candidate / part / 'release-manifest.json', json.dumps({'gitSha': SHA, 'appBasePath': '/acceptance/'}))
        write(candidate / 'build-provenance.json', json.dumps({
            'sourceSha': SHA, 'frontendSourceSha': SHA, 'frontendBuilt': True}))
        for name in ('package-lock.json', 'apps/api/src/platform/migration-manifest.json'):
            write(candidate / 'api' / name, (self.source / name).read_text())
        write(candidate / 'SHA256SUMS', ''.join('{}  {}\n'.format(hashlib.sha256(p.read_bytes()).hexdigest(),
              p.relative_to(candidate)) for p in sorted(candidate.rglob('*')) if p.is_file()))
        self.evidence = self.workspace / 'evidence'
        self.evidence.mkdir()
        os.chown(str(self.evidence), self.worker.pw_uid, self.worker.pw_gid)

    def run_checkpoints(self, phases, separate=True, fill_at=None):
        log = (self.external if separate else self.workspace) / 'postgres/data/log'
        log.mkdir(parents=True)
        for path in (log.parent, log):
            os.chown(str(path), self.postgres.pw_uid, self.postgres.pw_gid)
            path.chmod(0o700)
        identity = [(p.stat().st_uid, p.stat().st_gid, p.stat().st_mode) for p in (log.parent, log)]
        fill = self.external / 'writer'
        fill.mkdir()
        os.chown(str(fill), self.worker.pw_uid, self.worker.pw_gid)
        storage = self.source / '.acceptance-preflight/storage-build.json'
        write(storage, json.dumps({'database': 'dx_rework_acceptance', 'databaseBytes': 100,
                                  'logPath': str(log), 'walPath': str(log.parent / 'pg_wal')}))
        storage.chmod(0o444)
        old = subprocess.run(['runuser', '-u', 'dxacceptance', '--', 'stat', str(log)],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertNotEqual(old.returncode, 0)
        self.assertIn(b'Permission denied', old.stderr)
        worker = (REPOSITORY / 'scripts/deploy/update-acceptance-local.sh').read_text()
        checkpoint = worker[worker.index('workspace_capacity() {'):worker.index("echo '[2/5]")]
        actions = []
        for phase in phases:
            if phase == fill_at:
                actions.append("python3 -c 'import os; f=open(\"{}/filled\", \"wb\"); "
                               "os.posix_fallocate(f.fileno(), 0, {})'".format(fill, 48 * MIB))
            actions.append('workspace_capacity ' + phase)
        write(self.tool / 'scripts/deploy/update-acceptance-local.sh',
              'set -euo pipefail\nsha="$1"; source_dir="$2"; tool_root="$4"; evidence={}\n'
              '[[ "$(id -un)" == dxacceptance && -e /proc/$$/fd/8 && -e /proc/$$/fd/9 ]]\n'
              'mkdir "$evidence/preflight"\n{}\n{}\necho checkpoints-completed\n'.format(
                  self.evidence, checkpoint, '\n'.join(actions)))
        args = ['bash', '-c', 'exec 8>/dev/null 9>/dev/null; exec python3 "$@"', '_',
                str(self.code), 'prepare-worker', str(self.source), str(self.tool), SHA]
        run = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             universal_newlines=True, timeout=30)
        self.assertEqual(identity, [(p.stat().st_uid, p.stat().st_gid, p.stat().st_mode) for p in (log.parent, log)])
        self.assertEqual([], list(log.iterdir()))
        results = [json.loads(line) for line in run.stdout.splitlines() if line.startswith('{')]
        for result in results:
            self.assertEqual(SHA, result['targetSha'])
            self.assertIs(result['stopInvokedByUpdate'], False)
            volume = self.log_volume(result)
            self.assertEqual(str(log.stat().st_dev), volume['device'])
            evidence = next(p for p in volume['paths'] if p.get('authority') == 'acceptance-controller')
            self.assertEqual(str(log), evidence['probe'])
            self.assertTrue(evidence['observedAt'].endswith('Z'))
            print(result['phase'], 'shared' if not separate else 'separate', result['status'],
                  'available', volume['availableBytes'], 'required', volume['requiredAdditionalBytes'])
        return run, results

    def log_volume(self, result):
        return next(volume for volume in result['filesystems'] if
                    any(p.get('authority') == 'acceptance-controller' for p in volume['paths']))

    def test_fresh_compile_package_install_on_same_volume(self):
        run, results = self.run_checkpoints(('compile', 'package', 'release-install'), separate=False)
        self.assertEqual(0, run.returncode, run.stdout + run.stderr)
        self.assertEqual(['compile', 'package', 'release-install'], [row['phase'] for row in results])
        self.assertTrue(all(len(row['filesystems']) == 1 for row in results))
        self.assertTrue(all(sum(item['name'] == 'filesystem operating headroom'
                                for item in row['filesystems'][0]['components']) == 1 for row in results))

    def test_release_install_rechecks_separate_volume_and_refuses_new_shortfall(self):
        run, results = self.run_checkpoints(('compile-reused', 'package', 'release-install'), fill_at='release-install')
        self.assertEqual(1, run.returncode, run.stdout + run.stderr)
        self.assertNotIn('checkpoints-completed', run.stdout)
        self.assertEqual(['capacity_sufficient', 'capacity_sufficient', 'capacity_insufficient'],
                         [row['status'] for row in results])
        before, after = [self.log_volume(results[i]) for i in (1, 2)]
        self.assertGreaterEqual(before['availableBytes'] - after['availableBytes'], 48 * MIB)
        self.assertGreater(after['shortfallBytes'], 0)
        self.assertEqual(['PostgreSQL logs', 'filesystem operating headroom'],
                         [item['name'] for item in after['components']])

    def test_verified_candidate_reuse_can_start_at_install(self):
        run, results = self.run_checkpoints(('release-install',))
        self.assertEqual(0, run.returncode, run.stdout + run.stderr)
        self.assertEqual(['release-install'], [row['phase'] for row in results])
        self.assertEqual(2, len(results[0]['filesystems']))

    def test_worker_without_fresh_controller_reading_fails_closed(self):
        # Even a readable path must not be accepted as worker-reported PG space.
        storage = self.source / '.acceptance-preflight/storage-build.json'
        write(storage, json.dumps({'database': 'dx_rework_acceptance', 'databaseBytes': 100,
                                  'logPath': str(self.external), 'walPath': str(self.external)}))
        run = subprocess.run(['runuser', '-u', 'dxacceptance', '--', 'env', '-i', 'PATH=' + os.environ['PATH'],
                              'python3', str(self.code), 'compile-reused', str(self.source), str(self.tool),
                              SHA, '--storage', str(storage)], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             universal_newlines=True, timeout=5)
        self.assertEqual(1, run.returncode, run.stdout + run.stderr)
        self.assertEqual('', run.stdout)
        self.assertIn('Fresh controller capacity channel is required', run.stderr)


if __name__ == '__main__':
    unittest.main()
