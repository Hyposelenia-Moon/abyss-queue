/** 开播推送合并卡：把封面、主播信息与排队情况画成一张图，交给 LinkFlow 顶替默认封面 */
import { PLUGIN_NAME } from "../components/constants.js"
import { canonicalAnchor, compileAliases } from "../components/aliases.js"
import { config } from "../components/config.js"
import { log } from "../components/logger.js"
import { at, memberDirectory, qqOfRow } from "../components/notify-send.js"
import { versionFooter } from "../components/pluginVersion.js"
import { renderLivePushImg } from "../components/render-html.js"
import { isLiveAlertOn } from "../model/live-alerts.js"
import { followersOf } from "../model/live-follow.js"
import { liveSource } from "../model/live-source.js"
import { readTable } from "../model/local.js"
import { getStore } from "../model/store.js"
import { anchorMatches } from "./anchor-live.js"
import { liveQueueView } from "./live-bridge.js"
import { isPending } from "./progress.js"

const text = v => String(v ?? "").trim()

const aliases = () => compileAliases(config.anchor_aliases)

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
 * 这一群、这一榜里要被 @ 的人：还在排队、选了这位主播、又开了这个榜的提醒。
 *
 * 按群算而不是全局算 —— 每群的名单与提醒设置都不同，混在一起会把别群的人 @ 进来。
 */
export async function mentionsOf({ models, view, groupId } = {}) {
  const gid = Number(groupId) || 0
  if (!gid || !view) return []
  const model = typeof models?.get === "function" ? models.get(view.sheet) : null
  if (!model) return []
  const dir = await memberDirectory(gid)
  const store = await getStore()
  const out = []
  const seen = new Set()
  for (const row of model.rows ?? []) {
    if (!isPending(row.status)) continue
    if (!anchorMatches(row.anchor, view.anchor)) continue
    const qq = qqOfRow(dir, { store, sheet: model.name, row: row.row, nickname: row.nickname })
    if (!qq || seen.has(qq)) continue
    if (!isLiveAlertOn(qq, model.name)) continue
    seen.add(qq)
    const seg = at(qq, row.nickname)
    if (seg) out.push(seg)
  }
  /* 爱播：关注了这位主播的人也要 @ 到——不看榜、不要求在排队；只在有这位成员的群里 @ */
  const followers = followersOf(view.anchor, aliases())
  const members = new Set(dir.values())
  for (const qq of followers) {
    if (!qq || seen.has(qq) || !members.has(qq)) continue
    seen.add(qq)
    const label = [...dir.entries()].find(([, value]) => value === qq)?.[0] ?? ""
    const seg = at(qq, label)
    if (seg) out.push(seg)
  }
  return out
}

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
          const ats = await mentionsOf({ models, view, groupId: text(ctx?.groupId) })
          const image = await render(models, view.anchor, { live, version })
          /* 图在前、@ 段在后交给 LinkFlow；它会把 at 段提到「昵称:」上方 */
          const parts = [image, ...ats].filter(Boolean)
          return parts.length ? parts : null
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