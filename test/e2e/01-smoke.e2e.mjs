/**
 * 冒烟：插件被框架加载、命令能命中、帮助图能出。
 *
 * 这是**最不依赖数据**的一条：`#排队帮助` 不读表，只读 `resources/queue/help-cfg.js` 出图。
 * 它同时验证三件基础设施是否就位：插件装载成功、规则注册成功、框架的 puppeteer 渲染可用。
 */
import { GROUP, MEMBER_A, assert, hasImage } from "./_helper.mjs"

export const meta = { name: "冒烟：帮助命令出图" }

export default async function ({ peer, framework, log }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队帮助" })
  const reply = await peer.expectGroupReply({ group: GROUP })

  log.info("帮助回复", reply.text || "(图片)")
  /**
   * 断言「出的是图」而不是「有回复」：
   * 帮助命令只有出图这一条路（没有文本兜底以外的分支），
   * 渲染器坏了会退成文本，那就抓不到 image 段——这条能真的红。
   */
  assert(hasImage(reply), `帮助没出图（段=${JSON.stringify(reply.segments)}）`)

  /** 插件确实被框架加载了：启动日志里有载入行 */
  const logs = framework.logs()
  assert(/\[abyss-queue\]/.test(logs), "框架日志里没有 abyss-queue 的输出，插件可能没加载")
}
