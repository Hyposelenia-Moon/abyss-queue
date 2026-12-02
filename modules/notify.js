/** 三条定时任务（进度轮询 / 每日周期 / 名单对账）共用这套判断：算「这一轮该做什么」 */
import {
  atOrAfter,
  defaultStatusOf,
  detectCompletions,
  detectReverts,
  isLastDayOfMonth,
  localDayKey,
  QUEUED,
  sameShape,
  snapshot,
  snapshotShape,
  statusOf,
} from "./progress.js"
import {
  abyssCycle,
  attackCycle,
  dramaCycle,
  stygianCycle,
  SHEET_ABYSS,
  SHEET_ATTACK,
  SHEET_DRAMA,
  SHEET_STYGIAN,
} from "../components/cycle.js"

export const TICK_NAME = "队列定时检查"

/** 每日整理的时刻：名单对账有自己的 cron，整理沿用这个内部时刻（到点之后一整天都算数） */
export const TIDY_AT = "05:00"

export const sheetOpenOf = (model, now = new Date()) =>
  defaultStatusOf(model.name, now) === QUEUED || (model.rows ?? []).some(r => statusOf(r.status) === "queued")
export function openPeriodOf(sheet, now = new Date()) {
  if (sheet === SHEET_DRAMA) return `drama:${dramaCycle(now).month}`
  if (sheet === SHEET_ABYSS) return `abyss:${abyssCycle(now).month}`
  if (sheet === SHEET_STYGIAN) return `stygian:${stygianCycle(now).start.getTime()}`
  if (sheet === SHEET_ATTACK) return `attack:${attackCycle(now).lastStart.getTime()}`
  return `static:${sheet}`
}

export const queuedInSheet = model =>
  (model.rows ?? [])
    .filter(r => statusOf(r.status) === "queued")
    .sort((a, b) => a.row - b.row)
    .map(r => ({ row: r.row, seq: String(r.seq ?? "").trim() || String(r.row), nickname: String(r.nickname ?? "").trim() }))
    .filter(r => r.nickname)
const wants = (kind, part) => kind === "all" || kind === part;
const objectOf = value => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

/**
 * 三条 cron 各算各的：progress 只碰 rows / shape / at 与完成/回退，daily 只碰 open / openNotified，
 * roster 只碰名单与整理时刻。返回的 patch 只含这次真的改过的字段，写盘由调用方合并——
 * 这样一条任务算完到写盘之间，别的任务写进来的字段不会被整份 state 盖掉。
 */
export function tickTasks({ prev, models, now = new Date(), cfg = {}, kind = "all" } = {}) {
  const first = !prev;
  const base = prev ? { ...prev } : {};
  const state = { ...base };
  const patch = {};
  const day = localDayKey(now);

  let completions = [];
  let reverts = [];
  if (wants(kind, "progress")) {
    const next = snapshot(models);
    const shape = snapshotShape(models);
    const structureChanged = !sameShape(prev?.shape, shape);
    const done = objectOf(prev?.rows);
    state.rows = next;
    state.shape = shape;
    state.at = now.getTime();
    patch.rows = next;
    patch.shape = shape;
    patch.at = state.at;
    completions = first ? [] : detectCompletions(done, next, structureChanged ? { byNickname: true } : {});
    reverts = first ? [] : detectReverts(done, next, structureChanged ? { byNickname: true } : {});
  }

  const openNow = [];
  let monthly = null;
  if (wants(kind, "daily")) {
    const beforeOpen = objectOf(prev?.open);
    const beforeNotified = objectOf(prev?.openNotified);
    const open = {};
    const openNotified = { ...beforeNotified };
    for (const model of models) {
      const isOpen = sheetOpenOf(model, now);
      open[model.name] = isOpen;
      if (!isOpen) continue;
      const key = openPeriodOf(model.name, now);
      const queue = queuedInSheet(model);
      const notified = Object.hasOwn(beforeNotified, model.name);
      if (first) {
        openNotified[model.name] = key;
        continue;
      }
      if (!notified) {
        if (beforeOpen[model.name] === true) openNotified[model.name] = key;
        else if (queue.length) {
          openNow.push(model.name);
          openNotified[model.name] = key;
        }
        continue;
      }
      if (openNotified[model.name] !== key && queue.length) {
        openNow.push(model.name);
        openNotified[model.name] = key;
      }
    }
    state.open = open;
    state.openNotified = openNotified;
    patch.open = open;
    patch.openNotified = openNotified;

    const beforeDaily = objectOf(prev?.daily);
    const daily = { ...beforeDaily };
    monthly = monthlyTask({ models, now, cfg, daily, day });
    const changed = {};
    for (const [key, value] of Object.entries(daily)) if (beforeDaily[key] !== value) changed[key] = value;
    if (Object.keys(changed).length) {
      state.daily = daily;
      patch.daily = changed;
    }
  }

  let roster = false;
  let tidy = false;
  if (wants(kind, "roster")) {
    const daily = objectOf(prev?.daily);
    roster = atOrAfter(now, TIDY_AT);
    tidy = roster && daily.tidy !== day;
  }

  return { state, patch, ready: !first, openNow, completions, reverts, monthly, roster, tidy };
}

function monthlyTask({ models, now, cfg, daily, day }) {
  if (cfg.monthlyEnable === false) return null
  if (!isLastDayOfMonth(now)) return null
  if (!atOrAfter(now, cfg.monthlyAt || "12:00")) return null
  if (daily.monthly === day) return null
  const sheets = pendingSheets(models)
  if (!sheets.length) return null
  daily.monthly = day
  return { sheets, day }
}

function pendingSheets(models) {
  const out = []
  for (const model of models) {
    const rows = queuedInSheet(model)
    if (rows.length) out.push({ sheet: model.name, rows })
  }
  return out
}

export function readState(readJson) {
  const raw = readJson()
  return raw && typeof raw === "object" ? raw : null
}
