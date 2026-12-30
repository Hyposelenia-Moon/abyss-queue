/** `#退队 <榜>` / `#退队 全部`：取消自己在某榜（或全部榜）的排队 */
import { PLUGIN_DSC, PLUGIN_NAME } from "../components/constants.js"
import { log } from "../components/logger.js"
import { resolveSheet, sheetChoices } from "../modules/router.js"
import { leaveRow, tidySheet } from "../model/editor-commands.js"
import { AppBase } from "../components/base.js"

const USAGE = "用法：#退队 <榜>（一次一个榜）或 #退队 全部"

export class AbyssQueueLeave extends AppBase {
  constructor() {
    super({
      name: PLUGIN_NAME,
      dsc: PLUGIN_DSC,
      event: "message",
      priority: 4000,
      rule: [
        {
          reg: /^#退队/, /** 不带空格的「#退队剧诗」也进来说明用法，不能静默吞掉 */
          fnc: "leave",
          permission: "all",
          log: true,
        },
      ],
    })
  }
  async leave() {
    return this.safe(async () => {
      const rest = String(this.e?.msg ?? "").replace(/^#退队/, "").replace(/^\s+/, "").trim()
      if (!rest || /\s/.test(rest)) return this.reply(USAGE)
      const models = await this.models({ force: true })
      const all = rest === "全部"
      let wanted
      if (all) {
        wanted = sheetChoices(models)
      } else {
        const sheet = resolveSheet(rest, models)
        if (!sheet) return this.reply(`没找到「${rest}」这个榜；${USAGE}`)
        wanted = [sheet]
      }
      const qq = String(this.e?.user_id ?? "").trim()
      const names = [...new Set(this.nicknames().map(s => String(s ?? "").trim()).filter(Boolean))]
      const nick = names[0] ?? qq
      const done = []
      const completed = []
      const missing = []
      const failed = []
      for (const sheet of wanted) {
        if (!models.get(sheet)) {
          missing.push({ sheet, reason: "表里没有这个榜" })
          continue
        }
        try {
          /**
           * 只把「谁要退」交给编辑器：行由它在写锁里按归属判定（`editor/leave.js`）。
           * 机器人这边按旧行号猜、再以管理员身份清行，会把别人的报名一起清掉。
           */
          const out = await leaveRow({ caller: { qq, nick }, sheet, names })
          if (out.outcome === "removed") done.push({ sheet, seq: out.seq, nickname: out.nickname })
          else if (out.outcome === "completed") completed.push({ sheet, seq: out.seq, nickname: out.nickname })
          else missing.push({ sheet, reason: "没在这个榜排队" })
        } catch (err) {
          log("warn", `[abyss-queue] 退队失败（${sheet}）：${err?.message ?? err}`)
          failed.push({ sheet, reason: String(err?.message ?? err) })
        }
      }
      if (done.length) await tidySheet(all ? "" : done[0].sheet)
      const lines = []
      for (const r of done) lines.push(`· ${r.sheet}：已退出（原第 ${r.seq} 位，${r.nickname || nick}）`)
      for (const r of completed) lines.push(`· ${r.sheet}：已完成${r.seq ? `（原第 ${r.seq} 位）` : ""}，不予退队`)
      for (const r of missing) lines.push(`· ${r.sheet}：没有退（${r.reason}）`)
      for (const r of failed) lines.push(`· ${r.sheet}：没退成（${r.reason}）`)
      const head = done.length
        ? all
          ? `已退出全部可退的榜（${done.length} 个）`
          : `已退出「${done[0].sheet}」的排队`
        : completed.length
          ? "该行已完成，不能退队"
          : "没有可退的排队"
      return this.reply([head, ...lines].join("\n"))
    })
  }
}