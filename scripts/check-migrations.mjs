import {assertMigrationSequence} from './migration-history-policy.mjs';
import { discoverValidatedMigrations } from "./migration-lib.mjs";

// Only the reviewed, exact PR09-C rewrite (including its conflict guard) may
// retire this column. A new version or even one changed byte needs new review.
const reviewedRetirement = {
  version: '0246_po_customer_delivery_date',
  checksum: '92432acaf6295c477f5a09096da99fb34056c5afab716b4b9e547a5dda4d0013',
};
const migrations = await discoverValidatedMigrations();
if (migrations.length === 0) throw new Error("At least one versioned migration is required");

const destructivePattern = /\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE\s+TABLE|ALTER\s+TABLE[\s\S]*?DROP\s+COLUMN)\b/i;
assertMigrationSequence(migrations);
for (const migration of migrations) {
  if (!migration.sql.trim()) throw new Error(`Migration is empty: ${migration.name}`);
  if (destructivePattern.test(migration.sql) &&
      (migration.version !== reviewedRetirement.version || migration.checksum !== reviewedRetirement.checksum)) {
    throw new Error(`Destructive SQL requires an explicit reviewed migration plan: ${migration.name}`);
  }
}

process.stdout.write(`${JSON.stringify({ success: true, migrations: migrations.map(({ version }) => version) })}\n`);
