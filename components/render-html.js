/** HTML 渲染（图片消息） */
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { config, pluginRoot } from "./config.js"
import { fontUrls } from "./font.js"
import { anchorLiveView, anchorsAllView, menuView, queueView, renderAnchorsAll, renderMenu, renderMine, renderQueue } from "./render.js"

const PLUGIN = "abyss-queue"

export const OVER_LIMIT_HINT = "还有较多成员排队，请耐心等待"

const TPL = {
  queue: "queue/queue",
  anchors: "queue/anchors",
  menu: "queue/menu",
  anchorLive: "queue/anchor-live",
}

const imgEnabled = () => config.render_image !== false

const imgScale = () => {
  const n = Number(config.render_scale)
  return Number.isFinite(n) && n > 6 ? n : 6
}

const asImage = img => {
  if (!img) return null
  if (typeof img === "object" && !Buffer.isBuffer(img)) return img
  const image = typeof segment !== "undefined" ? segment?.image : null
  if (!image) return null
  if (Buffer.isBuffer(img)) return image(img)
  const s = String(img).trim()
  if (/^(base64:\/\/|data:image\/)/.test(s)) return image(s)
  if (s.length > 256 && !/[/\\]/.test(s)) return image(`base64://${s}`)
  return image(s)
}

async function renderImage(ctx, e, tpl, data) {
  if (!imgEnabled()) return null
  const render = e?.runtime?.render?.bind(e.runtime) ?? ctx.renderImg.bind(ctx)
  const scale = imgScale()
  const payload = { ...(data ?? {}), sys: { ...(data?.sys ?? {}), scale } }
  const img = await render(PLUGIN, tpl, payload, { e, scale, retType: "base64" })
  if (!img) return null
  if (img === true) return true
  return asImage(img)
}

const sendFailed = res => Boolean(res && typeof res === "object" && !Array.isArray(res) && res.error)

async function send(ctx, msg, via = null) {
  const res = await (via ? via(msg) : ctx.reply(msg))
  if (sendFailed(res)) throw new Error(String(res.error?.[0]?.message ?? res.error))
  return res
}

async function renderOrFallback(ctx, e, tpl, makeData, text, { entry = null, send: via = null, onSent = null } = {}) {
  const head = String(entry?.head ?? "").trim()
  const link = String(entry?.link ?? "").trim()
  let sent = false
  let delivered = false
  let result = null
  try {
    const img = await renderImage(ctx, e, tpl, makeData())
    const parts = img === true ? (head ? [head] : []) : img ? [img, ...(head ? [head] : [])] : null
    if (parts) {
      const afterHead = head ? ["\n"] : []
      const msg = [...parts, ...(link ? [...afterHead, link] : [])]
      if (msg.length) result = await send(ctx, msg, via)
      sent = true
      delivered = true
    }
  } catch (err) {
    globalThis.logger?.error?.(`[abyss-queue] 出图失败（${tpl}），改用文本：${err?.message ?? err}`)
  }
  if (!sent) {
    try {
      result = await send(ctx, [text, head, link].filter(Boolean).join("\n"), via)
      delivered = true
    } catch (err) {
      globalThis.logger?.error?.(`[abyss-queue] 纯文本兜底也发不出去（${tpl}）：${err?.message ?? err}`)
    }
  }
  if (delivered && onSent) {
    try {
      await onSent(result)
    } catch (err) {
      globalThis.logger?.warn?.(`[abyss-queue] 发送回执处理失败（${tpl}）：${err?.message ?? err}`)
    }
  }
  return sent
}

/** 四张图的背景底图：云雾图随源码分发（resources/queue/theme/），缺失时给空串，模板退回纯色画布 */
export const THEME_BG = path.join(pluginRoot, "resources", "queue", "theme", "bg-frost.jpg")

const themeBgUrl = () => {
  try {
    return fs.statSync(THEME_BG).isFile() ? pathToFileURL(THEME_BG).href : ""
  } catch {
    return ""
  }
}

const themeData = async () => ({ ...(await fontUrls()), themeBg: themeBgUrl() })

/** 直播封面：服务端下载成 data URI（B 站图床校验 Referer）；内存缓存 10 分钟，失败给空串由模板回落首字 */
const COVER_TTL = 10 * 60 * 1000
const COVER_MAX = 3 * 1024 * 1024
const COVER_TIMEOUT = 8000
const coverCache = new Map()

export async function fetchCoverUri(url, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const href = String(url ?? "").trim()
  if (!/^https?:\/\//i.test(href)) return ""
  const hit = coverCache.get(href)
  if (hit && now() - hit.at < COVER_TTL) return hit.uri
  try {
    const res = await fetchImpl(href, {
      headers: { referer: "https://live.bilibili.com/" },
      signal: AbortSignal.timeout(COVER_TIMEOUT),
    })
    if (!res?.ok) return ""
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length || buf.length > COVER_MAX) return ""
    const type = /png/i.test(String(res.headers?.get?.("content-type") ?? "")) ? "png" : "jpeg"
    const uri = `data:image/${type};base64,${buf.toString("base64")}`
    coverCache.set(href, { at: now(), uri })
    if (coverCache.size > 30) coverCache.delete(coverCache.keys().next().value)
    return uri
  } catch {
    return ""
  }
}

export async function renderAnchorLiveImg(
  ctx,
  e,
  models,
  name,
  { version = "", liveLookup = null, text = "", entry = null, send = null, onSent = null } = {},
) {
  const view = anchorLiveView(models, name, { liveLookup })
  if (!view) return false
  const cover = await fetchCoverUri(view.cover)
  const theme = await themeData()
  const fallback = [text, version].filter(Boolean).join("\n")
  const makeData = () => ({ ...view, cover, ...theme, version, plist: [] })
  return renderOrFallback(ctx, e, TPL.anchorLive, makeData, fallback, { entry, send, onSent })
}

/**
 * 不依赖事件对象的直出渲染：LinkFlow 的推送追加钩子手里没有 `e` / 插件实例，
 * 只能直接借框架的 puppeteer 渲染本插件模板。拿不到渲染器就返回 null（这条推送不追加图）。
 */
const renderDirect = async (tpl, data) => {
  if (!imgEnabled()) return null
  let renderer
  try {
    renderer = (await import("../../lib/puppeteer/puppeteer.js")).default
  } catch (err) {
    globalThis.logger?.warn?.(`[abyss-queue] 直出渲染不可用（${tpl}）：${err?.message ?? err}`)
    return null
  }
  const payload = {
    ...(data ?? {}),
    _plugin: PLUGIN,
    _res_path: `${pathToFileURL(pluginRoot).href}/`,
    tplFile: path.join(pluginRoot, "resources", `${tpl}.html`),
    saveId: tpl.split("/").pop(),
    imgType: "jpeg",
    sys: { ...(data?.sys ?? {}), scale: imgScale() },
  }
  try {
    const img = await renderer.screenshot(`${PLUGIN}/${tpl}`, payload)
    return img && img !== true ? img : null
  } catch (err) {
    globalThis.logger?.warn?.(`[abyss-queue] 直出渲染失败（${tpl}）：${err?.message ?? err}`)
    return null
  }
}

/**
 * 开播推送合并卡：封面 + 主播信息 + 排队情况合成一张图，
 * 由 LinkFlow 的 `onLivePush` 顶替默认封面（钩子返回图片段即可）。
 */
export async function renderLivePushImg(models, name, { live = null, version = "" } = {}) {
  const view = anchorLiveView(models, name, { liveLookup: () => live })
  if (!view) return null
  const cover = await fetchCoverUri(view.cover)
  const theme = await themeData()
  return renderDirect(TPL.anchorLive, { ...view, cover, ...theme, version, plist: [] })
}

export async function renderQueueImg(
  ctx,
  e,
  model,
  { limit = 20, myRow = 0, own = null, entry = null, moreHint = "", send = null, version = "", onSent = null } = {},
) {
  const text = [renderQueue(model, { limit, myRow, moreHint }), version].filter(Boolean).join("\n")
  const theme = await themeData()
  const view = queueView(model, {
    limit,
    myRow,
    nameMax: config.render_max,
    statusMax: config.render_max,
  })
  const over = view.listed > limit || view.total > 6
  const makeData = () => ({
    ...view,
    own: own ?? view.own,
    ...theme,
    moreTotal: over,
    waitHint: OVER_LIMIT_HINT,
    limit,
    version,
    plist: [],
  })
  return renderOrFallback(ctx, e, TPL.queue, makeData, text, { entry, send, onSent })
}

export async function renderAnchorsImg(ctx, e, models, { version = "", liveLookup = null } = {}) {
  const view = anchorsAllView(models, { liveLookup })
  const text = [renderAnchorsAll(view), version].filter(Boolean).join("\n")
  const theme = await themeData()
  const makeData = () => ({ ...view, ...theme, version, plist: [] })
  return renderOrFallback(ctx, e, TPL.anchors, makeData, text)
}

export function renderHelpText(cfg = {}, groups = []) {
  const lines = [cfg.title || "帮助"]
  if (cfg.subTitle) lines.push(cfg.subTitle)
  for (const g of groups) {
    lines.push("", `【${g.group}】`)
    for (const item of g.list ?? []) lines.push(`· ${item.title}${item.desc ? ` — ${item.desc}` : ""}`)
  }
  if (cfg.note) lines.push("", cfg.note)
  return lines.join("\n")
}

export async function renderHelpImg(ctx, e, { cfg = {}, groups = [], version = "" } = {}) {
  const text = [renderHelpText(cfg, groups), version].filter(Boolean).join("\n")
  const theme = await themeData()
  const makeData = () => ({
    ...cfg,
    helpGroups: groups,
    ...theme,
    version,
    plist: [],
  })
  return renderOrFallback(ctx, e, "queue/help", makeData, text)
}

export async function renderMenuImg(
  ctx,
  e,
  models,
  { defaultSheet = "", version = "", mine = [], entry = null, send = null, onSent = null } = {},
) {
  const mineText = mine.length ? renderMine({ total: mine.length, active: mine }) : ""
  const text = [renderMenu(models, { defaultSheet }), mineText, version].filter(Boolean).join("\n")
  const theme = await themeData()
  const makeData = () => ({
    ...menuView(models, { defaultSheet, version }),
    ...theme,
    mine,
    qq: e?.user_id ?? "",
    plist: [],
  })
  return renderOrFallback(ctx, e, TPL.menu, makeData, text, { entry, send, onSent })
}
