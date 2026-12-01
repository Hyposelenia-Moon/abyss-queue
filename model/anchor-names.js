/** 主播在**群里的名字**：表里怎么叫 → 群里怎么叫（`<插件根>/data/anchor-names.json`） */
import fs from "node:fs"
import path from "node:path"
import { config, pluginRoot } from "../components/config.js"
import { log } from "../components/logger.js"

export const anchorNamesPaths = () => {
  const inside = String(config.anchorNamesPath ?? "").trim()
  const outside = path.resolve(pluginRoot, "..", "..", "data", "anchor-names.json")
  const list = [inside, outside].filter(Boolean).filter((p, i, all) => all.indexOf(p) === i)
  return list
}

export const anchorNamesPath = () => {
  const list = anchorNamesPaths()
  return list.find(p => fs.existsSync(p)) ?? list[0] ?? ""
}

/**
 * 文件只有一种写法（v2，按人分组）：
 *
 * `{ "version": 2, "anchors": { "QQ 或群昵称": ["表内名", …] } }`
 *
 * - 一个键下可以挂多个表内别名；键是 @ 的目标（纯数字按 QQ 认，其余当群昵称交给群名单解析）。
 * - 旧写法（平铺的 `表内名: 目标`、以及带 `names` 段的 v1 外壳）**已不再支持**：读到只警告一次，然后当成"没有特殊名字"。
 */
const cleanGroups = raw => {
  const out = {}
  for (const [key, list] of Object.entries(raw ?? {})) {
    const target = String(key ?? "").trim()
    if (!target || !list) continue
    for (const value of [].concat(list)) {
      /* 别名是表里的名字，只认字符串；写成数字/布尔基本是笔误，跳过 */
      if (typeof value !== "string") continue
      const alias = value.trim().replace(/^@+/, "")
      if (!alias || alias === "0") continue
      if (out[alias]) {
        if (out[alias] !== target)
          log("warn", `[abyss-queue] 主播别名「${alias}」同时挂在「${out[alias]}」与「${target}」下——按先登记的算`)
        continue
      }
      out[alias] = target
    }
  }
  return out
}

const LEGACY_HINT = '请改成 { "version": 2, "anchors": { "QQ 或群昵称": ["表内名", …] } }'
let legacyWarned = false
const warnLegacy = (file, reason) => {
  if (legacyWarned) return
  legacyWarned = true
  log("warn", `[abyss-queue] 主播名字映射（${file}）${reason}，已不再支持——${LEGACY_HINT}`)
}

/** 平铺旧写法：没有外壳键、值是字符串 */
const looksFlat = raw => {
  if (["version", "anchors"].some(key => Object.prototype.hasOwnProperty.call(raw, key))) return false
  return Object.values(raw).some(value => typeof value === "string")
}

export const readAnchorNames = (file = anchorNamesPath()) => {
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch (err) {
    if (err?.code !== "ENOENT")
      log("warn", `[abyss-queue] 读主播名字映射失败（${file}）——本次按"没有特殊名字"处理：${err?.message ?? err}`)
    return {}
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  if (Object.prototype.hasOwnProperty.call(raw, "names")) {
    warnLegacy(file, "还在用 names 段")
    return cleanGroups(raw.anchors)
  }
  if (!raw.anchors || typeof raw.anchors !== "object" || Array.isArray(raw.anchors)) {
    if (looksFlat(raw)) warnLegacy(file, "还在用平铺写法")
    return {}
  }
  return cleanGroups(raw.anchors)
}

/** 反过来查：这个 QQ / 群昵称，在表里可能叫什么（一个目标可挂多个表内名） */
export const anchorNamesOf = (target, names = null) => {
  const key = String(target ?? "").trim()
  if (!key) return []
  const map = names ?? readAnchorNames()
  return Object.keys(map).filter(alias => String(map[alias] ?? "").trim() === key)
}

export const groupNameOfAnchor = (name, names = null) => {
  const key = String(name ?? "").trim()
  if (!key) return ""
  const map = names ?? readAnchorNames()
  return String(map[key] ?? key).trim()
}