import { isIP } from "node:net"
/** 填表口令的**防枚举**：按来源 IP 限流、连续失败冷却 */

export const LINK_FAIL_LIMIT = 10

export const LINK_FAIL_WINDOW_MS = 10 * 60 * 1000

export const LINK_COOLDOWN_MS = 5 * 60 * 1000

const addressOf = raw => String(raw ?? "").trim().replace(/^::ffff:/i, "")
export const clientIpOf = (req, trustedProxies = []) => {
  const peer = addressOf(req?.socket?.remoteAddress) || "-"
  if (!trustedProxies.includes(peer)) return peer
  const forwarded = addressOf(String(req.headers?.["x-forwarded-for"] ?? "").split(",").at(-1))
  return isIP(forwarded) ? forwarded : peer
}

export function createLinkGuard({
  globalLimit = 100,
  failLimit = LINK_FAIL_LIMIT,
  windowMs = LINK_FAIL_WINDOW_MS,
  cooldownMs = LINK_COOLDOWN_MS,
  now = Date.now,
} = {}) {
  const clients = new Map()
  const global = { fails: [], until: 0 }
  const prune = at => {
    for (const [ip, rec] of clients) {
      const alive = rec.fails.filter(t => at - t < windowMs)
      if (rec.until > at || alive.length) clients.set(ip, { fails: alive, until: rec.until })
      else clients.delete(ip)
    }
  }
  const recOf = ip => {
    const key = String(ip ?? "") || "-"
    let rec = clients.get(key)
    if (!rec) {
      rec = { fails: [], until: 0 }
      clients.set(key, rec)
    }
    return rec
  }
  const allow = ip => {
    const at = now()
    prune(at)
    return global.until <= at && recOf(ip).until <= at
  }
  const record = (rec, limit, at) => {
    rec.fails = rec.fails.filter(t => at - t < windowMs)
    rec.fails.push(at)
    if (rec.fails.length >= limit) {
      rec.until = at + cooldownMs
      rec.fails = []
    }
  }
  const fail = ip => {
    const at = now()
    record(recOf(ip), failLimit, at)
    record(global, globalLimit, at)
  }
  const retryAfterMs = ip => {
    const at = now()
    const until = Math.max(global.until, clients.get(ip)?.until ?? 0)
    return until > at ? until - at : 0
  }
  const succeed = ip => {
    const rec = recOf(ip)
    rec.fails = []
    rec.until = 0
  }
  return { allow, fail, succeed, retryAfterMs, clientIpOf }
}
