/** 深境螺旋允许「等待开启 + 已完成」同名并存（4.29.0） */
import { createSoftChecker, must } from "../../test/_helper.mjs"

const { check, finish } = createSoftChecker("同名两行只在深境螺旋放行")

const { installCtx } = await import("../ctx.js")
installCtx({ config: { anchor_aliases: {} } })
const { validateRows } = await import("../rows.js")
const { findByNickname } = await import("../../modules/queue.js")

const modelOf = (name, rows) => ({
  name,
  headerRow: 9,
  rows,
  anchors: [],
  options: { anchor: ["公共队列"], goal: ["卓越模式｜满原石"], status: ["排队中", "等待开启", "已完成"] },
  col: { status: "F", anchor: "C", goal: "D" },
})

const dupProblems = (name, existingStatus, incomingStatus) => {
  const model = modelOf(name, [{ row: 10, nickname: "甲", status: existingStatus, anchor: "公共队列", goal: "卓越模式｜满原石" }])
  const problems = validateRows(model, [
    {
      row: 20,
      values: { nickname: "甲", gameName: "甲的游戏", anchor: "公共队列", goal: "卓越模式｜满原石", status: incomingStatus },
    },
  ])
  return problems.filter(p => p.includes("昵称与表格第"))
}

await check("深境螺旋：已完成 + 等待开启 两行同名放行", async () => {
  must(dupProblems("深境螺旋", "已完成", "等待开启").length === 0, "深境螺旋的「已完成 + 等待开启」被拦下了")
  must(dupProblems("深境螺旋", "等待开启", "已完成").length === 0, "反过来（等待开启 + 已完成）也被拦下了")
})

await check("深境螺旋：完成情况写的是人（主播名 / 群昵称）也算已完成那一侧", async () => {
  must(dupProblems("深境螺旋", "云舟", "等待开启").length === 0, "完成人写成名字时被误当成重复")
  must(dupProblems("深境螺旋", "等待开启", "群友甲").length === 0, "反过来（等待开启 + 完成人昵称）也被拦下了")
  must(dupProblems("深境螺旋", "等待开启", "等待开启").length === 1, "两行都等待开启却放行了")
})

await check("深境螺旋：再出现排队中仍算重复", async () => {
  must(dupProblems("深境螺旋", "已完成", "排队中").length === 1, "排队中与已完成同名没有被拦")
})

await check("其它榜：同样的两行仍按唯一昵称校验", async () => {
  must(dupProblems("幽境危战", "已完成", "等待开启").length === 1, "幽境危战的同名两行被放行了")
})

await check("认人只认还在排的那行，两行都在排才报歧义", async () => {
  const model = modelOf("深境螺旋", [
    { row: 10, nickname: "甲", status: "已完成" },
    { row: 11, nickname: "甲", status: "等待开启" },
  ])
  const one = findByNickname(model, "甲")
  must(one.length === 1 && one[0].row === 11, `应当只认等待开启那行，实际 ${JSON.stringify(one.map(r => r.row))}`)
  const both = findByNickname(modelOf("深境螺旋", [
    { row: 10, nickname: "甲", status: "排队中" },
    { row: 11, nickname: "甲", status: "等待开启" },
  ]), "甲")
  must(both.length === 2, "两行都在排队里时应当保留歧义，交给上层报出来")
})

await finish()
