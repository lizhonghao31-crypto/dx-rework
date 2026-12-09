import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const sourceCheck = resolve("scripts/deploy/check-main-hotfix-source.sh");
const manifest = "apps/api/src/platform/migration-manifest.json";
const frontend = "apps/web/src/App.tsx";
let temp: string;
let origin: string;
let base: string;

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function write(path: string, contents: string) {
  const file = join(origin, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function commit(label: string) {
  git(origin, "add", ".");
  git(origin, "commit", "--quiet", "-m", label);
  return git(origin, "rev-parse", "HEAD");
}

function checkHotfix(candidate: string, existingBase = base, ref = "refs/heads/hotfix/packing") {
  const fetch = mkdtempSync(join(temp, "fetch-"));
  git(fetch, "init", "--quiet");
  git(fetch, "remote", "add", "origin", origin);
  const result = spawnSync("bash", [sourceCheck, fetch, candidate, ref, existingBase], { encoding: "utf8" });
  return { code: result.status, log: result.stdout + result.stderr };
}

describe("fixed hotfix source admission", () => {
  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), "dx-hotfix-test-"));
    origin = join(temp, "origin");
    mkdirSync(origin);
    git(origin, "init", "--quiet", "-b", "main");
    git(origin, "config", "user.name", "isolated test");
    git(origin, "config", "user.email", "isolated@example.invalid");
    write(frontend, "old\n");
    write(manifest, '{"migrations":[]}\n');
    write("apps/api/migrations/0001_test.sql", "SELECT 1;\n");
    base = commit("active");
    write(frontend, "main advanced\n");
    commit("convergence");
    git(origin, "switch", "--quiet", "-c", "hotfix/packing", base);
  });

  afterEach(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  it("accepts an exact separately approved app patch after main advances", () => {
    write(frontend, "approved hotfix\n");
    const candidate = commit("hotfix");
    expect(candidate).not.toBe(git(origin, "rev-parse", "main"));
    expect(checkHotfix(candidate).code).toBe(0);
  });

  it("rejects refs and SHAs outside the approval and rejects a different active baseline", () => {
    write(frontend, "approved hotfix\n");
    const candidate = commit("hotfix");
    const main = git(origin, "rev-parse", "main");
    expect(checkHotfix(main).log).toContain("differs from approved SHA");
    expect(checkHotfix(candidate, base, "refs/heads/main").log).toContain("approved hotfix ref required");
    expect(checkHotfix(candidate, main).log).toContain("HOTFIX_BASE_MISMATCH");
  });

  it.each([manifest, "apps/api/migrations/0001_test.sql"])("rejects a change to %s", (path) => {
    write(path, "drift\n");
    expect(checkHotfix(commit("migration drift")).log).toContain("HOTFIX_SCHEMA_CHANGE_REFUSED");
  });

  it("rejects tool changes and a stack of patches", () => {
    write("scripts/deploy/package-release.sh", "changed\n");
    expect(checkHotfix(commit("tool change")).log).toContain("outside API/Web application code");
    write(frontend, "another commit\n");
    expect(checkHotfix(commit("second commit")).log).toContain("HOTFIX_BASE_MISMATCH");
  });
});
