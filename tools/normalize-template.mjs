/** 修复仓库空模板中的局部格式残留，保留表头、行号、下拉与其他单元格。 */
import fs from "node:fs/promises"
import { buildModel, DATA_COLUMNS } from "../model/schema.js"
import { openWorkbook, parseSheet, setCellText } from "../model/xlsx.js"

const file = new URL("../resources/空模板.xlsx", import.meta.url)
const book = await openWorkbook(await fs.readFile(file))
let changed = 0
for (const { name } of book.sheets) {
  const source = await book.sheetXml(name)
  const model = buildModel({ name, xml: source, shared: book.shared })
  if (model.rows.length) throw new Error(`${name} 有成员数据，只能整理空模板`)
  const { rows } = parseSheet(source, book.shared)
  let xml = source
  for (const key of DATA_COLUMNS) {
    const col = model.col[key]
    for (const first of [model.dataStart, model.dataStart + 1]) {
      // 历史修改集中在顶部几行。分别按列及奇偶行取使用最多的样式，以免单个异常格影响整列。
      const counts = new Map()
      for (let r = first; r <= model.dataEnd; r += 2) {
        const cell = rows.get(r)?.cells.get(col)
        if (cell?.formula || cell?.value) throw new Error(`${name}!${col}${r} 含有内容`)
        if (cell?.style) counts.set(cell.style, (counts.get(cell.style) ?? 0) + 1)
      }
      const [style] = [...counts].sort((a, b) => b[1] - a[1])[0]
      for (let r = first; r <= model.dataEnd; r += 2) {
        if (rows.get(r)?.cells.get(col)?.style === style) continue
        xml = setCellText(xml, `${col}${r}`, "", style)
        changed++
      }
    }
  }
  if (xml !== source) book.setSheetXml(name, xml)
}
if (changed) await fs.writeFile(file, await book.toBuffer())
console.log(`空模板样式校正 ${changed} 格`)
