#!/usr/bin/env python3
"""Read-only, staged Acceptance capacity budget. Python 3.6, no env bypass."""
import argparse
import datetime
import hashlib
import subprocess
import json
import os
from pathlib import Path
import re
import select
import socket
import stat
import sys

MIB = 1024 * 1024
GIB = 1024 * MIB
ROOT = '/opt/dx-rework-acceptance'
REPOSITORY = '/opt/dx-rework/source'
TOOLS = '/opt/dx-rework-acceptance-tools'
PHASES = ('install', 'download', 'diagnose-download', 'fetch', 'diagnose-fetch',
          'archive', 'diagnose-archive', 'refresh', 'build', 'compile', 'compile-reused',
          'package', 'release-install', 'backup', 'stop')
WORKER_PHASES = ('compile', 'compile-reused', 'package', 'release-install')
CAPACITY_FD = 'DX_REWORK_CAPACITY_FD'
PACKET_LIMIT = 16384


def protected_log_path(storage):
    if not storage or storage.get('database') != 'dx_rework_acceptance':
        raise ValueError('Pinned Acceptance storage metadata is required')
    path = storage.get('logPath')
    if not isinstance(path, str) or not os.path.isabs(path):
        raise ValueError('Invalid PostgreSQL storage path: logPath')
    return path


def prepare_worker(source, tool, target, owner_uid=0, probe=None):
    """Relay only the pinned log-volume reading, not worker-supplied paths."""
    if os.geteuid() != owner_uid or not re.fullmatch('[0-9a-f]{40}', target):
        raise ValueError('Prepare capacity requires the trusted controller and pinned SHA')
    storage_file = Path(source) / '.acceptance-preflight/storage-build.json'
    for path in (storage_file.parent.parent, storage_file.parent, storage_file):
        info = path.lstat()
        kind = stat.S_ISREG if path == storage_file else stat.S_ISDIR
        if not kind(info.st_mode) or info.st_uid != owner_uid or info.st_mode & 0o022:
            raise ValueError('Prepare storage metadata is not controller-owned')
    log = protected_log_path(json.loads(storage_file.read_text()))
    measure = filesystem if probe is None else probe
    controller, worker = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
    with controller, worker:
        command = ['runuser', '-u', 'dxacceptance', '--', 'env', '-i',
                   'HOME=/home/dxacceptance', 'USER=dxacceptance', 'PATH=' + os.environ['PATH'],
                   'DX_REWORK_LOCK_FD=9', CAPACITY_FD + '=' + str(worker.fileno()),
                   'bash', str(Path(tool) / 'scripts/deploy/update-acceptance-local.sh'),
                   target, source, 'prepare', tool]
        # Retain the controller's original update and release locks, not fd 7.
        child = subprocess.Popen(command, pass_fds=(8, 9, worker.fileno()))
        worker.close()
        try:
            allowed = ('compile', 'compile-reused', 'release-install')
            while child.poll() is None:
                if not select.select([controller], [], [], 1)[0]:
                    continue
                packet = controller.recv(32)
                if not packet:
                    break
                phase = next((phase for phase in allowed if packet == phase.encode('ascii')), None)
                if phase is None:
                    raise ValueError('Unexpected prepare capacity checkpoint')
                reading = measure(log)
                proof = {'phase': phase, 'targetSha': target, 'path': log, 'filesystem': reading,
                         'observedAt': datetime.datetime.utcnow().isoformat() + 'Z'}
                payload = json.dumps(proof).encode('utf-8')
                if len(payload) >= PACKET_LIMIT:
                    raise ValueError('Oversized prepare capacity evidence')
                controller.sendall(payload)
                allowed = (('package',) if phase in ('compile', 'compile-reused')
                           else ('release-install',) if phase == 'package' else ())
        finally:
            controller.close()
            status = child.wait()
    return status if status >= 0 else 128 - status


def read_controller_probe(phase, target, path):
    fd = os.environ.get(CAPACITY_FD, '')
    if not fd.isdigit() or int(fd) < 3:
        raise ValueError('Fresh controller capacity channel is required for ' + phase)
    with socket.fromfd(int(fd), socket.AF_UNIX, socket.SOCK_SEQPACKET) as channel:
        channel.settimeout(15)
        channel.sendall(phase.encode('ascii'))
        payload = channel.recv(PACKET_LIMIT)
    if not payload or len(payload) >= PACKET_LIMIT:
        raise ValueError('Missing or oversized controller capacity evidence')
    receipt = json.loads(payload.decode('utf-8'))
    if (receipt['phase'], receipt['targetSha'], receipt['path']) != (phase, target, path):
        raise ValueError('Controller capacity evidence does not match checkpoint')
    result = receipt['filesystem']
    return dict(result, authority='acceptance-controller', observedAt=receipt['observedAt'])


def tree_bytes(directory, excluded=()):
    root = Path(directory)
    if not root.exists():
        return 0
    root = root.resolve()
    total = 0
    def unreadable(error):
        raise error
    for parent, directories, names in os.walk(str(root), followlinks=False, onerror=unreadable):
        directories[:] = [name for name in directories if name not in excluded
                          and not os.path.islink(os.path.join(parent, name))]
        for name in names:
            path = os.path.join(parent, name)
            if os.path.islink(path):
                continue
            info = os.stat(path)
            total += max(info.st_size, getattr(info, 'st_blocks', 0) * 512, 4096)
    return total


def verified_candidate(directory, sha, source):
    """Sizing evidence only; worker still verifies runtime, identity and schema.

    Never credit an unverified directory or a manifest-only stub as reusable.
    Hash the complete packaged file set, including provenance and nested sums.
    """
    root = Path(directory)
    if not root.exists():
        return False
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Unsafe existing candidate')
    sums = root / 'SHA256SUMS'
    expected = {}
    for line in sums.read_text().splitlines():
        match = re.fullmatch(r'([0-9a-f]{64}) [ *](.+)', line)
        if not match:
            raise ValueError('Invalid candidate checksums')
        name = match.group(2)
        path = Path(name)
        if path.is_absolute() or '..' in path.parts or name in expected:
            raise ValueError('Unsafe candidate checksum path')
        expected[name] = match.group(1)
    actual = set()
    for parent, dirs, names in os.walk(str(root), followlinks=False):
        if any((Path(parent) / name).is_symlink() for name in dirs + names):
            raise ValueError('Candidate contains a symlink')
        for name in names:
            file = Path(parent) / name
            relative = str(file.relative_to(root))
            if relative == 'SHA256SUMS':
                continue
            actual.add(relative)
            digest = hashlib.sha256()
            with file.open('rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
            if expected.get(relative) != digest.hexdigest():
                raise ValueError('Candidate checksum mismatch: ' + relative)
    if actual != set(expected) or not actual:
        raise ValueError('Incomplete candidate checksums')
    for part in ('', 'api', 'frontend'):
        manifest = json.loads((root / part / 'release-manifest.json').read_text())
        if manifest.get('gitSha') != sha or manifest.get('appBasePath') != '/acceptance/':
            raise ValueError('Candidate SHA/base path mismatch')
    provenance = json.loads((root / 'build-provenance.json').read_text())
    if provenance.get('sourceSha') != sha or provenance.get('frontendSourceSha') != sha or provenance.get('frontendBuilt') is not True:
        raise ValueError('Candidate provenance mismatch')
    for name in ('package-lock.json', 'apps/api/src/platform/migration-manifest.json'):
        if (root / 'api' / name).read_bytes() != (Path(source) / name).read_bytes():
            raise ValueError('Candidate differs from pinned source: ' + name)
    return True


def installed_allocation(source, destination):
    """install-release refuses a different existing immutable destination."""
    destination = Path(destination)
    if not destination.exists() and not destination.is_symlink():
        return tree_bytes(source)
    if destination.is_symlink() or not destination.is_dir():
        raise ValueError('Unsafe installed release')
    result = subprocess.run(['diff', '-qr', '--no-dereference', str(source), str(destination)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if result.returncode:
        raise ValueError('Existing installed release differs from candidate')
    return 0


def git_bytes(repository):
    directory = Path(repository) / '.git'
    if directory.is_file():
        line = directory.read_text().strip()
        if not line.startswith('gitdir: '):
            raise ValueError('Invalid local Git directory reference')
        directory = (directory.parent / line[8:]).resolve()
    common = directory / 'commondir'
    if common.is_file():
        directory = (directory / common.read_text().strip()).resolve()
    return tree_bytes(directory)


def exact_tree_bytes(file):
    total = 0
    for line in Path(file).read_text().splitlines():
        fields = line.split('\t', 1)[0].split()
        if len(fields) != 4 or fields[1] != 'blob' or not fields[3].isdigit():
            raise ValueError('Invalid exact Git tree size evidence')
        total += int(fields[3]) + 4096
    if total == 0:
        raise ValueError('Empty exact Git tree size evidence')
    return total


def integer(value, name):
    if type(value) is not int or value < 0:
        raise ValueError('Invalid capacity metric: ' + name)
    return value


def filesystem(path):
    actual = Path(path).resolve()
    while not actual.exists():
        parent = actual.parent
        if parent == actual:
            raise ValueError('No filesystem for capacity path')
        actual = parent
    info, space = actual.stat(), os.statvfs(str(actual))
    if space.f_frsize <= 0 or space.f_bavail < 0 or space.f_blocks <= 0 or space.f_bavail > space.f_blocks:
        raise ValueError('Unavailable filesystem capacity: ' + str(actual))
    return {'device': str(info.st_dev), 'probe': str(actual),
            'available': space.f_bavail * space.f_frsize, 'total': space.f_blocks * space.f_frsize}


def storage_paths(storage, key):
    paths = storage.get(key)
    if not isinstance(paths, list) or not paths or any(not isinstance(p, str) or not os.path.isabs(p) for p in paths):
        raise ValueError('Invalid PostgreSQL storage paths: ' + key)
    return paths


def measurements(source):
    lock = Path(source) / 'package-lock.json'
    roots = (Path(REPOSITORY), Path(ROOT) / 'current')
    sizes = [tree_bytes(root / 'node_modules') for root in roots]
    matches = [size for root, size in zip(roots, sizes) if size and lock.is_file()
               and (root / 'package-lock.json').is_file()
               and lock.read_bytes() == (root / 'package-lock.json').read_bytes()]
    size = max(matches or sizes)
    return max(512 * MIB if matches else 2 * GIB, (3 * size + 1) // 2)


def copy_bytes(directory, outside):
    """Peak for package-release's cp -aL of node_modules, not its on-disk size."""
    def walk(path, ancestors):
        p = path.resolve(strict=True)
        p.relative_to(outside)
        info = p.stat()
        if not p.is_dir():
            return max(info.st_size, info.st_blocks * 512, 4096)
        key = (info.st_dev, info.st_ino)
        if key in ancestors:
            raise ValueError('Cyclic dependency during package sizing')
        return sum(walk(child, ancestors | {key}) for child in p.iterdir())
    return walk(directory, set())


def wal_reserve(storage, pending, previous=None):
    default = 2 * max(integer(storage.get('databaseBytes'), 'databaseBytes'),
                      integer(storage.get('maxWalBytes'), 'maxWalBytes')) + GIB if pending else 256 * MIB
    # Current files already reduce available space. Their unsettled backlog
    # is a signal to raise the forward reserve, never a second occupancy line.
    observations = {}
    for key in ('archiveReadyBytes', 'slotRetainedBytes', 'walDirectoryBytes'):
        if storage.get(key) is not None:
            observations[key] = integer(storage[key], key)
    pressure = max(observations.get('archiveReadyBytes', 0), observations.get('slotRetainedBytes', 0))
    growth = 0
    if previous is not None:
        for key in ('archiveReadyBytes', 'slotRetainedBytes', 'walDirectoryBytes'):
            if key in observations and previous.get(key) is not None:
                growth = max(growth, observations[key] - integer(previous[key], key))
    return max(default, pressure, growth), dict(observations, conservativeFloorBytes=default, observedGrowthBytes=growth)


def components(phase, source, tool, storage=None, tree_file=None, target_sha=None,
               migration_plan=None, previous=None):
    """Only allocations between this checkpoint and the next one."""
    if phase not in PHASES:
        raise ValueError('Unknown capacity phase')
    root, source, tool = Path(ROOT), Path(source), Path(tool)
    build = root / 'build' / ('update-' + target_sha) if target_sha else root / 'build'
    candidate = root / 'candidates' / target_sha if target_sha else root / 'candidates'
    release = root / 'releases' / target_sha if target_sha else root / 'releases'
    frontend = root / 'frontend/releases' / target_sha if target_sha else root / 'frontend/releases'
    items = []

    def add(name, path, size, evidence='conservative estimate'):
        paths = path if isinstance(path, list) else [path]
        items.append({'name': name, 'paths': [str(p) for p in paths], 'bytesPerFilesystem': size,
                      'evidence': evidence})

    def source_size():
        return max(128 * MIB, 2 * (exact_tree_bytes(tree_file) if tree_file else
                   tree_bytes(source, ('.git', 'node_modules', 'dist', '.acceptance-preflight'))))

    if phase == 'install':
        add('immutable tool staging and entry backup', TOOLS, 2 * source_size() + 32 * MIB)
        add('tool launcher replacement and rollback staging', '/usr/local/bin', MIB)
        return items
    if phase in ('download', 'diagnose-download'):
        add('authenticated source Git fetch metadata', Path(REPOSITORY) / '.git', max(GIB, 2 * git_bytes(REPOSITORY)))
        return items
    if phase in ('fetch', 'diagnose-fetch'):
        add('independent full Git object store', '/tmp', max(2 * GIB, 2 * git_bytes(REPOSITORY)))
        return items
    if phase in ('archive', 'diagnose-archive'):
        add('exact source archive and metadata', source, source_size() + 32 * MIB, 'pinned Git tree')
        return items
    if phase == 'refresh':
        if not (Path(TOOLS) / target_sha).exists():
            add('immutable data-only tool staging', TOOLS, 2 * source_size())
        add('tool launcher replacement', '/usr/local/bin', MIB)
        return items
    def reserve_logs():
        if not storage or storage.get('database') != 'dx_rework_acceptance':
            raise ValueError('Pinned Acceptance storage metadata is required')
        size = integer(storage.get('databaseBytes'), 'databaseBytes')
        for key in ('walPath', 'logPath'):
            if not isinstance(storage.get(key), str) or not os.path.isabs(storage[key]):
                raise ValueError('Invalid PostgreSQL storage path: ' + key)
        add('PostgreSQL logs', storage['logPath'], max(256 * MIB, size // 4))
        add('Acceptance update/runtime logs', root / 'logs', 128 * MIB)
        return size

    if phase == 'package':
        reserve_logs()
        # Source, compiled output and dependencies are present in the build and
        # already reduce free space. Only the not-yet-copied candidate is new.
        add('candidate bundle staging', candidate,
            tree_bytes(build, ('.git', 'node_modules', '.acceptance-preflight')) +
            copy_bytes(build / 'node_modules', build.resolve()),
            'measured prepared build inputs including dereferenced dependencies')
        return items
    if phase == 'release-install':
        reserve_logs()
        if not target_sha or not verified_candidate(candidate, target_sha, source):
            raise ValueError('Verified candidate is required before installation')
        for label, part, destination in [('API', 'api', release), ('frontend', 'frontend', frontend)]:
            add('installed ' + label + ' release with old generation retained', destination,
                installed_allocation(candidate / part, destination), 'measured candidate and identical-tree check')
        return items
    if phase in ('compile', 'compile-reused'):
        reserve_logs()
        if phase == 'compile':
            dependency = measurements(source)
            add('locked dependency installation', build, dependency)
            add('npm locked-package cache growth', root / 'build/npm-cache', dependency)
            add('npm/build extraction temporary set', root / 'build/tmp', dependency)
        add('build output', build, max(128 * MIB, 2 * (
            tree_bytes(root / 'current/apps/api/dist') + tree_bytes(root / 'current/packages'))) +
            max(128 * MIB, 2 * tree_bytes(root / 'frontend/current')))
        return items

    size = reserve_logs()
    data = storage_paths(storage, 'dataPaths')
    if phase == 'build':
        if not target_sha or not verified_candidate(candidate, target_sha, source):
            add('source snapshot copy into build workspace', build, source_size(), 'measured pinned source')
        return items

    if (not isinstance(migration_plan, dict) or not isinstance(migration_plan.get('pending'), list)
            or migration_plan.get('identity') != {k: storage.get(k) for k in ('database', 'oid', 'port', 'serverVersion')}):
        raise ValueError('Validated pending migration plan is required')
    pending = migration_plan['pending']
    # Backup and activation still need operating space on the actual data
    # volume, even when no migration will allocate a new relation.
    add('database data filesystem operating headroom', data, 0, 'pinned current database relation paths')
    wal, observation = wal_reserve(storage, pending, previous)
    if phase == 'backup':
        add('new consistent backup temporary set', root / 'backups/postgres', 2 * size + 256 * MIB)
    elif phase == 'stop':
        # Unknown operations keep at least the previous whole-DB allowance per
        # operation: subsequent copies can coexist with earlier growth.
        possible = data + storage_paths(storage, 'tempPaths')
        for row in pending:
            label = row['version']
            if row['mode'] == 'catalog-scan':
                add(label + ' validated scan (no relation rewrite)', row['paths'], 0,
                    {'executionChecksum': row['executionChecksum'], 'scanBytes': row['scanBytes'],
                     'lock': 'ACCESS EXCLUSIVE'})
            elif row['mode'] == 'catalog-only':
                # Catalog data and ledger traffic keep WAL and per-volume
                # headroom. Installing these definitions does not write old rows.
                add(label + ' catalog definitions (no relation rewrite)', data, 0,
                    {'executionChecksum': row['executionChecksum']})
            elif row['mode'] == 'conservative':
                add(label + ' unclassified data/index/temp growth', possible, 2 * size + 256 * MIB,
                    {'executionChecksum': row['executionChecksum'], 'sizing': 'legacy whole database floor'})
            else:
                raise ValueError('Unknown migration sizing classification')
    else:
        raise ValueError('Unknown data capacity phase')
    add('WAL growth and retained segments', storage['walPath'], wal, observation)
    return items


def plan(items, probe=filesystem):
    volumes = {}
    for item in items:
        amount = integer(item['bytesPerFilesystem'], item['name'])
        seen = set()
        for path in item['paths']:
            measured = probe(path)
            available = integer(measured['available'], 'filesystem available')
            total = integer(measured['total'], 'filesystem total')
            if not total or available > total:
                raise ValueError('Invalid filesystem capacity')
            key = measured['device']
            volume = volumes.setdefault(key, {'device': key, 'availableBytes': available,
                                              'totalBytes': total, 'paths': [], 'components': []})
            volume['availableBytes'] = min(volume['availableBytes'], available)
            volume['totalBytes'] = min(volume['totalBytes'], total)
            volume['paths'].append({'path': path, 'probe': measured['probe']})
            if 'authority' in measured:
                volume['paths'][-1].update(authority=measured['authority'], observedAt=measured['observedAt'])
            if key not in seen:
                component = {'name': item['name'], 'bytes': amount}
                if 'evidence' in item:
                    component['evidence'] = item['evidence']
                if 'stages' in item:
                    if not item['stages'] or any(stage not in ('build', 'install', 'database') for stage in item['stages']):
                        raise ValueError('Invalid capacity lifecycle stage')
                    component['stages'] = item['stages']
                volume['components'].append(component)
                seen.add(key)
    for volume in volumes.values():
        margin = max(512 * MIB, min(2 * GIB, (volume['totalBytes'] + 19) // 20))
        volume['components'].append({'name': 'filesystem operating headroom', 'bytes': margin})
        stages = sorted({stage for item in volume['components'] for stage in item.get('stages', [])})
        if stages:
            volume['stageAdditionalBytes'] = {stage: sum(item['bytes'] for item in volume['components']
                                                        if 'stages' not in item or stage in item['stages'])
                                              for stage in stages}
            volume['requiredAdditionalBytes'] = max(volume['stageAdditionalBytes'].values())
        else:
            volume['requiredAdditionalBytes'] = sum(item['bytes'] for item in volume['components'])
        volume['shortfallBytes'] = max(0, volume['requiredAdditionalBytes'] - volume['availableBytes'])
    return list(volumes.values())


def main(argv, probe=filesystem):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=PHASES)
    parser.add_argument('source')
    parser.add_argument('tool')
    parser.add_argument('target_sha')
    parser.add_argument('--storage')
    parser.add_argument('--tree')
    parser.add_argument('--migration-plan')
    parser.add_argument('--previous-storage')
    args = parser.parse_args(argv)
    if args.target_sha != '-' and not re.fullmatch('[0-9a-f]{40}', args.target_sha):
        raise ValueError('Invalid pinned candidate SHA')
    marker = Path(args.tool) / 'TOOL_SHA'
    tool_sha = marker.read_text().strip() if marker.is_file() else args.target_sha
    if not re.fullmatch('[0-9a-f]{40}', tool_sha):
        raise ValueError('Invalid immutable tool SHA')
    storage = json.loads(Path(args.storage).read_text()) if args.storage else None
    migration_plan = json.loads(Path(args.migration_plan).read_text()) if args.migration_plan else None
    previous = json.loads(Path(args.previous_storage).read_text()) if args.previous_storage else None
    items = components(args.phase, args.source, args.tool, storage, args.tree,
                       args.target_sha if args.target_sha != '-' else None, migration_plan, previous)
    if args.phase in WORKER_PHASES:
        log = protected_log_path(storage)
        # Ask only after the worker's sizes have been collected. Any workspace
        # path (even on the same device) still uses the ordinary live probe.
        measured_log = read_controller_probe(args.phase, args.target_sha, log)
        workspace_probe = probe
        probe = lambda path: measured_log if path == log else workspace_probe(path)
    volumes = plan(items, probe)
    ok = all(volume['shortfallBytes'] == 0 for volume in volumes)
    print(json.dumps({'status': 'capacity_sufficient' if ok else 'capacity_insufficient',
                      'phase': args.phase, 'stopInvokedByUpdate': False, 'toolSha': tool_sha, 'targetSha': args.target_sha,
                      'observedAt': datetime.datetime.utcnow().isoformat() + 'Z', 'filesystems': volumes,
                      'limits': 'Estimate with stage rechecks, not a reservation; no files/backups removed.'}, sort_keys=True))
    return 0 if ok else 1


if __name__ == '__main__':
    try:
        if sys.argv[1:2] == ['prepare-worker']:
            if len(sys.argv) != 5:
                raise ValueError('Expected pinned source, tool and target for prepare')
            sys.exit(prepare_worker(*sys.argv[2:]))
        sys.exit(main(sys.argv[1:]))
    except (ValueError, OSError, KeyError, TypeError) as error:
        print(json.dumps({'status': 'capacity_unavailable', 'reason': str(error)}), file=sys.stderr)
        sys.exit(1)
