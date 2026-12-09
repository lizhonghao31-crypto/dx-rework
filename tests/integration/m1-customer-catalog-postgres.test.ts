import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import {
  createOwnedPostgresSchema, ownedPostgresSchema, releaseOwnedPostgresSchema,
} from "../helpers/owned-postgres-schema.js";

const url = process.env.TEST_DATABASE_URL;
const sql = readFileSync("apps/api/migrations/0241_m1_digital_customer_catalog_structure.sql", "utf8");

describe.skipIf(!url)("M1 isolated empty customer catalog", () => {
  async function inOwnedSchema(run: (client: pg.Client) => Promise<void>) {
    const schema = ownedPostgresSchema("m1_customer_catalog");
    const admin = new pg.Pool({ connectionString: url });
    const client = new pg.Client({ connectionString: url, options: "-c search_path=" + schema });
    let created = false;
    try {
      await createOwnedPostgresSchema(admin, schema);
      created = true;
      await client.connect();
      await run(client);
    } finally {
      await client.end();
      try {
        if (created) await releaseOwnedPostgresSchema(admin, schema);
      } finally {
        await admin.end();
      }
    }
  }
  it("adds an empty independent table without changing an existing relation", async () => {
    await inOwnedSchema(async client => {
      await client.query("CREATE TABLE existing_fact (quantity int PRIMARY KEY); INSERT INTO existing_fact VALUES (10)");
      await client.query(sql);
      const columns = await client.query("SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='digital_production_customers' ORDER BY ordinal_position");
      expect(columns.rows).toEqual([
        { column_name: "code", data_type: "text", is_nullable: "NO", column_default: null },
        { column_name: "name", data_type: "text", is_nullable: "NO", column_default: null },
        { column_name: "product_groups", data_type: "ARRAY", is_nullable: "NO", column_default: null },
        { column_name: "enabled", data_type: "boolean", is_nullable: "NO", column_default: "true" },
      ]);
      const constraints = await client.query("SELECT contype,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid=to_regclass('digital_production_customers') ORDER BY contype");
      expect(constraints.rows).toEqual([
        { contype: "c", definition: "CHECK ((cardinality(product_groups) > 0))" },
        { contype: "p", definition: "PRIMARY KEY (code)" },
      ]);
      expect((await client.query("SELECT * FROM digital_production_customers")).rows).toEqual([]);
      expect((await client.query("SELECT * FROM existing_fact")).rows).toEqual([{ quantity: 10 }]);
      expect((await client.query("SELECT tgname FROM pg_trigger WHERE tgrelid=to_regclass('digital_production_customers')")).rows).toEqual([]);
    });
  });

  it("fails safely on a same-name incompatible table and leaves its rows and shape unchanged", async () => {
    await inOwnedSchema(async client => {
      await client.query("CREATE TABLE digital_production_customers (original_fact int PRIMARY KEY); INSERT INTO digital_production_customers VALUES (10)");
      await client.query("BEGIN");
      try {
        await expect(client.query(sql)).rejects.toMatchObject({ code: "42P07" });
      } finally {
        await client.query("ROLLBACK");
      }
      expect((await client.query("SELECT * FROM digital_production_customers")).rows).toEqual([{ original_fact: 10 }]);
      const columns = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='digital_production_customers' ORDER BY ordinal_position");
      expect(columns.rows).toEqual([{ column_name: "original_fact" }]);
    });
  });
});
