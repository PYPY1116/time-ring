// data.js — Data model, persistence, date utilities, fraction formatting, and demo data

export const STORAGE_KEY = 'timering_app_state_v1';

export const DEFAULT_CATEGORIES = [
  { id: 'sleep',    name: '睡眠',     color: '#6B8CAE', icon: 'moon' },
  { id: 'work',     name: '工作',     color: '#D97757', icon: 'briefcase' },
  { id: 'study',    name: '學習',     color: '#7C6BA6', icon: 'book' },
  { id: 'exercise', name: '運動',     color: '#5B9A78', icon: 'activity' },
  { id: 'meal',     name: '飲食',     color: '#D4A359', icon: 'utensils' },
  { id: 'leisure',  name: '休閒',     color: '#C46E85', icon: 'coffee' },
  { id: 'commute',  name: '通勤雜務', color: '#8D949E', icon: 'compass' }
];

export const CATEGORY_COLOR_SWATCHES = [
  '#6B8CAE', '#D97757', '#7C6BA6', '#5B9A78',
  '#D4A359', '#C46E85', '#8D949E', '#4F9DA6',
  '#B87D5C', '#8C9E5E', '#A8647D', '#5D6D7E'
];

export const DEFAULT_SETTINGS = {
  clockMode: '24h',            // '24h' | 'dual12h'
  ratioBase: '24h',            // '24h' | 'logged'
  reminderEnabled: true,
  reminderIntervalMin: 30,     // 15, 30, 45, 60, 90, 120, or custom
  quietStartMin: 23 * 60,      // 23:00
  quietEndMin: 8 * 60,         // 08:00
  soundEnabled: true,
  browserNotifications: false,
  lastCheckInAt: null,         // epoch ms
  nextReminderAt: null         // epoch ms
};

// ---------------- Date Helpers ----------------

export function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

export function dateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function addDays(date, days) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

export function startOfWeek(date) {
  // Monday as start of week
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

export function formatMinutes(min) {
  const clamped = Math.max(0, Math.min(1440, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatTimeInput(min) {
  if (min >= 1440) return '24:00';
  return formatMinutes(min);
}

export function parseTimeInput(str, isEnd = false) {
  if (!str) return isEnd ? 1440 : 0;
  if (str === '24:00') return 1440;
  const [h, m] = str.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  let val = h * 60 + m;
  if (isEnd && val === 0) val = 1440;
  return Math.max(0, Math.min(1440, val));
}

export function formatDuration(min) {
  if (min <= 0) return '0 小時';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h === 0) return `${m} 分鐘`;
  if (m === 0) return `${h} 小時`;
  return `${h} 小時 ${m} 分`;
}

export function formatHoursShort(min) {
  const hrs = min / 60;
  if (hrs === 0) return '0h';
  if (Number.isInteger(hrs)) return `${hrs}h`;
  return `${hrs.toFixed(1)}h`;
}

export function formatWeekdayZh(date) {
  const labels = ['日', '一', '二', '三', '四', '五', '六'];
  return `週${labels[date.getDay()]}`;
}

export function formatDateHeading(key) {
  const d = parseDateKey(key);
  const today = dateKey(new Date());
  const yesterday = dateKey(addDays(new Date(), -1));
  const label = `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日（${formatWeekdayZh(d)}）`;
  if (key === today) return `今天 · ${d.getMonth() + 1}/${d.getDate()} ${formatWeekdayZh(d)}`;
  if (key === yesterday) return `昨天 · ${d.getMonth() + 1}/${d.getDate()} ${formatWeekdayZh(d)}`;
  return label;
}

// ---------------- Fraction Formatting ----------------

/**
 * Computes a clean, intuitive fraction string representing value / total.
 * E.g. 8 / 24 -> "1/3", 6 / 24 -> "1/4", 3 / 24 -> "1/8", 2.5 / 24 -> "≈ 1/10"
 */
export function formatFraction(value, total) {
  if (value <= 0 || total <= 0) return '0';
  const ratio = value / total;
  if (ratio >= 0.995) return '1/1';

  // Prefer exact simple denominators common in time planning
  const preferredDenoms = [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24];
  for (const den of preferredDenoms) {
    const num = Math.round(ratio * den);
    if (num >= 1 && num <= den) {
      if (Math.abs(num / den - ratio) < 0.0025) {
        const g = gcd(num, den);
        return `${num / g}/${den / g}`;
      }
    }
  }

  // Fallback to best clean fraction with denominator <= 12 (or 24)
  let bestNum = 1;
  let bestDen = Math.max(2, Math.round(1 / ratio));
  let bestErr = Math.abs(bestNum / bestDen - ratio);

  for (let den = 2; den <= 24; den++) {
    const num = Math.max(1, Math.round(ratio * den));
    if (num >= den) continue;
    const err = Math.abs(num / den - ratio);
    // Slight preference for smaller denominator
    const score = err + den * 0.0002;
    const bestScore = bestErr + bestDen * 0.0002;
    if (score < bestScore) {
      bestNum = num;
      bestDen = den;
      bestErr = err;
    }
  }

  const g = gcd(bestNum, bestDen);
  const fNum = bestNum / g;
  const fDen = bestDen / g;
  if (bestErr < 0.004) return `${fNum}/${fDen}`;
  return `≈ ${fNum}/${fDen}`;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

// ---------------- Entry Merging / Overlap Resolution ----------------

export function makeId() {
  return 'e_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

/**
 * Inserts/replaces a time interval [startMin, endMin) in a day's entry array,
 * cleanly trimming or splitting any existing overlapping entries so no two blocks overlap.
 */
export function upsertEntryInDay(entries, newEntry) {
  const start = Math.max(0, Math.min(1440, Math.round(newEntry.startMin)));
  const end = Math.max(0, Math.min(1440, Math.round(newEntry.endMin)));
  if (end <= start) return entries;

  const result = [];
  for (const e of entries) {
    if (newEntry.id && e.id === newEntry.id) continue;
    if (e.endMin <= start || e.startMin >= end) {
      result.push({ ...e });
    } else {
      // Trim left side if it extends before new entry
      if (e.startMin < start) {
        result.push({ ...e, id: makeId(), endMin: start });
      }
      // Trim right side if it extends past new entry
      if (e.endMin > end) {
        result.push({ ...e, id: makeId(), startMin: end });
      }
    }
  }

  result.push({
    id: newEntry.id || makeId(),
    categoryId: newEntry.categoryId,
    startMin: start,
    endMin: end,
    note: (newEntry.note || '').trim()
  });

  result.sort((a, b) => a.startMin - b.startMin);
  return mergeAdjacentSameEntries(result);
}

export function mergeAdjacentSameEntries(entries) {
  if (entries.length <= 1) return entries;
  const sorted = [...entries].sort((a, b) => a.startMin - b.startMin);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const curr = sorted[i];
    if (
      prev.categoryId === curr.categoryId &&
      prev.endMin === curr.startMin &&
      (prev.note || '') === (curr.note || '')
    ) {
      prev.endMin = curr.endMin;
    } else {
      out.push(curr);
    }
  }
  return out;
}

/**
 * Splits a range [startMin, endMin) across multiple category IDs (equal or custom weights).
 */
export function buildSplitEntries(startMin, endMin, allocations, note = '') {
  // allocations: [{ categoryId, minutes }]
  const valid = allocations.filter((a) => a.minutes > 0);
  if (valid.length === 0) return [];
  const entries = [];
  let cursor = startMin;
  valid.forEach((item, idx) => {
    const next = idx === valid.length - 1 ? endMin : Math.min(endMin, cursor + Math.round(item.minutes));
    if (next > cursor) {
      entries.push({
        id: makeId(),
        categoryId: item.categoryId,
        startMin: cursor,
        endMin: next,
        note: note.trim()
      });
      cursor = next;
    }
  });
  return entries;
}

export function isMinuteInQuietHours(min, settings) {
  const s = settings.quietStartMin;
  const e = settings.quietEndMin;
  if (s === e) return false;
  if (s < e) {
    return min >= s && min < e;
  }
  // Overnight quiet hours e.g. 23:00 -> 08:00
  return min >= s || min < e;
}

// ---------------- Aggregation Helpers ----------------

export function summarizeEntries(entries, categories) {
  const map = new Map();
  for (const cat of categories) {
    map.set(cat.id, { category: cat, minutes: 0, count: 0 });
  }
  let totalMinutes = 0;
  for (const e of entries) {
    const dur = Math.max(0, e.endMin - e.startMin);
    if (dur <= 0) continue;
    totalMinutes += dur;
    if (!map.has(e.categoryId)) {
      map.set(e.categoryId, {
        category: { id: e.categoryId, name: '其他', color: '#B0AAA0', icon: 'tag' },
        minutes: 0,
        count: 0
      });
    }
    const row = map.get(e.categoryId);
    row.minutes += dur;
    row.count += 1;
  }
  const rows = Array.from(map.values()).sort((a, b) => b.minutes - a.minutes);
  return { rows, totalMinutes };
}

export function collectRangeEntries(entriesByDate, keys) {
  const all = [];
  let activeDays = 0;
  for (const k of keys) {
    const list = entriesByDate[k] || [];
    if (list.length > 0) activeDays += 1;
    all.push(...list);
  }
  return { entries: all, activeDays };
}

// ---------------- Demo Data Generator ----------------

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function generateDemoEntries(daysBack = 150) {
  const today = new Date();
  const data = {};

  for (let offset = daysBack; offset >= 0; offset--) {
    const d = addDays(today, -offset);
    const key = dateKey(d);
    const dow = d.getDay(); // 0=Sun, 6=Sat
    const isWeekend = dow === 0 || dow === 6;
    const rng = seededRand(d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate());

    const jitter = (base, span) => base + Math.round(((rng() * 2 - 1) * span) / 15) * 15;
    const dayEntries = [];
    const push = (categoryId, startMin, endMin, note = '') => {
      const s = Math.max(0, Math.min(1440, Math.round(startMin)));
      const e = Math.max(0, Math.min(1440, Math.round(endMin)));
      if (e > s) dayEntries.push({ id: makeId(), categoryId, startMin: s, endMin: e, note });
    };

    if (offset === 0) {
      // Today: realistic day up to current time (or at least midday if very early)
      const nowMin = today.getHours() * 60 + today.getMinutes();
      const wake = 7 * 60 + 30;
      if (nowMin >= 10 * 60) {
        push('sleep', 0, wake, '熟睡');
        push('meal', wake, 8 * 60 + 15, '早餐與手沖咖啡');
        push('commute', 8 * 60 + 15, 9 * 60, '通勤與晨間準備');
        push('work', 9 * 60, 12 * 60, '產品需求整理與核心開發');
        if (nowMin > 12 * 60) push('meal', 12 * 60, Math.min(nowMin, 13 * 60), '午餐與散步');
        if (nowMin > 13 * 60) push('work', 13 * 60, Math.min(nowMin, 17 * 60 + 30), '介面設計與功能串接');
        if (nowMin > 17 * 60 + 30) push('exercise', 17 * 60 + 30, Math.min(nowMin, 18 * 60 + 30), '慢跑 5 公里');
        if (nowMin > 18 * 60 + 30) push('meal', 18 * 60 + 30, Math.min(nowMin, 19 * 60 + 30), '晚餐');
        if (nowMin > 19 * 60 + 30) push('study', 19 * 60 + 30, Math.min(nowMin, 21 * 60), '閱讀與筆記');
        if (nowMin > 21 * 60) push('leisure', 21 * 60, Math.min(nowMin, 22 * 60 + 45), '追劇放鬆');
        if (nowMin > 22 * 60 + 45) push('sleep', 22 * 60 + 45, Math.min(nowMin, 1440), '就寢');
      } else {
        // Very early morning (e.g., 03:00 AM): give a rich, clear sample day so the ring looks alive right away
        push('sleep', 0, 7 * 60 + 30, '熟睡');
        push('meal', 7 * 60 + 30, 8 * 60 + 15, '早餐與咖啡');
        push('commute', 8 * 60 + 15, 9 * 60, '通勤與晨間準備');
        push('work', 9 * 60, 12 * 60, '產品規劃與介面草圖');
        push('meal', 12 * 60, 13 * 60, '午餐休息');
        push('work', 13 * 60, 17 * 60, '專注開發與測試');
        push('exercise', 17 * 60 + 30, 18 * 60 + 30, '健身與伸展');
        push('meal', 18 * 60 + 30, 19 * 60 + 30, '晚餐');
        push('study', 20 * 60, 21 * 60 + 30, '線上課程與閱讀');
        push('leisure', 21 * 60 + 30, 23 * 60, '音樂與放鬆');
      }
      data[key] = dayEntries;
      continue;
    }

    // Occasionally leave a past day slightly incomplete for realism
    if (offset > 7 && rng() < 0.08) continue;

    if (!isWeekend) {
      const wake = jitter(7 * 60 + 15, 30);
      const workStart = jitter(9 * 60, 15);
      const lunchStart = jitter(12 * 60, 15);
      const lunchEnd = lunchStart + 60;
      const workEnd = jitter(17 * 60 + 30, 45);
      const sleepStart = jitter(23 * 60 + 15, 45);

      push('sleep', 0, wake, '睡眠');
      push('meal', wake, wake + 45, '早餐');
      if (workStart > wake + 45) push('commute', wake + 45, workStart, '通勤');
      push('work', workStart, lunchStart, '上午專注工作');
      push('meal', lunchStart, lunchEnd, '午餐');
      push('work', lunchEnd, workEnd, '下午專案推進');

      let cursor = workEnd;
      if (rng() < 0.6) {
        const exStart = cursor + 30;
        if (exStart > cursor) push('commute', cursor, exStart, '通勤');
        push('exercise', exStart, exStart + 60, rng() < 0.5 ? '慢跑' : '重訓');
        cursor = exStart + 60;
      } else {
        push('commute', cursor, cursor + 45, '通勤返家');
        cursor += 45;
      }

      push('meal', cursor, cursor + 60, '晚餐');
      cursor += 60;

      if (cursor + 90 < sleepStart && rng() < 0.78) {
        const studyDur = jitter(90, 30);
        push('study', cursor, Math.min(sleepStart, cursor + studyDur), rng() < 0.5 ? '閱讀' : '語言學習');
        cursor = Math.min(sleepStart, cursor + studyDur);
      }
      if (cursor < sleepStart) {
        push('leisure', cursor, sleepStart, rng() < 0.5 ? '影集與音樂' : '朋友聊天');
      }
      if (sleepStart < 1440) {
        push('sleep', sleepStart, 1440, '就寢');
      }
    } else {
      const wake = jitter(8 * 60 + 45, 45);
      push('sleep', 0, wake, '睡到自然醒');
      push('meal', wake, wake + 60, '早午餐');
      let cursor = wake + 60;

      if (rng() < 0.65) {
        const exDur = jitter(90, 30);
        push('exercise', cursor + 30, cursor + 30 + exDur, rng() < 0.5 ? '健行' : '瑜珈與伸展');
        cursor = cursor + 30 + exDur;
      } else {
        push('commute', cursor, cursor + 60, '採買與整理家務');
        cursor += 60;
      }

      push('leisure', cursor, cursor + jitter(180, 60), rng() < 0.5 ? '咖啡廳與散步' : '電影 / 聚會');
      cursor += 180;
      const dinner = Math.max(cursor, 18 * 60);
      if (dinner > cursor) push('study', cursor, dinner, '閱讀');
      push('meal', dinner, dinner + 75, '晚餐');
      cursor = dinner + 75;

      const sleepStart = jitter(23 * 60 + 30, 30);
      if (rng() < 0.5 && cursor + 60 < sleepStart) {
        push('study', cursor, cursor + 90, '個人專案學習');
        cursor += 90;
      }
      if (cursor < sleepStart) {
        push('leisure', cursor, sleepStart, '晚間放鬆');
      }
      if (sleepStart < 1440) {
        push('sleep', sleepStart, 1440, '就寢');
      }
    }

    data[key] = mergeAdjacentSameEntries(dayEntries);
  }

  return data;
}

// ---------------- Persistence ----------------

export function createInitialState(withDemo = true) {
  const now = Date.now();
  return {
    version: 1,
    isDemo: withDemo,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    settings: {
      ...DEFAULT_SETTINGS,
      lastCheckInAt: now,
      nextReminderAt: now + DEFAULT_SETTINGS.reminderIntervalMin * 60 * 1000
    },
    entriesByDate: withDemo ? generateDemoEntries(150) : {}
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState(true);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createInitialState(true);
    return {
      version: 1,
      isDemo: Boolean(parsed.isDemo),
      categories: Array.isArray(parsed.categories) && parsed.categories.length
        ? parsed.categories
        : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      entriesByDate: parsed.entriesByDate && typeof parsed.entriesByDate === 'object'
        ? parsed.entriesByDate
        : {}
    };
  } catch {
    return createInitialState(true);
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('無法儲存至 localStorage:', err);
  }
}

export function exportToCSV(state) {
  const catMap = new Map(state.categories.map((c) => [c.id, c.name]));
  const rows = [['日期', '開始時間', '結束時間', '時長(分鐘)', '佔全天比例(%)', '類別', '備註']];
  const dates = Object.keys(state.entriesByDate).sort();
  for (const d of dates) {
    const list = state.entriesByDate[d] || [];
    for (const e of list) {
      const dur = Math.max(0, e.endMin - e.startMin);
      const pct = ((dur / 1440) * 100).toFixed(2);
      const note = (e.note || '').replace(/"/g, '""');
      rows.push([
        d,
        formatTimeInput(e.startMin),
        formatTimeInput(e.endMin),
        String(dur),
        pct,
        catMap.get(e.categoryId) || e.categoryId,
        `"${note}"`
      ]);
    }
  }
  return '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
}
