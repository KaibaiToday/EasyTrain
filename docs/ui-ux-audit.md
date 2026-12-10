# UI/UX 审查与排版优化（EXAM-MASTER-WEB）

- 审查对象：`<旧前端项目根目录>` 的 Svelte 5 前端（web/），以旧站 `<旧后端项目根目录>` 的模板与 `static/style.css` 作为设计基准。
- 视口：1440×900（desktop）与 390×844（mobile，isMobile / hasTouch）。
- 方法：Playwright + 本机 Edge 逐页截图 → 人眼逐张复核 → 改代码 → 重新构建 → 重新截图复核。
- 截图目录：`<本地截图目录>\ui-audit-*.png`（未提交进仓库）。

## 一、结论摘要

1. 先修掉了一处会拖垮全站的样式表语法错误：`base.css` 的 `.page-btn` 规则缺少右花括号，导致其后约 140 行样式（专注练习版式、模式卡、档案/数据表格、页头等）被浏览器整段丢弃。这也是「考试/记录/监督/管理页与已对齐页面风格不统一」的主要原因之一。
2. 考试页按旧站结构重建：`score-panel` 成绩面板 + 题号答题卡 + 全卷一次性展开 + 底部「检查答题卡」确认面板（`<dialog>`）+ 逐题选项对错与解析，替换原来「一题一屏 + 交卷无确认」的实现。
3. 把窄屏表格从「硬挤」改成「堆叠卡片」：题库、答题足迹、逐题明细、用户、反馈五处表格在 ≤640px 变为「标签 + 值」的行卡片，不再出现竖排汉字与横向溢出。
4. 补齐状态与出口：加载骨架、错误提示（把后端错误码翻译成中文）、空状态下一步、返回入口、危险操作二次确认、键盘焦点与触控尺寸。
5. 修复了 2 个真实功能缺陷：按模块练习按钮 404、限时考试没有倒计时。

## 二、缺陷清单

> 级别：高＝阻断/误导/流程风险；中＝明显影响效率或可读性；低＝打磨项。
> 状态：已修复 / 未修复（含原因）。

### 高（14）

| # | 页面 | 现象 | 影响 | 级别 | 状态 |
|---|------|------|------|------|------|
| H1 | 全局 | `base.css` 中 `.page-btn` 缺少 `}`，第 2000 行之后的样式全部被解析器丢弃 | 专注练习版式、模式卡、档案表格、页头等规则失效，页面之间风格割裂 | 高 | 已修复 |
| H2 | /exam | 点「交卷」立即提交，没有确认 | 误触即交卷且不可修改，直接损失一次考试成绩 | 高 | 已修复（答题卡确认面板） |
| H3 | /exam | 限时考试不显示倒计时（代码读 `session.ends_at`，接口并不返回该字段） | 用户不知道剩余时间，20 分钟后被自动交卷 | 高 | 已修复（用 start_time + duration 推算） |
| H4 | /modes | 按模块点「随机/顺序」跳到 `/practice/random?module=…`，被路由判为 404 | 模块练习入口完全不可用 | 高 | 已修复（router 拆分 path 与 query） |
| H5 | /practice | 移动端固定操作条与底部导航同时存在并重叠，「提交答案」被遮住一半 | 做题页主要操作点不到 | 高 | 已修复（专注页只保留一个底栏） |
| H6 | /exam | 结构偏离旧站：没有答题卡、没有 score-panel、交卷后只是文字列表 | 与旧站对比像另一个产品，且看不到错在哪 | 高 | 已修复（按旧站结构重做） |
| H7 | /questions /favorites /wrong | 移动端「题库概况」仍是左右两栏，左侧被压成每行一个字 | 首屏出现竖排汉字，正常阅读被打断 | 高 | 已修复（窄屏单列） |
| H8 | /history /history/:id | 表格在 390px 被压成竖排，表头与内容互相穿插 | 记录页在手机上基本不可读 | 高 | 已修复（堆叠卡片） |
| H9 | /history /history/:id | 「我的答案」直接显示选项 id（`1,3`），正确答案却是字母 | 用户无法判断自己选了什么 | 高 | 已修复（id → 字母映射） |
| H10 | /admin/feedback | 切到「已处理/全部」后空状态仍写「没有待处理的反馈」 | 文案与实际筛选矛盾，管理员以为有数据没加载出来 | 高 | 已修复（按 tab 区分文案） |
| H11 | /admin/users /admin/feedback | 标签页用原生 `<button>`，带浏览器默认边框且高 54px | 看起来像坏掉的按钮，与题库页 tab 完全不同 | 高 | 已修复（补齐 tab 基础样式与计数徽标） |
| H12 | /questions | 管理员「导出」按钮实际跳到导入页，不导出 | 按钮含义与行为不一致 | 高 | 已修复（真正下载 JSON） |
| H13 | /history/:id | 「返回学习记录」用 `history.back()` | 刷新或深链接进入时，点返回会直接退出应用 | 高 | 已修复（固定跳 /history） |
| H14 | /admin/users /admin/feedback | 改角色、删除、处理反馈失败时无任何提示（未捕获异常） | 用户以为操作成功，数据却没变 | 高 | 已修复（notice + 错误映射） |

### 中（32）

| # | 页面 | 现象 | 影响 | 级别 | 状态 |
|---|------|------|------|------|------|
| M1 | 全局 | 错误提示直接显示后端错误码（`not_found`、`http_500`） | 用户看不懂，也不知道下一步做什么 | 中 | 已修复（统一翻译） |
| M2 | 全局移动端 | 侧栏抽屉：Esc 不能关闭、打开时页面仍能滚动、焦点不进入 | 键盘/触屏用户容易被「困住」 | 中 | 已修复（Esc、滚动锁、焦点管理、关闭按钮） |
| M3 | 顶栏 | 面包屑「我的学习空间」不可点击 | 少了一条回概览的常用路径 | 中 | 已修复（改为链接） |
| M4 | 侧栏 | 「学习统计」与「概览」都指向 `/` | 两个入口完全一样，点击后像没反应 | 中 | 已修复（移除重复项） |
| M5 | 侧栏 | 学习者列表不限制数量，管理员的「系统管理」和账户区被挤出首屏 | 管理员要滚动侧栏才能进用户管理/退出登录 | 中 | 已修复（前 8 个 + 查看全部用户 + 账户固定在底部） |
| M6 | /supervision | 管理员看到无操作能力的「待审批请求」卡片，并指向不存在的「用户管理·关系绑定」 | 死胡同 + 承诺了不存在的功能 | 中 | 已修复（改为说明 + 指向待确认请求） |
| M7 | /supervision | 更换监督码、发起解绑没有二次确认 | 一次误点让旧监督码失效或发出解绑请求 | 中 | 已修复 |
| M8 | /supervision | 复制/更换监督码的结果提示出现在页面底部 | 用户点了按钮看不到反馈 | 中 | 已修复（卡片上方 notice + role=status） |
| M9 | /admin/users /admin/feedback /admin/import /admin/edit | 加载中直接空白，数据到达后突然出现 | 页面像坏了，容易重复点击 | 中 | 已修复（骨架屏） |
| M10 | /history /history/:id /admin/* | 接口失败时骨架永远不消失 | 页面永久空白，无路可走 | 中 | 已修复（错误态 + 重试） |
| M11 | /admin/* /learners/:id /history/:id | 没有返回入口，面包屑又不可点 | 只能靠浏览器后退 | 中 | 已修复（页头返回按钮） |
| M12 | /admin/edit | 选项不能删除、没有表单校验、保存结果只是灰色小字 | 录错选项无法删除；空题干也能提交 | 中 | 已修复（删除选项、校验、成功/失败 notice） |
| M13 | /admin/edit | 移动端「模块」输入框被两列栅格裁切 | 看不到自己输入的内容 | 中 | 已修复（min-width:0 + 单列） |
| M14 | /admin/import | 移动端横向溢出（页面宽 421 > 390） | 页面可左右晃动，右侧内容被切 | 中 | 已修复 |
| M15 | /admin/import | 导入结果/失败提示是灰色小字，挤在按钮旁 | 容易漏看，重复导入 | 中 | 已修复（成功/失败 notice） |
| M16 | /practice | 未作答直接提交时，错误提示渲染在页面最底部且可能被操作条遮住 | 点了没反应，用户以为按钮坏了 | 中 | 已修复（题干下方 role=alert） |
| M17 | /practice | 向右滑动直接跳转题库 | 误触离开练习，已答内容中断 | 中 | 已修复（移除右滑跳转） |
| M18 | /practice | 移动端隐藏底栏后没有「返回题库」入口 | 只能「结束本次练习」才能离开 | 中 | 已修复（页头返回题库） |
| M19 | /learners/:id | 最近练习为空时没有空状态；模式名显示英文；无返回 | 页面像加载失败，也无法回到列表 | 中 | 已修复 |
| M20 | /learners/:id | 三张统计卡放在四列栅格里，右侧空一列 | 版式不平衡 | 中 | 已修复（三列栅格，窄屏第三张占满） |
| M21 | /questions /favorites /wrong | 收藏/错题页仍展示全局「题库概况」（309 题、题型分布） | 数据与当前范围无关，误导 | 中 | 已修复（仅「全部题目」显示） |
| M22 | /questions | 移动端筛选下拉被长模块名撑开，整行溢出 | 筛选区不可用 | 中 | 已修复（限宽 + 两列栅格 + 按钮独占一行） |
| M23 | /history | 归档行在移动端箭头换到下一行行首 | 行结构断裂，像多了一个空行 | 中 | 已修复（三列栅格） |
| M24 | /modes | 模式卡用 emoji（⏱🔀📖↺★），与全站线性图标不一致 | 视觉不统一，部分系统字体下会变形 | 中 | 已修复（改用 Icon 组件） |
| M25 | /exam | 交卷后只有「题目/你的答案/正确答案」文字，没有选项对错与选项解析 | 复盘价值低，与旧站差距大 | 中 | 已修复（逐题选项状态 + 解析） |
| M26 | /exam | 开始考试后 `navigate` 又 `load()`，同一试卷请求两次 | 首屏变慢，且有竞态 | 中 | 已修复 |
| M27 | /login /register | 失败时提示「登录失败：http_500」；注册密码无 minlength | 文案不友好，弱密码提交后才报错 | 中 | 已修复 |
| M28 | /login | 桌面端左侧叙事区没有分区，与旧站「左叙事/右表单」结构不一致 | 登录页看起来仍是上一版 | 中 | 已修复（浅色分区面板） |
| M29 | /admin/users /admin/feedback | tab 计数与标签粘连（「管理员 1」），没有徽标 | 数字被误读成标签的一部分 | 中 | 已修复（浅色计数徽标） |
| M30 | /exam | 移动端底部答题卡按钮文字挤成「1/2答题卡」 | 位置信息不可读 | 中 | 已修复（两行排列） |
| M31 | 全局 | 分页按钮 30px、考试答题卡 33px | 触控目标低于 40px，手机上容易点错 | 中 | 已修复（≥40px） |
| M32 | 全局 | `.option`、`.tab`、`.page-btn`、`summary` 没有可见焦点样式 | 键盘用户不知道焦点在哪 | 中 | 已修复（统一 2px accent 描边） |

### 低（7）

| # | 页面 | 现象 | 影响 | 级别 | 状态 |
|---|------|------|------|------|------|
| L1 | /admin/users | 用户列表无分页 | 账号继续增长后会一屏到底 | 低 | 未修复（接口无分页参数） |
| L2 | /history /history/:id | 答案字母映射依赖「选项 id = 序号」的约定；旧数据若 id 非数字会原样显示 | 极端旧数据下仍可能显示数字 | 低 | 未修复（需 worker 返回字母，不改后端） |
| L3 | 全局 | 旧站「学习统计」页在新站没有对应路由 | 少一个旧功能入口 | 低 | 未修复（缺接口，已移除侧栏重复项） |
| L4 | /admin/edit | 没有「删除题目」入口 | 只能改不能删 | 低 | 未修复（Worker 无删除接口） |
| L5 | /exam | 50 题时答题卡占多行、未折叠 | 组卷很大时首屏被答题卡占掉 | 低 | 未修复（当前 20 题内可接受） |
| L6 | /admin/users | 没有旧站的「关系绑定」审批面板 | 管理员审批要回 /supervision | 低 | 未修复（接口/路由范围，已在监督页给出指引） |
| L7 | /exam（结果） | 页头与成绩面板都出现「再来一场」 | 视觉噪音，重复主操作 | 低 | 已修复（保留页头「再来一场」，成绩面板只留「回顾错题」） |

## 三、排版优化说明（按页面）

- 全局：`#main` 与 `.page` 的叠加内边距（24+38）合并为只保留 `.page` 的 38/36，桌面内容宽度对齐旧站；移动端页头收紧（h1 24px、eyebrow 9px）；`.form-row` 统一为两列栅格（移动端一列）并给输入框 `min-width:0`；焦点描边与 40px 触控基线统一。
- 概览：保持四张统计卡；`.stat`/`.big-number` 在修复样式表后恢复旧站比例；待复习 CTA 与两栏内容对齐。
- 题库 / 收藏 / 错题：窄屏概况改单列；`<details>` 在移动端默认收起；筛选区改为「搜索一行 + 两列下拉 + 整行按钮」；表格在 ≤640px 变堆叠卡片；收藏/错题页不再展示全局概况；导出改为真实下载。
- 模式页：宽屏（≥1200）恢复旧站「今日复习整行 + 四张卡一行」的排布；图标由 emoji 换成线性 Icon；卡片间距与字号对齐旧站。
- 练习页：移动端只保留一条固定操作条（不再与底栏重叠）；页头增加「返回题库」；提交错误上移到题干下方；移除右滑跳题库；桌面隐藏「左右滑动」提示。
- 考试页（重做）：页头（eyebrow / h1 / lede / 返回或再来一场）→ 粘性工具条（题量、已答、倒计时、交卷）→ 题号答题卡 → 全卷题目（选项按钮、多选题提示）→ 底部提交区 + 移动端上一题/答题卡/下一题 → 交卷确认 `<dialog class="bottom-sheet">` → 成绩 `panel score-panel`（56px accent 分数）+ 逐题选项对错/解析/你的答案与正确答案。倒计时 <60s 转红，时间到自动交卷并提示。
- 学习记录：归档改 `.panel` + `.library-top`（旧站结构），移动端指标只留题量与正确率、箭头回到同一行；答题足迹用旧站 `history-table`，窄屏堆叠；答案显示字母；空状态给「开始练习/开始学习」按钮。
- 练习归档：统计卡改旧站 `stats-grid` + `.stat`；明细表用 `history-table` 并在窄屏堆叠；返回按钮固定跳 /history；补错误态与空状态。
- 监督关系：按角色重组为 `panel` + `library-top` 结构；练习者的监督码做成大号 `K7M2-P9QX` 形式 + 复制；监督员的绑定表单用 `.form-row`；管理员去掉死胡同卡片与不存在的链接；所有结果提示上移到操作附近。
- 用户管理：旧站结构（页头 + 新建账号 padded 面板 + 带 tab 的表格面板）；表格列＝用户/角色/作答/监督码/操作，窄屏堆叠；删除危险色；重置密码与删除都保留二次确认；tab 计数徽标。
- 反馈处理：同上结构，列＝题目/类型/说明/提交人/状态/操作；一次拉全量后本地筛选（切换 tab 不再闪加载）；空状态按 tab 区分并给「查看待处理」。
- 导入题库：CSV/JSON 改分段控件；文件框居中并限宽；textarea 等宽字体、铺满且不溢出；导入/导出结果改为成功/失败 notice；补充列顺序说明面板。
- 题目编辑：页头加「返回题库 / 预览这道题」；题型/模块/难度用三列 `.form-row.three`；选项可增删、正确答案点选与预览；保存前校验（题干/选项/答案）并给出可读错误。
- 学习者：三列统计、最近练习用归档行样式（模式中文名 + 正确率）、空状态、返回按角色跳转。
- 登录/注册：桌面左侧叙事改为旧站式浅色分区；错误文案中文化；注册补 `minlength`/`autocomplete`；移动端表单内边距收紧。

## 四、未修复 / 受限于后端的项

1. 答案字母映射（L2）：`/api/history/:id` 只返回 `user_answer`（选项 id）与 `correct_answer`（字母）。前端按「选项 id = 序号」的约定换算；更稳妥的做法是接口直接返回 `user_letters`。
2. 用户列表分页（L1）：`/api/admin/users` 无分页参数，前端只能在 13 个账号内正常使用。
3. 删除题目（L4）：Worker 没有删除题目接口，编辑页只提供保存与预览。
4. 旧站「学习统计」（L3）与「关系绑定」审批面板（L6）：分别缺接口与页面范围，前者已从侧栏移除重复入口，后者在监督页给出明确指引。
5. 超长试卷答题卡（L5）：50 题时答题卡会占多行，未做折叠。

## 五、视觉复核记录

复核方式：Playwright 分别以 1440×900 与 390×844 打开每条路由，等待网络空闲 + 700ms 后截图，随后逐张读取图片人眼检查（文字溢出、元素重叠、内容被遮挡、按钮超出屏幕、表格横向溢出、空白过大、移动端底部遮挡）。发现的问题当场改代码并重新构建、重新截图，直到下表结论成立。

所有截图位于 `<本地截图目录>\`，文件名为 `ui-audit-<路由名>-<视口>.png`。

| 路由 | 桌面截图 | 移动截图 | 复核结论 |
|------|----------|----------|----------|
| / | ui-audit-dashboard-desktop.png | ui-audit-dashboard-mobile.png | 通过；修复了 #main 叠加内边距导致的内容偏窄、移动端统计卡拥挤 |
| /questions | ui-audit-questions-desktop.png | ui-audit-questions-mobile.png | 通过；修复了移动端概况竖排、筛选下拉撑破一行、表格横向挤压、导出按钮误导 |
| /favorites | ui-audit-favorites-desktop.png | ui-audit-favorites-mobile.png | 通过；修复了与收藏无关的全局概况、空状态缺「回到全部题目」 |
| /wrong | ui-audit-wrong-desktop.png | ui-audit-wrong-mobile.png | 通过；同题库页修复项，窄屏表格无溢出 |
| /modes | ui-audit-modes-desktop.png | ui-audit-modes-mobile.png | 通过；宽屏恢复四卡一行，emoji 换成线性图标 |
| /practice/random | ui-audit-practice-random-desktop.png | ui-audit-practice-random-mobile.png | 通过；修复了操作条与底栏重叠、缺少返回题库、桌面出现「左右滑动」提示 |
| /practice/single/1 | ui-audit-practice-single-desktop.png | ui-audit-practice-single-mobile.png | 通过；题目元信息在窄屏自动换行，不再把「QUESTION 1」拆成两行 |
| /exam（组卷） | ui-audit-exam-desktop.png | ui-audit-exam-mobile.png | 通过；组卷表单改为两列/单列，按钮与说明不再挤在一起 |
| /exam/:id（作答） | ui-audit-exam-session-desktop.png | ui-audit-exam-session-mobile.png | 通过；答题卡、倒计时、粘性工具条与底部操作条均无重叠 |
| 交卷确认面板 | ui-audit-exam-sheet-desktop.png | ui-audit-exam-sheet-mobile.png | 通过；确认面板贴合底部、按钮不超屏，Esc 可关闭 |
| /exam/:id（结果） | ui-audit-exam-result-desktop.png / ui-audit-exam-result2-desktop.png | ui-audit-exam-result-mobile.png / ui-audit-exam-result2-mobile.png | 通过；修复了 SCORE 标签竖排、分数不突出；选项对错/解析完整可见 |
| /history | ui-audit-history-desktop.png | ui-audit-history-mobile.png | 通过；修复了归档行箭头换行、足迹表竖排、答案显示 id |
| /history/18 | ui-audit-archive-desktop.png | ui-audit-archive-mobile.png | 通过；统计卡与明细表对齐旧站，窄屏堆叠无截断 |
| /supervision | ui-audit-supervision-desktop.png | ui-audit-supervision-mobile.png | 通过；管理员态去掉了死胡同卡片与失效指引 |
| /supervision（练习者） | ui-audit-learner-supervision-desktop.png | ui-audit-learner-supervision-mobile.png | 通过；监督码大号显示、复制/更换按钮可见且不超屏 |
| /admin/users | ui-audit-admin-users-desktop.png | ui-audit-admin-users-mobile.png | 通过；tab 恢复下划线样式、窄屏堆叠卡片、按钮不超屏 |
| /admin/feedback | ui-audit-admin-feedback-desktop.png | ui-audit-admin-feedback-mobile.png | 通过；空状态文案与 tab 一致、计数徽标、窄屏无溢出 |
| /admin/import | ui-audit-admin-import-desktop.png | ui-audit-admin-import-mobile.png | 通过；修复了移动端横向溢出（421→390）、文件框与 textarea 不再出界 |
| /admin/edit/1 | ui-audit-admin-edit-desktop.png | ui-audit-admin-edit-mobile.png | 通过；修复了模块输入框被裁切、选项行超宽 |
| /learners/2 | ui-audit-learner-desktop.png | ui-audit-learner-mobile.png | 通过；三列统计、空状态与返回入口补齐 |
| /login | ui-audit-login-desktop.png | ui-audit-login-mobile.png | 通过；桌面左侧叙事分区、移动端表单不溢出 |
| /register | ui-audit-register-desktop.png | ui-audit-register-mobile.png | 通过；同登录页，三字段在 390px 完整可见 |
| 移动端抽屉 | — | ui-audit-drawer-open-mobile.png | 通过；关闭按钮、滚动锁、账户区固定底部均正常 |

补充核查（自动化）：

- 32 条已登录路由 × 2 视口的 `documentElement.scrollWidth` 全部等于视口宽度（0 条横向溢出）。
- 考试全流程：组卷 → 作答 → 打开答题卡 → 确认交卷 → 结果页；倒计时显示 `20:00`（修复前为空）。
- 按模块练习：`/practice/random?module=高一化学-基本物质常识` 正常进入并显示筛选标签（修复前为 404）。
- 移动抽屉：打开后 `body.nav-open` + `overflow:hidden`，Esc 关闭并把焦点还给「更多」。
- 键盘焦点：`.nav-list a` 计算样式为 `outline: 2px solid accent`。

## 六、实际修改的文件

> **更正（2026-11-04）**：本节记录的是当轮审查的改动快照，其中 `web/src/styles/audit.css` **已不存在**。
> 该「审查修复层」后来按五层样式约定拆分并入 `web/src/styles/app.css`（组件与页面布局）和
> `web/src/styles/mobile.css`（≤767 的堆叠卡片、底栏、弹层），`web/src/main.ts` 也不再引入它。
> 找样式请直接去这两层，不要按本文路径去翻 `audit.css`。

新增：

- ~~`web/src/styles/audit.css`：审查修复层（响应式、状态、可达性、考试页与表格堆叠样式）。~~（已并入 `app.css` / `mobile.css`）
- `web/src/lib/format.ts`：模式中文名、时长/时间格式化、选项 id→字母、接口错误文案。

修改：

- `web/src/styles/base.css`：补上 `.page-btn` 缺失的右花括号（恢复第 2000 行之后的全部样式）。
- ~~`web/src/main.ts`：引入 `audit.css`。~~（该引入已随文件合并移除）
- `web/src/router.svelte.ts`：拆分 path 与 query（修复模块练习 404）、新增 `router.search`、预取考试/归档分包。
- `web/src/components/Shell.svelte`：移除重复导航、面包屑可点、抽屉 Esc/滚动锁/焦点、学习者列表限 8 条、账户区固定底部。
- `web/src/routes/Exam.svelte`：按旧站结构重做（答题卡、score-panel、确认面板、逐题解析、倒计时）。
- `web/src/routes/History.svelte`：旧站 panel 结构、字母答案、堆叠表格、错误/空状态。
- `web/src/routes/Archive.svelte`：统计卡与明细表对齐旧站、返回固定 /history、错误/空状态。
- `web/src/routes/Supervision.svelte`：角色分区、监督码、二次确认、结果提示上移、错误态。
- `web/src/routes/AdminUsers.svelte`：旧站表格结构、tab 计数、错误提示、危险操作确认、加载态。
- `web/src/routes/AdminFeedback.svelte`：表格结构、全量加载本地筛选、按 tab 空状态、处理反馈提示。
- `web/src/routes/Import.svelte`：分段控件、文件框/textarea 布局、成功/失败 notice、导出提示。
- `web/src/routes/Edit.svelte`：返回/预览、三列表单、选项增删、校验、保存提示。
- `web/src/routes/Learner.svelte`：三列统计、模式中文名、空状态、返回入口。
- `web/src/routes/Login.svelte`、`web/src/routes/Register.svelte`：错误文案、minlength/autocomplete。
- `web/src/routes/Questions.svelte`：范围文案、隐藏全局概况、堆叠表格、真实导出、筛选布局、空状态。
- `web/src/routes/Practice.svelte`：查询串响应式、错误提示位置、移除右滑跳转、顶部返回题库。
- `web/src/routes/Modes.svelte`：emoji → 线性图标。

> 未改动 `worker/`（接口、数据库、测试）、未引入新依赖。

## 七、验证方式与结果

```powershell
cd <旧前端项目根目录>
npm run build -w web
npm run check
```

- `npm run typecheck`：worker + web（svelte-check）0 errors / 0 warnings。
- `npm test`：3 个文件、21 条测试全部通过。
- `npm run bench`：200,000 次迭代，2.29 µs/op，PASS（低于 0.5ms 预算）。
- `npm run size`：入口 22.0 KB gzip，最大分包 5.6 KB gzip，PASS。
- 视觉复核：上表 23 组截图（覆盖任务要求的 18 条路由 × 2 视口，另加考试组卷/作答/确认/结果四态与移动端抽屉）均人眼确认通过；所有页面无横向溢出。

> 截图为本地复核产物，按要求放在 `<本地截图目录>\`，未加入仓库。