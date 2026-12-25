// charts.js — Pure SVG visualization engine for TimeRing

import {
  formatDuration,
  formatFraction,
  formatHoursShort,
  formatMinutes,
  formatTimeInput,
  dateKey,
  parseDateKey
} from './data.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  for (const ch of children) {
    if (ch) node.appendChild(ch);
  }
  return node;
}

/**
 * Polar coordinate helper. Angle 0deg is at 12 o'clock (top), going clockwise.
 */
function polar(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

/**
 * Builds an annular sector (ring slice) SVG path from startDeg to endDeg.
 */
function describeRingSlice(cx, cy, rOuter, rInner, startDeg, endDeg) {
  let span = endDeg - startDeg;
  if (span <= 0) return '';
  // SVG arcs break if exactly 360deg
  if (span >= 359.98) {
    const mid = startDeg + 180;
    return [
      describeRingSlice(cx, cy, rOuter, rInner, startDeg, mid),
      describeRingSlice(cx, cy, rOuter, rInner, mid, startDeg + 359.96)
    ].join(' ');
  }
  const largeArc = span > 180 ? 1 : 0;
  const oStart = polar(cx, cy, rOuter, startDeg);
  const oEnd = polar(cx, cy, rOuter, endDeg);
  const iEnd = polar(cx, cy, rInner, endDeg);
  const iStart = polar(cx, cy, rInner, startDeg);
  return [
    `M ${oStart.x.toFixed(2)} ${oStart.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${oEnd.x.toFixed(2)} ${oEnd.y.toFixed(2)}`,
    `L ${iEnd.x.toFixed(2)} ${iEnd.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${iStart.x.toFixed(2)} ${iStart.y.toFixed(2)}`,
    'Z'
  ].join(' ');
}

function getAngleFromPointer(svg, clientX, clientY, cx, cy) {
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  const scaleX = vb.width / rect.width;
  const scaleY = vb.height / rect.height;
  const x = (clientX - rect.left) * scaleX - cx;
  const y = (clientY - rect.top) * scaleY - cy;
  const dist = Math.hypot(x, y);
  let deg = (Math.atan2(y, x) * 180) / Math.PI + 90;
  if (deg < 0) deg += 360;
  return { deg, dist };
}

function snapMinutes(rawMin, step) {
  const s = Math.max(5, step || 30);
  return Math.round(rawMin / s) * s;
}

/**
 * Shared clock renderer for either a full 24h ring or one half (AM/PM) 12h ring.
 */
function buildInteractiveClockSvg({
  rangeStartMin,    // 0 for 24h or AM, 720 for PM
  rangeEndMin,      // 1440 for 24h, 720 for AM, 1440 for PM
  hoursCount,       // 24 or 12
  size,
  titleLabel,
  subtitleLabel,
  entries,
  categories,
  highlightCategoryId,
  intervalMin,
  isToday,
  nowMin,
  onSelectEntry,
  onSelectRange,
  onHoverInfo
}) {
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = hoursCount === 24 ? size * 0.415 : size * 0.385;
  const rInner = hoursCount === 24 ? size * 0.275 : size * 0.245;
  const rTickOuter = rOuter + 6;
  const rLabel = rOuter + (hoursCount === 24 ? 24 : 21);
  const spanMin = rangeEndMin - rangeStartMin;
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const svg = el('svg', {
    viewBox: `0 0 ${size} ${size}`,
    class: 'clock-svg',
    role: 'img',
    'aria-label': titleLabel || (hoursCount === 24 ? '24 小時時間圓盤' : '12 小時時間圓盤')
  });

  // Outer subtle rim
  svg.appendChild(
    el('circle', {
      cx,
      cy,
      r: rOuter + 0.5,
      fill: 'none',
      stroke: '#E8E3DA',
      'stroke-width': 1
    })
  );

  // Base unlogged track
  svg.appendChild(
    el('path', {
      d: describeRingSlice(cx, cy, rOuter, rInner, 0, 359.98),
      fill: '#F2EEE8',
      class: 'clock-track'
    })
  );

  // Hourly division lines (24 equal parts or 12 equal parts) behind segments
  const gridGroup = el('g', { class: 'clock-grid', 'pointer-events': 'none' });
  const labelGroup = el('g', { class: 'clock-labels', 'pointer-events': 'none' });
  for (let h = 0; h < hoursCount; h++) {
    const angle = (h / hoursCount) * 360;
    const isMajor = hoursCount === 24 ? h % 6 === 0 : h % 3 === 0;
    const p1 = polar(cx, cy, rInner, angle);
    const p2 = polar(cx, cy, rOuter, angle);
    gridGroup.appendChild(
      el('line', {
        x1: p1.x.toFixed(2),
        y1: p1.y.toFixed(2),
        x2: p2.x.toFixed(2),
        y2: p2.y.toFixed(2),
        stroke: isMajor ? '#DDD6CA' : '#E7E2D8',
        'stroke-width': isMajor ? 1.25 : 0.85
      })
    );

    // Outer tick mark
    const t1 = polar(cx, cy, rOuter, angle);
    const t2 = polar(cx, cy, isMajor ? rTickOuter + 2 : rTickOuter - 2, angle);
    labelGroup.appendChild(
      el('line', {
        x1: t1.x.toFixed(2),
        y1: t1.y.toFixed(2),
        x2: t2.x.toFixed(2),
        y2: t2.y.toFixed(2),
        stroke: isMajor ? '#8E887E' : '#C9C2B6',
        'stroke-width': isMajor ? 1.6 : 1,
        'stroke-linecap': 'round'
      })
    );

    // Half-hour subtle inner notch when interval <= 30
    if (intervalMin <= 30 && hoursCount === 24) {
      const halfAngle = ((h + 0.5) / hoursCount) * 360;
      const ht1 = polar(cx, cy, rOuter - 5, halfAngle);
      const ht2 = polar(cx, cy, rOuter, halfAngle);
      gridGroup.appendChild(
        el('line', {
          x1: ht1.x.toFixed(2),
          y1: ht1.y.toFixed(2),
          x2: ht2.x.toFixed(2),
          y2: ht2.y.toFixed(2),
          stroke: '#DFD9CE',
          'stroke-width': 0.8
        })
      );
    }

    // Hour labels
    const showLabel = hoursCount === 24 ? h % 3 === 0 : true;
    if (showLabel) {
      const lp = polar(cx, cy, rLabel, angle);
      let labelText = '';
      if (hoursCount === 24) {
        labelText = String(h).padStart(2, '0');
      } else {
        labelText = h === 0 ? '12' : String(h);
      }
      const text = el('text', {
        x: lp.x.toFixed(2),
        y: (lp.y + 4).toFixed(2),
        'text-anchor': 'middle',
        class: `clock-hour-label ${isMajor ? 'is-major' : ''}`
      });
      text.textContent = labelText;
      labelGroup.appendChild(text);
    }
  }
  svg.appendChild(gridGroup);

  // Logged entry segments layer
  const segGroup = el('g', { class: 'clock-segments' });
  let ringLoggedMin = 0;

  for (const entry of entries) {
    const s = Math.max(rangeStartMin, entry.startMin);
    const e = Math.min(rangeEndMin, entry.endMin);
    if (e <= s) continue;
    ringLoggedMin += e - s;

    const startDeg = ((s - rangeStartMin) / spanMin) * 360;
    const endDeg = ((e - rangeStartMin) / spanMin) * 360;
    const cat = catMap.get(entry.categoryId) || { id: entry.categoryId, name: '其他', color: '#B0AAA0' };
    const isDimmed = highlightCategoryId && highlightCategoryId !== entry.categoryId;

    const path = el('path', {
      d: describeRingSlice(cx, cy, rOuter - 1, rInner + 1, startDeg, endDeg),
      fill: cat.color,
      stroke: '#FAF9F6',
      'stroke-width': '1.2',
      'stroke-linejoin': 'round',
      opacity: isDimmed ? '0.18' : '0.94',
      class: 'clock-segment',
      'data-entry-id': entry.id
    });

    path.addEventListener('pointerenter', () => {
      if (isDragging) return;
      path.classList.add('is-hovered');
      const dur = entry.endMin - entry.startMin;
      const pct = ((dur / 1440) * 100).toFixed(1);
      onHoverInfo?.({
        type: 'entry',
        entry,
        cat,
        dur,
        pct,
        frac: formatFraction(dur, 1440)
      });
      updateCenterReadout({
        top: cat.name,
        main: formatHoursShort(dur),
        sub: `${formatTimeInput(entry.startMin)}–${formatTimeInput(entry.endMin)} · ${pct}%`,
        color: cat.color
      });
    });

    path.addEventListener('pointerleave', () => {
      path.classList.remove('is-hovered');
      onHoverInfo?.(null);
      resetCenterReadout();
    });

    segGroup.appendChild(path);
  }

  svg.appendChild(segGroup);
  // Subtle grid ticks on top of segments for crisp 24h readability
  const topTicks = el('g', { 'pointer-events': 'none', opacity: '0.45' });
  for (let h = 0; h < hoursCount; h++) {
    const angle = (h / hoursCount) * 360;
    const isMajor = hoursCount === 24 ? h % 6 === 0 : h % 3 === 0;
    const p1 = polar(cx, cy, rOuter - (isMajor ? 10 : 6), angle);
    const p2 = polar(cx, cy, rOuter, angle);
    topTicks.appendChild(
      el('line', {
        x1: p1.x.toFixed(2),
        y1: p1.y.toFixed(2),
        x2: p2.x.toFixed(2),
        y2: p2.y.toFixed(2),
        stroke: '#FFFFFF',
        'stroke-width': isMajor ? 1.5 : 0.9
      })
    );
  }
  svg.appendChild(topTicks);
  svg.appendChild(labelGroup);

  // Inner crisp circle border
  svg.appendChild(
    el('circle', {
      cx,
      cy,
      r: rInner,
      fill: '#FAF9F6',
      stroke: '#E8E3DA',
      'stroke-width': 1
    })
  );

  // Drag preview arc
  const dragArc = el('path', {
    d: '',
    fill: '#1F1E1C',
    'fill-opacity': '0.16',
    stroke: '#1F1E1C',
    'stroke-width': '1.6',
    'stroke-dasharray': '4 3',
    'pointer-events': 'none'
  });
  svg.appendChild(dragArc);

  // Current time indicator needle (only on today and within this ring's range)
  if (isToday && nowMin >= rangeStartMin && nowMin < rangeEndMin) {
    const nowDeg = ((nowMin - rangeStartMin) / spanMin) * 360;
    const np1 = polar(cx, cy, rInner - 5, nowDeg);
    const np2 = polar(cx, cy, rOuter + 6, nowDeg);
    svg.appendChild(
      el('line', {
        x1: np1.x.toFixed(2),
        y1: np1.y.toFixed(2),
        x2: np2.x.toFixed(2),
        y2: np2.y.toFixed(2),
        stroke: '#1F1E1C',
        'stroke-width': 2.2,
        'stroke-linecap': 'round',
        'pointer-events': 'none'
      })
    );
    svg.appendChild(
      el('circle', {
        cx: np2.x.toFixed(2),
        cy: np2.y.toFixed(2),
        r: 4.5,
        fill: '#D97757',
        stroke: '#FAF9F6',
        'stroke-width': 1.8,
        'pointer-events': 'none'
      })
    );
  }

  // Center dynamic readout text
  const centerGroup = el('g', { class: 'clock-center', 'pointer-events': 'none' });
  const centerTop = el('text', {
    x: cx,
    y: cy - (hoursCount === 24 ? 22 : 17),
    'text-anchor': 'middle',
    class: 'clock-center-top'
  });
  const centerMain = el('text', {
    x: cx,
    y: cy + (hoursCount === 24 ? 10 : 8),
    'text-anchor': 'middle',
    class: `clock-center-main ${hoursCount === 24 ? '' : 'is-compact'}`
  });
  const centerSub = el('text', {
    x: cx,
    y: cy + (hoursCount === 24 ? 32 : 26),
    'text-anchor': 'middle',
    class: 'clock-center-sub'
  });
  centerGroup.appendChild(centerTop);
  centerGroup.appendChild(centerMain);
  centerGroup.appendChild(centerSub);
  svg.appendChild(centerGroup);

  function updateCenterReadout({ top, main, sub, color }) {
    centerTop.textContent = top;
    centerTop.setAttribute('fill', color || '#78736A');
    centerMain.textContent = main;
    centerSub.textContent = sub;
  }

  function resetCenterReadout() {
    if (highlightCategoryId) {
      const cat = catMap.get(highlightCategoryId);
      const mins = entries
        .filter((e) => e.categoryId === highlightCategoryId)
        .reduce((acc, e) => acc + Math.max(0, Math.min(rangeEndMin, e.endMin) - Math.max(rangeStartMin, e.startMin)), 0);
      if (cat) {
        const pct = ((mins / 1440) * 100).toFixed(1);
        updateCenterReadout({
          top: cat.name,
          main: formatHoursShort(mins),
          sub: `${pct}% · ${formatFraction(mins, 1440)} 天`,
          color: cat.color
        });
        return;
      }
    }
    const maxHoursLabel = hoursCount === 24 ? '24h' : '12h';
    const pct = Math.round((ringLoggedMin / spanMin) * 100);
    updateCenterReadout({
      top: titleLabel || '已記錄',
      main: formatHoursShort(ringLoggedMin),
      sub: subtitleLabel || `共 ${maxHoursLabel} · 完成 ${pct}%`,
      color: '#78736A'
    });
  }

  resetCenterReadout();

  // ---------------- Interactive Click & Drag-to-Select ----------------
  let isDragging = false;
  let dragStartRawMin = null;
  let dragMoved = false;
  let downTargetEntryId = null;

  const snapStep = intervalMin <= 15 ? 15 : 30;

  function pointerToMin(clientX, clientY) {
    const { deg, dist } = getAngleFromPointer(svg, clientX, clientY, cx, cy);
    const onRing = dist >= rInner - 18 && dist <= rOuter + 24;
    const raw = rangeStartMin + (deg / 360) * spanMin;
    return { onRing, deg, raw };
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const { onRing, raw } = pointerToMin(e.clientX, e.clientY);
    if (!onRing) return;

    const segEl = e.target.closest?.('[data-entry-id]');
    downTargetEntryId = segEl ? segEl.getAttribute('data-entry-id') : null;
    dragStartRawMin = Math.max(rangeStartMin, Math.min(rangeEndMin, Math.floor(raw / snapStep) * snapStep));
    dragMoved = false;
    isDragging = true;
    svg.setPointerCapture?.(e.pointerId);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!isDragging || dragStartRawMin === null) return;
    const { raw } = pointerToMin(e.clientX, e.clientY);
    const curr = Math.max(rangeStartMin, Math.min(rangeEndMin, Math.ceil(raw / snapStep) * snapStep));
    if (Math.abs(curr - dragStartRawMin) >= snapStep) {
      dragMoved = true;
    }
    if (dragMoved) {
      const s = Math.min(dragStartRawMin, curr);
      const en = Math.max(dragStartRawMin + snapStep, curr);
      const clampedEn = Math.min(rangeEndMin, en);
      const startDeg = ((s - rangeStartMin) / spanMin) * 360;
      const endDeg = ((clampedEn - rangeStartMin) / spanMin) * 360;
      dragArc.setAttribute('d', describeRingSlice(cx, cy, rOuter + 2, rInner - 2, startDeg, endDeg));
      updateCenterReadout({
        top: '選取時段',
        main: formatHoursShort(clampedEn - s),
        sub: `${formatTimeInput(s)} – ${formatTimeInput(clampedEn)}`,
        color: '#1F1E1C'
      });
    }
  });

  function finishPointer(e) {
    if (!isDragging) return;
    const wasMoved = dragMoved;
    const startVal = dragStartRawMin;
    const targetId = downTargetEntryId;
    isDragging = false;
    dragMoved = false;
    dragStartRawMin = null;
    downTargetEntryId = null;
    dragArc.setAttribute('d', '');
    svg.releasePointerCapture?.(e.pointerId);

    if (wasMoved && startVal !== null) {
      const { raw } = pointerToMin(e.clientX, e.clientY);
      const curr = Math.max(rangeStartMin, Math.min(rangeEndMin, Math.ceil(raw / snapStep) * snapStep));
      const s = Math.min(startVal, curr);
      const en = Math.min(rangeEndMin, Math.max(s + snapStep, curr));
      resetCenterReadout();
      onSelectRange?.(s, en);
      return;
    }

    // Simple tap/click
    if (targetId) {
      const found = entries.find((item) => item.id === targetId);
      if (found) {
        onSelectEntry?.(found);
        return;
      }
    }

    if (startVal !== null) {
      const slotSize = Math.min(spanMin, Math.max(30, snapMinutes(intervalMin, 15)));
      const s = Math.min(rangeEndMin - slotSize, startVal);
      onSelectRange?.(s, Math.min(rangeEndMin, s + slotSize));
    }
  }

  svg.addEventListener('pointerup', finishPointer);
  svg.addEventListener('pointercancel', () => {
    isDragging = false;
    dragMoved = false;
    dragStartRawMin = null;
    dragArc.setAttribute('d', '');
    resetCenterReadout();
  });

  return svg;
}

export function renderClockView(container, options) {
  container.innerHTML = '';
  const { mode } = options;

  if (mode === 'dual12h') {
    const wrap = document.createElement('div');
    wrap.className = 'dual-clocks-wrap';

    const amCard = document.createElement('div');
    amCard.className = 'dual-clock-item';
    const amBadge = document.createElement('div');
    amBadge.className = 'dual-clock-badge';
    amBadge.textContent = '上午 · 00:00 – 12:00';
    amCard.appendChild(amBadge);
    amCard.appendChild(
      buildInteractiveClockSvg({
        ...options,
        rangeStartMin: 0,
        rangeEndMin: 720,
        hoursCount: 12,
        size: 310,
        titleLabel: '上午 AM'
      })
    );

    const pmCard = document.createElement('div');
    pmCard.className = 'dual-clock-item';
    const pmBadge = document.createElement('div');
    pmBadge.className = 'dual-clock-badge';
    pmBadge.textContent = '下午 · 12:00 – 24:00';
    pmCard.appendChild(pmBadge);
    pmCard.appendChild(
      buildInteractiveClockSvg({
        ...options,
        rangeStartMin: 720,
        rangeEndMin: 1440,
        hoursCount: 12,
        size: 310,
        titleLabel: '下午 PM'
      })
    );

    wrap.appendChild(amCard);
    wrap.appendChild(pmCard);
    container.appendChild(wrap);
  } else {
    const wrap = document.createElement('div');
    wrap.className = 'single-clock-wrap';
    wrap.appendChild(
      buildInteractiveClockSvg({
        ...options,
        rangeStartMin: 0,
        rangeEndMin: 1440,
        hoursCount: 24,
        size: 400,
        titleLabel: '今日已記錄'
      })
    );
    container.appendChild(wrap);
  }
}

/**
 * Miniature 24h SVG ring for the Monthly Calendar grid.
 */
export function renderMiniDayRing(entries, categories, size = 38) {
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.44;
  const rInner = size * 0.25;
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const svg = el('svg', {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    class: 'mini-ring-svg'
  });

  svg.appendChild(
    el('path', {
      d: describeRingSlice(cx, cy, rOuter, rInner, 0, 359.98),
      fill: '#EFEBE3'
    })
  );

  for (const e of entries) {
    const startDeg = (e.startMin / 1440) * 360;
    const endDeg = (e.endMin / 1440) * 360;
    if (endDeg <= startDeg) continue;
    const cat = catMap.get(e.categoryId);
    svg.appendChild(
      el('path', {
        d: describeRingSlice(cx, cy, rOuter, rInner, startDeg, endDeg),
        fill: cat ? cat.color : '#B0AAA0'
      })
    );
  }

  return svg;
}

/**
 * Donut summary chart for Weekly / Monthly / Yearly breakdown cards.
 */
export function renderDonutChart(container, rows, totalMinutes, baseTotalMinutes, centerLabel, customSubLabel = null) {
  container.innerHTML = '';
  const size = 210;
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = 88;
  const rInner = 60;

  const svg = el('svg', { viewBox: `0 0 ${size} ${size}`, class: 'donut-svg' });

  svg.appendChild(
    el('path', {
      d: describeRingSlice(cx, cy, rOuter, rInner, 0, 359.98),
      fill: '#F1EDE6'
    })
  );

  const denom = Math.max(1, baseTotalMinutes || totalMinutes);
  let cursor = 0;
  for (const row of rows) {
    if (row.minutes <= 0) continue;
    const sweep = (row.minutes / denom) * 360;
    const end = Math.min(359.98, cursor + sweep);
    svg.appendChild(
      el('path', {
        d: describeRingSlice(cx, cy, rOuter, rInner, cursor, end),
        fill: row.category.color,
        stroke: '#FFFFFF',
        'stroke-width': '1.2'
      })
    );
    cursor = end;
  }

  const top = el('text', {
    x: cx,
    y: cy - 10,
    'text-anchor': 'middle',
    class: 'clock-center-top'
  });
  top.textContent = centerLabel;

  const main = el('text', {
    x: cx,
    y: cy + 14,
    'text-anchor': 'middle',
    class: 'clock-center-main is-compact'
  });
  main.textContent = formatHoursShort(totalMinutes);

  const sub = el('text', {
    x: cx,
    y: cy + 32,
    'text-anchor': 'middle',
    class: 'clock-center-sub'
  });
  const pct = baseTotalMinutes > 0 ? Math.round((totalMinutes / baseTotalMinutes) * 100) : 100;
  sub.textContent = customSubLabel || `紀錄率 ${pct}%`;

  svg.appendChild(top);
  svg.appendChild(main);
  svg.appendChild(sub);
  container.appendChild(svg);
}

/**
 * Stacked Bar Chart (for both Weekly 7-day and Yearly 12-month views).
 */
export function renderStackedBars(container, columns, categories, options = {}) {
  container.innerHTML = '';
  const {
    maxValue = 1440,
    yLabels = ['0h', '6h', '12h', '18h', '24h'],
    height = 240,
    onColumnClick
  } = options;

  const width = 640;
  const padLeft = 40;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const svg = el('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'stacked-bar-svg'
  });

  // Horizontal grid lines
  yLabels.forEach((lbl, idx) => {
    const ratio = idx / (yLabels.length - 1);
    const y = padTop + chartH - ratio * chartH;
    svg.appendChild(
      el('line', {
        x1: padLeft,
        y1: y.toFixed(1),
        x2: width - padRight,
        y2: y.toFixed(1),
        stroke: idx === 0 ? '#DDD6CA' : '#EEEAE2',
        'stroke-width': 1
      })
    );
    const t = el('text', {
      x: padLeft - 8,
      y: (y + 4).toFixed(1),
      'text-anchor': 'end',
      class: 'axis-label'
    });
    t.textContent = lbl;
    svg.appendChild(t);
  });

  const colCount = columns.length;
  const slotW = chartW / colCount;
  const barW = Math.min(44, slotW * 0.6);

  columns.forEach((col, i) => {
    const x = padLeft + i * slotW + (slotW - barW) / 2;
    const g = el('g', {
      class: `bar-col ${onColumnClick ? 'is-clickable' : ''}`
    });

    // Subtle full background rail
    g.appendChild(
      el('rect', {
        x: x.toFixed(1),
        y: padTop,
        width: barW.toFixed(1),
        height: chartH,
        rx: 6,
        fill: col.isCurrent ? '#F0EAE0' : '#F6F3EE'
      })
    );

    let yCursor = padTop + chartH;
    const totalColMin = col.segments.reduce((s, seg) => s + seg.minutes, 0);

    for (const seg of col.segments) {
      if (seg.minutes <= 0) continue;
      const h = Math.min(yCursor - padTop, (seg.minutes / maxValue) * chartH);
      const rect = el('rect', {
        x: x.toFixed(1),
        y: (yCursor - h).toFixed(1),
        width: barW.toFixed(1),
        height: Math.max(0.8, h).toFixed(1),
        fill: seg.color,
        opacity: '0.92'
      });
      const title = el('title');
      const pct = totalColMin > 0 ? ((seg.minutes / maxValue) * 100).toFixed(1) : '0';
      title.textContent = `${col.title || col.label} · ${seg.name}：${formatDuration(seg.minutes)} (${pct}%)`;
      rect.appendChild(title);
      g.appendChild(rect);
      yCursor -= h;
    }

    // X-axis label
    const lbl = el('text', {
      x: (x + barW / 2).toFixed(1),
      y: height - 10,
      'text-anchor': 'middle',
      class: `axis-label ${col.isCurrent ? 'is-current' : ''}`
    });
    lbl.textContent = col.label;
    g.appendChild(lbl);

    if (onColumnClick && col.payload !== undefined) {
      g.addEventListener('click', () => onColumnClick(col.payload));
    }

    svg.appendChild(g);
  });

  container.appendChild(svg);
}

/**
 * Monthly calendar grid where each day renders a miniature 24h ring!
 */
export function renderMonthlyCalendar(container, year, monthIndex, entriesByDate, categories, onDayClick) {
  container.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'month-calendar-grid';

  const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
  weekdays.forEach((wd) => {
    const hd = document.createElement('div');
    hd.className = 'month-cal-weekday';
    hd.textContent = wd;
    grid.appendChild(hd);
  });

  const firstDay = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const startDow = firstDay.getDay(); // 0=Sun..6=Sat
  const leadingBlanks = startDow === 0 ? 6 : startDow - 1;
  const todayStr = dateKey(new Date());

  for (let i = 0; i < leadingBlanks; i++) {
    const blank = document.createElement('div');
    blank.className = 'month-cal-cell is-empty';
    grid.appendChild(blank);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, monthIndex, day);
    const key = dateKey(d);
    const list = entriesByDate[key] || [];
    const loggedMin = list.reduce((s, e) => s + (e.endMin - e.startMin), 0);

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `month-cal-cell ${key === todayStr ? 'is-today' : ''} ${loggedMin > 0 ? 'has-data' : ''}`;
    cell.title = `${monthIndex + 1}/${day}：已記錄 ${formatDuration(loggedMin)}`;

    const dayNum = document.createElement('span');
    dayNum.className = 'month-cal-daynum';
    dayNum.textContent = String(day);

    const ringWrap = document.createElement('div');
    ringWrap.className = 'month-cal-ring';
    ringWrap.appendChild(renderMiniDayRing(list, categories, 36));

    cell.appendChild(dayNum);
    cell.appendChild(ringWrap);
    cell.addEventListener('click', () => onDayClick(key));
    grid.appendChild(cell);
  }

  container.appendChild(grid);
}

/**
 * Compact 12-month × day-of-month intensity matrix for Yearly Stats.
 */
export function renderYearlyHeatmap(container, year, entriesByDate, categories, filterCategoryId, onDayClick) {
  container.innerHTML = '';
  const activeCat = categories.find((c) => c.id === filterCategoryId);
  const baseColor = activeCat ? activeCat.color : '#5B9A78';

  const wrap = document.createElement('div');
  wrap.className = 'year-heatmap-wrap';

  const grid = document.createElement('div');
  grid.className = 'year-heatmap-grid';

  for (let m = 0; m < 12; m++) {
    const row = document.createElement('div');
    row.className = 'year-heatmap-row';

    const label = document.createElement('span');
    label.className = 'year-heatmap-month';
    label.textContent = `${m + 1}月`;
    row.appendChild(label);

    const cells = document.createElement('div');
    cells.className = 'year-heatmap-cells';
    const daysInMonth = new Date(year, m + 1, 0).getDate();

    for (let d = 1; d <= 31; d++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      if (d > daysInMonth) {
        cell.className = 'hm-cell is-pad';
        cell.disabled = true;
        cells.appendChild(cell);
        continue;
      }
      const key = dateKey(new Date(year, m, d));
      const list = entriesByDate[key] || [];
      const mins = filterCategoryId
        ? list.filter((e) => e.categoryId === filterCategoryId).reduce((s, e) => s + (e.endMin - e.startMin), 0)
        : list.reduce((s, e) => s + (e.endMin - e.startMin), 0);

      let alpha = 0;
      if (mins > 0) {
        const refMax = filterCategoryId ? 480 : 1380; // 8h for single cat, 23h for all day
        alpha = Math.min(1, 0.22 + (mins / refMax) * 0.78);
      }

      cell.className = 'hm-cell';
      if (mins > 0) {
        cell.style.backgroundColor = baseColor;
        cell.style.opacity = alpha.toFixed(2);
      }
      const catLabel = activeCat ? activeCat.name : '總紀錄';
      cell.title = `${m + 1}/${d} · ${catLabel}：${formatDuration(mins)}`;
      cell.addEventListener('click', () => onDayClick(key));
      cells.appendChild(cell);
    }

    row.appendChild(cells);
    grid.appendChild(row);
  }

  wrap.appendChild(grid);
  container.appendChild(wrap);
}
