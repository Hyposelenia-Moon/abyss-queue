/** 版式契约：表格的列对齐（文本列左、状态/数字列居中、**表头跟着内容走**） */
import fs from "node:fs"
import path from "node:path"
import { createChecker, Paths } from "./_helper.mjs"

const { check, finish } = createChecker("版式契约")

const read = rel => fs.readFileSync(path.join(Paths.root, rel), "utf8")
const APP_DIR = path.join(Paths.root, "apps")
/** 只取 <style> 里的 CSS：别让 body 里的标记蒙到断言 */
const cssOf = html => html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
const hasCenter = (css, cls) => new RegExp(`\\.${cls}\\s*\\{[^}]*text-align:\\s*center`, "s").test(css)

// 每张模板：状态/数字列的表头标题 → 这一列单元格的 class
const TPLS = [
  {
    file: "resources/queue/queue.html",
    /** 队列表：成员是文本列，序号与完成情况居中 */
    nums: { 序号: "seq", 完成情况: "status" },
  },
]

for (const t of TPLS) {
  check(`${t.file}：表头跟着内容走（文本列左、状态/数字列居中）`, () => {
    const html = read(t.file)
    const css = cssOf(html)
    if (!/thead\s+th\s*\{[^}]*text-align:\s*left/s.test(css))
      throw new Error("thead th 的默认对齐不是左对齐（表头该跟着文本列走）")
    if (!/thead\s+th\.num\s*\{[^}]*text-align:\s*center/s.test(css))
      throw new Error("缺少 thead th.num { text-align: center }（状态/数字列的表头要居中）")
    const titles = Object.keys(t.nums)
    for (const [title, cls] of Object.entries(t.nums)) {
      if (!html.includes(`<th class="num">${title}</th>`)) throw new Error(`表头「${title}」没标成 class="num"`)
      if (html.includes(`<th>${title}</th>`)) throw new Error(`表头「${title}」还是没分类的 th`)
      if (!hasCenter(css, cls)) throw new Error(`「${title}」列（.${cls}）的单元格没有 text-align: center`)
    }
    /** 别的列不该乱加 num：多一个就说明有人把文本列也居中了 */
    const marked = html.match(/<th class="num">/g)?.length ?? 0
    if (marked !== titles.length) throw new Error(`带 class="num" 的表头有 ${marked} 个，应当只有 ${titles.length} 个：${titles.join("、")}`)
  })
}

check("队列表：列宽按内容自适应、去掉表说明行", () => {
  const html = read("resources/queue/queue.html")
  const css = cssOf(html)
  if (html.includes("表：")) throw new Error("队列表不应再显示「表：…」说明行")
  if (!/共 \{\{listed\}\} 人/.test(html)) throw new Error("页眉总数应使用表内行数 listed")
  if (!/已显示全部 \{\{listed\}\} 人/.test(html)) throw new Error("页脚总数应使用表内行数 listed")
  if (!/table-layout:\s*auto/.test(css)) throw new Error("队列表应使用 table-layout: auto，由内容决定列宽")
  if (/<colgroup|class="col-/.test(html)) throw new Error("队列表不应再写死 colgroup 列宽")
})

check("渲染字体：英文与数字优先 Times New Roman，中文回落原神字体", () => {
  for (const file of [
    "resources/queue/queue.html",
    "resources/queue/menu.html",
    "resources/queue/anchors.html",
    "resources/queue/help.html",
  ]) {
    const css = cssOf(read(file))
    if (!/font-family:\s*"Times New Roman",\s*"GenshinBody"/.test(css))
      throw new Error(`${file}：正文没有把 Times New Roman 放在 GenshinBody 前`)
    if (/font-family:\s*"GenshinBody",/.test(css))
      throw new Error(`${file}：仍有未前置 Times New Roman 的 GenshinBody 字体栈`)
  }
})

check("主播图是双列卡片，排队胶囊带「排队/等待」字样", () => {
  const html = read("resources/queue/anchors.html")
  const css = cssOf(html)
  if (/<table[\s>]/.test(html)) throw new Error("主播图不应再使用窄列表格")
  if (!/\.anchor-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/s.test(css))
    throw new Error("主播卡片不是双列网格")
  if (!/\.anchor-name\s*\{[^}]*font-size:\s*20px/s.test(css)) throw new Error("主播名字号不是 20px")
  if (!/\.skill\s*\{[^}]*font-size:\s*16px/s.test(css)) throw new Error("强项字号不是 16px")
  if (!/\.q\s*\{[^}]*font-size:\s*12\.5px/s.test(css)) throw new Error("排队胶囊字号不是 12.5px")
  if (!/\{\{q\.short\}\} 排队 \{\{q\.queued\}\}/.test(html)) throw new Error("排队胶囊没有「排队」字样")
  if (!/\{\{q\.short\}\} 等待 \{\{q\.waiting\}\}/.test(html)) throw new Error("排队胶囊没有「等待」字样")
  if (!/a\.queueChips\.length/.test(html)) throw new Error("卡片没有用 queueChips 渲染排队")
})

check("总览图是榜单卡 + 我的排队卡，不再用汇总表", () => {
  const html = read("resources/queue/menu.html")
  const css = cssOf(html)
  if (/<table[\s>]/.test(html)) throw new Error("总览图不应再使用汇总表格")
  if (!/\.sheet-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4/s.test(css))
    throw new Error("榜单概况不是四列卡片")
  if (!/\.mine-grid\s*\{[^}]*grid-template-columns:\s*(?:1fr 1fr|repeat\(2,\s*minmax\(0,\s*1fr\)\))/s.test(css))
    throw new Error("我的排队信息不是双列卡片")
  if (!/\.sheet\s*\{/.test(css)) throw new Error("缺少榜单卡片样式")
  if (!/\.mine\s*\{/.test(css)) throw new Error("缺少我的排队卡片样式")
  if (!/#排队/.test(html)) throw new Error("总览图缺少命令提示")
  const wideLabel = css.match(/\.mrow\.wide \.lab\s*\{([^}]*)\}/s)
  if (!wideLabel || !/flex:\s*0 0 auto/.test(wideLabel[1]))
    throw new Error("总览本人卡「主播开播状态」标签应使用内容宽度，避免标签和值之间出现大空隙")
})

check("总览本人卡标题不再重复显示开播状态", () => {
  const html = read("resources/queue/menu.html")
  if (/anchorLive/.test(html))
    throw new Error("总览本人卡第 N 位右侧又渲染了开播状态；该状态已在本卡下方「主播开播状态」行展示")
})

check("四张图同一套材质：浅底页头 + 多卡片骨架，胶囊用 --t-* 档位色", () => {
  for (const file of ["queue/queue", "queue/anchors", "queue/menu", "queue/help"]) {
    const html = read(`resources/${file}.html`)
    const css = cssOf(html)
    if (/background-color:\s*var\(--aq-abyss-deep\)/.test(css))
      throw new Error(`${file} 仍是深色标题带`)
    if (!/\.card\s*\{[^}]*display:\s*flex[^}]*gap:\s*14px/s.test(css))
      throw new Error(`${file} 不是「页头 + 多卡片」骨架`)
    if (!/\.title\s*\{[^}]*border-bottom:\s*1px solid var\(--aq-rule\)/s.test(css))
      throw new Error(`${file} 页头没有发丝线收口`)
    if (/--tone-/.test(css)) throw new Error(`${file} 还在用旧的 --tone-* token，应跟编辑器统一成 --t-*`)
  }
})

check("两张图按 miao 风格放大字号比例，四张图统一冷色层级", () => {
  const q = cssOf(read("resources/queue/queue.html"))
  const m = cssOf(read("resources/queue/menu.html"))
  const h = cssOf(read("resources/queue/help.html"))
  if (!/tbody\s+td\s*\{[^}]*font-size:\s*17\.5px/s.test(q))
    throw new Error("单榜正文没放大到 17.5px（miao 的正文字号约占图宽 3%，我们至少要到 1.8%）")
  if (!/thead\s+tr\s*\{[^}]*background:\s*rgba\(240,\s*244,\s*250/s.test(q))
    throw new Error("单榜表头不是冷灰蓝底（与帮助分组头同一材质，2026-12-02 按帮助图统一）")
  if (!/thead\s+th\s*\{[^}]*color:\s*var\(--aq-ink-3\)/s.test(q))
    throw new Error("单榜表头文字不是墨三（表头是层级标签，不该和正文同色）")
  if (!/\.kpi\s+\.k\s*\{[^}]*color:\s*var\(--aq-ink-3\)/s.test(q))
    throw new Error("指标卡小标签不是墨三")
  if (!/\.kpi\s+\.v\s+\.posbig\s*\{[^}]*color:\s*var\(--aq-abyss\)/s.test(q))
    throw new Error("指标大数字没有用深渊蓝强调")
  if (!/\.own\s+\.f\s+\.k\s*\{[^}]*color:\s*var\(--aq-ink-3\)/s.test(q))
    throw new Error("本人卡字段标签不是墨三")
  if (/color:\s*var\(--aq-gold\)/.test(q) || /color:\s*var\(--aq-gold\)/.test(m))
    throw new Error("单榜或总览还残留暖金字色（2026-12-02 已按帮助图统一成冷色层级）")
  if (!/\.title\s+\.count[^{]*\{[^}]*color:\s*var\(--aq-ink-[23]\)/s.test(m))
    throw new Error("总览页头统计不是墨色")
  if (!/\.group\s+\.h\s*\{[^}]*background:\s*rgba\(240,\s*244,\s*250,\s*0\.92\)/s.test(h))
    throw new Error("帮助分组头不是冷灰蓝底（暖金底在磨砂画布上发闷，2026-12-01 已换掉）")
  if (!/\.group\s+\.h\s*\{[^}]*color:\s*var\(--aq-abyss\)/s.test(h))
    throw new Error("帮助分组头文字不是深渊蓝")
  if (/background:\s*var\(--aq-gold-tint\)/.test(h))
    throw new Error("帮助图还残留暖金底（--aq-gold-tint）")
  if (!/\.row\s+\.cmd\s*\{[^}]*color:\s*var\(--aq-abyss\)/s.test(h))
    throw new Error("帮助指令名没有用深渊蓝（与分组头同一层级的强调色）")
  if (!/body\s*\{[^}]*font-size:\s*16px/s.test(h))
    throw new Error("帮助图正文字号没加到 16px（2026-12-01 用户要求整体加一档）")
  if (!/\.group\s+\.h\s*\{[^}]*font-size:\s*18px/s.test(h))
    throw new Error("帮助分组头字号没加到 18px")
  if (!/\.row\s+\.cmd\s*\{[^}]*font-size:\s*17px/s.test(h))
    throw new Error("帮助指令字号没加到 17px")
  if (!/\.row\s+\.desc\s*\{[^}]*font-size:\s*16px/s.test(h))
    throw new Error("帮助说明字号没加到 16px")
})

check("主播图与开播卡片同一套冷色：分区短线、卡片头线、开播卡标题都不再用暖金", () => {
  const a = cssOf(read("resources/queue/anchors.html"))
  const c = cssOf(read("resources/queue/anchor-live.html"))
  if (!/\.sec::before\s*\{[^}]*background:\s*var\(--aq-abyss\)/s.test(a))
    throw new Error("主播图分区短线不是深渊蓝（与帮助、总览同一笔触）")
  if (!/\.anchor-head\s*\{[^}]*border-bottom:\s*1px solid var\(--aq-rule\)/s.test(a))
    throw new Error("主播卡头线还是暖金，应换成发丝线 --aq-rule")
  if (!/\.rec\.on\s*\{[^}]*color:\s*var\(--aq-abyss\)/s.test(c))
    throw new Error("开播卡片推荐胶囊不是深渊蓝")
  if (!/\.qhead\s*\{[^}]*border-bottom:\s*1px solid var\(--aq-rule\)/s.test(c))
    throw new Error("开播卡片队列标题下还是暖金线")
  if (!/\.qh\s*\{[^}]*color:\s*var\(--aq-ink-3\)/s.test(c))
    throw new Error("开播卡片「深渊排队」标题不是墨三")
  for (const file of ["queue/queue", "queue/menu", "queue/anchors", "queue/anchor-live", "queue/help"]) {
    const css = cssOf(read(`resources/${file}.html`))
    if (/--aq-gold/.test(css))
      throw new Error(`${file} 还残留 --aq-gold token 或引用（2026-12-02 已全量转冷色）`)
  }
})

check("页头装饰字：只给两张图的大标题用 miao 的 NZBZ，正文与小字不碰", () => {
  for (const file of ["queue/queue", "queue/menu", "queue/help"]) {
    const html = read(`resources/${file}.html`)
    const css = cssOf(html)
    if (!html.includes('font-family: "GenshinDisplay"; src: url("{{fontDisplay}}")'))
      throw new Error(`${file} 没有声明装饰字体 GenshinDisplay（@font-face 取 {{fontDisplay}}）`)
    const title = (css.match(/\.title\s*\{([^}]*)\}/s) ?? [])[1] ?? ""
    if (!title || !title.includes('"GenshinDisplay"')) throw new Error(`${file} 页头没用装饰字体`)
    /** NZBZ 字面偏窄：同样 34px 会比 HYWH 显得小，所以页头补到 36px；帮助图 2026-12-01 整体加一档到 38px */
    if (!/font-size:\s*(36|38)px/.test(title)) throw new Error(`${file} 页头字号不是 36px（帮助图可 38px）`)
    /** NZBZ 只有一档字重，再叠 bold 会被浏览器补成伪粗体，笔画糊成一片，所以页头明确不加粗 */
    if (/font-weight:\s*(bold|[6-9]00)/.test(title)) throw new Error(`${file} 页头还加粗着，文字发糊`)
    if (!/font-weight:\s*400/.test(title)) throw new Error(`${file} 页头没有明确写 font-weight: 400`)
    const used = [...css.matchAll(/font-family:\s*([^;]+);/g)].filter(m => m[1].includes("GenshinDisplay"))
    if (used.length !== 2) throw new Error(`${file} 有 ${used.length} 处用了 GenshinDisplay，只该有 @font-face 与 .title 两处`)
  }
  const font = read("components/font.js")
  if (!/display:\s*"NZBZ\.woff"/.test(font)) throw new Error("components/font.js 没登记 display 字体")
  if (!/fontDisplay:\s*fontUrl\("display"\)/.test(font)) throw new Error("字体清单没有下发 fontDisplay")
})

check("四张图的云雾磨砂底：底图走 themeBg，卡片半透明白 + backdrop-filter", () => {
  /** 规则体：`{{themeBg}}` 里带 `}`，不能用 `[^}]*`，按行尾收口取 */
  const ruleOf = (css, sel) => (css.match(new RegExp(`${sel}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`)) ?? [])[1] ?? ""
  for (const file of ["queue/queue", "queue/help", "queue/menu", "queue/anchors"]) {
    const css = cssOf(read(`resources/${file}.html`))
    const before = ruleOf(css, "body::before")
    if (!before) throw new Error(`${file} 没有 body::before 磨砂层`)
    if (!/background:\s*url\("{{themeBg}}"\)/.test(before))
      throw new Error(`${file} 的磨砂层没有铺 themeBg（底图由 render-html.js 随字体一起下发）`)
    if (!/filter:\s*blur\(52px\)/.test(before))
      throw new Error(`${file} 的底图没做模糊，云雾会是一张实图贴在后面`)
    const after = ruleOf(css, "body::after")
    if (!/linear-gradient\(180deg,\s*rgba\(246,\s*248,\s*251,\s*0\.44\)/.test(after))
      throw new Error(`${file} 的磨砂层上面没有柔光罩，正文压不住云雾`)
    if (!/backdrop-filter:\s*blur\(16px\)/.test(css))
      throw new Error(`${file} 的卡片没上 backdrop-filter，那就只是半透明，不是磨砂`)
    if (!/background:\s*rgba\(255,\s*255,\s*255,\s*0\.84\)/.test(css))
      throw new Error(`${file} 的卡片不是 84% 半透明白（更透会让表格行线发虚）`)
  }
  if (!/themeBg:\s*themeBgUrl\(\)/.test(read("components/render-html.js")))
    throw new Error("render-html.js 没有下发 themeBg，模板里 url 会是空的")
})

check("单榜「你的报名信息」与总览本人卡同一套字段（含开播状态）", () => {
  const html = read("resources/queue/queue.html")
  const css = cssOf(html)
  for (const label of ["选择主播", "完成情况", "主播开播状态"])
    if (!html.includes(label)) throw new Error(`单榜本人卡缺少「${label}」：与总览不是同一套字段`)
  if (!/own\.anchorEntries/.test(html)) throw new Error("单榜本人卡没有渲染 anchorEntries（开播状态拿不到）")
  if (!/\.own \.live\s*\{/.test(css)) throw new Error("单榜本人卡缺少开播状态胶囊样式")
  if (!/\.own \.fields > \.f:last-child:nth-child\(odd\)\s*\{[^}]*grid-column:\s*1 \/ -1/s.test(css))
    throw new Error("本人卡字段数为奇数时，最后一个字段没有铺满两列，会缺一截虚线分隔")
  if (!/<div class="f"><span class="k">备注<\/span>/.test(html))
    throw new Error("本人卡没有固定渲染备注行，备注为空时整行会被吞掉")
  const oh = (html.match(/<div class="oh">([\s\S]*?)<\/div>/) ?? [])[1] ?? ""
  if (!oh.includes("我的报名信息") || /<span class="pos">/.test(oh) || /第 \{\{own\.seq\}\} 位/.test(oh))
    throw new Error("本人卡标题行还写着「第 N 位」——位置信息只放在「我的位置」指标里")
  if (/·\s*\{\{name\}\}/.test(oh))
    throw new Error("本人卡标题行还带着「· 榜名」——只写「我的报名信息」")
  if (/class="pos"/.test(oh) || /\.own \.pos\s*\{/.test(css))
    throw new Error("本人卡还保留位置胶囊样式/标记，右侧文字应清空")
  if ((oh.match(/class="badge/g) ?? []).length)
    throw new Error("本人卡标题行还有状态徽标——完成情况在下面独立一行，不要重复")
  const label = css.match(/\.own \.f \.k\s*\{([^}]*)\}/s)
  const labelMin = label?.[1].match(/min-width:\s*(\d+)px/)
  if (!label || !/flex:\s*0 0 auto/.test(label[1]) || !labelMin || Number(labelMin[1]) < 88)
    throw new Error("「主播开播状态」标签应按内容宽度且至少 88px，避免换行或与值之间出现大空隙")
})

// 编辑器主表：列语义、长名字不省略号、手机端有编辑抽屉
check("编辑器主表：序号列右对齐、长名字不省略号、手机端有编辑抽屉", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  /** 序号列：grid 的第一个 span，语义类 `.seqcell`，数字右对齐 */
  if (!html.includes('class="seqcell num"')) throw new Error("序号单元格没有 seqcell 语义类")
  if (!/\.tr>span\.seqcell\s*\{[^}]*text-align:\s*right/s.test(css))
    throw new Error("序号列不是右对齐（数字离群昵称太远）")
  if (!/\.tr\.hd>span\.h0\s*\{[^}]*text-align:\s*right/s.test(css))
    throw new Error("「序号」表头没跟正文一起右对齐")
  // 长名字：全页**不许**出现 `text-overflow: ellipsis`（维护者明确要求避免 `…`）。
  if (/text-overflow:\s*ellipsis/.test(css)) throw new Error("页面里还有 text-overflow: ellipsis：长名字会被截成「…」")
  if (!/\.cellinput\s*\{[^}]*overflow-wrap:\s*anywhere/s.test(css))
    throw new Error("可编辑单元格没有 overflow-wrap: anywhere（超长名字会撑破列宽）")
  const inputs = (html.match(/<input[^>]*data-edit=/g) ?? []).length
  if (inputs) throw new Error(`可编辑格还在用 <input>（长值截断，共 ${inputs} 处），要换 textarea.cellinput`)
  for (const key of ["nickname", "gameName", "note"])
    if (!new RegExp(`<textarea[^>]*data-edit="${key}"`).test(html)) throw new Error(`「${key}」不是 textarea 单元格`)
  /** 手机端：`#msheet` 抽屉 + `openMobile()` 入口，行内那颗「编辑」按钮 */
  if (!/id="msheet"/.test(html) || !/id="msBody"/.test(html)) throw new Error("手机端缺少底部编辑抽屉的容器")
  if (!/function openMobile\(/.test(html)) throw new Error("手机端没有 openMobile()（抽屉打不开）")
  if (!/\.medit\s*\{/.test(css) || !/data-medit=/.test(html)) throw new Error("手机端紧凑列表没有「编辑」入口")
  if (!/body\.fillmode|@media \(max-width:\s*820px\)/s.test(css)) throw new Error("没有手机端（≤820px）的布局覆盖")
})

// 编辑器主表：表头与正文同列、药丸列/备注列左对齐、序号与呼叫列各有自己的对齐
check("编辑器主表：表头与正文同列、药丸列左对齐、序号右对齐、呼叫贴左", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  if (!/\.tr\.hd\s*\{[^}]*font-size:\s*calc\(var\(--fs\)\s*-\s*2px\)/s.test(css))
    throw new Error("表头字号没跟正文挂钩（原来写死 13px，比正文小 4px）")
  if (!/\.tr\.hd>span\.h0\s*\{[^}]*text-align:\s*right/s.test(css))
    throw new Error("「序号」表头没有跟序号列一起右对齐")
  if (!/\.tr>span\.seqcell\s*\{[^}]*text-align:\s*right/s.test(css))
    throw new Error("序号列不是右对齐（数字离群昵称太远）")
  if (!/\.callcell\s*\{[^}]*justify-content:\s*flex-start/s.test(css))
    throw new Error("呼叫列没有贴左：状态列与呼叫按钮之间会空一大块")
  if (!/\.tr\.hd>span\.h7\s*\{[^}]*text-align:\s*left/s.test(css))
    throw new Error("「呼叫」表头与按钮没对齐")
  /** 药丸列与备注列：都不该出现居中（居中会让长短胶囊参差） */
  const goalRule = css.match(/\.goalcell\s*\{[^}]*\}/s)?.[0] ?? ""
  if (/text-align:\s*center/.test(goalRule)) throw new Error("难度及目标列被居中了，要左对齐")
  const noteRule = css.match(/\.tr>span\.note\s*\{[^}]*\}/s)?.[0] ?? ""
  if (/text-align:\s*center/.test(noteRule)) throw new Error("备注列被居中了，要左对齐")
})

/** 下拉浮层：固定定位 + JS 按按钮坐标摆位（`place()` 里已用 pageZoom() 归一，大屏 zoom 下不偏） */
check("编辑器下拉浮层：固定定位 + JS 算坐标（绝对定位会被裁成一条白边）", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  const rule = css.match(/\.pk\s*\{[^}]*\}/s)?.[0] ?? ""
  if (!rule) throw new Error("找不到 `.pk` 的样式规则")
  if (!/position:\s*fixed/.test(rule))
    throw new Error(
      "`.pk` 不是固定定位。表格卡 `.tablecard{overflow:hidden}` 会把绝对定位的浮层裁掉：" +
        "单行表格时单元格贴着容器下沿，浮层只剩一条可见（现场就是「点开只有一个空白小条」）",
    )
  if (/position:\s*absolute/.test(rule)) throw new Error("`.pk` 又变回绝对定位了（会被就地裁掉）")
  if (/top:\s*calc\(100%/.test(rule)) throw new Error("`.pk` 还在用贴合单元格的 top（浮层位置必须由 place() 算）")
  /** 候选那一层自己滚，浮层本身不滚（否则常驻的「＋ 收录新名字」会跟着被裁） */
  if (!/\.pk\s+\.opts\s*\{[^}]*overflow:\s*auto/s.test(css))
    throw new Error("缺少 `.pk .opts { overflow: auto }`（候选那一层没有自己的滚动区）")
  // 坐标得真有人算，而且必须在 zoom 页面上归一：
  if (!/function place\(host,\s*btn\)/.test(html)) throw new Error("找不到 place()：浮层的坐标没人算了")
  if (!/function pageZoom\(\)/.test(html)) throw new Error("没有 pageZoom()：大屏 zoom 下浮层会错位")
  const placeAt = html.indexOf("function place(host, btn)")
  const placeBody = placeAt < 0 ? "" : html.slice(placeAt, placeAt + 900)
  if (!/getBoundingClientRect\(\)/.test(placeBody)) throw new Error("place() 没有量按钮位置")
  if (!/pageZoom\(\)/.test(placeBody)) throw new Error("place() 没把 zoom 算进去（大屏必偏）")
  for (const prop of ["style.left", "style.top"])
    if (!placeBody.includes(prop)) throw new Error(`place() 没算 ${prop}`)
})

/** 攻炼版本表读当前榜 options.attackVersions，并按版本号排序（用户 m12484「顺序归一」） */
check("编辑器：攻炼版本表读当前榜 options.attackVersions，且按版本号排序", () => {
  const script = read("editor/editor.html")
  const at = script.indexOf("function attackVersionRows()")
  if (at < 0) throw new Error("找不到 attackVersionRows()")
  const block = script.slice(at, at + 900)
  if (!block.includes("options") || !block.includes("attackVersions"))
    throw new Error("attackVersionRows() 没有读当前榜的 options.attackVersions（会永远落到旧 fallback）")
  if (block.includes("data.attackVersions"))
    throw new Error("attackVersionRows() 又在读顶层 data.attackVersions；/api/data 把它放在每个榜的 options 里")
  if (!/byVersion/.test(block)) throw new Error("attackVersionRows() 没有按版本号排序（会出现 7.3/7.2模式）")
})

// 状态列按榜分宽：剧诗/危战/螺旋只需要一颗胶囊，攻炼要放多段复合状态
check("排队状态列按榜分宽：--status-w 挂在 .tablecard 上，攻炼单独放宽", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  const card = css.match(/\.tablecard\s*\{[^}]*\}/s)?.[0] ?? ""
  if (!card) throw new Error("找不到 .tablecard 规则")
  if (!/--status-w:/.test(card)) throw new Error("--status-w 没挂在 .tablecard 上（写 :root 会快照住，按榜改不动）")
  const rootRule = css.match(/:root\s*\{[^}]*\}/s)?.[0] ?? ""
  if (/--cols:/.test(rootRule))
    throw new Error("--cols 又回到 :root 了：里面的 var(--status-w) 会在 :root 展开，按榜分宽失效")
  if (!/body\.attack-sheet\s+\.tablecard\s*\{[^}]*--status-w/s.test(css))
    throw new Error("攻炼没单独放宽 --status-w（多段复合状态会被挤成竖条）")
  if (!/classList\.toggle\(\s*['"]attack-sheet['"]/.test(html)) throw new Error("没有按榜名切 attack-sheet 关类")
})

/** 主播卡：五列网格、星级、公共队列单独标记、公共队列卡不显示呼叫 */
check("主播区卡片：星级、完成情况，公共队列单独标记且不显示呼叫", () => {
  const script = read("editor/editor.html")
  const css = cssOf(script)
  if (!/\.acards\s*\{[^}]*grid-template-columns:\s*repeat\(5/s.test(css))
    throw new Error("主播卡片不是五列网格")
  if (!/\.acard\s*\{/.test(css)) throw new Error("缺少主播卡片样式")
  if (!/function anchorListHTML\(/.test(script)) throw new Error("没有主播卡片构建函数")
  if (!/(?:function|const)\s+starsOf\s*[=(]/.test(script)) throw new Error("没有星级换算（推荐度 → ★）")
  if (!script.includes("isPublic")) throw new Error("没有公共队列标记")
  /** 卡片上显示的是「公共队」角标（原来断言「公共队列」，那是旧文案） */
  if (!script.includes("公共队")) throw new Error("公共队列角标缺失")
  if (!/\.acard\.pub\s+\.acall\s*\{[^}]*visibility:\s*hidden/s.test(css))
    throw new Error("公共队列卡没有隐藏呼叫按钮")
  if (script.includes("req-star")) throw new Error("主播卡仍带必填星号")
})

// 呼叫按钮点下去要有回执（维护者 2026-11-25）
check("呼叫按钮点下去有看得见的回执（:active + transition + .called）", () => {
  const script = read("editor/editor.html")
  const css = cssOf(script)
  const callbtn = css.match(/\.callbtn\s*\{[^}]*\}/s)?.[0] ?? ""
  if (!callbtn) throw new Error("找不到 .callbtn 规则")
  if (!/transition:[^;}]*transform/s.test(callbtn)) throw new Error("呼叫按钮没有 transition（按下/松开是硬跳）")
  if (!/\.callbtn:active\s*\{[^}]*transform:/s.test(css)) throw new Error("呼叫按钮没有 :active 的按下位移")
  if (!/\.acall:active\s*(?:,[^{]*)?\{[^}]*transform:/s.test(css)) throw new Error("主播卡呼叫按钮没有 :active 的按下位移")
  if (!/\.(?:callbtn|acall)\.called\s*[,{]/.test(css)) throw new Error("没有「已发出」的 .called 样式")
  if (!/classList\.add\(\s*['"]called['"]/.test(script)) throw new Error("页面没有在发出后加 .called")
})

// 手机档填写页头：「榜名 + 上次保存」竖排
check("手机档填写页头竖排（榜名不被「上次保存」挤断）", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  const at = css.indexOf("@media (max-width:1100px)")
  if (at < 0) throw new Error("找不到手机档（≤1100px）的样式块")
  const mob = css.slice(at)
  if (!/\.fillhead\s*\{[^}]*flex-direction:\s*column/s.test(mob))
    throw new Error("手机档 .fillhead 还是并排：右侧那串时间会把长榜名挤成两行")
  if (!/\.fillhead h1\s*\{[^}]*font-size:\s*26px/s.test(mob))
    throw new Error("手机档榜名没缩到 26px（34px 的 6 字榜名在 390 宽下仍会断行）")
  if (!/\.fillhead \.saved\s*\{[^}]*text-align:\s*left/s.test(mob))
    throw new Error("手机档「上次保存」还是右对齐：竖排后要贴左才跟榜名成一组")
})

/* 手机端密度（2026-12-03，用户反馈「信息密度较高」）：页签、指标、行距各收一档，
   区块标题从「主播区」改成「主播列表」并去掉下面那行小字。 */
check("「当前选中」卡的名字与状态并排，一行放不下时状态自动落到下一行", () => {
  const src = read("editor/editor.html")
  const selwho = [...src.matchAll(/\.selcard \.selwho\{([^}]*)\}/g)].map(m => m[1]).join("")
  if (!/display:\s*flex/.test(selwho)) throw new Error("选中卡的名字与状态没有并排")
  if (!/flex-wrap:\s*wrap/.test(selwho)) throw new Error("放不下时要允许换行，不能溢出卡片")
  const nm = [...src.matchAll(/\.selcard \.selwho \.selnm\{([^}]*)\}/g)].map(m => m[1]).join("")
  if (!/overflow-wrap:\s*anywhere/.test(nm)) throw new Error("超长名字要能折行")
  if (!src.includes('<div class="selwho"><b class="selnm">')) throw new Error("标记还在用两行结构（.who + .selst）")
  if (/<div class="selst">/.test(src)) throw new Error("旧的 .selst 还留着")
})

check("主播列表右上角有 +/−（只给管理身份），删除态在卡片上出 ×", () => {
  const src = read("editor/editor.html")
  const heads = [...src.matchAll(/<div class="anchors-head">[\s\S]*?<\/div>/g)].map(m => m[0])
  if (heads.length !== 2) throw new Error(`主播列表标题有 ${heads.length} 处，期望 2（排队表 / 填写页）`)
  for (const h of heads) {
    if (!h.includes('class="anchors-tools adminonly"')) throw new Error("主播列表标题里少了 adminonly 的工具区")
    if (!h.includes('data-anatool="add"') || !h.includes('data-anatool="del"')) throw new Error("工具区里没有 +/− 两个按钮")
  }
  const css = [...src.matchAll(/\.anatool\{([^}]*)\}/g)].map(m => m[1]).join("")
  if (!/width:\s*26px/.test(css)) throw new Error("+/− 按钮尺寸没定义")
  if (!src.includes("data-adel=")) throw new Error("删除态没有在卡片上渲染 ×")
  if (!src.includes("async function removeAnchor(")) throw new Error("没有 removeAnchor 提交逻辑")
  if (!src.includes("removed: [row]")) throw new Error("删除请求里没带 removed")
})

check("手机端密度：主播列表标题去掉小字，页签与排队行各收一档", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  const at = css.indexOf("@media (max-width:1100px)")
  if (at < 0) throw new Error("找不到手机档（≤1100px）的样式块")
  const mob = css.slice(at)
  if (!/\.tab\s*\{[^}]*min-height:\s*46px/s.test(mob))
    throw new Error("手机档页签没收到 46px：首屏留给排队表的空间不够")
  if (!/\.kpi b\s*\{[^}]*font-size:\s*28px/s.test(mob))
    throw new Error("手机档指标数字还是 34px：hero 卡太高")
  if (!/\.tr\s*\{[^}]*gap:\s*6px/s.test(mob) || !/\.tr\s*\{[^}]*padding:\s*7px 4px/s.test(mob))
    throw new Error("手机档排队行没收紧：7 行就要滚一屏")
  const titles = html.match(/<div class="anchors-head"><h2>([^<]+)<\/h2>/g) ?? []
  if (titles.length < 2 || !titles.every(t => t.includes("主播列表")))
    throw new Error(`主播区块标题应统一叫「主播列表」（现在 ${JSON.stringify(titles)}）`)
  if (/class="sub">本榜可用/.test(html)) throw new Error("主播区块还留着「本榜可用」那行小字")
  if (/\.anchors-head \.sub\s*\{/.test(css)) throw new Error("「主播列表」小字已经删了，样式还留着")
})

/* 手机三榜（2026-12-04）：行里的排队状态收进表头，编辑抽屉不变；卡片标题四榜统一叫「排队区」。 */
check("手机三榜把排队状态收进表头，攻炼仍显示在行里；卡片标题统一排队区", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  const mob = css.slice(css.indexOf("@media (max-width:1100px)"))
  if (!mob.includes("body:not(.attack-sheet) .tr>span.statcell{display:none}"))
    throw new Error("手机三榜还在行里显示排队状态胶囊")
  if (!mob.includes('body:not(.attack-sheet) .tr{grid-template-columns:auto minmax(88px,1fr) auto;grid-template-areas:"seq nick call"}'))
    throw new Error("手机三榜的行网格没给「序号 / 昵称 / 呼叫」三列")
  if (!html.includes("function isAttackSheet()") || !html.includes("const hideStatus = isNarrow() && !isAttackSheet()"))
    throw new Error("没有按「三榜收进表头、攻炼照旧」来渲染")
  if (!/function queueSubText\(rows\)/.test(html) || !html.includes("return parts.length ? parts.join(' · ') : total"))
    throw new Error("表头副标题没有汇总排队状态")
  if ((html.split("<h2>排队区</h2>").length - 1) !== 2) throw new Error("排队卡标题没有统一改成「排队区」")
  if (/<h2>排队中<\/h2>/.test(html)) throw new Error("还留着「排队中」的卡片标题")
})

/* 2026-12-03：改动记录要按「当前行号」显示（清榜 / 插行 / 退队都会让整表挪动），
   权限管理的成员列要吃到富余宽度，长昵称一行放得下。 */
check("改动记录按当前行号显示，权限管理的长昵称一行放得下", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  if (!/const nowRow = e\.current \?\? e\.row/.test(html))
    throw new Error("改动记录还在用记录时的 row：整表挪过之后序号会对不上")
  if (!/Array\.isArray\(e\.currentRows\) \? e\.currentRows : e\.rows/.test(html))
    throw new Error("多行记录没优先用 currentRows")
  const desk = css.match(/@media \(min-width:1101px\)\{([\s\S]*?)\n\}/)
  if (!desk) throw new Error("找不到权限管理桌面档的样式块")
  if (!/#p-admins \.vrow\{grid-template-columns:150px minmax\(220px,1fr\) 92px 150px 72px\}/.test(desk[1]))
    throw new Error("权限管理成员列没吃到富余宽度（长昵称会被角色列挤成两行）")
  const mob = css.slice(css.indexOf("@media (max-width:1100px)"))
  if (!/#p-admins \.vrow\{grid-template-columns:minmax\(0,1fr\) auto auto/.test(mob))
    throw new Error("手机档权限管理没有专门的排布（成员要独占一行）")
  /** 主人已拥有一切权限：白名单里残留同一个 QQ 时不能再重复出行（前端兜一层）。 */
  if (!html.includes("const ownerSet = new Set(owners.map(o => String(o.qq)))"))
    throw new Error("前端没有按主人名单过滤白名单")
  if (!html.includes("(d.admins || []).filter(qq => !ownerSet.has(String(qq)))"))
    throw new Error("前端过滤白名单的写法变了")
  const server = read("editor/http/server.js")
  if (!server.includes("loadAdmins().filter(qq => !loadOwners().includes(qq))"))
    throw new Error("服务端 /api/admins 没有先滤掉主人")
  if (!server.includes("dupOwners"))
    throw new Error("服务端没有拦「把主人加进白名单」")
})

check("填写页身份卡：桌面档固定在左下角，手机档不显示（不跟切页条叠在一起）", () => {
  const html = read("editor/editor.html")
  const css = cssOf(html)
  /** 默认不显示，只有 body.fillmode（填写页）才摆出来 */
  if (!/\.fillme\s*\{\s*display:\s*none\s*\}/.test(css))
    throw new Error(".fillme 默认没有隐藏：它会在管理端每一页都冒出来")
  if (!/body\.fillmode \.fillme\s*\{[^}]*display:\s*flex/s.test(css))
    throw new Error("填写页没有显示身份卡")
  if (!/body\.fillmode \.fillme\s*\{[^}]*position:\s*fixed/s.test(css))
    throw new Error("填写页身份卡不是固定定位（滚动时会跟着表格跑）")
  if (!/body\.fillmode \.fillme\s*\{[^}]*left:\s*16px/s.test(css) || !/body\.fillmode \.fillme\s*\{[^}]*bottom:\s*16px/s.test(css))
    throw new Error("填写页身份卡没钉在左下角")
  /** 手机档必须收起来：底部是 #mobPage 的固定切页条，两张 fixed 会叠在一起 */
  const at = css.indexOf("@media (max-width:1100px)")
  if (at < 0) throw new Error("找不到手机档（≤1100px）的样式块")
  if (!/body\.fillmode \.fillme\s*\{\s*display:\s*none\s*\}/.test(css.slice(at)))
    throw new Error("手机档还在显示身份卡：会和底部切页条叠在一起")
})

check("手机端切页条：抬离底边成浮条（48px 高、避开手势区），不再压在系统工具栏上", () => {
  const css = cssOf(read("editor/editor.html"))
  const at = css.indexOf("@media (max-width:1100px)")
  if (at < 0) throw new Error("找不到手机档（≤1100px）的样式块")
  /** 大括号配平取规则体：这条规则的最后一行就收尾，不能用「换行 + }」去截 */
  const ruleAt = (text, selector) => {
    const start = text.indexOf(selector)
    if (start < 0) return ""
    const open = text.indexOf("{", start)
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === "{") depth++
      else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i)
    }
    return ""
  }
  const mob = ruleAt(css.slice(at), ".mobpage")
  if (!mob) throw new Error("手机档没有 .mobpage 的浮条样式")
  if (!/position:\s*fixed/.test(mob)) throw new Error("切页条不是固定定位")
  if (!/bottom:\s*calc\(10px \+ env\(safe-area-inset-bottom/.test(mob))
    throw new Error("切页条还贴在 bottom:0：底部正是系统手势区 / 浏览器工具栏，看得见却点不中")
  if (!/height:\s*48px/.test(mob)) throw new Error("切页条不足 48px 高，触控目标太小")
  if (!/left:\s*12px/.test(mob) || !/right:\s*12px/.test(mob))
    throw new Error("切页条还通栏贴边，没有浮起来")
  if (!/background-color:/.test(mob) || /(^|[\s;])background:/.test(mob))
    throw new Error("切页条用了 background 简写：会把它自己的箭头背景图清掉")
  const bodyRule = css.match(/body\s*\{\s*min-width:\s*0;\s*padding:\s*10px 10px (\d+)px\s*\}/)
  if (!bodyRule) throw new Error("找不到手机档 body 的内边距")
  if (Number(bodyRule[1]) < 76)
    throw new Error(`手机档 body 底部只留了 ${bodyRule[1]}px，内容会被浮条压住`)
})

check("推荐度五档：图与编辑器同源（档位表一处、五档 class 齐全、取色同一套 token、旧值中性灰、圆角一致）", () => {
  const tpl = read("resources/queue/anchors.html")
  const tcss = cssOf(tpl)
  const ed = read("editor/editor.html")
  const ecss = cssOf(ed)
  /** 档位表只放在 render.js：模板按 recTier 查表，编辑器读 /api/data 下发的 recTiers 与 recRank */
  if (!/<span class="badge\{\{if a\.recTier\}\} t\{\{a\.recTier\}\}\{\{\/if\}\}">/.test(tpl))
    throw new Error("主播图徽标没有按 recTier 查表（不该在模板里按值另写一套档位）")
  if (/a\.recommend\s*===|a\.recommend\.indexOf/.test(tpl)) throw new Error("主播图模板里还在按推荐度原文判断颜色")
  const script = ed.slice(ed.indexOf("<script"))
  if (/['"]夯['"]|['"]拉完了['"]/.test(script)) throw new Error("编辑器脚本里又存了一份五档字面量（应读 st.meta.recTiers）")
  if (!/st\.meta\.recTiers/.test(script)) throw new Error("编辑器没有读服务端下发的 recTiers")
  if (!/a\.recRank/.test(script)) throw new Error("编辑器主播区排序没有用服务端下发的 recRank")
  /** 档位 → 色相：t1..t5 对 REC_TONE 的 dark/red/orange/green/ink，两边都落到同名 token */
  const tone = /const REC_TONE = \[([^\]]*)\]/.exec(script)?.[1].match(/'(\w+)'/g)?.map(x => x.slice(1, -1))
  if (JSON.stringify(tone) !== JSON.stringify(["dark", "red", "orange", "green", "ink"])) throw new Error(`REC_TONE 变了：${tone}`)
  const hues = ["purple", "red", "orange", "green", "ink"]
  /** 把选择器整串转义后再拼进正则：反斜杠与全部元字符都要转（只转点号等于漏转义，CodeQL 也认这个） */
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const lastRule = (css, sel) => {
    /** 只认「独立的」选择器（行首或紧跟上一条规则的 }），不把 .aechips .recchip 这类后代选择器算进来 */
    const re = new RegExp(`(?:^|\\})\\s*${escapeRe(sel)}\\s*\\{([^}]*)\\}`, "gm")
    let m, body = null
    while ((m = re.exec(css))) body = m[1]
    return body
  }
  const tokenOf = (css, name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(css)?.[1]?.toLowerCase()
  hues.forEach((hue, i) => {
    const b = lastRule(tcss, `.badge.t${i + 1}`)
    if (!b) throw new Error(`主播图缺 .badge.t${i + 1}`)
    const c = lastRule(ecss, `.recchip.${tone[i]}`)
    if (!c) throw new Error(`编辑器缺 .recchip.${tone[i]}`)
    for (const part of ["fg", "bg", "bd"]) {
      if (!b.includes(`var(--t-${hue}-${part})`)) throw new Error(`.badge.t${i + 1} 没取 --t-${hue}-${part}`)
      if (!c.includes(`var(--t-${hue}-${part})`)) throw new Error(`编辑器最终生效的 .recchip.${tone[i]} 没取 --t-${hue}-${part}`)
      const a = tokenOf(tcss, `--t-${hue}-${part}`), e = tokenOf(ecss, `--t-${hue}-${part}`)
      if (!a || a !== e) throw new Error(`图 --t-${hue}-${part}=${a} 与编辑器 --t-${hue}-${part}=${e} 不一致`)
    }
  })
  /** 旧值 / 认不出的写法：两边都是中性灰 */
  const base = lastRule(tcss, ".badge")
  if (!/var\(--t-neutral-bg\)/.test(base) || !/var\(--t-neutral-bd\)/.test(base)) throw new Error("主播图旧值徽标不是中性灰")
  if (!/var\(--t-neutral-bg\)/.test(lastRule(ecss, ".recchip.none") || "")) throw new Error("编辑器旧值胶囊不是中性灰")
  /** 圆角：编辑器最终生效的 .recchip 是 --aq-r-sm（统一材质覆盖层压掉了早先的 999px），图跟它同一个 token、同一个值 */
  if (!/border-radius:\s*var\(--aq-r-sm\)/.test(base)) throw new Error("主播图徽标圆角不是 --aq-r-sm")
  if (!/border-radius:\s*var\(--aq-r-sm\)/.test(lastRule(ecss, ".recchip") || "")) throw new Error("编辑器 .recchip 最终圆角不是 --aq-r-sm")
  const rsm = css => /--aq-r-sm:\s*(\d+px)/.exec(css)?.[1]
  if (!rsm(tcss) || rsm(tcss) !== rsm(ecss)) throw new Error(`两边 --aq-r-sm 取值不同：图 ${rsm(tcss)}、编辑器 ${rsm(ecss)}`)
})

check("编辑器动效：关键帧只动 opacity / transform / box-shadow / 底色（不改尺寸），且减弱动态效果下逐节关闭", () => {
  const css = cssOf(read("editor/editor.html")).replace(/\/\*[\s\S]*?\*\//g, "")
  const frames = [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)]
  if (frames.length < 8) throw new Error(`关键帧只找到 ${frames.length} 个，解析可能失效`)
  const allowed = new Set(["opacity", "transform", "box-shadow", "background-color"])
  for (const [, name, body] of frames) {
    for (const [, prop] of body.matchAll(/([a-z-]+)\s*:/g))
      if (!allowed.has(prop)) throw new Error(`@keyframes ${name} 动了 ${prop}：动效不得改变布局尺寸`)
  }
  /** 每个用到的动画名，都要在某个 prefers-reduced-motion 块里被 animation:none 覆盖到（按选择器原样比对） */
  const reduce = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].map(m => m[1]).join("\n")
  /** `a:is(.x,.y) b` 展开成 `a.x b` / `a.y b`，两边按同一口径比对（写法不同、含义相同的不误报） */
  const expand = sel => {
    const m = /:is\(([^()]*)\)/.exec(sel)
    if (!m) return [sel.replace(/\s+/g, " ").trim()]
    return m[1].split(",").flatMap(alt => expand(sel.slice(0, m.index) + alt.trim() + sel.slice(m.index + m[0].length)))
  }
  const off = new Set()
  for (const [, sels] of reduce.matchAll(/([^{}]+)\{\s*animation:\s*none\s*\}/g))
    for (const sel of sels.split(/,(?![^(]*\))/)) for (const one of expand(sel)) off.add(one)
  const outside = css.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g, "")
  for (const [, sels, decl] of outside.matchAll(/([^{}@]+)\{([^{}]*\banimation(?:-name)?:[^{}]*)\}/g)) {
    if (/animation(?:-name)?:\s*none/.test(decl)) continue
    for (const sel of sels.split(/,(?![^(]*\))/))
      for (const key of expand(sel))
        if (!off.has(key)) throw new Error(`「${key}」有动画，但减弱动态效果下没有对应的 animation:none`)
  }
})

// 以下旧断言已随 2026-11 九页重写退场（原 292–400 行）：


check("开播提醒按钮在排队卡表头，接口按身份判权", () => {
  const html = read("editor/editor.html")
  /** 按钮必须在 .ch .tools 里，且排在「整理本榜」之前 */
  const tools = /<div class="tools">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ""
  if (!/id="alertBtn"/.test(tools)) throw new Error("开播提醒按钮不在表头工具栏里")
  if (tools.indexOf('id="alertBtn"') > tools.indexOf('id="tidyBtn"')) throw new Error("开播提醒按钮应排在整理本榜之前")
  /** 开启态要有独立样式，并且用 aria-pressed 暴露状态 */
  const css = cssOf(html)
  if (!/#alertBtn/.test(css)) throw new Error("没有 #alertBtn 的样式")
  if (!/aria-pressed/.test(html)) throw new Error("按钮没有 aria-pressed")
  /** 服务端先判身份、再判本群成员，之后才写 */
  const server = read("editor/http/server.js")
  const at = server.indexOf("api/live-alert")
  if (at < 0) throw new Error("服务端没有 /api/live-alert")
  const route = server.slice(at, at + 900)
  if (!/identity\?\.qq/.test(route)) throw new Error("接口没有先判身份")
  if (!/memberStateOf\(caller\)\s*===\s*false/.test(route)) throw new Error("接口没有判本群成员")
  /** 页面状态由服务端下发，前端不自己猜 */
  if (!/alerts:\s*caller\.identity/.test(read("editor/queue-view.js"))) throw new Error("perm.alerts 没有下发")
})

check("填写页也有开播提醒开关，底部按钮行给身份卡让位", () => {
  const html = read("editor/editor.html")
  const fill = html.slice(html.indexOf('id="p-fill"'), html.indexOf('id="p-overview"'))
  if (!/id="alertBtnFill"/.test(fill)) throw new Error("填写页没有开播提醒按钮：群友进不来管理页，等于没有开关")
  if (fill.indexOf('id="alertBtnFill"') > fill.indexOf('id="fillGrid"')) throw new Error("开播提醒应放在填写页排队卡表头")
  const css = cssOf(html)
  if (!/#alertBtnFill\[aria-pressed="true"\]/.test(css)) throw new Error("填写页按钮没有开启态样式")
  /** 同一份状态：两个 id 一起刷新，点击走同一个处理函数 */
  const js = html.slice(html.indexOf("function renderAlertBtn"))
  if (!/\['alertBtn', 'alertBtnFill'\]/.test(js)) throw new Error("renderAlertBtn 没有同时刷新两颗按钮")
  if (!/for \(const id of \['alertBtn', 'alertBtnFill'\]\)[\s\S]{0,120}onclick = toggleAlert/.test(html))
    throw new Error("填写页按钮没有绑定同一套点击处理")
  /** 左下角身份卡是 fixed 的，底部按钮行左侧要让出它的宽度；手机档身份卡隐藏，留白要撤回 */
  if (!/body\.fillmode \.fillwrap \.tablefoot\s*\{\s*padding-left:\s*252px/.test(css))
    throw new Error("填写页底部按钮行没有给身份卡让出宽度")
  if (!/body\.fillmode \.fillwrap \.tablefoot\s*\{\s*padding-left:\s*0\s*\}/.test(css))
    throw new Error("手机档没有撤回身份卡留白")
})

check("网页字体是公开资源：路由必须在鉴权之前", () => {
  const server = read("editor/http/server.js")
  const font = server.indexOf("FONT_FILES.has(pathname)")
  const auth = server.indexOf("if (!authorized(req) && !adminCookieOk)")
  if (font < 0) throw new Error("没有字体路由")
  if (auth < 0) throw new Error("没有鉴权闸门")
  if (font > auth) throw new Error("字体路由在鉴权之后：群友的页面会 403、回落到系统字体")
  if (!/font\/woff/.test(server.slice(font, font + 600))) throw new Error("字体路由没有按 woff 返回")
})

check("总览图里的 #命令 都在规则表里，已下线的命令不再出现", () => {
  const menu = read("resources/queue/menu.html")
  /* 只看正文：<style> 里的十六进制颜色（如 #eef1f5）不是命令 */
  const body = menu.slice(menu.indexOf("</style>"))
  if (/#排队开播提醒/.test(body)) throw new Error("总览图还写着已下线的 #排队开播提醒")
  if (/#关注/.test(body) === false || /#爱播/.test(body) === false) throw new Error("总览图没有列出 #关注 / #爱播")
  const names = [...new Set((body.match(/#[\u4e00-\u9fa5][\u4e00-\u9fa5A-Za-z]*/g) ?? []))]
  const sources = fs
    .readdirSync(APP_DIR)
    .filter(name => name.endsWith(".js"))
    .map(name => fs.readFileSync(path.join(APP_DIR, name), "utf8"))
    .join("\n")
  for (const name of names) {
    if (!sources.includes(name)) throw new Error(`总览图写了 ${name}，但 apps/ 里没有这条命令`)
  }
  const help = read("resources/queue/help-cfg.js")
  if (/三个榜/.test(help)) throw new Error("帮助图还写着「三个榜」：本站有四个榜")
})

check("页头标题加大不加粗、贴近小字，状态胶囊不折行", () => {
  const css = cssOf(read("editor/editor.html"))
  /** 同一选择器可能出现多条规则，取最后一条（覆盖层在后面） */
  const rule = sel => {
    const pat = new RegExp(`(?:^|\\})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "gm")
    let m, body = null
    while ((m = pat.exec(css))) body = m[1]
    return body || ""
  }
  const title = rule(".brand b")
  if (!/font-size:\s*22px/.test(title)) throw new Error(`页头标题字号没加到 22px：${title}`)
  if (!/font-weight:\s*400/.test(title)) throw new Error(`页头标题应不加粗（400）：${title}`)
  const small = rule(".brand small")
  if (!/margin-top:\s*0/.test(small)) throw new Error(`页头小字与标题之间还有间距：${small}`)
  /** 状态胶囊只放一个词（等待开启 / 排队中），窄列里也不许折行；攻炼多段仍在段与段之间换行 */
  const chip = rule(".statcell .chip")
  if (!/white-space:\s*nowrap/.test(chip)) throw new Error(`排队状态胶囊还会折行：${chip}`)
  if (!/overflow-wrap:\s*normal/.test(chip)) throw new Error(`状态胶囊还允许任意断词：${chip}`)
  if (!/flex-wrap:\s*wrap/.test(rule(".tr>span.statcell"))) throw new Error("状态区不再按段换行了（攻炼多段会溢出）")
})

check("自动保存只摘掉已经存上的字段，保存期间的编辑接着补发", () => {
  const html = read("editor/editor.html")
  /** 成功回调里必须先在草稿上按字段摘、再迁移行号，最后才重读数据 */
  const prune = html.indexOf("pruneSaved(flight)")
  const migrate = html.indexOf("migrateRows(saved.rowMap)")
  const reread = html.indexOf("await api('api/data')", prune)
  if (prune < 0) throw new Error("保存成功分支里没有 pruneSaved(flight)")
  if (migrate < 0 || migrate < prune) throw new Error("保存成功分支里没有按 rowMap 迁移草稿行号")
  if (reread < 0 || reread < migrate) throw new Error("整表重读必须排在摘草稿与迁移行号之后")
  if (!/rec\.keys\.add\(key\)/.test(html)) throw new Error("草稿没有记录「改过哪些字段」")
  if (!/if \(!rec\.keys\.size\) st\.dirty\.delete\(item\.row\)/.test(html)) throw new Error("草稿行没有按字段清空")
  if (!/保存了一部分，还有改动待存/.test(html)) throw new Error("还有改动待补发时状态栏没提示")
})

check("清榜安排的规则说明写清谁清、清什么、什么时候提醒", () => {
  const src = read("editor/editor.mjs")
  const notes = [...src.matchAll(/note: "([^"]+)"/g)].map(m => m[1])
  if (notes.length !== 4) throw new Error(`清榜说明应有 4 条，现在是 ${notes.length} 条`)
  for (const note of notes) {
    if (!/清/.test(note)) throw new Error(`说明没写清什么：${note}`)
    if (!/前一天 12:00 提醒/.test(note)) throw new Error(`说明没写什么时候提醒：${note}`)
    if (note.length > 34) throw new Error(`说明太长（${note.length} 字）：${note}`)
  }
  const page = read("editor/editor.html")
  if (!/data-lb="下次清榜">\$\{esc\(c.nextClear/.test(page)) throw new Error("下次清榜时间没有单独一格")
  const atNext = page.indexOf('data-lb="下次清榜"')
  const atNote = page.indexOf('<br><span class="vnote">' + '${esc(c.note)}' + '</span>')
  if (atNext < 0 || atNote < 0 || atNote - atNext > 260) throw new Error("说明没有跟在「下次清榜」日期下方")
  if (/#p-cycles .cynote/.test(page)) throw new Error("说明还在用整行样式")
  const srcEditor = read("editor/editor.mjs")
  if (!/rows\.sort\(\(a, b\) => SHEETS\.indexOf\(a\.sheet\) - SHEETS\.indexOf\(b\.sheet\)\)/.test(srcEditor)) throw new Error("清榜安排没有按榜单固定顺序排")
  const abyss = notes.filter(note => note === "清空全部成员 · 前一天 12:00 提醒")
  if (abyss.length !== 2) throw new Error("剧诗与螺旋都应是清空全部成员")
})

await finish()
/* 收尾后不强制退出：Windows + Node 24 上 process.exit 可能在 undici 句柄收尾途中触发 libuv 断言崩溃 */
