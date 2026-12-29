/** `#排队直播状态` —— 强制刷新一轮主播开播状态 */
import { config } from "../components/config.js"
import { PLUGIN_DSC, PLUGIN_NAME } from "../components/constants.js"
import { liveStatusLines, refreshAnchorLiveDetailed } from "../modules/anchor-live.js"
import { refreshSourceLabel } from "../model/live-source.js"
import { AppBase } from "../components/base.js"

export class AbyssLiveStatus extends AppBase {
  constructor() {
    super({
      name: PLUGIN_NAME,
      dsc: PLUGIN_DSC,
      event: "message",
      priority: 4000,
      rule: [{ reg: "^#排队直播状态$", fnc: "showLiveStatus" }],
    })
  }
  async showLiveStatus() {
    return this.safe(async () => {
      if (!config.anchor_live?.enable) {
        return this.reply("直播状态检测没有开启：请主人开启直播检测后再试。", true)
      }
      const models = [...(await this.models()).values()]
      const result = await refreshAnchorLiveDetailed(models, Date.now(), {
        force: true,
        maxResolve: Number.MAX_SAFE_INTEGER,
        includeSources: true,
      })
      const lines = liveStatusLines(models)
      const summary =
        result.failed > 0 || result.skipped > 0
          ? `刷新未完成\n共 ${result.total} 个直播入口，本轮成功 ${result.refreshed} 个，失败 ${result.failed} 个，跳过 ${result.skipped} 个。\n以下状态包含缓存，失败或跳过的直播入口尚未更新。`
          : `已刷新 ${result.total} 个直播入口`
      return this.reply(
        `【开播状态】${summary}\n数据源：${refreshSourceLabel(result.sources)}\n${lines.length ? lines.join("\n") : "没有查到状态：检查主播区 B 站直播间链接或服务器到 B 站接口的网络。"}`,
        true,
      )
    })
  }
}