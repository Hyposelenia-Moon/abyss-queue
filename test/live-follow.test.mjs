/** 爱播：每人只关注一位主播（关注 / 换人 / 取关 / 反查关注者） */
import { ensureEnv } from "./env.mjs"
import assert from "node:assert/strict"
import path from "node:path"
import fs from "node:fs"
import { createChecker } from "./_helper.mjs"

const { check, finish } = createChecker("爱播")

await (async () => {
  const ENV = await ensureEnv({ prefix: "abyss-follow-" })
  const { config } = await import("../components/config.js")
  config.liveFollowPath = path.join(ENV.dir, "live-follow.json")
  const { followOf, followAnchor, followersOf, unfollowAnchor, readLiveFollow, LIVE_FOLLOW_VERSION } =
    await import("../model/live-follow.js")
  const file = config.liveFollowPath
  const raw = () => JSON.parse(fs.readFileSync(file, "utf8"))
  console.log(`临时目录：${ENV.dir}\n`)

  await check("没关注过：followOf 返回空串", () => {
    assert.equal(followOf("10001"), "")
    assert.deepEqual(followersOf("阿修Axiu"), [])
  })

  await check("关注一位：写进文件（version / at / anchor），返回「新关注」", () => {
    assert.equal(followAnchor("10001", " 阿修Axiu "), true)
    assert.equal(followOf("10001"), "阿修Axiu")
    const data = raw()
    assert.equal(data.version, LIVE_FOLLOW_VERSION)
    assert.equal(data.uids["10001"].anchor, "阿修Axiu")
    assert.ok(data.uids["10001"].at > 0)
    assert.equal(fs.existsSync(`${file}.tmp`), false, "不应留下临时文件")
  })

  await check("每人只留一位：再关注别人就换掉，返回「不是新关注」", () => {
    assert.equal(followAnchor("10001", "漠天秋"), false)
    assert.equal(followOf("10001"), "漠天秋")
    assert.equal(Object.keys(raw().uids).length, 1)
  })

  await check("重复关注同一位：保持一条，时间戳会刷新", () => {
    const before = raw().uids["10001"].at
    assert.equal(followAnchor("10001", "漠天秋"), false)
    assert.equal(Object.keys(raw().uids).length, 1)
    assert.ok(raw().uids["10001"].at >= before)
  })

  await check("反查关注者：多人按登记时间先后", () => {
    followAnchor("10002", "阿修Axiu")
    followAnchor("10003", "阿修Axiu")
    assert.deepEqual(followersOf("阿修Axiu"), ["10002", "10003"])
    assert.deepEqual(followersOf("漠天秋"), ["10001"])
    assert.deepEqual(followersOf("没这个人"), [])
  })

  await check("取关：删掉并返回 true，再删返回 false", () => {
    assert.equal(unfollowAnchor("10003"), true)
    assert.equal(unfollowAnchor("10003"), false)
    assert.equal(followOf("10003"), "")
    assert.deepEqual(followersOf("阿修Axiu"), ["10002"])
  })

  await check("非法 QQ / 空主播名：拒绝写入", () => {
    assert.equal(followAnchor("abc", "阿修Axiu"), false)
    assert.equal(followAnchor("123", "阿修Axiu"), false)
    assert.equal(followAnchor("10004", "   "), false)
    assert.equal("10004" in raw().uids, false)
  })

  await check("坏数据：非法 QQ、空 anchor 在读的时候就被滤掉", () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, uids: { abc: { anchor: "阿修Axiu" }, 10005: { anchor: "" }, 10006: { anchor: "漠天秋" } } }))
    const data = readLiveFollow()
    assert.deepEqual(Object.keys(data.uids), ["10006"])
  })

  await check("文件坏掉：当没有人关注，不抛", () => {
    fs.writeFileSync(file, "{ 不是 JSON")
    assert.equal(followOf("10006"), "")
    assert.deepEqual(readLiveFollow().uids, {})
    assert.equal(followAnchor("10007", "阿修Axiu"), true, "坏文件应能被下一次写覆盖")
    assert.equal(followOf("10007"), "阿修Axiu")
  })

  await check("文件不存在：当没有人关注，不抛", () => {
    fs.rmSync(file, { force: true })
    assert.equal(followOf("10007"), "")
    assert.deepEqual(followersOf("阿修Axiu"), [])
  })

  finish()
})()