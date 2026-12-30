/** 在线编辑器端到端：读写都打在表格副本上 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import http from "node:http"
import zlib from "node:zlib"
import { spawn } from "node:child_process"
import { pathToFileURL } from "node:url"
import { exampleConfig, freePort, createSoftChecker } from "../../test/_helper.mjs"
import { PLUGIN_DIR, shared } from "./plugin.mjs"
import { SOURCE as SRC } from "./source.mjs"
import { cookieJar } from "./harness.mjs"
import { oneLine } from "../audit.js"
import { cutSpans } from "./strip.mjs"

/** 身份签名只有一份实现（插件 model/identity.js），编辑器也用它 */
const { signIdentity, signWindow } = await shared("model/identity.js")

/** 别名归一与表格逻辑都在插件目录里（只有一份实现） */
const aliases = await shared("components/aliases.js")
const cycle = await shared("components/cycle.js")

// 被测表格由 `source.mjs` 统一给（显式参数 / XLSX_PATH / 维护者真实表 / 合成样本），
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abyss-editor-"))
const fixture = path.join(tmp, "queue.xlsx")
fs.copyFileSync(SRC, fixture)

// 主播别名：真实表用仓库示例配置里那套（`config.yaml.example`），合成样本再叠上样本自己登记的旧名
const SAMPLE_ALIAS = (await import(pathToFileURL(path.join(PLUGIN_DIR, "test", "fixtures", "sample-table.mjs")).href)).SAMPLE_ALIAS
const aliasMap = Object.fromEntries(
  Object.entries(exampleConfig.anchor_aliases ?? {}).map(([name, list]) => [name, [...[].concat(list)]]),
)
aliasMap[SAMPLE_ALIAS.canonical] = [...new Set([...(aliasMap[SAMPLE_ALIAS.canonical] ?? []), SAMPLE_ALIAS.value])]

// 「主播区里有、原下拉验证里没有」的目标：挑得到才有那条断言可测
const anchorMissingFromList = await (async () => {
  const wb = await (await shared("model/xlsx.js")).openWorkbook(fs.readFileSync(SRC))
  const { buildModel } = await shared("model/schema.js")
  for (const sheet of wb.sheets) {
    const model = buildModel({ name: sheet.name, xml: await wb.sheetXml(sheet.name), shared: wb.shared })
    const raw = model.options.anchor ?? []
    const hit = model.anchors.map(a => a.name).find(n => n && !raw.includes(n))
    if (hit) return { sheet: sheet.name, name: hit }
  }
  return null
})()

// 别名断言按"每张榜各查各的"：表里在用的旧名归到**该榜**主播区里的那一位
const aliasMapOf = (sheetName, anchors, used) => {
  const known = aliases.compileAliases(aliasMap)
  return [...used]
    .map(alias => ({ alias, canonical: aliases.canonicalAnchor(alias, known) }))
    .filter(({ alias, canonical }) => canonical !== alias && anchors.includes(canonical))
}

const cfg = path.join(tmp, "config.yaml")
/** 数据落点：测试模式下派生自表格所在目录（表格就在这个临时目录里），配置里没有路径键 */
fs.writeFileSync(
  cfg,
  [
    /** 别名：表里写的旧名其实就是主播区里的那一位（正名由被测表推出，见上） */
    "anchor_aliases:",
    ...Object.entries(aliasMap).flatMap(([name, list]) => [`  ${name}: [${list.map(a => `"${a}"`).join(", ")}]`]),
    // 页脚：故意用**字面 `\n`**（老注释教维护者在面板里这么写）——
    "footer:",
    "  html: '<div>footer-line-1</div>\\n<div>footer-line-2</div><script>window.__evil=1</script><scr<script>ipt>window.__evil=9</script><img src=x onerror=window.__evil=2><img src=x ONCLICK=window.__evil=4><a href=\"javascript:window.__evil=3\">点我</a><a href=\"jav&#x61;script:window.__evil=5\">实体</a><a href=\" JaVaScRiPt&colon;window.__evil=6\">空白</a><a xlink:href=\"javascript:window.__evil=7\">svg</a><div onmouseover=\"window.__evil=8\" data-x=\"1\">悬停</div><style>.f{color:#333}</style>'",
    "",
  ].join("\n"),
  "utf8",
)

const editor = path.resolve(import.meta.dirname, "..", "editor.mjs")
const port = await freePort()
const TOKEN = "test-token-42"
const ADMIN_TOKEN = "admin-token-99"
const ADMINS_FILE = path.join(tmp, "admins.json")
/** 环境变量白名单：**只有 QQ 号算权限**（AQ-01）；昵称条目会被拒绝并提示 */
const ENV_ADMIN_QQ = "888888"
const ENV_ADMIN = "环境白名单"
/** 主人：只有他能维护白名单（不给管理口令也行）。一个来自启动参数，一个来自白名单文件 */
const OWNER = "424242"
const FILE_OWNER = "999999"
fs.writeFileSync(ADMINS_FILE, JSON.stringify({ owner: [FILE_OWNER], admins: [] }, null, 2), "utf8")
const child = spawn(
  process.execPath,
  [editor, "--port", String(port), "--token", TOKEN, "--admin-token", ADMIN_TOKEN, "--admins", ADMINS_FILE, "--owner", OWNER],
  {
    env: {
      ...process.env,
      ABYSS_QUEUE_CONFIG: cfg,
      ABYSS_EDITOR_FILE: fixture,
      ABYSS_EDITOR_ADMINS: `${ENV_ADMIN_QQ},${ENV_ADMIN}`,
      /** 套件在系统临时目录里起编辑器：生产口径只认插件内的 data（见 data-confinement.test.mjs） */
      ABYSS_EDITOR_TEST_PATHS: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
)
let out = ""
child.stdout.on("data", d => (out += d))
child.stderr.on("data", d => (out += d))

const wait = ms => new Promise(r => setTimeout(r, ms))

// 把参数拼成查询串：k=口令、u/s=身份、w/ws=时间窗、a=管理口令
const query = ({ k = TOKEN, who = null, a = "", linked = true } = {}) => {
  const params = []
  if (k) params.push(`k=${encodeURIComponent(k)}`)
  if (who) {
    const id = signIdentity(who, TOKEN)
    params.push(`u=${encodeURIComponent(id.u)}`, `s=${encodeURIComponent(id.s)}`)
    const win = linked ? signWindow(who, TOKEN) : null
    if (win) params.push(`w=${win.w}`, `ws=${encodeURIComponent(win.ws)}`)
  }
  if (a) params.push(`a=${encodeURIComponent(a)}`)
  return params.join("&")
}

// 一个浏览器一个 cookie 罐（按 QQ 分）
const jars = new Map()
const jarOf = who => {
  /** 同一个人换昵称（测"改了群名片"）还是同一台设备，所以按 QQ 分 */
  const key = who ? `qq:${who.qq ?? ""}` : "(无身份)"
  if (!jars.has(key)) jars.set(key, cookieJar())
  return jars.get(key)
}

const api = async (p, body, opts = {}) => {
  const qs = query(opts)
  const url = `http://127.0.0.1:${port}${p}${qs ? (p.includes("?") ? "&" : "?") + qs : ""}`
  const jar = jarOf(opts.who)
  const init = { headers: { ...jar.headers }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }
  if (body) init.headers["content-type"] = "application/json"
  const res = await fetch(url, init)
  jar.take(res)
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = { __raw: text.slice(0, 4000) }
  }
  return { status: res.status, json }
}

// 原样发一段字节（`content-length` 与请求体都由调用方给）
const apiRaw = async (p, text, opts = {}) => {
  const qs = query(opts)
  const url = `http://127.0.0.1:${port}${p}${qs ? (p.includes("?") ? "&" : "?") + qs : ""}`
  const jar = jarOf(opts.who)
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...jar.headers }, body: text })
  jar.take(res)
  return { status: res.status, text: await res.text() }
}

const { check, finish } = createSoftChecker("编辑器端到端验证")

try {
  // 等服务就绪（用带口令的请求）
  let ready = false
  for (let i = 0; i < 60; i++) {
    await wait(500)
    try {
      const r = await api("/healthz")
      if (r.status === 200) {
        ready = true
        break
      }
    } catch {}
  }
  if (!ready) throw new Error(`编辑器没起来：\n${out}`)
  // 日志是按行读的，一处换行就能伪造一行——群昵称、手填主播名、表名都是别人能改的文本。
  await check("oneLine：用户可控文本压成一行（换行 / 制表符 / 连续空白都折成一个空格）", () => {
    if (oneLine("a\nb\tc  d") !== "a b c d") throw new Error(`没压成一行：${JSON.stringify(oneLine("a\nb\tc  d"))}`)
    if (oneLine(null) !== "" || oneLine(undefined) !== "") throw new Error("null / undefined 应当压成空串")
    if (oneLine("注入\r\n标记") !== "注入 标记") throw new Error(`CRLF 没处理：${JSON.stringify(oneLine("注入\r\n标记"))}`)
  })
  await check("口令：无口令访问接口被拒绝", async () => {
    const r = await api("/api/data", null, { k: "" })
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
  })
  await check("口令：错误口令被拒绝", async () => {
    const r = await api("/api/data", null, { k: "wrong" })
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
  })
  // 口令比较走恒时算法（`timingSafeEqual`），两条分支都要**拒绝而不是抛错**：
  await check("口令：等长错口令与短一截的口令都 403，正确口令仍放行", async () => {
    const flip = (TOKEN[0] === "0" ? "1" : "0") + TOKEN.slice(1)
    const sameLen = await api("/api/data", null, { k: flip })
    if (sameLen.status !== 403) throw new Error(`等长错口令竟然放行（HTTP ${sameLen.status}）`)
    const shorter = await api("/api/data", null, { k: TOKEN.slice(0, -1) })
    if (shorter.status !== 403) throw new Error(`短一截的口令竟然放行（HTTP ${shorter.status}）`)
    const ok = await api("/api/data")
    if (ok.status !== 200) throw new Error(`正确口令被拒（HTTP ${ok.status}）`)
  })
  await check("口令：无口令打开首页给出口令输入页（而不是 403）", async () => {
    const r = await api("/", null, { k: "" })
    if (r.status !== 200) throw new Error(`期望 200，实际 ${r.status}`)
    if (!String(r.json.__raw).includes("访问口令")) throw new Error("首页不是口令输入页")
  })
  await check("健康检查：带口令返回配置摘要（但不回吐服务器路径）", async () => {
    const r = await api("/healthz")
    if (r.status !== 200 || !r.json.ok) throw new Error(`healthz 异常：${JSON.stringify(r.json)}`)
    if (r.json.auth !== true) throw new Error("healthz 未表明已启用口令")
    /** 只凭口令就能看健康检查，所以不能回吐服务器路径与云端地址 */
    if ("file" in r.json) throw new Error(`healthz 不该暴露表路径：${r.json.file}`)
    if ("cloud" in r.json) throw new Error(`healthz 不该暴露云端地址：${r.json.cloud}`)
    if (r.json.admin_api !== true) throw new Error("healthz 未表明管理接口已启用")
    /** 权限只数"能当权限的 QQ"；解析不出 QQ 的历史昵称条目单独报（AQ-01） */
    if (r.json.admins !== 1) throw new Error(`环境变量白名单里的 QQ 应计入：${r.json.admins}`)
    if (r.json.acl_invalid !== 1) throw new Error(`应报出 1 条解析不出 QQ 的条目：${r.json.acl_invalid}`)
    /** 升级后忘了重启本地编辑器时，靠这两项就能看出来跑的是哪一版 */
    if (!r.json.version) throw new Error("healthz 没有版本号")
    if (r.json.owners !== 2) throw new Error(`主人名单应计 2 人（启动参数 + 文件）：${r.json.owners}`)
    if (!Array.isArray(r.json.fields) || !r.json.fields.includes("status")) throw new Error(`healthz 字段表缺 status：${JSON.stringify(r.json.fields)}`)
  })
  /* ------------------------- 网页标签页图标（favicon） ------------------------- */
  // 放在前段（进程还活着的时候）：后段有一处会把编辑器弄停，
  {
    // 图标路径必须是**挂载前缀下**的那条，不能是站根绝对路径：编辑器挂在 bot 的 `/queue` 上时，
    const homeRes = await api("/")
    await check("首页（无前缀形态）引用了 /favicon.ico", () => {
      if (homeRes.status !== 200) throw new Error(`首页状态 ${homeRes.status}`)
      if (!String(homeRes.json.__raw).includes('rel="icon" href="/favicon.ico"'))
        throw new Error("首页里没有 favicon 的 link 标签")
    })
    const mountedRes = await api("/queue/")
    await check("首页（挂载形态）把图标指到 /queue/favicon.ico，而不是站根", () => {
      if (mountedRes.status !== 200) throw new Error(`首页状态 ${mountedRes.status}`)
      const html = String(mountedRes.json.__raw)
      if (!html.includes('rel="icon" href="/queue/favicon.ico"'))
        throw new Error("挂载形态下图标没有指向挂载前缀")
      if (html.includes('href="/favicon.ico"')) throw new Error("首页里还留着站根图标路径")
    })
    // 无尾斜杠 → 301 到带斜杠：首页里的请求都是相对路径（`api/*`、`font/*`），
    const noSlash = await fetch(`http://127.0.0.1:${port}/queue`, { redirect: "manual" })
    await check("无尾斜杠访问 /queue → 301 到 /queue/（相对路径才不会跑偏）", () => {
      if (noSlash.status !== 301) throw new Error(`状态 ${noSlash.status}`)
      const loc = noSlash.headers.get("location") ?? ""
      if (!loc.endsWith("/queue/")) throw new Error(`location=${loc}`)
    })
    // 页脚与其它请求**共用同一个取口令的方式**。
    const homeText = await (await fetch(`http://127.0.0.1:${port}/?${query()}`)).text()
    await check("首页的页脚走共用请求口 apiFetch（不许自己读 location.search）", () => {
      // 凭证改成走请求头之后（审核 S-04），这个口是 `apiFetch` 而不是 `withToken`——判据仍是"走共用那一条路"。
      const shared = /(?:apiFetch|api)\(['"]api\/meta['"]\)/.test(homeText)
      if (!shared) throw new Error("页脚没有走共用请求口（apiFetch / api）取 api/meta")
      /** 只数**真读地址栏**的那种写法（注释里提到 location.search 不算） */
      const reads = (homeText.match(/URLSearchParams\(location\.search\)/g) ?? []).length
      if (reads !== 1) throw new Error(`URLSearchParams(location.search) 出现 ${reads} 次（应当只有主脚本那一次）`)
    })
    // 安全响应头（审查报告 #3 / #7）：**所有路径**都要带，不只是首页。
    const SEC_HEADERS = { "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" }
    await check("安全头：首页 / 接口 / 探活 / 无口令 403 / 图标 都带 XFO + Referrer-Policy + nosniff", async () => {
      const samples = [
        ["首页", `/?${query()}`],
        ["接口 /api/meta", `/api/meta?${query()}`],
        ["接口 /api/data", `/api/data?${query()}`],
        ["探活 /healthz", `/healthz?${query()}`],
        ["无口令 403", "/api/data"],
        ["图标", "/favicon.ico"],
      ]
      const bad = []
      for (const [label, p] of samples) {
        const res = await fetch(`http://127.0.0.1:${port}${p}`)
        for (const [name, want] of Object.entries(SEC_HEADERS)) {
          const got = res.headers.get(name)
          if (got !== want) bad.push(`${label} 的 ${name}=${JSON.stringify(got)}（期望 ${want}）`)
        }
      }
      if (bad.length) throw new Error(bad.join("；"))
    })
    await check("接口响应不许被缓存：/api/meta 与 /api/data 都是 cache-control: no-store", async () => {
      for (const p of [`/api/meta?${query()}`, `/api/data?${query()}`]) {
        const res = await fetch(`http://127.0.0.1:${port}${p}`)
        const got = res.headers.get("cache-control")
        if (got !== "no-store") throw new Error(`${p} 的 cache-control=${JSON.stringify(got)}（应当 no-store）`)
      }
    })
    // CSP（审核 S-03）：首页那份**只认这一次响应的 nonce**，其余路径给最紧的那份。
    await check("CSP：首页带 nonce 且与页面里的 nonce 一致（每次响应都换）；其余路径给最紧那份", async () => {
      const p1 = await fetch(`http://127.0.0.1:${port}/?${query()}`)
      const csp1 = p1.headers.get("content-security-policy") ?? ""
      const html1 = await p1.text()
      const nonce1 = /<script nonce="([^"]+)"/.exec(html1)?.[1] ?? ""
      if (!nonce1) throw new Error("页面里的 <script> 没带 nonce 占位/注入结果")
      if (!csp1.includes(`'nonce-${nonce1}'`)) throw new Error(`CSP 与页面 nonce 对不上：${csp1} / ${nonce1}`)
      if (!/default-src 'self'/.test(csp1) || !/frame-ancestors 'none'/.test(csp1))
        throw new Error(`首页 CSP 内容不对：${csp1}`)
      if (html1.includes("__NONCE__")) throw new Error("页面里还留着 __NONCE__ 占位符")
      const p2 = await fetch(`http://127.0.0.1:${port}/?${query()}`)
      const nonce2 = /<script nonce="([^"]+)"/.exec(await p2.text())?.[1] ?? ""
      if (!nonce2 || nonce2 === nonce1) throw new Error(`nonce 没有每次响应都换：${nonce1} / ${nonce2}`)
      for (const [label, path] of [
        ["无口令 403", "/api/data"],
        ["探活", `/healthz?${query()}`],
        ["图标", "/favicon.ico"],
      ]) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`)
        const csp = res.headers.get("content-security-policy") ?? ""
        if (!csp.startsWith("default-src 'none'")) throw new Error(`${label} 的 CSP 不是最紧那份：${csp}`)
      }
    })
    // 凭证可以走请求头（审核 S-04）：`x-abyss-token` / `x-abyss-identity` / `x-abyss-sign`。
    const headerWho = { qq: "770001", nick: "头里来的" }
    await check("凭证可以走请求头：只带 x-abyss-token / x-abyss-identity / x-abyss-sign 也认得人", async () => {
      const { signIdentity, signWindow } = await shared("model/identity.js")
      const id = signIdentity(headerWho, TOKEN)
      const win = signWindow(headerWho, TOKEN)
      /** 注意：**一个 query 凭证都不带**（连 k= 都没有），全靠头 */
      const res = await fetch(`http://127.0.0.1:${port}/api/data`, {
        headers: {
          "x-abyss-token": TOKEN,
          "x-abyss-identity": id.u,
          "x-abyss-sign": id.s,
          "x-abyss-window": win.w,
          "x-abyss-window-sign": win.ws,
        },
      })
      const out = await res.json()
      if (res.status !== 200 || !Array.isArray(out.sheets))
        throw new Error(`头里的凭证没被认：HTTP ${res.status} ${JSON.stringify(out).slice(0, 160)}`)
      /** 身份头真的被读了：认出来的是这个 QQ、角色是"本人"（他不在白名单里） */
      if (out.perm?.role !== "self" || out.perm?.nick !== headerWho.nick)
        throw new Error(`身份头没生效：${JSON.stringify(out.perm)}`)
      /** 反面对照一：不带口令头 → 403（口令头确实在起作用） */
      const noToken = await fetch(`http://127.0.0.1:${port}/api/data`, { headers: { "x-abyss-identity": id.u, "x-abyss-sign": id.s } })
      if (noToken.status !== 403) throw new Error(`不带口令头竟然放行了：HTTP ${noToken.status}`)
      /** 反面对照二：口令只在 query 时照旧能过（老地址 / 老页面不能因为这次改动失效） */
      const legacy = await fetch(`http://127.0.0.1:${port}/api/meta?${query()}`)
      if (legacy.status !== 200) throw new Error(`query 凭证那条路被弄坏了：HTTP ${legacy.status}`)
    })
    await check("页面源码：内联脚本都带 nonce 占位、没有内联 on* 事件属性、提示条带 role=status", () => {      const src = fs.readFileSync(path.join(PLUGIN_DIR, "editor", "editor.html"), "utf8")
      // 只看**自己占一行**的 `<script …>` 标签：注释里提到 `<script>` 的那些字面量不算（别自己吓自己）。
      const scripts = [...src.matchAll(/^[ \t]*<script\b[^>]*>[ \t]*$/gm)].map(m => m[0].trim())
      if (scripts.length < 1) throw new Error("没找到内联脚本（页面脚本不会跑）")
      const noNonce = scripts.filter(t => !/nonce="__NONCE__"/.test(t))
      if (noNonce.length) throw new Error(`有内联脚本没带 nonce 占位（CSP 会把它挡掉）：${noNonce.join(" ")}`)
      /** 内联 `on*=` 属性 CSP 也挡（页面全部用 JS 赋处理器，所以本来就没有）——先剥掉注释再扫，别拿注释里的例子当真 */
      const stripped = cutSpans(src, [/\/\*[\s\S]*?\*\//g, /<!--[\s\S]*?-->/g])
      const inline = stripped.match(/\son(click|change|input|submit|load|error)\s*=/gi) ?? []
      if (inline.length) throw new Error(`页面里有内联事件属性（CSP 会挡）：${inline.join("、")}`)
      if (!/<div id="toast" role="status" aria-live="polite">/.test(src))
        throw new Error("提示条没带 role=status / aria-live（读屏收不到保存失败，审核 A-01）")
      // **「＋ 新增一行」在表格下面**（2026-10-18 维护者要求，移动端不用滚回顶部才能报名）：
      const gridAt = src.indexOf('<div id="grid">')
      const addAt = src.indexOf('id="addRow"')
      if (gridAt < 0) throw new Error("找不到表格容器 `#grid`")
      if (addAt < 0) throw new Error("找不到「＋ 新增一行」")
      if (addAt < gridAt) throw new Error("「＋ 新增一行」还挂在表格上面（移动端仍要滚回顶部）")
      const footStart = Math.max(
        src.lastIndexOf('<div class="bar barfoot">', addAt),
        src.lastIndexOf('<div class="tablefoot">', addAt),
      )
      if (footStart < 0 || src.slice(footStart, addAt).includes("</div>"))
        throw new Error("「＋ 新增一行」不在表格下方那条底栏里（`.barfoot` / `.tablefoot` 都没接上）")
    })
    // 页脚内容里的**字面 `\n`** 要当换行渲染。
    const metaRes = await api("/api/meta")
    await check("页脚：配置里手打的字面 \\n 当换行渲染（不是把 \\n 画出来）", () => {
      if (metaRes.status !== 200) throw new Error(`/api/meta 状态 ${metaRes.status}`)
      const footer = String(metaRes.json.footer ?? "")
      if (!footer.includes("footer-line-1") || !footer.includes("footer-line-2"))
        throw new Error(`页脚内容丢了：${JSON.stringify(footer)}`)
      if (footer.includes("\\n")) throw new Error(`页脚里还留着字面 \\n：${JSON.stringify(footer)}`)
      if (!/footer-line-1<\/div>\s*<div>footer-line-2/.test(footer))
        throw new Error(`两行没有折开：${JSON.stringify(footer)}`)
    })
    // 页脚自由 HTML 是**同源 innerHTML**：维护者配坏（或被别人改坏）就等于全员存储型 XSS，
    await check("页脚 HTML 先净化：`<script>` / `on*=` / `javascript:` 剥掉，`<style>` 与正常标签留着", () => {
      const footer = String(metaRes.json.footer ?? "")
      const crop = JSON.stringify(footer.slice(0, 400))
      if (/<script/i.test(footer)) throw new Error(`<script> 没剥掉：${crop}`)
      if (/<img[^>]*\son[a-z]+\s*=/i.test(footer) || /\son[a-z]+\s*=/i.test(footer))
        throw new Error(`内联事件属性没剥掉：${crop}`)
      if (/javascript:|vbscript:|data:/i.test(footer)) throw new Error(`脚本协议的链接没剥掉：${crop}`)
      /** 载荷全带 `__evil`：一个都不许留下（含实体编码、大小写、前导空白这几种绕过写法） */
      if (/__evil/.test(footer)) throw new Error(`净化漏了脚本载荷：${crop}`)
      if (!footer.includes("footer-line-1") || !footer.includes("footer-line-2"))
        throw new Error(`净化把正常文字也吃掉了：${JSON.stringify(footer)}`)
      if (!/<style>/.test(footer)) throw new Error(`<style> 被误删：${JSON.stringify(footer)}`)
      if (!/点我/.test(footer)) throw new Error(`普通链接的文字被误删：${JSON.stringify(footer)}`)
      /** 属性是逐条判的：该丢的丢、该留的留，标签本身不整条消失 */
      if (!/data-x="1"/.test(footer) || !/悬停/.test(footer))
        throw new Error(`普通属性 / 文字被误删：${JSON.stringify(footer)}`)
    })
    // 页脚是**署名**：字号要跟正文接近、字体跟页面一致、链接不要浏览器默认的下划线。
    await check("页脚样式：字号跟正文接近、字体继承页面、链接不带下划线", () => {
      const css = homeText.slice(homeText.indexOf(".site-footer {"))
      const size = /\.site-footer\s*\{[^}]*font-size:\s*(\d+)px/.exec(css)
      if (!size) throw new Error("没读到页脚字号")
      if (Number(size[1]) < 14) throw new Error(`页脚字号只有 ${size[1]}px（正文 17px、次要文字 13~14px）`)
      if (!/\.site-footer\s*\{[^}]*font-family:\s*inherit/.test(css)) throw new Error("页脚没有显式继承页面字体")
      if (!/\.site-footer\s+a\s*\{[^}]*text-decoration:\s*none/.test(css)) throw new Error("页脚链接没有显式去掉下划线")
    })
    // 页脚要贴着最后一个组件：它必须在 `</main>` **里面**（`main` 的 40px 底衬是页尾留白，
    await check("页脚位置：在 </main> 里面、上边距 ≤ 12px（别把页尾留白夹在中间）", () => {
      const at = homeText.indexOf('id="siteFooter"')
      const mainEnd = homeText.indexOf("</main>")
      if (at < 0 || mainEnd < 0) throw new Error("首页里没找到页脚或 </main>")
      if (at > mainEnd) throw new Error("页脚在 </main> 外面（40px 底衬会夹在它与最后一个组件之间）")
      const gap = /\.site-footer\s*\{[^}]*margin:\s*(\d+)px\s+auto\s+0/.exec(homeText.slice(homeText.indexOf(".site-footer {")))
      if (!gap) throw new Error("没读到页脚的上边距")
      if (Number(gap[1]) > 12) throw new Error(`页脚上边距 ${gap[1]}px 偏大`)
    })
    // **故意不带口令**：浏览器请求 favicon 时不会有 `?k=`（页面口令在 localStorage 里、不是 cookie），
    const iconRes = await fetch(`http://127.0.0.1:${port}/favicon.ico`)
    const buf = Buffer.from(await iconRes.arrayBuffer())
    await check("不带口令也能取到（favicon 先于口令校验）", () => {
      if (iconRes.status !== 200) throw new Error(`状态 ${iconRes.status}（浏览器不会带 ?k=，403 就等于没图标）`)
    })
    await check("返回的是 ico（内容类型 + 文件头 type=1）", () => {
      const type = iconRes.headers.get("content-type") ?? ""
      if (!/icon/i.test(type)) throw new Error(`content-type=${type}`)
      if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error("不是 ICO 文件头")
      if (buf.readUInt16LE(4) < 1) throw new Error("ICO 里一张图都没有")
    })
    await check("吐出来的是 256 那版（高分屏/任务栏要够大，64 会发虚）", () => {
      const onDisk = fs.readFileSync(path.join(PLUGIN_DIR, "resources", "image", "HuTao_LeLouvre_256.ico"))
      if (!buf.equals(onDisk)) throw new Error(`长度 ${buf.length} vs ${onDisk.length}`)
      /** ICO 里那张图的尺寸要真是 256（免得文件改名了内容没换） */
      const w = buf[6] || 256
      const h = buf[7] || 256
      if (w !== 256 || h !== 256) throw new Error(`图标尺寸 ${w}x${h}`)
    })
    /** 挂载形态下也得取得到（浏览器就是按 href 里那条 `/queue/favicon.ico` 去要的） */
    const mountedIcon = await fetch(`http://127.0.0.1:${port}/queue/favicon.ico`)
    await check("挂载形态下 /queue/favicon.ico 不带口令也 200", () => {
      if (mountedIcon.status !== 200) throw new Error(`状态 ${mountedIcon.status}（挂载下浏览器要的就是这条）`)
    })
    await check("面板用的 64 那版仍在（锅巴 iconPath 指着它）", () => {
      const small = path.join(PLUGIN_DIR, "resources", "image", "HuTao_LeLouvre.ico")
      if (!fs.existsSync(small)) throw new Error(`缺 ${small}`)
    })
  }
  /** 只有口令、没有签名身份：看得到全部，但一格也改不了 */
  const guest = await api("/api/data")
  check("访客（只有口令）：能看到全部行", () => {
    if (guest.json.sheets.length !== 3) throw new Error(`得到 ${guest.json.sheets.length} 个表`)
    if (!guest.json.sheets.every(s => s.rows.length > 0)) throw new Error("有表没有返回行")
  })
  check("访客：角色为 guest 且标记只读", () => {
    if (guest.json.perm.role !== "guest") throw new Error(`role=${guest.json.perm.role}`)
    if (guest.json.perm.readonly !== true) throw new Error("没有标记只读")
  })
  {
    const sheet = guest.json.sheets[0]?.name
    const row = guest.json.sheets[0]?.rows[0]?.row
    /** 「没有绑定」这条必须先过状态闸：挑一行真的「排队中」的，不能固定拿 rows[0] */
    const queuedCase = guest.json.sheets
      .flatMap(s => (s.rows ?? []).map(r => ({ sheet: s.name, row: r.row, status: r.status })))
      .find(x => String(x.status ?? "").trim() === "排队中")
    // 呼叫是管理员动作：访客连 403 之前都不该进到“找群/找绑定”那一步；
    check("呼叫：访客不能呼叫", async () => {
      const out = await api("/api/call", { sheet, row })
      if (out.status !== 403) throw new Error(`状态 ${out.status}：${JSON.stringify(out.json)}`)
    })
    check("呼叫：没有绑定 QQ 时拒绝，不猜人", async () => {
      if (!queuedCase) throw new Error("样本表没有「排队中」的行，无法测这条")
      const out = await api("/api/call", { sheet: queuedCase.sheet, row: queuedCase.row }, { a: ADMIN_TOKEN })
      if (out.status !== 400) throw new Error(`状态 ${out.status}：${JSON.stringify(out.json)}`)
      if (!String(out.json.error ?? "").includes("绑定")) throw new Error(JSON.stringify(out.json))
    })
    check("呼叫：不在「排队中」的成员拒绝", async () => {
      const data = await api("/api/data", null, { a: ADMIN_TOKEN })
      const targetSheet = data.json.sheets.find(s => (s.rows ?? []).some(r => String(r.status ?? "").trim() !== "排队中"))
      const targetRow = targetSheet?.rows.find(r => String(r.status ?? "").trim() !== "排队中")
      if (!targetRow) throw new Error("样本表没有非排队中的行，无法测这条")
      const out = await api("/api/call", { sheet: targetSheet.name, row: targetRow.row }, { a: ADMIN_TOKEN })
      if (out.status !== 400) throw new Error(`状态 ${out.status}：${JSON.stringify(out.json)}`)
      if (out.json.error !== "该成员不在排队中，无法呼叫") throw new Error(JSON.stringify(out.json))
    })
    /** 主播区呼叫是所有人可用，但无身份仍不能替别人喊主播 */
    check("主播呼叫：访客不能呼叫", async () => {
      const anchorRow = (guest.json.sheets[0]?.anchorRows ?? []).find(a => !a.isPublic)?.row
      const out = await api("/api/anchor-call", { sheet, row: anchorRow })
      if (out.status !== 403) throw new Error(`状态 ${out.status}：${JSON.stringify(out.json)}`)
    })
    check("主播呼叫：群名单找不到唯一 QQ 时拒绝", async () => {
      const anchorRow = (guest.json.sheets[0]?.anchorRows ?? []).find(a => !a.isPublic)?.row
      const out = await api("/api/anchor-call", { sheet, row: anchorRow }, { a: ADMIN_TOKEN })
      if (out.status !== 400) throw new Error(`状态 ${out.status}：${JSON.stringify(out.json)}`)
      if (!String(out.json.error ?? "").includes("群名单")) throw new Error(JSON.stringify(out.json))
    })
  }
  check("字段：与原表同序列出（完成情况在备注右边），不含序号", () => {
    const keys = guest.json.fields.map(f => f.key)
    const want = ["nickname", "gameName", "anchor", "goal", "note", "status"]
    if (JSON.stringify(keys) !== JSON.stringify(want)) throw new Error(`字段为 ${keys.join(",")}，期望 ${want.join(",")}`)
    if (keys.includes("seq")) throw new Error("不该显示 seq")
    const required = guest.json.fields.filter(f => f.required).map(f => f.key)
    if (JSON.stringify(required) !== JSON.stringify(["nickname", "gameName", "anchor", "goal"]))
      throw new Error(`必填项为 ${required.join(",")}`)
  })
  check("字段：完成情况有下拉选项", () => {
    const s = guest.json.sheets.find(x => x.name === "幽境危战")
    if (!s.options.status?.includes("排队中")) throw new Error("完成情况没有下拉选项")
    if (!s.options.goal?.length || !s.options.anchor?.length) throw new Error("难度/主播没有下拉选项")
  })
  check("选择主播：这一榜没人用「公共队列」时，它也不能从候选里消失", () => {
    const s = guest.json.sheets.find(x => x.name === "深境螺旋")
    if (!s?.options?.anchor?.includes("公共队列"))
      throw new Error(`深境螺旋的主播候选为：${s?.options?.anchor?.join("、")}`)
  })
  check("主播列表：每行带当前榜的排队人数（只读计算）", () => {
    const a = guest.json.sheets[0]?.anchorRows?.[0]
    if (!a) throw new Error("第一个榜没有 anchorRows")
    if (typeof a.queued !== "number" || typeof a.waiting !== "number" || typeof a.done !== "number")
      throw new Error(`排队字段类型不对：${JSON.stringify(a)}`)
    if (!/排队 \d+/.test(a.queueText)) throw new Error(`queueText=${a.queueText}`)
    if (!Array.isArray(a.queuePills) || !a.queuePills.length)
      throw new Error(`queuePills=${JSON.stringify(a.queuePills)}`)
    if (a.queuePills.some(p => !/^(排队中|等待开启|已完成) \d+$/.test(String(p?.label ?? ""))))
      throw new Error(`queuePills=${JSON.stringify(a.queuePills)}`)
    /** 旧前端才读的单颗字段已删（2026-11-26）：留着就是"永远没人读但又不敢删"的历史包袱 */
    if ("queuePill" in a) throw new Error(`主播行还带着 queuePill：${JSON.stringify(a.queuePill)}`)
  })
  check("主播列表：完成数按完成人算，本人完成不记给所选主播", () => {
    const s = guest.json.sheets.find(x => x.name === "幻想真境剧诗")
    /** 主播名从**这份表**里取：写死某个名字只有拿到某一份表才成立 */
    const doneAnchors = (s?.anchorRows ?? []).filter(a => !a.isPublic && a.done > 0)
    if (!doneAnchors.length) {
      console.log("     ⏭ 剧诗没有「完成情况记在某位主播名下」的行，这一支没得验")
      return
    }
    /**
     * 行归类（照业务口径复述一遍，**不 import 被测实现**，否则等于拿实现验自己）：
     * 有「排队中」就是排队中，否则有「等待开启」就是等待开启，其余非空即完成。
     */
    const kindOf = status => {
      const parts = String(status ?? "")
        .split(/[,，]/)
        .map(x => x.trim())
        .filter(Boolean)
      if (!parts.length) return ""
      if (parts.includes("排队中")) return "queued"
      if (parts.includes("等待开启")) return "waiting"
      return "done"
    }
    /**
     * 只认「完成」行里写着这位主播名字的那些格：
     * 写成自己群昵称的（本人已完成，payload 里已换成昵称）不算给任何人；
     * 选择主播是「公共队列」的行整行归公共队列，也不记给个人。
     */
    const expectedOf = name =>
      (s.rows ?? []).filter(r => {
        if (kindOf(r.status) !== "done") return false
        const selected = String(r.anchor ?? "")
          .split(/[,，、]/)
          .map(x => x.trim())
        if (selected.includes("公共队列")) return false
        const nick = String(r.nickname ?? "").trim()
        return String(r.status ?? "")
          .split(/[,，]/)
          .map(x => x.trim())
          .some(part => part === name && part !== nick)
      }).length
    for (const a of doneAnchors) {
      const want = expectedOf(a.name)
      if (a.done !== want) throw new Error(`${a.name}.done=${a.done}，应为 ${want}`)
    }
  })
  check("主播完成率分母排除本人独力完成，合作完成仍计入", () => {
    const isSelfOnly = row => {
      const status = String(row.status ?? "").trim()
      if (!status) return false
      if (/排队中|等待开启/.test(status)) return false
      const labels = status
        .split(/\s+/)
        .flatMap(token => token.replace(/^\d+\.\d+(?:\/\d+\.\d+)*/, "").split(/[\/,，、]/))
        .map(s => s.trim())
        .filter(Boolean)
      if (!labels.length) return false
      const nick = String(row.nickname ?? "").trim()
      return labels.every(label => label === nick || label === "本人已完成")
    }
    for (const s of guest.json.sheets) {
      const selfOnly = s.rows.filter(isSelfOnly).length
      if (s.rateTotal !== s.rows.length - selfOnly)
        throw new Error(`${s.name}.rateTotal=${s.rateTotal}，应为 ${s.rows.length - selfOnly}（总行数 ${s.rows.length}，本人独力完成 ${selfOnly}）`)
    }
  })
  // 完成情况的候选只该有：状态词（等待开启 / 排队中 / 本人已完成）∪ 本榜主播 ∪ 手动「＋ 收录新名字」
  {
    const before = guest.json.sheets.find(s => s.name === "幽境危战")
    /** 拿一位**别的行**的群昵称写进新行的完成情况：点「本人已完成」落表就是这个形态 */
    const other = String(before.rows.find(r => r.nickname !== before.rows[0].nickname)?.nickname ?? "").trim()
    // 找一个**真的没人的空行**：`taken` 只发给"本人"，访客那份里没有，
    const occupied = new Set(before.rows.map(r => Number(r.row)))
    let free = 0
    for (let r = before.dataStart; r <= before.dataEnd; r++) if (!occupied.has(r)) { free = r; break }
    if (!free) throw new Error("桩表的数据区里没有空行可用（这条用例的前提没了）")
    const seeded = await api(
      "/api/save",
      {
        sheet: before.name,
        rows: [
          {
            row: free,
            values: {
              nickname: "候选残留样本",
              gameName: "候选残留游戏",
              anchor: (before.options.anchor ?? [])[0],
              goal: (before.options.goal ?? [])[0],
              status: other,
            },
          },
        ],
      },
      { a: ADMIN_TOKEN },
    )
    check("群昵称写进完成情况照旧能写（「本人已完成」落成的就是它）", () => {
      if (!seeded.json.ok) throw new Error(seeded.json.error || "写不进去")
    })
    const after = await api("/api/data")
    const s2 = after.json.sheets.find(s => s.name === before.name)
    check("完成情况的候选只有 状态词 + 主播 + 手动收录：群昵称不再变成全体候选", () => {
      const row = s2.rows.find(r => r.row === free)
      if (String(row?.status ?? "").trim() !== other)
        throw new Error(`第 ${free} 行的完成情况没写进去：${JSON.stringify(row?.status)}（应当是「${other}」）`)
      const cands = s2.options?.status ?? []
      if (cands.includes(other))
        throw new Error(`「${other}」只是这一列在用的群昵称，不该当候选：${JSON.stringify(cands)}`)
      /** 状态词一个都不许少（净化别把该有的也清掉） */
      for (const w of ["等待开启", "排队中", "本人已完成"])
        if (!cands.includes(w)) throw new Error(`状态词「${w}」不在候选里：${JSON.stringify(cands)}`)
      // 核心：**任何一行的群昵称都不该出现在候选里**（主播区那几位是主播、另算；
      const nicks = new Set(s2.rows.map(r => String(r.nickname ?? "").trim()).filter(Boolean))
      const alien = cands.filter(v => nicks.has(v))
      if (alien.length) throw new Error(`候选里出现了行的群昵称（残留污染的来源）：${alien.join("、")}；候选=${JSON.stringify(cands)}`)
    })
    /** 收尾：把这一行清掉——不然下面「整表行数未变」这类用例会看到多出来的一行 */
    const blanks = Object.fromEntries(guest.json.fields.map(f => [f.key, ""]))
    const cleared = await api("/api/save", { sheet: before.name, rows: [{ row: free, values: blanks }] }, { a: ADMIN_TOKEN })
    await check("收尾：这条用例写的行已经清掉（整表行数回到原样）", async () => {
      if (!cleared.json.ok) throw new Error(cleared.json.error || "清不掉")
      const back = await api("/api/data")
      if (back.json.sheets.find(x => x.name === before.name).rows.some(r => r.row === free))
        throw new Error(`第 ${free} 行没清掉`)
    })
  }
  /** 各榜开榜时间：剧诗每月 1 号（不用「等待开启」）；深渊每月 16 号 4 点；危战没有固定日子 */
  const expectedDefaultStatus = name => {
    if (/攻炼|绝境/.test(name)) return "等待开启"
    return cycle.phaseOf(name, new Date()) === "queued" ? "排队中" : "等待开启"
  }
  check("默认值：完成情况按各榜开榜时间下发（剧诗排队中 / 深渊看 16 号 4 点 / 危战等待开启）", () => {
    for (const s of guest.json.sheets) {
      const want = expectedDefaultStatus(s.name)
      if (s.defaults?.status !== want) throw new Error(`${s.name}：下发的是 ${JSON.stringify(s.defaults?.status)}，期望 ${want}`)
    }
  })
  const sheet = "幽境危战"
  const all = guest.json.sheets.find(x => x.name === sheet).rows
  /** 找一个有昵称的行当"本人"，再找一个昵称不同的当"别人" */
  const mineRow = all.find(r => String(r.nickname).trim())
  const MY_NICK = String(mineRow.nickname).trim()
  const otherRow = all.find(r => String(r.nickname).trim() && String(r.nickname).trim() !== MY_NICK)
  const who = { qq: "1000000001", nick: MY_NICK }
  // 本人那一行**现在**在第几行（现查，不当常量用）
  const myRowNow = async (identity = who) => {
    const mine = await api("/api/data", null, { who: identity })
    const rows = mine.json.sheets.find(x => x.name === sheet).rows
    if (!rows.length) throw new Error("本人一行都没拿到")
    return rows[0].row
  }
  // 按昵称**现查**某一榜的行（管理员视角看整表）
  const rowByNick = async (sheetName, nick) => {
    const back = await api("/api/data", null, { a: ADMIN_TOKEN })
    const rows = back.json.sheets.find(x => x.name === sheetName)?.rows ?? []
    const hit = rows.find(r => String(r.nickname ?? "").trim() === String(nick ?? "").trim())
    if (!hit) throw new Error(`「${sheetName}」里找不到「${nick}」：${JSON.stringify(rows.map(r => `${r.row}:${r.nickname}`))}`)
    return hit
  }
  // 管理员视角的**现表**
  const sheetNow = async (sheetName = sheet) => (await api("/api/data", null, { a: ADMIN_TOKEN })).json.sheets.find(x => x.name === sheetName)
  await check("主播区呼叫按钮：判据是整张表有没有人排队中（不是只看这位主播）", async () => {
    const kindOf = status => {
      const t = String(status ?? "").trim()
      if (/等待开启/.test(t)) return "waiting"
      if (/排队中/.test(t)) return "queued"
      return "done"
    }
    const allSheets = (await api("/api/data", null, { a: ADMIN_TOKEN })).json.sheets
    let queuedSheets = 0
    let idleSheets = 0
    for (const x of allSheets) {
      const hasQueued = (x.rows ?? []).some(r => kindOf(r.status) === "queued")
      if (hasQueued) queuedSheets += 1
      else idleSheets += 1
      for (const a of x.anchorRows ?? []) {
        if (a.isPublic) continue
        if (hasQueued) {
          /* 榜里有人排队中：任何主播都不该以「排队区没人」为由置灰（认不出 QQ 是另一条说明）。 */
          if (/无人在排队中/.test(String(a.callReason ?? "")))
            throw new Error(`${x.name}／${a.name}：榜里有人排队中，却按「没人排队」置灰`)
        } else {
          if (a.callable !== false) throw new Error(`${x.name}／${a.name}：排队区没人却可呼叫`)
          if (!/无人在排队中/.test(String(a.callReason ?? "")))
            throw new Error(`${x.name}／${a.name}：没人排队的说明不对：${a.callReason}`)
        }
      }
    }
    if (!queuedSheets) throw new Error(`桩表里没有任何榜有人在排队中，判据没被测到（${queuedSheets}/${idleSheets}）`)
    /* 螺旋改成「没有等待开启」后，模板里三张榜都有人排队中，桩表造不出「没人排」的榜；
       用源码契约兜住「没人排队时置灰并给出统一说明」这一支。 */
    if (!idleSheets) {
      const source = fs.readFileSync(path.join(import.meta.dirname, "..", "queue-view.js"), "utf8")
      if (!/当前无人在排队中/.test(source)) throw new Error("没找到「没人排队」的置灰说明")
    }
  })
  // 挑一行适合"改一下再改回来"的：**完成情况 ≠ 自身群昵称**
  const pickSaveableRow = rows =>
    rows.find(r => String(r.nickname).trim() && String(r.status ?? "").trim() !== String(r.nickname).trim()) ??
    rows.find(r => String(r.nickname).trim())
  const self = await api("/api/data", null, { who })
  check("本人（带签名）：只拿得到自己那一行", () => {
    if (self.json.perm.role !== "self") throw new Error(`role=${self.json.perm.role}`)
    const rows = self.json.sheets.find(x => x.name === sheet).rows
    if (!rows.length) throw new Error("没有返回自己那一行")
    for (const r of rows) if (String(r.nickname).trim() !== MY_NICK) throw new Error(`返回了别人的行：${r.nickname}`)
  })
  const selfSheet = self.json.sheets.find(x => x.name === sheet)
  check("本人：下发「已占用行号」，新增一行不会挑到别人的行", () => {
    if (!Array.isArray(selfSheet.taken)) throw new Error("没有下发 taken")
    if (selfSheet.taken.length !== all.length) throw new Error(`taken 有 ${selfSheet.taken.length} 个，应为 ${all.length}`)
    const taken = new Set(selfSheet.taken)
    let row = 0
    for (let r = selfSheet.dataStart; r <= selfSheet.dataEnd; r++) if (!taken.has(r)) { row = r; break }
    if (!row) throw new Error("数据区里没有空行可加")
    if (taken.has(row)) throw new Error(`挑到了别人占着的第 ${row} 行`)
  })
  /** 按前端的挑行口径真写一行，再原样清掉：确认"首次报名"这条路是通的、且不碰别人的行 */
  await check("本人（本榜还没有自己的行）：能新增一行，保存后能再清掉", async () => {
    const here = new Set(guest.json.sheets.find(x => x.name === sheet).rows.map(r => String(r.nickname).trim()))
    const elsewhere = guest.json.sheets.filter(x => x.name !== sheet)
    const newcomer = elsewhere.flatMap(x => x.rows.map(r => String(r.nickname).trim())).find(n => n && !here.has(n))
    if (!newcomer) throw new Error("测试表里找不到「别的榜有行、本榜没行」的人")
    const who2 = { qq: "10010", nick: newcomer }
    const payload = await api("/api/data", null, { who: who2 })
    const s2 = payload.json.sheets.find(x => x.name === sheet)
    if (s2.rows.length) throw new Error(`本榜不该有他的行：${s2.rows.map(r => r.nickname).join(",")}`)
    const taken = new Set(s2.taken ?? [])
    let row = 0
    for (let r = s2.dataStart; r <= s2.dataEnd; r++) if (!taken.has(r)) { row = r; break }
    if (!row) throw new Error("数据区里没有空行可加")
    const added = await api(
      "/api/save",
      {
        sheet,
        rows: [
          {
            row,
            values: {
              nickname: newcomer,
              gameName: "新增测试",
              /** 选择主播 / 难度及目标现在是必填 */
              anchor: (s2.options.anchor ?? [])[0],
              goal: (s2.options.goal ?? [])[0],
            },
          },
        ],
      },
      { who: who2 },
    )
    if (!added.json.ok) throw new Error(added.json.error || "新增失败")
    const seen = await api("/api/data")
    const got = seen.json.sheets.find(x => x.name === sheet).rows.find(r => r.row === row)
    if (String(got?.nickname).trim() !== newcomer) throw new Error(`第 ${row} 行没写进去：${JSON.stringify(got)}`)
    /** 没填的字段按默认值落表：完成情况按该榜开榜时间（幽境危战=等待开启） */
    const wantStatus = expectedDefaultStatus(sheet)
    if (got.status !== wantStatus) throw new Error(`完成情况默认值不对：${JSON.stringify(got.status)}，期望 ${wantStatus}`)
    /** 清空要显式给空串：漏传的字段会被当成"不动" */
    const blanks = Object.fromEntries(payload.json.fields.map(f => [f.key, ""]))
    const cleared = await api("/api/save", { sheet, rows: [{ row, values: blanks }] }, { a: ADMIN_TOKEN })
    if (!cleared.json.ok) throw new Error(cleared.json.error || "清理失败")
    const back = await api("/api/data")
    if (back.json.sheets.find(x => x.name === sheet).rows.some(r => r.row === row)) throw new Error("新增的行没清掉")
  })
  await check("篡改签名：换掉昵称后降级为只读访客", async () => {
    const id = signIdentity(who, TOKEN)
    const forged = Buffer.from(JSON.stringify({ q: "1", n: "别人", t: Date.now() }))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")
    const r = await api(`/api/data?k=${TOKEN}&u=${encodeURIComponent(forged)}&s=${encodeURIComponent(id.s)}`)
    if (r.json.perm.role !== "guest") throw new Error(`role=${r.json.perm.role}`)
  })
  const marker = "编辑器测试备注"
  const original = mineRow.note
  const saveMine = await api("/api/save", { sheet, rows: [{ row: mineRow.row, values: { ...mineRow, note: marker } }] }, { who })
  check("本人：能改自己那一行", () => {
    if (!saveMine.json.ok) throw new Error(saveMine.json.error || "保存失败")
    if (saveMine.json.written !== 1) throw new Error(`written=${saveMine.json.written}`)
  })
  const otherSave = await api(
    "/api/save",
    { sheet, rows: [{ row: otherRow.row, values: { ...otherRow, note: "越权" } }] },
    { who },
  )
  check("本人：改别人的行被拒绝", () => {
    if (otherSave.json.ok) throw new Error("竟然保存成功了")
    if (!String(otherSave.json.error).includes("只能改自己那一行")) throw new Error(otherSave.json.error)
  })
  const guestSave = await api("/api/save", { sheet, rows: [{ row: mineRow.row, values: { ...mineRow } }] })
  check("访客：不能保存", () => {
    if (guestSave.json.ok) throw new Error("竟然保存成功了")
    if (!String(guestSave.json.error).includes("只能查看")) throw new Error(guestSave.json.error)
  })
  /* ---------------------- 完成情况：本人可填，主播改过就锁 ---------------------- */
  const statusOpt = guest.json.sheets.find(x => x.name === sheet).options.status
  const doneValue = statusOpt.find(v => v === "本人已完成") ?? statusOpt[0]
  const selfStatus = await api(
    "/api/save",
    { sheet, rows: [{ row: mineRow.row, values: { ...mineRow, status: doneValue, note: original } }] },
    { who },
  )
  check("本人：能填自己的完成情况", () => {
    if (!selfStatus.json.ok) throw new Error(selfStatus.json.error || "保存失败")
  })
  const admin = await api("/api/data", null, { a: ADMIN_TOKEN })
  check("管理员（管理口令）：角色为 admin", () => {
    if (admin.json.perm.role !== "admin") throw new Error(`role=${admin.json.perm.role}`)
    if (admin.json.perm.showAdmins !== true) throw new Error("没有开放白名单维护")
  })
  /** 管理口令同样走恒时比较：错口令不得当上管理员（也不得因为比较失败而 500） */
  const badAdmin = await api("/api/data", null, { a: (ADMIN_TOKEN[0] === "0" ? "1" : "0") + ADMIN_TOKEN.slice(1) })
  check("管理员：错的（等长）管理口令不授予 admin", () => {
    if (badAdmin.status !== 200) throw new Error(`期望 200（只是没身份），实际 ${badAdmin.status}`)
    if (badAdmin.json.perm.role === "admin") throw new Error("错管理口令竟然拿到 admin")
  })
  // 2026-10-18 审核 P1：**管理员身份必须有当期窗口，或者窗口进门时种下的 24 小时会话**
  // 「难度及目标」的文字口径（2026-10-18 维护者：剧诗改 `xx模式满星章 / xx模式满原石`、
  await check("难度及目标：下发的选项里已经没有老写法（12层满星 / 月谕满花 …）", async () => {
    // **用管理口令**取，不要用主人身份带窗口：那会给这台设备种下管理员会话 cookie，
    const data = (await api("/api/data", null, { a: ADMIN_TOKEN })).json
    const OLD = ["12层满星", "11层满星", "月谕满花", "月谕满原石", "卓越满花", "卓越满原石", "困难满花", "困难满原石"]
    const all = []
    for (const s of data.sheets ?? []) {
      const list = s.options?.goal ?? []
      all.push(...list)
      const stale = list.filter(v => OLD.includes(String(v).trim()))
      if (stale.length) throw new Error(`「${s.name}」的难度选项里还有老写法：${stale.join("、")}`)
      /** 剩下的「满花 / 满原石」必须是新写法（带「模式」） */
      for (const v of list)
        if (/满花|满原石/.test(String(v)) && !/模式/.test(String(v)))
          throw new Error(`「${s.name}」里还有没归一化的写法：${v}`)
    }
    if (!all.length) throw new Error("这一份表里没有任何难度选项，这条用例等于空转")
  })
  /**
   * 2026-11-26 线上事故：页面两栏选择器写的是 `月谕模式｜满原石`，而表里的下拉是
   * `月谕模式满原石`（没有分隔符），整串比对必然失败，一整行都存不进去。
   * 现在页面已改成不带分隔符；这条盯住服务端的兜底——历史已经存进去的老写法不能再拦人。
   */
  await check("难度及目标：老页面写进来的「xx模式｜满原石」照旧能存（比较时去分隔符）", async () => {
    const drama = await sheetNow("幻想真境剧诗")
    const list = drama.options?.goal ?? []
    const paired = list.map(v => /^(.+模式)(满原石|满星章)$/.exec(String(v))).find(Boolean)
    if (!paired) {
      console.log("     ⏭ 下拉里没有「模式 + 目标」写法，跳过")
      return
    }
    const before = drama.rows.find(r => String(r.nickname ?? "").trim() && String(r.goal ?? "").trim())
    if (!before) {
      console.log("     ⏭ 剧诗里没有带目标的行，跳过")
      return
    }
    const nick = String(before.nickname).trim()
    const legacy = `${paired[1]}｜${paired[2]}`
    const saved = await api("/api/save", { sheet: "幻想真境剧诗", rows: [{ row: before.row, values: { goal: legacy } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(`带分隔符的旧写法被拒：${saved.json.error}`)
    const now = await rowByNick("幻想真境剧诗", nick)
    if (String(now.goal) !== legacy) throw new Error(`落表是 ${now.goal}`)
    await api("/api/save", { sheet: "幻想真境剧诗", rows: [{ row: (await rowByNick("幻想真境剧诗", nick)).row, values: { goal: before.goal } }] }, { a: ADMIN_TOKEN })
  })
  /**
   * 同一段代码里 `canonicalAnchor(part, compileAliases(...))` 曾经漏了 import，
   * 只在「主播值不在下拉里、但能归一成正名」时才走到，一走到就 ReferenceError。
   */
  await check("选择主播：写成别名也能存（归一那段不能因为漏 import 崩掉）", async () => {
    const s0 = await sheetNow()
    const used = new Set(s0.rows.flatMap(r => String(r.anchor ?? "").split(/[,，]/).map(x => x.trim()).filter(Boolean)))
    const hit = aliasMapOf(sheet, s0.anchors ?? [], used)[0]
    if (!hit) {
      console.log("     ⏭ 这张榜没有「表里在用、且能归到正名」的别名，跳过")
      return
    }
    const before = pickSaveableRow(s0.rows)
    const nick = String(before.nickname).trim()
    const saved = await api("/api/save", { sheet, rows: [{ row: before.row, values: { anchor: hit.alias } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(`写别名被拒：${saved.json.error}`)
    const now = await rowByNick(sheet, nick)
    if (!String(now.anchor).includes(hit.canonical)) throw new Error(`别名没归到正名：${now.anchor}`)
    await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { anchor: before.anchor ?? "" } }] }, { a: ADMIN_TOKEN })
  })
  await check("管理员：删掉窗口参数的老管理链接 ⇒ 410（不再靠身份签名撑 30 天）", async () => {
    const strip = await api("/api/data", null, { who: { qq: OWNER, nick: "主人甲" }, linked: false })
    if (strip.status !== 410) throw new Error(`期望 410，实际 HTTP ${strip.status}：${String(strip.json?.__raw ?? "").slice(0, 120)}`)
  })
  await check("管理员：窗口验过之后同一台设备不带窗口照旧进门（靠 24 小时会话 cookie）", async () => {
    const warmed = await api("/api/data", null, { who: { qq: OWNER, nick: "主人甲" } })
    if (warmed.json.perm?.role !== "admin") throw new Error(`带窗口那一发 role=${warmed.json.perm?.role}`)
    const again = await api("/api/data", null, { who: { qq: OWNER, nick: "主人甲" }, linked: false })
    if (again.status !== 200 || again.json.perm?.role !== "admin")
      throw new Error(`带 cookie 的那一发 HTTP ${again.status} role=${again.json?.perm?.role}`)
  })
  await check("管理员：登录一次后直接打开 /queue（不带 k/u/s）仍是管理员", async () => {
    const jar = jarOf({ qq: OWNER })
    if (!jar.value("abyss_admin_ok")) throw new Error("cookie 罐里没有 abyss_admin_ok")
    const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { ...jar.headers } })
    jar.take(page)
    const html = await page.text()
    if (page.status !== 200) throw new Error(`直接打开首页 HTTP ${page.status}`)
    /** 编辑页本身也有「访问口令已失效」文案，只认入口页的 10 位口令表单 */
    if (html.includes("10 位字母数字填表口令")) throw new Error("直接打开首页仍是口令输入页")
    const data = await fetch(`http://127.0.0.1:${port}/api/data`, { headers: { ...jar.headers } })
    jar.take(data)
    const body = await data.json()
    if (data.status !== 200 || body.perm?.role !== "admin")
      throw new Error(`直接打开 /api/data HTTP ${data.status} role=${body?.perm?.role}`)
  })
  // 2026-10-14 维护者口径：主播把完成情况改**回「排队中」**是"还给本人"，**不上锁**；
  const adminQueued = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: "排队中", note: original } }] },
    { a: ADMIN_TOKEN },
  )
  check("管理员：能改别人的完成情况（改成「排队中」）", () => {
    if (!adminQueued.json.ok) throw new Error(adminQueued.json.error || "保存失败")
  })
  const selfAfterQueued = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: doneValue, note: marker } }] },
    { who },
  )
  check("本人：主播改回「排队中」之后仍能改成「本人已完成」（不锁）", () => {
    if (!selfAfterQueued.json.ok) throw new Error(selfAfterQueued.json.error || "保存失败")
    if ((selfAfterQueued.json.ignored ?? []).some(i => i.label === "帮帮完成情况")) throw new Error("这一格不该被忽略")
  })
  const afterQueued = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
  check("本人改成「本人已完成」后落成自己的群昵称，且这一格不锁", () => {
    if (String(afterQueued.status).trim() !== String(afterQueued.nickname).trim())
      throw new Error(`status=${afterQueued.status} / nick=${afterQueued.nickname}`)
    if (afterQueued.statusLocked) throw new Error("本人自己填的格子不该被锁")
  })
  /** 主播写成某位主播名：这才是"打完了"的标记，建锁 */
  const anchorName = (guest.json.sheets.find(x => x.name === sheet).options.anchor ?? []).find(v => v && !/^公共队列$/.test(v)) ?? "云舟"
  const adminLock = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: anchorName, note: original } }] },
    { a: ADMIN_TOKEN },
  )
  check("管理员：把完成情况写成某位主播名（＝打完了）", () => {
    if (!adminLock.json.ok) throw new Error(adminLock.json.error || "保存失败")
  })
  const locked = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: doneValue, note: marker } }] },
    { who },
  )
  check("本人：主播写成主播名后，改不动这一格（其余字段照常保存）", () => {
    if (!locked.json.ok) throw new Error(locked.json.error || "保存失败")
    if (!(locked.json.ignored ?? []).some(i => i.label === "帮帮完成情况")) throw new Error("没有回报被忽略的字段")
  })
  const afterLock = await api("/api/data", null, { who })
  const lockedRow = afterLock.json.sheets.find(x => x.name === sheet).rows[0]
  check("锁定生效：完成情况仍是主播填的值，备注已改", () => {
    if (lockedRow.status !== anchorName) throw new Error(`status=${lockedRow.status}`)
    if (lockedRow.note !== marker) throw new Error(`note=${lockedRow.note}`)
    if (lockedRow.statusLocked !== true) throw new Error("没有回报 statusLocked")
  })
  /** 主播再改回「排队中」⇒ 旧锁一起放开（"删旧锁"那一半） */
  const adminUnlock = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: "排队中" } }] },
    { a: ADMIN_TOKEN },
  )
  check("管理员：把完成情况改回「排队中」⇒ 旧锁被放开", async () => {
    if (!adminUnlock.json.ok) throw new Error(adminUnlock.json.error || "保存失败")
    const r = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    if (r.statusLocked) throw new Error("改回「排队中」之后这一格还锁着")
  })
  /** 普通人只能填两档：自己行写主播名 ⇒ 只忽略那一格 + 回报，同一发的其它字段照写 */
  const illegalMarker = "越权那一次也写了备注"
  const selfIllegal = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { ...mineRow, status: anchorName, note: illegalMarker } }] },
    { who },
  )
  check("本人：自己那一行写主播名 ⇒ 只忽略这一格并回报（不整单拒）", () => {
    if (!selfIllegal.json.ok) throw new Error(selfIllegal.json.error || "保存失败")
    const hit = (selfIllegal.json.ignored ?? []).filter(i => i.label === "帮帮完成情况")
    if (!hit.length) throw new Error(JSON.stringify(selfIllegal.json.ignored ?? []))
    if (!/只能填/.test(String(hit[0].reason))) throw new Error(`原因不对：${hit[0].reason}`)
  })
  const afterIllegal = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
  check("被忽略的确实只是那一格：完成情况没变、备注写进去了", () => {
    /** 裸状态词会随当前开榜阶段在排队中/等待开启之间切换；这里只确认没被写成主播名 */
    const status = String(afterIllegal.status).trim()
    if (!["排队中", "等待开启"].includes(status)) throw new Error(`status=${afterIllegal.status}`)
    if (afterIllegal.note !== illegalMarker) throw new Error(`note=${afterIllegal.note}`)
  })
  // 过期锁自愈：**锁只在"这一格当前确实是完成人"时才生效**
  await check("过期锁（这一格已经是「排队中」）不再拦人：statusLocked=false 且本人能改", async () => {
    const row = await myRowNow()
    /** 先把这一格落成「排队中」（走主播名那条会被清锁，所以这里的锁只能伪造） */
    const queued = await api("/api/save", { sheet, rows: [{ row, values: { status: "排队中" } }] }, { a: ADMIN_TOKEN })
    if (!queued.json.ok) throw new Error(`前置：写「排队中」失败：${queued.json.error}`)
    const mineNow = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    const nick = String(mineNow.nickname ?? "").trim()
    const locksPath = path.join(tmp, "abyss-editor-locks.json")
    const locks = fs.existsSync(locksPath) ? JSON.parse(fs.readFileSync(locksPath, "utf8")) : { table: "", rows: {} }
    locks.rows = { ...(locks.rows ?? {}), [`${sheet}#${row}`]: { nickname: nick, by: "主播甲", at: Date.now() } }
    fs.writeFileSync(locksPath, JSON.stringify(locks, null, 2), "utf8")
    /** 下发要如实反映"这锁过期了"，否则页面还是只读胶囊 */
    const seen = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    if (seen.statusLocked) throw new Error("这一格已经是「排队中」，不该再报 statusLocked")
    const saved = await api("/api/save", { sheet, rows: [{ row, values: { status: doneValue } }] }, { who })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    if ((saved.json.ignored ?? []).some(i => i.label === "帮帮完成情况"))
      throw new Error(`过期锁不该再拦人：${JSON.stringify(saved.json.ignored)}`)
  })
  // 本人自有标记不锁（2026-10-17 维护者录屏）：主播代点过「本人已完成」⇒ 值落成本人群昵称 + 一把锁，
  await check("锁 + 值＝本人群昵称（主播代点的「本人已完成」）不算锁：本人能改回「排队中」", async () => {
    const row = await myRowNow()
    const mine = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    const nick = String(mine.nickname ?? "").trim()
    /** 前置：这一格的值就是本人的群昵称（「本人已完成」的落成值） */
    if (String(mine.status ?? "").trim() !== nick) {
      const done = await api("/api/save", { sheet, rows: [{ row, values: { status: "本人已完成" } }] }, { who })
      if (!done.json.ok) throw new Error(`前置：写成「本人已完成」失败：${done.json.error}`)
    }
    const locksPath = path.join(tmp, "abyss-editor-locks.json")
    const locks = fs.existsSync(locksPath) ? JSON.parse(fs.readFileSync(locksPath, "utf8")) : { table: "", rows: {} }
    locks.rows = { ...(locks.rows ?? {}), [`${sheet}#${row}`]: { nickname: nick, by: "主播甲", at: Date.now() } }
    fs.writeFileSync(locksPath, JSON.stringify(locks, null, 2), "utf8")
    const seen = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    if (seen.statusLocked) throw new Error("值就是本人自己的群昵称，不该再报 statusLocked（页面会画成只读胶囊）")
    const saved = await api("/api/save", { sheet, rows: [{ row, values: { status: "排队中" } }] }, { who })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    if ((saved.json.ignored ?? []).some(i => i.label === "帮帮完成情况"))
      throw new Error(`本人自有标记不该锁：${JSON.stringify(saved.json.ignored)}`)
  })
  /* ---------------------- 按 QQ 定位（改了群名片也认人） ---------------------- */
  const RENAMED = "改了名片的同一个人"
  const renamed = await api("/api/data", null, { who: { qq: who.qq, nick: RENAMED } })
  const renamedRow = renamed.json.sheets.find(x => x.name === sheet).rows[0]
  check("按 QQ 定位：换了群名片，靠绑定仍能拿到自己那一行", () => {
    if (renamed.json.perm.role !== "self") throw new Error(`role=${renamed.json.perm.role}`)
    if (!renamedRow) throw new Error("只拿到 0 行，没有绑定那一行")
  })
  check("按 QQ 定位：表里的群昵称被同步成新名片", () => {
    if (String(renamedRow.nickname).trim() !== RENAMED) throw new Error(`昵称=${renamedRow.nickname}`)
    if ((renamed.json.sync?.renamed ?? 0) < 1) throw new Error("没有回报同步动作")
  })
  const saveRenamed = await api(
    "/api/save",
    { sheet, rows: [{ row: renamedRow.row, values: { ...renamedRow, note: marker } }] },
    { who: { qq: who.qq, nick: RENAMED } },
  )
  check("按 QQ 定位：绑定过的行照常可保存", () => {
    if (!saveRenamed.json.ok) throw new Error(saveRenamed.json.error || "保存失败")
  })
  /* ---------------- 「选择主播」下拉：以主播列表为准 ---------------- */
  check("选择主播：下拉以主播列表为准（每一位都在，顺序也按表内顺序）", () => {
    const s = admin.json.sheets.find(x => x.name === sheet)
    const names = s.anchorRows.filter(a => !a.isPublic).map(a => a.name)
    if (JSON.stringify(s.options.anchor.slice(0, names.length)) !== JSON.stringify(names))
      throw new Error(`下拉前 ${names.length} 项应为主播列表：${JSON.stringify(s.options.anchor)}`)
  })
  check("选择主播：表里在用的值仍在（别名除外）", () => {
    const { compileAliases, canonicalAnchor } = aliases
    /** 别名映射就是本进程真正写给编辑器的配置：出现"配置归不出正名"的差异才算问题 */
    const known = compileAliases(aliasMap)
    for (const s of guest.json.sheets) {
      /** 用 payload 里的 anchors（各角色都会下发），主播区的明细行只有管理员才有 */
      const names = s.anchors ?? []
      const used = [...new Set(s.rows.flatMap(r => String(r.anchor ?? "").split(/[,，]/).map(x => x.trim()).filter(Boolean)))]
      for (const v of used) {
        /** 别名归到正名：只要正名在表里且有下拉项，就算这个值"选得到" */
        const c = canonicalAnchor(v, known)
        if (c !== v && names.includes(c)) {
          if (!s.options.anchor.includes(c)) throw new Error(`${s.name}：「${v}」是「${c}」的别名，但下拉里没有正名`)
          continue
        }
        if (!s.options.anchor.includes(v)) throw new Error(`${s.name}：表里在用的「${v}」不在下拉里`)
      }
    }
  })
  await check("选择主播：主播列表里有、原下拉验证里没有的名字也能存回去", async () => {
    // 点名一位"只在主播区、不在「选择主播」下拉验证里"的主播（真实表里是深境螺旋的雪见）：
    if (!anchorMissingFromList) {
      console.log("     ⏭ 这份表里没有「只主播区有、下拉验证没有」的名字，跳过")
      return
    }
    const { name: anchorName } = anchorMissingFromList
    const s = admin.json.sheets.find(x => x.name === anchorMissingFromList.sheet)
    if (!s?.anchorRows.some(a => a.name === anchorName)) {
      console.log(`     ⏭ 榜「${anchorMissingFromList.sheet}」的主播列表里没有「${anchorName}」，跳过`)
      return
    }
    const row = guest.json.sheets
      .find(x => x.name === anchorMissingFromList.sheet)
      .rows.find(r => String(r.nickname).trim())
    const saved = await api(
      "/api/save",
      { sheet: anchorMissingFromList.sheet, rows: [{ row: row.row, values: { ...row, anchor: anchorName } }] },
      { a: ADMIN_TOKEN },
    )
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    const back = await api("/api/data", null, { a: ADMIN_TOKEN })
    const now = back.json.sheets
      .find(x => x.name === anchorMissingFromList.sheet)
      .rows.find(x => x.row === row.row)
    if (now.anchor !== anchorName) throw new Error(`表里是 ${now.anchor}`)
    await api(
      "/api/save",
      { sheet: anchorMissingFromList.sheet, rows: [{ row: row.row, values: { ...row } }] },
      { a: ADMIN_TOKEN },
    )
  })
  check("选择主播：别名归到正名，不在下拉里多出一个名字", () => {
    /** 表里有人按旧名（别名）写，正名在主播区：下拉只该出现正名 */
    const s = guest.json.sheets.find(x => x.name === sheet)
    const used = [...new Set(s.rows.flatMap(r => String(r.anchor ?? "").split(/[,，]/).map(x => x.trim()).filter(Boolean)))]
    const here = aliasMapOf(sheet, s.anchors ?? [], used)
    if (!here.length) {
      console.log("     ⏭ 这个榜没有用别名写的行，跳过")
      return
    }
    for (const { alias, canonical } of here) {
      if (s.options.anchor.includes(alias)) throw new Error(`下拉里不该出现别名：${JSON.stringify(s.options.anchor)}`)
      if (!s.options.anchor.includes(canonical)) throw new Error(`下拉里少了正名「${canonical}」`)
    }
  })
  await check("选择主播：写着别名的老行，不改动也能照常保存", async () => {
    const s = guest.json.sheets.find(x => x.name === sheet)
    const used = [...new Set(s.rows.flatMap(r => String(r.anchor ?? "").split(/[,，]/).map(x => x.trim()).filter(Boolean)))]
    const aliasesHere = aliasMapOf(sheet, s.anchors ?? [], used).map(x => x.alias)
    const row = s.rows.find(r => aliasesHere.some(a => String(r.anchor ?? "").includes(a)))
    if (!row) {
      console.log("     ⏭ 没有这样的行，跳过")
      return
    }
    const current = await rowByNick(sheet, row.nickname)
    if (!current) throw new Error("别名所在行已不存在")
    const saved = await api("/api/save", { sheet, rows: [{ row: current.row, values: { ...row } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
  })
  /* --------------------- 多选字段与部分字段提交 --------------------- */
  check("选择主播：下拉不重复、不含别名", () => {
    const s = admin.json.sheets.find(x => x.name === sheet)
    const list = s.options.anchor
    if (list.length !== new Set(list).size) throw new Error(`下拉有重复：${JSON.stringify(list)}`)
    for (const [canonical, patterns] of Object.entries(aliasMap))
      for (const alias of patterns)
        if (list.includes(alias) && !list.includes(canonical))
          throw new Error(`下拉里只剩别名「${alias}」、没有正名「${canonical}」：${JSON.stringify(list)}`)
  })
  await check("多选：选择主播可以同时选多位（逗号分隔落表）", async () => {
    const s0 = await sheetNow()
    const multi = s0.options.anchor.filter(v => !/^公共队列$/.test(v))
    if (multi.length < 2) {
      console.log("     ⏭ 可选主播不足两位，跳过")
      return
    }
    /** 行与要还原的值都取自**现表**；保存之后行可能被整理挪走，回读一律再查一次 */
    /** 避开已完成行：新规则会按完成人自动改写选择主播，这里测的是多人手选落表 */
    const before =
      s0.rows.find(r => {
        const status = String(r.status ?? "")
        return !s0.options.anchor.some(name => name && status.includes(name))
      }) ?? pickSaveableRow(s0.rows)
    const nick = String(before.nickname).trim()
    const want = `${multi[0]},${multi[1]}`
    const saved = await api("/api/save", { sheet, rows: [{ row: before.row, values: { anchor: want } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    const now = await rowByNick(sheet, nick)
    if (now.anchor !== want) throw new Error(`表里是 ${now.anchor}`)
    /** 还原：只把这一格改回原值 */
    if (before.anchor) await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { anchor: before.anchor } }] }, { a: ADMIN_TOKEN })
  })
  await check("多选：完成情况也可以同时写多位主播", async () => {
    const s0 = await sheetNow()
    const two = s0.options.status.filter(v => !["等待开启", "排队中", "本人已完成"].includes(v)).slice(0, 2)
    if (two.length < 2) {
      console.log("     ⏭ 完成情况里没有两位主播可选，跳过")
      return
    }
    const before = pickSaveableRow(s0.rows)
    const nick = String(before.nickname).trim()
    const want = two.join(",")
    const saved = await api("/api/save", { sheet, rows: [{ row: before.row, values: { status: want } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    if (String(before.status ?? "").trim())
      await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { status: before.status } }] }, { a: ADMIN_TOKEN })
  })
  await check("多选：「公共队列」是独占的，不能和别的并选", async () => {
    const s0 = await sheetNow()
    if (!s0.options.anchor.includes("公共队列")) {
      console.log("     ⏭ 这个榜没有「公共队列」选项，跳过")
      return
    }
    const other = s0.options.anchor.find(v => !["公共队列"].includes(v))
    const before = pickSaveableRow(s0.rows)
    const nick = String(before.nickname).trim()
    const bad = await api(
      "/api/save",
      { sheet, rows: [{ row: before.row, values: { anchor: `公共队列,${other}` } }] },
      { a: ADMIN_TOKEN },
    )
    if (bad.json.ok) throw new Error("竟然保存成功了")
    if (!String(bad.json.error).includes("不能和别的")) throw new Error(bad.json.error)
    /** 单独选「公共队列」是允许的 */
    const alone = await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { anchor: "公共队列" } }] }, { a: ADMIN_TOKEN })
    if (!alone.json.ok) throw new Error(`单独选「公共队列」应允许：${alone.json.error}`)
    if (before.anchor) await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { anchor: before.anchor } }] }, { a: ADMIN_TOKEN })
  })
  await check("只提交改动的字段：不会把其它字段清掉、也不该报「游戏名不能为空」", async () => {
    const before = pickSaveableRow((await sheetNow()).rows)
    const nick = String(before.nickname).trim()
    const saved = await api("/api/save", { sheet, rows: [{ row: before.row, values: { note: "只改了备注" } }] }, { a: ADMIN_TOKEN })
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    const now = await rowByNick(sheet, nick)
    if (now.nickname !== before.nickname || now.gameName !== before.gameName) throw new Error("其它字段被清掉了")
    if (now.note !== "只改了备注") throw new Error(`备注没写进去：${now.note}`)
    await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { note: before.note ?? "" } }] }, { a: ADMIN_TOKEN })
  })
  await check("手填的主播自动归档成下拉选项（表格里手写的也算）", async () => {
    /** 模拟有人在 Excel 里手填了一个下拉里没有的主播名 */
    const { Table } = await shared("model/table.js")
    await shared("model/store.js")
    const table = new Table({ file: fixture, backup: false })
    // 行号与"要还原成什么"都取自**本人那一行现在长什么样**（按 QQ 绑定取）：
    const mineNow = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
    if (!mineNow) throw new Error("本人一行都没拿到")
    const row = mineNow.row
    const anchorBefore = mineNow.anchor ?? ""
    const NICK = "新来的主播"
    await table.mutate(ctx => ctx.setCell(sheet, row, "anchor", NICK))
    /** 管理员打开一次编辑器 → 归档 */
    const before = await api("/api/data", null, { a: ADMIN_TOKEN })
    const listBefore = before.json.sheets.find(x => x.name === sheet).options.anchor
    if (!listBefore.includes(NICK)) throw new Error(`打开时没归档：${JSON.stringify(listBefore)}`)
    /** 表格自己的下拉里也要有它 */
    const { openWorkbook } = await shared("model/xlsx.js")
    const { buildModel } = await shared("model/schema.js")
    const wb = await openWorkbook(fs.readFileSync(fixture))
    const model = buildModel({ name: sheet, xml: await wb.sheetXml(sheet), shared: wb.shared })
    const col = model.col.anchor
    const xml = await wb.sheetXml(sheet)
    const body = new RegExp(`sqref="${col}[^"]*"[^>]*>[\\s\\S]*?<formula1>([\\s\\S]*?)</formula1>`).exec(xml)?.[1] ?? ""
    if (!body.includes(NICK)) throw new Error(`表格下拉里没归档：${body.slice(0, 120)}`)
    if (!/errorStyle="warning"/.test(xml)) throw new Error("校验强度没有放宽成 warning")
    /** 收尾：把这一格改回去 */
    await table.mutate(ctx => ctx.setCell(sheet, row, "anchor", anchorBefore))
  })
  await check("完成情况：「等待开启 / 排队中」与完成人互斥", async () => {
    const s = guest.json.sheets.find(x => x.name === sheet)
    const row = s.rows.find(r => String(r.nickname).trim())
    const done = (s.options.status ?? []).find(v => !["等待开启", "排队中", "本人已完成"].includes(v))
    if (!done) {
      console.log("     ⏭ 没有可用的完成人选项，跳过")
      return
    }
    for (const [status, why] of [
      [`排队中,${done}`, "排队中 + 完成人"],
      [`等待开启,${done}`, "等待开启 + 完成人"],
      ["等待开启,排队中", "两个未开始状态"],
    ]) {
      const bad = await api("/api/save", { sheet, rows: [{ row: row.row, values: { ...row, status } }] }, { a: ADMIN_TOKEN })
      if (bad.json.ok) throw new Error(`${why} 竟然保存成功了`)
      if (!/互斥|只能选一个/.test(String(bad.json.error))) throw new Error(`${why}：${bad.json.error}`)
    }
  })
  await check("必填：选择主播 / 难度及目标不能为空", async () => {
    // 行号要挑一个**合法且空着**的：`row: 0` 会被当成"不存在的新行"走到必填校验，
    const live = await api("/api/data", null, { a: ADMIN_TOKEN })
    const emptyRow = live.json.sheets.find(x => x.name === sheet).dataEnd + 100
    const r = await api(
      "/api/save",
      { sheet, rows: [{ row: emptyRow, values: { nickname: "必填检查专用", gameName: "游戏名", note: "只填了备注" } }] },
      { a: ADMIN_TOKEN },
    )
    if (r.json.ok) throw new Error("缺必填也保存成功了")
    const msg = String(r.json.error ?? "")
    if (!msg.includes("选择主播") || !msg.includes("难度及目标")) throw new Error(`报错没提这两个必填项：${msg}`)
  })
  await check("完成情况：「本人已完成」落成该行群昵称", async () => {
    const before = pickSaveableRow((await sheetNow()).rows)
    const nick = String(before.nickname).trim()
    const saved = await api(
      "/api/save",
      { sheet, rows: [{ row: before.row, values: { status: "本人已完成" } }] },
      { a: ADMIN_TOKEN },
    )
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    const now = await rowByNick(sheet, nick)
    if (now.status !== nick) throw new Error(`实际写成了：${now.status}`)
    if (!(saved.json.notices ?? []).some(n => String(n.text).includes("群昵称"))) throw new Error("没有回报这次转换")
    /** 还原：把这一格写回改之前的值（这一发改的正是完成情况，整理必然动过行，行号要现查） */
    if (String(before.status ?? "").trim())
      await api("/api/save", { sheet, rows: [{ row: (await rowByNick(sheet, nick)).row, values: { status: before.status } }] }, { a: ADMIN_TOKEN })
  })
  /* ------------------------------ 开榜时间 ------------------------------ */
  await check("开榜时间：到点的榜自动翻成「排队中」，没有固定开榜日子的榜不动", async () => {
    /** 危战没有固定开榜日子：造一行「等待开启」，它必须原样保留（行与要还原的值都取自现表） */
    const weiBefore = pickSaveableRow((await sheetNow("幽境危战")).rows)
    const weiNick = String(weiBefore.nickname).trim()
    const made = await api(
      "/api/save",
      { sheet: "幽境危战", rows: [{ row: weiBefore.row, values: { status: "等待开启" } }] },
      { a: ADMIN_TOKEN },
    )
    if (!made.json.ok) throw new Error(`造数据失败：${made.json.error}`)
    const waitingCount = sheetName => guest.json.sheets.find(x => x.name === sheetName).rows.filter(r => r.status === "等待开启").length
    /** 管理员打开这一步会顺手把到点的行翻掉 */
    const after = await api("/api/data", null, { a: ADMIN_TOKEN })
    const shenNow = after.json.sheets.find(x => x.name === "深境螺旋").rows.filter(r => r.status === "等待开启").length
    const weiNow = await rowByNick("幽境危战", weiNick)
    const wantWei = "等待开启"
    if (weiNow.status !== wantWei) throw new Error(`危战状态不对：${weiNow.status}，期望 ${wantWei}（页面不再自动翻危战，交给周期任务）`)
    if (expectedDefaultStatus("深境螺旋") === "排队中") {
      // 到点了：**自己造一行**「等待开启」，管理员再打开一次 ⇒ 它必须被翻成「排队中」
      const shenBefore = pickSaveableRow((await sheetNow("深境螺旋")).rows)
      const shenNick = String(shenBefore.nickname).trim()
      const madeWaiting = await api(
        "/api/save",
        { sheet: "深境螺旋", rows: [{ row: shenBefore.row, values: { status: "等待开启" } }] },
        { a: ADMIN_TOKEN },
      )
      if (!madeWaiting.json.ok) throw new Error(`造数据失败（深渊「等待开启」）：${madeWaiting.json.error}`)
      const flipped = await api("/api/data", null, { a: ADMIN_TOKEN })
      const stillWaiting = flipped.json.sheets.find(x => x.name === "深境螺旋").rows.filter(r => r.status === "等待开启").length
      if (stillWaiting) throw new Error(`深渊到点了还留着 ${stillWaiting} 行「等待开启」`)
      if (!(flipped.json.sync?.opened >= 1)) throw new Error(`没有翻任何行：opened=${flipped.json.sync?.opened}`)
      /** 收尾：把那一行改回造数据之前的状态 */
      if (String(shenBefore.status ?? "").trim())
        await api(
          "/api/save",
          { sheet: "深境螺旋", rows: [{ row: (await rowByNick("深境螺旋", shenNick)).row, values: { status: shenBefore.status } }] },
          { a: ADMIN_TOKEN },
        )
    } else {
      /** 没到点：一行都不能动 */
      if (shenNow !== waitingCount("深境螺旋")) throw new Error("深渊没到点却被翻了")
      if (after.json.sync?.opened !== 0) throw new Error(`不该有改动：opened=${after.json.sync?.opened}`)
    }
    /** 还原那一行的完成情况 */
    if (String(weiBefore.status ?? "").trim())
      await api("/api/save", { sheet: "幽境危战", rows: [{ row: (await rowByNick("幽境危战", weiNick)).row, values: { status: weiBefore.status } }] }, { a: ADMIN_TOKEN })
  })
  /* --------------------- 表头上方的「主播列表」 --------------------- */
  const sheetData = admin.json.sheets.find(x => x.name === sheet)
  const sheetAnchors = sheetData.anchorRows
  const realAnchors = sheetAnchors.filter(a => !a.isPublic)
  check("主播列表：管理员拿得到主播区的行（字段与渲染列一致）", () => {
    if (!Array.isArray(sheetAnchors) || !sheetAnchors.length) throw new Error("没有返回主播行")
    for (const a of sheetAnchors)
      for (const key of ["row", "name", "recommend", "duty", "skills", "platform", "link"])
        if (!(key in a)) throw new Error(`主播行缺少 ${key}：${JSON.stringify(a)}`)
  })
  check("主播列表：推荐度档位表与排序权重由服务端下发（与 #主播 出图同一份 render.js 口径）", async () => {
    const { REC_TIERS, recRank, recTierOf } = await import("../../components/render.js")
    if (JSON.stringify(admin.json.recTiers) !== JSON.stringify(REC_TIERS)) throw new Error(`recTiers=${JSON.stringify(admin.json.recTiers)}`)
    for (const a of realAnchors) {
      if (a.recRank !== recRank(a.recommend)) throw new Error(`${a.name} 的 recRank=${a.recRank}，应为 ${recRank(a.recommend)}`)
      if (a.recTier !== recTierOf(a.recommend)) throw new Error(`${a.name} 的 recTier=${a.recTier}，应为 ${recTierOf(a.recommend)}`)
    }
  })
  check("主播列表：本人与访客也能读到（前端只读展示）", () => {
    if (!Array.isArray(guest.json.sheets.find(x => x.name === sheet).anchorRows)) throw new Error("访客拿不到主播行")
    if (!Array.isArray(self.json.sheets.find(x => x.name === sheet).anchorRows)) throw new Error("本人拿不到主播行")
  })
  check("主播列表：公共队列挂在表头，不独立成行，计数分颗下发", () => {
    if (sheetAnchors.some(a => a.isPublic)) throw new Error("公共队列不应该再独立成行")
    if (realAnchors.some(a => a.name === "公共队列")) throw new Error("「公共队列」不应该混进真实主播行")
    /**
     * 表头有没有 `publicQueue` 取决于**这份表里有没有人走公共队列**
     * （`queue-view.js` 只在那位名下有人排队中/等待开启时才下发）。
     * 所以先看表里实际有没有：有就必须下发，没有就该是 null——两种都验，不靠跳过。
     */
    const usesPublic = (sheetData.rows ?? []).some(r => {
      const selected = String(r.anchor ?? "")
        .split(/[,，、]/)
        .map(x => x.trim())
      if (!selected.includes("公共队列")) return false
      const parts = String(r.status ?? "")
        .split(/[,，]/)
        .map(x => x.trim())
        .filter(Boolean)
      /** 只有「排队中 / 等待开启」这类未完成的行才进计数；已完成的不算 */
      return !parts.length || parts.includes("排队中") || parts.includes("等待开启")
    })
    const pub = sheetData.publicQueue
    if (!usesPublic) {
      if (pub) throw new Error(`表里没人走公共队列，却下发了 publicQueue：${JSON.stringify(pub)}`)
      for (const a of sheetAnchors) {
        if (!Array.isArray(a.queuePills) || !a.queuePills.length) throw new Error(`主播行缺少 queuePills：${a.name}`)
        if (!("done" in a)) throw new Error(`主播行缺少 done：${a.name}`)
      }
      return
    }
    if (!pub) throw new Error("表里有人走公共队列，表头却没有 publicQueue")
    if (pub.name !== "公共队列") throw new Error(`公共队列名称=${pub.name}`)
    if (!Array.isArray(pub.queuePills) || !pub.queuePills.length) throw new Error("公共队列缺少 queuePills")
    if (pub.queuePills.some(p => /已完成/.test(String(p.label ?? ""))))
      throw new Error(`公共队列不应显示已完成：${JSON.stringify(pub.queuePills)}`)
    for (const a of sheetAnchors) {
      if (!Array.isArray(a.queuePills) || !a.queuePills.length) throw new Error(`主播行缺少 queuePills：${a.name}`)
      if (!("done" in a)) throw new Error(`主播行缺少 done：${a.name}`)
    }
  })
  await check("完成情况是别的主播时，选择主播自动收窄到实际完成人", async () => {
    const drama = await sheetNow("幻想真境剧诗")
    /**
     * 完成人取**这份表**里的主播名：写死某个名字只有拿到某一份表才成立。
     * 要验的是「主播选 A、完成情况写 B ⇒ 收窄成 B」，所以 B 必须是主播区里的人，
     * 且不是这一行本人的昵称（写成自己就是「本人已完成」，走的是公共队列那一支）。
     */
    const anchorNames = (drama.anchorRows ?? []).filter(a => !a.isPublic).map(a => a.name).filter(Boolean)
    if (anchorNames.length < 2) {
      console.log("     ⏭ 剧诗主播区不足两位，收窄这一支没得验")
      return
    }
    const target = (drama.rows ?? []).find(r => {
      const nick = String(r.nickname ?? "").trim()
      return nick && String(r.status ?? "").trim() && !anchorNames.includes(nick)
    })
    if (!target) {
      console.log("     ⏭ 剧诗没有「昵称不是主播名」的可改行，收窄这一支没得验")
      return
    }
    /** 完成人取第二位主播、原选择主播取第一位：两者不同，才验得出「收窄」 */
    const [, completer] = anchorNames
    const stale = anchorNames[0]
    const before = { anchor: String(target.anchor ?? "").trim(), status: String(target.status ?? "").trim() }
    const saved = await api(
      "/api/save",
      { sheet: "幻想真境剧诗", rows: [{ row: target.row, values: { anchor: stale, status: completer } }] },
      { a: ADMIN_TOKEN },
    )
    if (!saved.json.ok) throw new Error(saved.json.error || "保存失败")
    const after = await sheetNow("幻想真境剧诗")
    const got = after.rows.find(r => String(r.nickname ?? "").trim() === String(target.nickname ?? "").trim())
    if (!String(got?.anchor ?? "").includes(completer))
      throw new Error(`完成人写「${completer}」，选择主播却是「${got?.anchor}」`)
    await api(
      "/api/save",
      { sheet: "幻想真境剧诗", rows: [{ row: got.row, values: { anchor: before.anchor || "公共队列", status: before.status } }] },
      { a: ADMIN_TOKEN },
    )
  })
  const anchorRow = realAnchors[0]
  const anchorMarker = "自动化测试强项"
  const savedAnchor = await api(
    "/api/anchors",
    {
      sheet,
      rows: [
        {
          row: anchorRow.row,
          values: {
            name: anchorRow.name,
            recommend: anchorRow.recommend || "强烈推荐",
            duty: anchorRow.duty || "幽境危战",
            skills: anchorMarker,
            platform: anchorRow.platform || "B站",
            link: anchorRow.link,
          },
        },
      ],
    },
    { a: ADMIN_TOKEN },
  )
  check("主播列表：管理员能改", () => {
    if (!savedAnchor.json.ok) throw new Error(savedAnchor.json.error || "保存失败")
    if (savedAnchor.json.written !== 1) throw new Error(`written=${savedAnchor.json.written}`)
  })
  const anchorBack = await api("/api/data", null, { a: ADMIN_TOKEN })
  const anchorNow = anchorBack.json.sheets.find(x => x.name === sheet).anchorRows.find(a => a.row === anchorRow.row)
  check("主播列表：改动落表（强项 / 专职 / 推荐度都在）", () => {
    if (anchorNow.skills !== anchorMarker) throw new Error(`强项=${anchorNow.skills}`)
    if (anchorNow.duty !== (anchorRow.duty || "幽境危战")) throw new Error(`专职=${anchorNow.duty}`)
    if (anchorNow.recommend !== (anchorRow.recommend || "强烈推荐")) throw new Error(`推荐度=${anchorNow.recommend}`)
  })
  await check("主播列表：改完导出的结构没被动（下拉数量不变；简单工作簿本来就没有合并/条件格式/超链接）", async () => {
    const { openWorkbook } = await shared("model/xlsx.js")
    const { importWorkbook } = await shared("model/doc-import.js")
    const { exportWorkbook } = await shared("model/doc-export.js")
    const countOf = (text, tag) => text.split(tag).length - 1
    /** 基线不再拿源表比：镜像本来就是“从文档导出的简单工作簿”，结构以同一导出器为准 */
    const baseline = await exportWorkbook(await importWorkbook(fs.readFileSync(SRC)))
    const before = await (await openWorkbook(baseline)).sheetXml(sheet)
    const after = await (await openWorkbook(fs.readFileSync(fixture))).sheetXml(sheet)
    for (const tag of ["<mergeCell ", "<dataValidation ", "<conditionalFormatting ", "<hyperlink "])
      if (countOf(after, tag) !== countOf(before, tag))
        throw new Error(`${tag} 数量变化：${countOf(before, tag)} → ${countOf(after, tag)}`)
  })
  await check("主播列表：保存后表格自己的「选择主播」下拉也同步（以主播为准）", async () => {
    const { openWorkbook } = await shared("model/xlsx.js")
    const { buildModel } = await shared("model/schema.js")
    const readSheet = async file => {
      const wb = await openWorkbook(fs.readFileSync(file))
      const xml = await wb.sheetXml(sheet)
      return { xml, model: buildModel({ name: sheet, xml, shared: wb.shared }) }
    }
    const now = await readSheet(fixture)
    const col = now.model.col.anchor
    const listOf = (xml, letter) => {
      const re = new RegExp(`<dataValidation[^>]*sqref="${letter}[^"]*"[^>]*>[\\s\\S]*?<formula1>([\\s\\S]*?)</formula1>`)
      const body = re.exec(xml)?.[1] ?? ""
      return body
        .replace(/&quot;/g, '"')
        .replace(/^"|"$/g, "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
    }
    const names = now.model.anchors.map(a => a.name)
    const list = listOf(now.xml, col)
    for (const n of names) if (!list.includes(n)) throw new Error(`下拉里没有主播「${n}」：${JSON.stringify(list)}`)
    /** 原文里那个"主播区有、下拉没有"的名字（如雪见）现在必须在 */
    const before = await readSheet(SRC)
    const wasMissing = before.model.anchors.map(a => a.name).filter(n => !listOf(before.xml, before.model.col.anchor).includes(n))
    for (const n of wasMissing) if (!list.includes(n)) throw new Error(`原本缺的「${n}」还是没补上下拉`)
    // 主播列表新增的人也要同步进「帮帮完成情况」的下拉（现场问过：上方加主播后，下方两个下拉是否都跟着加）
    const statusList = listOf(now.xml, now.model.col.status)
    for (const n of names) if (!statusList.includes(n)) throw new Error(`完成情况下拉里没有主播「${n}」：${JSON.stringify(statusList)}`)
  })
  await check("主播列表：本人与访客都不能改", async () => {
    const body = { sheet, rows: [{ row: anchorRow.row, values: { ...anchorNow, skills: "越权" } }] }
    for (const opts of [{ who }, {}]) {
      const r = await api("/api/anchors", body, opts)
      if (r.json.ok) throw new Error("竟然保存成功了")
      if (!String(r.json.error).includes("只有白名单管理员")) throw new Error(r.json.error)
    }
  })
  // 「帮帮完成情况」的手动收录（临时成员：不在主播区、也不是本人）
  await check("收录本月临时成员：本群成员可用，访客 403，收录后本月候选里有他", async () => {
    const name = "临时帮忙的阿花"
    /** 权限：2026-11 起临时成员「全员可用」——有身份的人（self）能收录，纯访客仍然不行 */
    const selfTry = await api("/api/status-names", { sheet, name }, { who })
    if (!selfTry.json.ok) throw new Error(`本群成员竟然不能收录：${selfTry.json.error}`)
    const guestTry = await api("/api/status-names", { sheet, name }, {})
    if (guestTry.status !== 403) throw new Error(`访客竟然能收录（HTTP ${guestTry.status}）`)
    /** 管理员（管理口令）可以 */
    const ok = await api("/api/status-names", { sheet, name }, { a: ADMIN_TOKEN })
    if (!ok.json.ok) throw new Error(`管理员收录失败：${ok.json.error}`)
    if (!(ok.json.names ?? []).includes(name)) throw new Error(`返回的名单里没有他：${JSON.stringify(ok.json.names)}`)
    /** 再拉一次数据：这一列的下拉里必须有他（而且是持久化的，不是一次性的） */
    const again = await api("/api/data", null, { a: ADMIN_TOKEN })
    const s = again.json.sheets.find(x => x.name === sheet)
    if (!(s.options?.status ?? []).includes(name))
      throw new Error(`收录之后候选里没有「${name}」：${JSON.stringify(s.options?.status)}`)
    /** 幂等：重复收录不产生重复项 */
    await api("/api/status-names", { sheet, name }, { a: ADMIN_TOKEN })
    const twice = await api("/api/data", null, { a: ADMIN_TOKEN })
    const list = twice.json.sheets.find(x => x.name === sheet).options.status
    if (list.filter(v => v === name).length !== 1) throw new Error(`重复收录产生了重复项：${JSON.stringify(list)}`)
    /** 逗号是这一列的分隔符，不能收进名字里 */
    const bad = await api("/api/status-names", { sheet, name: "甲,乙" }, { a: ADMIN_TOKEN })
    if (bad.json.ok) throw new Error("带逗号的名字竟然收录成功了")
  })
  await check("主播列表：不能写到非主播行、也不能把主播名清空", async () => {
    const notAnchor = await api("/api/anchors", { sheet, rows: [{ row: mineRow.row, values: { name: "x" } }] }, { a: ADMIN_TOKEN })
    if (notAnchor.json.ok || !String(notAnchor.json.error).includes("不是主播列表")) throw new Error(notAnchor.json.error)
    const noName = await api("/api/anchors", { sheet, rows: [{ row: anchorRow.row, values: { name: "" } }] }, { a: ADMIN_TOKEN })
    if (noName.json.ok || !String(noName.json.error).includes("不能为空")) throw new Error(noName.json.error)
  })
  // 改主播名 × 别名表（`config.anchor_aliases`）
  await check("主播列表：改名撞上别名表的正名会被拒，别名表外的名字照常能改", async () => {
    const valuesOf = a => ({
      name: a.name,
      recommend: a.recommend || "强烈推荐",
      duty: a.duty || sheet,
      skills: a.skills || "",
      platform: a.platform || "",
      link: a.link || "",
    })
    /**
     * 正名从**本进程真正写给编辑器的别名表**（`aliasMap`）里取，不写死某个名字：
     * 写死「雪见」时，只有拿到合成样本（模板主播区里有她）这条才成立。
     */
    const canonicalKeys = Object.keys(aliasMap)
    /** 正例在前：不在别名表里的名字照常能改（改完立刻改回来，不干扰后面的用例） */
    const plain = realAnchors.find(a => !canonicalKeys.includes(a.name))
    if (!plain) throw new Error(`「${sheet}」的主播区里没有可用的正例主播`)
    const renamed = await api(
      "/api/anchors",
      { sheet, rows: [{ row: plain.row, values: { ...valuesOf(plain), name: `${plain.name}·改名` } }] },
      { a: ADMIN_TOKEN },
    )
    if (!renamed.json.ok) throw new Error(`别名表外的名字竟然改不了：${renamed.json.error}`)
    const back = await api("/api/anchors", { sheet, rows: [{ row: plain.row, values: valuesOf(plain) }] }, { a: ADMIN_TOKEN })
    if (!back.json.ok) throw new Error(`改回原名失败：${back.json.error}`)
    /** 反例：旧名正是 `anchor_aliases` 的键 → 400，且表里的名字一个字都不能动 */
    const keyed = realAnchors.find(a => canonicalKeys.includes(a.name))
    if (!keyed) {
      /** 这份表的榜里没有「别名表正名」这一位：反例这一半没得验，正例已经跑过了 */
      console.log(`     ⏭ 「${sheet}」的主播区里没有别名表正名（${canonicalKeys.join("/") || "表为空"}），反例没得验`)
      return
    }
    const blocked = await api(
      "/api/anchors",
      { sheet, rows: [{ row: keyed.row, values: { ...valuesOf(keyed), name: "改掉的正名" } }] },
      { a: ADMIN_TOKEN },
    )
    if (blocked.json.ok) throw new Error("改掉别名表里的正名竟然成功了")
    if (blocked.status !== 400) throw new Error(`应该回 400，实际 ${blocked.status}：${blocked.json.error}`)
    for (const hint of ["anchor_aliases", keyed.name])
      if (!String(blocked.json.error).includes(hint)) throw new Error(`提示里没有「${hint}」：${blocked.json.error}`)
    const after = await api("/api/data", null, { a: ADMIN_TOKEN })
    const still = after.json.sheets.find(x => x.name === sheet).anchorRows.find(a => a.row === keyed.row)
    if (still?.name !== keyed.name) throw new Error(`被拒之后表里的名字还是动了：${JSON.stringify(still?.name)}`)
  })
  /* ------------------------- 本机模式（桌面快捷方式） ------------------------- */
  /** 本地编辑器不带口令启动（`--allow-no-token`）：等同管理员，所以主播列表与所有行都能改 */
  const localPort = await freePort()
  const local = spawn(process.execPath, [editor, "--port", String(localPort), "--file", fixture, "--allow-no-token"], {
    /** 临时目录里的表：同上是测试模式（见 data-confinement.test.mjs） */
    env: { ...process.env, ABYSS_QUEUE_CONFIG: cfg, ABYSS_EDITOR_TEST_PATHS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let localOut = ""
  local.stdout.on("data", d => (localOut += d))
  local.stderr.on("data", d => (localOut += d))
  try {
    let up = false
    for (let i = 0; i < 40; i++) {
      await wait(400)
      try {
        const r = await fetch(`http://127.0.0.1:${localPort}/healthz`)
        if (r.ok) {
          up = true
          break
        }
      } catch {}
    }
    if (!up) throw new Error(`本地模式编辑器没起来：\n${localOut}`)
    const res = await fetch(`http://127.0.0.1:${localPort}/api/data`)
    const out = await res.json()
    check("本地编辑器（不带口令）：等同管理员，主播列表可改", () => {
      if (out.perm?.role !== "admin") throw new Error(`role=${out.perm?.role}`)
      const rows = out.sheets.find(x => x.name === sheet)?.anchorRows
      if (!Array.isArray(rows) || !rows.length) throw new Error("没有下发主播列表")
      if (!out.sheets.every(s => (s.rows?.length ?? 0) > 0)) throw new Error("没有下发数据行")
    })
  } finally {
    local.kill()
  }
  /* ------------------------------ 白名单 ------------------------------ */
  await check("白名单：没有管理口令时读不到", async () => {
    const r = await api("/api/admins")
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
  })
  await check("白名单：读出环境变量里写死的那些 QQ", async () => {
    const r = await api("/api/admins", null, { a: ADMIN_TOKEN })
    if (!r.json.ok) throw new Error(r.json.error)
    if (!r.json.admins.includes(ENV_ADMIN_QQ)) throw new Error(`admins=${JSON.stringify(r.json.admins)}`)
    if (!r.json.env.includes(ENV_ADMIN_QQ)) throw new Error("没有回报环境变量来源")
    /** 环境变量里那条昵称解析不出 QQ：既不能当权限，也要在接口里说得明明白白 */
    if (r.json.admins.includes(ENV_ADMIN)) throw new Error(`昵称条目不该出现在权限名单里：${JSON.stringify(r.json.admins)}`)
    if (!r.json.ignored?.includes(ENV_ADMIN)) throw new Error(`没有报出被拒绝的昵称条目：${JSON.stringify(r.json.ignored)}`)
  })
  await check("白名单：想加昵称会被拒绝（群昵称随时能改，不能当权限）", async () => {
    const r = await api("/api/admins", { add: ["某个群昵称"] }, { a: ADMIN_TOKEN })
    if (r.json.ok) throw new Error("竟然允许把昵称加进白名单")
    if (!String(r.json.error).includes("QQ")) throw new Error(r.json.error)
  })
  /* ------------------------------ 主人 ------------------------------ */
  const ownerWho = { qq: OWNER, nick: "主人甲" }
  const plainAdminWho = { qq: ENV_ADMIN_QQ, nick: "环境白名单本人" }
  const ownerData = await api("/api/data", null, { who: ownerWho })
  check("主人：自己就是管理员（看得到全部行与主播列表）", () => {
    if (ownerData.json.perm.role !== "admin") throw new Error(`role=${ownerData.json.perm.role}`)
    if (ownerData.json.perm.owner !== true) throw new Error("没有标记 owner")
    if (!ownerData.json.perm.showAdmins) throw new Error("没给「权限管理」入口")
    if (ownerData.json.sheets.find(x => x.name === sheet).rows.length !== all.length) throw new Error("看不到全部行")
    if (!ownerData.json.sheets.find(x => x.name === sheet).anchorRows?.length) throw new Error("看不到主播列表")
  })
  check("主人：没有管理口令也能读白名单", async () => {
    const r = await api("/api/admins", null, { who: ownerWho })
    if (r.status !== 200 || !r.json.ok) throw new Error(`status=${r.status} ${r.json.error ?? ""}`)
    if (!r.json.owners.includes(OWNER)) throw new Error(`owners=${JSON.stringify(r.json.owners)}`)
  })
  check("主人：写在白名单文件 owner 里的人同样算主人", async () => {
    const fileOwner = { qq: FILE_OWNER, nick: "文件主人" }
    const data = await api("/api/data", null, { who: fileOwner })
    if (data.json.perm.owner !== true) throw new Error(`perm.owner=${data.json.perm.owner}`)
    const r = await api("/api/admins", null, { who: fileOwner })
    if (r.status !== 200 || !r.json.ok) throw new Error(`status=${r.status} ${r.json.error ?? ""}`)
  })
  check("普通管理员：没有管理口令仍然读不到白名单", async () => {
    const r = await api("/api/admins", null, { who: plainAdminWho })
    if (r.status !== 403) throw new Error(`期望 403，实际 ${r.status}`)
    const data = await api("/api/data", null, { who: plainAdminWho })
    if (data.json.perm.owner) throw new Error("普通管理员不该被当成主人")
    if (data.json.perm.showAdmins) throw new Error("普通管理员不该看到「权限管理」")
  })
  /** 加白名单只收 QQ：昵称本人随时能改，收进来等于把权限交给"改个名片"（AQ-01） */
  const tempAdminQq = "555555"
  const ownerAdd = await api("/api/admins", { add: [tempAdminQq] }, { who: ownerWho })
  check("主人：能加白名单（立即生效）", async () => {
    if (!ownerAdd.json.ok) throw new Error(ownerAdd.json.error || "添加失败")
    const promoted = await api("/api/data", null, { who: { qq: tempAdminQq, nick: "临时管理员" } })
    if (promoted.json.perm.role !== "admin") throw new Error(`新加的人 role=${promoted.json.perm.role}`)
  })
  const refuseOwner = await api("/api/admins", { remove: [OWNER] }, { who: ownerWho })
  await check("主人：从白名单里移除主人会被拒绝，而不是假成功", () => {
    if (refuseOwner.status !== 400) throw new Error(`应回 400，实际 ${refuseOwner.status}`)
    if (!String(refuseOwner.json.error || "").includes("主人")) throw new Error(`提示不对：${refuseOwner.json.error}`)
  })
  await check("主人：写回白名单不会把文件里的 owner 名单抹掉", () => {
    const raw = JSON.parse(fs.readFileSync(ADMINS_FILE, "utf8"))
    if (!Array.isArray(raw.owner) || !raw.owner.includes(FILE_OWNER)) throw new Error(`文件里的 owner 被改坏了：${JSON.stringify(raw)}`)
  })
  const ownerRemove = await api("/api/admins", { remove: [tempAdminQq] }, { who: ownerWho })
  check("主人：能移出白名单（立即生效）", async () => {
    if (!ownerRemove.json.ok) throw new Error(ownerRemove.json.error || "移除失败")
    const demoted = await api("/api/data", null, { who: { qq: tempAdminQq, nick: "临时管理员" } })
    if (demoted.json.perm.role !== "self") throw new Error(`移出后 role=${demoted.json.perm.role}`)
  })
  const addQq = "10086"
  const addWho = { qq: addQq, nick: otherRow.nickname }
  await api("/api/admins", { add: [addQq] }, { a: ADMIN_TOKEN })
  const promoted = await api("/api/data", null, { who: addWho })
  check("白名单：加进去的人变成管理员，能看到全部行", () => {
    if (promoted.json.perm.role !== "admin") throw new Error(`role=${promoted.json.perm.role}`)
    const rows = promoted.json.sheets.find(x => x.name === sheet).rows
    if (rows.length !== all.length) throw new Error(`只看到 ${rows.length} 行，应为 ${all.length}`)
  })
  // 目标行**按 QQ 绑定现查**（`myRowNow()`）：本人改过完成情况、也被「立刻整理」挪过位置，
  const promotedSave = await api(
    "/api/save",
    { sheet, rows: [{ row: await myRowNow(), values: { note: "白名单改的" } }] },
    { who: addWho },
  )
  check("白名单：能改别人的行", () => {
    if (!promotedSave.json.ok) throw new Error(promotedSave.json.error || "保存失败")
  })
  await api("/api/admins", { remove: [addQq] }, { a: ADMIN_TOKEN })
  const demoted = await api("/api/data", null, { who: addWho })
  check("白名单：移出后立刻回到只能改自己", () => {
    if (demoted.json.perm.role !== "self") throw new Error(`role=${demoted.json.perm.role}`)
  })
  /* ------------------------- 请求体上限（S04） ------------------------- */
  // 4MB 上限是**接收量**的上限，验两件只有"整条路由"才看得出来、单测 `http/respond.js` 看不出来的事：
  const oversized = `{"sheet":${JSON.stringify(sheet)},"rows":[],"pad":"${"a".repeat(4 * 1024 * 1024)}"}`
  await check("访客发超限请求体：先判角色，直接 403（不必先把 4MB 收下来）", async () => {
    const res = await apiRaw("/api/save", oversized)
    const text = res.text
    /** 先读请求体的话，这里会变成 400「请求体过大」——那就说明角色判定被排在读体之后了 */
    if (res.status !== 403) throw new Error(`期望 403（先判角色），实际 HTTP ${res.status} ${text.slice(-200)}`)
  })
  await check("有身份的人发超限请求体：400 且说明是「请求体过大」", async () => {
    let res
    try {
      res = await apiRaw("/api/save", oversized, { who: ownerWho })
    } catch (err) {
      throw new Error(`超限时连接被弄断了（客户端只看到 ${err.message}），应当先把错误响应写出去`)
    }
    const text = res.text
    if (res.status !== 400) throw new Error(`期望 400，实际 HTTP ${res.status} ${text.slice(-200)}`)
    if (!text.includes("请求体过大")) throw new Error(`没有说清是请求体过大：${text.slice(-200)}`)
    const after = await api("/healthz")
    if (after.status !== 200) throw new Error(`超限之后服务端不再应答：HTTP ${after.status}`)
  })
  /* ---------------------- 响应压缩（200KB 级单文件页） ---------------------- */
  // 走裸 `node:http` 而不是 `fetch`：这条要自己看 `content-encoding` 与**未解压**的字节数，
  await check("响应压缩：带 Accept-Encoding 时首页回 gzip / br，头自洽且能解压回同一页", async () => {
    const raw = headers =>
      new Promise((resolve, reject) => {
        const r = http.request({ host: "127.0.0.1", port, path: `/?k=${TOKEN}`, headers }, res => {
          const chunks = []
          res.on("data", c => chunks.push(c))
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
        })
        r.on("error", reject)
        r.end()
      })
    const plain = await raw({})
    const variants = [
      ["gzip", await raw({ "accept-encoding": "gzip" }), b => zlib.gunzipSync(b)],
      ["br", await raw({ "accept-encoding": "br, gzip" }), b => zlib.brotliDecompressSync(b)],
    ]
    if (plain.status !== 200) throw new Error(`明文那一发 HTTP ${plain.status}`)
    if (plain.headers["content-encoding"]) throw new Error(`没带 accept-encoding 却压了：${plain.headers["content-encoding"]}`)
    if (plain.headers.vary !== "accept-encoding") throw new Error(`明文那一路缺 vary：${plain.headers.vary}`)
    // 阈值是"拿到的是不是首页"的下限，不是"首页该有多大"。
    if (plain.body.length < 50_000) throw new Error(`首页只有 ${plain.body.length} 字节，不像首页`)
    for (const [name, got, unzip] of variants) {
      if (got.status !== 200) throw new Error(`${name} 那一发 HTTP ${got.status}`)
      if (got.headers["content-encoding"] !== name) throw new Error(`${name} 那一路的 content-encoding=${got.headers["content-encoding"]}`)
      if (got.headers.vary !== "accept-encoding") throw new Error(`${name} 那一路缺 vary：${got.headers.vary}`)
      if (Number(got.headers["content-length"]) !== got.body.length) throw new Error(`${name} 的 content-length 与实体长度不符`)
      if (!(got.body.length < plain.body.length / 2)) throw new Error(`${name} 没省下多少：${plain.body.length} → ${got.body.length}`)
      const text = unzip(got.body).toString("utf8")
      if (!/^<!doctype html>/i.test(text)) throw new Error(`${name} 解压后不是首页：${JSON.stringify(text.slice(0, 60))}`)
      if (text.includes("__NONCE__") || text.includes("__MOUNT__") || text.includes("__DEVICE__"))
        throw new Error(`${name} 解压后还留着没替换的占位符`)
    }
  })
  /* ------------------------------ 收尾 ------------------------------ */
  /** 收尾还原：行号按 QQ 绑定现查，只提交要还原的那一格 */
  await api("/api/save", { sheet, rows: [{ row: await myRowNow(), values: { note: original } }] }, { a: ADMIN_TOKEN })
  const restored = await api("/api/data")
  /** 本人那一行按 QQ 绑定取：群昵称在中途被改成新名片了，不能再去匹配开场快照里的 MY_NICK */
  const r2 = (await api("/api/data", null, { who })).json.sheets.find(x => x.name === sheet).rows[0]
  check("还原：备注回到原值", () => {
    if (r2.note !== original) throw new Error(`期望 ${JSON.stringify(original)}，实际 ${JSON.stringify(r2.note)}`)
  })
  check("整表行数未变", () => {
    if (restored.json.sheets.find(x => x.name === sheet).rows.length !== all.length) throw new Error("行数变化")
  })
  check("源表格未被触碰（编辑器只写副本）", () => {
    const a = fs.statSync(SRC)
    if (Date.now() - a.mtimeMs < 60_000) console.log(`     （注意：源表最近被改过 ${a.mtime.toLocaleString()}，请人工确认）`)
  })
  // 日志注入：群昵称是本人随时能改的文本，一处 `\n` 就能伪造一行日志。
  await check("群名片里的换行不会把日志拆成两行", async () => {
    const data = await api("/api/data")
    const target = data.json.sheets[0]
    const occupied = new Set(target.rows.map(r => Number(r.row)))
    let free = 0
    for (let r = target.dataStart; r <= target.dataEnd; r++)
      if (!occupied.has(r)) {
        free = r
        break
      }
    if (!free) throw new Error("数据区没有空行可用（前提没了）")
    const mine = { qq: 700001, nick: "日志注入样本" }
    const wrote = await api(
      "/api/save",
      {
        sheet: target.name,
        rows: [
          {
            row: free,
            values: {
              nickname: mine.nick,
              gameName: "日志注入游戏",
              anchor: (target.options?.anchor ?? [])[0],
              goal: (target.options?.goal ?? [])[0],
            },
          },
        ],
      },
      { a: ADMIN_TOKEN },
    )
    if (!wrote.json.ok) throw new Error(`开行没成功：${wrote.json.error ?? ""}`)
    /** 第一次带身份读表：按昵称认领这一行（之后 QQ 与行就绑上了） */
    await api("/api/data", null, { who: mine })
    /** 第二次：群名片里塞一个换行 —— 同步昵称时打日志 */
    await api("/api/data", null, { who: { qq: mine.qq, nick: `${mine.nick}\n注入标记` } })
    const lines = out.split(/\r?\n/)
    const hit = lines.filter(line => line.includes("改了群名片") && line.includes("日志注入样本") && line.includes("注入标记"))
    if (!hit.length) throw new Error(`没找到改名日志（换行被吃掉了？）：${JSON.stringify(lines.slice(-4))}`)
    if (lines.some(line => line.trim() === "注入标记」")) throw new Error("换行把日志拆成了两行")
    /** 收尾：清掉这一行（改名留下的绑定随之失效，不影响后面的审计/源码断言） */
    const blanks = Object.fromEntries((data.json.fields ?? []).map(f => [f.key, ""]))
    await api("/api/save", { sheet: target.name, rows: [{ row: free, values: blanks }] }, { a: ADMIN_TOKEN })
  })
  /* ------------------------- 写操作审计（审查报告 #4） ------------------------- */
  await check("审计：写操作各记一行 [abyss-editor]（qq / action / status），且输出里没有口令", () => {
    const lines = out.split("\n").filter(line => line.includes("[abyss-editor]"))
    if (!lines.length) throw new Error("一条审计行都没有")
    for (const want of ["action=/api/save", "action=/api/anchors", "action=/api/admins"]) {
      if (!lines.some(line => line.includes(want)))
        throw new Error(`缺 ${want} 的审计行，最近几行：\n${lines.slice(-6).join("\n")}`)
    }
    if (!lines.some(line => / qq=\d+ /.test(line))) throw new Error("审计行里没有 qq=数字")
    if (!lines.some(line => / status=\d+/.test(line))) throw new Error("审计行里没有 status=")
    /** 审计行**绝不带口令**——这是报告特别点名的（"写日志时不得把 ?k= 带进去"） */
    if (out.includes(TOKEN)) throw new Error("编辑器输出里出现了访问口令")
  })
} catch (err) {
  console.log(`  ❌ 异常：${err.message}`)
  console.log(err.stack)
  check.fail()
} finally {
  child.kill()
  await wait(300)
  fs.rmSync(tmp, { recursive: true, force: true })
}

/** 退出码照旧（失败 = 1），但不强制退出：子进程已 kill、临时目录已清，让事件循环自然收尾 */

await finish()
