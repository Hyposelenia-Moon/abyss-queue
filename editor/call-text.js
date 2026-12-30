/**
 * 排队区「呼叫」发到群里的那一句话。
 *
 * 呼叫的人是谁，由链接带进来的身份判断（`editor/editor.mjs` 的 `applyCall` 查
 * `anchor-names.json` 拿表内名）；查不到才退回中性的「主播」。
 */
export const memberCallText = ({ actor = "", short = "" } = {}) => {
  const who = String(actor ?? "").trim() || "主播"
  const sheet = String(short ?? "").trim()
  return ` ${who}提醒你参与${sheet}`
}