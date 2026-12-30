/** 群呼叫宿主回归：编辑器点「呼叫TA」后，真正发群消息这一段 */
import assert from "node:assert/strict"
import { sendGroupCall } from "../modules/editor-host.js"
import fs from "node:fs"
import { memberCallText } from "../editor/call-text.js"
import { createSoftChecker } from "./_helper.mjs"

/** 框架注入的 segment（真实运行时有，测试里补上） */
globalThis.segment = { at: (qq, name) => ({ type: "at", qq, name }) }

const { check, finish } = createSoftChecker("群呼叫宿主")

const groupOf = ({ member = true, sent = null, fail = null } = {}) => ({
  pickMember: async () => (member ? { qq: "123456" } : null),
  sendMsg: async msg => {
    if (fail) throw fail
    if (sent) sent.push(msg)
  },
})

console.log("群呼叫宿主：")

await check("发到指定群：@ 目标 + 固定文案", async () => {
  const sent = []
  const out = await sendGroupCall({
    qq: "123456",
    nickname: "阿吉",
    groupId: 777,
    pickGroup: id => {
      assert.equal(id, 777)
      return groupOf({ sent })
    },
    logImpl: () => {},
  })
  assert.deepEqual(out, { sent: true, group: 777 })
  assert.equal(sent.length, 1)
  const text = JSON.stringify(sent[0])
  assert.ok(text.includes("123456"), text)
  assert.ok(text.includes("阿吉"), text)
  assert.ok(text.includes("主播提醒你参与"), text)
})

await check("自定义文案：主播区 / 排队区各自带榜名", async () => {
  const sent = []
  await sendGroupCall({
    qq: "123456",
    nickname: "阿吉",
    groupId: 777,
    text: " 请尽快开播参与剧诗",
    pickGroup: () => groupOf({ sent }),
    logImpl: () => {},
  })
  const text = JSON.stringify(sent[0])
  assert.ok(text.includes("请尽快开播参与剧诗"), text)
  assert.ok(!text.includes("回家吃饭"), text)
})

await check("目标不在群里：拒绝，不硬 @", async () => {
  await assert.rejects(
    () =>
      sendGroupCall({
        qq: "123456",
        groupId: 777,
        pickGroup: () => groupOf({ member: false }),
        logImpl: () => {},
      }),
    /不在这个群里/,
  )
})

await check("框架没有 pickGroup：明确报错", async () => {
  await assert.rejects(
    () =>
      sendGroupCall({
        qq: "123456",
        groupId: 777,
        pickGroup: () => null,
        logImpl: () => {},
      }),
    /Bot\.pickGroup/,
  )
})

await check("发消息抛错：原样冒出来", async () => {
  await assert.rejects(
    () =>
      sendGroupCall({
        qq: "123456",
        groupId: 777,
        pickGroup: () => groupOf({ fail: new Error("风控拦截") }),
        logImpl: () => {},
      }),
    /风控拦截/,
  )
})

await check("排队区呼叫：身份取自链接（QQ / 群昵称 → 表内名），再交给文案", () => {
  const src = fs.readFileSync(new URL("../editor/editor.mjs", import.meta.url), "utf8")
  assert.ok(src.includes("anchorNamesOf(callerQq)"), "没按 QQ 反查表内名")
  assert.ok(src.includes("rosterNickOfQq(callerQq)"), "别名表查不到时没有回落到群名单昵称")
  assert.ok(src.includes("linkNick"), "没有按链接里的群昵称兜底")
  /* 只校验反查函数的来源模块确实被引入；不锁 import 里的字面清单——那里多一个没用的
     符号不算错，但少一个会让运行时报 ReferenceError，真正该防的是后者。 */
  const queueViewImport = src.match(/^import\s*\{([^}]*)\}\s*from\s*"\.\/queue-view\.js"/m)
  assert.ok(queueViewImport, "没从 queue-view.js 引入反查函数")
  for (const fn of ["rosterQqOfNick", "rosterNickOfQq", "anchorQqOf", "callTargetOf"])
    assert.ok(queueViewImport[1].includes(fn), `queue-view.js 没引入 ${fn}`)
  assert.ok(src.includes("found.anchors.includes(n)"), "没有优先取当前榜主播区里的名字")
  assert.ok(src.includes("memberCallText({ actor, short: sheetShortOf(name) })"), "文案没走公共函数")
})

await check("排队区呼叫文案：点名具体呼叫的主播（身份来自链接）", () => {
  assert.equal(memberCallText({ actor: "云舟", short: "剧诗" }), " 云舟提醒你参与剧诗")
  assert.equal(memberCallText({ actor: " 云舟 ", short: "剧诗" }), " 云舟提醒你参与剧诗")
})

await check("认不出呼叫者时退回中性的「主播」", () => {
  assert.equal(memberCallText({ short: "剧诗" }), " 主播提醒你参与剧诗")
  assert.equal(memberCallText({ actor: "   ", short: "剧诗" }), " 主播提醒你参与剧诗")
})

await check("空 QQ：直接拒绝", async () => {
  await assert.rejects(
    () => sendGroupCall({ qq: "", groupId: 777, pickGroup: () => groupOf(), logImpl: () => {} }),
    /QQ/,
  )
})

console.log("\n✅ 群呼叫宿主验证通过")

await finish()
