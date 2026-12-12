/**
 * 权限闸：主人专属命令对普通成员必须拒绝，对主人必须放行。
 *
 * 挑 `#排队同步名单` 是因为它是**唯一带 `permission: "master"` 的命令**，
 * 而且拒绝分支是纯文本、不依赖表数据，两种身份都能稳定断言。
 *
 * 顺带验一条框架契约：`masterQQ` 是否真被写成 `masterId`——
 * 只写 `master` 不写 `masterQQ` 时，这类「直接读 masterQQ」的逻辑在 CI 里会走无主人分支，
 * 测到的就不是真实行为（公共侧 `docs/契约.md` 第 2 节专门点了这条）。
 */
import { GROUP, MASTER, MEMBER_A, assert } from "./_helper.mjs"

export const meta = { name: "权限：主人专属命令拒绝普通成员" }

export default async function ({ peer, log }) {
  /** 普通成员：必须被拒 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队同步名单" })
  const denied = await peer.expectGroupReply({ group: GROUP })
  log.info("普通成员的回复", denied.text)
  assert(
    /只有机器人的主人/.test(String(denied.text ?? "")),
    `普通成员竟然没被拒：${denied.text}`,
  )

  /**
   * 主人：必须放行到业务分支。
   *
   * 不断言「名单已更新 N 人」——那取决于群成员夹具与 `roster.group` 配置，
   * 在 CI 里没有来源群，会走到「请先设置来源群」那一支。这里只断言
   * **不再出现权限拒绝**，也就是权限闸确实按 isMaster 放行了。
   */
  await peer.sendGroupMessage({ group: GROUP, user: MASTER, text: "#排队同步名单" })
  const allowed = await peer.expectGroupReply({ group: GROUP })
  log.info("主人的回复", allowed.text)
  assert(
    !/只有机器人的主人/.test(String(allowed.text ?? "")),
    `主人竟然被权限闸拦住了：${allowed.text}`,
  )
}
