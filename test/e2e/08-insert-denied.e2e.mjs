import { MEMBER_B } from "./_helper.mjs"
import { a, b, command, withRows } from "./_table.mjs"

export const meta = { name: "普通成员插队被拒且顺序不变" }

export default async function ({ peer, framework }) {
  await withRows(framework, { 深境螺旋: [a, b] }, async check => {
    await command(peer, MEMBER_B, "#插队 深渊", /插不了呢~插插你的~/)
    check("深境螺旋", [a, b])
  })
}
