import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {describe, expect, it} from "vitest";

describe("Source-pinned updates", () => {
  const sha = "b".repeat(40);
  const run = (path: string, args: string[], env: Record<string, string> = {}) =>
    spawnSync("bash", [path, ...args], {env: {PATH: "/usr/bin:/bin", ...env}, encoding: "utf8"});

  it("refuses the retired source deploy even when both identities are supplied", () => {
    const path = "scripts/deploy-ecs.sh";
    const script = readFileSync(path, "utf8");
    expect(script).toContain("Retired source deploy");
    expect(script).not.toMatch(/sudo|git fetch|npm run|migrate\.mjs|pm2|ln -sfn/);
    for (const [COMMIT_SHA, EXPECTED_ACTIVE_SHA] of [[sha, sha], ["", sha], [sha, ""], ["main", sha], [sha, "HEAD"]]) {
      const r = run(path, [], {COMMIT_SHA, EXPECTED_ACTIVE_SHA});
      expect(r.status).toBe(64);
      expect(r.stderr).toContain("COMMIT_SHA and EXPECTED_ACTIVE_SHA");
    }
  });

  it.each(["remote-release.sh", "acceptance-remote-release.sh"])("rejects the old %s transport before writes", file => {
    for (const mode of ["prepare", "apply"]) {
      const r = run("scripts/deploy/" + file, [mode, "invalid"]);
      expect(r.status).toBe(64);
      expect(r.stderr).toContain("Retired archive entry");
    }
  });

  it("blocks direct archive activation at the original deployment root", () => {
    const r = run("scripts/deploy/release.sh", [sha, "/nonexistent"], {DX_REWORK_APPLY: "true"});
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).toContain("Retired archive entry");
  });
});
