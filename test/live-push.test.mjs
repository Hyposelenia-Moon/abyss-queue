/** 开播推送合并卡：onLivePush 处理函数（只认开播、超时与失败都返回 null、注入渲染器可测） */
import assert from "node:assert/strict"
import { createChecker } from "./_helper.mjs"

const { check, finish } = createChecker("推送合并卡")

const { createLivePush, installLivePush } = await import("../modules/live-push.js")

const models = () => [
  {
    name: "幽境危战",
    anchors: [{ name: "阿修Axiu", recommend: "强烈推荐", duty: "打桩", entry: ["B站https://live.bilibili.com/1960", "https://space.bilibili.com/1001"] }],
    rows: [
      { nickname: "甲", anchor: "阿修Axiu", status: "排队中" },
      { nickname: "乙", anchor: "阿修Axiu", status: "已完成" },
    ],
  },
]

const snapshot = {
  rooms: { 1001: { uid: "1001", roomId: "1960", uname: "阿修Axiu", title: "今晚打一晚", area: "虚拟主播 · 原神", cover: "https://i0.hdslb.com/1.jpg", liveStatus: 1 } },
  byRoom: { 1960: { uid: "1001", roomId: "1960", uname: "阿修Axiu", title: "今晚打一晚", area: "虚拟主播 · 原神", cover: "https://i0.hdslb.com/1.jpg", liveStatus: 1 } },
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
    assert.deepEqual(out, { type: "image", file: "segment" })
    assert.equal(calls.length, 1)
    const [list, name, options] = calls[0]
    assert.equal(name, "阿修Axiu")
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
    assert.deepEqual(first, { type: "image" })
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
}

await finish()