/** B 站直播状态的缓存与刷新 */
import { config } from "../components/config.js"
import { collectBiliRefs } from "../components/live-entry.js"
import { log } from "../components/logger.js"
import { liveSource } from "./live-source.js"
import { readJson, writeJson } from "./queue-state.js"

const API = "https://api.live.bilibili.com"
const VERSION = 1

const TTL = 3 * 60 * 1000

const STALE = 10 * 60 * 1000

const BACKOFF = 30 * 60 * 1000

const MAX_RESOLVE = 10
const TIMEOUT = 5000

// 仅标记在本轮内传递的桥接结果，避免和 B 站返回的字段冲突。
const FROM_BRIDGE = Symbol("linkflow")
const sourceOf = info => info[FROM_BRIDGE] ? "linkflow" : "self"

const emptyState = () => ({
  version: VERSION,
  initialized: false,
  rooms: {},
  /** 只看过一眼的主播封面（按 uid 存，和房间记录分开）：房间记录过期后卡片仍能显示封面 */
  covers: {},
  uidRoom: {},
  roomAlias: {},
  pending: {},
})

const num = v => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const storedTime = value => (Number.isFinite(Number(value)) ? Number(value) : num(Date.parse(value)))

/** LinkFlow 的 Room（camelCase）→ B 站接口那套字段，后续记录逻辑不用改 */
const bridgePayload = room => {
  const live = Number(room?.liveStatus)
  if (!Number.isFinite(live)) return null
  const roomId = num(room?.roomId)
  if (!roomId) return null
  return {
    [FROM_BRIDGE]: true,
    uid: String(room?.uid ?? ""),
    room_id: roomId,
    live_status: live,
    title: String(room?.title ?? ""),
    user_cover: String(room?.cover ?? ""),
    area: String(room?.area ?? ""),
    live_time: Math.floor(num(room?.liveTime) / 1000),
  }
}

const trimText = value => String(value ?? "").trim()

/** 封面：横版 user_cover 优先，回落竖版 cover_from_user，再回落桥接传来的 cover */
const coverOf = info => trimText(info?.user_cover || info?.cover_from_user || info?.cover)

/** 分区：桥接已经拼成「父 · 子」；自己查的时候是两个字段 */
const areaOf = info => {
  const area = trimText(info?.area)
  if (area) return area
  return [info?.area_v2_parent_name, info?.area_v2_name].map(trimText).filter(Boolean).join(" · ")
}

export function refsOf(models) {
  const seen = new Set()
  const out = []
  for (const model of models ?? []) {
    for (const anchor of model?.anchors ?? []) {
      const label = String(anchor?.name ?? "").trim()
      for (const ref of collectBiliRefs(anchor?.entry)) {
        const key = ref.roomId ? `room:${ref.roomId}` : ref.uid ? `uid:${ref.uid}` : ""
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push({ key, roomId: ref.roomId, uid: ref.uid, label })
      }
    }
  }
  return out
}

export class LiveStatus {
  constructor({ file = config.anchorLivePath, fetchImpl = globalThis.fetch, now = () => Date.now(), ttl = TTL, stale = STALE, backoff = BACKOFF, maxResolve = MAX_RESOLVE, source = null } = {}) {
    this.file = file
    this.fetchImpl = fetchImpl
    this.now = now
    this.ttl = ttl
    this.stale = stale
    this.backoff = backoff
    this.maxResolve = maxResolve
    /** 可选的外接数据源（LinkFlow 桥接）；`null` = 一律自己查 B 站 */
    this.source = source
    this.state = null
  }
  load() {
    if (this.state) return this.state
    const raw = readJson(this.file)
    const state = emptyState()
    if (raw && typeof raw === "object") {
      state.initialized = Boolean(raw.initialized)
      if (raw.rooms && typeof raw.rooms === "object") state.rooms = raw.rooms
      if (raw.covers && typeof raw.covers === "object") state.covers = raw.covers
      if (raw.uidRoom && typeof raw.uidRoom === "object") state.uidRoom = raw.uidRoom
      if (raw.roomAlias && typeof raw.roomAlias === "object") state.roomAlias = raw.roomAlias
      if (raw.pending && typeof raw.pending === "object") state.pending = raw.pending
    }
    for (const room of Object.values(state.rooms)) {
      if (!room || typeof room !== "object") continue
      room.checkedAt = storedTime(room.checkedAt)
      room.failedAt = storedTime(room.failedAt)
    }
    this.state = state
    return state
  }
  #save() {
    try {
      writeJson(this.file, this.state)
    } catch (err) {
      log("error", `[abyss-queue] 写直播状态失败：${err?.message ?? err}`)
    }
  }
  #canonical(raw) {
    const id = String(raw ?? "")
    if (!id) return ""
    const state = this.load()
    return state.roomAlias?.[id] || id
  }
  lookup(entry) {
    const e = typeof entry === "string" ? { text: entry } : entry
    const state = this.load()
    const raw = e?.roomId || state.uidRoom?.[e?.uid] || ""
    const roomId = this.#canonical(raw)
    if (!roomId) return null
    const room = state.rooms?.[roomId]
    if (!room) return null
    if (this.now() - num(room.checkedAt) > this.stale) return null
    const live = num(room.live) === 1 ? "live" : "off"
    return {
      state: live,
      label: live === "live" ? "直播中" : "未开播",
      roomId,
      uid: String(room.uid ?? ""),
      link: `https://live.bilibili.com/${roomId}`,
      checkedAt: num(room.checkedAt),
      title: trimText(room.title),
      cover: trimText(room.cover) || this.coverFor({ uid: room.uid, roomId }),
      area: trimText(room.area),
    }
  }
  /**
   * 只取封面：房间记录过期（超过 10 分钟没刷新）或还没刷新过时，`lookup()` 会给 null，
   * 但封面是「见过就一直留着」的资料，卡片上不必因为它没开播就退回首字占位。
   */
  coverFor(entry) {
    const e = typeof entry === "string" ? { text: entry } : entry
    const state = this.load()
    const uid = String(e?.uid ?? "").trim()
    const roomId = this.#canonical(e?.roomId || state.uidRoom?.[uid] || "")
    const direct = uid ? trimText(state.covers?.[uid]) : ""
    if (direct) return direct
    const roomUid = roomId ? String(state.rooms?.[roomId]?.uid ?? "") : ""
    return trimText(state.covers?.[roomUid]) || ""
  }
  roomOf(entry) {
    const e = typeof entry === "string" ? { text: entry } : entry
    const state = this.load()
    return this.#canonical(e?.roomId || state.uidRoom?.[e?.uid] || "")
  }
  takePending() {
    const state = this.load()
    const events = Object.values(state.pending ?? {})
    if (!events.length) return []
    state.pending = {}
    this.#save()
    return events
  }
  /**
   * 外部事件（LinkFlow 的开播广播）：记成一次 0→1，后续 tick 的 takePending 照常发提醒。
   * 返回 `true` 表示这次确实是新开播（上一轮不是直播中）。
   */
  noteExternalStart(info) {
    const at = this.now()
    const roomId = String(info?.roomId ?? info?.room_id ?? "").trim()
    const uid = String(info?.uid ?? "").trim()
    if (!roomId || !uid) return false
    const state = this.load()
    const prev = state.rooms?.[roomId]
    if (!state.uidRoom || typeof state.uidRoom !== "object") state.uidRoom = {}
    if (!state.pending || typeof state.pending !== "object") state.pending = {}
    const cover = coverOf(info) || trimText(prev?.cover)
    state.rooms[roomId] = {
      uid,
      live: 1,
      checkedAt: at,
      failedAt: 0,
      title: trimText(info?.title) || trimText(prev?.title),
      cover,
      area: areaOf(info) || trimText(prev?.area),
    }
    if (cover) state.covers[uid] = cover
    state.uidRoom[uid] = roomId
    const started = !(num(prev?.live) === 1)
    if (started) state.pending[roomId] = { roomId, uid, live: 1 }
    this.#save()
    return started
  }
  async #request(url, options = {}) {
    try {
      const res = await this.fetchImpl(url, {
        ...options,
        signal: AbortSignal.timeout(TIMEOUT),
        headers: {
          accept: "application/json",
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
          ...(options.headers ?? {}),
        },
      })
      if (!res?.ok) throw new Error(`HTTP ${res?.status ?? "?"}`)
      const json = await res.json()
      if (num(json?.code) !== 0) throw new Error(`code ${json?.code} ${json?.message ?? json?.msg ?? ""}`.trim())
      return json.data
    } catch (err) {
      log("warn", `[abyss-queue] 直播接口 ${new URL(url).pathname} 请求失败：${err?.message ?? err}`)
      return { __error: err?.message ?? String(err) }
    }
  }
  async #bridged(query) {
    if (!this.source || typeof this.source.fetch !== "function") return null
    try {
      return await this.source.fetch(query)
    } catch {
      return null
    }
  }
  #bridgeRoom(bridged, { roomId = "", uid = "" } = {}) {
    const rooms = bridged?.rooms ?? {}
    const byRoom = bridged?.byRoom ?? {}
    let room = roomId ? byRoom[String(roomId)] : null
    if (!room && roomId) room = Object.values(rooms).find(item => String(item?.roomId ?? "") === String(roomId))
    if (!room && uid) room = rooms[String(uid)] ?? null
    return bridgePayload(room)
  }
  async #getRoom(roomId) {
    const bridged = await this.#bridged({ roomIds: [String(roomId)] })
    const hit = bridged ? this.#bridgeRoom(bridged, { roomId }) : null
    if (hit) return hit
    return this.#ownRoom(roomId)
  }
  async #ownRoom(roomId) {
    const data = await this.#request(`${API}/room/v1/Room/get_info?room_id=${encodeURIComponent(roomId)}`)
    return data && !data.__error ? data : null
  }
  async #batch(uids) {
    if (!uids.length) return {}
    const bridged = await this.#bridged({ uids })
    if (!bridged) return this.#ownBatch(uids)
    const out = {}
    const missing = []
    for (const uid of uids) {
      const hit = this.#bridgeRoom(bridged, { uid })
      if (hit) out[uid] = hit
      else missing.push(uid)
    }
    if (!missing.length) return out
    // 快照只覆盖了一部分（比如刚登记 watch）：缺的那几个仍自己查，别让状态断档
    return { ...(await this.#ownBatch(missing)), ...out }
  }
  async #ownBatch(uids) {
    if (!uids.length) return {}
    const data = await this.#request(`${API}/room/v1/Room/get_status_info_by_uids`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ uids: uids.map(u => Number(u)).filter(Boolean) }),
    })
    return data && !data.__error && typeof data === "object" ? data : null
  }
  /**
   * 默认就把主播区每一位的封面缓存下来（不等到他开播）。
   *
   * 批量接口只给在播房间的 `cover_from_user`，没开播时是空的；这里对「还没有封面」的 uid
   * 逐个问一次 `room/v1/Room/get_info`（`user_cover` 与是否在播无关），拿到就按 uid 记进
   * `covers`，以后离线/重启都还用这张。每轮最多补 5 位，避免一次把接口打满。
   */
  async #fillCovers(refs, state, at, max = 5) {
    let added = 0
    let tried = 0
    for (const ref of refs) {
      if (tried >= max) break
      // 只补「房间号链接」：空间号链接的房间是批量接口现查的，等它开播时批量会带封面
      const rawRoom = String(ref.roomId ?? "")
      if (!rawRoom) continue
      const room = state.rooms[state.roomAlias?.[rawRoom] ?? rawRoom]
      const uid = String(room?.uid ?? ref.uid ?? "")
      if (!uid || state.covers?.[uid]) continue
      tried++
      const info = await this.#ownRoom(rawRoom)
      const cover = coverOf(info)
      if (!cover) continue
      state.covers[uid] = cover
      const origin = state.rooms[state.roomAlias?.[rawRoom] ?? rawRoom]
      if (origin) origin.cover = cover
      added++
    }
    return added
  }

  #recordRoom(info, rawRoom, at, started, baseline = false) {
    const uid = String(info?.uid ?? "")
    const roomId = String(info?.room_id || this.#canonical(rawRoom) || "")
    const live = Number(info?.live_status)
    if (!uid || !roomId || info?.live_status == null || !Number.isFinite(live)) return ""
    const state = this.load()
    const prev = state.rooms[roomId] ?? state.rooms[rawRoom]
    if (rawRoom && rawRoom !== roomId) {
      state.roomAlias[rawRoom] = roomId
      if (state.rooms[rawRoom]) delete state.rooms[rawRoom]
    }
    // 标题 / 封面 / 分区留着给开播卡片用；本次没取到就沿用上一次的值，不把已有的资料冲掉
    const cover = coverOf(info) || trimText(prev?.cover)
    state.rooms[roomId] = {
      uid,
      live,
      checkedAt: at,
      failedAt: 0,
      title: trimText(info?.title) || trimText(prev?.title),
      cover,
      area: areaOf(info) || trimText(prev?.area),
    }
    if (cover) state.covers[uid] = cover
    state.uidRoom[uid] = roomId
    if (!baseline && state.initialized && prev?.uid && num(prev.live) !== 1 && live === 1) {
      const event = { roomId, uid, live }
      started.push(event)
      state.pending[roomId] = event
    }
    return roomId
  }
  async refresh(models, at = this.now(), opts = {}) {
    const result = await this.refreshDetailed(models, at, opts)
    return result.started
  }
  async refreshDetailed(models, at = this.now(), { force = false, maxResolve = this.maxResolve, baseline = false, prefetchCovers = 0, includeSources = false } = {}) {
    at = Number(at)
    const state = this.load()
    if (!state.roomAlias || typeof state.roomAlias !== "object") state.roomAlias = {}
    if (!state.pending || typeof state.pending !== "object") state.pending = {}
    const refs = refsOf(models)
    if (this.source && typeof this.source.sync === "function") {
      // LinkFlow 比本插件晚加载时，在这里补绑开播事件与推送追加钩子；绑过就不再重复
      this.source.sync()
    }
    // 强制刷新可能先解析房间再按 uid 批量更新，按每个房间最后一次成功写入的来源统计。
    const updatedRooms = new Map()
    const skippedRefs = new Set()
    let dirty = false
    const started = []
    try {
      let resolved = 0
      for (const ref of refs) {
        const rawRoom = String(ref.roomId ?? "")
        if (!rawRoom) continue
        const canonical = state.roomAlias[rawRoom] || rawRoom
        const room = state.rooms[canonical] ?? state.rooms[rawRoom]
        if (room?.uid) {
          state.uidRoom[String(room.uid)] = canonical
          if (canonical !== rawRoom) {
            state.roomAlias[rawRoom] = canonical
            if (!state.rooms[canonical] && state.rooms[rawRoom]) state.rooms[canonical] = state.rooms[rawRoom]
            if (state.rooms[rawRoom]) delete state.rooms[rawRoom]
            dirty = true
          }
          continue
        }
        if (!force && room && num(room.failedAt) && at - num(room.failedAt) < this.backoff) {
          skippedRefs.add(ref.key)
          continue
        }
        if (resolved >= maxResolve) {
          skippedRefs.add(ref.key)
          continue
        }
        resolved++
        const info = await this.#getRoom(rawRoom)
        const full = this.#recordRoom(info, rawRoom, at, started, true)
        if (!full) {
          state.rooms[canonical] = { ...(room ?? {}), failedAt: at }
          dirty = true
          continue
        }
        updatedRooms.set(full, sourceOf(info))
        dirty = true
      }
      const due = new Map()
      for (const ref of refs) {
        const rawRoom = String(ref.roomId ?? "")
        const mapped = rawRoom ? state.roomAlias[rawRoom] || rawRoom : ref.uid ? state.uidRoom[ref.uid] : ""
        const room = mapped ? state.rooms[mapped] : undefined
        const uid = String(room?.uid ?? ref.uid ?? "")
        if (!uid) continue
        if (skippedRefs.has(ref.key)) continue
        if (!force && room && at - num(room.checkedAt) < this.ttl) {
          skippedRefs.add(ref.key)
          continue
        }
        due.set(uid, rawRoom || mapped)
      }
      const uids = [...due.keys()]
      const data = await this.#batch(uids)
      for (const [uid, dueRoom] of due) {
        const info = data?.[uid]
        const full = this.#recordRoom(info ? { ...info, uid } : null, dueRoom, at, started, baseline)
        if (full) {
          updatedRooms.set(full, sourceOf(info))
          dirty = true
          continue
        }
        const canonical = this.#canonical(dueRoom)
        if (!dueRoom || updatedRooms.has(canonical)) continue
        const fallback = await this.#getRoom(dueRoom)
        const recovered = this.#recordRoom(fallback, dueRoom, at, started, baseline)
        if (recovered) updatedRooms.set(recovered, sourceOf(fallback))
        else state.rooms[canonical] = { ...(state.rooms[canonical] ?? {}), failedAt: at }
        dirty = true
      }
    } catch (err) {
      log("warn", `[abyss-queue] 直播状态刷新失败（保留上一次状态）：${err?.message ?? err}`)
    }
    if (!state.initialized) {
      state.initialized = true
      dirty = true
    }
    const covers = prefetchCovers > 0 ? await this.#fillCovers(refs, state, at, prefetchCovers) : 0
    if (covers) dirty = true
    if (dirty) this.#save()
    const result = { started, total: refs.length, refreshed: 0, failed: 0, skipped: 0 }
    if (includeSources) result.sources = new Set()
    // 只在真的补了封面时才多这个字段，避免改变既有调用方看到的形状
    if (covers) result.covers = covers
    const failed = []
    for (const ref of refs) {
      const source = updatedRooms.get(this.roomOf(ref))
      if (source) {
        result.refreshed++
        result.sources?.add(source)
      } else if (skippedRefs.has(ref.key)) result.skipped++
      else {
        result.failed++
        failed.push(ref.key)
      }
    }
    if (failed.length) log("warn", `[abyss-queue] 直播状态本轮未刷新（${failed.length}/${refs.length} 个引用，保留旧状态）：${failed.join("、")}`)
    return result
  }
}

export const liveStatus = new LiveStatus({ source: liveSource })
