/**
 * 群名单对账：删行必须按写锁里现查的绑定，而不是机器人读名单时抄下来的旧行号。
 *
 * 场景：表里两行「甲」「乙」，绑定在表被压缩后整体错了位（10001→6、10002→5）。
 * 生产里 `ownershipIn` 会用重建结果把绑定按昵称对齐回 10001→5、10002→6；
 * 对账若拿旧行号删人，就会删掉「甲」（没错的人），这正是要防的。
 */
import assert from "node:assert/strict"
import { shared } from "./plugin.mjs"
import { installCtx } from "../ctx.js"
import { reconcileRoster } from "../roster-sync.js"

const { createChecker } = await shared("test/_helper.mjs")
const { check, finish } = createChecker("群名单对账（按写锁里的绑定删行）")

const SHEET = "幽境危战"
const makeModel = () => ({
  name: SHEET,
  dataStart: 4,
  col: { nickname: true, status: true, gameName: true },
  rows: [
    { row: 5, seq: "1", nickname: "甲", status: "排队中" },
    { row: 6, seq: "2", nickname: "乙", status: "排队中" },
  ],
})

await (async () => {
  console.log("【1】绑定错位：删的是该退群的人（乙，第 6 行），不是抄下来的旧第 5 行")
  {
    const model = makeModel()
    const models = new Map([[SHEET, model]])
    /** 机器人读名单时抄下来的绑定：10001 在第 6 行、10002 在第 5 行（都是旧值） */
    const bindStore = {
      tableVersion: "旧版本",
      data: {
        binds: { [SHEET]: { 10001: { row: 6, nickname: "甲" }, 10002: { row: 5, nickname: "乙" } } },
        queueFront: {},
      },
      save: async () => {},
    }
    /** 写锁里 ownershipIn 会把绑定按昵称重新对齐到 10001→5、10002→6 */
    const realigned = { [SHEET]: { 10001: { row: 5, nickname: "甲" }, 10002: { row: 6, nickname: "乙" } } }
    const dropped = []
    const recorded = []
    installCtx({
      store: async () => bindStore,
      table: () => ({
        mutate: async (fn, opts = {}) => {
          const fake = {
            version: "a".repeat(64),
            models,
            model: name => models.get(name),
            setCell: () => {},
          }
          const out = await fn(fake)
          if (opts.afterCommit) await opts.afterCommit({ fp: fake.version, changed: true })
          return out
        },
      }),
      ownershipIn: async () => ({ binds: realigned, locks: {} }),
      snapshotBeforeWrite: async () => null,
      persistState: async () => {},
      recordChanges: list => recorded.push(...list),
      dropRowsAndMigrate: async (ctx, bySheet) => {
        let removed = 0
        for (const [sheet, rows] of bySheet) {
          const target = models.get(sheet)
          for (const row of rows) {
            dropped.push({ sheet, row })
            target.rows = target.rows.filter(r => r.row !== row)
            removed++
          }
        }
        return { removed, locks: {}, shiftRows: {} }
      },
    })
    const out = await reconcileRoster([{ qq: "10001", nick: "甲" }], { drop: true })
    check("只删一行", () => assert.equal(out.removed, 1, JSON.stringify(out)))
    check("删的是乙（第 6 行），不是被旧行号指到的甲（第 5 行）", () => {
      assert.deepEqual(dropped, [{ sheet: SHEET, row: 6 }])
      assert.equal(model.rows.length, 1)
      assert.equal(model.rows[0].nickname, "甲")
    })
    check("改动记录写的是乙", () => {
      const rec = recorded.find(r => r.kind === "remove")
      assert.ok(rec, JSON.stringify(recorded))
      assert.equal(rec.nick, "乙")
      assert.equal(rec.row, 6)
    })
  }

  console.log("\n【2】绑定里那个人这一行已经没了：跳过，不按旧行号误删")
  {
    const model = makeModel()
    const models = new Map([[SHEET, model]])
    const bindStore = {
      tableVersion: "旧版本",
      data: { binds: { [SHEET]: { 10009: { row: 99, nickname: "早就不在的人" } } }, queueFront: {} },
      save: async () => {},
    }
    const dropped = []
    installCtx({
      store: async () => bindStore,
      table: () => ({
        mutate: async (fn, opts = {}) => {
          const fake = { version: "b".repeat(64), models, model: name => models.get(name), setCell: () => {} }
          const out = await fn(fake)
          if (opts.afterCommit) await opts.afterCommit({ fp: fake.version, changed: true })
          return out
        },
      }),
      /** 表里查不到这个人 → 重建后没有他的绑定 */
      ownershipIn: async () => ({ binds: {}, locks: {} }),
      snapshotBeforeWrite: async () => null,
      persistState: async () => {},
      recordChanges: () => {},
      dropRowsAndMigrate: async (ctx, bySheet) => {
        for (const [sheet, rows] of bySheet) for (const row of rows) dropped.push({ sheet, row })
        return { removed: 0, locks: {}, shiftRows: {} }
      },
    })
    const out = await reconcileRoster([{ qq: "10001", nick: "甲" }], { drop: true })
    check("一行都没删", () => {
      assert.deepEqual(dropped, [])
      assert.equal(out.removed, 0)
      assert.equal(model.rows.length, 2)
    })
  }

  await finish()
})().catch(err => {
  console.error(err)
  process.exit(1)
})