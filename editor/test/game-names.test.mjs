/** 跨插件联动：stoken（Axiu-Plugin）→ 原神 uid → PlayerData 缓存里的游戏名 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createChecker } from "../../test/_helper.mjs"

const { check, finish } = createChecker("游戏名联动")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abyss-game-names-"))
const stokenDir = path.join(tmp, "stoken")
const playerDir = path.join(tmp, "PlayerData", "gs")
fs.mkdirSync(stokenDir, { recursive: true })
fs.mkdirSync(playerDir, { recursive: true })
process.env.ABYSS_STOKEN_DIR = stokenDir
process.env.ABYSS_PLAYER_DATA_DIR = playerDir

const { parseStoken, gameAccountsOf } = await import("../game-names.js")

const STOKEN = [
  "100000002:",
  "  stuid: 100000002",
  "  stoken: 'aaa'",
  "  region_name: 星穹列车",
  "  region: prod_gf_cn",
  '"100000001":',
  "  stuid: 100000001",
  "  stoken: 'bbb'",
  "  region_name: 天空岛",
  "  region: cn_gf01",
  "",
].join("\n")
const PLAYER = { 100000001: { uid: 100000001, name: "云舟", level: 60 } }
for (const [uid, data] of Object.entries(PLAYER)) {
  fs.writeFileSync(path.join(playerDir, `${uid}.json`), JSON.stringify(data), "utf8")
}
fs.writeFileSync(path.join(stokenDir, "100000001.yaml"), STOKEN, "utf8")

try {
  check("解析 stoken：顶格 UID 开新账号，缩进只认 region / region_name", () => {
    const got = parseStoken(STOKEN)
    if (got.length !== 2) throw new Error(`应解析出 2 个账号，实际 ${got.length}`)
    if (got[0].uid !== "100000002" || got[0].regionName !== "星穹列车") throw new Error(`第一条不对：${JSON.stringify(got[0])}`)
    if (got[1].uid !== "100000001" || got[1].region !== "cn_gf01") throw new Error(`第二条不对：${JSON.stringify(got[1])}`)
  })

  check("只返回「有原神资料缓存」的账号的游戏名：星铁 uid 没有 gs 缓存，自然被过滤", () => {
    const got = gameAccountsOf("100000001")
    if (got.length !== 1 || got[0] !== "云舟") throw new Error(`应只剩原神那个账号的名字，实际 ${JSON.stringify(got)}`)
  })

  check("返回的只有游戏名，不带 uid（页面只需要名字，账号标识不出服务端）", () => {
    const got = gameAccountsOf("100000001")
    if (got.some(x => typeof x !== "string")) throw new Error(`返回值里混进了非名字：${JSON.stringify(got)}`)
    for (const item of got) if (/\d{6,}/.test(item)) throw new Error(`名字里不该带账号数字：${item}`)
  })

  check("没有 stoken 文件 → 空数组（未绑定，不报错）", () => {
    const got = gameAccountsOf("100000999")
    if (!Array.isArray(got) || got.length) throw new Error(`应返回空数组，实际 ${JSON.stringify(got)}`)
  })

  check("QQ 不合法 → 空数组（不拿奇怪的名字去拼路径）", () => {
    for (const bad of ["", "abc", "../x", "1234"]) {
      const got = gameAccountsOf(bad)
      if (got.length) throw new Error(`${JSON.stringify(bad)} 应返回空数组`)
    }
  })

  check("原神账号没有资料缓存 → 跳过（不拿 UID 冒充游戏名）", () => {
    fs.writeFileSync(
      path.join(stokenDir, "100000002.yaml"),
      ['"100000009":', "  region: cn_gf01", ""].join("\n"),
      "utf8",
    )
    const got = gameAccountsOf("100000002")
    if (got.length) throw new Error(`应返回空数组，实际 ${JSON.stringify(got)}`)
  })

  check("资料缓存坏掉 → 跳过这个账号，不影响另一个", () => {
    fs.writeFileSync(path.join(playerDir, "100000009.json"), "{ 坏掉的 json", "utf8")
    fs.writeFileSync(
      path.join(stokenDir, "100000003.yaml"),
      ['"100000009":', "  region: cn_gf01", '"100000001":', "  region: cn_gf01", ""].join("\n"),
      "utf8",
    )
    const got = gameAccountsOf("100000003")
    if (got.length !== 1 || got[0] !== "云舟") throw new Error(`坏文件应被跳过，实际 ${JSON.stringify(got)}`)
  })

  check("同名去重（同一个游戏名只出现一次）", () => {
    fs.writeFileSync(path.join(playerDir, "100000010.json"), JSON.stringify({ uid: 100000010, name: "云舟" }), "utf8")
    fs.writeFileSync(
      path.join(stokenDir, "100000004.yaml"),
      ['"100000001":', "  region: cn_gf01", '"100000010":', "  region: cn_gf01", ""].join("\n"),
      "utf8",
    )
    const got = gameAccountsOf("100000004")
    if (got.length !== 1) throw new Error(`同名的两个账号应去重成一个，实际 ${JSON.stringify(got)}`)
  })
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

finish()