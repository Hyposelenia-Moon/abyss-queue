/**
 * 不存在的主播不能留下关注记录，使用独立成员检查拒绝前后的状态。
 */
import { GROUP, MEMBER_B, ensureStartTable, assert } from "./_helper.mjs"

export const meta = { name: "关注：拒绝不存在的主播且不留记录" }

export default async function ({ peer, framework, log }) {
  ensureStartTable({ framework })

  /** 起点：这个人还没关注过任何人 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_B, text: "#取关" })
  const before = await peer.expectGroupReply({ group: GROUP })
  log.info("初始取关", before.text)
  assert(
    /你还没有关注任何主播/.test(String(before.text ?? "")),
    `初始状态不对（应该是没关注）：${before.text}`,
  )

  /** 关注一个**不存在**的主播：必须提示没找到，且不能把状态改成"已关注" */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_B, text: "#关注 查无此主播" })
  const missing = await peer.expectGroupReply({ group: GROUP })
  log.info("关注不存在的主播", missing.text)
  assert(/没找到/.test(String(missing.text ?? "")), `关注不存在的主播竟然成功了：${missing.text}`)

  /** 失败之后状态仍是「没关注」——这是「拒绝分支不留副作用」的断言 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_B, text: "#爱播" })
  const stillEmpty = await peer.expectGroupReply({ group: GROUP })
  log.info("失败后查看", stillEmpty.text)
  assert(
    /你还没有关注任何主播/.test(String(stillEmpty.text ?? "")),
    `关注失败却留下了状态：${stillEmpty.text}`,
  )
}
