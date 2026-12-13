/**
 * 冒烟：插件被框架加载、命令能命中、帮助命令有响应。
 *
 * 这是**最不依赖数据**的一条：`#排队帮助` 不读表，只读 `resources/queue/help-cfg.js`。
 * 它验证两件基础设施是否就位：插件装载成功、规则注册成功。
 *
 * **为什么不硬断言「必须出图」**：`components/render-html.js` 的 `renderOrFallback` 本来就把
 * 「出图失败 → 退纯文本」当成正常降级（生产环境渲染器崩了也不能让群友收不到帮助）。
 * 出图依赖框架的 puppeteer + Chromium，而 Chromium 在 CI runner 上要现下
 * （框架的 `.puppeteerrc.cjs` 找不到系统 Chrome 就 `skipDownload = false`）。
 * 把「出图」钉死会让 CI 因为浏览器装不上而红——那不是本插件的问题。
 *
 * 所以这里断言的是**契约**：必须有回复；如果有图就算出图路径通了，
 * 如果只有文本，那必须是**帮助文本兜底**（不是空、不是报错）。渲染能力本身由插件自己保证降级。
 */
import { GROUP, MEMBER_A, assert, hasImage } from "./_helper.mjs"

export const meta = { name: "冒烟：帮助命令有响应" }

export default async function ({ peer, log, env }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER_A, text: "#排队帮助" })
  const reply = await peer.expectGroupReply({ group: GROUP })

  const text = String(reply.text ?? "").trim()
  const image = hasImage(reply)
  log.info(`帮助回复：${image ? "(图片)" : text.slice(0, 200)}`)

  /** ① 插件被加载了、规则命中了：否则根本不会有回复 */
  assert((reply.segments ?? []).length > 0, "帮助命令没有任何回复（插件可能没加载 / 规则没注册）")

  /** ② 不许是错误兜底 */
  assert(!/^出错了：/.test(text), `帮助命令报错了：${text.slice(0, 300)}`)

  /**
   * ③ 要么出图，要么是帮助文本兜底。
   *
   * 兜底文本里必有帮助标题或分组内容（`renderHelpText` 拼的是 `cfg.title` + 各组条目）；
   * 空字符串或随便一句话都不算。
   */
  if (!image) {
    assert(text.length > 0, "帮助既没出图也没有文本兜底")
    assert(
      /帮助|排队|主播/.test(text),
      `帮助退成了文本兜底，但内容不像帮助文本：${text.slice(0, 300)}`,
    )
    log.warn(`本次没出图（渲染器不可用），走了文本兜底；平台=${env?.platform ?? "?"}`)
  }
}
