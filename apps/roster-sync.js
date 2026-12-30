/** `#排队同步名单` —— 主人专用：**立刻**扫一次群成员名单并推给编辑器 */
import { PLUGIN_DSC, PLUGIN_NAME } from "../components/constants.js"
import { config } from "../components/config.js"
import { log } from "../components/logger.js"
import { pushRoster } from "../model/roster.js"
import { AppBase } from "../components/base.js"

export class AbyssRosterSync extends AppBase {
  constructor() {
    super({
      name: PLUGIN_NAME,
      dsc: PLUGIN_DSC,
      event: "message",
      priority: 4000,
      rule: [{ reg: "^#排队同步名单$", fnc: "rosterSync", permission: "master", log: true }],
    })
  }
  async rosterSync() {
    return this.safe(async () => {
      if (this.e?.isMaster !== true) return this.reply("只有机器人的主人才能同步群成员名单", true)
      const out = await pushRoster({ force: true })
      if (out?.ok)
        return this.reply(
          `群成员名单已更新：${out.count} 人` +
            (out.renamed ? `，顺手改了 ${out.renamed} 行的群昵称` : "") +
            (out.removed ? `，退群的删掉 ${out.removed} 行` : ""),
          true,
        )
      if (out?.skipped) {
        log("warn", `[abyss-queue] 手动同步名单跳过：${out.skipped}`)
        if (!config.roster.group) return this.reply("请先设置群成员名单来源群，再发一次 #排队同步名单。", true)
      }
      return this.reply("本次未能更新，等待下一次自动同步即可", true)
    })
  }
}
