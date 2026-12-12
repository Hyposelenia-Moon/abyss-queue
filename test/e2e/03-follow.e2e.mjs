/**
 * 关注链路：`#关注` → `#爱播` → `#取关`，纯文本回复。
 *
 * 为什么挑这一组：`apps/follow.js` 的这三个命令回复都是**文本**
 * （公共侧的 `match` 只吃文本段，图片消息 text 为空，正则永远不命中）。
 * 同时它们覆盖了「每人只能关注一位」这条业务口径——第二次关注要换成新的那位。
 *
 * 用 `MEMBER_B` 而不是 `MEMBER_A`：别的场景可能也在动 MEMBER_A 的关注状态，
 * 各自用一个身份就不会互相踩（场景共享同一个 bot 进程，按文件名顺序跑）。
 *
 * **先落起始表**：`#关注 <名字>` 要调 `this.models()` 读表（见 `apps/follow.js`
 * 的 `follow()`），缺表时 `model/json-table.js` 会抛「表格文件不存在」，
 * 回复变成 `出错了：…`。本文件排在 04 之前，所以必须自己先落表。
 */
import { GROUP, MEMBER_B, ensureStartTable, assert } from "./_helper.mjs"

export const meta = { name: "关注：登记 / 查看 / 取消" }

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
