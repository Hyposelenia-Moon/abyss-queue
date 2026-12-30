/** 隔离配置必须最先就位：ESM 的静态 import 先于顶层代码执行， */
import { ensureEnv } from "./env.mjs"
// 工作流回归：在「假 Yunzai」里加载插件本体，用桩事件驱动真实 handler
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { createChecker, exampleConfig, installFrameworkStubs, requireSource } from "./_helper.mjs"
import { registerEditorService, resetEditorService } from "../editor/service.js"
import { readLinkTarget } from "../model/editor-links.js"
import { DEFAULT_CONFIG } from "../components/config.js"
import { TICK_NAME, queuedInSheet, sheetOpenOf } from "../modules/notify.js"
import { notifyOpenSheets } from "../modules/notify/send.js"
import { firstEmptyRow } from "../modules/queue.js"
import { displayQueueRows, isPending } from "../modules/progress.js"

const SOURCE = await requireSource()
const { check, finish } = createChecker("工作流回归")

const ENV = await ensureEnv({
  prefix: "abyss-queue-e2e-",
  extra: {
    /** 通知群：唯一那条定时任务（进度 @ / 开启提醒 / 月末催办）都发到这里 */
    notify: { enable: true, groups: [20000] },
    /**
     * 别名不在这里写死：正名必须是**这份表**的主播区里真实存在的那一位，
     * 而"哪一位"要读过表才知道（见下方 `FIRST_ANCHOR` 处）。
     */
  },
})
const fixture = ENV.fixture
await fs.copyFile(SOURCE, fixture)
const sha256 = buf => createHash("sha256").update(buf).digest("hex")
const sourceHash = sha256(await fs.readFile(SOURCE))

/** 进度快照与月末标记写到临时目录，别动仓库的 data/（`ensureEnv` 已按环境变量指好） */
const { config } = await import("../components/config.js")

// 群内短进入口（固定入口页 + 10 位口令）与群名单推送都已经是**进程内直调**：
const linkCalls = []
const rosterCalls = []
registerEditorService({
  linkCode: async (caller, { code }) => {
    linkCalls.push({ caller, code })
    return { url: readLinkTarget(code, { file: config.editorLinksPath }) }
  },
  roster: async (caller, body) => {
    rosterCalls.push({ caller, body })
    return { renamed: 0, removed: 0 }
  },
})

/* ------------------------- 桩：Yunzai 环境 ------------------------- */

/** 群昵称 → QQ：通知里 @ 人靠它，内容可在用例里随时补 */
const MEMBERS = {}
const sent = installFrameworkStubs({ members: MEMBERS })

// 经插件根 index.js 的 apps 导出装载入口类——与框架 loader 的取法一致
const { apps } = await import("../index.js")
const APPS = Object.values(apps).filter(c => typeof c === "function")
const { Table } = await import("../model/table.js")

/* ------------------------- 桩：loader 分发 ------------------------- */

const makeEvent = (msg, { user_id = "10001", card = "测试用户", isGroup = true, isMaster = false } = {}) => ({
  msg,
  user_id,
  self_id: "10000",
  group_id: "20000",
  isGroup,
  /** 框架的主人判定（`#排队同步名单` 那道闸看它） */
  isMaster,
  sender: { card, nickname: card },
})

/** 复刻 loader：非 RegExp 的 reg 会被编译成正则 */
const rulesOf = app => (app.rule ?? []).map(r => ({ ...r, reg: r.reg instanceof RegExp ? r.reg : new RegExp(r.reg) }))

/** 模拟一条普通消息：按 priority 顺序匹配，命中第一个规则即执行 */
const say = async (msg, opts = {}) => {
  const e = makeEvent(msg, opts)
  const appsArr = APPS.map(C => Object.assign(new C(), { e, __replies: [] }))
  for (const inst of appsArr.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))) {
    const hit = rulesOf(inst).find(r => r.reg.test(msg))
    if (!hit) continue
    await inst[hit.fnc]()
    return { fnc: hit.fnc, replies: inst.__replies, inst }
  }
  return { fnc: null, replies: appsArr[0].__replies, inst: appsArr[0] }
}

/** 规则表里是否存在能命中该消息的规则（用于确认插件不接管的指令确实不被拦截） */
const matches = msg => APPS.some(C => rulesOf(Object.assign(new C(), {})).some(r => r.reg.test(msg)))

const last = r => String(r.replies.at(-1) ?? "")
// 一条回复转成可读文本：图片段记成 [图片]、markdown 段按 markdown 原文、**@ 段记成 `@QQ`**
const msgText = msg =>
  Array.isArray(msg)
    ? msg
        .map(p =>
          typeof p === "string"
            ? p
            : p?.type === "image"
              ? "[图片]"
              : p?.type === "at"
                ? `@${p.qq}`
                : p?.type === "markdown"
                  ? String(p.data?.content ?? "")
                  : String(p),
        )
        .join("")
    : String(msg)
/** 一次指令发出的所有消息（每条一段） */
const replyText = r => r.replies.map(msgText).join("\n")
/** 这次回复里有没有图片段 */
const hasImage = r => r.replies.some(m => Array.isArray(m) && m.some(p => p?.type === "image"))
const partsOf = r => r.replies.flatMap(m => (Array.isArray(m) ? m : [m]))
/** 纯文本里的「点此填表：<地址>」 */
const linkUrl = r => /点此填表：(http\S+)/.exec(replyText(r))?.[1] ?? ""
/** 断言"只发了一条消息"，并把它取出来（图与入口合并的判据） */
const singleMsg = r => {
  assert.equal(r.replies.length, 1, `应当只发一条消息：${JSON.stringify(r.replies.map(msgText))}`)
  return r.replies[0]
}
/** 长链接（私聊那一档）：`<编辑器地址>/?k=&u=&s=&w=&ws=`（身份签在 `u/s`、时间窗签在 `w/ws`） */
const LONG_LINK_RE =
  /^http:\/\/127\.0\.0\.1:\d+\/[^\s]*\?k=[^&\s]+&u=[^&\s]+&s=[^&\s]+&w=\d+&ws=[^&\s]+$/
/** 群聊入口：固定页 + 链接末尾的 10 位字母数字填表口令（私聊仍走 `LONG_LINK_RE`） */
const GROUP_ENTRY_URL = `${String(config.editor.public_url ?? "").replace(/\/+$/, "")}/`
const GROUP_ENTRY_RE = new RegExp(`^${GROUP_ENTRY_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}#code=[A-Z0-9]{10}$`)
const GROUP_CODE_RE = /#code=([A-Z0-9]{10})/
const readModel = async sheet => {
  const table = new Table({ file: fixture, backup: false })
  return table.read(({ models }) => models.get(sheet))
}
const readRows = async sheet => (await readModel(sheet)).rows

/** 基线人数：源表格是用户随时在用的真实数据，不写死人数，只断言「相对基线」的变化 */
const baseCount = {}
for (const sheet of ["幻想真境剧诗", "幽境危战", "深境螺旋"]) baseCount[sheet] = (await readRows(sheet)).length
// 基线**排队中人数**（菜单那一列的口径，2026-10 维护者反馈后从「排队人数」改名）：
const baseQueuing = {}
for (const sheet of ["幻想真境剧诗", "幽境危战", "深境螺旋"])
  baseQueuing[sheet] = (await readRows(sheet)).filter(r => isPending(r.status)).length
/** 新的数据行 = 幽境危战当前的首个空行（用户补过行时会顺延） */
const BASE = await readModel("幽境危战")
const EMPTY = firstEmptyRow(BASE)
/** 基线昵称也从被测表里推：取表里第一个还在排队区的人（写死成某个昵称会在换表时误报） */
const FIRST_QUEUE = displayQueueRows(BASE.rows)[0]
const FIRST_NICK = FIRST_QUEUE?.nickname ?? ""
// 主播区的基线：第一位主播的名字与总数
const BASE_ANCHORS = BASE.anchors.map(a => a.name)
const FIRST_ANCHOR = BASE_ANCHORS[0] ?? ""

/**
 * 别名：正名必须是**这份表**里真实存在的那一位，别名随便取一个表里没有的名字。
 *
 * 为什么不写死在 `ensureEnv` 的配置里：写死「云舟 ← 小云」时只有拿到合成样本才成立
 * （模板主播区里有云舟）；本机真实表里的主播叫别的名字，`#主播 小云` 自然查不到，
 * 断言会红，但那不是代码错了。
 * 这里在**读到表之后**才登记，`apps/anchors.js` 的 `aliases()` 每次调用现读配置，所以立刻生效。
 */
const ALIAS = { canonical: FIRST_ANCHOR, value: "样本别名甲" }
if (FIRST_ANCHOR) config.anchor_aliases = { ...(config.anchor_aliases ?? {}), [ALIAS.canonical]: [ALIAS.value] }

console.log(`源表格：${SOURCE}\n测试副本：${fixture}\n`)

/* ------------------------------ 用例 ------------------------------ */

console.log("【1】规则分发（只剩查询类指令）")
{
  check("注册的规则数已精简到 11 条（查询 2 条 + 退队 1 条 + 直播状态 1 条 + 帮助 1 条 + #插队 1 条 + 爱播 3 条 + 主人专用的 同步名单 + 手动清榜）", () => {
    const n = APPS.reduce((sum, C) => sum + (new C().rule ?? []).length, 0)
    assert.equal(n, 11, `实际 ${n} 条`)
  })
  const r = await say("#排队")
  check("#排队 命中 menu", () => assert.equal(r.fnc, "menu"))
  const menuCall = sent.renderCalls.at(-1)
  check("菜单走图片渲染（模板与数据正确）", () => {
    assert.equal(menuCall?.plugin, "abyss-queue")
    assert.equal(menuCall?.tpl, "queue/menu")
    assert.equal(menuCall?.data.sheets.length, 3)
    assert.equal(menuCall?.data.sheets.find(s => s.name === "幽境危战")?.count, baseQueuing["幽境危战"])
    assert.ok(menuCall?.data.version.includes("三路深渊排队"), menuCall?.data.version)
  })
  check("菜单回复为图片占位（未走文本回退）", () => {
    assert.ok(hasImage(r), replyText(r))
  })
  check("菜单里没有编辑器地址（插件不含编辑器）", () => {
    assert.equal(menuCall?.data.editorUrl, undefined)
    assert.ok(!replyText(r).includes("编辑器"), replyText(r))
  })
  check("定时任务：三条 cron 分工（进度 / 每日 / 名单），没有旧的合并任务", () => {
    const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "menu"))
    const inst = Object.assign(new app(), { e: makeEvent("#x"), __replies: [] })
    /** init() 是同步的：任务表当场就位（框架注册 cron 时读的就是它） */
    inst.init()
    const names = (inst.task ?? []).map(t => t.name)
    assert.equal(inst.task?.length ?? 0, 3, `应当有三条定时任务：${names.join(",")}`)
    for (const t of inst.task) assert.ok(String(t.name).startsWith(TICK_NAME), `任务名不对：${t.name}`)
    for (const gone of ["深渊排队推送", "排队完成情况轮询", "月末排队催办", "群成员名单同步"])
      assert.ok(!names.includes(gone), `仍然注册着「${gone}」：${names.join(",")}`)
    assert.equal(inst.task[0].cron, config.notify.crons.progress)
    assert.equal(inst.task[1].cron, config.notify.crons.daily)
    assert.equal(inst.task[2].cron, config.roster.cron)
    for (const t of inst.task) assert.ok(/^[\d*/,\- ]+$/.test(t.cron), `cron 不合法：${t.cron}`)
  })
  check("定时推送功能已删除：连 handler 都不在了", () => {
    const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "menu"))
    assert.equal(typeof new app().pushQueue, "undefined", "pushQueue 应当随定时推送一起删掉")
  })
  check("通知群号只有一个来源：默认配置里没有 push 这一节，只剩 notify.groups", () => {
    assert.equal(DEFAULT_CONFIG.push, undefined, `push 应当整节删掉：${JSON.stringify(DEFAULT_CONFIG.push)}`)
    assert.deepEqual(DEFAULT_CONFIG.notify.groups, [], JSON.stringify(DEFAULT_CONFIG.notify.groups))
  })
  /* 爱播：每人只关注一位；#爱播 的回复与 #主播 <名字> 同一条口径 */
  {
    const { config } = await import("../components/config.js")
    config.liveFollowPath = path.join(ENV.dir, "live-follow.json")
    const alias = (config.anchor_aliases?.[FIRST_ANCHOR] ?? [])[0]
    const rFollow = await say(`#关注 ${alias ?? FIRST_ANCHOR}`)
    check("#关注：登记成功（有配置别名时用别名也能认出）", () => {
      assert.equal(rFollow.fnc, "follow")
      assert.match(replyText(rFollow), new RegExp(`已关注「${FIRST_ANCHOR}」`))
    })
    const rDirect = await say(`#主播 ${FIRST_ANCHOR}`)
    const rMine = await say("#爱播")
    check("#爱播：与 #主播 <名字> 的回复完全一致", () => {
      assert.equal(rMine.fnc, "showFollow")
      assert.equal(replyText(rMine), replyText(rDirect))
    })
    const rSwitch = await say("#关注 没人")
    const rAfterSwitch = await say("#爱播")
    check("#关注 不存在的主播：提示找不到，不改已有设置", () => {
      assert.equal(rSwitch.fnc, "follow")
      assert.match(replyText(rSwitch), /没找到/)
      assert.equal(replyText(rAfterSwitch), replyText(rDirect))
    })
    const rUnfollow = await say("#取关")
    await say("#取关")
    const rEmpty = await say("#爱播")
    check("#取关：取消后 #爱播 回到未关注提示", () => {
      assert.equal(rUnfollow.fnc, "unfollow")
      assert.match(replyText(rUnfollow), /已取消关注/)
      assert.match(replyText(rEmpty), /还没有关注/)
    })
  }

  const r2 = await say("#排队 危战")
  check("#排队 危战 命中 menu（单榜）", () => assert.equal(r2.fnc, "menu"))
  const queueCall = sent.renderCalls.at(-1)
  check("队列走图片渲染（模板与数据正确）", () => {
    assert.equal(queueCall?.tpl, "queue/queue")
    assert.equal(queueCall?.data.name, "幽境危战")
    assert.equal(queueCall?.data.total, baseQueuing["幽境危战"], "「共 N 人排队中」= 还没打完的人（与菜单同一口径）")
    assert.equal(queueCall?.data.rows[0].seq, "1")
    /** 表里第一位排队的人（不写死昵称：真实表与合成样本是两批数据） */
    assert.equal(queueCall?.data.rows[0].nickname, FIRST_NICK)
  })
  const r3 = await say("#主播 危战")
  check("#主播 危战 只列该榜主播（图片）", () => {
    assert.equal(r3.fnc, "anchors")
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.tpl, "queue/anchors")
    assert.equal(call?.data.anchors[0].name, FIRST_ANCHOR)
    assert.equal(call?.data.total, BASE_ANCHORS.length)
  })
  const rAll = await say("#主播")
  check("#主播 合并三个榜（去重后少于原始行数）", () => {
    assert.equal(rAll.fnc, "anchors")
    const call = sent.renderCalls.at(-1)
    const names = call?.data.anchors.map(a => a.name) ?? []
    assert.ok(names.length > 0, "没有主播")
    assert.equal(new Set(names).size, names.length, "合并后有重复主播")
    /** 专职与入口都是数组（模板里一项一行），入口项里不该再留「/」分隔符 */
    for (const a of call.data.anchors) {
      assert.ok(Array.isArray(a.duty), `${a.name} 专职应为数组`)
      assert.ok(Array.isArray(a.entry), `${a.name} 入口应为数组`)
      for (const en of a.entry) assert.ok(!/[、]/.test(en) && !/ \/ /.test(en), `${a.name} 入口未拆开：${en}`)
    }
  })
  const rName = await say(`#主播 ${FIRST_ANCHOR}`)
  check("#主播 <名字> 出卡片图，开播状态跟一行文字", () => {
    assert.equal(rName.fnc, "anchors")
    assert.ok(hasImage(rName), "应出主播卡片图")
    const text = msgText(last(rName))
    assert.ok(text.includes("开播状态"), text)
    assert.ok(!text.includes("专职："), "正文不该再重复文本详情")
  })
  const rNobody = await say("#主播 查无此主播")
  check("#主播 <不认识的名字> 给出提示", () => {
    assert.equal(rNobody.fnc, "anchors")
    assert.ok(last(rNobody).includes("没找到"), last(rNobody))
  })
  /**
   * 别名解析：别名必须由**本套件的配置**给出（`anchor_aliases: { 云舟: ["小云"] }`），
   * 而正名必须真的在**这份表**的主播区里——写死「小云 / 云舟」时，
   * 只有拿到合成样本才成立，本机真实表里的主播叫别的名字。
   */
  const aliasOfFirst = (config.anchor_aliases?.[FIRST_ANCHOR] ?? [])[0]
  if (!aliasOfFirst) {
    check("#主播 <别名>：小云 也能查到正名", () => {
      throw new Error(`配置里没有「${FIRST_ANCHOR}」的别名，这条断言的前提没了`)
    })
  } else {
    const rAlias = await say(`#主播 ${aliasOfFirst}`)
    check("#主播 <别名>：小云 也能查到正名", () => {
      assert.equal(rAlias.fnc, "anchors")
      assert.ok(hasImage(rAlias), "别名也要出卡片图")
      assert.ok(!msgText(last(rAlias)).includes("没找到"), msgText(last(rAlias)))
    })
  }
  const rHelp = await say("#排队帮助")
  check("#排队帮助 命中 help 并走帮助图", () => {
    assert.equal(rHelp.fnc, "help")
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.tpl, "queue/help")
    assert.ok((call?.data.helpGroups?.length ?? 0) >= 3, "帮助图没有分组")
  })
  check("帮助只认 #排队帮助：老别名 #排队菜单 / #深渊帮助 / #排队说明 都不再命中", () => {
    for (const msg of ["#排队菜单", "#深渊帮助", "#排队说明", "#深渊菜单"]) {
      assert.equal(matches(msg), false, `${msg} 不该再被本插件接管`)
    }
    assert.equal(matches("#排队帮助"), true, "#排队帮助 必须仍然命中")
  })
  check("渲染请求带上出图分辨率倍数（render_scale）", () => {
    assert.equal(queueCall?.cfg?.scale, DEFAULT_CONFIG.render_scale)
    /** 缺省值与示例配置一致，部署照抄模板即可拿到高清图 */
    assert.ok(Number(exampleConfig.render_scale) > 1, `示例配置的 render_scale 应为高清：${exampleConfig.render_scale}`)
  })
  await check("单榜指令能查到对应榜（#排队 <榜> 与前缀式、后缀式写法）", async () => {
    for (const [cmd, sheet] of [
      ["#排队 危战", "幽境危战"],
      ["#排队 剧诗", "幻想真境剧诗"],
      ["#排队 深渊", "深境螺旋"],
      ["#排队 幽境危战", "幽境危战"],
      ["#排队 幻想真境剧诗", "幻想真境剧诗"],
      ["#排队 3", "深境螺旋"],
      /** 后缀式：与前缀式等价 */
      ["#危战排队", "幽境危战"],
      ["#剧诗排队", "幻想真境剧诗"],
      ["#深渊排队", "深境螺旋"],
      ["#螺旋列表", "深境螺旋"],
    ]) {
      /** 用独立 QQ：本人那一行按群昵称匹配，与后面的写入用例共用 QQ 会串到同一行 */
      const res = await say(cmd, { user_id: "90001", card: "只读查询" })
      assert.equal(res.fnc, "menu", `${cmd} 应命中 menu`)
      assert.equal(sent.renderCalls.at(-1)?.data.name, sheet, `${cmd} 应打开 ${sheet}`)
    }
  })
  check("裸榜名不归本插件接管（避免与 Axiu-Plugin 抢命令）", () => {
    for (const cmd of ["#幽境危战", "#幻想真境剧诗", "#深境螺旋", "#深渊", "#危战", "#剧诗"])
      assert.equal(matches(cmd), false, `${cmd} 不应命中任何本插件规则`)
  })
  check("这几个指令不被本插件的任何规则拦截", () => {
    for (const cmd of [
      "#报名",
      "#报名 幽境危战 甲 云舟 无畏(N5) 低配",
      "#改备注 备注内容",
      /** #我的 的内容归 #排队 */
      "#我的",
      "#深渊报名",
      "#深渊退队",
      "#深渊我的",
      "#深渊主播",
    ])
      assert.equal(matches(cmd), false, `${cmd} 应已移除`)
  })
}

console.log("\n【2】摆数据（测试侧直接写副本）→ 查询生效")
{
  const NICK = "编辑器样本"
  const table = new Table({ file: fixture, backup: false })
  await table.mutate(ctx => {
    const model = ctx.model("幽境危战")
    assert.equal(firstEmptyRow(model), EMPTY, `空行应为第 ${EMPTY} 行`)
    for (const [k, v] of Object.entries({
      nickname: NICK,
      gameName: "样本游戏名",
      anchor: "云舟",
      goal: "无畏(N5)",
      note: "编辑器写入",
    }))
      ctx.setCell("幽境危战", EMPTY, k, v)
  })
  const rows = await readRows("幽境危战")
  check("写入后行数 +1", () => assert.equal(rows.length, baseCount["幽境危战"] + 1))
  check("写入内容正确", () => {
    const row = rows.find(i => i.row === EMPTY)
    assert.ok(row, `第 ${EMPTY} 行没有数据`)
    assert.equal(row.nickname, NICK)
    assert.equal(row.gameName, "样本游戏名")
    assert.equal(row.anchor, "云舟")
    assert.equal(row.goal, "无畏(N5)")
    assert.equal(row.note, "编辑器写入")
  })
  const view = await say("#排队 危战", { user_id: "30001", card: NICK })
  const viewCall = sent.renderCalls.at(-1)
  check("查询能看到新增的人", () => {
    /** 新写的这一行是「排队中」⇒ 排队中人数 +1（口径见 `baseQueuing`） */
    assert.equal(viewCall?.data.total, baseQueuing["幽境危战"] + 1)
    assert.ok(viewCall?.data.rows.some(r => r.nickname === NICK), "列表里没有新写入的人")
  })
  check("本人在列表里被标记（mine）", () => {
    const mineRow = viewCall?.data.rows.find(r => r.mine)
    assert.ok(mineRow, "没有标记出自己那一行")
    assert.equal(mineRow.nickname, NICK)
  })
  const beforeMine = sent.renderCalls.length
  const mine = await say("#排队", { user_id: "30001", card: NICK })
  check("#排队 只发一张图，榜单与本人信息合在一起", () => {
    assert.equal(mine.fnc, "menu")
    /** 只该出这一张图：本人的排队信息不再单独发一张 */
    assert.equal(
      sent.renderCalls.length,
      beforeMine + 1,
      `一次 #排队 只该渲染一张图：${sent.renderCalls.slice(beforeMine).map(c => c.tpl).join(",")}`,
    )
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.tpl, "queue/menu")
    const item = call?.data.mine?.[0]
    assert.ok(item, "菜单图里没有带出本人的排队信息")
    assert.equal(item.sheet, "幽境危战")
    assert.equal(item.row, EMPTY)
    assert.equal(item.nickname, NICK)
    assert.equal(item.gameName, "样本游戏名")
  })
  check("只排了一个榜：附填报入口", () => {
    const text = replyText(mine)
    /** 无自己行的榜不再写「未填/未完成」，只在有明确排队状态时列 */
    assert.ok(!text.includes("未完成："), text)
    /** 群聊只发固定入口页 + 10 位字母数字口令，完整长链接不出现在群里 */
    assert.match(linkUrl(mine), GROUP_ENTRY_RE, linkUrl(mine))
    assert.match(text, GROUP_CODE_RE, text)
    assert.ok(!text.includes("?k="), text)
  })
  /** 能失败：`prepareEntry` 退回"不问编辑器直接拼入口页" ⇒ 这里一次调用都没有 */
  check("口令兑换走了进程内直调（没有回退长链接）", () => {
    assert.ok(linkCalls.length > 0, "编辑器 service 一次都没被调用")
    assert.ok(
      linkCalls.some(c => /^[A-Z0-9]{10}$/.test(String(c.code ?? ""))),
      `调用的口令不像 10 位字母数字：${JSON.stringify(linkCalls)}`,
    )
  })
  // AQ-02：另一个 QQ 用**同一个群昵称**时，不该被当成那一行的主人
  await check("同名的另一个 QQ：拿不到别人已绑定的那一行（AQ-02）", async () => {
    const other = await say("#排队", { user_id: "30099", card: NICK })
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.data.mine?.length ?? 0, 0, `同名的另一个 QQ 不该拿到别人那一行：${JSON.stringify(call?.data.mine)}`)
    const text = replyText(other)
    assert.ok(!/未完成：[^\n；]*幽境危战/.test(text), `幽境危战 是别人填的，对这个人不该算未完成：${text}`)
    const { getStore } = await import("../model/store.js")
    assert.equal((await getStore()).get("幽境危战", "30099"), null, "没有认领就不该记下绑定")
  })
  /** 图与入口必须是**同一条消息**：分成两条会把群里刷成两屏 */
  check("图与填报入口合并在一条消息里（图 + 填写情况 + 长链接）", () => {
    const msg = singleMsg(mine)
    assert.ok(Array.isArray(msg), "应当按片段数组发送")
    assert.equal(msg[0]?.type, "image", JSON.stringify(msg))
    const text = msg.filter(p => typeof p === "string").join("")
    assert.ok(text.includes("点此填表：http://127.0.0.1:"), JSON.stringify(msg))
    assert.ok(!text.includes("/s/"), JSON.stringify(msg))
  })
  // 没配签名密钥时签不出可用身份：宁可说「暂无链接」，也不往群里丢一串打开没用的字符
  await check("发不出可用链接时：写「暂无链接」，既不带地址也不带入口", async () => {
    const saved = config.editor.sign_key
    config.editor.sign_key = ""
    try {
      const out = await say("#排队", { user_id: "30001", card: NICK })
      const text = replyText(out)
      assert.ok(text.includes("暂无链接"), text)
      assert.ok(!/https?:\/\//.test(text), text)
      /** 链接废了也照样与图同一条消息，不额外补一条 */
      assert.ok(hasImage(out), text)
      singleMsg(out)
    } finally {
      config.editor.sign_key = saved
    }
  })
  const noMine = await say("#排队", { user_id: "99999", card: "查无此人" })
  check("表里没有这个人时，菜单图里不带本人信息块", () => {
    assert.equal(noMine.fnc, "menu")
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.tpl, "queue/menu")
    assert.equal(call?.data.mine?.length ?? 0, 0)
  })
  check("表里没有他：附上填报入口（固定页 + 口令）", () => {
    const text = replyText(noMine)
    assert.ok(!/未完成：/.test(text), text)
    assert.match(linkUrl(noMine), GROUP_ENTRY_RE, linkUrl(noMine))
    assert.match(text, GROUP_CODE_RE, text)
  })
  // 已经填过的榜不再写「未填」→ 依旧附链接（已填的内容也要能回去改）
  await check("已经填过的榜不再写「未填」：仍然附填报入口", async () => {
    const table = new Table({ file: fixture, backup: false })
    const added = []
    for (const name of ["幻想真境剧诗", "深境螺旋"]) {
      const row = firstEmptyRow(await readModel(name))
      if (row) added.push({ name, row })
    }
    if (!added.length) {
      console.log("     ⏭ 另外两个榜都没有空行（已排满），跳过本条")
      return
    }
    await table.mutate(ctx => {
      for (const { name, row } of added) ctx.setCell(name, row, "nickname", NICK)
    })
    try {
      /** 同一位成员（30001）：换一个 QQ 用同名卡片不再算同一个人，那一行的归属会互抢（AQ-02） */
      const full = await say("#排队", { user_id: "30001", card: NICK })
      const text = replyText(full)
      for (const { name } of added)
        assert.ok(!new RegExp(`未完成：[^\\n；]*${name}`).test(text), `${name} 刚填上，不该算未完成：${text}`)
      assert.match(linkUrl(full), GROUP_ENTRY_RE, linkUrl(full))
      assert.match(text, GROUP_CODE_RE, text)
    } finally {
      await table.mutate(ctx => {
        for (const { name, row } of added) ctx.clearRow(name, row)
      })
    }
  })
  // 「排队中」这一段（2026-10-18 维护者：「回复消息新增排队中，三者顺序为 1 未填 2 排队中 3 已完成」）
  await check("未完成：有自己那一行但还没完成的榜落在「未完成」，顺序在「已完成」之前", async () => {
    const SHEET = "深境螺旋"
    const table = new Table({ file: fixture, backup: false })
    const row = firstEmptyRow(await readModel(SHEET))
    if (!row) {
      console.log("     ⏭ 表格没有空行，跳过本条")
      return
    }
    try {
      await table.mutate(ctx => {
        ctx.setCell(SHEET, row, "nickname", NICK)
        ctx.setCell(SHEET, row, "status", "排队中")
      })
      const menu = await say("#排队", { user_id: "30001", card: NICK })
      const text = replyText(menu)
      assert.ok(/未完成：[^\n；]*深境螺旋/.test(text), `排队中的榜没写进「未完成」：${text}`)
      assert.ok(!/已完成：[^\n；]*深境螺旋/.test(text), `还在排队不该算已完成：${text}`)
      const at = word => text.indexOf(word)
      if (at("未完成：") >= 0 && at("已完成：") >= 0)
        assert.ok(at("未完成：") < at("已完成："), `顺序不对（未完成 应在 已完成 之前）：${text}`)
    } finally {
      await table.mutate(ctx => ctx.clearRow(SHEET, row))
    }
  })
  // 「已完成」两行文案：主播打完的（表里写的是主播名）和自己点过完成的（表里落成群昵称）
  await check("已完成：主播打完与自己完成都算，并且不再算「未填」", async () => {
    const SHEET = "深境螺旋"
    const table = new Table({ file: fixture, backup: false })
    const row = firstEmptyRow(await readModel(SHEET))
    if (!row) {
      console.log("     ⏭ 表格没有空行，跳过本条")
      return
    }
    try {
      for (const status of ["本人已完成", "云舟"]) {
        await table.mutate(ctx => {
          ctx.setCell(SHEET, row, "nickname", NICK)
          ctx.setCell(SHEET, row, "status", status)
        })
        const menu = await say("#排队", { user_id: "30001", card: NICK })
        const menuText = replyText(menu)
        assert.ok(/已完成：[^\n；]*深境螺旋/.test(menuText), `${status} 应当算已完成：${menuText}`)
        assert.ok(!/未完成：[^\n；]*深境螺旋/.test(menuText), `深境螺旋 不该再算未完成：${menuText}`)
        /** 单榜命令照同一口径走 */
        const one = await say("#排队 深境螺旋", { user_id: "30001", card: NICK })
        const oneText = replyText(one)
        assert.ok(/已完成：[^\n；]*深境螺旋/.test(oneText), `${status}（单榜）应当算已完成：${oneText}`)
        assert.ok(!/未完成：/.test(oneText), `有自己那一行就不该写未完成：${oneText}`)
      }
    } finally {
      await table.mutate(ctx => ctx.clearRow(SHEET, row))
    }
  })
  /** 清空（模拟编辑器里删行） */
  await table.mutate(ctx => ctx.clearRow("幽境危战", EMPTY))
  const after = await readRows("幽境危战")
  check("清空后回到基线人数", () => assert.equal(after.length, baseCount["幽境危战"]))
  check("该行已无数据", () => assert.equal(after.find(i => i.row === EMPTY), undefined))
}

console.log("\n【3】定时任务里没有「队列推送」这回事")
{
  const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "menu"))
  const inst = Object.assign(new app(), { e: makeEvent("#x"), __replies: [] })
  check("pushQueue 已删除（定时推送随 4 条任务一起精简掉）", () => assert.equal(typeof inst.pushQueue, "undefined"))
  check("注册的三条任务是定时检查，不是推送", () => {
    inst.init()
    assert.equal((inst.task ?? []).length, 3)
    for (const t of inst.task) assert.ok(String(t.name).startsWith(TICK_NAME), t.name)
  })
}

console.log("\n【4】进度通知（上一位完成 → 下一位，只写昵称）")
{
  const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "menu"))
  const inst = Object.assign(new app(), { e: makeEvent("#x"), __replies: [] })
  const table = new Table({ file: fixture, backup: false })
  /** 找一对「前一位 + 后面还在排队的人」，@ 需要群里有这个昵称才行 */
  const model = await readModel("幽境危战")
  const rows = model.rows.filter(r => String(r.nickname).trim()).sort((a, b) => a.row - b.row)
  const at = rows.findIndex(r => r.status === "排队中")
  const first = at >= 0 ? rows[at] : null
  const following = first ? rows.slice(at + 1).find(r => r.status === "排队中") : null
  if (!first || !following) {
    console.log("     ⏭ 表里没有「前一位排队中且后面还有人排队」的组合，跳过本条")
  } else {
    MEMBERS[following.nickname] = "30001"
    const before = sent.length
    await inst.tick()
    /** 首轮只记完成基线；清榜/开榜/版更是另一套状态，不能算进完成播报 */
    check("首次轮询只记基线，不发完成播报", () =>
      assert.equal(
        sent.slice(before).filter(m => msgText(m.msg).includes("下一位：")).length,
        0,
        `首轮不该发完成播报：${sent.slice(before).map(m => msgText(m.msg)).join(" || ")}`,
      ),
    )
    const baseline = sent.length
    await table.mutate(ctx => ctx.setCell("幽境危战", first.row, "status", "本人已完成"))
    await inst.tick()
    /** 这一轮可能同时发「榜开启提醒」（某榜刚好翻到已开启）与完成通知，所以按内容找那一条 */
    const notice = sent
      .slice(baseline)
      .map(m => msgText(m.msg))
      .find(t => t.includes(first.nickname) && t.includes("下一位："))
    check("上一位完成后发出一条通知", () => assert.ok(notice, `没有完成通知：${sent.slice(baseline).map(m => msgText(m.msg)).join(" || ")}`))
    /** 一块三行：完成 / 下一位 /（可选）主播；块内换行、块间空行——不再是一整句堆在一起 */
    check("播报是一块三行，不是一整句堆着", () => {
      const block = notice.split("\n")
      assert.ok(block.length >= 2, `没有分行：${JSON.stringify(notice)}`)
      assert.ok(/已完成$/.test(block[0].trim()), `第一行应当是"谁已完成"：${JSON.stringify(block[0])}`)
      assert.ok(/^下一位：/.test(block[1]?.trim() ?? ""), `第二行应当是"下一位"：${JSON.stringify(block[1])}`)
      assert.ok(!block[1].includes("请准备"), `第二行不该再有“请准备”：${JSON.stringify(block[1])}`)
      /** 「下一位」后面**不带（第 N 位）**（维护者：「取消下一位后面的（第x位）」） */
      assert.ok(!/（第\s*\d+\s*位）/.test(block[1]), `「下一位」后面不该再带（第 N 位）：${JSON.stringify(block[1])}`)
    })
    check("通知只写下一位的群昵称，不 @", () => {
      const hit = sent.find(m => msgText(m.msg) === notice)
      const flat = JSON.stringify(hit?.msg)
      assert.ok(msgText(hit.msg).includes(`下一位：${following.nickname}`), flat)
      assert.ok(!flat.includes('"type":"at","qq":"30001"'), `下一位不该被 @：${flat}`)
      assert.ok(flat.includes(first.nickname), flat)
    })
    check("通知发到配置的群", () =>
      assert.equal(sent.find(m => msgText(m.msg) === notice)?.gid, 20000),
    )
    /** 只数完成播报；同一轮可能夹带版本更播报/开榜提醒，不该算进“重复 @” */
    const completionCount = () =>
      sent.filter(m => msgText(m.msg).includes("下一位：")).length
    const again = completionCount()
    await inst.tick()
    check("状态没再变化就不重复 @", () => assert.equal(completionCount(), again))
    const atQqs = msg => (Array.isArray(msg) ? msg : [msg]).filter(p => p?.type === "at").map(p => String(p.qq))
    /** 再触发一次「上一位刚刚完成」，返回那一条完成通知（没发出来就是 null） */
    const completionNotice = async () => {
      /** 先按回"排队中"并 tick 一次：让下一轮重新算作「未完成 → 已完成」 */
      await table.mutate(ctx => ctx.setCell("幽境危战", first.row, "status", "排队中"))
      await inst.tick()
      await table.mutate(ctx => ctx.setCell("幽境危战", first.row, "status", "本人已完成"))
      const mark = sent.length
      await inst.tick()
      return (
        sent
          .slice(mark)
          .find(m => msgText(m.msg).includes("下一位：") && msgText(m.msg).includes(first.nickname)) ?? null
      )
    }
    /** 2026-11-15 维护者：下一位只写群昵称文字，不再 @ */
    await check("下一位只写群昵称，不再 @ 任何人", async () => {
      const rosterQq = MEMBERS[following.nickname]
      const hit = await completionNotice()
      assert.ok(hit, "没发出完成通知")
      const line = msgText(hit.msg)
        .split("\n")
        .find(l => l.startsWith("下一位："))
      assert.equal(line, `下一位：${following.nickname}`, `下一位行不对：${JSON.stringify(line)}`)
      assert.deepEqual(atQqs(hit.msg).filter(q => q === rosterQq), [], `下一位不该 @ ${rosterQq}：${JSON.stringify(hit.msg)}`)
    })
    // 「主播：@…」（2026-10-18 维护者：「下一位添加艾特主播功能。参考模板：xxx已完成，
    await check("播报末尾带「主播：@…」（读下一位那一行选的主播）；选的是「公共队列」时整句不写", async () => {
      const ANCHOR_NAME = "主播样本"
      const ANCHOR_QQ = "30007"
      MEMBERS[ANCHOR_NAME] = ANCHOR_QQ
      try {
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", ANCHOR_NAME))
        const hit = await completionNotice()
        assert.ok(hit, "没发出完成通知")
        assert.ok(/主播：@/.test(msgText(hit.msg)), `没有「主播：@…」那一句：${msgText(hit.msg)}`)
        assert.ok(atQqs(hit.msg).includes(ANCHOR_QQ), `没 @ 到主播：${JSON.stringify(hit.msg)}`)
        /** 顺序：完成 → 下一位 → 主播（主播那行在最后） */
        const lines = msgText(hit.msg).split("\n")
        assert.ok(lines[0].includes("已完成"), `第一行不是"谁已完成"：${JSON.stringify(lines)}`)
        assert.ok(lines[1].startsWith("下一位："), `第二行不是"下一位"：${JSON.stringify(lines)}`)
        assert.ok(lines[2].startsWith("主播："), `第三行不是"主播"：${JSON.stringify(lines)}`)
        /** **只 @，不括注名字**（维护者：「主播后面无需加上括号，填表的人知道自己选的主播是谁」） */
        assert.ok(!/[（(]/.test(lines[2]), `主播后面不该再括注名字：${JSON.stringify(lines[2])}`)
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", "公共队列"))
        const any = await completionNotice()
        assert.ok(any, "没发出完成通知")
        assert.ok(!/主播：/.test(msgText(any.msg)), `「公共队列」不该有主播那一句：${msgText(any.msg)}`)
        assert.ok(!atQqs(any.msg).includes(ANCHOR_QQ), `「公共队列」不该 @ 某位主播：${JSON.stringify(any.msg)}`)
      } finally {
        delete MEMBERS[ANCHOR_NAME]
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", following.anchor))
      }
    })
    // 「已完成 → 排队中」的补充播报（2026-10-18 维护者：「若已完成状态（包含本人或主播完成）变为排队中，
    await check("「已完成 → 排队中」补充播报：请主播 @… 注意；选的是「公共队列」就只说不 @", async () => {
      const ANCHOR_NAME2 = "主播样本二"
      const ANCHOR_QQ2 = "30008"
      MEMBERS[ANCHOR_NAME2] = ANCHOR_QQ2
      /** 让这一行"先完成、再被改回排队"，每一轮都要喂一次快照 */
      const revertNotice = async () => {
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "status", "本人已完成"))
        await inst.tick()
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "status", "排队中"))
        const mark = sent.length
        await inst.tick()
        return sent.slice(mark).find(m => msgText(m.msg).includes("由「已完成」变为「排队中」")) ?? null
      }
      try {
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", ANCHOR_NAME2))
        const hit = await revertNotice()
        assert.ok(hit, "没有「已完成 → 排队中」的补充播报")
        const text = msgText(hit.msg)
        assert.ok(text.includes(following.nickname), `没写是谁：${text}`)
        assert.ok(text.includes("请主播"), `没提主播：${text}`)
        assert.ok(atQqs(hit.msg).includes(ANCHOR_QQ2), `没 @ 到那一行选的主播：${JSON.stringify(hit.msg)}`)
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", "公共队列"))
        const any = await revertNotice()
        assert.ok(any, "「公共队列」时这条播报也该发（只是不 @ 人）")
        assert.ok(!atQqs(any.msg).includes(ANCHOR_QQ2), `「公共队列」不该 @ 某位主播：${JSON.stringify(any.msg)}`)
        assert.ok(msgText(any.msg).includes("请主播注意"), `「公共队列」应当只写"请主播注意"：${msgText(any.msg)}`)
      } finally {
        delete MEMBERS[ANCHOR_NAME2]
        await table.mutate(ctx => ctx.setCell("幽境危战", following.row, "anchor", following.anchor))
      }
    })
    /** 收尾：把状态改回去，源表副本恢复原样 */
    await table.mutate(ctx => ctx.setCell("幽境危战", first.row, "status", first.status))
  }
}

console.log("\n【4.5】开榜播报：末尾 @ 这一榜的主播（表里名字与群里不同时走映射文件）")
{
  const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "menu"))
  const inst = Object.assign(new app(), { e: makeEvent("#x"), __replies: [] })
  const table = new Table({ file: fixture, backup: false })
  const atQqs = msg => (Array.isArray(msg) ? msg : [msg]).filter(p => p?.type === "at").map(p => String(p.qq))
  // 仅幽境危战有休榜期。固定日期并隔离前一段进度轮询记录，确保全年都能走到开榜分支。
  const now = new Date("2026-12-19T16:00:00+08:00")
  const original = await readModel("幽境危战")
  const oldState = config.notifyStatePath
  const oldOption = config.notify.open_anchor
  config.notifyStatePath = path.join(ENV.dir, "open-progress.json")
  try {
    await table.mutate(ctx => {
      for (const row of original.rows) ctx.setCell(original.name, row.row, "status", "等待开启")
    })
    const target = await readModel(original.name)
    assert.equal(sheetOpenOf(target, now), false)
    assert.equal(queuedInSheet(target).length, 0)
    const anchors = target.anchors.map(a => String(a?.name ?? "").trim()).filter(Boolean)
    const row = target.rows.find(r => String(r.nickname ?? "").trim())
    /** 先 tick 一次把"这一榜还没开"记进基线（首次只记基线、不发消息），再放一个人排队 */
    await inst.tick(now, "daily")
    const openIt = async () => {
      const mark = sent.length
      await table.mutate(ctx => ctx.setCell(target.name, row.row, "status", "排队中"))
      await inst.tick(now, "daily")
      return (
        sent
          .slice(mark)
          .find(m => msgText(m.msg).includes(`【${target.name}】开榜提醒`)) ?? null
      )
    }
    const closeIt = async () => {
      await table.mutate(ctx => ctx.setCell(target.name, row.row, "status", "等待开启"))
      await inst.tick(now, "daily")
    }
    /** 表里名字 == 群里名字：直接按名字查到 QQ（「云舟」就是这种） */
    const FIRST = anchors[0]
    MEMBERS[FIRST] = "41001"
    /** 特殊名字：表里写 SECOND、群里叫「群里的另一个名字」——登记在 data/anchor-names.json 里 */
    const SECOND = anchors[1] ?? anchors[0]
    const ALIAS = `${SECOND}（群里的名字）`
    MEMBERS[ALIAS] = "41002"
    /** 第三位（有的话）故意**两边都不登记**：只写名字、不发 @ */
    const THIRD = anchors[2] ?? ""
    const namesFile = config.anchorNamesPath
    await fs.mkdir(path.dirname(namesFile), { recursive: true })
    /** 先登记映射，第一条开榜播报就能验证特殊名字 */
    await fs.writeFile(namesFile, JSON.stringify({ version: 2, anchors: { "41002": [SECOND] } }, null, 2), "utf8")
    const first = await openIt()
    await check("开榜播报末尾有「本榜主播：」那一行，主播区里每一位都写上了", () => {
      assert.ok(first, "没发出开榜播报")
      const text = msgText(first.msg)
      assert.ok(text.includes("本榜主播："), `没有主播那一行：${text}`)
      /** 能对上 QQ 的主播是 @ 片段，客户端显示群名片；测试里按 QQ 也算“写上了” */
      const ats = new Set(atQqs(first.msg))
      const expected = new Map([
        [FIRST, "41001"],
        [SECOND, "41002"],
      ])
      for (const a of anchors) {
        const shown = text.includes(a) || (expected.has(a) && ats.has(expected.get(a)))
        assert.ok(shown, `没写上主播「${a}」：${text}`)
      }
    })
    await check("名字对得上的主播：@ 到了（表里名字 == 群里名字）", () => {
      assert.ok(atQqs(first.msg).includes("41001"), `没 @ 到 ${FIRST}：${JSON.stringify(first.msg)}`)
    })
    await check("两边都登记不上的人：只写名字、不发 @", () => {
      if (!THIRD) return
      assert.ok(!atQqs(first.msg).includes("41003"), JSON.stringify(first.msg))
      assert.ok(msgText(first.msg).includes(THIRD), `连名字都没写：${msgText(first.msg)}`)
    })
    await check("特殊名字：按 data/anchor-names.json 的映射 @ 到群里那个人", () => {
      if (SECOND === FIRST) return
      assert.ok(atQqs(first.msg).includes("41002"), `没按映射 @ 到人：${JSON.stringify(first.msg)}`)
    })
    /** 同一周期清空再排队：不能再次开榜播报 */
    await closeIt()
    const second = await openIt()
    await check("同一周期清空再排队：不重复开榜播报", () => assert.equal(second, null))
    /** 开关关掉（锅巴里那个 `notify.open_anchor`）：播报照发，但不再有主播那一行 */
    config.notify.open_anchor = false
    await table.mutate(ctx => ctx.setCell(target.name, row.row, "status", "排队中"))
    const model = await readModel(target.name)
    const mark = sent.length
    await notifyOpenSheets([model], [target.name], [20000], now)
    const third =
      sent
        .slice(mark)
        .find(m => msgText(m.msg).includes(`【${target.name}】开榜提醒`)) ?? null
    await check("锅巴里关掉「开榜播报 @ 本榜主播」：照旧播报，但一个字都不 @ 主播", () => {
      assert.ok(third, "关掉开关之后连播报都不发了")
      assert.ok(!msgText(third.msg).includes("本榜主播："), `关掉了还是加了那一行：${msgText(third.msg)}`)
      for (const qq of ["41001", "41002"]) assert.ok(!atQqs(third.msg).includes(qq), JSON.stringify(third.msg))
    })
    await fs.rm(namesFile, { force: true })
  } finally {
    config.notifyStatePath = oldState
    config.notify.open_anchor = oldOption
    await table.mutate(ctx => {
      for (const row of original.rows) ctx.setCell(original.name, row.row, "status", row.status)
    })
  }
}

console.log("\n【5】按 QQ 定位（改了群名片也认人）")
{
  const { getStore } = await import("../model/store.js")
  const store = await getStore()
  const table = new Table({ file: fixture, backup: false })
  const QQ = "40001"
  const OLD = "改名之前的旧名片"
  const NEW = "改名之后的新名片"
  const model = await readModel("幽境危战")
  const row = firstEmptyRow(model)
  await table.mutate(ctx => {
    ctx.setCell("幽境危战", row, "nickname", OLD)
    ctx.setCell("幽境危战", row, "gameName", "游戏名不该被动")
  })
  store.set("幽境危战", QQ, { row, nickname: OLD })
  await store.save()
  const res = await say("#排队", { user_id: QQ, card: NEW })
  check("QQ 绑定命中：发 #排队 照样带出本人的排队信息", () => {
    assert.equal(res.fnc, "menu")
    const call = sent.renderCalls.at(-1)
    assert.equal(call?.tpl, "queue/menu")
    assert.equal(call?.data.mine?.[0]?.row, row)
  })
  await check("QQ 绑定命中：表里一个字都没改（插件只读）", async () => {
    const after = await readModel("幽境危战")
    const item = after.rows.find(r => r.row === row)
    assert.equal(item.nickname, OLD)
    assert.equal(item.gameName, "游戏名不该被动")
  })
  check("QQ 绑定命中：图里显示的是表里的昵称，不是群名片", () => {
    assert.equal(sent.renderCalls.at(-1)?.data.mine?.[0]?.nickname, OLD)
  })
  check("QQ 绑定命中：绑定记录里的昵称刷新成新名片", () => {
    assert.equal(store.get("幽境危战", QQ)?.nickname, NEW)
  })
  /** 收尾：清掉这一行与绑定 */
  await table.mutate(ctx => ctx.clearRow("幽境危战", row))
  store.dropRow("幽境危战", row)
  store.del("幽境危战", QQ)
  await store.save()
}

console.log("\n【6】原表格未被触碰")
{
  const after = await fs.readFile(SOURCE)
  check("源表格哈希未变", () => assert.equal(sha256(after), sourceHash))
}

// 【7】`#排队同步名单`：主人手动推一次名单
console.log("\n【7】`#排队同步名单`：主人手动推一次名单")
{
  const app = APPS.find(C => (new C().rule ?? []).some(r => String(r.fnc) === "rosterSync"))
  const pushes = () => rosterCalls.length
  check("规则已注册、且是主人专用", () => {
    assert.ok(app, "没有 #排队同步名单 这个入口")
    const rule = (new app().rule ?? []).find(r => String(r.fnc) === "rosterSync")
    assert.equal(rule.permission, "master", JSON.stringify(rule))
    assert.ok(new RegExp(rule.reg).test("#排队同步名单"), String(rule.reg))
  })
  /** 主人：真推一次（临时把群号与成员补齐，这个套件的配置本来不含 roster.group） */
  const groupBefore = String(config.roster?.group ?? "")
  config.roster.group = "20000"
  MEMBERS["同步测试"] = "30009"
  const before = pushes()
  const asMaster = await say("#排队同步名单", { user_id: "10000", card: "主人", isMaster: true })
  check("主人：真推了一次，并回执同步了几人", () => {
    assert.equal(asMaster.fnc, "rosterSync")
    assert.equal(pushes(), before + 1, `实际推了 ${pushes() - before} 次`)
    /** 人数按这个套件当前的群名单算（前面的 @ 用例会往里补人，别写死 1） */
    const want = Object.keys(MEMBERS).length
    assert.ok(last(asMaster).includes(`已更新：${want} 人`), `人数不对：${last(asMaster)}（群名单里 ${want} 人）`)
  })
  /** 非主人：一个请求都不发（handler 里那道 `e.isMaster` 闸） */
  const beforeMember = pushes()
  const asMember = await say("#排队同步名单", { user_id: "30001", card: "普通群友" })
  check("非主人：不推、只回一句拒绝", () => {
    assert.equal(asMember.fnc, "rosterSync")
    assert.equal(pushes(), beforeMember, "非主人却把名单推出去了")
    assert.ok(/主人/.test(last(asMember)), last(asMember))
  })
  config.roster.group = ""
  const beforeSkipped = pushes()
  const noGroup = await say("#排队同步名单", { user_id: "10000", card: "主人", isMaster: true })
  check("没配群号：提示主人设置来源群，隐藏内部配置键，且不发请求", () => {
    assert.equal(pushes(), beforeSkipped, "没配群号却发了请求")
    assert.match(last(noGroup), /设置群成员名单来源群/)
    assert.doesNotMatch(last(noGroup), /roster/)
  })
  config.roster.group = groupBefore
  delete MEMBERS["同步测试"]
}

// 【8】`#排队` 前补推名单：**本群守卫的兜底**
console.log("\n【8】`#排队` 前补推名单（新人的链接不能一开局就只读）")
{
  const { forgetRoster } = await import("../model/roster.js")
  const pushes = () => rosterCalls.length
  const groupBefore = String(config.roster?.group ?? "")
  config.roster.group = "20000"
  MEMBERS["刚进群的人"] = "30077"
  /** 清掉内存里的名单 ⇒ 模拟"这个人不在已有名单里"（新人的现场就是这样） */
  forgetRoster()
  const before = pushes()
  const joined = await say("#排队", { user_id: "30077", card: "刚进群的人" })
  check("发送者不在已有名单里 ⇒ `#排队` 顺手补推一次名单，再发链接", () => {
    assert.equal(joined.fnc, "menu")
    assert.equal(pushes(), before + 1, `实际推了 ${pushes() - before} 次`)
  })
  const seeded = pushes()
  const again = await say("#排队", { user_id: "30077", card: "刚进群的人" })
  check("名单里已经有他 ⇒ 不再补推（省下一次全群扫描）", () => {
    assert.equal(again.fnc, "menu")
    assert.equal(pushes(), seeded, "名单里有他却又推了一次")
  })
  config.roster.group = ""
  const noGroup = pushes()
  await say("#排队", { user_id: "30088", card: "没人认识的号" })
  check("没配群号 ⇒ 不补推（这条兜底只在本群守卫用得上时才做）", () => {
    assert.equal(pushes(), noGroup, "没配群号却发了请求")
  })
  config.roster.group = groupBefore
  delete MEMBERS["刚进群的人"]
}

resetEditorService()
await finish()
console.log(`测试产物：${fixture}`)
