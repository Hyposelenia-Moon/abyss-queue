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
 * 文件有两种写法，都收：
 *
 * 1. 旧写法（平铺）：`{ "表里的名字": "群里的名字或 QQ" }`
 * 2. v2（带 `version` / `names` / `anchors` 任一键）：
 *    `{ "version": 2, "names": { 表内名: 群内名或QQ }, "anchors": { "QQ 或群昵称": [表内名, …] } }`
 *
 * 返回值统一压成「表内名 → 群内名或 QQ」的一层映射，调用方（`groupNameOfAnchor` / `qqOfAnchor`）不用关心版本。
 */
const cleanNames = raw => {
  const out = {}
  for (const [key, value] of Object.entries(raw ?? {})) {
    const name = String(key ?? "").trim()
    const to = String(value ?? "").trim().replace(/^@+/, "")
    /* 0 既不是 QQ 也不是昵称，按空值处理（JSON 里写数字 0 时最容易踩） */
    if (name && to && to !== "0") out[name] = to
  }
  return out
}

/** v2 的 `anchors`：一个 QQ（或群昵称）名下挂多个表内别名；别名冲突时先登记的赢 */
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

/** 是不是 v2 外壳（有 version / names / anchors 任一键就当新结构，避免把这两个键当主播名） */
const isShell = raw => ["version", "names", "anchors"].some(key => Object.prototype.hasOwnProperty.call(raw, key))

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
  const names = isShell(raw) ? cleanNames(raw.names) : cleanNames(raw)
  const groups = cleanGroups(raw.anchors)
  /* 精确登记优先：同一个名字既出现在 names 又出现在 anchors 时，按 names 说的算 */
  return { ...groups, ...names }
}

export const groupNameOfAnchor = (name, names = null) => {
  const key = String(name ?? "").trim()
  if (!key) return ""
  const map = names ?? readAnchorNames()
  return String(map[key] ?? key).trim()
}