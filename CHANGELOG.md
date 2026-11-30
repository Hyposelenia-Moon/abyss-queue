# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)

## 4.12.1

修复：主播卡片的封面在未开播时不显示。

- `components/render.js` 的 `anchorLiveView()` 不再只在开播时给封面，未开播也带出 B 站头像（取不到才回落主播名首字）。
- 出图仍在服务端下载封面（Referer / 8 秒 / 3MB / 10 分钟缓存），开播与没开播同一条路。
- `test/anchor-live-card.test.mjs` 20 → 21 条（未开播也带封面、没封面回落首字），套件仍 68 套。

## 4.12.0

新增：`#主播 <名字>` 与 `#爱播` 的出图改为「卡片图 + 开播状态文字」，开播与没开播都出图。

- 卡片页头按状态写「直播中 / 未开播」（未开播用灰字），没开播时不再显示标题行。
- 图片下面跟一行开播状态：`开播状态：直播中 · <直播间链接>` / `开播状态：未开播 · <链接>`；表里没填 B 站时写「表里还没填 B 站」。
- 封面的服务端下载只在开播时做（Referer / 8 秒 / 3MB / 10 分钟缓存），失败回落主播名首字占位；出图失败仍回落原文本详情。
- `test/anchor-live-card.test.mjs` 由 18 条扩到 20 条（开播/未开播都出图 + 三种状态文字 + 页头契约），`test/workflow.test.mjs` 跟改 `#主播` 的断言；套件仍 68 套。

## 4.11.3

修复：排队表里「本人已完成」保存后无法取消。

- 服务端保存时会把「本人已完成」换成这一行的群昵称，编辑器的完成情况菜单只认字面值，于是再次打开时「本人已完成」是灭的、菜单里又没有群昵称胶囊，无法取消。
- 菜单现在把「本行群昵称」也当成本人完成：胶囊保持点亮，再点一次清掉、行回到排队中；已完成行的「改回排队中」入口不变。
- `editor/test/attack-status-scope.test.mjs` 补一条断言（先红后绿），套件仍 68 套。

## 4.11.2

### 修复
- 开播卡片排版：`.skrow .sheet` 固定列宽放不下「幻想真境剧诗 强项」，`强项` 被折成两行——列宽 96 → 120px 并 `white-space: nowrap`。
- 卡片空态：没人排队时右上角「现在没人排」与正文「当前没有人排这位主播」重复，改为只在有人排队时显示计数。
- 卡片页脚：与主卡重复的直播间地址去掉，页脚只留「发送 #排队」提示。
- 分区是纯数字 id 时不再单独占一行（`anchorLiveView` 过滤）。

## 4.11.1

### 修复
- `#主播 <别名>` / `#关注 <别名>` 识别不出别名文件里的叫法：新增 `modules/anchor-resolve.js`，按「表内名精确 → 配置 `anchor_aliases` → `anchor-names.json` 反查」解析，解析到表内名后再查详情；都对不上仍回原来的「没找到」文案。

## 4.11.0

### 变更
- **主播别名文件只认 v2 分组写法**：`data/anchor-names.json` 统一为 `{ "version": 2, "anchors": { "QQ 或群昵称": ["表内名", …] } }`；一个键下可挂该主播的多个别名，纯数字键按 QQ、其余按群昵称解析。
- **移除旧格式支持**：平铺的 `{ "表内名": "QQ" }` 与 `{ "names": { … } }` 不再读取，读到只告警一次并当作没有特殊名字（@ 时回落成群昵称本身）。需要迁移的旧文件按上面格式改写即可。

## 4.10.0

### 新增
- **爱播**：`#关注 <主播名>`（再发即换人）、`#取关`、`#爱播`；每人只关注一位主播，`#爱播` 的回复与 `#主播 <名字>` 完全一致（开播出开播卡片图，没开播回文本详情）。数据落 `data/live-follow.json`（`version: 1`，先写临时文件再 rename），`ABYSS_QUEUE_LIVE_FOLLOW_FILE` 可重定向。
- **开播 @ 合并进同一条推送**：按榜提醒与爱播关注者都交给 LinkFlow 的 `onLivePush`，`at` 行在「昵称」上方、图仍在最前；关注者不看榜、不要求在排队，与按榜提醒去重。

### 修复
- `resources/queue/help-cfg.js` 删掉 4.9.0 已下线的 `#开播提醒` 行（帮助图一直没跟上），换成 `#关注` / `#取关` / `#爱播`。

### 工程
- 新增 `model/live-follow.js`、`modules/anchor-detail.js`、`apps/follow.js` 与 `test/live-follow.test.mjs`（10 条）；`live-push` 扩到 19 条；套件 **68 套 = test/ 34 + editor/test/ 34**，全量 **67 通过 / 1 跳过**。

## 4.9.1

### 修复
- **主播别名支持一个 QQ 挂多个别名**：`data/anchor-names.json` 新增 v2 写法
  `{ "version": 2, "names": { 表内名: 群内名或QQ }, "anchors": { "QQ 或群昵称": [表内名, …] } }`；
  同一行里仍是 `names` 精确登记优先，别名冲突按先登记的算；旧平铺写法与 `{ names: {…} }` 写法完全兼容。
  只影响播报里的 @（开榜主播行、完成与反转播报），不动 `anchor_aliases` 的匹配与计数口径。

### 工程
- 新增 `test/anchor-names.test.mjs`（10 条）：旧平铺、v2 外壳、一个 QQ 多个别名、群昵称组、`names` 优先、
  重复别名先登记、坏值与坏 JSON 容错。
- 套件 **67 套**（`test/` 33 + `editor/test/` 34），全量预期 **66 通过 / 1 跳过**。

## 4.9.0

- 变更：开播提醒从聊天命令改成编辑器里的**按榜开关**（默认关，状态显示在「排队表」右上角）；
  `#排队开播提醒` 命令下线，旧版按主播的订阅数据（v2）读取时忽略。
- 变更：开播时的 @ 改由 LinkFlow 的推送统一发——本插件把「还在排队、选了这位主播、开了这个榜」的人作为
  **真实 @ 段**交给它，位置在正文「昵称:」那行上方；本插件不再单独发一条提醒，一次开播只有一条推送。
- 修复：`liveQueueView` 接受 Map 形态的 `models`（生产读表给的就是 Map，此前推送合并卡拿不到视图）。
- 工程：套件 66（`live-bridge` 17 条、`live-push` 15 条、`anchor-live` 53 条），全量 65 通过 / 1 跳过。

## 4.8.0

- **直播 · 数据源改吃 LinkFlow api:1**：LinkFlow 3.4.1 起对外只保留 `getSnapshot` / `status` / 开播事件 / `onLivePush`，去掉了 `refresh` 与 `watch`。`model/live-source.js` 只读快照、快照没命中就自己查 B 站，不再催对方刷新，也不再向对方登记订阅；`anchor_live.source` 三档与回落口径不变。
- **直播 · 开播推送追加合并图**：注册 `onLivePush`，开播那一轮把「主播信息 + 深渊排队」合成一张图（复用 `queue/anchor-live.html`）交回去，由 LinkFlow 追加在推送末尾并占封面位。只处理开播；2.4 秒内没出图、取数失败或桥接没有这个钩子，一律返回 null，推送退回纯文本。
- **工程 · 套件 66 套**：新增 `test/live-push.test.mjs`（10 条），`test/live-bridge.test.mjs` 按 api:1 重写（16 条）；全量 65 通过 / 1 跳过。

## 4.7.2

- **工程 · 修掉 CodeQL `js/incomplete-sanitization`**：`test/layout.test.mjs` 的 `lastRule()` 把选择器拼进 `new RegExp()` 时只转义了点号，反斜杠没管；改成整串转义（`[.*+?^${}()|[\]\\]`），匹配行为不变。

## 4.7.1

- **工程 · 依赖只留框架没有的**：`package.json` 删掉 `yaml`（`^2.9.1`）与 `express`（`^5.2.1`）——这两个 Yunzai 根目录已有（yaml 同版本、express `^5.3.0`），运行期一律从 `<bot根>/node_modules` 向上解析，顺带消掉 express 的版本漂移；只保留框架没有的 `jszip`。测试要用的 `yaml` / `express` 不再写进 `package.json`：CI 里 `npm install --no-save yaml express`，独立 checkout 临时借框架的两份（见 `test/README.md`）。`AGENTS.md` §五补一条依赖口径。

## 4.7.0

- **新增 · `#主播 <名字>` 开播卡片**：主播正在直播时不再回纯文本，而是出 `resources/queue/anchor-live.html`——封面（服务端带 `Referer` 下载、8 秒超时、上限 3MB、缓存 10 分钟，失败回落主播名首字占位）、直播标题 / 分区 / 直播间链接、推荐度与专职、逐榜强项，以及「深渊排队」区块（只列排队中与等待开启，每榜最多 8 行，多出的写「这一榜还有 N 人在等」）；没开播时仍回文本详情。
- **工程 · 版本 4.7.0**：新增 `test/anchor-live-card.test.mjs`（16 条）覆盖开播判定、逐榜分组与计数（只数排队中与等待开启）、逗号/顿号多主播匹配、每榜 8 行与「还有 N 人」、封面下载（`Referer` / 10 分钟缓存 / 失败与超时回落空串）、模板静态契约与 `apps/anchors.js` 的分派；先在改坏的 `render.js` 上转红再恢复。`test/render-check.mjs` 样例从四张扩到五张（5/5 渲染正常）。套件 **65 套（`test/` 31 + `editor/test/` 34）**，全量 64 通过 / 1 跳过，`doc-check` 绿。

## 4.6.0

- **数据源 · 直播状态可复用 LinkFlow 的轮询**：新增 `model/live-source.js`——`anchor_live.source` 为 `auto`（默认）时，若检测到 LinkFlow 的 `globalThis.LinkFlowLive`（api:2）就只读它的内存快照，并按房间号 / uid 向它登记 `watch`（只轮询、不进它的 `#直播订阅列表`）；快照没有的条目让它立刻拉一次，仍没有就回落自己查 B 站。`self` 只自己查，`linkflow` 优先桥接、桥接没就绪时**仍退回自己查**。`LiveStatus` 只多一个 `source` 注入点与 `noteExternalStart()`，缓存、TTL、`pending`、提醒口径都没改，LinkFlow 没装 / 没升级时行为与 4.5.3 完全一致。
- **新增 · 只读跨插件入口 `AbyssQueue`（api:1）**：`modules/live-bridge.js` 挂 `globalThis.AbyssQueue = { api:1, liveQueueOf({roomId,uid}), anchors() }`，冻结、只读、不含 QQ 与凭证。前者返回某位主播在某个榜的排队视图（榜名 / 主播 / 专职 / 推荐度 / 排队中与等待开启人数 / 排队行 / 直播间链接），后者给主播与房间号、uid 的对应表，供 LinkFlow 的推送图内嵌「深渊排队」区块；匹配不到返回 `null`，让它退化为纯开播图。
- **提醒 · 外部开播事件并入同一条队列**：LinkFlow 广播的 `onLiveStart` 经 `noteExternalStart()` 记成一次 0→1 并写进 `pending`，tick 的 `takeAnchorLiveStarted()` 照常取走；外部事件与自检刷新都不会吞掉对方的提醒。`#排队直播状态` 的回执末尾多一行「数据源：…」，用来确认当前走的是哪条链路。
- **配置 · `anchor_live.source`**：默认 `auto`，锅巴面板给 `Input`（`auto / self / linkflow`，填错按 `auto` 处理），`defSet` 模板、`config.yaml.example`、`CONFIG_FIELDS` 与 `DEFAULT_CONFIG` 四处同步。
- **工程 · 版本 4.6.0**：新增 `test/live-bridge.test.mjs`（18 条）覆盖快照 / 刷新 / 自连三档、`watch` 只登记一次、桥接供数时不请求 B 站、只把快照缺的 uid 交给自己查、`noteExternalStart` 幂等、`AbyssQueue` 冻结与只读视图、桥接事件落进 `pending`；先在改坏的 `live-status.js` 上确认转红再恢复。套件 **64 套（`test/` 30 + `editor/test/` 34）**，全量 63 通过 / 1 跳过，`doc-check` 绿。

## 4.5.3

- **修复 · 手机端切页条点不中**：底部那条 `#mobPage` 原来是通栏贴底（`left:0;right:0;bottom:0`、高约 39px），正好落在手机的系统手势区与浏览器底栏上，手指点下去常被系统拦掉，看着在却按不到。改为浮条：左右各留 12px、高 48px（达到触控目标尺寸）、`bottom:calc(10px + env(safe-area-inset-bottom))` 抬离底边并避开 iPhone 的 home 条、圆角 14px，右侧补一枚 data-URI 箭头（`appearance:none` 去掉原生箭头后自己画）；材质层的覆盖规则从 `background` 简写改成 `background-color`，否则会把箭头背景图冲掉。`body` 底部仍留 76px，浮条顶在 58px 处，不压最后一行内容。`test/layout.test.mjs` 22 → 23 项（新增「手机端切页条：抬离底边成浮条」，含 `bottom:calc(10px + env(...))`、`height:48px`、左右 12px、禁用 `background` 简写、`body` 底部留白 ≥76px；先在通栏旧规则上转红）。

## 4.5.2

- **出图 · 四张图换云雾磨砂底**：底图 `resources/queue/theme/bg-frost.jpg`（取自 miao-plugin 的 `resources/common/theme/bg-01.jpg`，MIT，版权声明随仓库保留）由 `components/render-html.js` 的 `themeBgUrl()` 经 `themeData().themeBg` 下发，模板 `body::before` 用 `blur(52px) saturate(1.85) brightness(1.04)` 重模糊后铺满画布，`body::after` 压一层 `rgba(255,252,248,.44→.24)` 柔光罩；卡片（`.kpi` / `.table-wrap` / `.own .block` / `.group` / `.sheet` / `.mine` / `.cmd` / `.anchor` / `.empty`）改 84% 半透明白 + `backdrop-filter: blur(16px) saturate(1.1)`，表头 `rgba(250,244,233,.9)`；四张模板同一份取值。底图缺失时 `themeBg` 为空串，自动退回纯色画布。
- **可读性 · 画布小字加深**：页头统计、分区标题、页脚、版本、说明这些落在云雾上的字，原墨三 / 墨四只有 3.9:1 / 3.1:1（实测底 `#ece8ef–#dad9e6`）。改为页头统计用 `--aq-ink-2`、分区标题与金色提示用 `#6b4f16`、页脚 / 版本 / 说明用 `#4a5466`，全部回到 6:1 以上；卡片内的字一律未动（仍在 5:1 以上）。
- **工程 · 版本 4.5.2**：`test/layout.test.mjs` 21 → 22 项（新增「四张图的云雾磨砂底」，含 `body::before` 的 themeBg 与模糊、柔光罩、`backdrop-filter`、84% 卡片、`render-html.js` 下发 `themeBg`，先在旧模板上转红）；`test/render-check.mjs` 夹具补 `themeBg`；套件 63 套不变，全量 62 通过 / 1 跳过，`doc-check` 绿。

## 4.5.1

- **出图 · 页头去掉伪粗体**：单榜图与帮助图的 `.title` 原来写 `font-weight: bold`，而 `NZBZ` 只有一档字重，浏览器会再补一层伪粗体，36px 大字笔画糊在一起、不利于阅读。现在明确写 `font-weight: 400`，字形回到字体本身的粗细；`test/layout.test.mjs` 的同一条页头断言补了两句——不许出现 `bold` / 600 以上字重，且必须写明 400，防以后又被叠粗。

## 4.5.0

- **出图 · 单榜图与帮助图换成 miao-plugin 的层级写法**：只改 `resources/queue/queue.html` 与 `help.html` 的 `<style>`，HTML 结构、art-template 占位符与 `render.js` 下发字段未动。字号比例上调（单榜正文 15.5 → 17.5px、页头 30 → 34px、指标数字 34 → 40px、胶囊 13 → 14.5px；帮助说明 13 → 14px、分组头 14 → 16px、指令名 13.5 → 15px）；表头、指标小标签、本人卡字段标签、帮助分组头与指令名改用暗金 `--aq-gold`，表头与帮助分组头铺暖金底 `--aq-gold-tint`；单榜正文由 `--aq-ink-2` 提到近黑 `--aq-ink`，序号与两处版本号由 `--aq-ink-4` 提到 `--aq-ink-3`；指标数字与序号加 `tabular-nums`，位置徽章改圆角药丸。
- **可读性 · 实测**：20 组文字/底色按 WCAG 算对比度全部 ≥ 4.5:1（正文 16.34:1、指标标签 5.35:1、表头 4.68:1、帮助分组头 4.68:1、指令名 5.35:1、说明 9.81:1、备注与版本号 4.82:1）；字号占图宽比例单榜 1.65% → 1.86%、帮助 1.59% → 1.71%。**如实说明**：miao-plugin 用 `body{width:600px; transform:scale(1.4)}` 让正文达到图宽约 3.0%，在 940 / 820 宽的单栏表格里要缩图宽或减列才做得到，属框架级改动，本轮未做；因此手机端看图仍需放大，只是比改动前清楚一档。
- **出图 · 页头换用 miao 的装饰字 NZBZ**：`NZBZ.woff`（印品南征北战NZBZ体）一直随源码入库却没被用过；现在 `components/font.js` 多一档 `display`（下发 `fontDisplay`），单榜图与帮助图的 `.title` 改用 `GenshinDisplay`，并因同尺寸下它比汉仪文黑显小，页头 34 → **36px**、字距 1 → 1.5px。**只给页头**：14px 小字会发细像斜体，20px 的本人卡标题试过也挤，正文、表格与标签一律不碰。
- **工程 · 版本 4.5.0**：`test/layout.test.mjs` 19 → 21 项（新增「两张图按 miao 风格放大字号比例并铺开金色层级」与「页头装饰字只给大标题」，都在旧 CSS 上先转过红）；`test/guoba.test.mjs` 的字体清单补 `display` / `NZBZ.woff`，`test/render-check.mjs` 的样例数据补 `fontDisplay`；套件 63 套不变，全量 62 通过 / 1 跳过，`doc-check` 绿。

## 4.4.0

- **出图 · 四张图统一为编辑器材质**：`resources/queue/queue.html` 的 `<style>` 整段重写，`menu.html` / `anchors.html` / `help.html` 同步换肤——页头从深色渐变带改成浅底 30px 大字 + 右上计数与发丝线，正文从「一整块白卡 + 斑马纹表格」改成「多张独立白卡 + 行间发丝线 + 本人行浅蓝高亮」，背景铺 `--aq-canvas` 与右上角同心涟漪；档位色 token 由 `--tone-*` 统一改名为编辑器的 `--t-*-fg/bg/bd`，圆角 / 阴影 / 字号照编辑器取值。HTML 结构与 art-template 占位符一个字没动，只换 CSS 与一处徽标类名。
- **出图 · 完成情况显示原文**：图上原来把状态压成「已完成 / 未完成」，`排队中` 与 `等待开启` 看不出来。现在 `modules/progress.js` 用 `displayStatus()` 取代 `completionState()`：排队中 / 等待开启 原样显示、`本人已完成` 等含「已完成」的仍归一为「已完成」、空值算「未完成」，攻炼复合状态（如「7.2排队中 7.3等待开启」）仍按 `attackStatusKind` 压成一个词（图上一格放不下多段）。`components/render.js` 新增 `statusTone()` 按**显示出来的字**取色（已完成绿 / 等待开启琥珀 / 排队中蓝 / 未完成红 / 空值中性灰），总菜单、单榜图、本人卡、报名信息与编辑器 `statusClass()` 同词同色（编辑器补了「未完成」→ 红，原来会误落绿）。
- **工程 · 版本 4.4.0**：套件 63 套不变；`test/layout.test.mjs` 18 → 19 项（新增「四张图同一套材质」一条，并把主播图五档的 token 比对改成图与编辑器同名 `--t-*`）；`test/workbook.test.mjs` 补状态色档断言（含「截断只切字不切色」）、`editor/test/client-state.test.mjs` 补 1 条同口径断言；`test/render-check.mjs` 的样例由三张扩到四张（补 `queue/help`）。

## 4.3.0

- **统一 · 推荐度五档：出图与编辑器同一口径**：档位表与排序权重只放在 `components/render.js`（`REC_TIERS` / `recTierOf` / `recRank`），`#主播` 出图排序、多榜取最高档、`#主播 <名字>` 详情、编辑器主播区（经 `/api/data` 下发 `recTiers` 与每张卡的 `recRank` / `recTier`）共用这一份，页面与模板不再各存字面量。以前五档的值在图上一律灰显、只按名字排，同一主播一榜「夯」一榜「强烈推荐」时图上显示「强烈推荐」；现在按 夯 → 拉完了 排序上色。
- **口径 · 旧值按名次归档**：强烈推荐 → 夯、推荐 → 顶级、提分推荐 → 人上人、可选 → NPC、不可选 → 拉完了；只用于排序与取最高档，同档排在五档原值之后，未填永远最后。表里原文一个字不改、不做迁移，图与编辑器上旧值照原文灰显。**代价**：`不可选` 以前被 `/可选/` 一并当成「可选」，现在单独排到「可选」之后。
- **出图 · 主播图徽标**：`resources/queue/anchors.html` 的徽标按 `recTier` 查表（`t1`–`t5` 对编辑器的紫 / 红 / 橙 / 绿 / 墨），新增 `--tone-ink-*`，圆角取 `--aq-r-sm`（7px）——与编辑器 `.recchip` **最终生效**的圆角一致（早先的 `999px` 已被统一材质覆盖层压掉，浏览器实测计算值为 7px）。编辑器主播区同档改按名字排，与出图一致。
- **新增 · 编辑器动效**：一套节奏 token（90 / 150 / 220 / 300ms，Material 3 的 standard / emphasized 曲线），PC 与手机共用，五节各自可摘：切页与切榜的上浮淡入（读得快就不出现「加载中」）、按钮按下缩 3% 的按压回执、顶栏与行首同一颗圆点的保存回执（待存 → 写入中 → 存好 / 没存上）、浮层 / 抽屉 / 模态各有来处与去向（15 秒到点收起与被点走收回可区分）、提示条退场。只动 `opacity` / `transform` / `box-shadow` / 底色，不改尺寸；`prefers-reduced-motion: reduce` 下逐个关闭，状态色与圆点保留。
- **工程 · 版本 4.3.0**：套件 63 套不变；`test/anchors.test.mjs` 28 → 35 项、`test/layout.test.mjs` 16 → 18 项、`editor/test/editor.test.mjs` 119 → 120 项，新断言均先在旧代码上确认转红。

## 4.2.1

- 命令 · 帮助只认 `#排队帮助`：原来的 `#排队菜单` / `#深渊帮助` / `#排队说明` 等别名一律下线，规则收窄成 `^#排队帮助$`，少一个记错的入口。

## 4.2.0

- **统一 · 四张指令图与编辑器共用一套材质**：落地第二轮 UI 交付包「主补丁」的 CSS 部分——`resources/queue/{queue,menu,anchors,help}.html` 的 `<style>` 整段换成统一 token（`--aq-*` 纸面、墨色、状态色、圆角、阴影），`editor/editor.html` 追加 282 行覆盖层（同一套 token + `aq-rise/pop/lift/fade` 入场动画，`prefers-reduced-motion` 下全部关掉）。HTML 结构、`render.js` 下发字段、字体链路（`{{fontTitle}}` / `{{fontBody}}` / `{{fontNumber}}`）、CSP 一律未动。
- **统一 · 已完成 / 等待状态色**：队列图与菜单图的 `.badge` 默认色由蓝改绿（默认即「已完成」，未完成走 `.badge.queueing`），主播图的 `.q.waiting` 由红改琥珀——同一个语义两边同一个颜色。
- **文档 · 页面册按现行实现重写**：`docs/编辑器-页面.md` 的页面结构、缩放、表格、已完成栏、主播列表五节整段重写（旧口径里的 `.sheet-h`、`#doneCol`、`#anchorGrid`、`--u`、`table-layout`、`.dc-by-*` 在源码里全已不存在）；`docs/业务口径.md` 与 `docs/编辑器-权限与归属.md` 修掉旧断点（`820px` → `1100px`）与旧元素名（`#liveHint` → `#permTip`）。
- **工具 · `doc-check` 增加选择器校验**：反引号里的 `.类`、`#id`、`--变量` 必须在源码里出现过（id 允许 `#id` / `id="id"` / `$('id')` 三种写法；`.opt.kbd` 这类后缀写法按边界认；`.gitignore`、`.ttf` 等文件名后缀跳过），并排除它自己的注释，避免「自己在注释里举例子」把检查变成永远通过。
- **工程 · 版本 4.2.0**：套件 63 套（`test/` 29 + `editor/test/` 34），全量 62 通过 / 1 跳过；`test/editor-host.test.mjs` 的 `express` 改动态 import，缺包时按「缺前置」跳过而不是整个文件崩。

## 4.1.1

- **新增 · 群内链接消息 30 秒后自动撤回**：普通成员发 `#排队` / `#排队 <榜>`，群里那条（图 + 点此填表）发出 30 秒后自动撤回；撤回失败只记 warn，不重试。管理员与主人的整条回复本来就走私聊，群里即使有兜底也不撤。同群「只留最新一条」不变：新的一条到达时上一条立刻撤回，它的定时器一并取消（不会撤两次）。30 秒写死在 `modules/group-link.js` 的 `AUTO_RECALL_MS`，不做配置键，也不加任何提示文案。
- **工程 · 版本 4.1.1**：`test/group-link-recall.test.mjs` 26 → 32 项；全量 62 通过 / 1 跳过。

## 4.1.0

- **调整 · 初始化并入启动**：以前要主人发 `#排队初始化`（三步命令、还要探活编辑器）才生成 `editor.token` / `editor.sign_key` 与编辑器白名单。现在启动时由 `components/bootstrap.js` 自动补齐：**只在缺失时写一次**，写完以后每次启动只读不写（手改的值不会被覆盖）；写之前先读回复核，配置坏了只记 warn、不盖掉原件。`#排队初始化` 整套（`apps/init.js`、`components/init/`、对应套件与帮助行）一并删除，配置里要手填的只剩 `editor.public_url`。
- **调整 · 群消息按聊天口吻写**：`#排队同步名单` 的回执改成「群成员名单已更新：N 人，顺手改了 M 行的群昵称，退群的删掉 K 行」，失败改成「这次没更新上，等下一次自动同步就好」；`#排队` 找不到人时的提示砍成两行（说清哪个榜对不上、把群名片改成这个名字），不再罗列内部状态。日志照旧留在 `logger` 里，群友看不到。
- **新增 · 填写页左下角身份卡**：PC 端 `#fill` 页左下角固定一张身份卡（头像、名字、权限与只读态），与管理端侧栏那一份同源（同一个 `applyPerm()` 画两处）；手机档不显示（底部被切页条占着）。顺带把权限文案里的 `self` / `guest` 换成了「群友」/「访客」。
- **规范 · 版本号只动后两位**：`AGENTS.md` §五 第 9 条改成「平时只动后两位（修 bug 升修订号、加能力升次版本）；只有编辑器整体重构、仓库代码重构与精简这类大方向更新才动首位」。
- **工程 · 版本 4.1.0**：套件 63 套（`test/` 29 + `editor/test/` 34，`init.test` → `bootstrap.test`），全量 62 通过 / 1 跳过。

## 4.0.4

- **调整 · 手机档排队表的群昵称不再内联编辑**：窄屏（`matchMedia('(max-width:1100px)')`）下昵称格 `disabled`、不再挂候选浮层，改群昵称统一走「编辑」小键开的抽屉（`#msheet` 第一行就是群昵称输入框）。桌面档不受影响。理由是手机上在表格里改昵称容易误触候选浮层、把行挤乱。
- **调整 · 下拉浮层 15 秒没动静自动收起**：`.pk` 浮层（选择主播 / 目标 / 状态胶囊 / 群昵称候选）打开时按元素各记一个计时器，`PK_AUTO_CLOSE_MS = 15s` 到点还开着就收起；重开或重画会重新计时。手机上浮层一直挂着会占掉大半屏。
- **工程 · 版本 4.0.4**：套件 63 套（`test/` 29 + `editor/test/` 34），全量 62 通过 / 1 跳过。

## 4.0.3

- **修复 · 群昵称候选搜不到单字名片**：`nickSuggest()` 原来对「一字不差」的候选直接 `continue` 跳过，单字名片又够不上「前缀/包含以外还要 ≥2 字」的近似匹配——照着名单把名字打全（如「影」）反而给一行「没有相近的群昵称」。现在一字不差置顶（-1 分）并高亮，其余三档不变。
- **修复 · 浮层底部的「共 N 人」与群成员数对不上**：`nickList()` 会跳过纯符号名片（`⚡`、全角句号、不可见分隔符这类填进去没法用），所以列出来的昵称数比群成员少是正常的（线上 144 / 150）。两个数不一样时底部改写成「共 144 个昵称 · 群成员 150 人」，相等时仍写「共 N 人」。
- **工程 · 版本 4.0.3**：套件 63 套（`test/` 29 + `editor/test/` 34），全量 62 通过 / 1 跳过。

## 4.0.2

- **修复 · 剧诗「难度及目标」存不进去**：页面上的两栏选择器 2026-11-23 起把值拼成 `月谕模式｜满原石`（全角分隔符），而表里那一列的下拉是 `月谕模式满原石`（难度与目标直接连写）——服务端整串比对必然失败，报「难度及目标『月谕模式｜满原石』不在下拉选项里」，一整行都存不下来。现在页面的 `compose()` 按表里的写法拼（不带分隔符），显示仍由 `goalText()` 拆成 `月谕模式 | 满原石`；服务端另加兜底：`goal` 比较前去掉 `[｜|\s]`，历史已经存进去的老写法不会再拦人。
- **修复 · 群昵称候选不跟着名单刷新**：`/api/data` 每次都重读名单文件（服务端数据一直是新的），但已打开的页面只在首屏、保存成功、回退与切页时取，群里改了名片要刷新页面才看得到。候选浮层打开时按需重取一次 `/api/data`（只合并 `roster`，不整体替换 `st.meta`），60 秒节流，聚焦再多次也只打一次接口。
- **修复 · 主播归一的漏 import**：`editor/rows.js` 里 `canonicalAnchor(part, compileAliases(...))` 三个名字在重构抽块时没接线，只有「主播值不在下拉、但能归到正名」这一种情况才会走到，一走到就 `ReferenceError`。补上 `../components/aliases.js` 与 `ctx` 的 import，并加一条「写成别名也能存」的端到端断言。
- **工程 · 版本 4.0.2**：套件 63 套（`test/` 29 + `editor/test/` 34），全量 62 通过 / 1 跳过。

## 4.0.1

- **工程 · 套件瘦身（不影响覆盖）**：63 个套件文件 22571 → **18161 行（80.5%）**。三种做法：多行块注释压成一行（保留首句要义）、压掉函数体内与 `{` / `}` 边上的空行、行尾统一 LF；随后把 21 份套件各自手写的断言器（`let failed = 0` + 本地 `check` / `must` + 尾部自打印汇总）统一成 `test/_helper.mjs` 新增的 `createSoftChecker()`，`editor/test/auto-anchor.test.mjs` 里复制的一份 `statusLabels` 改成直接 import `editor/status.js`。**断言一条没少**——`check(` 1375 处、`assert.*` 1359 处保持不变（只删了 3 条与平台收敛重复的旧负向断言：`B站、抖音` / `腾讯会议` / `群语音` 那几类写法），全量仍是 62 通过 / 1 跳过（跳过的是缺真实表的 `test/editor-host.test.mjs`）。
- **工程 · 清掉陈旧断言与重复守卫**：`test/workbook.test.mjs` 里「本插件只留一条自我更新 `#更新排队`」的注释（该命令 3.0.0 已下线）改成框架口径；`test/render-check.mjs` 的渲染夹具把「群语音通话（屏幕共享）」「腾讯会议…」换成 B 站写法；`#v=` 的守卫只留在 `link-code`、`x-abyss-device` 的守卫只留在 `link-identity`。

## 4.0.0

- **重构 · 注释与空行瘦身**：源码 22881 → 14618 行（**63.9%**）。做法不是只删注释——先删掉铺陈型说明（只留文件头一行与 `@ts-` / `eslint` 这类指令注释），再压掉函数体内与 `{` / `}` 边上的空行，剩下真正省行的部分来自上几轮的模块拆分与薄壳合并。公共契约（命令、配置键、HTTP 端点、`queue.json` 格式、链接签名）一处未改。
- **变更 · 直播入口只接 B 站**：`components/text.js` 只留 `BILI_HOSTS`（`live.bilibili.com` / `space.bilibili.com` / `b23.tv` / `bili2233.cn`），`components/live-entry.js` 删掉抖音 / 虎牙的域名分支与「腾讯会议」「群语音」的文字识别。**旧表里写在 G/H 的抖音 / 虎牙入口不再被当成平台**（链接本身仍原样展示），要留就写在声明里。`model/schema.js` 的示例同步成只有 B 站。
- **重构 · 套件合并**：83 → **63** 套（`test/` 29 + `editor/test/` 34），**断言一条没删**——同域的多个文件并进一个（`createChecker` 各段包一层作用域），失败的 import 合成与重复收尾去掉。合并后行为不稳的四组（`xlsx` / `storage` / `link` / `commands`）已回退、保持独立：同名默认导入去重与断言时序在这四组里会互相干扰，保留原样更安全。
- **重构 · `boot.js` 的重启标记改成惰性路径**：`restartFlagFile` 常量 → `restartFlagPath()` 函数，同一进程里第二次 `setup()` 不会因为模块求值时定死的路径报「隔离失败」——这是套件能合并进同一个进程的前提。

## 3.0.0

- **移除 · 插件自更新整体下线**：删掉 `apps/update.js`（`#更新排队` / `#更新强制`）、`components/update.js` 与 `test/update.test.mjs`。更新一律交给框架自带的那条（`#更新 abyss-queue` / `#强制更新 abyss-queue`）——它的规则是 `^#(安?静)?(强制)?更新` 且 `priority: -Infinity`，插件再实现一遍只会与它抢消息，还要自己维护 git 命令、提交号判定与重启编排。`data/restart.flag` 保留（启动器据此判断这次是重启还是停服，与自更新无关）。
- **重构 · 单体拆分（第一轮）**：`editor/editor.mjs` 从 4416 行的「一条龙」按职责拆开——新增 `ctx.js`（装配根写、其余模块只读的运行时句柄袋）、`defs.js`（列定义与常量）、`status.js`（完成情况串解析/生成）、`rows.js`（行校验与差异）、`cycle-ledger.js`（清榜账本与 intent）、`anchors.js`（主播区可选值）、`queue-view.js`（读投影 `buildPayload`）、`roster-sync.js`（名单对账）、`table-ops.js`（表操作），写动作收在 `actions.js`；`model/` 的五个薄壳（`tidy` / `move-row` / `leave-row` / `check-write` / `cycle-write`）合并成 `model/editor-commands.js`；`readJson`/`writeJson`、`aclQq`、`messageIdOf` 三组复制实现各收敛成一份（`components/json-file.js` / `qq.js` / `message-id.js`），`modules/group-link.js` 与 `modules/manager-link.js` 改成共用；顺手删掉 13 个零引用导出。对外契约（`handler` / `startEditor` / `syncAttackStatuses` 导出、CLI 参数、全部 HTTP 端点路径与字段、`queue.json` 格式）一律不变；`editor/editor.mjs` 4416 → 3470 行。
- **重构 · 路由分发搬出装配根**：`handler`（948 行、约 30 个端点）整段搬进 `editor/http/server.js` 的 `createHandler(deps)`——装配根按名注入 113 个依赖，本文件不 import 装配根（避免成环）。`editor/editor.mjs` 3476 → 1437 行，现在只剩三件事：读配置、建服务单例并 `installCtx` 三处、把 `handler` / `startEditor` / `syncAttackStatuses` 三个契约导出。路由路径、字段、鉴权与响应一律未变；全量 82 通过 / 1 跳过。
- **重构 · 清掉两条废弃兼容分支**：管理员会话 cookie 只认 `QQ.过期.MAC` 三段式（旧版 `过期.MAC` 没有 QQ、只能在已知 QQ 时校验，等于把签名退化成“谁带这个 MAC 都行”，删）；主播行与公共队列不再下发 `queuePill`（旧前端才读的单颗胶囊字段，现在页面只读 `queuePills`）。两条都先加“旧写法必须被拒”的断言、红过之后再删实现。
- **工程**：`package.json` 版本 2.0.2 → 3.0.0（删掉一条对外命令属破坏性变更）。

## 2.0.2

- **安全 · 域名按标签边界认**：`components/live-entry.js` 原来用 `host.endsWith("douyin.com")` / `"huya.com"` 判平台，`evil-douyin.com`、`notdouyin.com` 都会被当成抖音/虎牙（CodeQL `js/incomplete-url-substring-sanitization`）。新增 `components/text.js` 的 `isHostOf(host, domain)`（`=== domain` 或 `.domain` 结尾），`components/text.js` 与 `components/live-entry.js` 共用。
- **安全 · 页脚净化不再靠一遍正则**：`editor/config.js` 的 `sanitizeFooter()` 改成「先按不动点剪掉危险标签，再把每个标签拆成属性重建」——`on*=` 与 `javascript:`/`vbscript:`/`data:` 的 `href|src|xlink:href` 逐条丢，属性值按浏览器口径先还原（实体 `&#x61;`、`&colon;`、大小写、空白）再判协议；`<scr<script>ipt>` 这类套娃也能剪干净（CodeQL `js/incomplete-multi-character-sanitization`）。
- **测试辅助**：假 DOM 与静态扫描剥 `<script>` / 注释改成「剪到不动点」，闭合标签容忍 `</script >`；`test/anchor-live.test.mjs` 查文本里有没有某条链接改用正则（`includes` 会被 CodeQL 当成 URL 子串净化报假警）。
- **工程**：`package.json` 版本 2.0.1 → 2.0.2。

## 2.0.1

- **安全 · 页脚净化补回实现**：文档从 2026-10 起就写着「页脚自由 HTML 先过 `sanitizeFooter()`」，但九页重写时实现丢了——页脚一直原样插进同源页面。现在 `editor/config.js` 的 `sanitizeFooter()` 真的存在：`<script>` / `<iframe>` / `<object>` / `<embed>` / `<link>` / `<meta>` / `<base>` / `<form>` 整段、所有 `on*=` 事件属性、`javascript:` / `vbscript:` / `data:` 的 `href|src`（含 `xlink:href`）一律剥掉，`<style>` 与普通标签保留。
- **安全 · 转义补单引号**：页面里那个 `esc()` 只转 `& < > "`，现在连 `'` 一起转成 `&#39;`——当前拼的都是双引号属性，但页面里只要有一处把转义值放进单引号属性或内联脚本，少这一个字符就能跳出上下文（CodeQL `incomplete-escaping`）。
- **安全 · 业务日志压行**：新增 `editor/audit.js` 的 `oneLine()`（折叠所有空白），编辑器 9 处会拼用户可控文本（群昵称 / 表名 / 手填名字）的日志都对动态段套上——群名片里一个 `\n` 原来就能在日志里伪造一行。审计行本来就是这个口径，现在两边一致。
- **安全 · 强制更新的重置目标加白名单**：`components/update.js` 的 `remote` 会被拼进 `` git reset --hard ${remote} ``。现在只接受 `^[A-Za-z0-9._/-]+$`、且不许 `-` 开头与含 `..`，不合法时回一句「强制更新的重置目标不合法（…）：只接受 origin/main 这种写法」并**一条命令都不跑**（当前调用方本来也不传这个参数，属于把接口收紧）。
- **工程**：`package.json` 版本 2.0.0 → 2.0.1。

## 2.0.0

- **编辑器 · 填写页**：手机端只保留「排队表 · 填写」一个入口（原来的「排队表」与它合并，所有身份都看得到填写页；管理端的手机导航里不出现填写页）；页头在窄屏改成竖排，榜名不再被右上角「上次保存」挤断成两行。
- **编辑器 · 群昵称候选与头像**：群昵称格 / 填写页昵称框聚焦就弹候选浮层（空输入摆 8 个名片、打字实时筛、`↑↓` / `Enter` / `Esc` 键盘可操作、只读身份不弹），名单判定为不在本群的人拿不到整群名片；左下角头像由机器人取协议端头像（`getAvatarUrl()`，取不到按 QQ 拼）经**同源代理** `GET /api/avatar?qq=` 下发（CSP 不变），失败回落金色圆章 + 昵称首字。
- **群内短码**：同一条 6 位口令在 5 分钟有效期内**不限制兑换次数**——链接发给整个群，谁先点、点几次都换回同一条完整链接；去掉「兑换成功即作废」与一切点击次数限制，防枚举只剩「按来源 IP 限流 + 连续失败冷却 + 统一 410」。
- **群内排队输出**：同一成员连发 `#排队` 时上一条（图片）能撤回——兼容 Satori 回执的 `id` 与 `bot.recallMsg(channel_id, id)` 兜底。
- **文案**：插件简介改成「排队表工具：查队列 / 主播 / 我的记录（表格随机器人一起维护，自带网页编辑器）」，锅巴面板同步。
- **工程**：`package.json` 版本 1.0.0 → 2.0.0，`AGENTS.md` 定下「中等及以上改动必须同步升版本号」。

## 1.0.0

- 从项目初始化开始，到 2026-11 的第一个成型版本：**两个入口**（机器人侧读表出图、编辑器写表）、**四张榜**（幻想真境剧诗 / 幽境危战 / 深境螺旋 / 绝境攻炼），群友自己在浏览器填表，机器人在群里出图与播报。
- **加载**：单入口 `index.js` 动态发现 `apps/*.js` 并按 `Promise.allSettled` 容错载入；单入口插件没有热重载，改完要重启。
- **命令**：`#排队` / `#排队 <榜>` / `#<榜>排队`、`#主播 [名字]`、`#插队` / `#退队`、`#排队开播提醒` / `#排队直播状态`、`#排队帮助`；主人另有 `#排队初始化`、`#更新排队`（框架 `#更新` 的简写）、`#排队同步名单`。
- **数据**：状态文档是 `data/queue.json`（可 diff、原子替换），xlsx 只作导出镜像 / 导入来源 / 历史版本；读 xlsx 只有 `model/xlsx.js` 的 `openWorkbook()` 一条路，带解压预算（≤256 MB、条目 ≤2048）。
- **配置**：三层（`defSet` 模板 → `config.yaml` 运行时 → `config.yaml.example` 参考），锅巴面板覆盖全部插件键，八条读写硬约束（读文件不读快照、读写同源、写前逐键验证、原子替换、读不出来时一个字节都不写、热重载走轮询）。
- **编辑器**：随框架启停，挂在 bot 自己的 HTTP server 上（前缀 `/queue`），是唯一写表入口；口令 + 身份签名 + 5 分钟时间窗。**身份只来自链接、权限只问群名单**（点进去的 QQ 在群成员名单里才可写），没有设备认领、也没有「链接最新一条」这一层；作废转发出去的链接靠重发 `#排队`（群里那份 `#code=` 口令 5 分钟过期，管理员私聊那条另带 5 分钟窗口）。
- **权限**：主人 / 白名单管理员 / 本人 / 只读访客四档；群友只能把自己那格填成「排队中」或「本人已完成」，主播锁随"写成完成人"建立、改回排队中即放开；改别人的行受额度与两条硬红线约束，越界私聊告警主人。
- **主播选项**：「选择主播」里的公共队列选项从「都可以」改名「公共队列」（下拉以新名写出、代码不认旧名；老表用 `tools/migrate-anchor-name.mjs` 一次性迁移，仓库空模板已迁好）。
- **填写体验**：页面上没有「保存」按钮，改动停手 1.2 秒自动写表（防抖、单飞、409 暂停不重试）；草稿、行级冲突、历史版本、改动记录都在页面上。
- **安全**：每个响应带三个安全头 + 两份 CSP；凭证进请求头不进 URL，口令恒时比较；所有非 GET 请求留一行审计且**绝不带 `?k=`**；用户可控文本进 `innerHTML` 前一律 `esc()`，页脚自由 HTML 先净化。群里那份 `#code=` 口令的兑换接口另有两道防枚举（按来源 IP 限流、失败冷却，见 `editor/http/link-guard.js`）。
- **出图与播报**：三张图（总览 / 单榜 / 主播列表）都带规范署名行 `Created By {框架名} {宿主版本} & 三路深渊排队 {插件版本}`，框架名按 bot 根包名判定（含 `trss` 是 `TRSS-Yunzai`，其余 `Yunzai-Bot`），纯文本兜底末尾同样带；完成播报是"一块三行"（下一位 / 主播 @），「已完成 → 排队中」另有补充播报，开榜播报 @ 该榜主播。
- **直播**：只认 B 站，只显示「直播中 / 未开播」（不显示长链接）；开播提醒只 @ 订阅过、还在排队、且选的正是这位主播的人。
- **工程**：84 套回归套件（`test/` 43 + `editor/test/` 41），`pnpm test` 任意 cwd 可跑，缺前置打印「跳过」并 `exit 0`，每套 120 秒上限、端口一律现要；字体与模板随源码入库，不联网下载。CI 跑两种口径：内存合成样本，以及把样本落盘后 `XLSX_PATH` 指过去的真实工作簿链路。
- **部署**：正式形态只有 bot 一个进程——`#排队初始化` 生成口令与签名密钥并探活，nginx 把 `/queue` 转给 bot 端口；代码只走 `#更新排队`（或框架的 `#更新 abyss-queue`），不接受手工拷贝进运行实例。