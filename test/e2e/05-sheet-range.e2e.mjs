import { MEMBER_A, ensureStartTable } from "./_helper.mjs"
import { command } from "./_table.mjs"

export const meta = { name: "越界榜号列出可用榜单" }

export default async function ({ peer, framework }) {
  ensureStartTable({ framework })
  await command(peer, MEMBER_A, "#排队 999", /没找到这个榜.*现有：.*幻想真境剧诗.*幽境危战.*深境螺旋/)
}
