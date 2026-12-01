/** 主播别名：`data/anchor-names.json` 的 v2 写法（按人分组，一人可挂多个表内别名） */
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
  const { resolveAnchorName } = await import("../modules/anchor-resolve.js")
  const { compileAliases } = await import("../components/aliases.js")
  console.log(`临时目录：${ENV.dir}\n`)

  const write = raw => fs.writeFileSync(config.anchorNamesPath, JSON.stringify(raw))
  const read = () => readAnchorNames()

  /* ① v2：一个 QQ 下挂多个别名；值也可以只写一个字符串 */
  write({ version: 2, anchors: { 10001: ["阿修Axiu", "阿修", "阿修修"], 10002: "漠天秋" } })
  await check("一个 QQ 对应一个主播的多个别名（值也可以是单个字符串）", () => {
    const map = read()
    assert.equal(map["阿修Axiu"], "10001")
    assert.equal(map["阿修"], "10001")
    assert.equal(map["阿修修"], "10001")
    assert.equal(map["漠天秋"], "10002")
    assert.equal(groupNameOfAnchor("阿修", map), "10001")
    assert.equal(groupNameOfAnchor("没登记的名字", map), "没登记的名字")
  })

  /* ② 组的键也可以是群昵称（随后交给群名单解析） */
  write({ version: 2, anchors: { 群里的昵称: ["表里名甲", "表里名乙"] } })
  await check("组的键可以是群昵称，别名仍指向这个昵称", () => {
    const map = read()
    assert.equal(map["表里名甲"], "群里的昵称")
    assert.equal(map["表里名乙"], "群里的昵称")
  })

  /* ③ 同一个别名挂在两个人下：先登记的赢 */
  write({ version: 2, anchors: { 10001: ["同名"], 10002: ["同名"] } })
  await check("别名重复挂在两个 QQ 下时，先登记的赢", () => {
    assert.equal(read()["同名"], "10001")
  })

  /* ④ 坏值不会炸：非字符串别名、空串、anchors 不是对象 */
  write({ version: 2, anchors: { 10001: [null, "", " 好别名 "], 10002: 7, 10003: true } })
  await check("非字符串 / 空别名被忽略，别名会去空白", () => {
    const map = read()
    assert.equal(map["好别名"], "10001")
    assert.equal(Object.keys(map).length, 1)
  })
  write({ version: 2, anchors: null })
  await check("anchors 不是对象：当成没有别名，不抛错", () => {
    assert.deepEqual(read(), {})
  })

  /* ⑤ 旧写法已下线：平铺与 names 段都不再生效（仍返回空映射，调用方按原名回落） */
  write({ 旧名字: "10001" })
  await check("平铺旧写法不再生效", () => {
    assert.deepEqual(read(), {})
    assert.equal(groupNameOfAnchor("旧名字", {}), "旧名字")
  })

  write({ version: 2, names: { 甲: "10001" } })
  await check("names 段不再生效", () => {
    assert.deepEqual(read(), {})
  })

  /* ⑥ 文件不存在 / JSON 坏了：当没有特殊名字，不抛 */
  fs.rmSync(config.anchorNamesPath, { force: true })
  await check("文件不存在时返回空映射", () => {
    assert.deepEqual(read(), {})
    assert.equal(groupNameOfAnchor("任意", {}), "任意")
  })

  fs.writeFileSync(config.anchorNamesPath, "{ 坏 JSON")
  await check("JSON 坏了返回空映射而不是抛错", () => {
    assert.deepEqual(read(), {})
  })

/* ⑩ 命令解析：`#主播 阿修` / `#关注 阿修` 也能认出来 */
  write({ version: 2, anchors: { "1194310418": ["阿修Axiu", "阿修"], "1961848018": ["漠天秋", "漠佬"] } })
  const models = [{ anchors: [{ name: "阿修Axiu" }, { name: "漠天秋" }] }]
  await check("命令解析：表内名精确命中，不再走别名查表", () => {
    assert.equal(resolveAnchorName(models, "阿修Axiu"), "阿修Axiu")
    assert.equal(resolveAnchorName(models, " 漠天秋 "), "漠天秋")
  })
  await check("命令解析：别名文件里的别名能反查成表内名", () => {
    assert.equal(resolveAnchorName(models, "阿修"), "阿修Axiu")
    assert.equal(resolveAnchorName(models, "漠佬"), "漠天秋")
  })
  await check("命令解析：配置里的 anchor_aliases 优先于别名文件", () => {
    const aliases = compileAliases({ 漠天秋: ["阿修"] })
    assert.equal(resolveAnchorName(models, "阿修", aliases), "漠天秋")
  })
  await check("命令解析：都对不上时原样返回，让调用方报「没找到」", () => {
    assert.equal(resolveAnchorName(models, "路人甲"), "路人甲")
  })

  /* ⑪ 反查：从 QQ / 群昵称拿回表内名（排队区呼叫时用来认「谁在呼叫」） */
  const { anchorNamesOf } = await import("../model/anchor-names.js")
  write({ version: 2, anchors: { "1194310418": ["阿修Axiu", "阿修"], "群友甲": ["漠天秋"] } })
  await check("反查：QQ 能拿回他挂的全部表内名", () => {
    assert.deepEqual(anchorNamesOf("1194310418", read()), ["阿修Axiu", "阿修"])
  })
  await check("反查：也能按群昵称查；查不到给空数组", () => {
    assert.deepEqual(anchorNamesOf("群友甲", read()), ["漠天秋"])
    assert.deepEqual(anchorNamesOf("没登记的人", read()), [])
    assert.deepEqual(anchorNamesOf("", read()), [])
  })

  finish()
})()