/**
 * 权限闸：`#清榜` 对普通成员必须拒绝、对主人必须放行。
 *
 * **为什么不用 `#排队同步名单`**：那条规则带 `permission: "master"`，是**给框架 loader 看的**——
 * TRSS 在规则匹配阶段就会先拦一道，拦下来之后**回不回消息、回什么都由框架决定**，
 * 公共侧 `expectGroupReply` 很可能直接超时。插件自己第 20 行还有一道 `isMaster` 判断，
 * 但外层框架那道先执行，场景就测不到插件的行为、而是在测框架。
 *
 * `#清榜` 没有 `permission` 字段，权限判断完全在插件里（`apps/queue.js` 的 `clear()`），
 * 拒绝分支是纯文本、不依赖表数据，两种身份都能稳定断言。
 *
 * 用 `MEMBER_A`（普通成员）与 `MASTER`（主人）两个身份，各发一次。
 */
import { GROUP, MASTER, MEMBER_A, ensureStartTable, assert } from "./_helper.mjs"

export const meta = { name: "权限：清榜拒绝普通成员、放行主人" }

export default async function ({ peer, framework, log }) {
  /**
   * 先落起始表：主人那条会走到 `manualClear`，缺表时会抛错被 `clear()` 的 catch 接住、
   * 回「手动清榜没成功」。断言虽然仍成立（那不是权限拒绝），但测到的是失败路径而不是业务分支，
   * 落表之后才是真的在验「权限放行后能进到清榜逻辑」。
   */
  ensureStartTable({ framework })

  /** 普通成员：必须被拒 */
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#清榜 剧诗" })
  const denied = await peer.expectGroupReply({ group: GROUP })
  log.info("普通成员的回复", denied.text)
  assert(
    /只有主人或白名单管理员/.test(String(denied.text ?? "")),
    `普通成员竟然没被拒：${denied.text}`,
  )

  /**
   * 主人：必须放行到业务分支。
   *
   * 不断言「清榜完成 N 行」——那取决于表里有没有数据、这一轮清没清过；
   * 这里只断言**不再出现权限拒绝**，也就是权限判断确实按 isMaster 放行了。
   * 主人这条会走到 `manualClear`，缺表时会抛错被 `clear()` 自己的 catch 接住、
   * 回「手动清榜没成功，请稍后再试。」——那也不是权限拒绝，断言依然成立。
   */
  await peer.sendGroupMessage({ group: GROUP, user: MASTER, text: "#清榜 剧诗" })
  const allowed = await peer.expectGroupReply({ group: GROUP })
  log.info("主人的回复", allowed.text)
  assert(
    !/只有主人或白名单管理员/.test(String(allowed.text ?? "")),
    `主人竟然被权限闸拦住了：${allowed.text}`,
  )
}
