## 目标与范围

- 角色、问题、完成标准、批准来源及禁止项
- 仓库、实际目标分支与 Base SHA、工作分支与当前 Head SHA
- 规则依据、涉及文件和入口、适用的 Figma 页面
- 风险等级 [QUICK] 或 [FULL]、回滚方法、外部依赖
- 规则、权限、接口、UI、数据结构、现场影响和未决写入
- 大文件增删理由、新 SQL 用途、核心写入和范围变更的批准索引（适用时）

## 验证与未验

- [施工记录](../docs/governance/construction-evidence-v1.md)、原有失败、命令、日志、结果、耗时与重跑原因
- 原岗位与原入口、浏览器和数据库写入、下一岗接手及旧流程，附适用的桌面或移动截图
- 权限允许与拒绝、状态、并发、同键和异键重试、失败恢复
- 未验或不适用的具体原因、现场待验项

## 审查与交付

- 首次 Light SHA 与结果，Review 请求编号、时间、实际审核 SHA、发现及修复闭环
- 冻结 Head 与实际 base、[收口包规则](../docs/governance/final-closeout-v1.md)、最终 Gate 等级和 run/job/attempt、核证结果
- 按[根规则](../AGENTS.md)分别记录合并 SHA/tree、部署、Acceptance 复核、产品和业务验收的实际状态
