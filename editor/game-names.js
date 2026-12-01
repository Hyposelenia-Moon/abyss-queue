/**
 * 跨插件联动：群昵称 → QQ → 该 QQ 绑定的原神账号 → 原神游戏名
 *
 * 数据全部**只读**，不写任何别的插件：
 *   1. `plugins/Axiu-Plugin/data/stoken/<QQ>.yaml` —— 一个 QQ 下按 UID 存的米游社 stoken
 *      （原神与星铁都在里面，靠 UID 下有没有原神玩家缓存来区分）；
 *   2. `data/PlayerData/gs/<UID>.json` —— genshin 插件查过这名玩家后缓存的原神资料，
 *      其中 `name` 就是原神游戏名。
 *
 * 取不到就返回空数组（未绑定、cookie/缓存缺失、文件坏了都算），页面据此什么也不填。
 * 路径可用环境变量覆盖，测试用临时目录；生产从插件目录往上逐级找（见 resolveDataDirs）。
 */
import fs from "node:fs"
import path from "node:path"
import { log } from "../components/logger.js"

const EDITOR_ROOT = path.resolve(import.meta.dirname, "..")
const PLUGIN_ROOT = path.resolve(EDITOR_ROOT, "..")

/** 从插件目录往上的各级目录（最多 6 级，到盘符/文件系统根就停） */
const ANCESTORS = (() => {
  const out = []
  let dir = PLUGIN_ROOT
  for (let i = 0; i < 6; i += 1) {
    out.push(dir)
    const up = path.resolve(dir, "..")
    if (up === dir) break
    dir = up
  }
  return out
})()

const isDir = target => {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

const firstDir = candidates => candidates.find(isDir) ?? ""

/**
 * 找两个数据目录：从插件目录往上逐级试，第一个真实存在的就用它。
 *
 * 不能写死 `PLUGIN_ROOT/../..`：插件可能装在 `<机器人根>/plugins/<名>`，也可能装在
 * `<机器人根>/app/plugins/<名>`。后者按两层上级会算成 `<机器人根>/app`，于是去找
 * `<根>/app/data/PlayerData/gs`，而 genshin 写的是 `<根>/data/PlayerData/gs`——
 * 2026-12-01 线上「游戏名一个都带不出来」就是这个层级差。
 *
 * @param {{roots?: string[]}} [opts]
 * @returns {{stoken: string, player: string}} 找不到的给空串
 */
export const resolveDataDirs = ({ roots = ANCESTORS } = {}) => {
  const players = []
  const stokens = []
  for (const root of roots) {
    players.push(path.join(root, "data", "PlayerData", "gs"))
    stokens.push(path.join(root, "plugins", "Axiu-Plugin", "data", "stoken"))
    stokens.push(path.join(root, "app", "plugins", "Axiu-Plugin", "data", "stoken"))
  }
  return { stoken: firstDir(stokens), player: firstDir(players) }
}

const RESOLVED = resolveDataDirs()

export const DEFAULT_STOKEN_DIR = RESOLVED.stoken
export const DEFAULT_PLAYER_DIR = RESOLVED.player

const stokenDir = () => process.env.ABYSS_STOKEN_DIR || DEFAULT_STOKEN_DIR
const playerDir = () => process.env.ABYSS_PLAYER_DATA_DIR || DEFAULT_PLAYER_DIR

let warnedMissing = false

/** 两个目录都没找到时只在日志里说一次，别每次请求都刷屏 */
const warnMissingDirs = () => {
  if (warnedMissing) return
  warnedMissing = true
  log(
    "info",
    "[abyss-queue] 原神游戏名联动：没找到 PlayerData/gs 或 Axiu-Plugin 的 stoken 目录，自动带出游戏名暂不可用（可用 ABYSS_PLAYER_DATA_DIR / ABYSS_STOKEN_DIR 指定）",
  )
}

const unquote = value => {
  let text = String(value ?? "").trim()
  if (text.length >= 2) {
    const a = text[0]
    const b = text[text.length - 1]
    if ((a === '"' && b === '"') || (a === "'" && b === "'")) text = text.slice(1, -1)
  }
  return text.trim()
}

/**
 * 解析 stoken 文件（只认它实际用的那层结构：`"UID":` 顶格 + 两格缩进的 `key: value`）
 *
 * 不引 `yaml` 依赖：这份文件由插件自己写，结构固定；真正的 YAML 特性（锚点、多行）
 * 这里用不到，也不想为一次只读把依赖再引回来。
 *
 * @param {string} text
 * @returns {{uid: string, region: string, regionName: string}[]}
 */
export function parseStoken(text) {
  const out = []
  let current = null
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const indent = raw.length - raw.trimStart().length
    if (indent === 0) {
      const m = line.match(/^["']?(\d{6,12})["']?\s*:\s*$/)
      current = m ? { uid: m[1], region: "", regionName: "" } : null
      if (current) out.push(current)
      continue
    }
    if (!current) continue
    const at = line.indexOf(":")
    if (at <= 0) continue
    const key = line.slice(0, at).trim()
    if (key === "region") current.region = unquote(line.slice(at + 1))
    else if (key === "region_name") current.regionName = unquote(line.slice(at + 1))
  }
  return out
}

/** 读一个 uid 的原神游戏名（genshin 插件缓存的 `name`），没有就给空串 */
function gameNameOf(uid, root = playerDir()) {
  try {
    const raw = fs.readFileSync(path.join(root, `${uid}.json`), "utf8")
    const data = JSON.parse(raw)
    return String(data?.name ?? "").trim()
  } catch {
    return ""
  }
}

/**
 * 这个 QQ 绑定的原神账号及其游戏名
 *
 * 只保留「stoken 里有 + 缓存里有名字」的账号：星铁 UID 没有 `PlayerData/gs` 缓存，
 * 自然被过滤掉；原神账号若还没被查过资料（没缓存）也跳过 —— 页面拿不到名字就不填，
 * 不给一个「UID 数字」冒充游戏名。
 *
 * @param {string|number} qq
 * @param {{stokenDir?: string, playerDir?: string}} [opts]
 * @returns {string[]} 只返回游戏名（账号 UID 不出服务端：页面只需要名字）
 */
export function gameAccountsOf(qq, opts = {}) {
  const id = String(qq ?? "").trim()
  if (!/^\d{5,12}$/.test(id)) return []
  const sdir = opts.stokenDir ?? stokenDir()
  const pdir = opts.playerDir ?? playerDir()
  if (!sdir || !pdir) {
    warnMissingDirs()
    return []
  }
  let text = ""
  try {
    text = fs.readFileSync(path.join(sdir, `${id}.yaml`), "utf8")
  } catch {
    return []
  }
  const out = []
  const seen = new Set()
  for (const account of parseStoken(text)) {
    const name = gameNameOf(account.uid, pdir)
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
}