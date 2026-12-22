/** 通过别名、总览和数字序号读取合成表。 */
import { GROUP, MEMBER_A, ensureStartTable, assert, assertNoError } from "./_helper.mjs"

export const meta = { name: "读表：单榜、总览与序号查询" }

export default async function ({ peer, framework, log }) {
  ensureStartTable({ framework })

  /** 单榜查询允许图片或文本回复。 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队 危战" })
  const single = await peer.expectGroupReply({ group: GROUP })
  log.info("单榜查询", single.text || "(图片)")
  assertNoError(single)
  assert((single.segments ?? []).length > 0, "单榜查询没有任何回复内容")

  /** `#排队`：总览三张榜 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队" })
  const overview = await peer.expectGroupReply({ group: GROUP })
  log.info("总览", overview.text || "(图片)")
  assertNoError(overview)
  assert((overview.segments ?? []).length > 0, "总览没有任何回复内容")

  /**
   * 数字参数：`#排队 1` 走「按序号选榜」。
   *
   * 这条是**读表真的成功了**的强证据：序号要查 `sheetChoices(models)` 才解析得出来，
   * 表没读出来时这里会是 `没找到这个榜`（见 `apps/queue.js` 的 `resolveSheet`）。
   * 注意 `#排队 不存在的榜` 这种**不会命中规则**——`SHEET_CMD_REGEX` 的
   * `SHEET_CMD_ARG` 只认已知榜名或数字，发出去连回复都没有，所以别用它当反例。
   */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队 1" })
  const byIndex = await peer.expectGroupReply({ group: GROUP })
  log.info("按序号选榜", byIndex.text || "(图片)")
  assertNoError(byIndex)
  assert(!/没找到这个榜/.test(String(byIndex.text ?? "")), `序号解析失败：${byIndex.text}`)
  assert((byIndex.segments ?? []).length > 0, "按序号选榜没有任何回复内容")
}
