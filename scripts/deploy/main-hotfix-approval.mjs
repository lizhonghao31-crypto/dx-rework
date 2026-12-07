import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';

const [path, requested] = process.argv.slice(2);
const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
try {
  const file = lstatSync(path);
  if (!file.isFile() || file.uid !== 0 || (file.mode & 0o777) !== 0o600 || file.nlink !== 1 || file.size > 2048) {
    throw new Error('unsafe approval file');
  }
  const bytes = readFileSync(path);
  const { id, ref, base, candidate, ledger, database } = JSON.parse(bytes);
  if ([id, ref, base, candidate, ledger, database].some((value) => typeof value !== 'string') ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^refs\/heads\/hotfix\/[a-z0-9][a-z0-9_-]{0,63}$/.test(ref) ||
      !sha.test(base) || !sha.test(candidate) || base === candidate || requested !== candidate ||
      !digest.test(ledger) || !digest.test(database)) {
    throw new Error('approval does not match a distinct exact candidate');
  }
  process.stdout.write([id, ref, base, ledger, database, createHash('sha256').update(bytes).digest('hex')].join('\n') + '\n');
} catch {
  process.stderr.write('HOTFIX_NOT_APPROVED: valid root-owned approval for this exact candidate required\n');
  process.exitCode = 1;
}
