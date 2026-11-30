/** 开播推送合并卡：把封面、主播信息与排队情况画成一张图，交给 LinkFlow 顶替默认封面 */
import { PLUGIN_NAME } from "../components/constants.js"
import { log } from "../components/logger.js"
import { versionFooter } from "../components/pluginVersion.js"
import { renderLivePushImg } from "../components/render-html.js"
import { liveSource } from "../model/live-source.js"
import { readTable } from "../model/local.js"
import { liveQueueView } from "./live-bridge.js"

const text = v => String(v ?? "").trim()

/** LinkFlow 的追加钩子总共给 3 秒；这里留 600ms 给发送与彩蛋 */
const PUSH_TIMEOUT = 2400

const defaultModels = () => readTable(({ models }) => models)

const withTimeout = (value, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`推送图渲染超时（${ms}ms）`)), ms)
    Promise.resolve(value).then(
      result => {
        clearTimeout(timer)
        resolve(result)
      },
      err => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })

/**
 * 造一个 `onLivePush` 处理函数。
 *
 * 只在开播（`phase === "start"`）时出图：下播推送不需要排队信息，保留 LinkFlow 自己的封面。
 * 渲染失败 / 找不到主播 / 超时都返回 `null`，LinkFlow 照常发它自己的正文与封面。
 */
export function createLivePush({
  loadModels = defaultModels,
  source = liveSource,
  render = renderLivePushImg,
  version = versionFooter(PLUGIN_NAME),
  timeout = PUSH_TIMEOUT,
} = {}) {
  const inflight = new Set()
  return async ctx => {
    if (text(ctx?.phase) !== "start") return null
    const roomId = text(ctx?.roomId)
    const uid = text(ctx?.uid)
    const key = roomId || uid
    if (!key || inflight.has(key)) return null
    inflight.add(key)
    try {
      return await withTimeout(
        (async () => {
          const models = await loadModels()
          const view = liveQueueView(models, { roomId, uid })
          if (!view) return null
          const snapshot = await source.fetch({ roomIds: roomId ? [roomId] : [], uids: uid ? [uid] : [] })
          const room = (roomId ? snapshot?.byRoom?.[roomId] : null) ?? snapshot?.rooms?.[uid] ?? null
          const live = {
            state: "live",
            label: view.anchor,
            roomId: view.roomId || roomId,
            uid: view.uid || uid,
            link: view.url,
            title: text(room?.title) || text(ctx?.title),
            area: text(room?.area),
            cover: text(room?.cover),
            checkedAt: Date.now(),
          }
          return await render(models, view.anchor, { live, version })
        })(),
        timeout,
      )
    } catch (err) {
      log("warn", `[abyss-queue] 推送合并卡生成失败：${err?.message ?? err}`)
      return null
    } finally {
      inflight.delete(key)
    }
  }
}

/** 注册到 LinkFlow 的推送追加点；它没装 / 版本太老时什么都不做 */
export function installLivePush({ source = liveSource, push = null } = {}) {
  const handler = push ?? createLivePush({ source })
  try {
    return source.onPush(handler)
  } catch (err) {
    log("warn", `[abyss-queue] 注册推送追加钩子失败：${err?.message ?? err}`)
    return () => {}
  }
}