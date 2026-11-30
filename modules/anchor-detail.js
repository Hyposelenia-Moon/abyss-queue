/** 单个主播详情：开播时出卡片图，没开播回文本（`#主播 <名字>` 与 `#爱播` 共用同一份口径） */
import { renderAnchorLiveImg } from "../components/render-html.js"
import { anchorDetailView, renderAnchorDetail } from "../components/render.js"
import { versionFooter } from "../components/pluginVersion.js"
import { PLUGIN_NAME } from "../components/constants.js"

/**
 * 找不到这位主播时返回 `null`，调用方自己决定提示什么。
 * 返回值与 `renderAnchorLiveImg` / `reply` 一致，直接 `return` 即可。
 */
export const replyAnchorDetail = async (ctx, e, models, name, { liveLookup, version = versionFooter(PLUGIN_NAME) } = {}) => {
  const detail = anchorDetailView([...models.values()], name, { liveLookup })
  if (!detail) return null
  const text = renderAnchorDetail(detail)
  const live = (detail.entryViews ?? []).some(item => item.live?.state === "live")
  if (live) return renderAnchorLiveImg(ctx, e, [...models.values()], detail.name, { version, liveLookup, text })
  return ctx.reply(text, true)
}