/**
 * 读表：落一份起始表之后，查询类命令必须能读到三张榜。
 *
 * 这是本接入里**唯一碰真表**的场景：插件不会自动生成 `data/queue.xlsx`，
 * 空框架里读表会抛错（`model/json-table.js` 的 bootstrap 要读这份镜像），
 * 所以先落表再验——它同时验证了「从磁盘读工作簿 → 建模型 → 命令命中」整条链路。
 *
 * 顺序依赖：本文件按文件名排在 04，前面的场景都不写表，所以这里负责落表。
 * `ensureStartTable()` 本身幂等，别的场景将来若先落了也不会重复写。
 */
import { GROUP, MEMBER_A, ensureStartTable, assert, assertNoError } from "./_helper.mjs"

export const meta = { name: "读表：起始表落盘后查询三张榜" }

export default async function ({ peer, framework, log }) {
  const wrote = ensureStartTable({ framework })
  log.info(wrote ? "已落起始表（空模板）" : "起始表已存在，跳过落盘")

  /**
   * `#排队 危战`：单榜查询。
   *
   * 断言两点：① 不是错误兜底（说明表读出来了、榜名解析成功）；
   * ② 出了图（这条命令只有出图一条路）。**不断言图里的字节**——
   * 字体与渲染细节会因平台抖动，那不该让 CI 红。
   */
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
