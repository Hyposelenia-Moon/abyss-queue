/**
 * 冒烟：插件被框架加载、命令能命中、帮助图能出。
 *
 * 这是**最不依赖数据**的一条：`#排队帮助` 不读表，只读 `resources/queue/help-cfg.js` 出图。
 * 它同时验证三件基础设施是否就位：插件装载成功、规则注册成功、框架的 puppeteer 渲染可用。
 */
import { GROUP, MEMBER_A, assert, hasImage } from "./_helper.mjs"

export const meta = { name: "冒烟：帮助命令出图" }

export default async function ({ peer, log }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队帮助" })
  const reply = await peer.expectGroupReply({ group: GROUP })

  log.info("帮助回复", reply.text || "(图片)")
  /**
   * 断言「出的是图」而不是「有回复」：
   * 帮助命令只有出图这一条路（渲染器坏了会退成文本），
   * 那就抓不到 image 段——这条能真的红。
   *
   * 这条同时证明了三件事：插件被框架加载了（否则规则不注册、根本不会有回复）、
   * 规则命中正确、框架的 puppeteer 渲染可用。
   * **不另做「框架日志里有 [abyss-queue]」的断言**：插件日志走 `globalThis.logger`，
   * 落到哪个文件由框架决定，与公共侧 `framework.logs()` 读的那份不保证是同一个。
   */
  assert(hasImage(reply), `帮助没出图（段=${JSON.stringify(reply.segments)}）`)
}
