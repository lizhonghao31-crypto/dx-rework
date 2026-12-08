import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

type Manifest = Readonly<{
  migrations: ReadonlyArray<Readonly<{
    version: string;
    checksum: string;
  }>>;
}>;

describe("current migration manifest checksums", () => {
  it("preserves the complete ordered Main production prefix through 0240", async () => {
    const manifest = JSON.parse(await readFile(
      "apps/api/src/platform/migration-manifest.json",
      "utf8",
    )) as Manifest;
    const prefix = manifest.migrations.slice(0, 240);
    expect(prefix).toHaveLength(240);
    expect(prefix.at(-1)?.version).toBe("0240_receiving_packing_roles");
    const ledger = prefix.map(({ version, checksum }) => version + "\t" + checksum + "\n").join("");
    expect(createHash("sha256").update(ledger).digest("hex")).toBe(
      "e99bca6f80da17e75809e880610cb6981af4ed6fae108eb54f4dc4e5cdab368f",
    );
  });

  it("matches every versioned SQL file byte-for-byte", async () => {
    const manifest = JSON.parse(await readFile(
      "apps/api/src/platform/migration-manifest.json",
      "utf8",
    )) as Manifest;

    expect(manifest.migrations.length).toBeGreaterThan(0);
    for (const migration of manifest.migrations) {
      const sql = await readFile(
        `apps/api/migrations/${migration.version}.sql`,
        "utf8",
      );
      const checksum = createHash("sha256").update(sql).digest("hex");
      expect(checksum, migration.version).toBe(migration.checksum);
    }
  });
});
