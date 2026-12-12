/** 空模板：结构在、数据不在、样式规范 */
import fs from "node:fs"
import assert from "node:assert/strict"
import path from "node:path"
import { Paths, createChecker, isRealTable, requireSource } from "./_helper.mjs"
import { Table } from "../model/table.js"
import { openWorkbook, parseSheet } from "../model/xlsx.js"
import { DATA_COLUMNS, buildModel } from "../model/schema.js"

const { check, finish } = createChecker("空模板")

const file = path.join(Paths.root, "resources", "空模板.xlsx")
if (!fs.existsSync(file)) {
  console.log(`⏭ 没有空模板（${file}）：它是随源码入库的（resources/空模板.xlsx），从仓库里取回来再跑`)
  process.exit(0)
}

const table = new Table({ file, backup: false })
const info = await table.read(({ models, names }) => ({
  names,
  sheets: [...models.values()].map(m => ({
    name: m.name,
    headerRow: m.headerRow,
    dataStart: m.dataStart,
    rows: m.rows.length,
    anchors: m.anchors.length,
    hasSeq: Boolean(m.col?.seq),
    hasNickname: Boolean(m.col?.nickname),
    statusOptions: m.options?.status?.length ?? 0,
  })),
}))

check("三个榜都在", () => {
  if (info.names.length !== 3) throw new Error(`工作表有 ${info.names.length} 个：${info.names.join(" / ")}`)
  for (const want of ["幻想真境剧诗", "幽境危战", "深境螺旋"])
    if (!info.names.includes(want)) throw new Error(`缺少「${want}」：${info.names.join(" / ")}`)
})

check("每个榜都认得表头与序号列", () => {
  for (const s of info.sheets) {
    if (!s.headerRow) throw new Error(`${s.name} 没认出表头行`)
    if (!s.hasSeq) throw new Error(`${s.name} 没认出序号列`)
    if (!s.hasNickname) throw new Error(`${s.name} 没认出群昵称列`)
  }
})

check("成员数据一行都没有", () => {
  const left = info.sheets.filter(s => s.rows > 0)
  if (left.length) throw new Error(left.map(s => `${s.name} 还有 ${s.rows} 行`).join("、"))
})

check("主播区与下拉选项保留着", () => {
  for (const s of info.sheets) {
    if (!s.anchors) throw new Error(`${s.name} 的主播区没了（模板要保留结构）`)
    if (!s.statusOptions) throw new Error(`${s.name} 的完成情况下拉没了`)
  }
})

await check("每张榜的数据区逐格保留相同奇偶行的样式，且相邻行样式不同", async () => {
  const wb = await openWorkbook(fs.readFileSync(file))
  for (const { name } of wb.sheets) {
    const xml = await wb.sheetXml(name)
    const model = buildModel({ name, xml, shared: wb.shared })
    const { rows } = parseSheet(xml, wb.shared)
    for (const key of DATA_COLUMNS) {
      const col = model.col[key]
      const style = row => rows.get(row)?.cells.get(col)?.style
      const end = model.dataEnd
      assert.notEqual(style(end), style(end - 1), `${name}!${col} 缺少隔行样式`)
      for (let r = model.dataStart; r <= model.dataEnd; r++) {
        assert.ok(style(r), `${name}!${col}${r} 缺少样式`)
        assert.equal(style(r), style(end - (end - r) % 2), `${name}!${col}${r} 样式与同色行不一致`)
      }
    }
  }
})

// 样式规范化：拿"源表里那些填过人的行"去比对模板里"下方空行"的样式
const SRC = process.argv[2] ?? (await requireSource())
if (!fs.existsSync(SRC)) {
  console.log(`⏭ 没有源表（${SRC}），跳过样式比对：可用 XLSX_PATH 指一份 xlsx`)
} else {
  if (!isRealTable(SRC)) console.log("使用合成行位置核对模板，未读取真实历史表")
  await check("数据区样式与下方空行一致（隔行配色对齐）", async () => {
    const srcWb = await openWorkbook(fs.readFileSync(SRC))
    const outWb = await openWorkbook(fs.readFileSync(file))
    const bad = []
    for (const sheet of srcWb.sheets) {
      const srcModel = buildModel({ name: sheet.name, xml: await srcWb.sheetXml(sheet.name), shared: srcWb.shared })
      const used = new Set(srcModel.rows.map(r => r.row))
      if (!used.size) continue
      const outSheet = parseSheet(await outWb.sheetXml(sheet.name), outWb.shared)
      /** 样板 = 紧挨数据区下面、从没填过人的那一行（奇偶各一行） */
      const donor = {}
      for (let r = srcModel.dataStart; r <= srcModel.dataEnd; r++) {
        if (used.has(r)) continue
        if (donor[r % 2] === undefined) donor[r % 2] = r
      }
      for (const r of used) {
        const sample = outSheet.rows.get(donor[r % 2])
        for (const key of DATA_COLUMNS) {
          const col = srcModel.col?.[key]
          if (!col) continue
          const want = sample?.cells.get(col)?.style ?? ""
          const got = outSheet.rows.get(r)?.cells.get(col)?.style ?? ""
          if (want !== got) bad.push(`${sheet.name}!${col}${r}（${got || "无"}≠${want || "无"}）`)
        }
      }
    }
    if (bad.length) throw new Error(`这些格子的样式和空行不一致：${bad.slice(0, 8).join("、")}${bad.length > 8 ? ` …共 ${bad.length} 格` : ""}`)
  })
}

await finish()
/* 收尾后不强制退出：Windows + Node 24 上 process.exit 可能在 undici 句柄收尾途中触发 libuv 断言崩溃 */
