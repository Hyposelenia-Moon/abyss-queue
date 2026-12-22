import { MEMBER_B } from "./_helper.mjs"
import { a, b, command, withRows } from "./_table.mjs"

export const meta = { name: "退全部只删除本人未完成的报名" }

export default async function ({ peer, framework }) {
  const done = { ...b, status: "已完成" }
  const rows = { 幻想真境剧诗: [done], 幽境危战: [a, b], 深境螺旋: [b] }
  await withRows(framework, rows, async check => {
    await command(peer, MEMBER_B, "#退队 全部", /已退出全部可退的榜（2 个）[\s\S]*幻想真境剧诗：已完成/)
    check("幻想真境剧诗", [done])
    check("幽境危战", [a])
    check("深境螺旋", [])
  })
}
