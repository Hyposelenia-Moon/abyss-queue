/** 开播卡片：`#主播 <名字>` 正在直播时的视图、封面抓取与模板契约 */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { anchorLiveStatusText, anchorLiveView } from "../components/render.js"
import { liveLookup as lookupLive } from "../modules/anchor-live.js"
import { fetchCoverUri, renderAnchorLiveImg } from "../components/render-html.js"
import { createChecker } from "./_helper.mjs"

const { check, finish } = createChecker("开播卡片")

const pluginRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))

const entryUrl = roomId => `https://live.bilibili.com/${roomId}`

const models = [
  {
    name: "幽境危战",
    anchors: [
      {
        name: "阿修Axiu",
        duty: "剧诗、危战",
        recommend: "夯",
        skills: "12-3 满星 · 深境螺旋 12 层",
        entry: [entryUrl("1960")],
      },
      { name: "听雨", duty: "危战", recommend: "可选", skills: "12-3 两星", entry: [entryUrl("2002")] },
    ],
    rows: [
      { nickname: "样本丁", anchor: "阿修Axiu", status: "排队中" },
      { nickname: "群友甲", anchor: "听雨、阿修Axiu", status: "排队中" },
      { nickname: "缄月", anchor: "阿修Axiu", status: "等待开启" },
      { nickname: "摸鱼摆烂", anchor: "阿修Axiu", status: "本人已完成" },
      { nickname: "围观群众", anchor: "听雨", status: "排队中" },
    ],
  },
  {
    name: "深境螺旋",
    anchors: [{ name: "阿修Axiu", duty: "深渊", recommend: "夯", skills: "12 层满星", entry: [entryUrl("1960")] }],
    rows: [
      { nickname: "路人乙", anchor: "阿修Axiu", status: "排队中" },
      { nickname: "路人丙", anchor: "听雨", status: "排队中" },
    ],
  },
]

const liveLookup = ref => {
  const roomId = String(ref?.roomId ?? "")
  if (roomId === "1960")
    return {
      state: "live",
      label: "直播中",
      roomId,
      uid: "1001",
      link: entryUrl(roomId),
      checkedAt: 1_700_000_000_000,
      title: "深渊排队 · 帮帮幽境危战 7.1",
      cover: "",
      area: "虚拟主播 · 游戏",
    }
  if (roomId === "2002")
    return {
      state: "off",
      label: "未开播",
      roomId,
      uid: "1002",
      link: entryUrl(roomId),
      checkedAt: 1_700_000_000_000,
      title: "",
      cover: "https://i0.hdslb.com/face-2002.png",
      area: "",
    }
  return null
}

// ① 没开播也出卡片，只是页头写「未开播」；封面（B 站头像）照常带出
check("没开播时也返回视图：isLive=false、标题写未开播、封面照常带出", () => {
  const off = anchorLiveView(models, "听雨", { liveLookup })
  assert.equal(off.isLive, false)
  assert.equal(off.liveTitle, "未开播")
  assert.equal(off.cover, "https://i0.hdslb.com/face-2002.png")
  assert.equal(off.initial, "听")
  assert.equal(off.link, entryUrl("2002"))
})
check("没开播且没有封面时回落首字", () => {
  const noCover = ref => {
    const got = liveLookup(ref)
    return got ? { ...got, cover: "" } : null
  }
  const off = anchorLiveView(models, "听雨", { liveLookup: noCover })
  assert.equal(off.cover, "")
  assert.equal(off.initial, "听")
})
check("开播状态文字：未开播 / 直播中 / 表里没填 B 站", () => {
  const off = anchorLiveView(models, "听雨", { liveLookup })
  assert.equal(anchorLiveStatusText(off), `开播状态：未开播 · ${entryUrl("2002")}`)
  const live = anchorLiveView(models, "阿修Axiu", { liveLookup })
  assert.equal(anchorLiveStatusText(live), `开播状态：直播中 · ${entryUrl("1960")}`)
  const noEntry = anchorLiveView(
    [{ name: "幽境危战", anchors: [{ name: "没有B站的主播", duty: "危战", recommend: "NPC", entry: [] }], rows: [] }],
    "没有B站的主播",
    { liveLookup },
  )
  assert.equal(anchorLiveStatusText(noEntry), "开播状态：表里还没填 B 站")
})

// ② 开播视图的基本信息
const view = anchorLiveView(models, "阿修Axiu", { liveLookup })
check("开播视图带出直播标题 / 分区 / 链接 / 封面字段", () => {
  assert.equal(view.name, "阿修Axiu")
  assert.equal(view.live.state, "live")
  assert.equal(view.liveTitle, "深渊排队 · 帮帮幽境危战 7.1")
  assert.equal(view.area, "虚拟主播 · 游戏")
  assert.equal(view.link, entryUrl("1960"))
  assert.equal(typeof view.cover, "string")
})

check("推荐度与专职照主播详情给，专职用「 / 」连起来", () => {
  assert.equal(view.recommend, "夯")
  assert.equal(view.dutyText, "剧诗 / 危战 / 深渊")
  assert.equal(view.initial, "阿")
  assert.equal(view.skills.length, 2)
})

// ③ 排队：只数排队中 / 等待开启，按榜分开
check("只数排队中与等待开启：已完成的人不进卡片", () => {
  assert.equal(view.queued, 3)
  assert.equal(view.waiting, 1)
  assert.equal(view.total, 4)
  assert.equal(view.hasQueue, true)
})

check("一张榜一组，每行带昵称 / 状态原文 / 色档", () => {
  const war = view.queues.find(q => q.sheet === "幽境危战")
  assert.deepEqual(
    war.rows.map(r => r.nickname),
    ["样本丁", "群友甲", "缄月"],
  )
  assert.deepEqual(
    war.rows.map(r => r.status),
    ["排队中", "排队中", "等待开启"],
  )
  assert.deepEqual(
    war.rows.map(r => r.tone),
    ["blue", "blue", "amber"],
  )
  assert.equal(war.summary, "排队中 2 人 · 等待开启 1 人")
})

check("排队胶囊的颜色与单榜图同一口径：攻炼复合状态按归一后的文字取色", () => {
  const attack = {
    name: "绝境攻炼",
    anchors: [{ name: "阿修Axiu", duty: "攻炼", recommend: "夯", entry: [entryUrl("1960")] }],
    rows: [{ row: 1, nickname: "复合丁", anchor: "阿修Axiu", status: "7.2排队中 7.3等待开启" }],
  }
  const v = anchorLiveView([attack], "阿修Axiu", { liveLookup })
  assert.equal(v.queues[0].rows[0].status, "排队中", "复合状态要先归一成一个词")
  assert.equal(v.queues[0].rows[0].tone, "blue", "取色按归一后的文字，与单榜图一致")
})

check("「选择主播」里写了多人（逗号 / 顿号）也能匹配到本人", () => {
  const war = view.queues.find(q => q.sheet === "幽境危战")
  assert.ok(war.rows.some(r => r.nickname === "群友甲"))
})

check("别的榜也单独成组，顺序按传进来的榜序", () => {
  assert.deepEqual(
    view.queues.map(q => q.sheet),
    ["幽境危战", "深境螺旋"],
  )
  assert.equal(view.queues[1].queued, 1)
})

check("每榜最多列 limit 行，多出来的给 more 计数", () => {
  const slim = anchorLiveView(models, "阿修Axiu", { liveLookup, limit: 1 })
  const war = slim.queues.find(q => q.sheet === "幽境危战")
  assert.equal(war.rows.length, 1)
  assert.equal(war.more, 2)
})

check("没人排队时 hasQueue=false，卡片照出（只是空区块）", () => {
  const empty = anchorLiveView(
    [
      {
        name: "幽境危战",
        anchors: [{ name: "阿修Axiu", duty: "危战", recommend: "夯", entry: [entryUrl("1960")] }],
        rows: [{ nickname: "摸鱼摆烂", anchor: "阿修Axiu", status: "本人已完成" }],
      },
    ],
    "阿修Axiu",
    { liveLookup },
  )
  assert.equal(empty.hasQueue, false)
  assert.deepEqual(empty.queues, [])
  assert.equal(empty.total, 0)
})

check("主播在表里不存在时返回 null", () => {
  assert.equal(anchorLiveView(models, "查无此人", { liveLookup }), null)
})

// ④ 封面：下载成 data URI（带 Referer），失败给空串，命中缓存不再请求
check("封面下载成 data URI，并带 B 站要求的 Referer", async () => {
  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts })
    return { ok: true, headers: { get: () => "image/png" }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
  }
  const uri = await fetchCoverUri("https://i0.hdslb.com/cover-a.png", { fetchImpl, now: () => 1_000 })
  assert.equal(uri, "data:image/png;base64,AQID")
  assert.equal(calls[0].opts.headers.referer, "https://live.bilibili.com/")
})

check("封面缓存 10 分钟：TTL 内不再发请求", async () => {
  let n = 0
  const fetchImpl = async () => {
    n += 1
    return { ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => new Uint8Array([9]).buffer }
  }
  await fetchCoverUri("https://i0.hdslb.com/cover-b.jpg", { fetchImpl, now: () => 5_000 })
  await fetchCoverUri("https://i0.hdslb.com/cover-b.jpg", { fetchImpl, now: () => 5_000 + 60_000 })
  assert.equal(n, 1)
})

check("封面取不到时给空串：非 http 地址、请求失败、响应不 ok", async () => {
  assert.equal(await fetchCoverUri("data:image/png;base64,AAAA"), "")
  assert.equal(
    await fetchCoverUri("https://i0.hdslb.com/cover-c.jpg", {
      fetchImpl: async () => {
        throw new Error("boom")
      },
    }),
    "",
  )
  assert.equal(await fetchCoverUri("https://i0.hdslb.com/cover-d.jpg", { fetchImpl: async () => ({ ok: false }) }), "")
})

// ⑤ 出图：模板名与数据都对，图片消息能发出去
check("renderAnchorLiveImg 走 queue/anchor-live 模板，并把 statusTone 之类字段一起喂进去", async () => {
  globalThis.segment = { image: b => ({ type: "image", data: b }) }
  const captured = []
  const ctx = {
    reply: async msg => ({ message_id: 1, msg }),
    renderImg: async (plugin, tpl, data) => {
      captured.push({ plugin, tpl, data })
      return Buffer.from("img")
    },
  }
  const sent = await renderAnchorLiveImg(ctx, { user_id: 1 }, models, "阿修Axiu", {
    version: "v9",
    liveLookup,
    text: "文本兜底",
  })
  assert.equal(sent, true)
  assert.equal(captured[0].tpl, "queue/anchor-live")
  assert.equal(captured[0].data.name, "阿修Axiu")
  assert.equal(captured[0].data.total, 4)
  assert.equal(captured[0].data.version, "v9")
})

// ⑥ 模板与分派：静态契约（模板少一环图上就会露出变量名）
const tpl = fs.readFileSync(path.join(pluginRoot, "resources/queue/anchor-live.html"), "utf8")
const app = fs.readFileSync(path.join(pluginRoot, "apps/anchors.js"), "utf8")
  const detail = fs.readFileSync(path.join(pluginRoot, "modules/anchor-detail.js"), "utf8")

check("开播卡片模板：云雾磨砂底 + 封面回落首字 + 队列行 + 署名", () => {
  assert.match(tpl, /url\("{{themeBg}}"\)/)
  assert.match(tpl, /class="cover ph">\{\{initial\}\}/)
  assert.match(tpl, /\{\{each q\.rows row\}\}/)
  assert.match(tpl, /\{\{version\}\}/)
  assert.match(tpl, /body::before\s*\{[\s\S]*?blur\(52px\)/)
  assert.match(tpl, /width:\s*760px/)
})

check("开播卡片排版：封面独占上方、不裁切不拉伸；封面上方没有文字块，推荐程度挪到下方", () => {
  assert.match(tpl, /\.cover\s*\{[^}]*width:\s*100%[^}]*height:\s*auto/)
  assert.doesNotMatch(tpl, /object-fit\s*:/)
  assert.doesNotMatch(tpl, /class="hmeta"/)
  assert.doesNotMatch(tpl, /class="ltitle"/)
  assert.doesNotMatch(tpl, /class="llink"/)
  const hero = tpl.indexOf('class="hero"')
  const rec = tpl.indexOf('class="recbar"')
  assert.ok(hero > 0 && rec > hero, "推荐程度要排在封面块之后")
  assert.match(tpl, /<span class="reclab">推荐程度<\/span>/)
  assert.equal((tpl.match(/\{\{link\}\}/g) ?? []).length, 0)
  assert.match(tpl, /\.qrow\s*\{[^}]*font-size:\s*23px/)
  assert.match(tpl, /\.title\s*\{[^}]*font-size:\s*46px/)
  assert.match(tpl, /\.reclab\s*\{[^}]*font-size:\s*21px[^}]*font-weight:\s*600/)
  assert.match(tpl, /\.qsheet\s*\{[^}]*font-size:\s*22px[^}]*font-weight:\s*700/)
  assert.match(tpl, /\.skrow \.sheet\s*\{[^}]*flex:\s*0 0 150px[^}]*font-size:\s*21px[^}]*font-weight:\s*600/)
  assert.match(tpl, /\.qtag\s*\{[^}]*font-size:\s*20px[^}]*font-weight:\s*600/)
})

check("房间记录过期时 liveLookup 仍把封面带出来（卡片不退回首字占位）", () => {
  const hit = lookupLive({ uid: "1001" }, { lookup: () => null, coverFor: () => "https://i0.hdslb.com/a.jpg" })
  assert.equal(hit.state, "off")
  assert.equal(hit.cover, "https://i0.hdslb.com/a.jpg")
  const merged = lookupLive({ uid: "1001" }, {
    lookup: () => ({ state: "off", label: "未开播", cover: "" }),
    coverFor: () => "https://i0.hdslb.com/b.jpg",
  })
  assert.equal(merged.cover, "https://i0.hdslb.com/b.jpg")
  assert.equal(lookupLive({ uid: "1001" }, { lookup: () => null, coverFor: () => "" }), null)
})

check("reclab 与榜名加粗，字号整体放大", () => {
  const sheetRule = (tpl.match(/\.qsheet\s*\{([^}]*)\}/) ?? [])[1] ?? ""
  assert.match(sheetRule, /font-weight:\s*700/)
  const skrow = (tpl.match(/\.skrow \.sheet\s*\{([^}]*)\}/) ?? [])[1] ?? ""
  assert.match(skrow, /font-weight:\s*600/)
  assert.match(tpl, /\.qrow\s*\{[^}]*font-size:\s*23px/)
})

check("`#主播 X` 开播与没开播都走同一张卡片，开播状态跟一行文字", () => {
  assert.match(app, /replyAnchorDetail\(/)
  assert.match(detail, /renderAnchorLiveImg\(/)
  assert.match(detail, /anchorLiveStatusText\(/)
  assert.match(detail, /entry:\s*\{\s*head:/)
  assert.doesNotMatch(detail, /reply\(text, true\)/)
})
check("卡片页头不再写开播状态：那一行已经跟图下文字重复", () => {
  assert.doesNotMatch(tpl, /count status/)
  assert.doesNotMatch(tpl, /\{\{if isLive\}\}/)
  assert.match(tpl, /<div class="title">\s*<span>\{\{name\}\}<\/span>\s*<\/div>/)
})

check("分区是纯数字 id 时不显示，带文字的分区照常显示", () => {
  const base = liveLookup({ roomId: "1960" })
  const numeric = anchorLiveView(models, "阿修Axiu", { liveLookup: () => ({ ...base, area: "12" }) })
  assert.equal(numeric.area, "")
  const mixed = anchorLiveView(models, "阿修Axiu", { liveLookup: () => ({ ...base, area: "12 · 虚拟主播" }) })
  assert.equal(mixed.area, "12 · 虚拟主播")
})

check("开播卡片：强项只写榜名不写「强项」二字（免得长短不一错位）、空队列不重复提示、页脚不重复直播间地址", () => {
  assert.match(tpl, /<span class="sheet">\{\{s\.sheet\}\}<\/span>/, "强项行的榜名写法变了")
  assert.equal((tpl.match(/强项/g) ?? []).length, 0, "卡片里还写着「强项」二字")
  assert.match(tpl, /\.skrow \.sheet\s*\{[^}]*flex:\s*0 0 150px[^}]*font-size:\s*21px[^}]*font-weight:\s*600[^}]*white-space:\s*nowrap/)
  assert.match(tpl, /\{\{if total\}\}<span class="qsum">/)
  assert.equal((tpl.match(/\{\{link\}\}/g) ?? []).length, 0)
})

finish()