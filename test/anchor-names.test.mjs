/** 主播别名：`data/anchor-names.json` 的 v2 分组写法（一个 QQ 对一个主播的多个别名） */
import { ensureEnv } from "./env.mjs"
import assert from "node:assert/strict"
import path from "node:path"
import fs from "node:fs"
import { createChecker, installFrameworkStubs } from "./_helper.mjs"

const { check, finish } = createChecker("主播别名")

await (async () => {
  const ENV = await ensureEnv({ prefix: "abyss-names-" })
  installFrameworkStubs()
  const { config } = await import("../components/config.js")
  config.anchorNamesPath = path.join(ENV.dir, "anchor-names.json")
  const { readAnchorNames, groupNameOfAnchor } = await import("../model/anchor-names.js")
  console.log(`临时目录：${ENV.dir}\n`)

  const write = raw => fs.writeFileSync(config.anchorNamesPath, JSON.stringify(raw))
  const read = () => readAnchorNames()

  /* ① 旧写法（平铺）继续有效 */
  write({ 表里的名字: "群里的名字", 另一个: "10001" })
  await check("旧写法（平铺）照旧能读：表内名 → 群内名或 QQ", () => {
    const map = read()
    assert.equal(map["表里的名字"], "群里的名字")
    assert.equal(map["另一个"], "10001")
    assert.equal(groupNameOfAnchor("表里的名字", map), "群里的名字")
    assert.equal(groupNameOfAnchor("没登记的名字", map), "没登记的名字")
  })

  /* ② v2 外壳：version / names / anchors 三个键不能被当成主播名 */
  write({ version: 2, names: { 甲: "10001" } })
  await check("v2 外壳的 version / names / anchors 不会变成主播名", () => {
    const map = read()
    assert.deepEqual(Object.keys(map), ["甲"])
    assert.equal(map.甲, "10001")
  })

  /* ③ v2 分组：一个 QQ 下挂多个别名 */
  write({ version: 2, anchors: { 10001: ["阿修Axiu", "阿修", "阿修修"], 10002: "漠天秋" } })
  await check("一个 QQ 对应一个主播的多个别名（值也可以是单个字符串）", () => {
    const map = read()
    assert.equal(map["阿修Axiu"], "10001")
    assert.equal(map["阿修"], "10001")
    assert.equal(map["阿修修"], "10001")
    assert.equal(map["漠天秋"], "10002")
    assert.equal(groupNameOfAnchor("阿修", map), "10001")
  })

  /* ④ 组键也可以是群昵称（随后交给群名单解析） */
  write({ version: 2, anchors: { 群里的昵称: ["表里名甲", "表里名乙"] } })
  await check("组的键可以是群昵称，别名仍指向这个昵称", () => {
    const map = read()
    assert.equal(map["表里名甲"], "群里的昵称")
    assert.equal(map["表里名乙"], "群里的昵称")
  })

  /* ⑤ names 与 anchors 冲突时，names（精确登记）优先 */
  write({ version: 2, names: { 阿修: "10009" }, anchors: { 10001: ["阿修", "阿修Axiu"] } })
  await check("同名既精确登记又在分组里时，按 names 说的算", () => {
    const map = read()
    assert.equal(map["阿修"], "10009")
    assert.equal(map["阿修Axiu"], "10001")
  })

  /* ⑥ 同一个别名挂在两个 QQ 下：先登记的赢 */
  write({ version: 2, anchors: { 10001: ["同名"], 10002: ["同名"] } })
  await check("别名重复挂在两个 QQ 下时，先登记的赢", () => {
    assert.equal(read()["同名"], "10001")
  })

  /* ⑦ 坏值不会炸：null / 空串 / 非数组 / anchors 不是对象 */
  write({ version: 2, names: { 好名字: "10001", 空: "  ", 数: 0 }, anchors: null })
  await check("坏值跳过，不抛错", () => {
    const map = read()
    assert.equal(map["好名字"], "10001")
    assert.equal("空" in map, false)
    assert.equal("数" in map, false)
  })

  write({ version: 2, anchors: { 10001: [null, "", " 好别名 "], 10002: 7 } })
  await check("分组里的空值与非字符串被忽略，别名会去空白", () => {
    const map = read()
    assert.equal(map["好别名"], "10001")
    assert.equal(Object.keys(map).length, 1)
  })

  /* ⑧ 文件不存在 / JSON 坏了：当没有特殊名字，不抛 */
  fs.rmSync(config.anchorNamesPath, { force: true })
  await check("文件不存在时返回空映射", () => {
    assert.deepEqual(read(), {})
    assert.equal(groupNameOfAnchor("任意", {}), "任意")
  })

  fs.writeFileSync(config.anchorNamesPath, "{ 坏 JSON")
  await check("JSON 坏了返回空映射而不是抛错", () => {
    assert.deepEqual(read(), {})
  })

  finish()
})()