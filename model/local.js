/** 本地表读取：`data/queue.json` 是唯一数据源，`data/queue.xlsx` 是导出镜像 */
import { config, dataDir } from "../components/config.js"
import path from "node:path"
import { JsonTable } from "./json-table.js"
import { docFileOf, readDoc } from "./queue-doc.js"
import { exportWorkbook } from "./doc-export.js"

export const tableFile = () => config.xlsxPath || path.join(dataDir, "queue.xlsx")

export const stateFile = () => docFileOf(tableFile())

let single = null

export const getLocal = () => (single ??= new JsonTable({ file: stateFile(), mirror: tableFile(), bootstrap: true }))

export const readTable = fn => getLocal().read(fn)

/**
 * 给归档 / 版本用的整本工作簿快照。
 * **从 `queue.json` 现导出**，不读 `queue.xlsx`：镜像是派生物，可能落后于主表（甚至写失败），
 * 拿它当快照会让归档内容与 `sourceVersion`（= JSON 的摘要）对不上。只有 JSON 还不存在时才退回镜像。
 */
export const snapshotBuffer = async ({ file = stateFile(), mirror = tableFile() } = {}) => {
  try {
    return await exportWorkbook(await readDoc(file))
  } catch (err) {
    if (err?.code !== "ENOENT") throw err
    const { readFile } = await import("node:fs/promises")
    return readFile(mirror)
  }
}
