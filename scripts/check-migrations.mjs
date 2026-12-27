import {assertMigrationSequence} from './migration-history-policy.mjs';
import { discoverValidatedMigrations } from "./migration-lib.mjs";

// A retirement is approved only for its exact reviewed SQL, including
// the data reconciliation and fail-closed guards. Never trust a prefix.
const reviewedRetirements = new Map([
  ['0246_po_customer_delivery_date', '92432acaf6295c477f5a09096da99fb34056c5afab716b4b9e547a5dda4d0013'],
  ['0258_retire_budget', 'ba724447334161764c483ff7b6d04e93c74fcfcd2d585dc69d5e77dd322c4454'],
]);
const migrations = await discoverValidatedMigrations();
if (migrations.length === 0) throw new Error("At least one versioned migration is required");

const destructivePattern = /\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE\s+TABLE|ALTER\s+TABLE[\s\S]*?DROP\s+COLUMN)\b/i;
assertMigrationSequence(migrations);
for (const migration of migrations) {
  if (!migration.sql.trim()) throw new Error(`Migration is empty: ${migration.name}`);
  if (destructivePattern.test(migration.sql) &&
      reviewedRetirements.get(migration.version) !== migration.checksum) {
    throw new Error(`Destructive SQL requires an explicit reviewed migration plan: ${migration.name}`);
  }
}

process.stdout.write(`${JSON.stringify({ success: true, migrations: migrations.map(({ version }) => version) })}\n`);
