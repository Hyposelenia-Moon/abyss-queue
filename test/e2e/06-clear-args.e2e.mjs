import { MASTER, ensureStartTable } from "./_helper.mjs"
import { command } from "./_table.mjs"

export const meta = { name: "主人漏填或填错榜名时提示可选榜单" }

export default async function ({ peer, framework }) {
  ensureStartTable({ framework })
  await command(peer, MASTER, "#清榜", /用法：#清榜 <榜名>.*深境螺旋/)
  await command(peer, MASTER, "#清榜 不存在的榜", /没找到「不存在的榜」。可选：.*幽境危战/)
}
