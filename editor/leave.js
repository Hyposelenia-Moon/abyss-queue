/**
 * 退队：行归属在编辑器的写锁里判定
 *
 * 机器人侧只发"谁要退队"（QQ + 这人在群里可能用的几个昵称），不再自己挑行：
 * 表可能在这两步之间被压缩、别人改名或被顶掉，按旧行号提交会清掉别人的报名。
 * 判定顺序：本人在这一榜的绑定行 → 没有绑定才按昵称，且必须**唯一命中、没有别人占**。
 */
import { lockKey } from "./acl.js"
import { bindView, dropBindsAt } from "./ownership.js"
import { editRecord } from "./rows.js"
import { queueDisplayPositions } from "./status.js"

/** 只读候选：返回 { row, nickname } 或 null；不认识就交回「没在排队」，不猜 */
export const pickLeaveRow = ({ model, view, sheet, qq, names = [] } = {}) => {
  const id = String(qq ?? "")
  /** 这一行没有别人占着（绑定里除了本人之外没有第二个 QQ） */
  const free = row => view.qqsOf(sheet, row).every(other => String(other) === id)
  const at = row => model.rows.find(r => r.row === Number(row)) ?? null
  const bind = view.get(sheet, id)
  if (bind) {
    const hit = at(bind.row)
    if (hit && free(hit.row)) return hit
  }
  const hits = []
  for (const name of names) {
    const want = String(name ?? "").trim()
    if (!want) continue
    for (const row of model.rows) {
      if (String(row.nickname ?? "").trim() !== want) continue
      if (!free(row.row) || hits.includes(row)) continue
      hits.push(row)
    }
  }
  return hits.length === 1 ? hits[0] : null
}

/**
 * 写锁内的退队动作
 *
 * 返回 { outcome, row?, seq?, nickname? }：`removed` 已清行、`completed` 已完成不予退队、
 * `missing` 表里找不到这一行（同名但归别人、或压根没排队）。
 */
export function makeLeave(deps) {
  const {
    table,
    store,
    ownershipIn,
    persistState,
    snapshotBeforeWrite,
    changes,
    recordChanges,
    FIELDS,
    AUTOSAVE_SNAPSHOT_MS,
    isDoneStatus,
  } = deps
  return async function leave({ sheet, qq, names = [] } = {}) {
    const sheetName = String(sheet ?? "").trim()
    const id = String(qq ?? "").trim()
    if (!sheetName) throw new Error("缺少 sheet")
    if (!id) throw new Error("缺少 qq")
    const bindStore = await store()
    const wanted = [...new Set((Array.isArray(names) ? names : []).map(n => String(n ?? "").trim()).filter(Boolean))]
    let out = { outcome: "missing" }
    let plan = null
    const records = []
    await table().mutate(
      async ctx => {
        const model = ctx.model(sheetName)
        const state = await ownershipIn(ctx, bindStore)
        const binds = state.binds
        const locks = state.locks
        const row = pickLeaveRow({ model, view: bindView(binds), sheet: sheetName, qq: id, names: wanted })
        if (!row) return out
        const nickname = String(row.nickname ?? "").trim()
        const seq = queueDisplayPositions(model).get(Number(row.row)) ? String(queueDisplayPositions(model).get(Number(row.row))) : ""
        if (isDoneStatus(row.status)) {
          out = { outcome: "completed", row: row.row, seq, nickname, status: String(row.status ?? "").trim() }
          return out
        }
        const snapshot = await snapshotBeforeWrite({ throttleMs: AUTOSAVE_SNAPSHOT_MS })
        const changed = {}
        for (const f of FIELDS) {
          const before = String(row[f.key] ?? "").trim()
          if (before) changed[f.key] = [before, ""]
        }
        ctx.clearRow(sheetName, row.row)
        /** 本人的旧绑定可能还指着别人的行（表被压缩过），一并清掉，免得下次又按旧行号找 */
        const own = binds[sheetName]
        if (own && Object.hasOwn(own, id)) {
          delete own[id]
          if (!Object.keys(own).length) delete binds[sheetName]
        }
        dropBindsAt(binds, sheetName, row.row)
        delete locks[lockKey(sheetName, row.row)]
        plan = { binds, locks }
        if (Object.keys(changed).length) {
          records.push(
            editRecord(
              { role: "admin", identity: { qq: id, nick: nickname } },
              sheetName,
              row.row,
              changed,
              { via: "退队", snapshot },
            ),
          )
        }
        out = { outcome: "removed", row: row.row, seq, nickname }
        return out
      },
      {
        afterCommit: async info => {
          await persistState(info, plan)
          if (records.length) recordChanges(records.map(r => ({ ...r, version: info.fp })))
          if (plan && out.outcome === "removed") changes.remap(sheetName, { [out.row]: 0 })
        },
      },
    )
    return out
  }
}