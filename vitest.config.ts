import { postgresTestFiles } from "./scripts/test-suite-plan.mjs";
import {testExecutionConfig} from './scripts/test-execution-config.mjs';
import { defineConfig } from "vitest/config";

export default defineConfig({
  assetsInclude: ["**/apps/api/migrations/0245_warehouse_receipt_dispatch.sql", "**/apps/api/migrations/0249_sourcing_settlement_schedule.sql", "**/apps/api/migrations/0259_sourcing_po_terms.sql", "**/apps/api/migrations/0262_factory_receipt_scope.sql"],
  test: {
    environment: "node",
    env: { DATABASE_URL: "" },
    // Ordinary PG regressions keep their original strict timing and run alone.
    // Bounded concurrency belongs to the separately configured long chains.
    maxWorkers: process.env.DX_REWORK_TEST_SUITE_KIND === "postgres" ? testExecutionConfig.workers.postgres : testExecutionConfig.workers.nonDatabase,
    include: ["tests/**/*.test.ts"],
    exclude: process.env.DX_REWORK_TEST_SUITE_KIND === "postgres" ? [] : postgresTestFiles(),
    clearMocks: true,
    restoreMocks: true,
  },
});
