/**
 * 渲染自查：把插件的四张模板渲染成图片，检查字体与版式是否正常
 *
 * 需要在**机器人根目录**执行（渲染模板与 art-template 都按调用方的环境解析）：
 *   node plugins/abyss-queue/test/render-check.mjs [输出目录]
 *
 * 产物为 PNG，默认写到系统临时目录的 abyss-render-check/。
 * 字体随源码入库（`resources/common/font/`），因此这条检查同时验证"字体确实被代入模板"。
 */
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { fileURLToPath } from "node:url"

const require = createRequire(path.join(process.cwd(), "package.json"))
const template = require("art-template")

const pluginRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
const outDir = process.argv[2] ?? path.join(process.env.TEMP ?? "/tmp", "abyss-render-check")
fs.mkdirSync(outDir, { recursive: true })

const toUrl = p => pathToFileURL(p).href

// 字体：随源码入库（resources/common/font）；缺了就退回系统字体，仍是有效渲染
const fontDir = path.join(pluginRoot, "resources", "common", "font")
const font = name => {
  const p = path.join(fontDir, name)
  return fs.existsSync(p) ? toUrl(p) : ""
}

/** 四张图的云雾底图：随源码入库（resources/queue/theme），模板拿它当磨砂底 */
const themeBg = path.join(pluginRoot, "resources", "queue", "theme", "bg-frost.jpg")

const theme = {
  /** 正文与标题同用汉仪文黑（原神标准字体），保证不出现斜体字形 */
  fontTitle: font("HYWH-65W.woff"),
  fontBody: font("HYWH-65W.woff"),
  fontNumber: font("tttgbnumber.woff"),
  fontDisplay: font("NZBZ.woff"),
  themeBg: fs.existsSync(themeBg) ? toUrl(themeBg) : "",
}

const cases = [
  {
    tpl: "queue/queue",
    data: {
      ...theme,
      /** 规范署名行（`.ver` 那一行）：四张图都有，这里也照给，免得被"残留变量"检查当成漏项 */
      version: "Created By Yunzai-Bot 3.1.3 & 三路深渊排队 1.0.0",
      name: "幽境危战",
      title: "2026年10月7.1幽境危战排队",
      total: 26,
      listed: 26,
      waiting: 0,
      limit: 20,
      moreTotal: true,
      waitHint: "还有较多成员排队，请耐心等待",
      rows: [
        {
          seq: "1",
          nickname: "小伙01",
          gameName: "小伙01",
          anchor: "阿修Axiu",
          goal: "月谕模式｜满星章",
          goalPrefix: "月谕模式",
          goalTarget: "满星章",
          goalTone: "red",
          status: "排队中",
          /* 色档：与编辑器同词同色（render.js 的 statusTone 下发，夹具直接写死） */
          statusTone: "blue",
          mine: false,
        },
        {
          seq: "2",
          nickname: "With Glory I Shall Fall",
          gameName: "With Glory",
          anchor: "阿修Axiu / 听雨",
          goal: "月谕模式｜满星章",
          goalPrefix: "月谕模式",
          goalTarget: "满星章",
          goalTone: "red",
          status: "排队中",
          /* 色档：与编辑器同词同色（render.js 的 statusTone 下发，夹具直接写死） */
          statusTone: "blue",
          mine: false,
        },
        {
          seq: "3",
          nickname: "测试昵称很长的用户",
          gameName: "玄不救非",
          anchor: "公共队列",
          goal: "绝境(N6)｜180s",
          goalPrefix: "绝境",
          goalTarget: "(N6)｜180s",
          goalTone: "red",
          /* 图上统一出「已完成」：本人已完成 / 已完成 都归这一个词（render.js 的 displayStatus） */
          status: "已完成",
          statusTone: "green",
          mine: true,
        },
      ],
      own: {
        sheet: "幽境危战",
        seq: "3",
        row: 13,
        nickname: "测试昵称很长的用户",
        gameName: "玄不救非",
        anchor: "阿修Axiu",
        goal: "无畏(N5)",
        goalPrefix: "无畏",
        goalTarget: "(N5)",
        goalTone: "green",
        status: "排队中",
        statusTone: "blue",
        note: "打不过就试试 N4",
        anchorEntries: [{ text: "B站", live: { state: "live", label: "直播中", anchorName: "阿修Axiu" } }],
        anchorMultiple: false,
      },
    },
  },
  {
    tpl: "queue/anchors",
    data: {
      ...theme,
      version: "Created By Yunzai-Bot 3.1.3 & 三路深渊排队 1.0.0",
      total: 3,
      names: ["幻想真境剧诗", "幽境危战", "深境螺旋"],
      anchors: [
        {
          name: "阿修Axiu",
          /* 推荐度：recTier 由 render.js 的 recTierOf 给（五档 1..5，旧值 0 → 中性灰），夹具直接写死 */
          recommend: "夯",
          recTier: 1,
          /* 专职：一行一个榜（最多三行） */
          duty: ["幻想真境剧诗", "幽境危战", "深境螺旋"],
          /* 核心强项：只取幽境危战那一行 */
          skills: "丝柯克专精；兹白、木偶、胡桃熟练（不会火神）",
          /* 入口带链接：测试长链接不会被从中间劈开 */
          entry: ["B站https://live.bilibili.com/1960956034"],
          entryViews: [{ text: "B站https://live.bilibili.com/1960956034", live: null }],
        },
        {
          name: "纸笑",
          recommend: "人上人",
          recTier: 3,
          duty: ["幽境危战"],
          skills: "火神多种主流配队；月草、蒸芙、恰斯卡等；讨厌兹白（高配除外）",
          /* 真实表里的写法：G/H 两列各是一个入口 → 两项各占一行 */
          entry: ["B站https://live.bilibili.com/1960", "B站、哔哩哔哩两处同播"],
          entryViews: [
            { text: "B站https://live.bilibili.com/1960", live: null },
            { text: "B站、哔哩哔哩两处同播", live: null },
          ],
        },
        {
          name: "七笙",
          /* 旧口径：照原文灰显 */
          recommend: "可选",
          recTier: 0,
          duty: ["幻想真境剧诗", "深境螺旋"],
          skills: "融仆专精；丝柯克、火神高熟练；多角色精通",
          /* 一格内用斜杠并列 → 一项、同一行（斜杠是普通字符，不拆项） */
          entry: ["B站/抖音"],
          entryViews: [{ text: "B站/抖音", live: null }],
        },
      ],
    },
  },
  {
    tpl: "queue/menu",
    data: {
      ...theme,
      /* 混合状态按人数显示；整榜同一状态（如「等待开启」）显示该状态 */
      sheets: [
        { name: "幻想真境剧诗", count: 10, status: "" },
        { name: "幽境危战", count: 16, status: "" },
        { name: "深境螺旋", count: 6, status: "等待开启" },
      ],
      version: "Created By Yunzai-Bot 3.1.3 & 三路深渊排队 1.0.0",
      /* 本人的排队信息与榜单表合在同一张图里，常用指令在它下面 */
      mine: [
        {
          sheet: "幽境危战",
          seq: "17",
          row: 27,
          nickname: "测试昵称很长的用户",
          gameName: "玄不救非",
          anchor: "阿修Axiu",
          anchorEntry: "B站 1960956034",
          goal: "无畏(N5)",
          goalPrefix: "无畏",
          goalTarget: "(N5)",
          goalTone: "green",
          status: "排队中",
          statusTone: "blue",
          note: "打不过就试试 N4",
          anchorEntries: [{ text: "未开播", live: { state: "none", label: "未开播", anchorName: "阿修Axiu" } }],
          anchorMultiple: false,
        },
        {
          sheet: "幻想真境剧诗",
          seq: "11",
          row: 18,
          nickname: "测试昵称很长的用户",
          gameName: "玄不救非",
          anchor: "七笙",
          anchorEntry: "",
          goal: "第12层满星",
          goalPrefix: "第12层",
          goalTarget: "满星",
          goalTone: "red",
          status: "已完成",
          statusTone: "green",
          note: "",
        },
      ],
    },
  },
  {
    tpl: "queue/anchor-live",
    data: {
      ...theme,
      version: "Created By Yunzai-Bot 3.1.3 & 三路深渊排队 1.0.0",
      name: "阿修Axiu",
      recommend: "夯",
      dutyText: "剧诗 / 危战",
      skills: [{ sheet: "幻想真境剧诗", skills: "痛苦号专职；不接受魔女任务都没做的号" }],
      live: { state: "live", label: "直播中" },
      isLive: true,
      hasEntry: true,
      liveTitle: "深渊排队 · 帮帮幽境危战 7.1",
      area: "虚拟主播 · 游戏",
      link: "https://live.bilibili.com/1960",
      cover: "",
      initial: "阿",
      queued: 3,
      waiting: 1,
      total: 4,
      hasQueue: true,
      queues: [
        {
          sheet: "幽境危战",
          short: "危战",
          queued: 3,
          waiting: 1,
          summary: "排队中 3 人 · 等待开启 1 人",
          rows: [
            { nickname: "样本丁", status: "排队中", tone: "blue" },
            { nickname: "群友甲", status: "排队中", tone: "blue" },
            { nickname: "缄月", status: "排队中", tone: "blue" },
            { nickname: "摸鱼摆烂", status: "等待开启", tone: "amber" },
          ],
          more: 0,
        },
      ],
    },
  },
  {
    tpl: "queue/help",
      data: {
        ...theme,
        title: "三路深渊排队 · 帮助",
        subTitle: "查询 / 填报 / 主播 / 维护",
        note: "报名与改表在 #排队 回复里的在线编辑器里做；本页只列指令。",
        version: "Created By Yunzai-Bot 3.1.3 & 三路深渊排队 1.0.0",
        helpGroups: [
          {
            group: "查询与填报",
            list: [
              { title: "#排队", desc: "总览 + 我的排队信息" },
              { title: "#排队 <榜>", desc: "单榜队列；榜名可写 危战 / 剧诗 / 深渊 / 枪战" },
              { title: "#退队 <榜>", desc: "退出该榜排队（一次一个榜）" },
              { title: "#退队 全部", desc: "退出所有榜的排队" },
            ],
          },
          {
            group: "主播与直播",
            list: [
              { title: "#主播", desc: "三个榜的主播合并成一张表" },
              { title: "#主播 <榜>", desc: "只看该榜主播" },
              { title: "#主播 <名字>", desc: "详情与开播状态（含链接）" },
              { title: "#开播提醒", desc: "查看 / 开关开播提醒，可只选某位主播" },
            ],
          },
          {
            group: "管理与维护",
            list: [
              { title: "#插队", desc: "把指定成员挪到所有排队中的最前面（白名单管理员）" },
              { title: "#排队同步名单", desc: "手动推一次群成员名单（主人）" },
            ],
          },
        ],
      },
    },
]

const browsers = [
  process.env.ABYSS_TEST_BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/microsoft-edge",
  "/usr/bin/google-chrome",
].filter(Boolean)

const browser = browsers.find(p => fs.existsSync(p))
if (!browser) {
  console.log(`⏭ 跳过：没找到可用的浏览器（可用 ABYSS_TEST_BROWSER 指定）`)
  process.exit(0)
}

let failed = 0
for (const c of cases) {
  const html = template.render(fs.readFileSync(path.join(pluginRoot, "resources", `${c.tpl}.html`), "utf8"), c.data)
  const name = c.tpl.replace(/\//g, "_")
  const htmlPath = path.join(outDir, `${name}.html`)
  const pngPath = path.join(outDir, `${name}.png`)
  fs.writeFileSync(htmlPath, html, "utf8")

  const leftover = html.match(/\{\{[^}]+\}\}/g)
  const hasFont = theme.fontTitle ? html.includes("HYWH-65W.woff") : true
  /**
   * 窗口宽度取模板里 body 的宽度：机器人出图是**截 body 容器**（shotium 的
   * `shotContainer`），所以按容器宽度截才和真实出图一致；用整屏宽会把右侧留白也拍进去。
   * 模板改了 body 宽度就跟着改这里（或临时用 RENDER_CHECK_WIDTH 覆盖）。
   */
  const bodyWidth = Number(process.env.RENDER_CHECK_WIDTH) || Number(html.match(/body\s*\{[^}]*?width:\s*(\d+)px/s)?.[1]) || 760
  try {
    execFileSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--screenshot=${pngPath}`, `--window-size=${bodyWidth},1200`, pathToFileURL(htmlPath).href], { timeout: 60000, stdio: "ignore" })
  } catch (err) {
    failed++
    console.log(`❌ ${c.tpl} 截图失败：${err?.message ?? err}`)
    continue
  }
  const size = fs.existsSync(pngPath) ? fs.statSync(pngPath).size : 0
  const ok = size > 5000 && !leftover
  if (!ok) failed++
  console.log(`${ok ? "✅" : "❌"} ${c.tpl.padEnd(14)} html=${(html.length / 1024).toFixed(1)}KB 字体=${theme.fontTitle ? (hasFont ? "已代入" : "未代入") : "系统字体"} 残留变量=${leftover ? leftover.slice(0, 2).join(",") : "无"} png=${(size / 1024).toFixed(1)}KB`)
}

console.log(`\n产物目录：${outDir}`)
console.log(failed ? `❌ ${failed}/${cases.length} 张渲染异常` : `✅ ${cases.length} 张渲染正常`)
process.exit(failed ? 1 : 0)
