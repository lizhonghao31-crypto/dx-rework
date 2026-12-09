# M2B 本地原页面业务验证

正常启动与角色回归由 `tests/integration/m2b-first-development-postgres.test.ts` 执行，纳入现有 PostgreSQL runner，使用其标记测试库和内建合成身份。以下可重复浏览器入口验证原页及业务事务，使用合成时钟和回环文件接口，不替代正常启动回归或真实 OSS 验证。

准备已经安装的锁定 Node 依赖、Python 的 Playwright 与 Pillow、可执行的本地 Chromium 和 PostgreSQL 16.13。先运行 `npm run build:packages` 和 `npm run build --workspace @dx-rework/web`，不走根目录的 postbuild 整体 Gate。另备精确检出 #1198 `68725ff3dac1add8dce709ed45942921a8129020`，无需部署或拷贝数据库。

- `M2B_LOCAL_M1_CHECKOUT` 指向上述独立检出目录。
- `M2B_LOCAL_PG_BIN` 与 `M2B_LOCAL_CHROMIUM` 分别指向本机 PG 二进制目录与 Chromium 程序。
- `M2B_LOCAL_EVIDENCE_DIR` 是仓库外、目前不存在的私有绝对路径。

从被测检出运行 `bash tests/acceptance/m2b-first-development/run-local.sh`。脚本只起独立回环 PG，按锁定账本升级，生成合成身份和文件，禁止 Chromium 访问非回环地址。退出时清理本轮数据库和临时对象，不向外部发送通知。证据目录包含合成样板截图和明细，留作隔离审查，不进 Git 或发布包。

样板设置从原「订单打板 → 首轮开发样板设置」进入，只对已有授权的生产管理、老板组、Root 且样板服务已挂载时显示。初始默认 OFF；部署配置独立控制是否挂载，不会因保存公司时效、设计编号、固定裁板或所需品牌而打开或接收新单。用当前有效人员，保存提交原因及版本。原板房执行价、供应商及岗位授权仍沿现有各自入口，不将合成数据、设置夹具或 SQL 发送到生产。

默认浏览器用例从空结构用上述正式页面保存，普通设计不能调用写入，随后完成正向和超期样板。另可给相同命令设置 `M2B_BROWSER_CASE=pagination`，专验 17 条草稿分页、打开无编号记录、返回保留页码及筛选重置。每次用独立结果目录。首次初始化时间包含部署、造数与浏览器启动，不属于业务性能。

正式下单与预算前置可用同一原 runner 的 `M2B_BROWSER_CASE=formal-budget` 运行。在隔离环境设置正式公司时效和合成客户的有效主跟单，按原首发、核料与纸样入口办理，再从同一张合成单确认正式下单、采用原 IE、登记客户确认和正式预算。保留独立超期正式审批、角色拒绝、原业务回归和无外部通知检查；该 harness 不代表生产配置或真实 OSS。
