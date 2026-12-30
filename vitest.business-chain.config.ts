import { defineConfig } from "vitest/config";
import {testExecutionConfig} from './scripts/test-execution-config.mjs';

export default defineConfig({
  assetsInclude: ["**/apps/api/migrations/0245_warehouse_receipt_dispatch.sql", "**/apps/api/migrations/0249_sourcing_settlement_schedule.sql", "**/apps/api/migrations/0259_sourcing_po_terms.sql", "**/apps/api/migrations/0262_factory_receipt_scope.sql"],
  test: {
    environment: "node",
    env: { DATABASE_URL: "" },
    // Bounded parallelism and the shared user-approved correctness allowance.
    maxWorkers: testExecutionConfig.workers.longCorrectness,
    include: ["tests/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    testTimeout: testExecutionConfig.correctnessTimeoutMs,
    hookTimeout: testExecutionConfig.correctnessTimeoutMs,
  },
});
