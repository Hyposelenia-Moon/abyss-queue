/** 跨插件桥接：把本插件的排队数据交给 LinkFlow 出图，把它的开播广播收回来 */
import { log } from "../components/logger.js"
import { parseEntries } from "../components/live-entry.js"
import { readTable } from "../model/local.js"
import { liveSource } from "../model/live-source.js"
import { liveStatus } from "../model/live-status.js"
import { anchorMatches } from "./anchor-live.js"
import { statusOf } from "./progress.js"

/** 本插件对外契约的版本；LinkFlow 按 `api` 判断能不能用 */
export const API_VERSION = 1

const text = v => String(v ?? "").trim()

/** 主播区里能当直播入口的那几格（房间号 / uid） */
const anchorRefs = anchor => parseEntries(anchor?.entry).filter(entry => entry?.roomId || entry?.uid)

const countStatus = (rows, kind) => rows.filter(row => statusOf(row?.status) === kind).length

/** 调用方可能直接给 `models`（Map），也可能给数组；统一成可迭代的表清单 */
const listOf = models => (typeof models?.values === "function" ? models.values() : models ?? [])

/**
 * 按房间号 / uid 找这个直播入口对应哪一榜的哪位主播，并顺手把排队情况压成一张卡片要用的数。
 *
 * @returns {{sheet, anchor, duty, recommend, roomId, uid, total, queued, waiting, rows, url} | null}
 */
export function liveQueueView(models, { roomId = "", uid = "" } = {}) {
  const wantRoom = text(roomId)
  const wantUid = text(uid)
  if (!wantRoom && !wantUid) return null
  for (const model of listOf(models)) {
    for (const anchor of model?.anchors ?? []) {
      const refs = anchorRefs(anchor)
      /* 房间号与 uid 任一命中都算：主播区有时只填了个人空间链接（只有 uid） */
      const hit =
        (wantRoom ? refs.find(entry => text(entry.roomId) === wantRoom) : null) ||
        (wantUid ? refs.find(entry => text(entry.uid) === wantUid) : null)
      if (!hit) continue
      const name = String(anchor?.name ?? "")
      const rows = (model?.rows ?? []).filter(row => {
        const kind = statusOf(row?.status)
        if (kind !== "queued" && kind !== "waiting") return false
        return anchorMatches(row?.anchor, name)
      })
      const room = text(hit.roomId) || wantRoom
      return {
        sheet: String(model?.name ?? ""),
        anchor: name,
        duty: String(anchor?.duty ?? ""),
        recommend: String(anchor?.recommend ?? ""),
        roomId: room,
        uid: text(hit.uid) || wantUid,
        total: rows.length,
        queued: countStatus(rows, "queued"),
        waiting: countStatus(rows, "waiting"),
        rows: rows.map(row => ({ row: Number(row?.row) || 0, nickname: String(row?.nickname ?? ""), status: String(row?.status ?? "") })),
        url: room ? `https://live.bilibili.com/${room}` : "",
      }
    }
  }
  return null
}

/** 表里所有能开播的入口，按「主播名 + 房间号/uid」合并，`sheets` 是它出现过的榜 */
export function liveAnchors(models) {
  const out = new Map()
  for (const model of listOf(models)) {
    const sheet = String(model?.name ?? "")
    for (const anchor of model?.anchors ?? []) {
      const name = String(anchor?.name ?? "")
      if (!name) continue
      for (const ref of anchorRefs(anchor)) {
        const roomId = text(ref.roomId)
        const uid = text(ref.uid)
        const key = `${name}|${roomId}|${uid}`
        const item = out.get(key) ?? { name, sheets: [], roomId, uid }
        if (!item.sheets.includes(sheet)) item.sheets.push(sheet)
        out.set(key, item)
      }
    }
  }
  return [...out.values()]
}

const defaultModels = () => readTable(({ models }) => models)

/**
 * 挂 `globalThis.AbyssQueue`（只读，不含 QQ / 凭证），并把 LinkFlow 的开播事件记进直播缓存。
 *
 * @returns {{api:number, liveQueueOf:Function, anchors:Function}}
 */
export function installLiveBridge({ loadModels = defaultModels, source = liveSource, status = liveStatus } = {}) {
  const api = Object.freeze({
    api: API_VERSION,
    liveQueueOf: async query => liveQueueView(await loadModels(), query ?? {}),
    anchors: async () => liveAnchors(await loadModels()),
  })
  globalThis.AbyssQueue = api
  try {
    source.subscribe(info => {
      // 事件只补一次 0→1；@ 谁、发不发仍由本插件的 tick 与订阅名单决定
      status.noteExternalStart(info)
    })
  } catch (err) {
    log("warn", `[abyss-queue] 注册 LinkFlow 开播事件失败：${err?.message ?? err}`)
  }
  return api
}