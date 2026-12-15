# AGENTS.md — 达兴施工入口

唯一施工入口。最新明确批准优先，同步规范和出处。旧 SHA、暂停和临时授权不自动恢复。

## 日用顺序

1. [开工与授权](docs/governance/chatgpt-codex-construction-workflow-v1.0.md#开工与授权) 核目标远端 SHA、范围与验收。每 PR 一个目标。独立任务可并行，有依赖等合入，共享写入单人控制。仅查证或写方案不改仓库、不跑 CI。
2. [施工](docs/governance/construction-evidence-v1.md#影响链与原入口) 沿原入口核写入和新旧读取，复用组件与事实。保旧单、金额、权限、时钟、审计和已批 Root 例外。验允许与拒绝，按需验并发、幂等、恢复。核全量差异、改名两端及未跟踪项，只暂存获准文件。运行 `node scripts/ci/construction-evidence.mjs verify-change <真实base>`，提交后干净检出复验。
3. [审查](docs/governance/review-first-final-head-20261027.md#review与恢复) 首次 Light 与必要 GitHub Codex Review 并行。默认至少一轮、最多两轮，集中修复。第二轮后留差异、定向结果和线程闭环，不等第三轮。独审不抵正式审查。低风险 Quick 豁免须有适用授权。
4. **业务实办** 已复现的故障先用测试抓到原错，修完用同一用例复验。Full 前用本 PR 实际代码在本地隔离环境以真实浏览器和 PostgreSQL，从原岗位、原入口办到下一岗，核写入、接手续办和受影响旧流程。CI 和 Review 不能替代。依赖现场历史或配置的，合并前标“现场待验”。合入并按批准批次部署后，在现有 Acceptance 复核入口和交接。复用同版有效结果，站点不兼容保留待验，不跳安装保护。纯治理说明依据，验真实检查入口。
5. [收口](docs/governance/final-closeout-v1.md) 冻结 Head/base/目标，按[风险](docs/governance/github-actions-usage-policy-v1.0.md)选 Quick 或 Full。高风险在 Full 前和合并前核原批准。外置包走 `request-final`，Full 先过 `affected_entries`。核 Review、`verify-merge` 和同版回执，按授权用 expected Head 合并并读回 merge/tree。[人工决定](docs/governance/review-first-final-head-20261027.md#自动验收与人工决定)

授权内不重问。叫停即停，写入不明先只读核实，不绕拒绝。部署、现场数据、真人赋权、备份、密钥和平台保护须另获授权。分报施工、未验、审查、CI、合并、部署与业务验收。[运行安全](docs/governance/runtime-compatibility-and-safety.md)

## 领域入口

[返工和通用](docs/requirements/startup-requirements-v1.2.md) · [身份与权限](docs/requirements/platform-permission-golden-source-v1.0.md) · [样衣](docs/requirements/sample-system-migration-v1.0.md) · [外发、供应商、合同与生产](docs/requirements/sourcing-supplier-production-v1.0.md) · [UI](docs/ui/ASTRYX_UI_SPEC.md) · [业务分析](docs/requirements/business-analysis-limited-ui-golden-source-v1.0.md)

[业务模块边界](docs/architecture/business-module-boundaries.md)沿实际入口维护，未迁出部分不动。例外在原 PR 记录原因、成本、风险与回退。
