#!/usr/bin/env python3
"""Read-only additional-space checks for persistent builds and immutable installs."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('capacity', str(Path(__file__).with_name('acceptance-capacity.py')))
capacity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capacity)


def build_output(root):
    return max(256 * capacity.MIB, 2 * sum(capacity.tree_bytes(root / path) for path in
               ('current/apps/api/dist', 'current/packages', 'frontend/current')))


def allocations(mode, source, root, sha, cache=None, temporary=None, bundle=None, tree_file=None):
    source, root = Path(source), Path(root)
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('Invalid release SHA')
    items = []
    def add(name, path, size, stage=None):
        item = {'name': name, 'paths': [str(path)], 'bytesPerFilesystem': size}
        if stage:
            item['stages'] = [stage]
        items.append(item)
    if mode == 'fetch':
        # An independent repository is fetched to a fresh temporary directory.
        add('temporary Git object store', source, max(2 * capacity.GIB, 2 * capacity.git_bytes(root / 'source')))
    elif mode == 'archive':
        return capacity.components('archive', source, root, tree_file=tree_file)
    elif mode == 'install':
        # Parent validates manifests/hashes before invoking this checker. An
        # existing destination is free only if the full tree is identical.
        for part, destination in [('api', root / 'releases' / sha), ('frontend', root / 'frontend/releases' / sha)]:
            if not (source / part).is_dir():
                raise ValueError('Missing installed release input')
            add('immutable ' + part + ' copy', destination,
                capacity.installed_allocation(source / part, destination))
    elif mode in ('compile', 'package'):
        # Earlier stages are already reflected in free space. Re-measure the
        # dereferenced copy (package-release uses cp -aL) on the bundle volume.
        packaged = (capacity.tree_bytes(source, ('.git', 'node_modules')) +
                    capacity.copy_bytes(source / 'node_modules', source.resolve()))
        if mode == 'compile':
            output = build_output(root)
            add('candidate compilation', source, output)
            packaged += output
        add('candidate package staging', bundle, packaged)
    elif mode in ('build', 'candidate'):
        lock = (source / 'package-lock.json').read_bytes()
        marker = root / 'shared/build-package-lock.sha256'
        dependencies = source / 'node_modules'
        ready = (dependencies.is_dir() and not dependencies.is_symlink() and
                 os.access(str(dependencies / '.bin/tsc'), os.X_OK) and os.access(str(dependencies / '.bin/vite'), os.X_OK) and
                 marker.is_file() and marker.read_text().strip() == hashlib.sha256(lock).hexdigest())
        measured = []
        for base in (source, root / 'current'):
            if base.resolve() == source.resolve() and not ready:
                continue
            if (base / 'package-lock.json').is_file() and (base / 'package-lock.json').read_bytes() == lock:
                size = capacity.tree_bytes(base / 'node_modules')
                if size:
                    measured.append(size)
        estimate = max(512 * capacity.MIB if measured else 2 * capacity.GIB,
                       (3 * max(measured or [0]) + 1) // 2)
        if mode == 'candidate':
            # The source, Git checkout and old releases already occupy space.
            # Reserve the largest simultaneous demand on each distinct volume.
            # npm scratch is transient, cache and dependencies survive packaging.
            add('candidate dependencies', dependencies, estimate)
            add('npm cache growth', cache, estimate)
            add('npm extraction temporary set', temporary, estimate, 'build')
            output = build_output(root)
            add('candidate compilation', source, output, 'install')
            add('candidate package staging', bundle, capacity.tree_bytes(source) + estimate + output, 'install')
            return items
        if not ready:
            # npm install can keep old dependencies while replacing packages.
            # Do not assume they are deleted or credit them as future free space.
            add('persistent source dependency installation', dependencies, estimate)
            add('npm cache growth', cache, estimate)
            add('npm extraction temporary set', temporary, estimate)
        output = max(256 * capacity.MIB, 2 * sum(capacity.tree_bytes(source / name) for name in
                     ('apps/api/dist', 'apps/web/dist', 'packages/config/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/ui/dist')))
        add('persistent source build output', source, output)
        add('frontend publication', root / 'frontend/source-releases' / sha,
            max(128 * capacity.MIB, 2 * capacity.tree_bytes(source / 'apps/web/dist')))
    else:
        raise ValueError('Unknown release capacity phase')
    return items


def main(argv):
    extra = {'build': 2, 'install': 0, 'fetch': 0, 'archive': 1, 'candidate': 3, 'compile': 1, 'package': 1}
    if not argv or argv[0] not in extra or len(argv) != 4 + extra[argv[0]]:
        raise ValueError('Invalid capacity phase or missing paths')
    mode, source, root, sha = argv[:4]
    if any(not Path(path).is_absolute() for path in argv[4:]):
        raise ValueError('Explicit absolute capacity paths required')
    if mode == 'archive':
        items = allocations(mode, source, root, sha, tree_file=argv[4])
    elif mode in ('compile', 'package'):
        items = allocations(mode, source, root, sha, bundle=argv[4])
    else:
        items = allocations(mode, source, root, sha, *argv[4:])
    volumes = capacity.plan(items)
    ok = all(volume['shortfallBytes'] == 0 for volume in volumes)
    print(json.dumps({'status': 'capacity_sufficient' if ok else 'capacity_insufficient',
                      'phase': mode, 'targetSha': sha, 'filesystems': volumes}, sort_keys=True))
    return 0 if ok else 1


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (ValueError, OSError, KeyError, TypeError) as error:
        print(json.dumps({'status': 'capacity_unavailable', 'reason': str(error)}), file=sys.stderr)
        sys.exit(1)
