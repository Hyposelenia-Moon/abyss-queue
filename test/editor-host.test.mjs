/** 仅用临时目录、合成表和回环端口验证 TRSS 编辑器生命周期。 */
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { EventEmitter, once } from "node:events"
import { setTimeout as wait } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { freePort } from "./_helper.mjs"
import { ensureSampleTable, samplePath } from "./fixtures/sample-table.mjs"
import { getEditorService } from "../editor/service.js"
import { signIdentity } from "../model/identity.js"

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abyss-host-"))
const port = await freePort()
const token = "host-test-token"
const key = "host-test-sign-key"
const table = path.join(temp, "queue.xlsx")
await ensureSampleTable()
fs.copyFileSync(samplePath, table)
const configFile = path.join(temp, "config.yaml")
fs.writeFileSync(configFile, `editor:
  token: ${token}
  sign_key: ${key}
  port: ${port}
`)
Object.assign(process.env, {
  ABYSS_QUEUE_CONFIG: configFile,
  ABYSS_EDITOR_TEST_PATHS: "1",
  ABYSS_EDITOR_FILE: table,
  ABYSS_STOKEN_DIR: path.join(temp, "stoken"),
  ABYSS_PLAYER_DATA_DIR: path.join(temp, "player"),
  ABYSS_EDITOR_ADMIN_TOKEN: "ignored-test-token",
})

const cleanupKey = Symbol("cleanup")
const trss = process.env.ABYSS_TEST_TRSS_PLUGIN
  ? await import(pathToFileURL(process.env.ABYSS_TEST_TRSS_PLUGIN).href)
  : null
globalThis.plugin = trss?.default ?? class {
  addCleanup(dispose, restore) {
    this[cleanupKey] = [{ dispose, restore }]
  }
}
const bot = globalThis.Bot = new EventEmitter()
const framework = bot.server = http.createServer((req, res) => res.end("bot-ok"))
framework.listen(await freePort(), "127.0.0.1")
await once(framework, "listening")
const botUrl = `http://127.0.0.1:${framework.address().port}`
const { config } = await import("../components/config.js")
const { AbyssEditorHost } = await import("../apps/editor-host.js")
const init = async () => {
  const host = new AbyssEditorHost()
  await host.init()
  return host[trss?.PluginCleanup ?? cleanupKey][0]
}
const base = `http://127.0.0.1:${port}`
const request = (url, init) => fetch(base + url, { signal: AbortSignal.timeout(4000), ...init, headers: { connection: "close", ...init?.headers } })
const verify = async () => {
  assert.equal(bot.listenerCount("exit"), 1)
  assert.equal(framework.listenerCount("request"), 1)
  assert.equal((await request("/queue/api/data")).status, 403)
  const view = await request(`/queue/api/data?k=${token}`)
  assert.equal(view.status, 200)
  assert.match(JSON.stringify((await view.json()).sheets), /样本游戏甲/)
  assert.ok(getEditorService()?.save)
}
const released = async () => {
  assert.equal(bot.listenerCount("exit"), 0)
  assert.equal(getEditorService(), null)
  const probe = http.createServer()
  probe.listen(port, "127.0.0.1")
  await once(probe, "listening")
  await new Promise(resolve => probe.close(resolve))
}
const handles = () => process.getActiveResourcesInfo().filter(x => /TCPServerWrap|StatWatcher/i.test(x)).sort()
await wait(50)
const baseline = handles()
try {
  const first = await init()
  await verify()
  assert.equal(await (await fetch(botUrl + "/queue/")).text(), "bot-ok")
  for (const route of ["/api/data", "/QUEUE/api/data", "/queue/../api/data"])
    assert.equal((await request(`${route}?k=${token}`)).status, 404)
  const stateFile = path.join(temp, "queue.json")
  const before = fs.readFileSync(stateFile)
  assert.equal((await request("/queue/api/save", { method: "POST", body: "{}" })).status, 403)
  assert.deepEqual(fs.readFileSync(stateFile), before)
  console.log("✅ 合成表可读，框架路由保持原样，未授权无法读写")
  const qq = "100000001"
  fs.writeFileSync(path.join(temp, "abyss-editor-roster.json"), JSON.stringify({
    group: "123456789", updatedAt: Date.now(), members: [{ qq: "100000002", nick: "样本甲" }],
  }))
  const identity = signIdentity({ qq, nick: "样本甲" }, key)
  const params = new URLSearchParams({ k: token, u: identity.u, s: identity.s })
  const gameNames = "/queue/api/game-names?nickname=" + qq
  assert.equal((await request(`${gameNames}&k=${token}`)).status, 403)
  assert.equal((await request(`${gameNames}&${params}`)).status, 403)
  assert.equal((await request(`/queue/api/avatar?qq=${qq}`)).status, 403)
  const inTable = "/queue/api/game-names?nickname=100000002"
  assert.equal((await request(`${inTable}&k=${token}`)).status, 403)
  assert.equal((await request(`${inTable}&${params}`)).status, 200)
  const newcomer = { qq: "100000003", nick: "样本新人" }
  const signed = signIdentity(newcomer, key)
  const own = new URLSearchParams({ k: token, u: signed.u, s: signed.s })
  const lookup = "/queue/api/game-names?nickname=" + encodeURIComponent(newcomer.nick)
  const setRoster = updatedAt => fs.writeFileSync(path.join(temp, "abyss-editor-roster.json"), JSON.stringify({
    group: "123456789", updatedAt, members: [{ qq: "100000002", nick: "样本甲" }, newcomer, { qq: "100000004", nick: "样本乙外" }],
  }))
  fs.mkdirSync(process.env.ABYSS_STOKEN_DIR, { recursive: true })
  fs.mkdirSync(process.env.ABYSS_PLAYER_DATA_DIR, { recursive: true })
  fs.writeFileSync(path.join(process.env.ABYSS_STOKEN_DIR, newcomer.qq + ".yaml"), "100000005:\n  region: cn_gf01\n")
  fs.writeFileSync(path.join(process.env.ABYSS_PLAYER_DATA_DIR, "100000005.json"), JSON.stringify({ name: "样本游戏丙" }))
  setRoster(0)
  assert.equal((await request(`${lookup}&${own}`)).status, 403, "名单失效不能确认本人在群")
  setRoster(Date.now())
  assert.equal((await request(`${lookup}&k=${token}`)).status, 403)
  assert.equal((await request(`${lookup}&${params}`)).status, 403)
  assert.equal((await request(`/queue/api/game-names?nickname=100000004&${own}`)).status, 403)
  const result = await request(`${lookup}&${own}`)
  assert.equal(result.status, 200, "已核实的群员可在首次保存前查询自己的游戏名")
  assert.deepEqual(await result.json(), { ok: true, names: ["样本游戏丙"] })
  assert.deepEqual(fs.readFileSync(stateFile), before)
  console.log("✅ 首次报名可查本人游戏名，名单失效、访客和其他表外成员仍受限")
  for (let i = 1; i <= 11; i++) {
    const res = await request("/queue/api/link-code?code=INVALID", { headers: { "x-forwarded-for": `192.0.2.${i}` } })
    assert.equal(res.status, i === 11 ? 429 : 410)
  }
  console.log("✅ 直连转发头变化不影响第 11 次冷却")
  let settled = false
  const writing = getEditorService().roster({ qq: "0" }, {
    group: "123456789", members: [{ qq: "100000002", nick: "样本甲" }],
  }).then(out => { settled = out.ok })
  await first.dispose()
  assert.equal(settled, true, "卸载应等待在途名单对账")
  await writing
  await released()
  const active = await init()
  await verify()
  await active.dispose()
  config.editor.port = await freePort()
  await active.restore()
  await verify()
  await active.dispose()
  await released()
  config.editor.port = port
  console.log("✅ 更新成功、失败回滚后继续读旧端口，二次卸载能释放恢复出的实例")
  const old = await init()
  const fresh = await init()
  await old.dispose()
  await verify()
  await Promise.all(bot.rawListeners("exit").map(fn => fn.call(bot, "restart")))
  await fresh.dispose()
  await released()
  await wait(50)
  assert.deepEqual(handles(), baseline)
  console.log("✅ 重复初始化仅保留一个实例，重启后端口与文件监听已释放")
  config.editor.port = framework.address().port
  const busy = await init()
  assert.equal(getEditorService(), null)
  assert.equal(await (await fetch(botUrl)).text(), "bot-ok")
  await busy.dispose()
  config.editor.port = port
  config.editor.bind = "0.0.0.0"
  const invalid = await init()
  assert.equal(getEditorService(), null)
  await invalid.dispose()
  await released()
  config.editor.bind = "127.0.0.1"
  config.editor.token = ""
  const missing = await init()
  assert.equal(getEditorService(), null)
  await missing.dispose()
  await released()
  console.log("✅ 冲突时原服务继续工作，非回环地址或空口令均拒绝启动")
} finally {
  await globalThis[Symbol.for("abyss-queue.editor")]?.close()
  framework.close()
  framework.closeAllConnections()
  fs.rmSync(temp, { recursive: true, force: true })
}
