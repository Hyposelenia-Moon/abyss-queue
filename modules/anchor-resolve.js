/** 把用户输入的名字解析成表内主播名（`#主播` / `#关注` 共用） */
import { canonicalAnchor } from "../components/aliases.js"
import { readAnchorNames } from "../model/anchor-names.js"

/** 当前表里所有主播的表内名 */
const anchorNamesOf = models => {
  const list = typeof models?.values === "function" ? [...models.values()] : [...(models ?? [])]
  return new Set(list.flatMap(model => (model?.anchors ?? []).map(anchor => anchor.name)))
}

/**
 * 解析顺序：
 * 1. 就是表内名（精确）
 * 2. 配置里的 `anchor_aliases`（锅巴里配的那组正则别名）
 * 3. `data/anchor-names.json`：先查输入对应的目标，再在同目标的别名里找哪个是真实表内名
 * 都对不上就把输入原样返回，让调用方维持「没找到 xxx」的文案。
 */
export function resolveAnchorName(models, input, aliases = []) {
  const text = String(input ?? "").trim()
  if (!text) return ""
  const names = anchorNamesOf(models)
  if (names.has(text)) return text
  const canonical = canonicalAnchor(text, aliases)
  if (canonical !== text && names.has(canonical)) return canonical
  const map = readAnchorNames()
  const target = map[text] ?? map[canonical]
  if (!target) return text
  for (const [alias, to] of Object.entries(map)) {
    if (to === target && names.has(alias)) return alias
  }
  return text
}