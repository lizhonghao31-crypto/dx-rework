# AGENTS.md — 达兴施工入口

适用 `lizhonghao31-crypto/dx-rework`。这是唯一政策入口。最新明确批准的业务决定优先，同步相关规范和来源。旧暂停、SHA 或一次性授权不自动恢复。

## 日用顺序

1. **开工**核获授权分支的实际远端 SHA。默认 main，已授权 release 用自己的真实 base，不拿缓存或 FETCH_HEAD 代替。一次记录目标、范围、验收、工作分支和已有授权，读相关规范。[开工、授权与停止](docs/governance/chatgpt-codex-construction-workflow-v1.0.md#开工与授权)
2. **施工**一张 PR 交一个目标。按批准→写入→新旧消费者→历史、权限和时钟→用例记录实际影响。做必要真实入口验证。提交前核完整 diff，仅暂存批准项，运行 `node scripts/ci/construction-evidence.mjs verify-change <真实base>`，提交后清洁检出复验。[影响与证据](docs/governance/construction-evidence-v1.md#影响链与原入口)
3. **审查**首次 Light 与必要 GitHub Codex Review 并行。每 PR 默认至少一轮、最多两轮 Review，本治理两张均至少一轮。收齐发现集中修复，有需要才做第二轮。第二轮后留修复 diff、定向结果与线程闭环，直接申请 Full，不等第三轮或冒称最终 SHA 已审。低风险 Quick 仅引用适用的既有明确豁免。满 15 分钟先核在途与历史，不另增轮次。[Review 与恢复](docs/governance/review-first-final-head-20261027.md#review与恢复)
4. **验收与合并**冻结 Head 和实际 base，只请求所需 Gate。Full 前复验受影响真实入口，提交外置收口包真实用例，托管 `affected_entries` 通过才开 Full worker。业务入口不适用须据实差异说明，仍验证真实治理/CI 入口。高风险在开 Full 前及合并前与原授权核对。核真实回执、Review 和 expected Head 后才按授权合并，再核实际 merge/tree。[收口包](docs/governance/final-closeout-v1.md) · [自动验收与人工决定](docs/governance/review-first-final-head-20261027.md#自动验收与人工决定) · [Actions](docs/governance/github-actions-usage-policy-v1.0.md)

已明确授权全程推进的范围内普通修复、验证、Review 和已授权合并，不逐 PR 重问。合并不等于部署、真实数据或真人权限授权。CI、合并、部署和业务验收分别报告。未经授权不得操作现场、真实数据、权限、备份、密钥或平台保护。[运行安全与三种兼容意图](docs/governance/runtime-compatibility-and-safety.md)

## 领域入口

[返工和通用](docs/requirements/startup-requirements-v1.2.md) · [身份与权限](docs/requirements/platform-permission-golden-source-v1.0.md) · [样衣](docs/requirements/sample-system-migration-v1.0.md) · [外发、供应商、合同与生产](docs/requirements/sourcing-supplier-production-v1.0.md) · [UI](docs/ui/ASTRYX_UI_SPEC.md) · [业务分析](docs/requirements/business-analysis-limited-ui-golden-source-v1.0.md)

[业务模块边界](docs/architecture/business-module-boundaries.md)沿实际入口维护，未迁出部分不动。例外在原 PR 记录原因、成本、风险与回退。
