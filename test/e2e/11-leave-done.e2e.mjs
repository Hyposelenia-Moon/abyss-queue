import { MEMBER_A } from "./_helper.mjs"
import { a, command, withRows } from "./_table.mjs"

export const meta = { name: "已完成记录拒绝退队" }

export default async function ({ peer, framework }) {
  const done = { ...a, status: "已完成" }
  await withRows(framework, { 幻想真境剧诗: [done] }, async check => {
    await command(peer, MEMBER_A, "#退队 剧诗", /该行已完成，不能退队[\s\S]*幻想真境剧诗：已完成/)
    check("幻想真境剧诗", [done])
  })
}
