import { MEMBER_A } from "./_helper.mjs"
import { a, b, command, withRows } from "./_table.mjs"

export const meta = { name: "本人退队后重复退队不影响下一位" }

export default async function ({ peer, framework }) {
  await withRows(framework, { 深境螺旋: [a, b] }, async check => {
    await command(peer, MEMBER_A, "#退队 深渊", /已退出「深境螺旋」的排队[\s\S]*测试用户甲/)
    check("深境螺旋", [b])
    await command(peer, MEMBER_A, "#退队 螺旋", /没有可退的排队[\s\S]*没在这个榜排队/)
    check("深境螺旋", [b])
  })
}
