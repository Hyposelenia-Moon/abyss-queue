/**
 * 开播提醒订阅：按「谁 + 哪个榜」记录。
 *
 * 3.0 起从「按主播」改成「按榜」：编辑器里每个榜一个开关，开启后只有
 * 「在这个榜排队、且选的这位主播开播」时才会 @ 本人。
 * 旧版按主播的订阅（v2）无法一一对应到榜，读取时直接忽略，由用户在新开关里重选。
 */
import fs from "node:fs"
import path from "node:path"
import { config } from "../components/config.js"

const VERSION = 3

const emptyState = () => ({ version: VERSION, uids: {} })

export function readLiveAlerts(file = config.liveAlertsPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"))
    if (raw?.version === VERSION && raw.uids && typeof raw.uids === "object") {
      return { version: VERSION, uids: raw.uids }
    }
    return emptyState()
  } catch {
    return emptyState()
  }
}

function writeLiveAlerts(state, file = config.liveAlertsPath) {
  const next = { version: VERSION, uids: state.uids ?? {} }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`)
  fs.renameSync(temp, file)
  return next
}

const sheetsOf = entry => new Set((Array.isArray(entry?.sheets) ? entry.sheets : []).map(name => String(name ?? "").trim()).filter(Boolean))

export function liveAlertOf(qq, file = config.liveAlertsPath) {
  const key = String(qq ?? "").trim()
  const entry = key ? readLiveAlerts(file).uids[key] : null
  return { sheets: [...sheetsOf(entry)] }
}

export const isLiveAlertOn = (qq, sheet = "", file = config.liveAlertsPath) => {
  const name = String(sheet ?? "").trim()
  return Boolean(name) && sheetsOf(readLiveAlerts(file).uids[String(qq ?? "").trim()]).has(name)
}

export function setLiveAlert(qq, sheet, on, file = config.liveAlertsPath) {
  const key = String(qq ?? "").trim()
  const name = String(sheet ?? "").trim()
  if (!key) throw new Error("setLiveAlert 需要一个 QQ")
  if (!name) throw new Error("setLiveAlert 需要榜名")
  const state = readLiveAlerts(file)
  const entry = { ...(state.uids[key] ?? {}), at: Date.now() }
  const sheets = sheetsOf(entry)
  if (on) sheets.add(name)
  else sheets.delete(name)
  if (sheets.size) state.uids[key] = { ...entry, sheets: [...sheets] }
  else delete state.uids[key]
  return writeLiveAlerts(state, file)
}

/** 某人在这些榜里开了提醒的榜名（编辑器下发用） */
export const alertSheetsOf = (qq, file = config.liveAlertsPath) => liveAlertOf(qq, file).sheets