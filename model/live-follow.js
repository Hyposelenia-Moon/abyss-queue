/** 爱播：**一个人只关注一位主播**（`data/live-follow.json`，手改的也可以，但正常走 `#关注` / `#取关`） */
import fs from "node:fs"
import path from "node:path"
import { config } from "../components/config.js"
import { canonicalAnchor } from "../components/aliases.js"
import { log } from "../components/logger.js"

export const LIVE_FOLLOW_VERSION = 1

const filePath = () => String(config.liveFollowPath ?? "")

const readRaw = () => {
  const file = filePath()
  if (!file) return {}
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"))
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  } catch (err) {
    if (err?.code !== "ENOENT")
      log("warn", `[abyss-queue] 读爱播文件失败（${file}）——本次按"没有人关注"处理：${err?.message ?? err}`)
    return {}
  }
}

const writeRaw = raw => {
  const file = filePath()
  if (!file) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2))
  fs.renameSync(tmp, file)
  return true
}

/** 归一整份数据：只留 `{ version, uids: { qq: { at, anchor } } }`，坏条目直接丢 */
export const readLiveFollow = () => {
  const raw = readRaw()
  const out = { version: LIVE_FOLLOW_VERSION, uids: {} }
  for (const [key, value] of Object.entries(raw.uids ?? {})) {
    const qq = String(key ?? "").trim()
    const anchor = String(value?.anchor ?? "").trim()
    if (!/^\d{5,12}$/.test(qq) || !anchor) continue
    out.uids[qq] = { at: Number(value?.at) || 0, anchor }
  }
  return out
}

/** 这个人关注的主播名；没有返回 "" */
export const followOf = qq => readLiveFollow().uids[String(qq ?? "").trim()]?.anchor ?? ""

/** 关注（覆盖旧的，一个人只留一位）；返回 true 表示是新关注，false 表示换了一位 */
export const followAnchor = (qq, anchor) => {
  const id = String(qq ?? "").trim()
  const name = String(anchor ?? "").trim()
  if (!/^\d{5,12}$/.test(id) || !name) return false
  const data = readLiveFollow()
  const before = data.uids[id]?.anchor ?? ""
  data.uids[id] = { at: Date.now(), anchor: name }
  writeRaw({ version: LIVE_FOLLOW_VERSION, uids: data.uids })
  return !before
}

/** 取消关注；返回是否真的删掉了一条 */
export const unfollowAnchor = qq => {
  const id = String(qq ?? "").trim()
  const data = readLiveFollow()
  if (!data.uids[id]) return false
  delete data.uids[id]
  writeRaw({ version: LIVE_FOLLOW_VERSION, uids: data.uids })
  return true
}

/** 关注了这位主播的所有 QQ（按登记时间先后）；给了别名表就按规范名比较 */
export const followersOf = (anchor, aliasMap = null) => {
  const name = String(anchor ?? "").trim()
  if (!name) return []
  const canonical = value => (aliasMap ? canonicalAnchor(value, aliasMap) : String(value ?? "").trim())
  const want = canonical(name)
  return Object.entries(readLiveFollow().uids)
    .filter(([, entry]) => canonical(entry.anchor) === want)
    .sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
    .map(([qq]) => qq)
}