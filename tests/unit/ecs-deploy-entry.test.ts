import {createRequire} from "node:module";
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

describe("Manual archive workflows", () => {
  // Parse the actual workflow and execute its first step without a checkout or secrets.
  const {load} = createRequire(import.meta.url)("js-yaml");
  it.each([
    ["acceptance-release.yml", "dx-acceptance update", "Validate requested SHA"],
    ["pr-17-release.yml", "dx-rework-maintenance-update", "Checkout exact requested SHA"],
  ])("keeps %s build-only and rejects real execution before checkout", (path, entry, originalStart) => {
    const workflow = load(readFileSync(".github/workflows/" + path, "utf8"));
    const {gate, deploy} = workflow.jobs;
    const first = gate.steps[0];
    expect(workflow.on.workflow_dispatch.inputs.dry_run).toMatchObject({type: "boolean", required: true, default: true});
    expect(first.env?.DRY_RUN).toBe("${{ inputs.dry_run }}");
    expect(first.if).toBeUndefined();
    expect(first["continue-on-error"]).toBeUndefined();
    expect(first.shell).toBe("bash");
    expect(gate.steps[1].name).toBe(originalStart);
    expect(deploy.needs).toBe("gate");
    expect(deploy.if).toBe("${{ false }}");
    const execute = (value: string) => spawnSync("bash", ["-eo", "pipefail", "-c", first.run], {
      env: {PATH: "/usr/bin:/bin", DRY_RUN: value}, encoding: "utf8",
    });
    for (const value of ["false", ""]) {
      const result = execute(value);
      expect(result.status).toBe(64);
      expect(result.stdout + result.stderr).toContain(entry);
    }
    expect(execute("true").status).toBe(0);
  });
});
