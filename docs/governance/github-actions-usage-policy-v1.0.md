# GitHub Actions 执行政策 V4

长期规则见[根 AGENTS 的执行入口](../../AGENTS.md#日用顺序)。本文件说明实现边界；历史单次授权、分组发布与旧预算不再作为默认规则。

- 每PR首次opened只跑一次light；后续push、重开、编辑及重试不再跑light；必要 Review 后冻结候选，显式选择最终 Quick 或 Full。无关正文/同模式标题编辑不分配校验 runner，也不取消已有最终请求。
- Quick 不运行 PostgreSQL、恢复、打包或现场验收；Full 按实际 base→candidate 风险执行所需领域。未知执行风险不能当无风险。最终批准绑定准确 Head/base、等级、run/job/attempt 及实际回执。
- 请求 ref 不可变，不删除重建、force、更换nonce或用noop触发。相同请求先 reconcile。过期 Head、失败、取消、全skip、空计划和缺阶段均不能签成功。
- 实际预算由 `.github/workflows/ci.yml` 和 `full-gate.yml` 维护，文档不复制另一组值。超时先定位阶段和资源，不直接加大全局限制。

## 同Head light→Full复用

`scripts/ci/light-reuse.mjs` 发布源快照，最终Full读取 GitHub 的实际成功 light run/job 和唯一回执，下载该 run/attempt 的唯一不可变 artifact。读取需要本仓库最小 `actions: read`；不增加token写权限、仓库保护、生产秘密或安装授权。实现遵循[GitHub Artifact API](https://docs.github.com/en/rest/actions/artifacts)与官方[下载动作](https://github.com/actions/download-artifact/tree/v4)。

可复用项仅为同语义的 lint、typecheck、workspace build、迁移静态检查。Head、实际base、PR/等级、树/锁文件、Node/npm、runner镜像/平台、声明的构建环境必须一致。源快照不是最终Gate回执；源Job最终成功且服务端实际检查成功才可采用。

产物逐文件校验内容、路径和权限，禁止跳目录、覆盖tracked源码、符号链接或未验证内容。源缺失/不适用/环境变化会执行真实原检查，不能为此补跑Light；损坏产物与伪造来源拒绝。每个采用项保存源run/job/attempt与指纹，最终核证还要与当前已核light对照。不是把skipped同名检查变绿，不跨Head复用；完整历史secret扫描、生产依赖审计、业务测试、DB/恢复保持各自语义，不拿light替代。

## 受管PostgreSQL

2026-11-06 用户批准调整模拟演练的适用范围：普通业务 SQL、migration-manifest、acceptance-migration-requirements 及随附测试映射不再自动选择历史升级矩阵、Acceptance 维护及备份/恢复演练。静态迁移校验、新鲜隔离测试库的真实迁移、业务链和 Root 检查继续按原风险执行。共享门禁选择/回执代码仍要求 FULL，但不因维护映射而附加运维演练；实际 Full 运维工作流、未知部署执行器保守覆盖。

修改迁移执行/历史政策、备份/恢复工具或实际部署执行器时，仍由风险映射选择原相应演练。发布前可按实际风险使用保留的 migration-compatibility-postgres 套件及 acceptance-maintenance-drill/main-release-history-drill 等原入口，在受管隔离环境运行；本次不创建定时任务或自动现场操作。CI 不适用步骤报告为不适用，不能称已通过。此调整不修改实际部署前现场诊断、权限核查、备份或失败恢复要求。

本分支 canonical plan 和资源契约规定文件集合、配置、真实DB身份、共享注册与精确清理。mapped/chain/Root同上下文并集只执行一次；不同版本或恢复环境不得复用。参数由共享执行配置维护，记录实际解析值，不能靠机器核数默认。

并行worker交回重型schema，全部退出后父runner按同manifest顺序实际删除；交回不等于删除。立即删除契约和独立本地模式仍真实删除。失败保留清单，不扫描/通配猜归属。测试不得因缺资源接线、清理失败或被中断而签passed。

## 证据与例外

2026-11-15 中文浏览器验收修正：Linux 原生浏览器准备复用仓库已提交、带 OFL 许可的合同中文字体，在本 job 临时目录通过 Fontconfig 补充字形，保留原系统配置。配置沿原 `GITHUB_ENV` 传给同 job 后续浏览器；不依赖 APT、网络字体、Root 安装或产品 CSS 字体替换。真实 Chromium 除原启动检查外，须用 CDP 确认八个中文探针字符实际使用该字体，否则准备失败。临时字体和缓存只归本 job，非 Linux 保留原平台配置；不修改仓库外持久系统字体。机制依据 [Fontconfig 配置文档](https://fontconfig.pages.freedesktop.org/fontconfig/fontconfig-user.html) 及 [Chrome 字体使用查询](https://chromedevtools.github.io/devtools-protocol/tot/CSS/#method-getPlatformFontsForNode)。原首页190px密度、无溢出及对齐断言保留，不能用缺字方框或放宽阈值代替真实中文验收。

summary按实际outcome列成功、失败、取消、不适用及未执行。render/清理成功不等于Gate成功。操作者核证不是平台保护；未知服务器设置保持未知，不擅改required checks。用户明确接受某PR剩余风险而直接合并时，保留失败、未验范围和原文来源，绝不伪造Gate成功；该单次决定不扩大成长期豁免。

Review服务恢复、连接器/CLI传输差异及有效授权按[协议](review-first-final-head-20261027.md)处理，不为无关平台波动重复跑全部业务检查。

## 完整非DB与PG独立执行（PR1）

Full 请求先通过[受影响原入口检查](final-closeout-v1.md#full-受影响原入口)，才分配公共准备、完整非DB、完整PG和最终聚合。公共准备仍核准确请求、风险、现有light来源、构建与静态检查；两个测试job只依赖该准备job，各自从准确Head检出并锁定安装。共享构建快照绑定head/base/PR、run/attempt、源码树/锁文件、Node/npm、镜像及构建环境、构建时间、风险和规范文件计划；下载后核整个快照摘要与逐文件内容、路径及权限，再恢复，拒绝tracked覆盖与符号链接。PG初始迁移、角色与各版本/恢复演练继续在其自己的隔离环境内执行；它不接收非DB测试产生的文件或数据库。

PG canonical普通/immediate/long顺序、worker、测试时限、mapped/chain/Root去重和cleanup规则保持。Full concurrency移到已完成事件选择的调用job，覆盖整个可复用工作流，避免兄弟job争用同一组而互相串行或取消。每个实际执行job有有限预算；最终聚合只有元数据操作。拆分后的各job预算不是原单worker总墙钟上限，不能把预算值当实测耗时。

最终聚合要求所有job实际成功、独立lane回执同一请求/run/attempt/共享构建摘要、完整且无重叠的原检查分区；按原风险规则拒绝缺项、失败、取消和必需检查skip。PG沿用原receipt的计划/上下文/cleanup核验；原生非DB JSON及PG receipt（含原执行结果）分别留为artifact。上传或汇总失败也不签成功，之后的原最终认证继续校验完整tuple。

证据边界：该改造保持执行命令、文件集合与业务断言，不建立第十六节建议的独立case期望目录。v1 PG receipt仍只证明文件计划、每文件至少一项通过和清理；不能宣称所有应有case已完整执行。非DB原有acceptance PG文件无TEST_DATABASE_URL时的11项skip仍单独披露，不升级为PG通过或新增豁免。PR2的选测、分片、case目录或重试复用另定范围。没有同范围实际运行数据前，不报告提速比例或费用下降。

### 托管镜像滚动更新与本地重建

Full 固定使用 ubuntu-24.04 OS 标签；标签仍可能分配不同周版镜像，不能保证 ImageVersion 相同。跨 runner 恢复仍要求完整环境指纹相等。只有同一 OS 的非空镜像版本不同、其余源码树/锁文件/Node/npm/平台/架构/构建参数完全相等时，lane 才能转为本地重建：先校验原快照及全部路径和内容，清除已核合法的 dist 输出，再执行完整 workspace build；不恢复该快照的构建文件、不复用构建成功状态。镜像 OS 或其他输入不同仍拒绝。

本地构建成功后记录其真实环境、输出文件摘要及原快照来源；测试结束再次核环境和输出未变。聚合要求每个 lane 的构建凭证与共同请求及来源匹配，区分 restored 与 rebuilt，缺凭证、失败重建、篡改或环境漂移均拒绝。此路径保证测试使用本 lane 环境生成的产物，不声称不同镜像字节等效。重建有额外成本，不是放宽跨镜像产物复用，也不是自动重试 CI。


## 原生准备与资源约束

- 测试准备按当前用例实际消费的业务状态选用最小原生路径，不让只需正常就绪状态的下游用例重复执行拒绝、重报等历史场景。精简必须显式限定调用者及参数；原完整路径默认保留，历史、权限、并发、回滚与幂等场景不得被全局跳过。
- 共用 helper 内的断言也是测试覆盖。减少重复准备前须记录被省略的动作和断言、仍覆盖相同业务条件的 canonical 用例及当前调用保留的状态前置；相同套件数或用例数不能替代这份映射。不得以失效身份、Root、空资源、mock 或直接伪造完成事实代替真实业务链。
- CI 优化先减少无关准备与重复工作，不默认增加 runner、分片、worker 或连接池；墙钟和累计资源消耗分别报告。历史计时仅标原 Head、plan、环境和执行来源，未做当前版本性能验证就不宣称新增节省或稳定提速。
- 本地与CI显式记录实际工具版本、配置、解析worker上限、实际进程并发和资源边界；不能依赖机器核数默认推导，也不能把Node的taskset称作整个数据库/宿主与CI硬件等效。
- worker及窗口数值只有一个权威实现，本地/CI共用；文档引用实现，不另抄参数。并行固定、有界，只用于归属和状态隔离安全的任务。不同DB仍可能共用实例级锁、内存和端口，不能仅凭schema隔离认定无争用。
- 超时按阶段起止、墙钟/累计耗时、并发、锁等待、清理和终止日志定位。区分测试timeout、job预算、人工取消、基础设施错误和未知；只有canceled字样不能认定取消人。
- 创建、注册、清理使用同一资源契约；未知前缀/目标在创建前拒绝。只清本run精确manifest和已核实际隔离库身份的资源，不扫描猜归属或通配清库。
- 受管并行重型schema由worker明确交回，全部worker退出后父runner精确顺序清理；交回不等于已删除。立即删除契约与无受管runner本地模式保持真实删除。失败、异常退出和中断须保留manifest直到实际验证清理完成。
- mapped/chain/Root在同Head/base、run/attempt、Node/PG版本、角色、库身份、配置和资源契约下取并集执行一次；PG13/PG16、恢复/权限上下文不能互相替代。空计划、缺套件、失败或未清理不能签passed。
- 同Head的light检查/构建复用必须校验实际成功run/job、准确base、工具链/锁文件/环境指纹及产物完整性，记录原执行来源。指纹改变就执行受影响检查；失败、缺项或无法可靠验证时不复用。不支持的跨Head复用明确拒绝，不拿缓存当成功证据。
- 发现缺口补最小反例和现有便宜预检，不另造重复完整Review/Full平台；静态校验不能宣称保证所有动态资源或业务遗漏为零。

## 精确选测

- Full 等级与套件集合分别判断。已审核的单一独立 PostgreSQL 测试入口及其显式 cases 仅修改时，保留原入口、配置、断言与 Full，不无条件追加无关固定业务链；白名单以 `scripts/ci/full-gate-risk-map.mjs` 为准。多个入口、共享 fixture、权限、迁移、核心写入、未知/删除路径和未分类 domain 代码继续保守选测。新增缩减规则须同时维护明确消费者映射与治理反例，不能用任意 flags 跳过保护；不因缩减套件数宣称性能收益。

- 精确选测的 cases 绑定须核顶层真实静态导入，注释、字符串、类型导入和动态导入不作为执行证明；已变更 cases/受审入口缺失绑定时拒绝选测，不能靠追加整链冒充该 cases 已运行。选测输入统一关闭 Git rename 折叠，纳入删除旧路径及新增路径；静态绑定无法可靠解析时明确阻断，不自动安装依赖或降为空影响。

- 后端选测采用受审业务源 profile，而非所有后端一律附加相同业务链。SLA/Journey 精确路径集合必须保留原生读写、投影、时钟、性能、PG兼容、Root与完整业务桥接；仅剔除已逐项证明不消费这些变化的独立历史/样品套件。任何未登记路径、权限、迁移、公共fixture、公共契约入口或其他业务域混入，恢复保守整链。规则与逐项依据见 [SLA/Journey 选测依据](../engineering/ci-sla-journey-selection-20261117.md)；不得把候选清单当已批准删除，不凭套件数推算秒数。

- `packages/domain/src/digital-sla-plan.ts` 是由 domain 根模块间接加载的共享引擎，改动时必须保留所有间接加载消费者及明确原生 Journey 消费者，不适用普通 Journey 源 profile 的五项缩减；精确审核范围内仅可省略独立 SQL 历史 own-tail 项，混入范围外文件恢复完整链；不得把“未主动调用某函数”写成“无运行时依赖”。

## 预算与重试

- 使用本分支实际支持的预检和 canonical runner；不引用不存在的另一分支脚本。GitHub Actions 是验收层，不是调试器；已知配套未完成不 push 试运气。
- 初始化、seed、迁移、fixture变化先验证新鲜、带安全标记的低权限隔离库及失败清理，再跑受影响旧新组合。mock不能替代必要真实DB。
- 风险按冻结实际 base→候选差异计算，不手填低风险 flags 缩范围。未执行、环境缺失、空计划和全skip记未验证，不记通过。
- 所有 PR 创建前选 `[QUICK]` 或 `[FULL]`；权限、财务数量、迁移、核心状态、关键跨模块、Actions/部署/共享平台、P0/P1及明确要求用FULL。最终只选所需一种等级，不重复跑Quick和Full。
- 每个自动验收批准绑定完整Head、实际base、模式、run/job/attempt及执行回执。旧Head、skipped同名检查、缺阶段、拼接不同运行不能批准新tuple。两条路径合并均使用expected Head，并核实际merge/tree。
- 不可变最终请求只创建一次；发送不确定先核存在/结果，不force/update/delete、不加nonce绕失败。不造noop commit。
- 已查明瞬态原因后，同一Head最多重试一次；断言失败先读完整日志和同类消费者，集中修正。没有根因不盲重跑，不直接增加全局timeout或删除断言。
- 工具凭证/日志通道失败先读支持能力和准确错误；复用授权连接器的可读证据可以，但不伪称原CLI成功，不索要/替换令牌或规避拒绝。不反复尝试已知不支持的端点。

CI 和浏览器执行预算保留合理波动余量，依据实际阶段耗时与外层预算一起处理，避免过短包装超时造成反复全量重跑；业务 SLA、产品性能断言及有界终止和清理保持独立。综合多角色、多宽度、规模性能在代表集成版本集中验证，各 PR 只主动增加受影响的必要检查，并复用满足原条件的有效结果。
