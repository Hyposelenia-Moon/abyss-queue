/** 直播桥接：LinkFlow 数据源（api:1 快照）、开播事件入缓存、只读 api:1 与队列视图 */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { config } from "../components/config.js"
import { createChecker, installFrameworkStubs } from "./_helper.mjs"

const { check, finish } = createChecker("直播桥接")

const root = fs.mkdtempSync(path.join(os.tmpdir(), "abyss-live-bridge-"))
const stateFile = path.join(root, "anchor-live.json")

/** LinkFlow 的假桥接：api:1，只有快照与两条订阅 */
const makeBridge = ({ rooms = {}, byRoom = {}, snapshot = null } = {}) => {
  const calls = { snapshot: [], push: [] }
  let onStart = null
  let onPush = null
  let current = { rooms, byRoom, checkedAt: 1 }
  return {
    api: 1,
    version: "3.4.2",
    calls,
    getSnapshot: async query => {
      calls.snapshot.push(query)
      return snapshot ?? current
    },
    onLiveStart: fn => {
      onStart = fn
      return () => {
        onStart = null
      }
    },
    onLivePush: fn => {
      onPush = fn
      calls.push.push(fn)
      return () => {
        onPush = null
      }
    },
    emitStart: info => onStart?.(info),
    emitPush: ctx => onPush?.(ctx),
    setSnapshot: next => {
      current = next
    },
    pushCount: () => calls.push.length,
  }
}

const room = (uid, roomId, liveStatus, extra = {}) => ({
  uid: String(uid),
  roomId: String(roomId),
  uname: `主播${uid}`,
  title: "深渊排队中",
  cover: `https://i0.hdslb.com/${uid}.jpg`,
  liveStatus,
  liveTime: 1_700_000_000_000,
  area: "虚拟主播 · 原神",
  ...extra,
})

const entryModels = () => [
  {
    name: "幽境危战",
    anchors: [{ name: "云舟", recommend: "强烈推荐", duty: "打桩", entry: ["B站https://live.bilibili.com/1960"] }],
    rows: [],
  },
]

/** 只给 uid 的表：用来测 #batch 的桥接与回落 */
const uidModels = () => [
  {
    name: "深境螺旋",
    anchors: [{ name: "云舟", entry: ["https://space.bilibili.com/1001"] }],
    rows: [],
  },
  {
    name: "幽境危战",
    anchors: [{ name: "雪见", entry: ["https://space.bilibili.com/2002"] }],
    rows: [],
  },
]

/** 记账用的假 fetch：只接住"没走桥接"的那部分 */
const makeFetch = payload => {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options })
    const data = typeof payload === "function" ? payload(url, options) : payload
    return { ok: true, json: async () => ({ code: 0, data }) }
  }
  return { calls, fetchImpl }
}

const { LiveSource, sourceLabel, sourceMode, refreshSourceLabel } = await import("../model/live-source.js")
const { LiveStatus, liveStatus } = await import("../model/live-status.js")
const { liveQueueView, liveAnchors, installLiveBridge } = await import("../modules/live-bridge.js")

console.log(`临时目录：${root}\n`)

console.log("【1】数据源：只读 api:1 快照，缺的入口交还自己查，不催对方刷新")
{
  await check("快照命中：直接用 getSnapshot，返回 linkflow 数据", async () => {
    const bridge = makeBridge({ rooms: { 1001: room(1001, 2002, 1) }, byRoom: { 2002: room(1001, 2002, 1) } })
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} })
    const out = await source.fetch({ roomIds: ["2002"], uids: ["1001"] })
    assert.equal(out?.source, "linkflow")
    assert.equal(out.rooms["1001"].liveStatus, 1)
    assert.equal(out.byRoom["2002"].roomId, "2002")
    assert.equal(bridge.calls.snapshot.length, 1)
  })

  await check("快照缺这个入口：返回 null，不调用 refresh / watch（api:1 也没有）", async () => {
    const bridge = makeBridge({ rooms: {}, byRoom: {} })
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} })
    assert.equal(await source.fetch({ roomIds: ["2002"] }), null)
    assert.equal(bridge.calls.snapshot.length, 1, "只查一次快照")
    assert.equal(typeof bridge.refresh, "undefined")
    assert.equal(typeof bridge.watch, "undefined")
  })

  await check("self 模式：不碰桥接", async () => {
    const bridge = makeBridge({ rooms: { 1001: room(1001, 2002, 1) } })
    const source = new LiveSource({ mode: () => "self", bridge: () => bridge, warn: () => {} })
    assert.equal(await source.fetch({ roomIds: ["2002"] }), null)
    assert.equal(bridge.calls.snapshot.length, 0)
  })

  await check("mode 牌面：只有 self / linkflow 算数，别的按 auto", () => {
    const saved = config.anchor_live?.source
    config.anchor_live = { enable: true, push: true, source: "LINKFLOW" }
    assert.equal(sourceMode(), "linkflow")
    config.anchor_live.source = "self"
    assert.equal(sourceMode(), "self")
    config.anchor_live.source = "随便填"
    assert.equal(sourceMode(), "auto")
    config.anchor_live.source = saved ?? "auto"
  })

  await check("sourceLabel：api:1 桥接 / 未就绪 / 自连", () => {
    assert.equal(sourceLabel(makeBridge(), "auto"), "LinkFlow")
    assert.equal(sourceLabel(null, "auto"), "本插件直连 B 站")
    assert.equal(sourceLabel(null, "linkflow"), "LinkFlow 未就绪（本轮直连 B 站）")
    assert.equal(sourceLabel(makeBridge(), "self"), "本插件直连 B 站")
  })

  await check("refreshSourceLabel：本轮实际来源汇总（含指定 linkflow 未就绪）", () => {
    assert.equal(refreshSourceLabel(new Set()), "本轮无更新")
    assert.equal(refreshSourceLabel(), "本轮无更新")
    assert.equal(refreshSourceLabel(new Set(["linkflow"])), "LinkFlow")
    assert.equal(refreshSourceLabel(new Set(["linkflow", "self"])), "LinkFlow、直连 B 站")
    const savedBridge = globalThis.LinkFlowLive
    const savedLive = config.anchor_live
    try {
      delete globalThis.LinkFlowLive
      config.anchor_live = { ...(savedLive ?? {}), enable: true, source: "auto" }
      assert.equal(refreshSourceLabel(new Set(["self"])), "本插件直连 B 站")
      config.anchor_live = { ...(savedLive ?? {}), enable: true, source: "linkflow" }
      assert.equal(refreshSourceLabel(new Set(["self"])), "LinkFlow 未就绪（本轮直连 B 站）")
      globalThis.LinkFlowLive = makeBridge()
      config.anchor_live = { ...(savedLive ?? {}), enable: true, source: "auto" }
      assert.equal(refreshSourceLabel(new Set(["self"])), "本插件直连 B 站")
    } finally {
      if (savedBridge === undefined) delete globalThis.LinkFlowLive
      else globalThis.LinkFlowLive = savedBridge
      config.anchor_live = savedLive
    }
  })

  await check("sync：桥接晚出现时补绑开播事件与推送钩子，重复 sync 不重复绑定", async () => {
    let bridge = null
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} })
    const got = []
    const pushes = []
    source.subscribe(info => got.push(info))
    source.onPush(ctx => pushes.push(ctx))
    assert.equal(source.sync(), false, "桥接还没出现时绑不上")
    bridge = makeBridge({ rooms: { 1001: room(1001, 2002, 1) } })
    assert.equal(source.sync(), true)
    assert.equal(source.sync(), true, "重复调用不报错")
    assert.equal(source.pushBound, true, "绑上之后 pushBound 才算数")
    assert.equal(source.startBound, true, "开播事件也一起绑上")
    assert.equal(bridge.pushCount(), 1, "推送钩子只该绑一次")
    bridge.emitStart({ roomId: "2002", uid: "1001", liveStatus: 1 })
    bridge.emitPush({ phase: "start", roomId: 2002 })
    assert.equal(got.length, 1)
    assert.equal(pushes.length, 1)
  })

  await check("LinkFlow 重载换实例后自动重绑，旧标记不会让钩子留在旧实例上", async () => {
    let bridge = makeBridge()
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} })
    const pushes = []
    source.onPush(ctx => pushes.push(ctx))
    assert.equal(source.pushBound, true, "启动时绑上")
    assert.equal(bridge.pushCount(), 1)
    /* 热重载：globalThis.LinkFlowLive 换成新对象，旧实例的注册随之作废 */
    const reloaded = makeBridge()
    bridge = reloaded
    assert.equal(source.sync(), true)
    assert.equal(source.pushBound, true)
    assert.equal(reloaded.pushCount(), 1, "换实例后必须重绑到新对象")
    reloaded.emitPush({ phase: "start", roomId: 2002 })
    assert.equal(pushes.length, 1, "重绑之后新实例的推送能到钩子")
    assert.equal(source.sync(), true)
    assert.equal(reloaded.pushCount(), 1, "同一实例不重复绑")
  })

  await check("桥接没有 onLivePush 时给出提示，换成带钩子的实例后补绑", async () => {
    const warns = []
    let bridge = { ...makeBridge(), onLivePush: undefined }
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: message => warns.push(message) })
    source.onPush(() => {})
    assert.equal(source.pushBound, false, "没有 onLivePush 时不算绑上")
    assert.ok(
      warns.some(text => text.includes("没有 onLivePush")),
      "要提示升级 LinkFlow",
    )
    bridge = makeBridge()
    source.sync()
    assert.equal(source.pushBound, true, "换成带 onLivePush 的桥接后补绑")
  })
}

console.log("【2】LiveStatus：桥接供数，指纹事件记 0→1")
{
  const statusOf = extra =>
    new LiveStatus({
      file: stateFile,
      fetchImpl: extra.fetchImpl,
      now: extra.now ?? (() => 1_700_000_000_000),
      ttl: 0,
      stale: 10 * 60 * 1000,
      source: extra.source,
    })

  await check("bridge 供数时完全不碰 fetchImpl，并把 live 记进缓存", async () => {
    fs.rmSync(stateFile, { force: true })
    const { calls, fetchImpl } = makeFetch({})
    const bridge = makeBridge({ rooms: { 1001: room(1001, 1960, 0) }, byRoom: { 1960: room(1001, 1960, 0) } })
    const status = statusOf({ fetchImpl, source: new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} }) })
    const result = await status.refreshDetailed(entryModels())
    assert.equal(calls.length, 0, "有桥接却还去请求 B 站")
    assert.equal(result.failed, 0)
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"))
    assert.equal(saved.rooms["1960"].uid, "1001")
    assert.equal(saved.rooms["1960"].live, 0)
  })

  await check("桥接从 0 变 1：上报 started 并写 pending", async () => {
    fs.rmSync(stateFile, { force: true })
    const bridge = makeBridge({ rooms: { 1001: room(1001, 1960, 0) }, byRoom: { 1960: room(1001, 1960, 0) } })
    const status = statusOf({
      fetchImpl: async () => {
        throw new Error("不该请求")
      },
      source: new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} }),
    })
    await status.refreshDetailed(entryModels(), 1)
    bridge.setSnapshot({ rooms: { 1001: room(1001, 1960, 1) }, byRoom: { 1960: room(1001, 1960, 1) }, checkedAt: 2 })
    const second = await status.refreshDetailed(entryModels(), 2)
    assert.equal(second.started.length, 1)
    assert.equal(second.started[0].roomId, "1960")
    assert.equal(status.takePending().length, 1)
    assert.equal(status.takePending().length, 0, "取走后就该清空")
  })

  await check("#batch 只把快照缺的 uid 交给自己查，并合并结果", async () => {
    fs.rmSync(stateFile, { force: true })
    const { calls, fetchImpl } = makeFetch({ 2002: { uid: "2002", room_id: 3003, live_status: 0 } })
    const bridge = makeBridge({ rooms: { 1001: room(1001, 2002, 1) }, byRoom: { 2002: room(1001, 2002, 1) } })
    const status = statusOf({ fetchImpl, source: new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} }) })
    const result = await status.refreshDetailed(uidModels())
    assert.equal(calls.length, 1, "缺的那个应恰好查一次")
    assert.match(calls[0].url, /get_status_info_by_uids$/)
    assert.equal(JSON.parse(calls[0].options.body).uids.length, 1, "只该查缺的那个 uid")
    assert.equal(JSON.parse(calls[0].options.body).uids[0], 2002)
    assert.equal(result.failed, 0)
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"))
    assert.equal(saved.rooms["2002"].live, 1)
    assert.equal(saved.rooms["3003"].live, 0)
  })

  await check("noteExternalStart：首次 true 写 pending，重复调用不再提醒", () => {
    fs.rmSync(stateFile, { force: true })
    const status = statusOf({ fetchImpl: async () => ({ ok: false }) })
    assert.equal(status.noteExternalStart({ roomId: "2002", uid: "1001", liveStatus: 1 }), true)
    assert.equal(status.takePending().length, 1)
    assert.equal(status.noteExternalStart({ roomId: "2002", uid: "1001", liveStatus: 1 }), false)
    assert.equal(status.takePending().length, 0)
    assert.equal(status.lookup({ roomId: "2002" })?.state, "live")
  })
}

console.log("【3】只读视图：按房间号 / uid 找主播与排队情况")
{
  const models = () => [
    {
      name: "幽境危战",
      anchors: [
        { name: "云舟", recommend: "强烈推荐", duty: "打桩", entry: ["B站https://live.bilibili.com/1960"] },
        { name: "雪见", recommend: "人上人", duty: "辅助", entry: ["https://space.bilibili.com/2002"] },
      ],
      rows: [
        { nickname: "甲", anchor: "云舟", status: "排队中" },
        { nickname: "乙", anchor: "云舟", status: "等待开启" },
        { nickname: "丙", anchor: "云舟", status: "已完成" },
        { nickname: "丁", anchor: "雪见", status: "排队中" },
      ],
    },
  ]

  check("房间号命中：只数这位主播、排队中与等待开启分开计数", () => {
    const view = liveQueueView(models(), { roomId: "1960" })
    assert.equal(view.sheet, "幽境危战")
    assert.equal(view.anchor, "云舟")
    assert.equal(view.recommend, "强烈推荐")
    assert.equal(view.queued, 1)
    assert.equal(view.waiting, 1)
    assert.equal(view.total, 2)
    assert.deepEqual(view.rows.map(row => row.nickname), ["甲", "乙"])
    assert.equal(view.url, "https://live.bilibili.com/1960")
  })

  check("uid 命中：没有房间号时的兜底", () => {
    const view = liveQueueView(models(), { uid: "2002" })
    assert.equal(view.anchor, "雪见")
    assert.equal(view.total, 1)
    assert.equal(view.queued, 1)
    assert.equal(view.waiting, 0)
    assert.equal(view.roomId, "")
  })

  check("匹配不到 / 参数为空：返回 null", () => {
    assert.equal(liveQueueView(models(), { roomId: "9999" }), null)
    assert.equal(liveQueueView(models(), {}), null)
  })

  check("房间号对不上时按 uid 兜底：主播区只填了个人空间也能出卡", () => {
    const view = liveQueueView(models(), { roomId: "9999", uid: "2002" })
    assert.ok(view, "应当按 uid 命中")
    assert.equal(view.anchor, "雪见")
    assert.equal(view.uid, "2002")
  })

  check("anchors：按主播名 + 房间号/uid 去重，sheets 合并", () => {
    const dup = [
      ...models(),
      { name: "幽境危战", anchors: [{ name: "云舟", entry: ["B站https://live.bilibili.com/1960"] }], rows: [] },
      { name: "深境螺旋", anchors: [{ name: "云舟", entry: ["B站https://live.bilibili.com/1960"] }], rows: [] },
    ]
    const list = liveAnchors(dup)
    assert.equal(list.length, 2)
    const axiu = list.find(item => item.name === "云舟")
    assert.deepEqual(axiu.sheets, ["幽境危战", "深境螺旋"])
    assert.equal(axiu.roomId, "1960")
  })
}

console.log("【4】installLiveBridge：挂 api:1，事件记进缓存")
{
  await check("globalThis.AbyssQueue 是只读的 api:1，查询走注入的模型", async () => {
    const status = new LiveStatus({ file: path.join(root, "bridge-live.json"), fetchImpl: async () => ({ ok: false }) })
    const source = new LiveSource({ mode: () => "auto", bridge: () => null, warn: () => {} })
    const api = installLiveBridge({ loadModels: async () => entryModels(), source, status })
    assert.equal(globalThis.AbyssQueue, api)
    assert.equal(api.api, 1)
    assert.ok(Object.isFrozen(api))
    const view = await api.liveQueueOf({ roomId: "1960" })
    assert.equal(view.anchor, "云舟")
    const anchors = await api.anchors()
    assert.equal(anchors[0].roomId, "1960")
  })

  await check("LinkFlow 广播：开播事件落进 pending，tick 的 takePending 能取到", async () => {
    fs.rmSync(path.join(root, "bridge-live.json"), { force: true })
    const bridge = makeBridge({ rooms: {} })
    const status = new LiveStatus({ file: path.join(root, "bridge-live.json"), fetchImpl: async () => ({ ok: false }), now: () => 5 })
    const source = new LiveSource({ mode: () => "auto", bridge: () => bridge, warn: () => {} })
    installLiveBridge({ loadModels: async () => entryModels(), source, status })
    bridge.emitStart({ roomId: "1960", uid: "1001", liveStatus: 1 })
    const pending = status.takePending()
    assert.equal(pending.length, 1)
    assert.equal(pending[0].roomId, "1960")
    assert.equal(pending[0].uid, "1001")
  })
}

console.log("【5】#排队直播状态：只列本轮成功更新的来源")
{
  installFrameworkStubs()
  const { AbyssLiveStatus } = await import("../apps/live.js")
  const app = new AbyssLiveStatus()
  const saved = { file: liveStatus.file, state: liveStatus.state, fetchImpl: liveStatus.fetchImpl }
  const savedBridge = globalThis.LinkFlowLive
  const savedConfig = config.anchor_live
  const bridge = makeBridge()
  const first = room(1001, 2002, 1)
  const second = room(2002, 3003, 0)
  const direct = {
    1001: { room_id: 2002, live_status: 0 },
    2002: { room_id: 3003, live_status: 1 },
  }
  const show = async (rooms, data, byRoom = {}) => {
    bridge.setSnapshot({ rooms, byRoom })
    liveStatus.fetchImpl = makeFetch(data).fetchImpl
    app.__replies = []
    await app.showLiveStatus()
    return app.__replies[0]
  }
  try {
    config.anchor_live = { enable: true, source: "auto" }
    globalThis.LinkFlowLive = bridge
    liveStatus.file = path.join(root, "command-live.json")
    liveStatus.state = null
    app.models = uidModels
    await check("快照全命中时保持简短的 LinkFlow 标签", async () => {
      const reply = await show({ 1001: first, 2002: second }, {})
      assert.match(reply, /数据源：LinkFlow\n云舟：直播中\n雪见：未开播/)
    })
    await check("快照只命中一位，回执列出两种来源", async () => {
      const reply = await show({ 1001: first }, { 2002: direct[2002] })
      assert.match(reply, /数据源：LinkFlow、直连 B 站\n云舟：直播中\n雪见：直播中/)
    })
    await check("桥接可用但快照全缺时只标直连 B 站", async () => {
      const reply = await show({}, direct)
      assert.match(reply, /数据源：本插件直连 B 站\n云舟：未开播\n雪见：直播中/)
    })
    await check("刷新失败保留缓存，不沿用上一轮来源", async () => {
      await show({}, direct)
      const reply = await show({}, {})
      assert.match(reply, /以下状态包含缓存/)
      assert.match(reply, /数据源：本轮无更新\n云舟：未开播\n雪见：直播中/)
    })
    await check("房间解析后批量覆盖、批量缺失后房间补查，都只标最终状态的来源", async () => {
      app.models = entryModels
      const byRoom = { 1960: room(3003, 1960, 1) }
      const batch = await show({}, { 3003: { room_id: 1960, live_status: 0 } }, byRoom)
      assert.match(batch, /数据源：本插件直连 B 站\n云舟：未开播/)
      const recovered = await show({}, {}, byRoom)
      assert.match(recovered, /数据源：LinkFlow\n云舟：直播中/)
    })
  } finally {
    Object.assign(liveStatus, saved)
    config.anchor_live = savedConfig
    if (savedBridge === undefined) delete globalThis.LinkFlowLive
    else globalThis.LinkFlowLive = savedBridge
  }
}

delete globalThis.AbyssQueue
fs.rmSync(root, { recursive: true, force: true })


  await check("liveQueueView 也接受 Map 形态的 models（生产读表就是 Map）", async () => {
    const table = new Map([["幽境危战", { name: "幽境危战", anchors: [{ name: "云舟", duty: "打桩", entry: ["B站https://live.bilibili.com/1960", "https://space.bilibili.com/1001"] }], rows: [{ row: 3, nickname: "甲", anchor: "云舟", status: "排队中" }] }]])
    const view = liveQueueView(table, { roomId: "1960" })
    assert.equal(view?.anchor, "云舟")
    assert.equal(view?.queued, 1)
  })

await finish()