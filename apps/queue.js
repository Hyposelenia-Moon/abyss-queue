/** 查询类指令：`#排队`（含本人的排队信息）与单榜队列 */
import { config } from "../components/config.js"
import { ATTACK_VERSION_MESSAGE, attackVersionIndex, attackVersionNotice } from "../components/attack.js"
import { PLUGIN_DSC, PLUGIN_NAME } from "../components/constants.js"
import { fillEntry } from "../components/fill-entry.js"
import { at as atSegment, notifyGroups, sendToGroups } from "../components/notify-send.js"
import { versionFooter } from "../components/pluginVersion.js"
import { renderMenuImg, renderQueueImg } from "../components/render-html.js"
import { cachedRoster, pushRoster, ROSTER_MIN_INTERVAL_MS } from "../model/roster.js"
import { issueLink, recordLinkTarget } from "../model/editor-links.js"
import { getEditorService } from "../editor/service.js"
import { messageHandlesOf, replaceGroupOutput } from "../modules/group-link.js"
import { compileAliases } from "../components/aliases.js"
import { matchSheetCommand, SHEET_CMD_REGEX } from "../modules/commands.js"
import { atOrAfter, localDayKey } from "../modules/progress.js"
import { readState, TICK_NAME, tickTasks } from "../modules/notify.js"
import { notifyCompletions, notifyOpenSheets, notifyReverts } from "../modules/notify/send.js"
import { exactSelfView, mineView } from "../components/render.js"
import { liveLinesForMenu, liveLookup, refreshAnchorLiveDetailed, takeAnchorLiveStarted } from "../modules/anchor-live.js"
import { liveSource } from "../model/live-source.js"
import { resolveSheet, sheetChoices } from "../modules/router.js"
import { log } from "../components/logger.js"
import { readJson, statePath, writeJson } from "../model/queue-state.js"
import { windowEpoch } from "../model/identity.js"
import { isManagerQq, managerQqs } from "../model/whitelist.js"
import { dmSender, DM_FAILED_TEXT, recordManagerLink } from "../modules/manager-link.js"
import { tidySheets } from "../model/editor-commands.js"
import { runCycle, manualClear } from "../modules/cycle.js"
import { AppBase } from "../components/base.js"

const aliases = () => compileAliases(config.anchor_aliases)

export class AbyssQueueQuery extends AppBase {
  constructor() {
    super({
      name: PLUGIN_NAME,
      dsc: PLUGIN_DSC,
      event: "message",
      priority: 4000,
      rule: [
        { reg: SHEET_CMD_REGEX, fnc: "menu" },
        { reg: "^#清榜(?:\\s+\\S+)?$", fnc: "clear" },
      ],
    })
  }
  async init() {
    const groups = notifyGroups()
    const rosterGroup = String(config.roster?.group ?? "").trim()
    const managers = managerQqs()
    const liveOn = Boolean(config.anchor_live?.enable)
    if (groups.length || rosterGroup || managers.length || liveOn) {
      const cronOf = (value, fallback) => {
        const cron = String(value ?? "").trim()
        return cron || fallback
      }
      this.task = [
        {
          name: `${TICK_NAME} · 进度`,
          cron: cronOf(config.notify?.crons?.progress, "*/3 * * * *"),
          fnc: () => this.tick(new Date(), "progress"),
          log: false,
        },
        {
          name: `${TICK_NAME} · 每日`,
          cron: cronOf(config.notify?.crons?.daily, "0 * * * *"),
          fnc: () => this.tick(new Date(), "daily"),
          log: false,
        },
        {
          name: `${TICK_NAME} · 名单`,
          cron: cronOf(config.roster?.cron, "0 5 * * *"),
          fnc: () => this.tick(new Date(), "roster"),
          log: false,
        },
      ]
    } else {
      log(
        "info",
        "[abyss-queue] 定时任务没注册：notify.groups 与 roster.group 都没配、白名单里也没有主人/管理员" +
          "（@ 通知与群名单同步都无事可做）",
      )
    }
    if (config.notify?.enable !== false && !groups.length)
      log(
        "warn",
        "[abyss-queue] 进度通知已开但没配群号：请填 config.yaml 的 notify.groups，" +
          "否则「上一位完成 @ 下一位」「榜开启提醒」与「月末催办」都不会发",
      )
    if (!rosterGroup)
      log("info", "[abyss-queue] 还没配 roster.group（群号）：编辑器里不会有「群昵称候选」，按 QQ 的名单对账也不会跑")
    if (rosterGroup) {
      const kick = setTimeout(
        () =>
          Promise.resolve(pushRoster())
            .then(out => {
              if (!out?.ok && out?.skipped) log("info", `[abyss-queue] 启动后那次群成员名单同步没做：${out.skipped}`)
            })
            .catch(err => log("warn", `[abyss-queue] 启动后那次群成员名单同步失败：${err?.message ?? err}`)),
        20_000,
      )
      kick.unref?.()
    }
    if (liveOn) {
      const kick = setTimeout(
        () =>
          Promise.resolve()
            .then(async () => {
              const models = [...(await this.models()).values()]
              const result = await refreshAnchorLiveDetailed(models, new Date(), { force: true })
              if (result.failed || result.skipped) {
                log("warn", `[abyss-queue] 启动直播刷新未完成：成功 ${result.refreshed}/${result.total}，失败 ${result.failed}，跳过 ${result.skipped}`)
              }
            })
            .catch(err => log("warn", `[abyss-queue] 启动后那次直播状态刷新失败：${err?.message ?? err}`)),
        5_000,
      )
      kick.unref?.()
    }
  }
  async menu() {
    return this.safe(async () => {
      const msg = this.e.msg.trim()
      const dm = this.dmTarget()
      await this.ensureRosterKnows()
      const link = issueLink(this.e.user_id)
      const now = Date.now()
      if (/^#排队$/.test(msg)) {
        const models = await this.models({ force: true })
        const store = await this.store()
        const rawView = mineView(models, store, this.e.user_id, this.nickname(), {
          aliases: aliases(),
          moreNames: this.nicknames().slice(1),
          liveLookup,
        })
        const view = exactSelfView(rawView, this.nicknames())
        await this.syncIdentity(store, view)
        const choices = sheetChoices(models).map(n => models.get(n))
        const sheets = choices.map(m => m.name)
        this.logSelfHit(dm, view, store)
        const entry = this.entryOf(sheets, view, dm, { now })
        const live = liveLinesForMenu(choices, view.active)
        if (live && entry) entry.head = [live, entry.head].filter(Boolean).join("\n")
        await this.prepareEntry(entry, link, dm)
        const sent = await renderMenuImg(this, this.e, choices, {
          defaultSheet: config.default_sheet,
          version: versionFooter(PLUGIN_NAME),
          mine: view.active,
          entry,
          send: dm?.sender.send,
          onSent: dm ? () => { dm.delivered = true } : res => this.afterGroupOutput(res, entry),
        })
        return this.afterSend(sent, dm, now)
      }
      const { name } = matchSheetCommand(msg) ?? { name: "" }
      const models = await this.models({ force: true })
      const sheet = resolveSheet(name, models)
      if (!sheet) return this.reply(`没找到这个榜，发送 #排队 看总览；现有：${sheetChoices(models).join("、")}`)
      const store = await this.store()
      const model = models.get(sheet)
      const rawView = mineView(models, store, this.e.user_id, this.nickname(), {
        aliases: aliases(),
        moreNames: this.nicknames().slice(1),
        liveLookup,
      })
      const view = exactSelfView(rawView, this.nicknames())
      await this.syncIdentity(store, view)
      const myRow = view.active.find(a => a.sheet === sheet)?.row ?? 0
      this.logSelfHit(dm, view, store)
      const entry = this.entryOf([sheet], view, dm, { now })
      await this.prepareEntry(entry, link, dm)
      const sent = await renderQueueImg(this, this.e, model, {
        limit: config.list_limit,
        myRow,
        own: view.active.find(a => a.sheet === sheet) ?? null,
        entry,
        version: versionFooter(PLUGIN_NAME),
        send: dm?.sender.send,
        onSent: dm ? () => { dm.delivered = true } : res => this.afterGroupOutput(res, entry),
      })
      return this.afterSend(sent, dm, now)
    })
  }
  entryOf(sheets, view, dm, { now = Date.now() } = {}) {
    const resolved = String((view?.active ?? [])[0]?.nickname ?? "").trim()
    const entry = fillEntry(this, sheets, view.active, { manager: Boolean(dm), now, nick: resolved })
    if (!dm) return entry
    const lines = []
    if (view?.missed?.length) {
      const hint = this.missedHint(view)
      if (hint) lines.push(hint)
    }
    if (lines.length) entry.head = [entry.head, ...lines].filter(Boolean).join("\n")
    return entry
  }
  missedHint(view) {
    const nick = this.nickname()
    const names = this.nicknames()
    const shown = names.length ? names : [nick]
    const listText = shown.map(n => `「${n}」`).join(" / ")
    const sheets = [...new Set((view?.missed ?? []).map(m => m.sheet))].filter(Boolean)
    if (!sheets.length) return ""
    return [
      `⚠️ 队列里没找到你：「${listText}」在 ${sheets.join("、")} 里对不上。`,
      `把群名片改成上面这个名字（或让主播帮你改一下那一行），再发一次 #排队 就好。`,
    ].join("\n")
  }
  async ensureRosterKnows() {
    const group = String(config.roster?.group ?? "").trim()
    if (!group) return false
    const qq = String(this.e?.user_id ?? "").trim()
    if (!qq) return false
    const cache = cachedRoster(group)
    const age = Number(cache?.at) ? Date.now() - Number(cache.at) : Number.POSITIVE_INFINITY
    if (age < ROSTER_MIN_INTERVAL_MS) return false
    try {
      const pushed = await pushRoster()
      if (pushed?.ok) log("info", `[abyss-queue] #排队 前补推了一次群成员名单（距今超过一天）：${pushed.count} 人`)
      else if (pushed?.skipped) log("info", `[abyss-queue] #排队 前没补推群成员名单：${pushed.skipped}`)
      return Boolean(pushed?.ok)
    } catch (err) {
      log("warn", `[abyss-queue] #排队 前补推群成员名单失败（不影响这次回复）：${err?.message ?? err}`)
      return false
    }
  }
  logSelfHit(dm, view, store) {
    if (!dm) return
    const qq = String(dm.qq ?? "").trim()
    const hits = view?.active ?? []
    if (!hits.length) {
      log("info", `[abyss-queue] #排队（私聊档）qq=${qq} 群名片=「${this.nickname()}」⇒ 没认出本人行`)
      return
    }
    const detail = hits
      .map(a => {
        const bind = store?.get?.(a.sheet, qq)
        const via = bind && Number(bind.row) === Number(a.row) ? `绑定（记的昵称「${bind.nickname}」）` : "昵称兜底"
        return `${a.sheet}#${a.row}「${a.nickname}」← ${via}`
      })
      .join("、")
    log("info", `[abyss-queue] #排队（私聊档）qq=${qq} 群名片=「${this.nickname()}」⇒ ${detail}`)
  }
  dmTarget() {
    const qq = String(this.e?.user_id ?? "").trim()
    if (!qq) return null
    if (this.e?.isMaster !== true && !isManagerQq(qq)) return null
    return { qq, sender: dmSender(qq) }
  }
  afterSend(sent, dm, now) {
    if (!dm) return sent
    const delivered = sent || dm.delivered === true
    if (!delivered) {
      log("warn", `[abyss-queue] 私聊发不出填表链接（qq=${dm.qq}）：没加好友 / 框架没有 Bot.pickFriend`)
      return this.reply(DM_FAILED_TEXT)
    }
    if (dm.sender.messageId) {
      recordManagerLink(dm.qq, {
        nick: this.nickname(),
        window: windowEpoch(now),
        messageId: dm.sender.messageId,
        now,
      })
    } else {
      log("warn", `[abyss-queue] 私聊链接发出去了但框架没回消息 id（qq=${dm.qq}）：这一次没记进状态文件`)
    }
    return delivered
  }
  async prepareEntry(entry, link, dm) {
    const full = /点此填表：(https?:\/\/\S+)/.exec(String(entry?.link ?? ""))?.[1] ?? ""
    const mark = String(link?.v ?? "").trim()
    const code = String(link?.code ?? "").trim()
    if (!full || !mark || !code) return entry
    const saved = recordLinkTarget(this.e.user_id, mark, full)
    if (dm || !saved) return entry
    const base = String(config.editor.public_url ?? "").trim().replace(/\/+$/, "")
    if (!base) return entry
    const service = getEditorService()
    if (!service?.linkCode) {
      log("warn", "[abyss-queue] 短进入口不可用，已回退长链接：编辑器没有在进程内挂载")
      return entry
    }
    try {
      const target = await service.linkCode(null, { code })
      if (target?.url !== full) {
        log("warn", "[abyss-queue] 短进入口不可用，已回退长链接：口令没有换回同一条链接")
        return entry
      }
      entry.link = `点此填表：${base}/#code=${code}`
    } catch (error) {
      log("warn", `[abyss-queue] 短进入口不可用，已回退长链接：${error?.message ?? error}`)
    }
    return entry
  }
  async afterGroupOutput(res, entry = null) {
    if (this.e?.isGroup !== true) return
    const handles = messageHandlesOf(res)
    if (!handles.length) return
    // 只有「带填表链接」的那条才限时撤回；帮助 / 主播列表这类输出只管「同群只留最新一条」。
    if (!/https?:\/\//.test(String(entry?.link ?? ""))) return await replaceGroupOutput(this.e, handles)
    const qq = String(this.e?.user_id ?? "").trim()
    const keep = this.e?.isMaster === true || (qq ? isManagerQq(qq) : false)
    await replaceGroupOutput(this.e, handles, { keep })
  }
  async syncIdentity(store, view) {
    const qq = this.e.user_id
    for (const r of view.renames ?? [])
      log(
        "info",
        `[abyss-queue] QQ ${qq} 的群名片与表里昵称不一致：${r.sheet} 第 ${r.row} 行「${r.from}」→「${r.to}」（插件不写表，云端编辑器会自动同步）`,
      )
    let dirty = false
    for (const b of view.binds ?? []) {
      store.set(b.sheet, qq, { row: b.row, nickname: b.nickname })
      dirty = true
    }
    for (const d of view.drops ?? []) {
      if (store.del(d.sheet, qq)) dirty = true
    }
    if (dirty) {
      try {
        await store.save()
      } catch (err) {
        log("error", `[abyss-queue] 保存绑定失败：${err.message}`)
      }
    }
  }
  /**
   * 手动清榜兜底：定时任务错过了（机器人停机、cron 没覆盖 04:00 且过了 36 小时窗口）时用。
   * 只有主人/白名单管理员能发；走和自动清榜同一条链路，已经清过的轮次不会重复清。
   */
  async clear() {
    const qq = String(this.e.user_id ?? "")
    if (!this.e.isMaster && !isManagerQq(qq)) return this.reply("只有主人或白名单管理员可以手动清榜。", true)
    const arg = String(this.e.msg ?? "").replace(/^#清榜\s*/, "").trim()
    const models = await this.models()
    const choices = sheetChoices(models).join(" / ")
    if (!arg) return this.reply(`用法：#清榜 <榜名>（${choices}）\n会立刻归档并清榜，不用等每天 04:00。`, true)
    try {
      const sheet = resolveSheet(arg, models)
      if (!sheet) return this.reply(`没找到「${arg}」。可选：${choices}`, true)
      const out = await manualClear(sheet, { store: await this.store() })
      if (out.skipped) return this.reply(`【${sheet}】这一轮已经清过了（${out.key}），没有重复清。`, true)
      return this.reply(
        `【${sheet}】手动清榜完成：清掉 ${out.cleared ?? 0} 行${out.promoted ? `，翻排队 ${out.promoted} 行` : ""}；这一轮已记账（${out.key}）。`,
        true,
      )
    } catch (err) {
      log("warn", `[abyss-queue] 手动清榜失败：${err?.message ?? err}`)
      return this.reply(`手动清榜失败：${err?.message ?? err}`, true)
    }
  }

  /**
   * 三条 cron 共用：kind = progress（完成/回退/直播）| daily（开榜、清榜、月末、整理）|
   * roster（名单对账）；不带 kind 时全做（测试与手动兜底用）。
   */
  async tick(now = new Date(), kind = "all") {
    const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
    /* LinkFlow 可能比本插件晚加载：每次 tick 都补一次绑定，绑上后这条只记一次 */
    const boundBefore = liveSource.pushBound
    liveSource.sync()
    if (!boundBefore && liveSource.pushBound) log("info", "[abyss-queue] 已接上 LinkFlow 的开播推送：排队卡片与 @ 生效")
    const wantAll = kind === "all"
    const wantProgress = wantAll || kind === "progress"
    const wantDaily = wantAll || kind === "daily"
    const wantRoster = wantAll || kind === "roster"
    /* 本次 tick 做了哪些副作用（名单 / 整理），测试与排查要靠它区分「没做」和「做了但失败」 */
    const done = { roster: null, tidy: null }
    const models = [...(await this.models()).values()]
    const file = statePath()
    const prev = readState(() => readJson(file))
    const plan = tickTasks({
      prev,
      models,
      now: at,
      kind,
      cfg: {
        monthlyAt: config.notify?.monthly_at,
        monthlyEnable: config.notify?.monthly_enable,
      },
    })
    const day = localDayKey(at)
    if (!plan.ready) {
      writeJson(file, plan.state)
      log("info", `[abyss-queue] 已记录排队进度基线（${Object.keys(plan.state.rows ?? {}).length} 行）`)
      return done
    }
    /* 写盘统一走这两个：都先读回最新文件，只盖本任务这一小块，别的 cron 期间写的字段原样保留 */
    const flush = () => {
      const cur = readState(() => readJson(file)) ?? {}
      const next = { ...cur, ...plan.patch }
      if (plan.patch.daily) next.daily = { ...(cur.daily ?? {}), ...plan.patch.daily }
      if (JSON.stringify(next) !== JSON.stringify(cur)) writeJson(file, next)
      return next
    }
    const mark = fn => {
      const cur = readState(() => readJson(file)) ?? {}
      const next = { ...cur, daily: { ...(cur.daily ?? {}) } }
      fn(next)
      writeJson(file, next)
      return next
    }
    flush()

    const attackVersion = attackVersionNotice(prev, at)
    const keptAttackVersion = Number(prev?.attackVersion?.index ?? prev?.attackVersion ?? 0)
    if (attackVersion) mark(next => { next.attackVersion = attackVersion.index })
    else if (keptAttackVersion) mark(next => { next.attackVersion = keptAttackVersion })
    else if (!prev) {
      const current = attackVersionIndex(at)
      if (current) mark(next => { next.attackVersion = current })
    }

    const liveDay = localDayKey(at)
    const live = readState(() => readJson(file)) ?? {}
    const liveDaily =
      Boolean(config.anchor_live?.enable) && atOrAfter(at, "00:00") && live.daily?.live !== liveDay
    if (wantProgress && config.anchor_live?.enable) {
      try {
        const result = await refreshAnchorLiveDetailed(models, at, { force: liveDaily })
        if (result.failed) {
          log("warn", `[abyss-queue] 直播刷新未完成：成功 ${result.refreshed}/${result.total}，失败 ${result.failed}，跳过 ${result.skipped}`)
        }
        if (liveDaily && result.failed === 0 && result.skipped === 0) mark(next => { next.daily.live = liveDay })
      } catch (err) {
        log("warn", `[abyss-queue] 直播状态刷新失败：${err?.message ?? err}`)
      }
    }
    if (wantDaily) {
      try {
        await runCycle({ models, now: at, store: await this.store() })
      } catch (err) {
        log("warn", `[abyss-queue] 周期清榜任务失败：${err?.message ?? err}`)
      }
    }
    const groups = notifyGroups()
    if (wantRoster && plan.roster) {
      const pushed = await pushRoster()
      done.roster = pushed
      if (pushed?.ok) {
        mark(next => { next.daily.roster = day })
      } else if (pushed?.skipped) {
        /* 冷却命中说明 24 小时内已经推过，名单是今天的：把当天标记补上，别让每个 tick 都再试一遍 */
        if (Number(pushed.age) < ROSTER_MIN_INTERVAL_MS) mark(next => { next.daily.roster = day })
        log("info", `[abyss-queue] 群成员名单这次没推：${pushed.skipped}`)
      } else if (pushed?.error) {
        log("warn", `[abyss-queue] 群成员名单推送失败：${pushed.error}`)
      }
    }
    if (wantDaily && plan.tidy) {
      try {
        const tidied = await tidySheets()
        const store = await this.store()
        let moved = 0
        for (const [sheet, rowMap] of Object.entries(tidied?.shiftRows ?? {}))
          moved += store.remap(sheet, rowMap)
        if (moved) await store.save()
        mark(next => { next.daily.tidy = day })
        done.tidy = { moved, rows: Object.keys(tidied?.shiftRows ?? {}).length }
      } catch (err) {
        log("warn", `[abyss-queue] 每日整理失败（下一个 tick 还会再试）：${err?.message ?? err}`)
        done.tidy = { error: err?.message ?? String(err) }
      }
    }
    if (!groups.length) return done
    if (wantProgress && attackVersion) {
      const atAll = atSegment("all")
      await sendToGroups(groups, [atAll, `\n${ATTACK_VERSION_MESSAGE}`])
    }
    if (wantDaily) await notifyOpenSheets(models, plan.openNow, groups, at)
    if (wantProgress) {
      await notifyCompletions(models, plan.completions, groups, { store: await this.store() })
      await notifyReverts(models, plan.reverts, groups)
    }
    if (config.anchor_live?.enable) {
      /* 开播提醒由 LinkFlow 的推送统一发（本插件只提供合并图与 @ 名单），这里把待发事件取走即可 */
      takeAnchorLiveStarted()
    }
    return done
  }
}
