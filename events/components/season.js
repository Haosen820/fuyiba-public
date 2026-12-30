// 2027 赛季预热：版本解析、北京日期状态、本机预约提醒兜底
import { COIN_EDITIONS, UPCOMING_EDITIONS_2027 } from './coin-designs.js';

export const REMINDER_LOCAL_KEY = 'fuyiba_tc_reminders_v1';

export function beijingToday(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch (e) {
    return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function dayMs(ymd) {
  return Date.parse(String(ymd) + 'T00:00:00Z');
}

export function daysBetween(fromYmd, toYmd) {
  const a = dayMs(fromYmd), b = dayMs(toYmd);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function levelTierOf(level) {
  const s = String(level || '');
  if (/1000/.test(s)) return '1000';
  if (/750/.test(s)) return '750';
  if (/500/.test(s)) return '500';
  if (/300/.test(s)) return '300';
  if (/100/.test(s)) return '100';
  return 'other';
}

export function seasonEditions2027() {
  return UPCOMING_EDITIONS_2027.map(id => COIN_EDITIONS[id]).filter(Boolean).map(ed => ({
    ...ed,
    nameCn: ed.nameCn || ed.top,
    levelTier: levelTierOf(ed.tournamentLevel),
    format: ed.format || 'knockout'
  }));
}

// 以北京时间日期比较：未开赛 / 进行中 / 已结束（静态日期即可，不需要实时赛事数据）
export function seasonStatusOf(ed, now = new Date()) {
  const today = beijingToday(now);
  if (today < ed.startDate) {
    const d = daysBetween(today, ed.startDate);
    return { key: 'UPCOMING', daysUntil: d, text: d === 1 ? '明天开赛' : `还有 ${d} 天` };
  }
  if (today <= ed.endDate) {
    const idx = (daysBetween(ed.startDate, today) || 0) + 1;
    return { key: 'LIVE', dayIndex: idx, text: `进行中 · 第 ${idx} 天` };
  }
  return { key: 'DONE', text: '已结束' };
}

export function nextSeasonEdition(now = new Date()) {
  const list = seasonEditions2027();
  return list.find(ed => seasonStatusOf(ed, now).key !== 'DONE') || list[list.length - 1] || null;
}

export function shortDateRange(start, end) {
  const [, sm, sd] = String(start || '').split('-').map(Number);
  const [, em, ed] = String(end || '').split('-').map(Number);
  if (!sm || !sd) return '';
  if (!em || !ed) return `${sm}.${sd}`;
  if (sm === em) return sd === ed ? `${sm}.${sd}` : `${sm}.${sd}–${ed}`;
  return `${sm}.${sd}–${em}.${ed}`;
}

export function getLocalReminders() {
  try {
    const v = JSON.parse(localStorage.getItem(REMINDER_LOCAL_KEY) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch (e) { return []; }
}

export function setLocalReminders(list) {
  try { localStorage.setItem(REMINDER_LOCAL_KEY, JSON.stringify([...new Set(list)])); } catch (e) {}
}
