/** 完成情况菜单：只选人，不选状态 */
import assert from "node:assert/strict"
import { bootPage, makeData, makeFakeTimers } from "./page-vm.mjs"
import { shared } from "./plugin.mjs"

const { createChecker } = await shared("test/_helper.mjs")
const { check, finish } = createChecker("完成情况菜单")

/** 打开某一行的状态选择器，把选项文字一起取回来 */
async function openStatusPicker({ goal, perm, sheet = "绝境攻炼", status, temp, attackVersions } = {}) {
  const data = makeData(perm)
  data.sheets[0].name = sheet
  data.sheets[0].rows[0].goal = goal
  if (status !== undefined) data.sheets[0].rows[0].status = status
  if (temp !== undefined) data.sheets[0].statusTemp = temp
  if (attackVersions !== undefined) {
    data.sheets[0].options = { ...data.sheets[0].options, attackVersions }
  }
  const timers = makeFakeTimers()
  const h = bootPage({ timers, dataFor: () => data })
  await h.ready()
  const tr = h.rowNo(10)
  h.openPicker(tr, "status")
  const all = [...h.el("picker").querySelectorAll(".opt")]
  const options = all.filter(n => !n.dataset.doneVer).map(n => h.textOf(n).trim())
  const versionButtons = all.filter(n => n.dataset.doneVer)
  const versions = versionButtons.map(n => h.textOf(n).trim())
  return { options, versions, versionButtons, h, timers, data }
}

await check("菜单里不再有「等待开启 / 排队中」，只有本人已完成与本榜主播", async () => {
  const { options } = await openStatusPicker({ goal: "7.1/7.2/7.3模式｜满星章", status: "排队中" })
  assert.ok(!options.includes("等待开启"), `不该出现「等待开启」：${options.join(" / ")}`)
  assert.ok(!options.includes("排队中"), `不该出现「排队中」：${options.join(" / ")}`)
  assert.deepEqual(options, ["本人已完成", "云舟", "竹风"], `选项是 ${options.join(" / ")}`)
})

await check("普通榜与攻炼同一套（不因榜单变形）", async () => {
  const { options } = await openStatusPicker({ goal: "困难模式｜满星章", sheet: "幻想真境剧诗", status: "" })
  assert.deepEqual(options, ["本人已完成", "云舟", "竹风"], `选项是 ${options.join(" / ")}`)
})

await check("本人视图下也是同一套", async () => {
  const { options } = await openStatusPicker({
    goal: "7.1/7.2模式｜满星章",
    perm: { role: "self", nick: "甲", readonly: false },
  })
  assert.deepEqual(options, ["本人已完成", "云舟", "竹风"], `选项是 ${options.join(" / ")}`)
})

await check("本周期临时成员单独一组，带紫色玻璃类名", async () => {
  const { options, h } = await openStatusPicker({
    goal: "7.1模式｜满星章",
    status: "",
    temp: ["临时帮忙的阿花"],
  })
  assert.ok(options.includes("临时帮忙的阿花"), `临时成员没进菜单：${options.join(" / ")}`)
  const temp = h.el("picker").querySelector(".opt.temp")
  assert.ok(temp, "临时成员没有 temp 类名（紫色玻璃胶囊）")
  assert.equal(h.textOf(temp).trim(), "临时帮忙的阿花")
})

await check("已完成的行多一个「改回排队中」入口，未完成的行没有", async () => {
  /** 已完成的行不在排队表里（渲染时被滤掉），入口在右栏「已完成」列表 → 抽屉里的那一格 */
  const data = makeData()
  data.sheets[0].name = "绝境攻炼"
  data.sheets[0].rows[0].goal = "7.1模式｜满星章"
  data.sheets[0].rows[0].status = "7.1云舟"
  const timers = makeFakeTimers()
  const h = bootPage({ timers, dataFor: () => data })
  await h.ready()
  h.doneRow(10).onclick({ stopPropagation() {} })
  h.el("msBody").querySelector('[data-pick="status"]').onclick({ stopPropagation() {} })
  const done = [...h.el("picker").querySelectorAll(".opt")].map(n => h.textOf(n).trim())
  assert.ok(done.includes("改回排队中"), `已完成的行没有改回入口：${done.join(" / ")}`)
  const queued = await openStatusPicker({ goal: "7.1模式｜满星章", status: "排队中" })
  assert.ok(!queued.options.includes("改回排队中"), `排队中的行不该有改回入口：${queued.options.join(" / ")}`)
})

await check("单版本攻炼行点主播名落表带版本（7.1云舟）", async () => {
  const { h, timers } = await openStatusPicker({ goal: "7.1模式｜满星章", status: "" })
  h.pickOption(h.rowNo(10), "status", "云舟")
  timers.advance(3100)
  await h.ready()
  const sent = h.posts("api/save").at(-1)
  assert.ok(sent, "没有发出保存请求")
  assert.equal(sent.body.rows[0].values.status, "7.1云舟", `落表值不对：${JSON.stringify(sent.body.rows[0].values)}`)
})

await check("攻炼的复合状态按段拆开：排队行不把整串当已选，也不给「改回排队中」", async () => {
  // 服务端把攻炼状态拼成 `7.2排队中 7.3等待开启`（版本+状态词，空白分段）。
  const { options, h } = await openStatusPicker({ goal: "7.2模式｜满星章", status: "7.2排队中 7.3等待开启" })
  assert.ok(!options.includes("改回排队中"), `排队行不该有改回入口：${options.join(" / ")}`)
  const count = h.textOf(h.el("picker").querySelector(".pkcount")).trim()
  assert.equal(count, "已选 0", `已选计数不对：${count}`)
})

await check("攻炼复合状态点人：单版本行自动记该版本，不丢版本前缀", async () => {
  const { h, timers } = await openStatusPicker({ goal: "7.2模式｜满星章", status: "7.2排队中 7.3等待开启" })
  h.pickOption(h.rowNo(10), "status", "云舟")
  timers.advance(3100)
  await h.ready()
  const sent = h.posts("api/save").at(-1)
  assert.ok(sent, "没有发出保存请求")
  assert.equal(sent.body.rows[0].values.status, "7.2云舟", `落表值不对：${JSON.stringify(sent.body.rows[0].values)}`)
})

await check("攻炼里带版本的人名按人认：已完成段能点亮对应主播", async () => {
  /** 已完成的行不在排队表里，入口在右栏「已完成」列表 → 抽屉里的那一格 */
  const data = makeData()
  data.sheets[0].name = "绝境攻炼"
  data.sheets[0].rows[0].goal = "7.2模式｜满星章"
  data.sheets[0].rows[0].status = "7.0云舟 7.1竹风"
  const timers = makeFakeTimers()
  const h = bootPage({ timers, dataFor: () => data })
  await h.ready()
  h.doneRow(10).onclick({ stopPropagation() {} })
  h.el("msBody").querySelector('[data-pick="status"]').onclick({ stopPropagation() {} })
  const options = [...h.el("picker").querySelectorAll(".opt")].map(n => h.textOf(n).trim())
  assert.ok(options.includes("改回排队中"), `已完成的行没有改回入口：${options.join(" / ")}`)
  const on = [...h.el("picker").querySelectorAll(".opt.on")].map(n => h.textOf(n).trim())
  assert.deepEqual(on.sort(), ["竹风", "云舟"].sort(), `已选中的是 ${on.join(" / ")}`)
})

await check("已完成落表成群昵称后，「本人已完成」仍算选中，再点一下能去掉", async () => {
  /**
   * 用户报的问题：排队表里点了「本人已完成」，保存后服务端把这一格写成这一行的群昵称
   * （`editor/actions.js` 的 `statusWithSelfDone`），行就进了「已完成」列表。
   * 再打开那一格时，值已经是「甲」而不是「本人已完成」——如果菜单只看字面值，
   * 「本人已完成」就是灭的，菜单里又没有「甲」这颗胶囊，于是无法取消。
   */
  const data = makeData({ role: "self", nick: "甲", readonly: false })
  data.sheets[0].rows[0].status = "甲"
  const timers = makeFakeTimers()
  const h = bootPage({ timers, dataFor: () => data })
  await h.ready()
  h.doneRow(10).onclick({ stopPropagation() {} })
  h.el("msBody").querySelector('[data-pick="status"]').onclick({ stopPropagation() {} })
  const btn = [...h.el("picker").querySelectorAll(".opt")].find(n => h.textOf(n).trim() === "本人已完成")
  assert.ok(btn, "菜单里没有「本人已完成」")
  assert.ok(btn.classList.contains("on"), "已写成群昵称的本人完成没有显示为选中，再点也去不掉")
  btn.onclick({ stopPropagation() {} })
  const cell = h.el("msBody").querySelector('[data-pick="status"]')
  assert.ok(h.textOf(cell).includes("排队中"), `点掉后应回到排队中，实际是「${h.textOf(cell).trim()}」`)
})

await check("攻炼版本多选：未选完成人时版本置灰，勾 7.1 只记 7.1，未来 7.3 置灰", async () => {
  const attackVersions = [
    { version: "7.1", preset: "7.1模式", open_at: "2000-01-01 10:00" },
    { version: "7.2", preset: "7.2模式", open_at: "2000-01-01 10:00" },
    { version: "7.3", preset: "7.3模式", open_at: "2999-01-01 10:00" },
  ]
  const { h, timers, versionButtons, versions } = await openStatusPicker({
    goal: "7.1/7.2/7.3模式｜满星章",
    status: "7.1排队中 7.2排队中 7.3等待开启",
    attackVersions,
  })
  assert.deepEqual(versions, ["7.1模式", "7.2模式", "7.3模式"])
  assert.ok(versionButtons.every(b => b.disabled), "还没点完成人时版本应置灰")
  h.pickOption(h.rowNo(10), "status", "云舟")
  const btns = () => [...h.el("picker").querySelectorAll("[data-done-ver]")]
  assert.equal(btns()[0].disabled, false, "选完成人后可勾已开放版本")
  assert.equal(btns()[1].disabled, false)
  assert.equal(btns()[2].disabled, true, "未来版本应置灰")
  btns()[0].onclick({ stopPropagation() {} })
  timers.advance(3100)
  await h.ready()
  const sent = h.posts("api/save").at(-1)
  assert.ok(sent, "没有发出保存请求")
  assert.equal(sent.body.rows[0].values.status, "7.1云舟 7.2排队中 7.3等待开启", `落表值不对：${JSON.stringify(sent.body.rows[0].values)}`)
})

await check("攻炼版本多选：别人已完成的版本置灰保留，另记竹风的 7.2", async () => {
  const attackVersions = [
    { version: "7.1", preset: "7.1模式", open_at: "2000-01-01 10:00" },
    { version: "7.2", preset: "7.2模式", open_at: "2000-01-01 10:00" },
    { version: "7.3", preset: "7.3模式", open_at: "2999-01-01 10:00" },
  ]
  const { h, timers } = await openStatusPicker({
    goal: "7.1/7.2/7.3模式｜满星章",
    status: "7.1云舟 7.2排队中 7.3等待开启",
    attackVersions,
  })
  const btns = () => [...h.el("picker").querySelectorAll("[data-done-ver]")]
  assert.ok(btns()[0].classList.contains("on"), "云舟完成的 7.1 应回显为选中")
  assert.equal(btns()[0].disabled, false)
  h.pickOption(h.rowNo(10), "status", "云舟")
  assert.equal(btns()[0].disabled, true, "取消选云舟后，7.1 是他人的完成，应置灰")
  assert.ok(!btns()[0].classList.contains("on"), "置灰的他人完成版本不该亮选中态")
  h.pickOption(h.rowNo(10), "status", "竹风")
  assert.equal(btns()[0].disabled, true, "7.1 仍属云舟，保持置灰")
  assert.equal(btns()[1].disabled, false, "竹风可以勾 7.2")
  btns()[1].onclick({ stopPropagation() {} })
  timers.advance(3100)
  await h.ready()
  const sent = h.posts("api/save").at(-1)
  assert.ok(sent, "没有发出保存请求")
  assert.equal(sent.body.rows[0].values.status, "7.1云舟 7.2竹风 7.3等待开启", `落表值不对：${JSON.stringify(sent.body.rows[0].values)}`)
})

await check("攻炼版本多选：取消自己的 7.1 不会改写竹风的 7.2", async () => {
  const attackVersions = [
    { version: "7.1", preset: "7.1模式", open_at: "2000-01-01 10:00" },
    { version: "7.2", preset: "7.2模式", open_at: "2000-01-01 10:00" },
    { version: "7.3", preset: "7.3模式", open_at: "2999-01-01 10:00" },
  ]
  const { h, timers } = await openStatusPicker({
    goal: "7.1/7.2/7.3模式｜满星章",
    status: "7.1云舟 7.2竹风 7.3等待开启",
    attackVersions,
  })
  const btns = () => [...h.el("picker").querySelectorAll("[data-done-ver]")]
  assert.equal(btns()[0].disabled, false)
  assert.equal(btns()[1].disabled, false)
  btns()[0].onclick({ stopPropagation() {} })
  timers.advance(3100)
  await h.ready()
  const sent = h.posts("api/save").at(-1)
  assert.ok(sent, "没有发出保存请求")
  assert.equal(sent.body.rows[0].values.status, "7.1排队中 7.2竹风 7.3等待开启", `落表值不对：${JSON.stringify(sent.body.rows[0].values)}`)
})

await finish()
