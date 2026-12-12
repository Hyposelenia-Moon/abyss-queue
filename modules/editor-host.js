/** 排队表编辑器与机器人进程共存，只监听单独的回环端口。 */
import http from "node:http"
import { once } from "node:events"
import { setTimeout as wait } from "node:timers/promises"
import path from "node:path"
import { EDITOR_MOUNT } from "../components/constants.js"
import { config, pluginRoot, watchConfig } from "../components/config.js"
import { registerEditorService, resetEditorService } from "../editor/service.js"
import { injectEditorConfig, injectEditorLog, injectOwnerAlert, injectGroupCall } from "../editor/injected.js"
import { at } from "../components/notify-send.js"
import { log } from "../components/logger.js"

const instance = Symbol.for("abyss-queue.editor")

export async function startEditorHost(editor = config.editor) {
  await globalThis[instance]?.close()
  const stopWatching = watchConfig()
  const bot = globalThis.Bot
  const pending = new Set()
  let server
  let closing
  const close = () => (closing ??= shutdown())
  async function shutdown() {
    bot?.off?.("exit", close)
    stopWatching()
    resetEditorService()
    if (server?.listening) {
      const stopped = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await stopped
    }
    await Promise.allSettled(pending)
    injectEditorLog(null)
    injectOwnerAlert(null)
    injectGroupCall(null)
    delete globalThis[instance]
  }

  // 群命令与 HTTP 共用唯一写者，端口释放后仍要等在途写入完成。
  const track = fn => async (...args) => {
    if (closing) throw new Error("编辑器正在关闭")
    const task = Promise.resolve(fn(...args))
    pending.add(task)
    try {
      return await task
    } finally {
      pending.delete(task)
    }
  }

  const handle = { close, listening: false }
  globalThis[instance] = handle
  bot?.once?.("exit", close)
  try {
    const { bind, port, trusted_proxies: trustedProxies } = editor
    if (!["127.0.0.1", "::1"].includes(bind)) throw new Error("editor.bind 只允许回环地址 127.0.0.1 或 ::1")
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 2536)
      throw new Error("editor.port 必须为独立端口（1 至 65535，排除 2536）")
    const table = process.env.ABYSS_EDITOR_TEST_PATHS === "1" && process.env.ABYSS_EDITOR_FILE
      ? process.env.ABYSS_EDITOR_FILE : path.join(pluginRoot, "data", "queue.xlsx")
    injectEditorConfig({
      "--file": table, "--port": port, "--bind": bind, "--mount": EDITOR_MOUNT,
      "--token": editor.token ?? "", "--sign-key": editor.sign_key ?? "",
      "--admin-token": editor.admin_token ?? "", "--allow-no-token": false,
    })
    injectEditorLog(line => log("info", line))
    injectOwnerAlert(sendOwnerAlert)
    injectGroupCall(async args => ({ ...await sendGroupCall(args), nickname: args.nickname }))
    const { createEditorRuntime } = await import("../editor/editor.mjs")
    const { service, handler } = await createEditorRuntime({ trustedProxies })
    const dispatch = track(handler)
    server = http.createServer((req, res) => {
      dispatch(req, res).catch(err => {
        log("error", `[abyss-queue] 编辑器处理请求失败：${err.message}`)
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
    for (const delay of [0, 80, 200]) {
      if (delay) await wait(delay)
      if (closing) return handle
      try {
        server.listen(port, bind)
        await once(server, "listening")
        break
      } catch (err) {
        if (err.code !== "EADDRINUSE" || delay === 200) throw err
      }
    }
    registerEditorService(Object.fromEntries(Object.entries(service).map(([key, fn]) => [key, track(fn)])))
    handle.listening = true
    log("info", `[abyss-queue] 编辑器已监听 ${bind}:${port}${EDITOR_MOUNT}`)
  } catch (err) {
    log("error", `[abyss-queue] 编辑器未启动，机器人继续运行：${err.lines?.join(" / ") ?? err.message}`)
  }
  return handle
}

export async function sendOwnerAlert({ owners = [], text = "", logImpl = log, pickFriend = null } = {}) {
  const pick = pickFriend ?? (qq => globalThis.Bot?.pickFriend?.(Number(qq) || qq))
  const list = [...new Set((owners ?? []).map(q => String(q ?? "").trim()).filter(Boolean))]
  if (!list.length) {
    logImpl("warn", "[abyss-queue] 编辑器要告警主人，但主人名单是空的——这条告警只留在日志里")
    return { sent: 0, failed: 0 }
  }
  let sent = 0
  let failed = 0
  for (const qq of list) {
    try {
      const friend = pick(qq)
      if (!friend?.sendMsg) throw new Error("框架没有 Bot.pickFriend（不能私聊）")
      await friend.sendMsg(text)
      sent++
    } catch (err) {
      failed++
      logImpl("warn", `[abyss-queue] 越界告警发不出去（qq=${qq}）：${err?.message ?? err}`)
    }
  }
  return { sent, failed }
}

export async function sendGroupCall({
  qq,
  nickname = "",
  text = " 主播喊你回家吃饭了",
  sheet = "",
  row = 0,
  groupId = 0,
  pickGroup = null,
  logImpl = log,
} = {}) {
  const target = String(qq ?? "").trim()
  if (!target) throw new Error("缺少要呼叫的 QQ")
  const gid =
    Number(groupId) ||
    Number((config.notify?.groups ?? []).map(Number).filter(Boolean)[0]) ||
    Number(config.roster?.group) ||
    0
  if (!gid) throw new Error("没有配置通知群或群名单群号，无法呼叫")
  const pick = pickGroup ?? (id => globalThis.Bot?.pickGroup?.(id))
  const group = pick(gid)
  if (!group?.sendMsg) throw new Error("框架没有 Bot.pickGroup（不能发群消息）")
  if (typeof group.pickMember === "function") {
    const member = await group.pickMember(Number(target))
    if (!member) throw new Error("对方不在这个群里，无法 @")
  }
  await group.sendMsg([at(target, nickname), text])
  logImpl?.("info", `[abyss-queue] 编辑器呼叫：${sheet || "（未给榜）"} 第 ${row || "?"} 行 → 群 ${gid} @${target}`)
  return { sent: true, group: gid }
}
