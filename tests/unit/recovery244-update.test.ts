import { readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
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
