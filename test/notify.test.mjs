/** 隔离配置必须最先就位：ESM 的静态 import 先于顶层代码执行， */
import { ensureEnv } from "./env.mjs"
// 定时通知回归：三条定时任务（进度 / 每日 / 名单）各管一类事
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createChecker, installFrameworkStubs, requireSource } from "./_helper.mjs"
import { registerEditorService, resetEditorService } from "../editor/service.js"
import { DEFAULT_CONFIG } from "../components/config.js"
import { TICK_NAME } from "../modules/notify.js"
import { ATTACK_VERSION_MESSAGE, ATTACK_VERSION_START } from "../components/attack.js"
import { QUEUED, WAITING, statusOf } from "../modules/progress.js"

const SOURCE = await requireSource()
const { check, finish } = createChecker("定时通知")

// 每日整理与名单同步都已经是**进程内直调**（`model/editor-commands.js` / `model/roster.js` →
const tidyCalls = []
registerEditorService({
  tidy: async (caller, body) => {
    tidyCalls.push({ caller, body })
    return { ok: true, moved: 0, tidied: [] }
  },
  roster: async () => ({ ok: true, renamed: 0, removed: 0 }),
})

/** 通知群：@ 人的名单（群昵称 → QQ）由桩动态提供，内容在用例里补 */
const MEMBERS = { 名单样本甲: "11001", 名单样本乙: "11002" }

const ENV = await ensureEnv({
  prefix: "abyss-queue-notify-",
  extra: {
    notify: { enable: true, groups: [20000] },
    roster: { group: "20000", at: "05:00" },
    anchor_aliases: {},
  },
})
await fs.promises.copyFile(SOURCE, ENV.fixture)
const sha256 = buf => createHash("sha256").update(buf).digest("hex")
const fixtureHash = sha256(fs.readFileSync(ENV.fixture))

/** 固定成"两个榜都已开启"的日历：沿用编辑器那套 剧诗=每月 1 号 4 点 / 螺旋=16 号 4 点 */
const D1 = new Date(2026, 9, 20, 12, 0, 0) // 20 号：剧诗已开、螺旋已开（>=16 号 4 点）
const D2 = new Date(2026, 9, 10, 12, 0, 0) // 10 号：剧诗已开、螺旋未开（<16 号 4 点）

const sent = installFrameworkStubs({ members: MEMBERS })

const { config } = await import("../components/config.js")
const { AbyssQueueQuery } = await import("../apps/queue.js")
const { Table } = await import("../model/table.js")
const { defaultStatusOf, localDayKey } = await import("../modules/progress.js")
const { at, mentionParts } = await import("../components/notify-send.js")

/** 状态文件落点：`ensureEnv` 已经按 ABYSS_QUEUE_STATE_FILE 指到临时目录（配置里没有这个键） */
const STATE = config.notifyStatePath
const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8"))
  } catch {
    return null
  }
}
/** 一次 tick：返回**本轮新发**的消息（把上一次的收件箱长度记下来做差） */
const tick = async (now = D1, kind = "all") => {
  const before = sent.length
  await new AbyssQueueQuery().tick(now, kind)
  return sent.slice(before).map(m => ({ gid: m.gid, text: flat(m.msg) }))
}
const flat = msg =>
  Array.isArray(msg)
    ? msg
        .map(p => (typeof p === "string" ? p : p?.type === "at" ? `@${p.qq}` : JSON.stringify(p)))
        .join("")
    : String(msg)

const model = async sheet => new Table({ file: ENV.fixture, backup: false }).read(({ models }) => models.get(sheet))
/** 表里"排队中"的人（提醒应当 @ 的正是他们） */
const queuedNames = async sheet => (await model(sheet)).rows.filter(r => r.status === QUEUED).map(r => r.nickname)

console.log(`源表格：${SOURCE}\n测试副本：${ENV.fixture}\n状态文件：${STATE}\n`)

/* ------------------------------ 用例 ------------------------------ */

console.log("【1】三条定时任务各管一类事")
{
  const inst = new AbyssQueueQuery()
  inst.init()
  check("注册的任务恰好 3 条：进度 / 每日 / 名单", () => {
    assert.equal(inst.task?.length ?? 0, 3, `实际 ${(inst.task ?? []).map(t => t.name).join(",")}`)
  })
  check("三条 cron 分别取 notify.crons.progress / notify.crons.daily / roster.cron", () => {
    assert.equal(inst.task?.[0]?.cron, config.notify.crons.progress)
    assert.equal(inst.task?.[1]?.cron, config.notify.crons.daily)
    assert.equal(inst.task?.[2]?.cron, config.roster.cron)
    for (const t of inst.task) assert.ok(String(t.name).startsWith(TICK_NAME), `任务名不对：${t.name}`)
  })
  check("没有再注册别的定时任务", () => {
    const names = (inst.task ?? []).map(t => t.name)
    for (const gone of ["深渊排队推送", "排队完成情况轮询", "月末排队催办", "群成员名单同步"])
      assert.ok(!names.includes(gone), `仍然注册着「${gone}」：${names.join(",")}`)
  })
  check("默认 cron 与示例配置一致", () => {
    assert.equal(DEFAULT_CONFIG.notify.crons.progress, "*/3 * * * *")
    assert.equal(DEFAULT_CONFIG.notify.crons.daily, "0 * * * *")
    assert.equal(DEFAULT_CONFIG.roster.cron, "0 5 * * *")
    assert.equal(DEFAULT_CONFIG.notify.cron, undefined, "旧的单条 notify.cron 应当已删除")
  })
}

console.log("\n【2】榜开启提醒")
{
  /** 首个 tick：只记基线（不提醒），避免首次部署就炸群 */
  await tick(D1)
  check("首次 tick 只记基线：不发任何消息", () => assert.equal(sent.length, 0, flat(sent[0]?.msg ?? "")))
  check("状态文件里记下了每个榜的开启状态", () => {
    const open = readState()?.open
    assert.ok(open && typeof open === "object", JSON.stringify(readState()))
    for (const name of ["幻想真境剧诗", "幽境危战", "深境螺旋"]) assert.equal(typeof open[name], "boolean", name)
  })
  check("剧诗已开启（每月 1 号 4 点后：无「等待开启」语义）", () => assert.equal(readState().open["幻想真境剧诗"], true))
  // 构造"上一轮还没开"：既把布尔标记按回 false，也把已提醒周期改成旧 key。
  const state = readState()
  state.open["幻想真境剧诗"] = false
  state.openNotified["幻想真境剧诗"] = "2000-01"
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), "utf8")
  const before = sent.length
  const out = await tick(D1)
  check("false→true：发出一条开启提醒", () => assert.equal(sent.length, before + 1, `实际新增 ${sent.length - before} 条`))
  const notice = out[0]?.text ?? ""
  check("文案写清是哪个榜开了", () => assert.ok(notice.includes("幻想真境剧诗"), notice))
  check("发到 notify.groups 配的群", () => assert.equal(out[0]?.gid, 20000))
  const queued = await queuedNames("幻想真境剧诗")
  const doneNames = (await model("幻想真境剧诗")).rows.filter(r => r.status !== QUEUED && r.status !== WAITING).map(r => r.nickname)
  check("提醒 @ 的正是该榜排队中的人", () => {
    assert.ok(queued.length, "样本里没有排队中的人")
    for (const name of queued) assert.ok(notice.includes(name), `漏了「${name}」：${notice}`)
  })
  check("已完成 / 等待开启的人一个都不 @", () => {
    for (const name of new Set(doneNames)) assert.ok(!notice.includes(name), `不该 @「${name}」：${notice}`)
  })
  check("文案里写明还有多少人、开榜时间与留意顺序", () => {
    assert.ok(notice.includes(String(queued.length)), notice)
    assert.ok(/开榜时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(notice), notice)
    assert.ok(/请留意自己的顺序/.test(notice), notice)
  })
  check("主播行前不再多一个空行", () => assert.ok(!notice.includes("\n\n"), JSON.stringify(notice)))
  const again = sent.length
  await tick(D1)
  check("再 tick 一次：不重复发（true→true 不提醒）", () => assert.equal(sent.length, again + 0, flat(sent.at(-1)?.msg ?? "")))
  check("开启状态已落盘为 true", () => assert.equal(readState().open["幻想真境剧诗"], true))
}

console.log("\n【3】重启不重复")
{
  /** 状态文件保留，重建插件实例（等价于重启进程）再跑一轮 */
  const state = readState()
  const hadOpen = Object.values(state.open).filter(Boolean).length
  check("重启前状态文件里确实有已开启的榜（否则这条用例是空转）", () => assert.ok(hadOpen > 0, JSON.stringify(state.open)))
  const before = sent.length
  await tick(D1)
  check("重建实例后 tick：不再重复发开启提醒", () => assert.equal(sent.length, before, flat(sent.at(-1)?.msg ?? "")))
}

console.log("\n【4】一直处于开启状态：不发提醒（避免首次部署炸群）")
{
  /** 场景：库里的榜一直开着（`open` 为 true），重复 tick 一次都不该有提醒 */
  const state = readState()
  state.open["幽境危战"] = true
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), "utf8")
  const before = sent.length
  await tick(D1)
  check("已开启的榜不提醒", () => assert.equal(sent.length, before, flat(sent.at(-1)?.msg ?? "")))
  check("那一榜的开启标记保持 true", () => assert.equal(readState().open["幽境危战"], true))
}

console.log("\n【5】开榜时间判定（与编辑器的同名口径一致）")
{
  check("剧诗：每月 1 号 4 点开，任何一天都默认「排队中」", () => {
    assert.equal(defaultStatusOf("幻想真境剧诗", new Date(2026, 9, 3, 2, 0, 0)), QUEUED)
    assert.equal(defaultStatusOf("幻想真境剧诗", new Date(2026, 9, 28, 23, 0, 0)), QUEUED)
  })
  check("螺旋：跟剧诗一样没有「等待开启」，清榜周期只看 16 号 4 点", () => {
    assert.equal(defaultStatusOf("深境螺旋", new Date(2026, 9, 16, 3, 59, 0)), QUEUED)
    assert.equal(defaultStatusOf("深境螺旋", new Date(2026, 9, 16, 4, 0, 0)), QUEUED)
    assert.equal(defaultStatusOf("深境螺旋", new Date(2026, 9, 20, 0, 0, 0)), QUEUED)
    assert.equal(defaultStatusOf("深境螺旋", new Date(2026, 9, 1, 0, 0, 0)), QUEUED)
  })
  check("危战：按 42 天周期（开放期排队中，等待期等待开启）", () => {
    assert.equal(defaultStatusOf("幽境危战", new Date(2026, 9, 20, 12, 0, 0)), QUEUED)
    assert.equal(defaultStatusOf("幽境危战", new Date(2026, 10, 5, 12, 0, 0)), WAITING)
  })
}

console.log("\n【5.1】@ 片段：不重复昵称")
{
  const dir = new Map([["名单样本甲", "11001"]])
  check("能对上 QQ 时只发 @，后面不再重复昵称", () => {
    const parts = mentionParts("名单样本甲", dir)
    assert.equal(parts.length, 1, JSON.stringify(parts))
  })
  check("名单里没有的人仍退回纯文本", () => {
    assert.deepEqual(mentionParts("查无此人", dir), ["查无此人"])
  })
}

console.log("\n【6】月末催办：到点后当天只发一次")
{
  /** 前置自检：这条用例只在"运行时配置真的开了月末催办"时才有意义 */
  check("月末催办处于开启状态（否则下面几条是空转）", () =>
    assert.equal(config.notify.monthly_enable, true),
  )
  /** 月末那天：到 monthly_at 之前不发，到点后发一次，再 tick 不重复 */
  const last = new Date(2026, 9, 31, 13, 0, 0)
  const beforeAt = new Date(2026, 9, 31, 9, 0, 0)
  const state = readState()
  delete state.daily.monthly
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), "utf8")
  const early = sent.length
  await tick(beforeAt)
  check(`未到 monthly_at（${config.notify.monthly_at}）不发催办`, () =>
    assert.equal(sent.length, early, flat(sent.at(-1)?.msg ?? "")),
  )
  const first = sent.length
  await tick(last)
  const mout = sent.slice(first).map(m => flat(m.msg))
  check("到点后发出剧诗清榜提醒", () => {
    assert.ok(mout.length >= 1, JSON.stringify(mout))
    assert.ok(mout.some(m => m.includes("清榜提醒")), JSON.stringify(mout))
  })
  const again = sent.length
  await tick(new Date(2026, 9, 31, 23, 30, 0))
  check("同一天再 tick：不重复发", () => assert.equal(sent.length, again, flat(sent.at(-1)?.msg ?? "")))
  await check("不是月末的日子不发（10 月 30 日）", async () => {
    const s = readState()
    delete s.daily.monthly
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2), "utf8")
    const n = sent.length
    await tick(new Date(2026, 9, 30, 23, 30, 0))
    assert.equal(sent.length, n, flat(sent.at(-1)?.msg ?? ""))
  })
}

console.log("\n【7】群成员名单同步：到点后当天只发一次")
{
  /** 名单有「一天只扫一次」的冷却（`ROSTER_MIN_INTERVAL_MS`）：本套件在别的日子
   *  tick 过，前面几轮可能已经推过名单。这里清掉缓存与落盘文件，让这条用例
   *  只测「每日时刻」这件事，不被冷却拦住。 */
  const { forgetRoster } = await import("../model/roster.js")
  forgetRoster()
  try {
    fs.rmSync(config.rosterPath, { force: true })
  } catch {}
  const state = readState()
  delete state.daily.roster
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), "utf8")
  const early = sent.length
  await tick(new Date(2026, 9, 20, 4, 0, 0))
  check("未到 05:00 不同步名单", () =>
    assert.equal(sent.length, early, flat(sent.at(-1)?.msg ?? "")),
  )
  const synced = await tick(new Date(2026, 9, 20, 5, 30, 0))
  check("到点后同步一次并记下当天标记", () =>
    assert.equal(
      readState().daily.roster,
      "2026-10-20",
      `tick 的名单结果是 ${JSON.stringify(synced?.roster)}；` +
        `roster.group=${JSON.stringify(config.roster?.group)}；` +
        `roster.json 存在=${fs.existsSync(config.rosterPath)}`,
    ),
  )
  const again = sent.length
  await tick(new Date(2026, 9, 20, 18, 0, 0))
  check("同一天再 tick：不再同步", () => {
    assert.equal(sent.length, again, flat(sent.at(-1)?.msg ?? ""))
    assert.equal(readState().daily.roster, "2026-10-20")
  })
}

// 【8】三条任务各算各的：patch 只交自己那几个字段，写盘时不整份覆盖
console.log("\n【8】三条任务各算各的：patch 只含自己那几个字段")
{
  const { tickTasks } = await import("../modules/notify.js")
  const models = await new Table({ file: ENV.fixture, backup: false }).read(({ models }) => [...models.values()])
  const prev = readState()
  const daily = tickTasks({ prev, models, now: D1, kind: "daily" })
  check("daily 只交 open / openNotified，不碰进度字段", () =>
    assert.deepEqual(Object.keys(daily.patch).sort(), ["open", "openNotified"]),
  )
  const progress = tickTasks({ prev, models, now: D1, kind: "progress" })
  check("progress 只交 rows / shape / at，不碰待发提醒", () =>
    assert.deepEqual(Object.keys(progress.patch).sort(), ["at", "rows", "shape"]),
  )
  const roster = tickTasks({ prev, models, now: D1, kind: "roster" })
  check("roster 自己不算任何待写字段", () => assert.deepEqual(Object.keys(roster.patch), []))

  const before = sent.length
  await tick(new Date(2026, 9, 20, 12, 5, 0), "progress")
  check("progress 轮次不重发 daily 记过的开榜提醒", () =>
    assert.equal(sent.length, before, flat(sent.at(-1)?.msg ?? "")),
  )
  check("daily 记下的开榜键还在", () =>
    assert.ok(Object.hasOwn(readState().openNotified ?? {}, "幻想真境剧诗")),
  )
}

// 【7b】每日整理：沿用内部的 05:00 时刻，当天只调一次
console.log("\n【7b】每日整理：到点后当天只做一次")
{
  // 挑一个**本套件没用过**的日子（10-26）：当天标记天然是空的，所以"没做 / 做了 / 不重复做"
  const DAY = new Date(2026, 9, 26, 0, 0, 0)
  const calls = () => tidyCalls.length
  const at = (h, m) => new Date(DAY.getFullYear(), DAY.getMonth(), DAY.getDate(), h, m, 0)
  const beforeCalls = calls()
  await tick(at(4, 0))
  check("未到 05:00 不整理", () => {
    assert.equal(calls(), beforeCalls, "还没到点就调了编辑器")
    assert.notEqual(readState().daily.tidy, "2026-10-26")
  })
  await tick(at(5, 30))
  check("到点后整理一次，并记下当天标记", () => {
    assert.equal(calls(), beforeCalls + 1, `实际调了 ${calls() - beforeCalls} 次`)
    assert.deepEqual(tidyCalls.at(-1)?.body, { sheet: "" }, "整理的入参不对（不给 sheet = 整理所有榜）")
    assert.equal(readState().daily.tidy, "2026-10-26")
  })
  await tick(at(18, 0))
  check("同一天再 tick：不再整理", () => {
    assert.equal(calls(), beforeCalls + 1, `同一天又调了 ${calls() - beforeCalls - 1} 次`)
    assert.equal(readState().daily.tidy, "2026-10-26")
  })
}

console.log("\n【8】状态文件是唯一的去重依据（不会写到别处）")
{
  check("每榜开启状态与当天标记都在 state_file 里", () => {
    assert.ok(path.resolve(STATE).startsWith(path.resolve(ENV.dir)), STATE)
    const s = readState()
    for (const k of ["rows", "open", "daily"]) assert.ok(s[k] && typeof s[k] === "object", `${k} 不在状态文件里`)
  })
  check("被测表格没被插件改过（插件只读）", () =>
    assert.equal(sha256(fs.readFileSync(ENV.fixture)), fixtureHash),
  )
}

console.log("\n【9】notify.enable = false：三条 @ 通知一条都不发")
{
  const { notifyGroups } = await import("../components/notify-send.js")
  const withGroups = notifyGroups()
  check("开着时按 notify.groups 取群号", () => assert.deepEqual(withGroups, [20000]))
  config.notify.enable = false
  check("关掉后群号列表为空（tick 里那道 `if (!groups.length) return` 就兜住了）", () =>
    assert.deepEqual(notifyGroups(), []),
  )
  check("关掉只影响通知，不动 roster.group（名单同步照旧）", () =>
    assert.equal(String(config.roster?.group ?? ""), "20000"),
  )
  // 这条是**异步**的（里面要 tick），必须 `await`：不 await 的话它会飘到本次检查之后才跑，
  await check("tick 不因关闭而改表、也不发消息", async () => {
    const before = sent.length
    await tick(new Date(2026, 9, 21, 12, 0, 0))
    assert.equal(sent.length, before, flat(sent.at(-1)?.msg ?? ""))
    assert.equal(sha256(fs.readFileSync(ENV.fixture)), fixtureHash)
  })
  // 关掉通知**不连带停掉**每日整理：它不发给群（口径见 components/notify-send.js），
  /** 同样挑一个没用过的日子（10-27），保证这条不是在"当天已经做过"的场景上空转 */
  const tidiesBefore = tidyCalls.length
  await tick(new Date(2026, 9, 27, 6, 0, 0))
  check("关掉通知之后：每日整理照旧做（它不发给群）", () => {
    assert.equal(tidyCalls.length, tidiesBefore + 1, "关掉通知之后每日整理被连带停掉了")
    assert.equal(readState().daily.tidy, "2026-10-27")
  })
  config.notify.enable = true
}

// 【10】主播区插一行：走真表、真 tick（`insertRows` 就是 `/api/anchors` 用的同一条插行路径）
console.log("\n【10】主播区插一行（真实插行）不误报完成")
{
  const table = new Table({ file: ENV.fixture, backup: false })
  const NOW = new Date(2026, 9, 27, 12, 0, 0)
  const SHEETS = ["幻想真境剧诗", "幽境危战", "深境螺旋"]
  /** 找一对相邻的「已完成 → 排队中」：整体下移一格后，完成的那位正好落到排队那位的旧行号上 */
  let target = null
  for (const name of SHEETS) {
    const rows = (await model(name)).rows.filter(r => String(r.nickname ?? "").trim()).sort((a, b) => a.row - b.row)
    for (let i = 0; i + 1 < rows.length; i++) {
      const [prev, next] = [rows[i], rows[i + 1]]
      if (statusOf(prev.status) === "done" && statusOf(next.status) === "queued" && next.row === prev.row + 1) {
        target = { sheet: name, pending: next.nickname, row: next.row }
        break
      }
    }
    if (target) break
  }
  if (!target) {
    console.log("     ⏭ 三个榜里都没有「已完成 → 排队中」的相邻行，跳过本条")
  } else {
    const before = await model(target.sheet)
    const beforeRows = before.rows.filter(r => String(r.nickname ?? "").trim())
    const beforeHeader = before.headerRow
    const settled = await tick(NOW)
    await check("插行之前：这一轮没有待发的通知（基线已经跟上）", () => assert.deepEqual(settled, []))
    /** 真实的"新增主播"：在最后一位主播下面插一行（表头及以下整体下移） */
    await table.mutate(ctx => {
      const m = ctx.model(target.sheet)
      ctx.insertRows(target.sheet, m.headerRow, 1, { mergeTemplateRow: m.anchors.at(-1)?.row ?? 0 })
      ctx.setRef(target.sheet, `A${m.headerRow}`, "合成新主播")
    })
    const after = await model(target.sheet)
    const afterRows = after.rows.filter(r => String(r.nickname ?? "").trim())
    await check("插行确认：表头与成员整体下移一格，昵称序列一个都没变（即复审那个形状）", () => {
      assert.equal(after.headerRow, beforeHeader + 1, "表头没有跟着下移")
      assert.deepEqual(
        afterRows.map(r => r.nickname),
        beforeRows.map(r => r.nickname),
        "昵称序列变了，这条用例就没造出复审的形状",
      )
      for (const [i, row] of afterRows.entries())
        assert.equal(row.row, beforeRows[i].row + 1, `第 ${i + 1} 位没有下移一格`)
    })
    const shifted = await tick(NOW)
    await check("插行这一轮：一条通知都不发（不把早已完成的人报成刚完成）", () =>
      assert.deepEqual(shifted, [], `误发了：${JSON.stringify(shifted.map(m => m.text))}`),
    )
    /** 基线已跟上：新行号上真正完成一位，播报必须是他 */
    const doneRow = target.row + 1
    await table.mutate(ctx => ctx.setCell(target.sheet, doneRow, "status", "本人已完成"))
    const completed = await tick(NOW)
    await check("基线跟上之后：真正的完成照常播报，报的是刚完成的那个人", () => {
      const texts = completed.map(m => m.text)
      assert.equal(texts.length, 1, `应当只有一条完成播报：${JSON.stringify(texts)}`)
      assert.ok(texts[0].includes(target.pending), `播报里没有刚完成的人：${texts[0]}`)
      assert.ok(texts[0].includes("已完成"), texts[0])
    })
  }
}

await check("版更播报只在版更当天发一次，下一轮不重复", async () => {
  const state = readState() ?? {}
  state.attackVersion = 0
  fs.writeFileSync(STATE, JSON.stringify(state))
  const first = await tick(new Date(ATTACK_VERSION_START.getTime() + 5 * 60 * 1000))
  const second = await tick(new Date(ATTACK_VERSION_START.getTime() + 10 * 60 * 1000))
  const hits = [...first, ...second].map(m => m.text).filter(text => text.includes(ATTACK_VERSION_MESSAGE))
  assert.equal(hits.length, 1, `版更播报重复了：${JSON.stringify(hits)}`)
})

await check("at 从 globalThis.segment 取消息段，并带显示名", () => {
  const saved = globalThis.segment
  try {
    globalThis.segment = { at: (qq, name) => ({ type: "at", qq, name }) }
    assert.deepEqual(at("11001", "名单样本甲"), { type: "at", qq: "11001", name: "名单样本甲" })
  } finally {
    globalThis.segment = saved
  }
})

await check("at 拿不到 segment 时退化为 CQ 码，不再发纯文本 @", () => {
  const saved = globalThis.segment
  try {
    globalThis.segment = undefined
    assert.equal(at("11001", "名单样本甲"), "[CQ:at,qq=11001]")
  } finally {
    globalThis.segment = saved
  }
})

await ENV.cloud?.close()
await finish()
resetEditorService()
