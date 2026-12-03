/** 开播推送合并卡：onLivePush 处理函数（只认开播、超时与失败都返回 null、注入渲染器可测） */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { ensureEnv } from "./env.mjs"
import { createChecker } from "./_helper.mjs"

const { check, finish } = createChecker("推送合并卡")

const ENV = await ensureEnv({ prefix: "abyss-live-push-", cloud: false })
const { createLivePush, installLivePush, mentionsOf } = await import("../modules/live-push.js")
const { setLiveAlert } = await import("../model/live-alerts.js")

const models = () => [
  {
    name: "幽境危战",
    anchors: [{ name: "云舟", recommend: "强烈推荐", duty: "打桩", entry: ["B站https://live.bilibili.com/1960", "https://space.bilibili.com/1001"] }],
    rows: [
      { nickname: "甲", anchor: "云舟", status: "排队中" },
      { nickname: "乙", anchor: "云舟", status: "已完成" },
    ],
  },
]

const snapshot = {
  rooms: { 1001: { uid: "1001", roomId: "1960", uname: "云舟", title: "今晚打一晚", area: "虚拟主播 · 原神", cover: "https://i0.hdslb.com/1.jpg", liveStatus: 1 } },
  byRoom: { 1960: { uid: "1001", roomId: "1960", uname: "云舟", title: "今晚打一晚", area: "虚拟主播 · 原神", cover: "https://i0.hdslb.com/1.jpg", liveStatus: 1 } },
  checkedAt: 1,
}

const makePush = ({ render, timeout, source = { fetch: async () => snapshot } } = {}) => {
  const calls = []
  const push = createLivePush({
    loadModels: async () => models(),
    source,
    render: async (...args) => {
      calls.push(args)
      return render ? render(...args) : { type: "image", file: "segment" }
    },
    version: "abyss-queue 4.8.0",
    timeout,
  })
  return { push, calls }
}

console.log("【1】只在开播时出图，数据来自快照，渲染器拿到完整主播信息")
{
  await check("phase=end：直接返回 null，不加载表也不渲染", async () => {
    let loaded = 0
    let rendered = 0
    const push = createLivePush({
      loadModels: async () => {
        loaded++
        return models()
      },
      source: { fetch: async () => snapshot },
      render: async () => {
        rendered++
        return { type: "image" }
      },
    })
    assert.equal(await push({ phase: "end", roomId: 1960, uid: 1001 }), null)
    assert.equal(loaded, 0)
    assert.equal(rendered, 0)
  })

  await check("phase=start：封面 / 标题 / 分区 / 链接都来自快照，名字来自表", async () => {
    const { push, calls } = makePush()
    const out = await push({ phase: "start", roomId: 1960, uid: 1001, title: "钩子里的标题" })
    assert.deepEqual(out, [{ type: "image", file: "segment" }])
    assert.equal(calls.length, 1)
    const [list, name, options] = calls[0]
    assert.equal(name, "云舟")
    assert.equal(list[0].name, "幽境危战")
    assert.equal(options.version, "abyss-queue 4.8.0")
    assert.equal(options.live.state, "live")
    assert.equal(options.live.cover, "https://i0.hdslb.com/1.jpg")
    assert.equal(options.live.title, "今晚打一晚")
    assert.equal(options.live.area, "虚拟主播 · 原神")
    assert.equal(options.live.link, "https://live.bilibili.com/1960")
  })

  await check("快照拿不到：仍出图，标题退回钩子里的、封面空（模板回落首字）", async () => {
    const { push, calls } = makePush({ source: { fetch: async () => null } })
    await push({ phase: "start", roomId: 1960, uid: 1001, title: "钩子里的标题" })
    assert.equal(calls[0][2].live.title, "钩子里的标题")
    assert.equal(calls[0][2].live.cover, "")
    assert.equal(calls[0][2].live.area, "")
  })

  await check("表里找不到这个房间：返回 null，不渲染", async () => {
    const { push, calls } = makePush()
    assert.equal(await push({ phase: "start", roomId: 9999 }), null)
    assert.equal(calls.length, 0)
  })

  await check("uid 命中但没有房间号：仍然能出图", async () => {
    const { push, calls } = makePush({ source: { fetch: async () => ({ rooms: { 1001: snapshot.rooms[1001] }, byRoom: {} }) } })
    await push({ phase: "start", uid: "1001" })
    assert.equal(calls.length, 1)
    assert.equal(calls[0][2].live.uid, "1001")
  })
}

console.log("【2】失败与超时都不打断推送")
{
  await check("渲染抛错：吞掉并返回 null，只记一条 warn", async () => {
    const warned = []
    const saved = globalThis.logger
    globalThis.logger = { warn: msg => warned.push(msg) }
    try {
      const { push } = makePush({ render: async () => { throw new Error("puppeteer 挂了") } })
      assert.equal(await push({ phase: "start", roomId: 1960, uid: 1001 }), null)
      assert.ok(warned.some(msg => /推送合并卡生成失败/.test(msg)), `应当记一条 warn：${warned.join(" | ")}`)
    } finally {
      globalThis.logger = saved
    }
  })

  await check("渲染超时：按无内容处理，不拖住 LinkFlow", async () => {
    const { push } = makePush({ render: () => new Promise(() => {}), timeout: 30 })
    const started = Date.now()
    assert.equal(await push({ phase: "start", roomId: 1960, uid: 1001 }), null)
    assert.ok(Date.now() - started < 1000, "超时后应立即返回")
  })

  await check("同一房间重复调用：同一时间只渲染一次", async () => {
    let rendered = 0
    const push = createLivePush({
      loadModels: async () => models(),
      source: { fetch: async () => snapshot },
      render: async () => {
        rendered++
        await new Promise(resolve => setTimeout(resolve, 30))
        return { type: "image" }
      },
    })
    const [first, second] = await Promise.all([
      push({ phase: "start", roomId: 1960, uid: 1001 }),
      push({ phase: "start", roomId: 1960, uid: 1001 }),
    ])
    assert.equal(rendered, 1)
    assert.deepEqual(first, [{ type: "image" }])
    assert.equal(second, null)
  })
}

console.log("【3】注册到 LinkFlow 的追加点")
{
  await check("installLivePush：把处理函数交给 source.onPush，并原样返回取消函数", async () => {
    const registered = []
    const off = () => {}
    const source = {
      onPush: fn => {
        registered.push(fn)
        return off
      },
    }
    const result = installLivePush({ source })
    assert.equal(registered.length, 1)
    assert.equal(typeof registered[0], "function")
    assert.equal(result, off)
  })

  await check("source.onPush 抛错：吞掉并返回空的取消函数", () => {
    const source = {
      onPush: () => {
        throw new Error("桥接坏了")
      },
    }
    const off = installLivePush({ source })
    assert.equal(typeof off, "function")
    assert.equal(off(), undefined)
  })

  await check("queue 的 tick 每次都会补绑一次：LinkFlow 晚加载 / 热重载都能接上", () => {
    const source = fs.readFileSync(path.resolve(import.meta.dirname, "../apps/queue.js"), "utf8")
    assert.match(source, /liveSource\.sync\(\)/)
    assert.doesNotMatch(
      source,
      /const boundBefore = liveSource\.pushBound/,
      "绑没绑由 sync 自己判断，tick 不再自己记状态",
    )
    const bridge = fs.readFileSync(path.resolve(import.meta.dirname, "../model/live-source.js"), "utf8")
    assert.match(bridge, /#boundBridge = null/, "要记住绑到的是哪个 LinkFlow 实例")
    assert.match(bridge, /this\.#boundBridge !== bridge/, "换实例时要重绑")
  })
}


console.log("【4】开播 @ 名单：按群、按榜、只 @ 还在排队且开了提醒的人")
{
  const { installFrameworkStubs } = await import("./_helper.mjs")
  installFrameworkStubs({ members: { 甲: "10001", 乙: "10002" } })
  /* 绑定文件：第 3 行的「甲」绑的是 10004，群昵称同样是「甲」的是 10001 */
  const os = await import("node:os")
  const { config } = await import("../components/config.js")
  const storeFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abyss-push-store-")), "bindings.json")
  fs.writeFileSync(storeFile, JSON.stringify({ version: 1, table: "幽境危战", binds: { 幽境危战: { 10004: { row: 7, nickname: "甲" } } }, queueFront: {} }))
  config.storePath = storeFile
  const table = new Map([
    [
      "幽境危战",
      {
        name: "幽境危战",
        anchors: [{ name: "云舟", entry: ["B站https://live.bilibili.com/1960", "https://space.bilibili.com/1001"] }],
        rows: [
          { row: 3, nickname: "甲", anchor: "云舟", status: "排队中" },
          { row: 4, nickname: "乙", anchor: "云舟", status: "排队中" },
          { row: 5, nickname: "丙", anchor: "澄川", status: "排队中" },
          { row: 6, nickname: "甲", anchor: "云舟", status: "已完成" },
          { row: 7, nickname: "甲", anchor: "云舟", status: "排队中" },
        ],
      },
    ],
  ])
  const view = { sheet: "幽境危战", anchor: "云舟" }

  await check("mentionsOf：没给群号 → 不 @ 任何人", async () => {
    assert.deepEqual(await mentionsOf({ models: table, view }), [])
  })

  await check("mentionsOf：没人开这个榜的提醒 → 空数组", async () => {
    assert.deepEqual(await mentionsOf({ models: table, view, groupId: 100 }), [])
  })

  await check("mentionsOf：开了提醒 → 只 @ 排队中且选了这位主播的人（去重）", async () => {
    setLiveAlert("10001", "幽境危战", true)
    setLiveAlert("10002", "幽境危战", true)
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    assert.equal(out.length, 2, JSON.stringify(out))
    assert.deepEqual(out.map(seg => seg.qq ?? seg.data?.qq), ["10001", "10002"])
  })

  await check("mentionsOf：提醒只对开了的那个榜生效", async () => {
    setLiveAlert("10001", "深境螺旋", true)
    setLiveAlert("10001", "幽境危战", false)
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    assert.equal(out.length, 1, JSON.stringify(out))
    assert.equal(out[0].qq ?? out[0].data?.qq, "10002")
  })

  await check("mentionsOf：有行号绑定就优先用绑定，昵称撞车也能 @ 对人", async () => {
    setLiveAlert("10004", "幽境危战", true)
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    const qqs = out.map(seg => seg.qq ?? seg.data?.qq)
    assert.ok(qqs.includes("10004"), `第 7 行绑的是 10004，应当 @ 到他：${JSON.stringify(qqs)}`)
    assert.equal(qqs.filter(q => q === "10004").length, 1, "同一个人只 @ 一次")
    setLiveAlert("10004", "幽境危战", false)
  })

  await check("mentionsOf：处理函数把 @ 段和图一起返回", async () => {
    setLiveAlert("10001", "幽境危战", true)
    const push = createLivePush({
      loadModels: async () => table,
      source: { fetch: async () => snapshot },
      render: async () => ({ type: "image", file: "segment" }),
    })
    const out = await push({ phase: "start", roomId: 1960, uid: 1001, groupId: 100 })
    assert.equal(out[0].type, "image")
    assert.ok(out.some(seg => (seg.type ?? "") === "at"), JSON.stringify(out))
  })
}

console.log("【5】爱播：关注了这位主播的人也被 @（不看榜、不要求在排队）")
{
  const { installFrameworkStubs } = await import("./_helper.mjs")
  installFrameworkStubs({ members: { 甲: "10001", 乙: "10002", 丁: "10003" } })
  const fs = await import("node:fs")
  const os = await import("node:os")
  const path = await import("node:path")
  const { config } = await import("../components/config.js")
  config.liveFollowPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abyss-push-follow-")), "live-follow.json")
  /* 关注时写的是别名「小云」，主播表里的名字是「云舟」：按规范名比较才能 @ 到 */
  config.anchor_aliases = { 云舟: ["小云"] }
  const { followAnchor } = await import("../model/live-follow.js")

  const table = new Map([
    [
      "幽境危战",
      {
        name: "幽境危战",
        anchors: [{ name: "云舟", entry: ["B站https://live.bilibili.com/1960"] }],
        rows: [{ row: 3, nickname: "甲", anchor: "云舟", status: "排队中" }],
      },
    ],
  ])
  const view = { sheet: "幽境危战", anchor: "云舟" }
  const qqsOf = list => list.map(seg => seg.qq ?? seg.data?.qq)

  setLiveAlert("10001", "幽境危战", false)
  setLiveAlert("10002", "幽境危战", false)
  setLiveAlert("10004", "幽境危战", false)
  followAnchor("10003", "小云")
  await check("关注时写的是别名，开播时也 @ 得到（按规范名比较）", async () => {
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    assert.deepEqual(qqsOf(out), ["10003"], JSON.stringify(out))
  })

  await check("关注者同时在排队且开了提醒 → 只 @ 一次", async () => {
    followAnchor("10001", "云舟")
    setLiveAlert("10001", "幽境危战", true)
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    assert.deepEqual(qqsOf(out), ["10001", "10003"], JSON.stringify(out))
  })

  await check("关注者不在这个群 → 不 @（避免 @ 空气）", async () => {
    followAnchor("10009", "云舟")
    const out = await mentionsOf({ models: table, view, groupId: 100 })
    assert.deepEqual(qqsOf(out), ["10001", "10003"], JSON.stringify(out))
  })

  await check("关注了别的主播 → 这条推送里不 @", async () => {
    const other = await mentionsOf({ models: table, view: { ...view, anchor: "澄川" }, groupId: 100 })
    assert.deepEqual(qqsOf(other), [], JSON.stringify(other))
  })
}

await finish()