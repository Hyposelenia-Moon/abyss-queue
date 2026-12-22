import { MASTER, ensureStartTable } from "./_helper.mjs"
import { command } from "./_table.mjs"

export const meta = { name: "清榜同一轮次不重复执行" }

export default async function ({ peer, framework }) {
  ensureStartTable({ framework })
  await command(peer, MASTER, "#清榜 危战", /【幽境危战】(手动清榜完成|这一轮已经清过了)/)
  await command(peer, MASTER, "#清榜 幽境危战", /【幽境危战】这一轮已经清过了.*没有重复清/)
}
