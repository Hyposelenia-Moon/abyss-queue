/** 隔离配置必须最先就位：ESM 的静态 import 先于顶层代码执行， */
import { ensureEnv } from "./env.mjs"
// 定时任务写盘：一条任务算完到写盘之间，别的任务写进来的字段不能被整份 state 盖掉
import assert from "node:assert/strict"
import fs from "node:fs"
import { createChecker, installFrameworkStubs, requireSource } from "./_helper.mjs"
import { registerEditorService, resetEditorService } from "../editor/service.js"

const SOURCE = await requireSource()
const { check, finish } = createChecker("定时任务写盘")

const MEMBERS = { 名单样本甲: "11001", 名单样本乙: "11002" }
const ENV = await ensureEnv({
  prefix: "abyss-queue-merge-",
  extra: {
    notify: { enable: true, groups: [20000] },
    roster: { group: "20000", cron: "0 5 * * *" },
    anchor_aliases: {},
  },
})
await fs.promises.copyFile(SOURCE, ENV.fixture)
installFrameworkStubs({ members: MEMBERS })

const { config } = await import("../components/config.js")
const STATE = config.notifyStatePath
const readState = () => JSON.parse(fs.readFileSync(STATE, "utf8"))
const writeState = value => fs.writeFileSync(STATE, JSON.stringify(value, null, 2), "utf8")

/** 名单推送走编辑器进程内直调：在推送「路上」往状态文件写一个别的任务留下的字段 */
let pushedMark = 0
const MARK = "merge-marker"
registerEditorService({
  roster: async () => {
    pushedMark += 1
    const state = readState()
    state.daily = { ...(state.daily ?? {}), [MARK]: "另一个人写的" }
    writeState(state)
    return { ok: true, renamed: 0, removed: 0 }
  },
})

const { AbyssQueueQuery } = await import("../apps/queue.js")

const D = new Date(2026, 9, 20, 5, 30, 0)
/** 第一条 tick 只记基线（ready=false 时什么都不推），先热身一轮，再测合并写盘 */
await new AbyssQueueQuery().tick(new Date(2026, 9, 20, 4, 30, 0), "progress")
await new AbyssQueueQuery().tick(D, "roster")

check("等到名单推送时，别的任务写进来的字段还在", () => {
  const state = readState()
  assert.equal(pushedMark, 1, "名单推送应当只调用一次")
  assert.equal(state.daily?.[MARK], "另一个人写的", `状态文件里少了标记：${JSON.stringify(state.daily)}`)
})
check("本任务自己的当天标记也写上了", () => assert.equal(readState().daily?.roster, "2026-10-20"))

/** 反向：本任务没碰别人的字段，也不把别人的字段写丢 */
check("名单任务不覆盖进度任务的主角字段", () => {
  const state = readState()
  assert.ok(state.rows && typeof state.rows === "object", "基线 rows 应该在")
  assert.ok(Number(state.at) > 0, "基线 at 应该在")
})

resetEditorService()
await finish()
