/** `JsonTable` 读路径回归：只读不加锁，需要落盘的导入并进写串行链 */
import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { JsonTable } from "../model/json-table.js"
import { STATE_FORMAT, writeDoc } from "../model/queue-doc.js"
import { exportWorkbook } from "../model/doc-export.js"
import { importWorkbook } from "../model/doc-import.js"
import { snapshotBuffer } from "../model/local.js"
import { lockFileOf, withFileLock } from "../model/file-lock.js"
import { createChecker } from "./_helper.mjs"

const { check, finish } = createChecker("读路径锁")

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "abyss-json-table-"))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = buf => crypto.createHash("sha256").update(buf).digest("hex")

/** 最小合法文档：1 张表、1 行数据 */
const makeDoc = ({ nickname = "甲", prefill = 0 } = {}) => ({
  format: STATE_FORMAT,
  revision: 0,
  updatedAt: new Date().toISOString(),
  sheets: [
    {
      name: "测试榜",
      kind: "abyss",
      header: { A: "序号", B: "昵称", C: "游戏名", D: "主播", E: "目标", F: "备注", G: "完成情况" },
      options: {},
      prefill,
      top: [{ A: "测试榜" }],
      rows: [{ nickname }],
    },
  ],
})

/** 一致的 fixture：json 与镜像同内容，且让镜像显得更旧（常规读不会触发导入） */
async function fixture(name, { nickname = "甲" } = {}) {
  const file = path.join(dir, `${name}.json`)
  const mirror = path.join(dir, `${name}.xlsx`)
  await writeDoc(file, makeDoc({ nickname }), { backup: false })
  await fs.writeFile(mirror, await exportWorkbook(makeDoc({ nickname })))
  const old = new Date(Date.now() - 5000)
  await fs.utimes(mirror, old, old)
  return { file, mirror, table: new JsonTable({ file, mirror }) }
}

/** 把镜像做成"比文档新、内容也不同"（模拟有人用 Excel 直接改镜像） */
async function touchMirror(mirror, nickname) {
  await fs.writeFile(mirror, await exportWorkbook(makeDoc({ nickname })))
  const future = new Date(Date.now() + 5000)
  await fs.utimes(mirror, future, future)
}

const readJson = async file => JSON.parse(await fs.readFile(file, "utf8"))

check("常规读不加锁、不写盘：别的写者占着锁也照常返回", async () => {
  const { file, table } = await fixture("plain")
  const before = await fs.readFile(file, "utf8")
  let release
  const gate = new Promise(resolve => (release = resolve))
  const holder = withFileLock(file, () => gate)
  await sleep(20)
  try {
    // 读不拿锁：锁被占着也应当立刻返回，而不是等到放锁
    const names = await Promise.race([
      table.read(({ names }) => names),
      sleep(1000).then(() => "timeout"),
    ])
    assert.notEqual(names, "timeout", "常规读不该等写锁")
    assert.deepEqual(names, ["测试榜"])
  } finally {
    release()
    await holder
  }
  assert.equal(await fs.readFile(file, "utf8"), before, "常规读不该改写文档")
  assert.equal(await fs.stat(lockFileOf(file)).then(() => true, () => false), false, "读完不该留下锁文件")
})

check("读要导回镜像时并进写串行链：锁没放出来之前不写盘", async () => {
  const { file, mirror, table } = await fixture("import-wait")
  await touchMirror(mirror, "乙")
  let release
  const gate = new Promise(resolve => (release = resolve))
  const holder = withFileLock(file, () => gate)
  await sleep(20)
  const readP = table.read(({ doc }) => doc)
  await sleep(80)
  assert.equal((await readJson(file)).sheets[0].rows[0].nickname, "甲", "锁还被别人占着时不该导入写盘")
  release()
  await holder
  const doc = await readP
  assert.equal(doc.sheets[0].rows[0].nickname, "乙", "拿到锁之后应当按镜像导入")
  assert.equal((await readJson(file)).sheets[0].rows[0].nickname, "乙", "导入结果应当落盘")
  await fs.rm(lockFileOf(file), { force: true })
})

check("指纹遇到镜像更新也走导入，且与磁盘内容同源", async () => {
  const { file, mirror, table } = await fixture("fingerprint")
  await touchMirror(mirror, "丙")
  const fp = await table.fingerprint()
  assert.equal((await readJson(file)).sheets[0].rows[0].nickname, "丙", "指纹口径要含镜像导入后的那一版")
  assert.equal(fp, sha256(await fs.readFile(file)), "指纹应当就是落盘文档的哈希")
  await fs.rm(lockFileOf(file), { force: true })
})

check("JSON 缺失时读会先自举（从镜像补出文档）", async () => {
  const { file, table } = await fixture("bootstrap")
  await fs.rm(file)
  const doc = await table.read(({ doc }) => doc)
  assert.equal(doc.sheets[0].rows[0].nickname, "甲")
  assert.equal((await readJson(file)).sheets[0].rows[0].nickname, "甲", "自举后应当有 JSON")
  await fs.rm(lockFileOf(file), { force: true })
})

check("文档与镜像都没配时，读照旧报错、指纹返回空串", async () => {
  const file = path.join(dir, "missing.json")
  const table = new JsonTable({ file })
  await assert.rejects(() => table.read(() => {}), /表格文件不存在/)
  assert.equal(await table.fingerprint(), "")
})

check("镜像是派生物：写失败只告警，JSON 与 afterCommit 照走", async () => {
  const { file, mirror, table } = await fixture("mirror-fail")
  /** 把镜像位置换成一个目录（还调老 mtime，读路径不会把它当外部改动去导回） */
  await fs.rm(mirror, { force: true })
  await fs.mkdir(mirror)
  const old = new Date(Date.now() - 5000)
  await fs.utimes(mirror, old, old)
  let committed = 0
  await table.mutate(ctx => { ctx.setCell("测试榜", ctx.model("测试榜").dataStart, "nickname", "乙") }, {
    afterCommit: () => { committed += 1 },
  })
  assert.equal(committed, 1, "镜像写失败不该跳过 afterCommit")
  assert.equal((await readJson(file)).sheets[0].rows[0].nickname, "乙", "JSON 是提交点，应当已经落盘")
  assert.match(table.version, /^[0-9a-f]{64}$/, "版本应当是落盘文档的摘要")
  /** 镜像写失败不挡提交，也不该把版本改坏：再读一次仍是这一版 */
  assert.equal(await table.fingerprint(), table.version, "提交后的版本应当稳定")
  await fs.rm(mirror, { force: true, recursive: true })
  await fs.rm(lockFileOf(file), { force: true })
})

check("导出镜像的 mtime 不晚于 JSON：不会把自己导出的镜像当成外部改动", async () => {
  const { file, mirror, table } = await fixture("mirror-mtime")
  await table.mutate(ctx => { ctx.setCell("测试榜", ctx.model("测试榜").dataStart, "nickname", "乙") })
  const [docStat, mirrorStat] = await Promise.all([fs.stat(file), fs.stat(mirror)])
  assert.ok(mirrorStat.mtimeMs <= docStat.mtimeMs, `镜像 mtime 不该晚于 JSON：${mirrorStat.mtimeMs} > ${docStat.mtimeMs}`)
  const first = await table.read(({ doc }) => doc.revision)
  const bytes = await fs.readFile(file)
  const again = await table.read(({ doc }) => doc.revision)
  assert.equal(again, first, "第二次读不应再导回一次（revision 不该白涨）")
  assert.equal(sha256(await fs.readFile(file)), sha256(bytes), "第二次读不该改写 JSON")
  await fs.rm(lockFileOf(file), { force: true })
})

check("归档快照从 queue.json 现导出：镜像落后也不影响", async () => {
  const { file, mirror } = await fixture("snapshot-doc", { nickname: "丁" })
  /** 故意把镜像换成旧内容且调成"更旧"：快照仍应反映主表 */
  await fs.writeFile(mirror, await exportWorkbook(makeDoc({ nickname: "旧镜像" })))
  const old = new Date(Date.now() - 600000)
  await fs.utimes(mirror, old, old)
  const buffer = await snapshotBuffer({ file, mirror })
  const imported = await importWorkbook(buffer)
  const sheet = imported.sheets.find(s => s.name === "测试榜")
  assert.equal(sheet.rows[0].nickname, "丁", "快照应当导出主表内容，而不是镜像")
})

await finish()
await fs.rm(dir, { recursive: true, force: true })
