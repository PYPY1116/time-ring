// app.js — Main application logic for 時環 TimeRing

import {
  CATEGORY_COLOR_SWATCHES,
  addDays,
  buildSplitEntries,
  collectRangeEntries,
  createInitialState,
  dateKey,
  exportToCSV,
  formatDateHeading,
  formatDuration,
  formatFraction,
  formatHoursShort,
  formatMinutes,
  formatTimeInput,
  formatWeekdayZh,
  isMinuteInQuietHours,
  loadState,
  makeId,
  pad2,
  parseDateKey,
  parseTimeInput,
  saveState,
  startOfWeek,
  summarizeEntries,
  upsertEntryInDay
} from './data.js';

import {
  renderClockView,
  renderDonutChart,
  renderMonthlyCalendar,
  renderStackedBars,
  renderYearlyHeatmap
} from './charts.js';

// ---------------- Global App State ----------------

let state = loadState();
let activeTab = 'today';
let selectedDateKey = dateKey(new Date());
let highlightCategoryId = null;

// Stats state
let statsRange = 'week'; // 'week' | 'month' | 'year'
let statsAnchor = new Date();
let yearHeatmapFilterId = '';

// Modal temporary state
let checkinSelectedCatIds = [];
let checkinCustomMinutes = {};
let entryModalDateKey = selectedDateKey;
let editingEntryId = null;
let entrySelectedCatIds = [];
let entryCustomMinutes = {};
let editingCategoryId = null;
let categorySelectedColor = CATEGORY_COLOR_SWATCHES[0];

// Reminder loop state
let reminderTimerId = null;
let reminderModalOpen = false;
let clockMinuteKey = Math.floor(Date.now() / 60000);
let deferredInstallPrompt = null;
let installBannerDismissed = false;

// ---------------- DOM Utility Helpers ----------------

const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const container = $('toastContainer');
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = msg;
  container.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity 0.2s ease';
    setTimeout(() => node.remove(), 220);
  }, duration);
}

function playChime() {
  if (!state.settings.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25]; // Gentle C5 -> E5 interval
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.48);
    });
  } catch {
    // Ignore audio context restriction errors
  }
}

function sendBrowserNotification(title, body) {
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, {
      body,
      icon: './icon.svg',
      badge: './icon.svg',
      tag: 'timering-checkin'
    });
    n.onclick = () => {
      window.focus();
      openCheckinModal();
      n.close();
    };
  } catch {
    // Fallback handled by in-app modal
  }
}

function persist() {
  saveState(state);
}

// ---------------- Navigation ----------------

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('is-active', sec.id === `view-${tab}`);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === tab);
  });

  if (tab === 'today') renderToday();
  if (tab === 'stats') renderStats();
  if (tab === 'settings') renderSettings();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function jumpToDay(key) {
  selectedDateKey = key;
  highlightCategoryId = null;
  switchTab('today');
}

// ---------------- TODAY VIEW ----------------

function getEntriesForDate(key) {
  return state.entriesByDate[key] || [];
}

function renderToday() {
  const entries = getEntriesForDate(selectedDateKey);
  const todayStr = dateKey(new Date());
  const isToday = selectedDateKey === todayStr;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  $('todayDateHeading').textContent = formatDateHeading(selectedDateKey);
  $('goTodayBtn').hidden = isToday;

  // Sync segmented switches
  document.querySelectorAll('[data-clock-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.clockMode === state.settings.clockMode);
  });
  document.querySelectorAll('[data-ratio-base]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.ratioBase === state.settings.ratioBase);
  });

  // Render interactive clock (24h single or dual 12h)
  const hoverChip = $('clockHoverChip');
  hoverChip.hidden = true;

  renderClockView($('clockContainer'), {
    mode: state.settings.clockMode,
    entries,
    categories: state.categories,
    highlightCategoryId,
    intervalMin: state.settings.reminderIntervalMin,
    isToday,
    nowMin,
    onSelectEntry: (entry) => openEntryModal({ dateKeyStr: selectedDateKey, entry }),
    onSelectRange: (startMin, endMin) => openEntryModal({ dateKeyStr: selectedDateKey, startMin, endMin }),
    onHoverInfo: (info) => {
      if (!info) {
        hoverChip.hidden = true;
        return;
      }
      hoverChip.hidden = false;
      hoverChip.textContent = `${info.cat.name} · ${formatTimeInput(info.entry.startMin)}–${formatTimeInput(info.entry.endMin)} (${info.frac})`;
    }
  });

  // Quick category filter bar below clock
  const legendBar = $('quickCategoryBar');
  legendBar.innerHTML = '';
  state.categories.forEach((cat) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `legend-pill ${highlightCategoryId === cat.id ? 'is-active' : ''}`;
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.backgroundColor = cat.color;
    const text = document.createElement('span');
    text.textContent = cat.name;
    pill.appendChild(dot);
    pill.appendChild(text);
    pill.addEventListener('click', () => {
      highlightCategoryId = highlightCategoryId === cat.id ? null : cat.id;
      renderToday();
    });
    legendBar.appendChild(pill);
  });

  // Summary & proportion breakdown
  const { rows, totalMinutes } = summarizeEntries(entries, state.categories);
  const unloggedMin = Math.max(0, 1440 - totalMinutes);
  const baseMin = state.settings.ratioBase === '24h' ? 1440 : Math.max(1, totalMinutes);

  $('todaySummarySub').textContent =
    state.settings.ratioBase === '24h'
      ? `已記錄 ${formatDuration(totalMinutes)}（以全天 24 小時計算）`
      : `已記錄 ${formatDuration(totalMinutes)}（僅計算已紀錄時段）`;

  renderBreakdownList($('todayBreakdownList'), rows, baseMin, {
    interactive: true,
    activeCategoryId: highlightCategoryId,
    onToggle: (catId) => {
      highlightCategoryId = highlightCategoryId === catId ? null : catId;
      renderToday();
    }
  });

  const unloggedRow = $('unloggedRow');
  unloggedRow.innerHTML = '';
  const uLeft = document.createElement('span');
  uLeft.textContent = unloggedMin > 0 ? `未記錄時間：${formatDuration(unloggedMin)}` : '太棒了！全天 24 小時已完整記錄';
  const uRight = document.createElement('span');
  uRight.className = 'tabular';
  uRight.textContent = unloggedMin > 0
    ? `${((unloggedMin / 1440) * 100).toFixed(1)}% · ${formatFraction(unloggedMin, 1440)}`
    : '100% · 1/1';
  unloggedRow.appendChild(uLeft);
  unloggedRow.appendChild(uRight);

  // Timeline list
  renderTimeline(entries);
}

function renderBreakdownList(container, rows, baseMinutes, options = {}) {
  container.innerHTML = '';
  const nonZero = rows.filter((r) => r.minutes > 0);
  if (nonZero.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '目前尚無時間紀錄，點擊圓盤或「＋ 補記時段」開始吧。';
    container.appendChild(empty);
    return;
  }

  for (const row of nonZero) {
    const pct = baseMinutes > 0 ? (row.minutes / baseMinutes) * 100 : 0;
    const frac = formatFraction(row.minutes, baseMinutes);

    const item = document.createElement('div');
    item.className = `breakdown-row ${options.activeCategoryId === row.category.id ? 'is-active' : ''}`;

    const dot = document.createElement('span');
    dot.className = 'breakdown-dot';
    dot.style.backgroundColor = row.category.color;

    const mid = document.createElement('div');
    mid.className = 'breakdown-mid';

    const top = document.createElement('div');
    top.className = 'breakdown-top';

    const name = document.createElement('span');
    name.className = 'breakdown-name';
    name.textContent = row.category.name;

    const hrs = document.createElement('span');
    hrs.className = 'breakdown-hours';
    hrs.textContent = options.showDaysEquivalent
      ? `${formatHoursShort(row.minutes)}（約 ${(row.minutes / 1440).toFixed(1)} 天）`
      : formatDuration(row.minutes);

    top.appendChild(name);
    top.appendChild(hrs);

    const track = document.createElement('div');
    track.className = 'progress-track';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${Math.min(100, Math.max(2, pct)).toFixed(1)}%`;
    fill.style.backgroundColor = row.category.color;
    track.appendChild(fill);

    mid.appendChild(top);
    mid.appendChild(track);

    const metrics = document.createElement('div');
    metrics.className = 'breakdown-metrics';

    const pctEl = document.createElement('span');
    pctEl.className = 'metric-pct';
    pctEl.textContent = `${pct.toFixed(1)}%`;

    const fracEl = document.createElement('span');
    fracEl.className = 'metric-frac';
    fracEl.textContent = `佔 ${frac}`;

    metrics.appendChild(pctEl);
    metrics.appendChild(fracEl);

    item.appendChild(dot);
    item.appendChild(mid);
    item.appendChild(metrics);

    if (options.interactive && options.onToggle) {
      item.addEventListener('click', () => options.onToggle(row.category.id));
    }

    container.appendChild(item);
  }
}

function renderTimeline(entries) {
  const container = $('todayTimelineList');
  container.innerHTML = '';
  const catMap = new Map(state.categories.map((c) => [c.id, c]));
  const filtered = highlightCategoryId
    ? entries.filter((e) => e.categoryId === highlightCategoryId)
    : entries;

  $('timelineSubtitle').textContent = highlightCategoryId
    ? `篩選顯示 ${filtered.length} / ${entries.length} 筆紀錄`
    : `共 ${entries.length} 筆紀錄`;

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = entries.length === 0
      ? '今天還沒有紀錄，點擊圓盤上任意位置或上方「回顧」新增第一筆行程。'
      : '此類別在這一天沒有紀錄。';
    container.appendChild(empty);
    return;
  }

  const sorted = [...filtered].sort((a, b) => a.startMin - b.startMin);
  for (const entry of sorted) {
    const cat = catMap.get(entry.categoryId) || { name: '其他', color: '#B0AAA0' };
    const dur = entry.endMin - entry.startMin;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'timeline-item';

    const time = document.createElement('span');
    time.className = 'tl-time';
    time.textContent = `${formatTimeInput(entry.startMin)} – ${formatTimeInput(entry.endMin)}`;

    const bar = document.createElement('span');
    bar.className = 'tl-bar';
    bar.style.backgroundColor = cat.color;

    const body = document.createElement('div');
    body.className = 'tl-body';
    const catEl = document.createElement('div');
    catEl.className = 'tl-cat';
    catEl.textContent = cat.name;
    body.appendChild(catEl);
    if (entry.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'tl-note';
      noteEl.textContent = entry.note;
      body.appendChild(noteEl);
    }

    const durWrap = document.createElement('div');
    durWrap.className = 'tl-dur';
    const durText = document.createElement('span');
    durText.textContent = formatHoursShort(dur);
    const fracText = document.createElement('span');
    fracText.className = 'tl-frac';
    fracText.textContent = formatFraction(dur, 1440);
    durWrap.appendChild(durText);
    durWrap.appendChild(fracText);

    btn.appendChild(time);
    btn.appendChild(bar);
    btn.appendChild(body);
    btn.appendChild(durWrap);
    btn.addEventListener('click', () => openEntryModal({ dateKeyStr: selectedDateKey, entry }));

    container.appendChild(btn);
  }
}

// ---------------- STATS VIEW ----------------

function renderStats() {
  document.querySelectorAll('[data-stats-range]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.statsRange === statsRange);
  });

  if (statsRange === 'week') renderWeeklyStats();
  if (statsRange === 'month') renderMonthlyStats();
  if (statsRange === 'year') renderYearlyStats();
}

function renderKpiCards(items) {
  const grid = $('statsKpiGrid');
  grid.innerHTML = '';
  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    const lbl = document.createElement('div');
    lbl.className = 'kpi-label';
    lbl.textContent = item.label;
    const val = document.createElement('div');
    val.className = 'kpi-value';
    val.textContent = item.value;
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = item.sub;
    card.appendChild(lbl);
    card.appendChild(val);
    card.appendChild(sub);
    grid.appendChild(card);
  }
}

function renderWeeklyStats() {
  const ws = startOfWeek(statsAnchor);
  const keys = Array.from({ length: 7 }, (_, i) => dateKey(addDays(ws, i)));
  const we = addDays(ws, 6);
  const todayStr = dateKey(new Date());

  $('statsHeading').textContent = `${ws.getMonth() + 1}/${ws.getDate()} – ${we.getMonth() + 1}/${we.getDate()} 週統計`;
  $('statsChartTitle').textContent = '每日 24 小時堆疊分佈';
  $('statsChartSub').textContent = '點擊任一天長條，即可跳轉至該日圓盤檢視';
  $('statsFilterWrap').hidden = true;
  $('statsSecondaryWrap').hidden = true;

  const { entries, activeDays } = collectRangeEntries(state.entriesByDate, keys);
  const { rows, totalMinutes } = summarizeEntries(entries, state.categories);
  const weekCapacity = 7 * 1440;
  const topCat = rows.find((r) => r.minutes > 0);
  const avgLogged = activeDays > 0 ? totalMinutes / activeDays : 0;

  renderKpiCards([
    { label: '本週總紀錄', value: formatHoursShort(totalMinutes), sub: `共 168h · 完成 ${((totalMinutes / weekCapacity) * 100).toFixed(0)}%` },
    { label: '日均紀錄時長', value: formatHoursShort(avgLogged), sub: `有紀錄天數 ${activeDays} / 7 天` },
    { label: '佔比最高類別', value: topCat ? topCat.category.name : '—', sub: topCat ? `${formatHoursShort(topCat.minutes)} · ${formatFraction(topCat.minutes, weekCapacity)}` : '尚無資料' },
    { label: '平均睡眠時數', value: formatAvgCategory(entries, 'sleep', activeDays), sub: '以有紀錄天數計算' }
  ]);

  const columns = keys.map((k, i) => {
    const d = parseDateKey(k);
    const dayEntries = getEntriesForDate(k);
    const daySummary = summarizeEntries(dayEntries, state.categories);
    return {
      label: `${formatWeekdayZh(d).replace('週', '')} ${d.getDate()}`,
      title: `${d.getMonth() + 1}/${d.getDate()} ${formatWeekdayZh(d)}`,
      isCurrent: k === todayStr,
      payload: k,
      segments: daySummary.rows
        .filter((r) => r.minutes > 0)
        .map((r) => ({ name: r.category.name, color: r.category.color, minutes: r.minutes }))
    };
  });

  renderStackedBars($('statsPrimaryChart'), columns, state.categories, {
    maxValue: 1440,
    yLabels: ['0h', '6h', '12h', '18h', '24h'],
    height: 255,
    onColumnClick: jumpToDay
  });

  const denom = state.settings.ratioBase === '24h' ? weekCapacity : Math.max(1, totalMinutes);
  $('statsBreakdownSub').textContent = state.settings.ratioBase === '24h'
    ? '以整週 168 小時為分母計算佔比'
    : '以本週已記錄總時數計算佔比';
  renderDonutChart($('statsDonutChart'), rows, totalMinutes, weekCapacity, '本週總計');
  renderBreakdownList($('statsBreakdownList'), rows, denom);
}

function renderMonthlyStats() {
  const year = statsAnchor.getFullYear();
  const monthIdx = statsAnchor.getMonth();
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const keys = Array.from({ length: daysInMonth }, (_, i) => dateKey(new Date(year, monthIdx, i + 1)));

  $('statsHeading').textContent = `${year} 年 ${monthIdx + 1} 月統計`;
  $('statsChartTitle').textContent = '每日迷你 24h 時鐘月曆';
  $('statsChartSub').textContent = '每一格都是一天的小型 24 小時圓盤，點擊日期查看明細';
  $('statsFilterWrap').hidden = true;
  $('statsSecondaryWrap').hidden = true;

  const { entries, activeDays } = collectRangeEntries(state.entriesByDate, keys);
  const { rows, totalMinutes } = summarizeEntries(entries, state.categories);
  const monthCapacity = daysInMonth * 1440;
  const topCat = rows.find((r) => r.minutes > 0);
  const avgLogged = activeDays > 0 ? totalMinutes / activeDays : 0;

  renderKpiCards([
    { label: '本月總紀錄', value: formatHoursShort(totalMinutes), sub: `約 ${(totalMinutes / 1440).toFixed(1)} 天` },
    { label: '紀錄覆蓋率', value: `${Math.round((activeDays / daysInMonth) * 100)}%`, sub: `有紀錄 ${activeDays} / ${daysInMonth} 天` },
    { label: '日均紀錄時長', value: formatHoursShort(avgLogged), sub: `佔一天 ${formatFraction(avgLogged, 1440)}` },
    { label: '佔比最高類別', value: topCat ? topCat.category.name : '—', sub: topCat ? `${((topCat.minutes / Math.max(1, totalMinutes)) * 100).toFixed(1)}%` : '尚無資料' }
  ]);

  renderMonthlyCalendar($('statsPrimaryChart'), year, monthIdx, state.entriesByDate, state.categories, jumpToDay);

  const denom = state.settings.ratioBase === '24h' ? monthCapacity : Math.max(1, totalMinutes);
  $('statsBreakdownSub').textContent = state.settings.ratioBase === '24h'
    ? `以全月 ${daysInMonth * 24} 小時計算比例`
    : '以本月已記錄總時數計算比例';
  renderDonutChart($('statsDonutChart'), rows, totalMinutes, monthCapacity, `${monthIdx + 1}月總計`);
  renderBreakdownList($('statsBreakdownList'), rows, denom, { showDaysEquivalent: true });
}

function renderYearlyStats() {
  const year = statsAnchor.getFullYear();
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInYear = isLeap ? 366 : 365;
  const allKeys = [];
  for (let m = 0; m < 12; m++) {
    const dim = new Date(year, m + 1, 0).getDate();
    for (let d = 1; d <= dim; d++) allKeys.push(dateKey(new Date(year, m, d)));
  }

  $('statsHeading').textContent = `${year} 年度統計`;
  $('statsChartTitle').textContent = '各月日均時間分配（小時 / 天）';
  $('statsChartSub').textContent = '點擊任一月份可切換至該月迷你時鐘月曆';
  $('statsFilterWrap').hidden = false;
  $('statsSecondaryWrap').hidden = false;

  // Populate heatmap filter dropdown
  const select = $('yearHeatmapFilter');
  select.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = '顯示：全部紀錄時數';
  select.appendChild(allOpt);
  state.categories.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = `篩選：${cat.name}`;
    if (cat.id === yearHeatmapFilterId) opt.selected = true;
    select.appendChild(opt);
  });

  const { entries, activeDays } = collectRangeEntries(state.entriesByDate, allKeys);
  const { rows, totalMinutes } = summarizeEntries(entries, state.categories);
  const yearCapacity = activeDays > 0 ? activeDays * 1440 : daysInYear * 1440;
  const topCat = rows.find((r) => r.minutes > 0);
  const workMinutes = entries.filter((e) => e.categoryId === 'work').reduce((s, e) => s + (e.endMin - e.startMin), 0);

  renderKpiCards([
    { label: '年度累積紀錄', value: formatHoursShort(totalMinutes), sub: `約 ${(totalMinutes / 1440).toFixed(1)} 天` },
    { label: '已記錄天數', value: `${activeDays} 天`, sub: `全年 ${daysInYear} 天` },
    { label: '佔比最高類別', value: topCat ? topCat.category.name : '—', sub: topCat ? `${((topCat.minutes / Math.max(1, totalMinutes)) * 100).toFixed(1)}% · ${formatFraction(topCat.minutes, Math.max(1, totalMinutes))}` : '尚無資料' },
    { label: '年度工作累積', value: formatHoursShort(workMinutes), sub: `約 ${(workMinutes / 1440).toFixed(1)} 天` }
  ]);

  const currentMonth = new Date().getFullYear() === year ? new Date().getMonth() : -1;
  const monthColumns = Array.from({ length: 12 }, (_, m) => {
    const dim = new Date(year, m + 1, 0).getDate();
    const mKeys = Array.from({ length: dim }, (_, d) => dateKey(new Date(year, m, d + 1)));
    const { entries: mEntries, activeDays: mActive } = collectRangeEntries(state.entriesByDate, mKeys);
    const mSummary = summarizeEntries(mEntries, state.categories);
    const divisor = Math.max(1, mActive);
    return {
      label: `${m + 1}月`,
      title: `${year} 年 ${m + 1} 月（日均）`,
      isCurrent: m === currentMonth,
      payload: m,
      segments: mSummary.rows
        .filter((r) => r.minutes > 0)
        .map((r) => ({
          name: r.category.name,
          color: r.category.color,
          minutes: Math.round(r.minutes / divisor)
        }))
    };
  });

  renderStackedBars($('statsPrimaryChart'), monthColumns, state.categories, {
    maxValue: 1440,
    yLabels: ['0h', '6h', '12h', '18h', '24h'],
    height: 240,
    onColumnClick: (monthIndex) => {
      statsAnchor = new Date(year, monthIndex, 1);
      statsRange = 'month';
      renderStats();
    }
  });

  renderYearlyHeatmap($('statsHeatmapChart'), year, state.entriesByDate, state.categories, yearHeatmapFilterId, jumpToDay);

  const denom = Math.max(1, totalMinutes);
  $('statsBreakdownSub').textContent = '以年度已記錄總時數計算比例與等效天數';
  renderDonutChart(
    $('statsDonutChart'),
    rows,
    totalMinutes,
    denom,
    `${year}年總計`,
    `${activeDays} / ${daysInYear} 天`
  );
  renderBreakdownList($('statsBreakdownList'), rows, denom, { showDaysEquivalent: true });
}

function formatAvgCategory(entries, catId, activeDays) {
  if (activeDays <= 0) return '—';
  const sum = entries.filter((e) => e.categoryId === catId).reduce((s, e) => s + (e.endMin - e.startMin), 0);
  return formatHoursShort(sum / activeDays);
}

// ---------------- SETTINGS VIEW ----------------

function renderSettings() {
  $('settingReminderEnabled').checked = state.settings.reminderEnabled;
  $('settingSoundEnabled').checked = state.settings.soundEnabled;
  $('settingQuietStart').value = formatMinutes(state.settings.quietStartMin);
  $('settingQuietEnd').value = formatMinutes(state.settings.quietEndMin);
  $('customIntervalInput').value = String(state.settings.reminderIntervalMin);

  document.querySelectorAll('#intervalChipGroup [data-interval]').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.interval) === state.settings.reminderIntervalMin);
  });

  // Notification status
  const notifBtn = $('enableNotifBtn');
  const notifDesc = $('notifStatusDesc');
  if (!('Notification' in window)) {
    notifBtn.disabled = true;
    notifBtn.textContent = '不支援';
    notifDesc.textContent = '目前瀏覽器不支援系統通知，仍會使用視窗提醒';
  } else if (Notification.permission === 'granted') {
    notifBtn.textContent = '已開啟 ✓';
    notifBtn.disabled = true;
    notifDesc.textContent = '定時回顧時會同步發送系統通知';
  } else if (Notification.permission === 'denied') {
    notifBtn.textContent = '已被封鎖';
    notifBtn.disabled = true;
    notifDesc.textContent = '請至瀏覽器網址列設定中允許通知權限';
  } else {
    notifBtn.textContent = '開啟通知';
    notifBtn.disabled = false;
    notifDesc.textContent = '開啟後，即使切換分頁也能收到系統通知';
  }

  // Categories list
  const list = $('categoriesManageList');
  list.innerHTML = '';
  state.categories.forEach((cat) => {
    const row = document.createElement('div');
    row.className = 'cat-manage-row';

    const left = document.createElement('div');
    left.className = 'cat-manage-left';
    const badge = document.createElement('span');
    badge.className = 'cat-color-badge';
    badge.style.backgroundColor = cat.color;
    const name = document.createElement('span');
    name.textContent = cat.name;
    left.appendChild(badge);
    left.appendChild(name);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'ghost-btn is-small';
    editBtn.textContent = '編輯';
    editBtn.addEventListener('click', () => openCategoryModal(cat));

    row.appendChild(left);
    row.appendChild(editBtn);
    list.appendChild(row);
  });
}

// ---------------- MODALS: CHECK-IN REMINDER ----------------

function computeEqualSplit(totalMin, selectedIds) {
  const out = {};
  if (selectedIds.length === 0) return out;
  const base = Math.floor(totalMin / selectedIds.length);
  let rem = totalMin - base * selectedIds.length;
  selectedIds.forEach((id) => {
    out[id] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  });
  return out;
}

function renderCategoryPicker(gridEl, splitWrapEl, selectedIds, customMinutesMap, totalMin, onChange) {
  gridEl.innerHTML = '';
  state.categories.forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isSel = selectedIds.includes(cat.id);
    btn.className = `cat-pick-btn ${isSel ? 'is-selected' : ''}`;
    btn.style.setProperty('--cat-color', cat.color);
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.backgroundColor = cat.color;
    const label = document.createElement('span');
    label.textContent = cat.name;
    btn.appendChild(dot);
    btn.appendChild(label);

    btn.addEventListener('click', () => {
      let next;
      if (isSel) {
        next = selectedIds.filter((id) => id !== cat.id);
      } else {
        next = [...selectedIds, cat.id];
      }
      const equal = computeEqualSplit(Math.max(1, totalMin), next);
      onChange(next, equal);
    });
    gridEl.appendChild(btn);
  });

  if (selectedIds.length <= 1) {
    splitWrapEl.hidden = true;
    splitWrapEl.innerHTML = '';
    return;
  }

  splitWrapEl.hidden = false;
  splitWrapEl.innerHTML = '';
  const hint = document.createElement('div');
  hint.className = 'hint-text';
  hint.textContent = `已選 ${selectedIds.length} 項，可調整各別分鐘數（目前總時長 ${Math.max(0, totalMin)} 分）：`;
  splitWrapEl.appendChild(hint);

  const catMap = new Map(state.categories.map((c) => [c.id, c]));
  selectedIds.forEach((id) => {
    const cat = catMap.get(id);
    if (!cat) return;
    const row = document.createElement('div');
    row.className = 'split-alloc-row';

    const left = document.createElement('div');
    left.className = 'split-alloc-left';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.backgroundColor = cat.color;
    const nm = document.createElement('span');
    nm.textContent = cat.name;
    left.appendChild(dot);
    left.appendChild(nm);

    const right = document.createElement('div');
    right.className = 'split-alloc-right';
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'split-min-input';
    input.min = '1';
    input.max = '1440';
    input.value = String(customMinutesMap[id] ?? 0);
    input.addEventListener('change', () => {
      customMinutesMap[id] = Math.max(0, Number(input.value) || 0);
    });
    const unit = document.createElement('span');
    unit.className = 'hint-text';
    unit.textContent = '分鐘';
    right.appendChild(input);
    right.appendChild(unit);

    row.appendChild(left);
    row.appendChild(right);
    splitWrapEl.appendChild(row);
  });
}

function openCheckinModal(fromTimer = false) {
  reminderModalOpen = true;
  const now = new Date();
  const interval = state.settings.reminderIntervalMin;
  const endMin = Math.max(interval, now.getHours() * 60 + now.getMinutes());
  const startMin = Math.max(0, endMin - interval);

  $('checkinStartInput').value = formatMinutes(startMin);
  $('checkinEndInput').value = formatMinutes(Math.min(1440, endMin));
  $('checkinNoteInput').value = '';
  checkinSelectedCatIds = [];
  checkinCustomMinutes = {};
  updateCheckinPicker();

  $('checkinModal').hidden = false;
  if (fromTimer) {
    playChime();
    sendBrowserNotification(
      '時環 TimeRing · 時間回顧',
      `過去 ${interval} 分鐘（${formatMinutes(startMin)}–${formatMinutes(endMin)}）你完成了哪些事情呢？`
    );
  }
}

function updateCheckinPicker() {
  const s = parseTimeInput($('checkinStartInput').value, false);
  const e = parseTimeInput($('checkinEndInput').value, true);
  const dur = Math.max(0, e - s);
  $('checkinDurLabel').textContent = dur > 0 ? formatDuration(dur) : '請確認時間';

  renderCategoryPicker(
    $('checkinCategoryGrid'),
    $('checkinSplitWrap'),
    checkinSelectedCatIds,
    checkinCustomMinutes,
    dur,
    (nextIds, nextMap) => {
      checkinSelectedCatIds = nextIds;
      checkinCustomMinutes = nextMap;
      updateCheckinPicker();
    }
  );
}

function saveCheckin() {
  const s = parseTimeInput($('checkinStartInput').value, false);
  const e = parseTimeInput($('checkinEndInput').value, true);
  if (e <= s) {
    showToast('結束時間必須晚於開始時間');
    return;
  }
  if (checkinSelectedCatIds.length === 0) {
    showToast('請至少選擇一個活動類別');
    return;
  }
  const note = $('checkinNoteInput').value.trim();
  const todayStr = dateKey(new Date());
  let dayEntries = [...getEntriesForDate(todayStr)];

  if (checkinSelectedCatIds.length === 1) {
    dayEntries = upsertEntryInDay(dayEntries, {
      categoryId: checkinSelectedCatIds[0],
      startMin: s,
      endMin: e,
      note
    });
  } else {
    const allocations = checkinSelectedCatIds.map((id) => ({
      categoryId: id,
      minutes: checkinCustomMinutes[id] || Math.round((e - s) / checkinSelectedCatIds.length)
    }));
    const blocks = buildSplitEntries(s, e, allocations, note);
    for (const blk of blocks) {
      dayEntries = upsertEntryInDay(dayEntries, blk);
    }
  }

  state.entriesByDate[todayStr] = dayEntries;
  scheduleNextReminder();
  persist();
  closeModal('checkinModal');
  reminderModalOpen = false;
  if (activeTab === 'today') renderToday();
  if (activeTab === 'stats') renderStats();
  showToast(`已記錄 ${formatDuration(e - s)}，下次提醒將於 ${state.settings.reminderIntervalMin} 分鐘後`);
}

// ---------------- MODALS: ADD / EDIT ENTRY ----------------

function openEntryModal({ dateKeyStr, entry = null, startMin = null, endMin = null }) {
  entryModalDateKey = dateKeyStr;
  editingEntryId = entry ? entry.id : null;

  $('entryModalDateLabel').textContent = formatDateHeading(dateKeyStr);
  $('entryModalTitle').textContent = entry ? '編輯時段紀錄' : '新增時段紀錄';
  $('deleteEntryBtn').hidden = !entry;

  let s = 9 * 60;
  let e = 10 * 60;
  if (entry) {
    s = entry.startMin;
    e = entry.endMin;
    entrySelectedCatIds = [entry.categoryId];
    entryCustomMinutes = { [entry.categoryId]: e - s };
    $('entryNoteInput').value = entry.note || '';
  } else {
    if (startMin !== null && endMin !== null) {
      s = startMin;
      e = endMin;
    } else {
      const now = new Date();
      const cur = Math.floor((now.getHours() * 60 + now.getMinutes()) / 15) * 15;
      s = Math.max(0, cur - 60);
      e = Math.min(1440, cur > 0 ? cur : 60);
    }
    const defaultCat = state.categories[1] || state.categories[0];
    entrySelectedCatIds = defaultCat ? [defaultCat.id] : [];
    entryCustomMinutes = defaultCat ? { [defaultCat.id]: e - s } : {};
    $('entryNoteInput').value = '';
  }

  $('entryStartInput').value = formatTimeInput(s);
  $('entryEndInput').value = formatTimeInput(e);
  updateEntryPicker();
  $('entryModal').hidden = false;
}

function updateEntryPicker() {
  const s = parseTimeInput($('entryStartInput').value, false);
  const e = parseTimeInput($('entryEndInput').value, true);
  const dur = Math.max(0, e - s);
  $('entryDurLabel').textContent = dur > 0 ? formatDuration(dur) : '請確認時間';

  renderCategoryPicker(
    $('entryCategoryGrid'),
    $('entrySplitWrap'),
    entrySelectedCatIds,
    entryCustomMinutes,
    dur,
    (nextIds, nextMap) => {
      entrySelectedCatIds = nextIds;
      entryCustomMinutes = nextMap;
      updateEntryPicker();
    }
  );
}

function saveEntry() {
  const s = parseTimeInput($('entryStartInput').value, false);
  const e = parseTimeInput($('entryEndInput').value, true);
  if (e <= s) {
    showToast('結束時間必須晚於開始時間');
    return;
  }
  if (entrySelectedCatIds.length === 0) {
    showToast('請至少選擇一個活動類別');
    return;
  }
  const note = $('entryNoteInput').value.trim();
  let list = [...getEntriesForDate(entryModalDateKey)];

  // Remove original entry when editing (especially if splitting into multiple blocks)
  if (editingEntryId) {
    list = list.filter((item) => item.id !== editingEntryId);
  }

  if (entrySelectedCatIds.length === 1) {
    list = upsertEntryInDay(list, {
      categoryId: entrySelectedCatIds[0],
      startMin: s,
      endMin: e,
      note
    });
  } else {
    const allocations = entrySelectedCatIds.map((id) => ({
      categoryId: id,
      minutes: entryCustomMinutes[id] || Math.round((e - s) / entrySelectedCatIds.length)
    }));
    const blocks = buildSplitEntries(s, e, allocations, note);
    for (const blk of blocks) {
      list = upsertEntryInDay(list, blk);
    }
  }

  state.entriesByDate[entryModalDateKey] = list;
  persist();
  closeModal('entryModal');
  if (activeTab === 'today') renderToday();
  if (activeTab === 'stats') renderStats();
  showToast(editingEntryId ? '已更新這筆紀錄' : '已新增時段紀錄');
}

function deleteEntry() {
  if (!editingEntryId) return;
  const list = getEntriesForDate(entryModalDateKey).filter((item) => item.id !== editingEntryId);
  state.entriesByDate[entryModalDateKey] = list;
  persist();
  closeModal('entryModal');
  if (activeTab === 'today') renderToday();
  if (activeTab === 'stats') renderStats();
  showToast('已刪除這筆紀錄');
}

// ---------------- MODALS: CATEGORY ----------------

function openCategoryModal(cat = null) {
  editingCategoryId = cat ? cat.id : null;
  $('categoryModalTitle').textContent = cat ? '編輯活動類別' : '新增活動類別';
  $('categoryNameInput').value = cat ? cat.name : '';
  categorySelectedColor = cat ? cat.color : CATEGORY_COLOR_SWATCHES[0];
  $('deleteCategoryBtn').hidden = !cat || state.categories.length <= 2;

  const grid = $('categoryColorGrid');
  grid.innerHTML = '';
  CATEGORY_COLOR_SWATCHES.forEach((hex) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn ${hex === categorySelectedColor ? 'is-selected' : ''}`;
    btn.style.backgroundColor = hex;
    btn.addEventListener('click', () => {
      categorySelectedColor = hex;
      grid.querySelectorAll('.swatch-btn').forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
    });
    grid.appendChild(btn);
  });

  $('categoryModal').hidden = false;
  $('categoryNameInput').focus();
}

function saveCategory() {
  const name = $('categoryNameInput').value.trim();
  if (!name) {
    showToast('請輸入類別名稱');
    return;
  }
  if (editingCategoryId) {
    const target = state.categories.find((c) => c.id === editingCategoryId);
    if (target) {
      target.name = name;
      target.color = categorySelectedColor;
    }
    showToast('已更新類別');
  } else {
    state.categories.push({
      id: 'cat_' + makeId(),
      name,
      color: categorySelectedColor,
      icon: 'tag'
    });
    showToast(`已新增類別「${name}」`);
  }
  persist();
  closeModal('categoryModal');
  renderSettings();
}

function deleteCategory() {
  if (!editingCategoryId || state.categories.length <= 2) return;
  const target = state.categories.find((c) => c.id === editingCategoryId);
  if (!target) return;
  if (!confirm(`確定要刪除「${target.name}」類別嗎？（既有紀錄會顯示為「其他」）`)) return;
  state.categories = state.categories.filter((c) => c.id !== editingCategoryId);
  if (highlightCategoryId === editingCategoryId) highlightCategoryId = null;
  persist();
  closeModal('categoryModal');
  renderSettings();
  showToast(`已刪除「${target.name}」`);
}

function closeModal(id) {
  const node = $(id);
  if (node) node.hidden = true;
  if (id === 'checkinModal') reminderModalOpen = false;
}

// ---------------- REMINDER TIMER ENGINE ----------------

function scheduleNextReminder(customDelayMs = null) {
  const delay = customDelayMs !== null ? customDelayMs : state.settings.reminderIntervalMin * 60 * 1000;
  state.settings.lastCheckInAt = Date.now();
  state.settings.nextReminderAt = Date.now() + delay;
  persist();
  updateReminderPill();
}

function updateReminderPill() {
  const dot = $('reminderDot');
  const cd = $('reminderCountdown');
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  if (!state.settings.reminderEnabled) {
    dot.className = 'reminder-dot is-paused';
    cd.textContent = '已暫停';
    return;
  }

  if (isMinuteInQuietHours(nowMin, state.settings)) {
    dot.className = 'reminder-dot is-quiet';
    cd.textContent = '勿擾中';
    return;
  }

  dot.className = 'reminder-dot';
  const remainingMs = Math.max(0, (state.settings.nextReminderAt || Date.now()) - Date.now());
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  cd.textContent = `${pad2(mins)}:${pad2(secs)}`;
}

function tickReminder() {
  const now = Date.now();
  const newMinKey = Math.floor(now / 60000);
  // Keep today's current-time needle fresh every minute
  if (newMinKey !== clockMinuteKey) {
    clockMinuteKey = newMinKey;
    if (activeTab === 'today' && selectedDateKey === dateKey(new Date())) {
      renderToday();
    }
  }

  updateReminderPill();

  if (!state.settings.reminderEnabled || reminderModalOpen) return;
  const d = new Date(now);
  if (isMinuteInQuietHours(d.getHours() * 60 + d.getMinutes(), state.settings)) return;

  if (!state.settings.nextReminderAt) {
    scheduleNextReminder();
    return;
  }

  if (now >= state.settings.nextReminderAt) {
    openCheckinModal(true);
    scheduleNextReminder();
  }
}

// ---------------- EXPORT / IMPORT ----------------

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------- EVENT BINDINGS ----------------

function bindEvents() {
  // Brand & tab switching
  $('brandBtn').addEventListener('click', () => {
    selectedDateKey = dateKey(new Date());
    highlightCategoryId = null;
    switchTab('today');
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Today date navigation
  $('prevDayBtn').addEventListener('click', () => {
    selectedDateKey = dateKey(addDays(parseDateKey(selectedDateKey), -1));
    renderToday();
  });
  $('nextDayBtn').addEventListener('click', () => {
    selectedDateKey = dateKey(addDays(parseDateKey(selectedDateKey), 1));
    renderToday();
  });
  $('goTodayBtn').addEventListener('click', () => {
    selectedDateKey = dateKey(new Date());
    renderToday();
  });

  // Clock mode & ratio base switches
  document.querySelectorAll('[data-clock-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.clockMode = btn.dataset.clockMode;
      persist();
      renderToday();
    });
  });
  document.querySelectorAll('[data-ratio-base]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.ratioBase = btn.dataset.ratioBase;
      persist();
      if (activeTab === 'today') renderToday();
      if (activeTab === 'stats') renderStats();
    });
  });

  // Quick add buttons
  $('quickAddBtn').addEventListener('click', () => openEntryModal({ dateKeyStr: selectedDateKey }));
  $('addEntryFromListBtn').addEventListener('click', () => openEntryModal({ dateKeyStr: selectedDateKey }));

  // Check-in trigger
  $('triggerCheckinBtn').addEventListener('click', () => openCheckinModal(false));
  $('testCheckinBtn').addEventListener('click', () => openCheckinModal(true));

  // Stats controls
  document.querySelectorAll('[data-stats-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      statsRange = btn.dataset.statsRange;
      renderStats();
    });
  });
  $('statsPrevBtn').addEventListener('click', () => {
    if (statsRange === 'week') statsAnchor = addDays(statsAnchor, -7);
    if (statsRange === 'month') statsAnchor = new Date(statsAnchor.getFullYear(), statsAnchor.getMonth() - 1, 1);
    if (statsRange === 'year') statsAnchor = new Date(statsAnchor.getFullYear() - 1, 0, 1);
    renderStats();
  });
  $('statsNextBtn').addEventListener('click', () => {
    if (statsRange === 'week') statsAnchor = addDays(statsAnchor, 7);
    if (statsRange === 'month') statsAnchor = new Date(statsAnchor.getFullYear(), statsAnchor.getMonth() + 1, 1);
    if (statsRange === 'year') statsAnchor = new Date(statsAnchor.getFullYear() + 1, 0, 1);
    renderStats();
  });
  $('statsCurrentBtn').addEventListener('click', () => {
    statsAnchor = new Date();
    renderStats();
  });
  $('yearHeatmapFilter').addEventListener('change', (e) => {
    yearHeatmapFilterId = e.target.value;
    renderYearlyStats();
  });

  // Settings controls
  $('settingReminderEnabled').addEventListener('change', (e) => {
    state.settings.reminderEnabled = e.target.checked;
    if (e.target.checked) scheduleNextReminder();
    persist();
    updateReminderPill();
    showToast(e.target.checked ? '已啟用定時提醒' : '已暫停定時提醒');
  });
  $('settingSoundEnabled').addEventListener('change', (e) => {
    state.settings.soundEnabled = e.target.checked;
    persist();
  });
  document.querySelectorAll('#intervalChipGroup [data-interval]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.interval);
      state.settings.reminderIntervalMin = val;
      scheduleNextReminder();
      renderSettings();
      if (activeTab === 'today') renderToday();
      showToast(`提醒間隔已設為每 ${val} 分鐘`);
    });
  });
  $('applyCustomIntervalBtn').addEventListener('click', () => {
    const val = Math.max(5, Math.min(360, Number($('customIntervalInput').value) || 30));
    state.settings.reminderIntervalMin = val;
    scheduleNextReminder();
    renderSettings();
    showToast(`提醒間隔已設為每 ${val} 分鐘`);
  });
  $('settingQuietStart').addEventListener('change', (e) => {
    state.settings.quietStartMin = parseTimeInput(e.target.value, false);
    persist();
    updateReminderPill();
  });
  $('settingQuietEnd').addEventListener('change', (e) => {
    state.settings.quietEndMin = parseTimeInput(e.target.value, false);
    persist();
    updateReminderPill();
  });
  $('enableNotifBtn').addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    const res = await Notification.requestPermission();
    state.settings.browserNotifications = res === 'granted';
    persist();
    renderSettings();
    showToast(res === 'granted' ? '系統通知已開啟' : '未授權系統通知，將改用視窗提醒');
  });

  // Categories
  $('addCategoryBtn').addEventListener('click', () => openCategoryModal(null));
  $('saveCategoryBtn').addEventListener('click', saveCategory);
  $('deleteCategoryBtn').addEventListener('click', deleteCategory);

  // Data export / import / reset
  $('exportCsvBtn').addEventListener('click', () => {
    const csv = exportToCSV(state);
    downloadTextFile(`timering-${dateKey(new Date())}.csv`, csv, 'text/csv;charset=utf-8;');
    showToast('已匯出 CSV 檔案');
  });
  $('exportJsonBtn').addEventListener('click', () => {
    downloadTextFile(`timering-backup-${dateKey(new Date())}.json`, JSON.stringify(state, null, 2), 'application/json');
    showToast('已匯出 JSON 備份');
  });
  $('importJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed.entriesByDate || !Array.isArray(parsed.categories)) {
        throw new Error('格式不正確');
      }
      state = {
        ...createInitialState(false),
        ...parsed,
        settings: { ...state.settings, ...(parsed.settings || {}) }
      };
      persist();
      renderSettings();
      showToast('備份資料匯入成功');
    } catch {
      showToast('匯入失敗，請確認檔案為有效的時環備份 JSON');
    } finally {
      e.target.value = '';
    }
  });
  $('reloadDemoBtn').addEventListener('click', () => {
    if (!confirm('這將會以 150 天的示範資料覆蓋目前紀錄，確定繼續嗎？')) return;
    state = createInitialState(true);
    persist();
    renderSettings();
    showToast('已重新載入示範資料');
  });
  $('clearAllDataBtn').addEventListener('click', () => {
    if (!confirm('確定要清空所有時間紀錄嗎？（可先匯出 JSON 備份）')) return;
    state.entriesByDate = {};
    state.isDemo = false;
    persist();
    renderSettings();
    showToast('已清空所有時間紀錄');
  });

  // Check-in modal events
  $('checkinStartInput').addEventListener('change', updateCheckinPicker);
  $('checkinEndInput').addEventListener('change', updateCheckinPicker);
  $('saveCheckinBtn').addEventListener('click', saveCheckin);
  $('snoozeCheckinBtn').addEventListener('click', () => {
    scheduleNextReminder(5 * 60 * 1000);
    closeModal('checkinModal');
    showToast('將於 5 分鐘後再次提醒');
  });
  $('skipCheckinBtn').addEventListener('click', () => {
    scheduleNextReminder();
    closeModal('checkinModal');
    showToast('已略過這次回顧');
  });

  // Entry modal events
  $('entryStartInput').addEventListener('change', updateEntryPicker);
  $('entryEndInput').addEventListener('change', updateEntryPicker);
  document.querySelectorAll('#entryQuickDurations [data-add-dur]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const addMin = Number(btn.dataset.addDur);
      const s = parseTimeInput($('entryStartInput').value, false);
      const e = Math.min(1440, s + addMin);
      $('entryEndInput').value = formatTimeInput(e);
      if (entrySelectedCatIds.length >= 2) {
        entryCustomMinutes = computeEqualSplit(e - s, entrySelectedCatIds);
      }
      updateEntryPicker();
    });
  });
  $('saveEntryBtn').addEventListener('click', saveEntry);
  $('deleteEntryBtn').addEventListener('click', deleteEntry);

  // Close buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['checkinModal', 'entryModal', 'categoryModal'].forEach(closeModal);
    }
  });

  // PWA install prompt handlers
  $('installBannerBtn')?.addEventListener('click', triggerInstallPrompt);
  $('installSettingsBtn')?.addEventListener('click', triggerInstallPrompt);
  $('dismissInstallBannerBtn')?.addEventListener('click', () => {
    installBannerDismissed = true;
    $('installBanner').hidden = true;
  });
}

function updateInstallUI() {
  const banner = $('installBanner');
  const settingsBtn = $('installSettingsBtn');
  const desc = $('installStatusDesc');
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (isStandalone) {
    if (banner) banner.hidden = true;
    if (settingsBtn) settingsBtn.hidden = true;
    if (desc) desc.textContent = '目前已在獨立 App 模式中執行 ✓';
    return;
  }

  if (deferredInstallPrompt) {
    if (banner && !installBannerDismissed) banner.hidden = false;
    if (settingsBtn) settingsBtn.hidden = false;
    if (desc) desc.textContent = '偵測到此裝置可直接安裝「時環」，點擊右側按鈕立即加入桌面。';
  } else {
    if (banner) banner.hidden = true;
    if (settingsBtn) settingsBtn.hidden = true;
    if (desc) desc.textContent = '若未出現按鈕，請在 Chrome 點選右上角「⋮」→「加到主畫面」→「安裝」（iPhone 請用 Safari 分享 →「加入主畫面」）。';
  }
}

async function triggerInstallPrompt() {
  if (!deferredInstallPrompt) {
    showToast('請改用 Chrome 右上角「⋮」→「加到主畫面」→「安裝」', 3600);
    return;
  }
  try {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice && choice.outcome === 'accepted') {
      showToast('正在安裝「時環」到你的裝置');
    } else {
      showToast('已取消安裝');
    }
  } catch {
    showToast('請改用 Chrome 右上角「⋮」→「加到主畫面」→「安裝」', 3600);
  }
  deferredInstallPrompt = null;
  updateInstallUI();
}

// ---------------- INIT ----------------

function init() {
  if (!state.settings.nextReminderAt || state.settings.nextReminderAt < Date.now() - 3600 * 1000) {
    scheduleNextReminder();
  }
  bindEvents();
  renderToday();
  updateReminderPill();
  updateInstallUI();

  if (reminderTimerId) clearInterval(reminderTimerId);
  reminderTimerId = setInterval(tickReminder, 1000);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallUI();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUI();
    showToast('已成功安裝「時環」App！');
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

init();
