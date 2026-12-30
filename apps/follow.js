/** `#关注` / `#取关` / `#爱播` —— 爱播：每人只关注一位主播，开播时在推送里 @ 你 */
import { config } from "../components/config.js"
import { PLUGIN_DSC, PLUGIN_NAME } from "../components/constants.js"
import { AppBase } from "../components/base.js"
import { compileAliases } from "../components/aliases.js"
import { anchorDetailView } from "../components/render.js"
import { followAnchor, followOf, unfollowAnchor } from "../model/live-follow.js"
import { liveLookup } from "../modules/anchor-live.js"
import { replyAnchorDetail } from "../modules/anchor-detail.js"
import { resolveAnchorName } from "../modules/anchor-resolve.js"

const aliases = () => compileAliases(config.anchor_aliases)
const USAGE = "用法：#关注 <主播名>（每人只能关注一位，换人直接再发一次）\n#取关 —— 取消关注\n#爱播 —— 看关注的那位（与 #主播 <名字> 一样）"

export class AbyssFollow extends AppBase {
  constructor() {
    super({
      name: PLUGIN_NAME,
      dsc: PLUGIN_DSC,
      event: "message",
      priority: 4000,
      rule: [
        { reg: "^#关注(?:\\s+(\\S+))?$", fnc: "follow" },
        { reg: "^#取关$", fnc: "unfollow" },
        { reg: "^#爱播$", fnc: "showFollow" },
      ],
    })
  }

  async follow() {
    return this.safe(async () => {
      const arg = /^#关注(?:\s+(\S+))?$/.exec(this.e.msg.trim())?.[1]
      const qq = String(this.e.user_id ?? "").trim()
      if (!qq) return this.reply("未能识别你的 QQ，请更换账号后重试。", true)
      if (!arg) {
        const cur = followOf(qq)
        return this.reply(cur ? `你当前关注的是「${cur}」。\n${USAGE}` : `还没有关注任何主播。\n${USAGE}`, true)
      }
      const models = await this.models()
      const detail = anchorDetailView([...models.values()], resolveAnchorName(models, arg, aliases()), { liveLookup })
      if (!detail) return this.reply(`未找到「${arg}」这位主播，可通过 #主播 查看名单。`, true)
      const isNew = followAnchor(qq, detail.name)
      return this.reply(
        isNew
          ? `已关注「${detail.name}」，开播时会在推送里 @ 你。`
          : `已换成「${detail.name}」（每人只能关注一位），开播时会在推送里 @ 你。`,
        true,
      )
    })
  }

  async unfollow() {
    return this.safe(async () => {
      const qq = String(this.e.user_id ?? "").trim()
      const cur = followOf(qq)
      if (!cur) return this.reply("你还没有关注任何主播。", true)
      if (!unfollowAnchor(qq)) return this.reply(`取消关注「${cur}」未成功，请稍后重试。`, true)
      return this.reply(`已取消关注「${cur}」。`, true)
    })
  }

  async showFollow() {
    return this.safe(async () => {
      const qq = String(this.e.user_id ?? "").trim()
      const cur = followOf(qq)
      if (!cur) return this.reply(`你还没有关注任何主播。\n${USAGE}`, true)
      const models = await this.models()
      const out = await replyAnchorDetail(this, this.e, models, cur, { liveLookup })
      if (out === null)
        return this.reply(`关注的「${cur}」已经不在当前表里了，用 #关注 <主播名> 重新选一位。`, true)
      return out
    })
  }
}