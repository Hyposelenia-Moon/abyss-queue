import fs from "node:fs"
import path from "node:path"
import { deepStrictEqual } from "node:assert"
import { GROUP, PLUGIN_INSTALL_DIR, assert, ensureStartTable } from "./_helper.mjs"

export async function command(peer, user, text, expected) {
  await peer.sendGroupMessage({ group: GROUP, user, text })
  const reply = await peer.expectGroupReply({ group: GROUP })
  assert(expected.test(reply.text), text + " 回复不符：" + reply.text)
}

export const a = { nickname: "测试用户甲", status: "排队中" }
export const b = { nickname: "测试用户乙", status: "排队中" }

// 只改框架安装副本里的合成表。回复后回读主表，核对未被选中的人也还在。
export async function withRows(framework, rows, run) {
  ensureStartTable({ framework })
  const dir = path.join(framework.root, "plugins", PLUGIN_INSTALL_DIR, "test/e2e/fixture")
  const file = path.join(dir, "queue.json")
  const mirror = path.join(dir, "queue.xlsx")
  const original = fs.readFileSync(file)
  const xlsx = fs.existsSync(mirror) ? fs.readFileSync(mirror) : null
  const doc = JSON.parse(original)
  for (const sheet of doc.sheets) sheet.rows = rows[sheet.name] ?? []
  const check = (name, expected) => {
    const sheet = JSON.parse(fs.readFileSync(file)).sheets.find(s => s.name === name)
    const actual = sheet.rows.filter(r => r.nickname).map(({ nickname, status }) => ({ nickname, status }))
    deepStrictEqual(actual, expected, name + " 留榜人员或状态不符")
  }
  try {
    fs.writeFileSync(file, JSON.stringify(doc))
    await run(check)
  } finally {
    if (xlsx) fs.writeFileSync(mirror, xlsx)
    else fs.rmSync(mirror, { force: true })
    fs.writeFileSync(file, original)
  }
}
