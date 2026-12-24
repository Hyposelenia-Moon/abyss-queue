import profile from "../../ci/profile.mjs"
import { stygianCycle } from "../../components/cycle.js"
import { MASTER } from "./_helper.mjs"
import { a, b, command, withRows } from "./_table.mjs"

export const meta = { name: "清榜同一轮次不重复执行" }

export default async function ({ peer, framework }) {
  // 危战 10 点换轮。若场景可能跨轮，改用 4 点换轮的深渊，避开权限场景用过的剧诗。
  const now = Date.now()
  const nearReset = stygianCycle(new Date(now)).nextStart.getTime() <= now + profile.e2e.timeouts.scenario
  const [sheet, alias] = nearReset ? ["深境螺旋", "深渊"] : ["幽境危战", "危战"]

  await withRows(framework, { [sheet]: [a] }, async check => {
    await command(peer, MASTER, `#清榜 ${alias}`, new RegExp(`【${sheet}】手动清榜完成：清掉 1 行`))
    check(sheet, [])
  })

  // 只换合成表里的报名，保留首清写入的轮次账本。
  await withRows(framework, { [sheet]: [b] }, async check => {
    await command(peer, MASTER, `#清榜 ${sheet}`, new RegExp(`【${sheet}】这一轮已经清过了.*没有重复清`))
    check(sheet, [b])
  })
}
