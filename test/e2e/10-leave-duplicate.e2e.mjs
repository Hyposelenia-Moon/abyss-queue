import { MEMBER_B } from "./_helper.mjs"
import { b, command, withRows } from "./_table.mjs"

export const meta = { name: "重名且未绑定时保留两条报名" }

export default async function ({ peer, framework }) {
  await withRows(framework, { 深境螺旋: [b, b] }, async check => {
    await command(peer, MEMBER_B, "#退队 3", /没有可退的排队[\s\S]*没在这个榜排队/)
    check("深境螺旋", [b, b])
  })
}
