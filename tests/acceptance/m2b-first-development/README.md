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

C1 预算接缝的本地定向复验在正式前置模式另加 `M2B_VERIFY_C1_BASIS=1`。浏览器仍走原业务入口，止于正式发布预算；随后在同一隔离库以不同客户日期的原双 PO 验证服务端取价及交接校验。已发布预算没有原页面修改入口。旧页面读到的版本失效用私有合成事务实改当前依据后断言拒绝，再回滚并检查零副作用，不代替完整外发提交。


C1 停收回执定向用例在原 runner 设 `M2B_BROWSER_CASE=formal-budget M2B_VERIFY_C1_STOP_REPLAY=1`。两套实际应用入口分别接单和停收，共用本轮一次性 PostgreSQL。原页面提交后只丢浏览器响应，由原「核对上次提交结果」重放同键同内容。用例验证未绑定的新请求、改内容及不同身份拒绝，由已成单的生产管理原入口选厂，止于老板可接。不会执行合同、回签、裁床或全链。

C1 首轮审查的窄回归使用 `M2B_BROWSER_CASE=formal-budget M2B_VERIFY_C1_WRITE=1 M2B_VERIFY_C1_REVIEW_SCOPE=1`。原浏览器只准备一笔已批准合成合同，随后走真实服务路由及具实际岗位的隔离 PG，核财务读授权、字段/写/导出边界和手工款号归一识别。不执行裁床或停收场景。可用本地 `C1_REVIEW_BASELINE_SERVICE` 指定已审基线服务源码做同库对照，基线只运行读取和识别谓词，不提交任何业务写。

### Root 代建外发单后的母单生产进度

在隔离 PostgreSQL 的合成正式单中，保留既有主跟单。由 Root 从正式预算原入口建外发单，经原选厂、批准、实际发片和原驻厂上报留下一笔有效报告。不要直接改创建人、母单绑定、派单或报告记录。复验用已实办的同一隔离快照，不在这里再次建单或上报。

用正常应用启动并向本机提供同源页面与 API，开启相应试点。准备 JSON，包含来自真实回执和只读账本的 `mother`、`execution`、`decision`、`report`、`po`、`quantity`、`owner`、`rootCreator`、`ownerAlias`、`otherAlias`。两个别名是隔离登录的不同跟单，其中 `owner` 必须与创建外发的 Root 不同。

```sh
python3 tests/acceptance/m2b-first-development/root-scoped-progress.py \
  http://127.0.0.1:<本地端口> /绝对路径/root-fixture.json /绝对路径/证据目录
```

同一用例在旧候选上应抓到主跟单列表缺失与详情 404，修复版应在原入口读到同一执行及报告并回原 PO 行。无关跟单、错工厂决定和旧无范围看板仍按原规则。检查不写业务数据，不以线上人员或数据重放。

### 停收后接续原尺寸复核并首发制单

使用同一张已接入、未发制单的隔离合成母单。保留同轮已通过尾查、真实验布、记录客户认可后原任务分派，以及可沿用的现行原纸样，**不要在切换停收前替技术岗完成复核**。场景证据目录的 `raw/browser-prepare.json` 来自该原入口办理，包含 `reviewPending` 的原单、任务、最终认可、纸样及验布引用。

以正常应用启用正式单与制单首发，停收模式不打开尾查专用测试标记。用隔离 Chromium 和本机 Web/API 代理执行 `stopped-size-review-browser.py`，依次核原待办、原技术岗完成同一任务、跟单首次发 V1 和生产管理读回。原版应抓住正向失败，候选正反例应通过。OFF 另以 `PROOF_PHASE=off` 验证关闭，不改业务数据。恢复包提供本次合成快照、启动入口及精确 red/green 环境，不在现网使用。
