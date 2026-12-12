/**
 * 清榜安排（`/api/data` 的 `cycles` 字段）必须按北京时间算，且与 `components/cycle.js` 同口径
 *
 * 为什么单独成一套：`cyclePlan()` 曾经自己用 `setHours` / `getFullYear` 这类**本机时区** API
 * 拼日期，而 `components/cycle.js` 早就统一改成「日历字段用东八区偏移」了。两边在东八区下
 * 输出一样，所以本机与 CI 都测不出来——宿主换到别的时区，页面「清榜安排」就整体错位。
 *
 * 这套的做法：**同一份编辑器代码，用两个不同 TZ 各起一次**，比对 `cycles` 完全一致；
 * 再单独把四个榜期的关键字段跟 `components/cycle.js` 逐一对账。
 */
import fs from "node:fs"
import path from "node:path"
import { makeWorkspace, startEditor, TEMPLATE } from "./harness.mjs"
import { shared } from "./plugin.mjs"
import { createChecker } from "../../test/_helper.mjs"

const { check, finish } = createChecker("清榜安排时区")

/** 两个时区各起一次：一个就是北京，一个刻意挑在西半球（夏令时也与东八区差 12/13 小时） */
const ZONES = ["Asia/Shanghai", "America/New_York"]

/**
 * 取一次 `cycles`：起编辑器 → 读 `/api/data` → 停掉
 * @param {string} tz 子进程的 `TZ`
 * @param {object} ws 工作目录（两次共用一个表，读操作不改表）
 */
async function cyclesUnder(tz, ws) {
  const editor = await startEditor({
    label: `cycles-${tz.replace(/[\\/]/g, "-")}`,
    token: "cycles-tz-token",
    signKey: "cycles-tz-sign-key",
    args: ["--file", ws.fixture],
    env: {
      ABYSS_QUEUE_CONFIG: ws.cfg,
      ABYSS_EDITOR_VERSIONS_DIR: ws.file("versions"),
      ABYSS_EDITOR_TEST_PATHS: "1",
      TZ: tz,
    },
  })
  try {
    const out = await editor.request("/api/data")
    if (out.status !== 200 || !Array.isArray(out.json?.cycles))
      throw new Error(`${tz} 读不到 cycles：${out.status} ${JSON.stringify(out.json)?.slice(0, 300)}`)
    return out.json.cycles
  } finally {
    await editor.stop()
  }
}

/** 只取对账要用的四个字段，报错时好读 */
const shape = rows =>
  rows.map(r => ({ sheet: r.sheet, lastClear: r.lastClear, nextClear: r.nextClear, reminder: r.reminder }))

await (async () => {
  if (!fs.existsSync(TEMPLATE)) {
    console.log(`⏭ 缺少空模板（${TEMPLATE}），跳过清榜安排时区套件`)
    process.exit(0)
  }
  const ws = makeWorkspace("cycles-tz")
  let beijing = null
  let newYork = null
  try {
    await check("北京时区下能读到四榜的清榜安排", async () => {
      beijing = await cyclesUnder("Asia/Shanghai", ws)
      if (beijing.length !== 4) throw new Error(`应有 4 个榜期，实际 ${beijing.length}`)
      /* 顺序是页面上写死的：剧诗 → 危战 → 深境螺旋 → 攻炼 */
      const want = ["幻想真境剧诗", "幽境危战", "深境螺旋", "绝境攻炼"]
      const got = beijing.map(r => r.sheet)
      if (JSON.stringify(got) !== JSON.stringify(want))
        throw new Error(`榜单顺序不对：${JSON.stringify(got)}`)
    })

    await check("西半球时区下的清榜安排与北京时间完全一致", async () => {
      newYork = await cyclesUnder("America/New_York", ws)
      const a = JSON.stringify(shape(beijing))
      const b = JSON.stringify(shape(newYork))
      if (a !== b) {
        const diff = shape(beijing)
          .map((row, i) => ({ sheet: row.sheet, beijing: row, newYork: shape(newYork)[i] }))
          .filter(x => JSON.stringify(x.beijing) !== JSON.stringify(x.newYork))
        throw new Error(`两个时区下 cycles 不一致：${JSON.stringify(diff, null, 2)}`)
      }
    })

    await check("四个榜期与 components/cycle.js 的口径逐一对得上", async () => {
      const { abyssCycle, dramaCycle, stygianCycle, attackCycle } = await shared("components/cycle.js")
      /* 用同一时刻复算：编辑器那边是「现在」，这里取读回来的 nextClear 反推不出「现在」，
         所以直接以当前时间为基准，允许跨过清榜点时的极小误差——只比「是不是同一个时刻」。 */
      const at = new Date()
      const iso = d => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null)
      const bySheet = Object.fromEntries(beijing.map(r => [r.sheet, r]))

      const drama = dramaCycle(at)
      if (bySheet["幻想真境剧诗"].reminder !== iso(drama.reminder))
        throw new Error(`剧诗提醒与组件口径不一致：${bySheet["幻想真境剧诗"].reminder} vs ${iso(drama.reminder)}`)

      const attack = attackCycle(at)
      if (bySheet["绝境攻炼"].reminder !== iso(attack.reminder))
        throw new Error(`攻炼提醒与组件口径不一致：${bySheet["绝境攻炼"].reminder} vs ${iso(attack.reminder)}`)

      const stygian = stygianCycle(at)
      const abyss = abyssCycle(at)

      /* 深境螺旋与危战的提醒是「下次清榜前 16 小时」，由 nextClear 推出来，直接核对即可 */
      for (const sheet of ["深境螺旋", "幽境危战"]) {
        const row = bySheet[sheet]
        if (!row.nextClear || !row.reminder) throw new Error(`${sheet} 缺 nextClear 或 reminder`)
        const gap = new Date(row.nextClear).getTime() - new Date(row.reminder).getTime()
        if (gap !== 16 * 60 * 60 * 1000)
          throw new Error(`${sheet} 提醒不在清榜前 16 小时：相差 ${gap / 3600000} 小时`)
      }

      /* 危战的「上次清榜」是**上一轮**的清榜点：本轮还没清完时是上一轮，
         本轮清完之后才是本轮。两种都接受，但必须落在这两个候选之一。 */
      {
        const row = bySheet["幽境危战"]
        const prevRound = stygianCycle(new Date(stygian.start.getTime() - 24 * 60 * 60 * 1000)).clear
        const candidates = [iso(stygian.clear), iso(prevRound)]
        if (!candidates.includes(row.lastClear))
          throw new Error(`危战上次清榜既不是本轮也不是上一轮的清榜点：${row.lastClear}（候选 ${candidates.join(" / ")}）`)
      }

      /* 深境螺旋：上次/下次清榜都必须是某个月的 16 日 04:00（北京），不会出现「未来当上次」 */
      {
        const row = bySheet["深境螺旋"]
        for (const [key, label] of [["lastClear", "上次清榜"], ["nextClear", "下次清榜"]]) {
          const d = new Date(row[key])
          const bj = new Date(d.getTime() + 8 * 60 * 60 * 1000)
          if (bj.getUTCDate() !== 16 || bj.getUTCHours() !== 4)
            throw new Error(`深境螺旋${label}不是某月 16 日 04:00（北京）：${row[key]}`)
        }
        if (!iso(abyss.clear)) throw new Error("深境螺旋的 abyssCycle 没有给出 clear")
      }
    })

    await check("上次清榜永远是已经过去的时刻（深境螺旋不显示未来）", async () => {
      const now = Date.now()
      for (const row of beijing) {
        if (!row.lastClear) continue
        const t = new Date(row.lastClear).getTime()
        if (Number.isNaN(t)) throw new Error(`${row.sheet} 的 lastClear 不是合法时间：${row.lastClear}`)
        if (t > now)
          throw new Error(`${row.sheet} 的 lastClear 在未来（${row.lastClear}），页面会显示「上次清榜」是明天`)
      }
    })

    await check("下次清榜/提醒都在未来", async () => {
      const now = Date.now()
      for (const row of beijing) {
        for (const [key, label] of [["nextClear", "下次清榜"], ["reminder", "提醒"]]) {
          if (!row[key]) continue
          const t = new Date(row[key]).getTime()
          /* 刚过点的那一小段时间里，攻炼的 lastStart/nextStart 以「现在」为界，留 1 天余量 */
          if (t < now - 24 * 60 * 60 * 1000)
            throw new Error(`${row.sheet} 的${label}在过去（${row[key]}）`)
        }
      }
    })
  } finally {
    ws.cleanup()
  }
  await finish()
})()
