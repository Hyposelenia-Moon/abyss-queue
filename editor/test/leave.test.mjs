/**
 * 编辑器的退队动作（`editor/leave.js`）：行归属在写锁里判定。
 * 这里只测判定与写入顺序——表用桩（只实现 `model` / `clearRow`），归属由 `ownershipIn` 桩给出。
 */
import assert from "node:assert/strict"
import { shared } from "./plugin.mjs"
import { makeLeave, pickLeaveRow } from "../leave.js"
import { FIELDS } from "../defs.js"
import { isDoneStatus } from "../status.js"

const { createChecker } = await shared("test/_helper.mjs")
const { check, finish } = createChecker("退队归属（编辑器写锁里判定）")

const SHEET = "幽境危战"
const rowOf = (row, nickname, status = "排队中") => ({ row, nickname, status, seq: String(row) })
const keyOf = row => `${SHEET}#${row}`

/** 一张三行的表：5/6 都叫「甲」，7 叫「乙」 */
const tableOf = (rows = [rowOf(5, "甲"), rowOf(6, "甲"), rowOf(7, "乙")]) => {
  const state = { rows: rows.map(r => ({ ...r })), cleared: [] }
  const table = {
    mutate: async (fn, opts = {}) => {
      const ctx = {
        model: () => ({ name: SHEET, rows: state.rows }),
        clearRow: (sheet, at) => {
          assert.equal(sheet, SHEET)
          state.cleared.push(Number(at))
          state.rows = state.rows.filter(r => r.row !== Number(at))
        },
      }
      const out = await fn(ctx)
      if (opts.afterCommit) await opts.afterCommit({ fp: "f".repeat(64), changed: true })
      return out
    },
  }
  return { state, table: () => table }
}

const depsOf = ({ table, binds = {}, locks = {} }) => {
  const seen = { persisted: null, records: [], remaps: [] }
  const leave = makeLeave({
    table,
    store: async () => ({ version: 2, data: { binds, locks } }),
    ownershipIn: async () => ({ binds, locks }),
    persistState: async (info, plan) => {
      seen.persisted = { fp: info.fp, plan }
    },
    snapshotBeforeWrite: async () => null,
    changes: { remap: (sheet, map) => seen.remaps.push([sheet, map]) },
    recordChanges: list => seen.records.push(...list),
    FIELDS,
    AUTOSAVE_SNAPSHOT_MS: 1000,
    isDoneStatus,
  })
  return { leave, seen }
}

await (async () => {
  console.log("【1】本人有绑定：直接清自己那一行，绑定与锁一起清掉")
  {
    const binds = { [SHEET]: { 10001: { row: 6, nickname: "甲" } } }
    const locks = { [keyOf(6)]: { qq: "10001", nickname: "甲" } }
    const t = tableOf()
    const { leave, seen } = depsOf({ table: t.table, binds, locks })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("outcome 是 removed，行号是 6", () => {
      assert.equal(out.outcome, "removed", JSON.stringify(out))
      assert.equal(out.row, 6)
    })
    check("只清第 6 行，第 5 行那个同名的「甲」不动", () => assert.deepEqual(t.state.cleared, [6]))
    check("绑定与锁都删掉", () => {
      assert.equal(binds[SHEET]?.["10001"], undefined, JSON.stringify(binds))
      assert.equal(locks[keyOf(6)], undefined, JSON.stringify(locks))
    })
    check("afterCommit 落盘的是删完之后的 binds/locks", () => {
      assert.ok(seen.persisted, "没有落盘")
      assert.equal(seen.persisted.plan.binds, binds)
      assert.equal(seen.persisted.plan.locks, locks)
    })
    check("给审计记一条改动记录", () => assert.equal(seen.records.length, 1, `记了 ${seen.records.length} 条`))
    check("changes.remap 通知前端这一行已删除", () => assert.deepEqual(seen.remaps, [[SHEET, { 6: 0 }]]))
  }

  console.log("\n【2】绑定行已被别人占：按昵称找回自己的那一行，绝不动别人的行")
  {
    const binds = { [SHEET]: { 10001: { row: 5, nickname: "甲" }, 10002: { row: 5, nickname: "甲" } } }
    const locks = {}
    const t = tableOf()
    const { leave } = depsOf({ table: t.table, binds, locks })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("改清第 6 行（第 5 行归 10002）", () => {
      assert.equal(out.outcome, "removed", JSON.stringify(out))
      assert.equal(out.row, 6)
      assert.deepEqual(t.state.cleared, [6])
    })
    check("10002 的绑定原样保留", () => assert.equal(binds[SHEET]["10002"]?.row, 5))
  }

  console.log("\n【3】同名两行都没有归属：不猜，回 missing")
  {
    const t = tableOf()
    const { leave } = depsOf({ table: t.table })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("outcome 是 missing", () => assert.equal(out.outcome, "missing"))
    check("一行都没清", () => assert.deepEqual(t.state.cleared, []))
  }

  console.log("\n【4】已完成的行：回 completed，不删行")
  {
    const binds = { [SHEET]: { 10001: { row: 5, nickname: "甲" } } }
    const t = tableOf([rowOf(5, "甲", "已完成")])
    const { leave } = depsOf({ table: t.table, binds })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("outcome 是 completed，并带上状态", () => {
      assert.equal(out.outcome, "completed", JSON.stringify(out))
      assert.equal(out.status, "已完成")
    })
    check("行没被清、绑定也没动", () => {
      assert.deepEqual(t.state.cleared, [])
      assert.equal(binds[SHEET]["10001"]?.row, 5)
    })
  }

  console.log("\n【5】同名的两行都归别人：回 missing，不抢")
  {
    const binds = { [SHEET]: { 10002: { row: 5, nickname: "甲" }, 10003: { row: 6, nickname: "甲" } } }
    const t = tableOf()
    const { leave } = depsOf({ table: t.table, binds })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("outcome 是 missing", () => assert.equal(out.outcome, "missing"))
    check("别人的两行都在", () => assert.deepEqual(t.state.cleared, []))
  }

  console.log("\n【6】绑定优先于昵称：绑定行昵称是旧名也认")
  {
    const binds = { [SHEET]: { 10001: { row: 7, nickname: "甲" } } }
    const t = tableOf([rowOf(5, "甲"), rowOf(7, "改名后的甲")])
    const model = { name: SHEET, rows: t.state.rows }
    const picked = pickLeaveRow({ model, view: { get: () => ({ row: 7 }), qqsOf: () => ["10001"] }, sheet: SHEET, qq: "10001", names: ["甲"] })
    check("pickLeaveRow 选中绑定的第 7 行", () => assert.equal(picked?.row, 7))
    const { leave } = depsOf({ table: t.table, binds })
    const out = await leave({ sheet: SHEET, qq: "10001", names: ["甲"] })
    check("实际清掉第 7 行", () => {
      assert.equal(out.outcome, "removed", JSON.stringify(out))
      assert.deepEqual(t.state.cleared, [7])
    })
  }

  await finish()
})().catch(err => {
  console.error(err)
  process.exit(1)
})