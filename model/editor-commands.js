/** 插件对编辑器的写命令：整理、插队、退队、清榜核查、周期清榜。 */
import crypto from "node:crypto"
import fsp from "node:fs/promises"
import { log } from "../components/logger.js"
import { getEditorService } from "../editor/service.js"
import { snapshotBuffer, tableFile } from "./local.js"
import { docFileOf } from "./queue-doc.js"
import { ROSTER_QQ } from "./roster.js"

const serviceOf = (name, need) => {
  const service = getEditorService()
  if (!service?.[name]) throw new Error(`编辑器没有在进程内挂载（${need}需要它）`)
  return service
}

export async function tidySheets({ sheet } = {}) {
  const out = await serviceOf("tidy", "整理").tidy({ qq: ROSTER_QQ, nick: "每日整理" }, { sheet: String(sheet ?? "") })
  const parts = (out.tidied ?? []).filter(t => t.moved).map(t => `${t.sheet} ${t.moved} 行`)
  log("info", `[abyss-queue] 每日整理完成：共挪 ${out.moved ?? 0} 行` + (parts.length ? `（${parts.join("、")}）` : "（本来就已经是有序的）"))
  return { ok: true, ...out }
}

export async function tidySheet(sheet = "") {
  try {
    return await tidySheets({ sheet: String(sheet ?? "") })
  } catch (err) {
    log("warn", `[abyss-queue] 退队后的整理失败（${sheet || "全部榜"}）：${err?.message ?? err}`)
    return null
  }
}

export async function moveRow({ caller = {}, sheet, row, nick = "" } = {}) {
  const out = await serviceOf("moveRow", "插队").moveRow(
    { role: "admin", qq: String(caller.qq ?? ""), nick: String(caller.nick ?? "") },
    { sheet: String(sheet ?? ""), row: Number(row), mode: "queue-front", nick: String(nick ?? "") },
  )
  log(
    "info",
    `[abyss-queue] 插队：${sheet} 第 ${row} 行${nick ? `（${nick}）` : ""} → ${out?.moved ? `第 ${out.to} 行` : "未移动"}`,
  )
  return { ok: true, ...out }
}

/**
 * 退队：只把「谁要退」交给编辑器，行由它在写锁里按归属判定（`editor/leave.js`）。
 * 以前这里按机器人算出的行号、以管理员身份清行：表被压缩或有人改名后行号会漂，
 * 就会把别人的报名一起清掉。返回 { ok, outcome: "removed" | "completed" | "missing", row?, seq?, nickname? }。
 */
export async function leaveRow({ caller = {}, sheet, names = [] } = {}) {
  const qq = String(caller.qq ?? "").trim()
  const nickname = String(caller.nick ?? "").trim()
  const wanted = [
    ...new Set([...(Array.isArray(names) ? names : []), nickname].map(n => String(n ?? "").trim()).filter(Boolean)),
  ]
  const out = await serviceOf("leave", "退队").leave({ sheet, qq, names: wanted })
  const who = out.nickname || nickname || qq || "？"
  log(
    "info",
    out.outcome === "removed"
      ? `[abyss-queue] 退队已提交：${sheet} 第 ${out.row} 行（${who}）`
      : `[abyss-queue] 退队未执行：${sheet} ${out.outcome}（${who}）`,
  )
  return { ok: out.outcome === "removed", ...out }
}

/**
 * 当前表的版本 = 编辑器打开表时算出的 sha256（`editor/model/json-table.js`），
 * 也是清榜 `expect` 要的那个值。不能自己 hash `queue.xlsx`：那只是导出镜像，
 * 字节与 `queue.json` 不同，两边永远不相等（2026-12-01 清榜反复 409 的根因）。
 * 优先问编辑器要；没挂载时退回 hash `queue.json`（与编辑器同一份字节）。
 */
export async function tableVersion() {
  const service = getEditorService()
  if (service?.health) {
    try {
      const out = await service.health({})
      const version = String(out?.version ?? "").trim()
      if (/^[0-9a-f]{64}$/i.test(version)) return version
      log("warn", "[abyss-queue] 编辑器 health 没给出有效版本，改用 queue.json 的摘要")
    } catch (err) {
      log("warn", `[abyss-queue] 从编辑器取版本失败：${err?.message ?? err}`)
    }
  }
  try {
    const buffer = await fsp.readFile(docFileOf(tableFile()))
    return crypto.createHash("sha256").update(buffer).digest("hex")
  } catch (err) {
    if (err?.code !== "ENOENT") throw err
    // 还没迁到 queue.json 的旧环境（套件的临时表就是这种）：退回镜像摘要，保持旧行为。
    log("warn", "[abyss-queue] 还没有 queue.json，清榜版本退回导出镜像的摘要")
    return crypto.createHash("sha256").update(await snapshotBuffer()).digest("hex")
  }
}

export const sourceVersionOf = tableVersion

export async function markChecked({ sheet, version, rows = [] } = {}) {
  const sourceVersion = String(version ?? "").trim()
  if (!/^[0-9a-f]{64}$/i.test(sourceVersion)) throw new Error("清榜核查缺少有效版本")
  if (!rows.length) return { updated: 0, rows: [] }
  const service = serviceOf("checkDone", "标记完成")
  const out = await service.checkDone(
    { qq: ROSTER_QQ, nick: "清榜核查" },
    {
      sheet: String(sheet),
      version: sourceVersion,
      rows: rows.map(r => ({ row: Number(r.row), nickname: String(r.nickname), goal: r.goal })),
    },
  )
  log("info", `[abyss-queue] 清榜核查：${sheet} 标记完成 ${out?.updated ?? 0} 行`)
  return { ok: true, ...out }
}

export async function cycleStatus(eventKey) {
  const key = String(eventKey ?? "").trim()
  if (!key) throw new Error("缺少 eventKey")
  const out = await serviceOf("cycleStatus", "清榜/开榜").cycleStatus({ qq: ROSTER_QQ, nick: "周期清榜" }, { eventKey: key })
  log("info", `[abyss-queue] 周期清榜状态：${key}（已完成 ${out?.done ? "是" : "否"}，未决 ${out?.pending ? "是" : "否"}）`)
  return { ok: true, done: Boolean(out?.done), pending: Boolean(out?.pending), protocol: Number(out?.protocol) }
}

export async function cycleWrite({ sheet, mode, promote = false, eventKey = "", version = "" } = {}) {
  const key = String(eventKey ?? "").trim()
  const sourceVersion = String(version ?? "").trim()
  if (!key) throw new Error("周期清榜缺少 eventKey")
  if (!/^[0-9a-f]{64}$/i.test(sourceVersion)) throw new Error("周期清榜缺少有效的归档源版本")
  const out = await serviceOf("cycle", "清榜/开榜").cycle({ qq: ROSTER_QQ, nick: "周期清榜" }, {
    sheet: String(sheet),
    mode,
    promote,
    eventKey: key,
    version: sourceVersion,
  })
  log(
    "info",
    out?.skipped
      ? `[abyss-queue] 周期清榜：${out?.sheet ?? sheet} 这一轮已经执行过，跳过`
      : `[abyss-queue] 周期清榜：${out?.sheet ?? sheet} 清除 ${out?.cleared ?? 0} 行${out?.promoted ? `，翻排队 ${out.promoted} 行` : ""}`,
  )
  return { ok: true, ...out }
}
