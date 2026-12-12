/**
 * e2e 场景公共设施
 *
 * 场景跑在**真实 TRSS** 里：真 Redis、真 OneBot v11 连接、真消息收发。
 * 这里只放两件事：
 *   1. 断言小工具（失败要抛，不能只打印）；
 *   2. 表准备——abyss-queue 的读表要求 `data/queue.xlsx` 存在，空框架里没有，
 *      所以每个用到表的场景自己先落一份起始表。
 *
 * 契约见 https://github.com/AxiuCN/Yunzai-Plugin-CI/blob/main/docs/契约.md
 */
import fs from "node:fs"
import path from "node:path"

/** 场景里的固定身份（与 `ci/profile.mjs` 对齐，禁止真实号码） */
export const GROUP = "200000001"
export const MASTER = "10000002"
export const MEMBER_A = "10000003"
export const MEMBER_B = "10000004"

/** 断言失败一律抛错：公共侧靠异常判定 failed，只打印不算测试 */
export function assert(cond, message) {
  if (!cond) throw new Error(message)
}

/** 插件在框架里的安装目录名（取 `package.json` 的 name） */
export const PLUGIN_INSTALL_DIR = "abyss-queue"

/**
 * 把仓库自带的 `resources/空模板.xlsx` 落成 `plugins/abyss-queue/data/queue.xlsx`。
 *
 * 为什么必须做：插件**不会**自动生成起始表——`editor/config.js` 在「表与 queue.json
 * 都不存在」时拒绝提供编辑器服务，`model/json-table.js` 的 bootstrap 也要读这份镜像。
 * 空模板里三张榜的表头、下拉、主播区都是齐的，足够跑查询类命令。
 *
 * **父目录要自己建**：`data/` 在 `.gitignore` 里，CI 检出后整个目录都不存在，
 * 而公共侧的 `framework.writeFile` 是裸 `fs.writeFileSync`（不建父目录），
 * 直接写会抛 `ENOENT`。本机因为跑过套件、`data/` 恰好在，所以本地复现不出来。
 *
 * 幂等：已经存在就不覆盖（同一场景重跑、或别的场景先落过）。
 *
 * @param {{ framework: { writeFile: (rel: string, data: any) => void, root: string } }} ctx
 * @returns {boolean} 本次是否真的写了
 */
export function ensureStartTable({ framework }) {
  const rel = path.posix.join("plugins", PLUGIN_INSTALL_DIR, "data", "queue.xlsx")
  const absolute = path.join(framework.root, rel)
  /** 已经有了就别覆盖：场景按文件名顺序跑，前一个可能已经落过 */
  if (fs.existsSync(absolute)) return false
  /** 父目录可能整条不存在（CI 检出后没有 `data/`），先建出来再写 */
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  const source = path.join(import.meta.dirname, "..", "..", "resources", "空模板.xlsx")
  framework.writeFile(rel, fs.readFileSync(source))
  return true
}

/**
 * 等一条群回复，并把 `match` 放宽到「文本段命中 或 段列表里出现过某类段」。
 *
 * 为什么不用 `peer.expectGroupReply({ match })` 直接匹配：那个 `match` 只吃
 * `message.text`（见公共侧 `runner/peer/segments.mjs` 的 `textOf`），而本插件多数命令
 * 出的是**图片**——图片消息的 text 是空的，正则永远不命中。这里先拿到消息对象再自己判定。
 *
 * @param {any} peer
 * @param {{ group?: string, timeout?: number }} [opts]
 * @returns {Promise<any>} 原始消息记录（含 `text` 与 `segments`）
 */
export function nextGroupReply(peer, { group = GROUP, timeout } = {}) {
  return peer.expectGroupReply({ group, ...(timeout ? { timeout } : {}) })
}

/** 消息里有没有图片段 */
export const hasImage = message => (message?.segments ?? []).some(seg => seg?.type === "image")

/**
 * 断言「这条回复不是错误兜底」。
 *
 * `components/base.js` 的 `safe()` 会把异常回成 `出错了：…`，
 * 很多场景真正想验的是「命令跑通了」，而不是某个具体文案——那种时候用它。
 */
export function assertNoError(message) {
  const text = String(message?.text ?? "")
  assert(!/^出错了：/.test(text.trim()), `命令报错了：${text}`)
  assert(!/没找到这个榜/.test(text), `读表失败（找不到榜）：${text}`)
}
