/** 直播数据源：本插件直连 B 站，或复用 LinkFlow 的桥接（`globalThis.LinkFlowLive`，api >= 1） */
import { config } from "../components/config.js"
import { log } from "../components/logger.js"

/** LinkFlow 桥接的最低契约版本（3.4.x 起提供 api:1） */
export const BRIDGE_VERSION = 1

/** 桥接调用自带的超时：LinkFlow 那边要发请求，不能把 tick 拖死 */
const CALL_TIMEOUT = 8000

/** 同一条 warn 最多每 5 分钟一次，避免每个 tick 刷屏 */
const WARN_MS = 5 * 60 * 1000

const num = v => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const text = v => String(v ?? "").trim()

const unique = list => [...new Set((list ?? []).map(text).filter(Boolean))]

const withTimeout = (value, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`桥接调用超时（${ms}ms）`)), ms)
    Promise.resolve(value).then(
      result => {
        clearTimeout(timer)
        resolve(result)
      },
      err => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })

/**
 * 桥接能不能用：只要快照与开播事件——
 * 轮询、关注、刷新都由 LinkFlow 自己做，本插件只读它的快照。
 */
const usableBridge = bridge =>
  Boolean(
    bridge &&
      num(bridge.api) >= BRIDGE_VERSION &&
      typeof bridge.getSnapshot === "function" &&
      typeof bridge.onLiveStart === "function",
  )

/** 配置里的数据源：`auto`（默认）/ `self`（只用本插件）/ `linkflow`（优先桥接） */
export const sourceMode = () => {
  const mode = text(config.anchor_live?.source).toLowerCase()
  return mode === "self" || mode === "linkflow" ? mode : "auto"
}

/** 当前配置与桥接就绪情况对应的取数方式 */
export const sourceLabel = (bridge = globalThis.LinkFlowLive ?? null, mode = sourceMode()) => {
  if (mode === "self") return "本插件直连 B 站"
  if (!usableBridge(bridge)) return mode === "linkflow" ? "LinkFlow 未就绪（本轮直连 B 站）" : "本插件直连 B 站"
  return "LinkFlow"
}

/** `#排队直播状态` 只统计本轮成功更新的状态，直连时保留指定桥接未就绪的提示。 */
export const refreshSourceLabel = (sources = new Set()) => {
  if (!sources.size) return "本轮无更新"
  if (sources.size > 1) return "LinkFlow、直连 B 站"
  if (sources.has("linkflow")) return "LinkFlow"
  return usableBridge(globalThis.LinkFlowLive) ? "本插件直连 B 站" : sourceLabel(null)
}

/**
 * 桥接封装。
 *
 * `fetch()` 返回 `null` 表示"这轮没有可用的桥接数据"，调用方照旧自己查 B 站——
 * 不抛错、不把状态写成失败，LinkFlow 没装 / 还没加载完 / 网络抖一下都不影响排队功能。
 */
export class LiveSource {
  #onStart = null

  #onPush = null

  #boundStart = null

  #boundPush = null

  /** 当前绑到的是哪个 LinkFlow 实例：热重载换对象后要重绑 */
  #boundBridge = null

  constructor({ mode = sourceMode, bridge = () => globalThis.LinkFlowLive ?? null, now = () => Date.now(), warn = message => log("warn", message) } = {}) {
    this.mode = mode
    this.bridge = bridge
    this.now = now
    this.warn = warn
    this.warnedAt = 0
  }

  #usable() {
    const mode = this.mode()
    if (mode === "self") return null
    const bridge = this.bridge()
    if (usableBridge(bridge)) return bridge
    const now = this.now()
    if (mode === "linkflow" && (!this.warnedAt || now - this.warnedAt >= WARN_MS)) {
      this.warnedAt = now
      this.warn(
        "[abyss-queue] 直播数据源配了 linkflow，但没找到 LinkFlow 的桥接（globalThis.LinkFlowLive api:1）：本轮改查 B 站，LinkFlow 升到 3.4.x 后自动生效",
      )
    }
    return null
  }

  #throttledWarn(message) {
    const now = this.now()
    if (this.warnedAt && now - this.warnedAt < WARN_MS) return
    this.warnedAt = now
    this.warn(message)
  }

  #hit(snapshot, { roomIds = [], uids = [] } = {}) {
    const rooms = snapshot?.rooms ?? {}
    const byRoom = snapshot?.byRoom ?? {}
    if (uids.some(uid => Boolean(rooms[uid]))) return true
    if (roomIds.some(id => Boolean(byRoom[id]))) return true
    return Object.values(rooms).some(room => roomIds.includes(text(room?.roomId)))
  }

  /**
   * 取一批直播状态。
   *
   * 只读 LinkFlow 的轮询快照：拿到什么用什么，缺的入口本轮交回自己查——
   * 不催它刷新、不碰它的订阅，LinkFlow 的频率与限流口径保持不动。
   *
   * @returns {{ rooms: object, byRoom: object, checkedAt: number, source: string } | null}
   *   `null` = 没有可用的桥接数据，调用方自己查。
   */
  async fetch({ roomIds = [], uids = [] } = {}) {
    const bridge = this.#usable()
    if (!bridge) return null
    const query = { roomIds: unique(roomIds), uids: unique(uids) }
    if (!query.roomIds.length && !query.uids.length) return null
    try {
      const snapshot = await withTimeout(bridge.getSnapshot(query), CALL_TIMEOUT)
      if (!this.#hit(snapshot, query)) return null
      const rooms = snapshot?.rooms && typeof snapshot.rooms === "object" ? snapshot.rooms : {}
      const byRoom = snapshot?.byRoom && typeof snapshot.byRoom === "object" ? snapshot.byRoom : {}
      if (!Object.keys(rooms).length && !Object.keys(byRoom).length) return null
      return { rooms, byRoom, checkedAt: num(snapshot?.checkedAt), source: "linkflow" }
    } catch (err) {
      this.#throttledWarn(`[abyss-queue] 直播数据源改回 B 站：LinkFlow 桥接失败（${err?.message ?? err}）`)
      return null
    }
  }

  /** 订阅开播事件；LinkFlow 比本插件晚加载也没关系，`sync()` 会补一次 */
  subscribe(onStart) {
    this.#onStart = typeof onStart === "function" ? onStart : null
    this.sync()
    return () => {
      this.#onStart = null
    }
  }

  /** 订阅推送追加（返回图片段交给 LinkFlow 顶替封面）；晚加载同样由 `sync()` 补绑 */
  onPush(fn) {
    this.#onPush = typeof fn === "function" ? fn : null
    this.sync()
    return () => {
      this.#onPush = null
    }
  }

  /** 插件启动、每轮刷新与订阅时调用：桥接晚出现就这时补绑，绑过就不再重复 */
  /** 是否已经接上 LinkFlow 的开播推送（`onLivePush`） */
  get pushBound() {
    return Boolean(this.#boundPush)
  }

  /** 是否已经接上 LinkFlow 的开播事件（`onLiveStart`） */
  get startBound() {
    return Boolean(this.#boundStart)
  }

  sync() {
    const bridge = this.#usable()
    if (!bridge) return false
    /*
     * LinkFlow 热重载会重新执行一遍 index.js：globalThis.LinkFlowLive 换成新对象，
     * 旧实例上的 onLiveStart / onLivePush 注册随旧实例一起作废。这里按对象身份判断，
     * 换过就重新绑；只记「绑过」的布尔标记会让钩子永远留在旧实例上
     * （2026-12-03「推送只有原始格式、没有卡片和 @」就是这么坏的）。
     */
    const reloaded = Boolean(this.#boundBridge) && this.#boundBridge !== bridge
    if (reloaded) {
      this.#boundStart = null
      this.#boundPush = null
    }
    this.#boundBridge = bridge
    if (this.#onStart && !this.#boundStart) {
      try {
        const off = bridge.onLiveStart(info => {
          try {
            this.#onStart?.(info)
          } catch (err) {
            log("warn", `[abyss-queue] 处理 LinkFlow 开播事件失败：${err?.message ?? err}`)
          }
        })
        this.#boundStart = typeof off === "function" ? off : () => {}
      } catch (err) {
        this.#throttledWarn(`[abyss-queue] 订阅 LinkFlow 开播事件失败：${err?.message ?? err}`)
      }
    }
    if (this.#onPush && !this.#boundPush) {
      if (typeof bridge.onLivePush !== "function") {
        this.#throttledWarn(
          "[abyss-queue] LinkFlow 桥接没有 onLivePush：开播卡片与 @ 不会生效（升级 LinkFlow 到 3.4.1 以上）",
        )
      } else {
        try {
          const off = bridge.onLivePush(ctx => this.#onPush?.(ctx))
          this.#boundPush = typeof off === "function" ? off : () => {}
          log(
            "info",
            `[abyss-queue] ${reloaded ? "LinkFlow 重载后已重新接上" : "已接上"}开播推送：排队卡片与 @ 生效`,
          )
        } catch (err) {
          this.#throttledWarn(`[abyss-queue] 注册 LinkFlow 推送追加失败：${err?.message ?? err}`)
        }
      }
    }
    return Boolean(this.#onStart || this.#onPush)
  }
}

export const liveSource = new LiveSource()