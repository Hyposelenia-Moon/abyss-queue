/** 主播直播：刷新编排、视图查询（开播提醒的 @ 与合并卡在 live-push.js） */
import { canonicalAnchor, compileAliases } from "../components/aliases.js"
import { config } from "../components/config.js"
import { parseEntries } from "../components/live-entry.js"
import { liveStatus } from "../model/live-status.js"

const aliases = () => compileAliases(config.anchor_aliases)

export const anchorMatches = (value, name, aliasMap = aliases()) => {
  const want = canonicalAnchor(name, aliasMap)
  return String(value ?? "")
    .split(/[,，、]/)
    .map(s => s.trim())
    .filter(Boolean)
    .some(part => canonicalAnchor(part, aliasMap) === want)
}

export const liveLookup = (entry, status = liveStatus) => {
  if (!config.anchor_live?.enable) return null
  const hit = status.lookup(entry)
  const cover = typeof status.coverFor === "function" ? status.coverFor(entry) : ""
  if (hit) return hit.cover || !cover ? hit : { ...hit, cover }
  // 房间记录还没刷新过或已过期：至少把见过的封面带出去，卡片上不必退回首字占位
  if (!cover) return null
  return { state: "off", label: "未开播", roomId: "", uid: "", link: "", checkedAt: 0, title: "", cover, area: "" }
}

export const refreshAnchorLiveDetailed = (models, at = Date.now(), opts = {}) => liveStatus.refreshDetailed(models, at, opts)

/** 启动时就把主播区每一位的封面缓存下来（不等到他开播；失败只记日志，不挡启动） */
export async function prefetchAnchorLive(models) {
  try {
    return await liveStatus.refreshDetailed(models, new Date(), { force: true, baseline: true, prefetchCovers: 40 })
  } catch (err) {
    log("warn", `[abyss-queue] 启动预取主播封面失败：${err?.message ?? err}`)
    return null
  }
}

export const takeAnchorLiveStarted = () => liveStatus.takePending()

export function liveLinesForMenu(models, active, status = liveStatus) {
  if (!config.anchor_live?.enable) return ""
  const aliasMap = aliases()
  const lines = []
  const seen = new Set()
  for (const item of active ?? []) {
    const model = Array.isArray(models) ? models.find(m => m.name === item.sheet) : models?.get?.(item.sheet)
    if (!model) continue
    for (const part of String(item.anchor ?? "")
      .split(/[,，、]/)
      .map(s => s.trim())
      .filter(Boolean)) {
      const anchor = (model.anchors ?? []).find(a => canonicalAnchor(a.name, aliasMap) === canonicalAnchor(part, aliasMap))
      if (!anchor) continue
      for (const entry of parseEntries(anchor.entry)) {
        const live = status.lookup(entry)
        if (!live || live.state !== "live") continue
        if (seen.has(live.roomId)) continue
        seen.add(live.roomId)
        lines.push(`你的主播「${anchor.name}」正在直播：${live.link}`)
      }
    }
  }
  return lines.join("\n")
}

export function liveStatusLines(models, lookup = entry => liveStatus.lookup(entry)) {
  const merged = new Map()
  for (const model of models ?? []) {
    for (const anchor of model?.anchors ?? []) {
      const name = String(anchor?.name ?? "").trim()
      if (!name) continue
      const labels = new Set()
      for (const entry of parseEntries(anchor.entry)) {
        if (!entry.roomId && !entry.uid) continue
        const live = lookup(entry)
        if (live?.label) labels.add(live.label)
      }
      if (!labels.size) continue
      const row = merged.get(name) ?? new Set()
      for (const label of labels) row.add(label)
      merged.set(name, row)
    }
  }
  return [...merged].map(([name, labels]) => `${name}：${[...labels].join(" / ")}`)
}

