/** 自动主播收窄：状态里出现的主播 → 收窄到那几位；主播 + 本人 → 公共队列 */
import { statusLabels } from "../status.js"
import { autoAnchorOfStatus, singleAnchorOfStatus } from "../status-anchor.js"
import { createSoftChecker } from "../../test/_helper.mjs"

const { check, finish } = createSoftChecker("自动主播收窄")
const anchors = [{ name: "丹青" }, { name: "竹风" }]

const cases = [
  ["单主播", ["丹青"], "晚晴", "丹青"],
  ["枪战复合：等待不影响已完成人", statusLabels("7.2丹青 7.3等待开启"), "晚晴", "丹青"],
  ["同人合并版本", statusLabels("7.1/7.2丹青 7.3等待开启"), "晚晴", "丹青"],
  ["本人完成不改", ["晚晴"], "晚晴", ""],
  ["本人完成标记不改", ["本人已完成"], "晚晴", ""],
  ["群昵称碰巧等于主播名也不改本人", ["丹青"], "丹青", ""],
  ["两位主播不改", ["丹青", "竹风"], "晚晴", ""],
  ["枪战两位完成人不改", statusLabels("7.1丹青 7.2竹风 7.3等待开启"), "晚晴", ""],
  ["只有排队中不改", ["排队中"], "晚晴", ""],
  ["未知名字不改", ["不存在的人"], "晚晴", ""],
]

for (const [label, status, nickname, expected] of cases) {
  check(label, () => singleAnchorOfStatus(status, nickname, anchors) === expected)
}

const autoCases = [
  ["单主播 -> 收窄", ["丹青"], "晚晴", { mode: "anchors", anchors: ["丹青"] }],
  ["两位主播 -> 都选上", ["丹青", "竹风"], "晚晴", { mode: "anchors", anchors: ["丹青", "竹风"] }],
  ["主播 + 本人 -> 公共队列", ["丹青", "晚晴"], "晚晴", { mode: "public", anchors: [] }],
  ["主播 + 特殊人 -> 公共队列", ["丹青", "不存在的人"], "晚晴", { mode: "public", anchors: [] }],
  ["全是本人/特殊人 -> 不动", ["晚晴", "不存在的人"], "晚晴", { mode: "none", anchors: [] }],
  ["枪战多主播", statusLabels("7.1丹青 7.2竹风 7.3等待开启"), "晚晴", { mode: "anchors", anchors: ["丹青", "竹风"] }],
  ["枪战主播 + 本人", statusLabels("7.1丹青 7.2晚晴 7.3等待开启"), "晚晴", { mode: "public", anchors: [] }],
]

for (const [label, status, nickname, expected] of autoCases) {
  check(label, () => JSON.stringify(autoAnchorOfStatus(status, nickname, anchors)) === JSON.stringify(expected))
}

await finish()