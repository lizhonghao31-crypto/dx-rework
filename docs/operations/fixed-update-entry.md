# 固定更新入口

## PR04 候选的入口边界

仅适用于审核通过并已明确安装对应控制器的环境。本文不授权安装或上线。GitHub 的 `pr-17-release.yml` 与 `acceptance-release.yml` 保留原构建和打包检查。应保留 `dry_run=true`。旧归档直发已停用，取消勾选时在检出前停止。不要从历史版本运行旧传包脚本，也不要将 Pilot 请求转到正式站。

| 用途 | 已安装的固定入口 | 核对内容 |
|---|---|---|
| 验收 | `dx-acceptance update <核准的40位提交>` | 必须是 `integration/release-recovery` 的准确分支头。包装入口 `dx-rework-update acceptance` 从环境变量 `COMMIT_SHA` 取得同一个值 |
| 正式站普通更新 | `dx-rework-update main` | 环境变量 `COMMIT_SHA` 必须来自 `release/digital-production-v1`，`EXPECTED_ACTIVE_SHA` 必须匹配在用提交。只允许完整迁移历史相同 |
| 正式站有结构变化 | `dx-rework-maintenance-update` | 同样核两个完整 SHA。另核维护计划、旧程序恢复材料和备份。首次生产切换仍须单独批准 |

`main` 是原包装命令的站点参数，不再表示自动取 Main 最新代码。首次切换前的旧版急修继续按现役提交和原审批入口办理。

首次由用户从已单独获准并经审核的准确工具 SHA 的完整远端 checkout 执行 `bash scripts/dx-acceptance.sh install <同一40位工具SHA>`。不要从生产 partial/promisor 仓库 local clone、shared clone 或复制对象库。安装先核预期 SHA 与实际卷容量，产生 root 所有的不可变工具版本及两个原子入口；第二入口失败恢复两者。中断后可以从同一干净 checkout 重试，已有版本不完整时拒绝覆盖。

Acceptance 通过现有 dxrework Git SSH 身份从唯一远端建立独立完整对象库；不改变生产 checkout，不读取或输出私钥。准确候选必须匹配整合分支当前头，完整性检查与 archive 完成后才继续。旧工具自身验证新快照：scripts/infra 的全部执行代码、迁移校验策略、依赖锁定必须完全一致；只允许冻结迁移历史不变、新增迁移 SQL 与清单精确匹配，以及 main 扩展清单追加。审核过的执行策略据此自动安装候选绑定的工具数据版本并原子更新入口，保留旧版本。工具版本与候选版本分别输出。

如果工具代码、策略或依赖改变，返回 `TOOL_CODE_UPGRADE_REQUIRED`，发生在构建、备份、停止 Acceptance 和 migration 之前。这里不是未经审核任意 HEAD 的 root 代码自更新通道。未知历史、checksum 漂移、SQL/清单不一致继续拒绝；后续编号超出现有已审核策略时也不能自动放宽。真正的新执行策略需独立审核和明确安装，正常业务与兼容清单更新不再靠用户拼脚本。

保留既有 Acceptance 的停止、迁移和恢复流程，不承诺它无中断。不能用工具刷新成功代替业务发布、Gate、Review 或线上验收成功。

2026-10-27 的六 PR 修复中，PR6 补充下载/解包/依赖构建/备份/停服前的实际挂载峰值估算，固定本机 Acceptance DB name/port/OID/role 与仅只读的存储元数据观察，以及不可变 PM2 live/saved 重启路径。估算失败不清理备份、历史或自动扩盘；旧 `diagnose` 不自动刷新执行策略。安装/候选 SHA、逐阶段容量与恢复证据、限制和用户更新顺序均以 [Acceptance 唯一手册](acceptance-lab-runbook-v1.0.md#4-每一批acceptance固定流程) 为准。这些是本地/CI 工具能力，不代表本轮已在现场执行。

隔离证据：Node22.22.2 定向四组 27 项通过；真实 PostgreSQL13.23 十种历史升级通过，包含冻结 main222→release238、旧main/Acceptance历史、部分事务提交重试、checksum/未知历史拒绝与业务哨兵/原 applied_at 保留。本地 npm run check 全部通过。真实 Python3.6 容器执行原 installer 两次，不可变版本及两个原子入口安装/重试通过；同解释器执行真实238项策略校验通过。上述不是生产 ECS 安装或真实业务持续下单演练。
