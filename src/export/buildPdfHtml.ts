import interWoff2DataUrl from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline';
import { formatDurationMinutes, formatSignedDurationMinutes } from '../utils/sleepAnalytics';
import type { Statement } from './statementData';

function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtHM(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = String(safe % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function fmtDeltaArrow(delta: number | null, suffix = '', invertGood = false): {
  text: string;
  cls: string;
} {
  if (delta === null) return { text: '—', cls: 'muted' };
  if (delta === 0) return { text: `→ 0${suffix}`, cls: 'neutral' };
  const up = delta > 0;
  const good = invertGood ? !up : up;
  return {
    text: `${up ? '↑' : '↓'} ${up ? '+' : ''}${delta}${suffix}`,
    cls: good ? 'pos' : 'neg',
  };
}

function buildHoursAsleepSvg(statement: Statement): string {
  const rows = statement.dailyRows;
  const w = 680;
  const h = 190;
  const padL = 38;
  const padR = 14;
  const padT = 22;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxY = 12;

  const gridLines = [0, 3, 6, 9, 12]
    .map((hr) => {
      const y = padT + plotH - (hr / maxY) * plotH;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
        <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${hr}h</text>`;
    })
    .join('');

  if (rows.length === 0) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">${gridLines}<text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="11" fill="#64748b">No data</text></svg>`;
  }

  const slotW = plotW / rows.length;
  const barW = Math.max(1.2, Math.min(26, slotW * 0.68));
  const labelStep = Math.max(1, Math.ceil(rows.length / 10));

  const bars: string[] = [];
  const xLabels: string[] = [];
  let goalSum = 0;

  rows.forEach((row, idx) => {
    const goalHr = (row.sleep?.goalMinutes ?? statement.sleepGoalMinutes) / 60;
    goalSum += goalHr;
    const cx = padL + idx * slotW + slotW / 2;

    if (row.sleep) {
      const hrs = Math.min(maxY, row.sleep.totalMinutes / 60);
      const barH = Math.max(1, (hrs / maxY) * plotH);
      const x = cx - barW / 2;
      const y = padT + plotH - barH;
      const color = hrs >= goalHr ? '#059669' : '#4f46e5';
      bars.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${barH.toFixed(2)}" rx="1.5" fill="${color}" />`
      );
    }

    if (rows.length === 1 || idx % labelStep === 0 || idx === rows.length - 1) {
      xLabels.push(
        `<text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="8.5" fill="#64748b">${esc(row.date.slice(5))}</text>`
      );
    }
  });

  const avgGoalHr = Math.min(maxY, goalSum / rows.length);
  const goalY = padT + plotH - (avgGoalHr / maxY) * plotH;

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${gridLines}
    ${bars.join('')}
    <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${w - padR}" y2="${goalY.toFixed(1)}" stroke="#dc2626" stroke-width="1.5" stroke-dasharray="5 3" />
    <text x="${w - padR}" y="${Math.max(12, goalY - 4).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="#dc2626">Goal ${avgGoalHr.toFixed(1)}h</text>
    ${xLabels.join('')}
  </svg>`;
}

function buildScoreTrendSvg(statement: Statement): string {
  const rows = statement.dailyRows;
  const w = 680;
  const h = 190;
  const padL = 34;
  const padR = 14;
  const padT = 20;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const gridLines = [0, 25, 50, 75, 100]
    .map((val) => {
      const y = padT + plotH - (val / 100) * plotH;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
        <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${val}</text>`;
    })
    .join('');

  if (rows.length === 0) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">${gridLines}</svg>`;
  }

  const labelStep = Math.max(1, Math.ceil(rows.length / 10));
  const showAllDots = rows.length <= 45;
  const segments: string[] = [];
  let currentPath: string[] = [];
  const dots: string[] = [];
  const labels: string[] = [];

  rows.forEach((row, idx) => {
    const x = rows.length === 1 ? padL + plotW / 2 : padL + (idx / (rows.length - 1)) * plotW;
    if (row.sleep) {
      const y = padT + plotH - (Math.max(0, Math.min(100, row.sleep.score)) / 100) * plotH;
      currentPath.push(`${currentPath.length === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`);
      if (showAllDots || rows.length === 1) {
        const fill = row.sleep.score >= 80 ? '#16a34a' : row.sleep.score >= 60 ? '#d97706' : '#dc2626';
        dots.push(
          `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${rows.length === 1 ? 5 : 3}" fill="${fill}" stroke="#ffffff" stroke-width="1" />`
        );
      }
      if (rows.length === 1) {
        dots.push(
          `<text x="${x.toFixed(2)}" y="${Math.max(14, y - 9).toFixed(2)}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">${row.sleep.score}/100</text>`
        );
      }
    } else if (currentPath.length > 0) {
      if (currentPath.length >= 2) {
        segments.push(
          `<path d="${currentPath.join(' ')}" fill="none" stroke="#0284c7" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`
        );
      }
      currentPath = [];
    }

    if (rows.length === 1 || idx % labelStep === 0 || idx === rows.length - 1) {
      labels.push(
        `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="8.5" fill="#64748b">${esc(row.date.slice(5))}</text>`
      );
    }
  });

  if (currentPath.length >= 2) {
    segments.push(
      `<path d="${currentPath.join(' ')}" fill="none" stroke="#0284c7" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`
    );
  }

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${gridLines}
    ${segments.join('')}
    ${dots.join('')}
    ${labels.join('')}
  </svg>`;
}

function buildPillarsHeatmapSvg(statement: Statement): string {
  const rows = statement.dailyRows;
  const w = 680;
  if (rows.length === 0) {
    return `<svg viewBox="0 0 ${w} 60" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg"><text x="340" y="34" text-anchor="middle" font-size="11" fill="#64748b">No days in range</text></svg>`;
  }

  // Adaptive grid: compact wide cells for <=40 days; year-calendar grid for longer spans
  const isDenseYear = rows.length > 95;
  const cols = isDenseYear ? Math.min(53, Math.ceil(rows.length / 7)) : Math.min(16, Math.max(1, rows.length));
  const rowCount = isDenseYear ? 7 : Math.ceil(rows.length / cols);
  const gap = isDenseYear ? 2.5 : 4;
  const padX = 8;
  const padY = 8;
  const cellW = isDenseYear
    ? Math.max(7, Math.min(14, (w - padX * 2 - (cols - 1) * gap) / cols))
    : Math.max(22, Math.min(44, (w - padX * 2 - (cols - 1) * gap) / cols));
  const cellH = isDenseYear ? cellW : 26;
  const svgH = Math.ceil(padY * 2 + rowCount * cellH + Math.max(0, rowCount - 1) * gap + 22);

  const cells: string[] = [];
  rows.forEach((day, idx) => {
    const colIdx = isDenseYear ? Math.floor(idx / 7) : idx % cols;
    const rowIdx = isDenseYear ? idx % 7 : Math.floor(idx / cols);
    const x = padX + colIdx * (cellW + gap);
    const y = padY + rowIdx * (cellH + gap);

    let bg = '#f1f5f9';
    let stroke = '#e2e8f0';
    let fg = '#64748b';

    if (day.journal) {
      const ratio =
        day.journal.pillarsTotal > 0 ? day.journal.pillarsDone / day.journal.pillarsTotal : 0;
      if (ratio >= 0.75) {
        bg = '#4ade80';
        stroke = '#22c55e';
        fg = '#14532d';
      } else if (ratio >= 0.45) {
        bg = '#bbf7d0';
        stroke = '#86efac';
        fg = '#166534';
      } else if (ratio > 0) {
        bg = '#dcfce7';
        stroke = '#bbf7d0';
        fg = '#166534';
      } else {
        bg = '#e2e8f0';
        stroke = '#cbd5e1';
        fg = '#334155';
      }
    } else if (day.sleep || day.habitsLogged) {
      bg = '#dbeafe';
      stroke = '#93c5fd';
      fg = '#1e3a8a';
    }

    cells.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellW.toFixed(1)}" height="${cellH.toFixed(1)}" rx="2.5" fill="${bg}" stroke="${stroke}" stroke-width="0.8" />`
    );

    if (!isDenseYear) {
      const topLabel = day.date.slice(8);
      const subLabel = day.journal
        ? `${day.journal.pillarsDone}P`
        : day.sleep
          ? `${day.sleep.score}S`
          : '—';
      cells.push(
        `<text x="${(x + cellW / 2).toFixed(1)}" y="${(y + 10.5).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="700" fill="${fg}">${topLabel}</text>
         <text x="${(x + cellW / 2).toFixed(1)}" y="${(y + 21).toFixed(1)}" text-anchor="middle" font-size="8" fill="${fg}">${subLabel}</text>`
      );
    }
  });

  const legendY = svgH - 6;
  const legend = `
    <rect x="8" y="${legendY - 8}" width="8" height="8" rx="1.5" fill="#f1f5f9" stroke="#e2e8f0" />
    <text x="20" y="${legendY - 1}" font-size="8.5" fill="#64748b">No log</text>
    <rect x="64" y="${legendY - 8}" width="8" height="8" rx="1.5" fill="#dbeafe" stroke="#93c5fd" />
    <text x="76" y="${legendY - 1}" font-size="8.5" fill="#64748b">Sleep/Habits only</text>
    <rect x="164" y="${legendY - 8}" width="8" height="8" rx="1.5" fill="#dcfce7" stroke="#bbf7d0" />
    <text x="176" y="${legendY - 1}" font-size="8.5" fill="#64748b">Partial</text>
    <rect x="216" y="${legendY - 8}" width="8" height="8" rx="1.5" fill="#bbf7d0" stroke="#86efac" />
    <text x="228" y="${legendY - 1}" font-size="8.5" fill="#64748b">Good</text>
    <rect x="262" y="${legendY - 8}" width="8" height="8" rx="1.5" fill="#4ade80" stroke="#22c55e" />
    <text x="274" y="${legendY - 1}" font-size="8.5" fill="#64748b">Great (6+ pillars)</text>
  `;

  return `<svg viewBox="0 0 ${w} ${svgH}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${svgH}" fill="#ffffff" />
    ${cells.join('')}
    ${legend}
  </svg>`;
}

const PDF_DSA_RESULT_LABELS: Record<string, string> = {
  alone: 'Solved alone',
  hint: 'Used hint',
  solution: 'Saw solution',
  failed: 'Failed',
};

function buildDsaProblemsPerDaySvg(statement: Statement): string {
  const w = 660;
  const h = 155;
  const padL = 34;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const series = statement.dsa.dailySeries;
  const maxVal = Math.max(1, ...series.map((d) => d.problems));
  const slotW = plotW / Math.max(1, series.length);
  const barW = Math.max(2, Math.min(18, slotW * 0.64));

  const grid: string[] = [];
  for (let tick = 0; tick <= maxVal; tick += Math.max(1, Math.ceil(maxVal / 3))) {
    const y = padT + plotH - (tick / maxVal) * plotH;
    grid.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />`,
      `<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="#64748b">${tick}</text>`
    );
  }

  const bars: string[] = [];
  const xLabels: string[] = [];
  const labelStride = Math.max(1, Math.ceil(series.length / 10));

  series.forEach((pt, idx) => {
    const cx = padL + idx * slotW + slotW / 2;
    const x = cx - barW / 2;
    if (pt.problems > 0) {
      const revCount = Math.min(pt.revisions, pt.problems);
      const firstCount = pt.problems - revCount;
      const revH = (revCount / maxVal) * plotH;
      const firstH = (firstCount / maxVal) * plotH;

      if (firstCount > 0) {
        bars.push(
          `<rect x="${x.toFixed(1)}" y="${(padT + plotH - revH - firstH).toFixed(1)}" width="${barW.toFixed(1)}" height="${firstH.toFixed(1)}" fill="#f59e0b" rx="1.5" />`
        );
      }
      if (revCount > 0) {
        bars.push(
          `<rect x="${x.toFixed(1)}" y="${(padT + plotH - revH).toFixed(1)}" width="${barW.toFixed(1)}" height="${revH.toFixed(1)}" fill="#4f46e5" rx="1.5" />`
        );
      }
    }
    if (idx % labelStride === 0 || idx === series.length - 1) {
      xLabels.push(
        `<text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="8" fill="#64748b">${esc(pt.date.slice(5))}</text>`
      );
    }
  });

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${grid.join('')}
    ${bars.join('')}
    ${xLabels.join('')}
  </svg>`;
}

function buildDsaConfidenceTrendSvg(statement: Statement): string {
  const w = 660;
  const h = 155;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const series = statement.dsa.dailySeries;
  const stepX = series.length > 1 ? plotW / (series.length - 1) : 0;

  const grid = [1, 2, 3, 4, 5]
    .map((val) => {
      const y = padT + plotH - ((val - 1) / 4) * plotH;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />
        <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="#64748b">${val}</text>
      `;
    })
    .join('');

  const paths: string[] = [];
  let currentPath: string[] = [];
  const dots: string[] = [];
  const xLabels: string[] = [];
  const labelStride = Math.max(1, Math.ceil(series.length / 10));

  series.forEach((pt, idx) => {
    const x = series.length > 1 ? padL + idx * stepX : padL + plotW / 2;
    if (pt.avgConfidence !== null) {
      const clamped = Math.max(1, Math.min(5, pt.avgConfidence));
      const y = padT + plotH - ((clamped - 1) / 4) * plotH;
      currentPath.push(`${currentPath.length === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
      const fill = clamped >= 4 ? '#16a34a' : clamped >= 3 ? '#d97706' : '#dc2626';
      dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${fill}" stroke="#ffffff" stroke-width="0.8" />`);
    } else if (currentPath.length > 0) {
      paths.push(`<path d="${currentPath.join(' ')}" fill="none" stroke="#4f46e5" stroke-width="2" />`);
      currentPath = [];
    }
    if (idx % labelStride === 0 || idx === series.length - 1) {
      xLabels.push(
        `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="8" fill="#64748b">${esc(pt.date.slice(5))}</text>`
      );
    }
  });
  if (currentPath.length > 0) {
    paths.push(`<path d="${currentPath.join(' ')}" fill="none" stroke="#4f46e5" stroke-width="2" />`);
  }

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${grid}
    ${paths.join('')}
    ${dots.join('')}
    ${xLabels.join('')}
  </svg>`;
}

function buildDsaDifficultySplitSvg(statement: Statement): string {
  const w = 310;
  const h = 92;
  const split = statement.totals.dsa.difficultySplit;
  const total = split.Easy + split.Medium + split.Hard + split.Unspecified;

  if (total === 0) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
      <text x="12" y="48" font-size="10" fill="#64748b">No DSA problems logged in this period.</text>
    </svg>`;
  }

  const segments = [
    { label: 'Easy', count: split.Easy, color: '#22c55e' },
    { label: 'Medium', count: split.Medium, color: '#f59e0b' },
    { label: 'Hard', count: split.Hard, color: '#ef4444' },
    { label: 'Unset', count: split.Unspecified, color: '#94a3b8' },
  ];

  const barX = 10;
  const barY = 14;
  const barW = w - 20;
  const barH = 22;
  let cursorX = barX;
  const rects: string[] = [];

  segments.forEach((seg) => {
    if (seg.count <= 0) return;
    const segW = (seg.count / total) * barW;
    rects.push(
      `<rect x="${cursorX.toFixed(1)}" y="${barY}" width="${segW.toFixed(1)}" height="${barH}" fill="${seg.color}" />`
    );
    cursorX += segW;
  });

  const legend = segments
    .map((seg, i) => {
      const lx = 10 + i * 74;
      return `
        <rect x="${lx}" y="54" width="8" height="8" rx="1.5" fill="${seg.color}" />
        <text x="${lx + 12}" y="61.5" font-size="8.5" fill="#334155">${seg.label}: ${seg.count}</text>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${rects.join('')}
    ${legend}
  </svg>`;
}

function buildDsaWeakTopicsSvg(statement: Statement): string {
  const weak = statement.totals.dsa.weakTopics.slice(0, 6);
  const w = 310;
  const rowH = 20;
  const h = Math.max(92, 18 + weak.length * rowH);

  if (weak.length === 0) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
      <text x="12" y="48" font-size="9.5" fill="#64748b">No weak topics with ≥2 entries in this period.</text>
    </svg>`;
  }

  const labelW = 92;
  const barAreaW = w - labelW - 68;
  const rows = weak
    .map((topic, idx) => {
      const y = 10 + idx * rowH;
      const conf = topic.avgConfidence ?? 0;
      const fillW = Math.max(4, (Math.min(5, Math.max(0, conf)) / 5) * barAreaW);
      const color = conf <= 2.5 ? '#ef4444' : conf <= 3.5 ? '#f59e0b' : '#3b82f6';
      const confText = topic.avgConfidence !== null ? `${topic.avgConfidence}/5` : '—';
      return `
        <text x="8" y="${y + 11}" font-size="8.5" font-weight="600" fill="#1e293b">${esc(topic.topic.slice(0, 14))}</text>
        <rect x="${labelW}" y="${y + 3}" width="${barAreaW}" height="10" rx="2" fill="#f1f5f9" />
        <rect x="${labelW}" y="${y + 3}" width="${fillW.toFixed(1)}" height="10" rx="2" fill="${color}" />
        <text x="${labelW + barAreaW + 6}" y="${y + 11}" font-size="8" fill="#475569">${confText} (${topic.count})</text>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />
    ${rows}
  </svg>`;
}

export function buildPdfHtml(statement: Statement): string {
  const s = statement;

  const compRows: Array<{ label: string; cur: string; prev: string; delta: ReturnType<typeof fmtDeltaArrow> }> = [];
  if (s.include.sleep) {
    const c = s.comparison.sleep;
    compRows.push(
      {
        label: 'Avg Sleep Duration',
        cur: c.avgAsleepMinutes.current !== null ? formatDurationMinutes(c.avgAsleepMinutes.current) : '—',
        prev: c.avgAsleepMinutes.previous !== null ? formatDurationMinutes(c.avgAsleepMinutes.previous) : '—',
        delta: fmtDeltaArrow(
          c.avgAsleepMinutes.delta !== null ? Number((c.avgAsleepMinutes.delta / 60).toFixed(2)) : null,
          'h'
        ),
      },
      {
        label: 'Avg Sleep Score v2',
        cur: c.avgScore.current !== null ? `${c.avgScore.current}/100` : '—',
        prev: c.avgScore.previous !== null ? `${c.avgScore.previous}/100` : '—',
        delta: fmtDeltaArrow(c.avgScore.delta, ' pts'),
      },
      {
        label: 'Avg Daytime Energy',
        cur: c.avgEnergy.current !== null ? `${c.avgEnergy.current}/10` : '—',
        prev: c.avgEnergy.previous !== null ? `${c.avgEnergy.previous}/10` : '—',
        delta: fmtDeltaArrow(c.avgEnergy.delta, ''),
      },
      {
        label: 'Sleep Debt at End',
        cur: c.closingDebtMinutes.current !== null ? formatDurationMinutes(c.closingDebtMinutes.current) : '—',
        prev: c.closingDebtMinutes.previous !== null ? formatDurationMinutes(c.closingDebtMinutes.previous) : '—',
        delta: fmtDeltaArrow(
          c.closingDebtMinutes.delta !== null ? Number((c.closingDebtMinutes.delta / 60).toFixed(2)) : null,
          'h',
          true
        ),
      }
    );
  }
  if (s.include.journal) {
    const j = s.comparison.journal;
    compRows.push(
      {
        label: 'Journal Consistency',
        cur: j.consistencyPct.current !== null ? `${j.consistencyPct.current}%` : '—',
        prev: j.consistencyPct.previous !== null ? `${j.consistencyPct.previous}%` : '—',
        delta: fmtDeltaArrow(j.consistencyPct.delta, '%'),
      },
      {
        label: 'Avg Pillars Done',
        cur: j.avgPillarsDone.current !== null ? `${j.avgPillarsDone.current}` : '—',
        prev: j.avgPillarsDone.previous !== null ? `${j.avgPillarsDone.previous}` : '—',
        delta: fmtDeltaArrow(j.avgPillarsDone.delta, ''),
      }
    );
  }
  if (s.include.habits) {
    const h = s.comparison.habits;
    compRows.push({
      label: 'Habit Completion',
      cur: h.overallCompletionPct.current !== null ? `${h.overallCompletionPct.current}%` : '—',
      prev: h.overallCompletionPct.previous !== null ? `${h.overallCompletionPct.previous}%` : '—',
      delta: fmtDeltaArrow(h.overallCompletionPct.delta, '%'),
    });
  }
  if (s.include.dsa) {
    const d = s.comparison.dsa;
    compRows.push(
      {
        label: 'DSA Problems',
        cur: d.problems.current !== null ? `${d.problems.current}` : '—',
        prev: d.problems.previous !== null ? `${d.problems.previous}` : '—',
        delta: fmtDeltaArrow(d.problems.delta, ''),
      },
      {
        label: 'DSA Avg Confidence',
        cur: d.avgConfidence.current !== null ? `${d.avgConfidence.current}/5` : '—',
        prev: d.avgConfidence.previous !== null ? `${d.avgConfidence.previous}/5` : '—',
        delta: fmtDeltaArrow(d.avgConfidence.delta, ''),
      },
      {
        label: 'DSA Avg AI Score',
        cur: d.avgAiScore.current !== null ? `${d.avgAiScore.current}/10` : '—',
        prev: d.avgAiScore.previous !== null ? `${d.avgAiScore.previous}/10` : '—',
        delta: fmtDeltaArrow(d.avgAiScore.delta, ''),
      }
    );
  }
  if (s.include.dailyChecklist) {
    const dc = s.comparison.dailyChecklist;
    compRows.push({
      label: 'Checklist Completion',
      cur: dc.avgCompletionPct.current !== null ? `${dc.avgCompletionPct.current}%` : '—',
      prev: dc.avgCompletionPct.previous !== null ? `${dc.avgCompletionPct.previous}%` : '—',
      delta: fmtDeltaArrow(dc.avgCompletionPct.delta, '%'),
    });
  }

  const ledgerBodyRows = s.dailyRows
    .map((row) => {
      const badgeCls =
        row.status === 'Locked' ? 'locked' : row.status === 'Logged' ? 'logged' : 'empty';
      const sleepCells = s.include.sleep
        ? `<td>${row.sleep ? `${esc(row.sleep.sleepAt)}–${esc(row.sleep.wakeAt)}` : '—'}</td>
           <td class="num">${row.sleep ? esc(fmtHM(row.sleep.totalMinutes)) : '—'}</td>
           <td class="num ${row.sleep ? (row.sleep.deficitMinutes < 0 ? 'neg' : 'pos') : 'muted'}">${row.sleep ? esc(formatSignedDurationMinutes(row.sleep.deficitMinutes)) : '—'}</td>
           <td class="num">${row.runningSleepDebtMinutes !== null ? esc(fmtHM(row.runningSleepDebtMinutes)) : '—'}</td>
           <td class="num">${row.sleep ? row.sleep.score : '—'}</td>
           <td class="num">${row.sleep ? row.sleep.avgEnergy : '—'}</td>`
        : '';
      const journalCells = s.include.journal
        ? `<td class="num">${row.journal ? `${row.journal.pillarsDone}/${row.journal.pillarsTotal}` : '—'}</td>
           <td class="num">${row.journal ? `${row.journal.habitsDone}/${row.journal.habitsTotal}` : '—'}</td>`
        : '';
      const habitCells = s.include.habits
        ? `<td class="num">${row.habits ? `${row.habits.doneCount}/${row.habits.dueCount}` : '—'}</td>`
        : '';
      const dsaCells = s.include.dsa
        ? `<td class="num">${row.dsa ? `${row.dsa.problemsCount} (${row.dsa.minutes}m)` : '—'}</td>`
        : '';
      const checklistCells = s.include.dailyChecklist
        ? `<td class="num">${row.dailyChecklist ? `${row.dailyChecklist.doneCount}/${row.dailyChecklist.totalCount} (${row.dailyChecklist.pct}%)` : '—'}</td>`
        : '';
      return `<tr>
        <td class="nowrap"><strong>${esc(row.date)}</strong> <span class="muted">${esc(row.dayOfWeek)}</span></td>
        <td><span class="badge ${badgeCls}">${esc(row.status)}</span></td>
        ${sleepCells}${journalCells}${habitCells}${dsaCells}${checklistCells}
      </tr>`;
    })
    .join('');

  const sleepTotalsCells = s.include.sleep
    ? `<td>${s.totals.sleep.loggedDays} nights</td>
       <td class="num">${s.totals.sleep.avgAsleepMinutes !== null ? `Avg ${esc(fmtHM(s.totals.sleep.avgAsleepMinutes))}` : '—'}</td>
       <td class="num ${s.totals.sleep.totalDeficitMinutes < 0 ? 'neg' : 'pos'}">${esc(formatSignedDurationMinutes(s.totals.sleep.totalDeficitMinutes))}</td>
       <td class="num">End ${esc(fmtHM(s.closing.sleepDebtMinutes))}</td>
       <td class="num">${s.totals.sleep.avgScore ?? '—'}</td>
       <td class="num">${s.totals.sleep.avgEnergy ?? '—'}</td>`
    : '';
  const journalTotalsCells = s.include.journal
    ? `<td class="num">${s.totals.journal.avgPillarsDone !== null ? `Avg ${s.totals.journal.avgPillarsDone}` : '—'}</td>
       <td class="num">${s.totals.journal.avgHabitsPct !== null ? `${s.totals.journal.avgHabitsPct}%` : '—'}</td>`
    : '';
  const habitTotalsCells = s.include.habits
    ? `<td class="num">${s.totals.habits.overallCompletionPct !== null ? `${s.totals.habits.overallCompletionPct}%` : '—'}</td>`
    : '';
  const dsaTotalsCells = s.include.dsa
    ? `<td class="num">${s.totals.dsa.problems} (${esc(fmtHM(s.totals.dsa.totalMinutes))})</td>`
    : '';

  // Optional Journal Text Section (STRICTLY omitted when shareSafe is true)
  let journalEntriesHtml = '';
  if (!s.shareSafe && s.include.journal) {
    const cards = s.dailyRows
      .filter((r) => r.journal && r.journal.answersCount > 0)
      .map((r) => {
        const j = r.journal!;
        const qItems = s.journalQuestions
          .map((q) => {
            const ans = (j.answers[q.id] ?? '').trim();
            if (!ans) return '';
            return `<div class="j-qa"><div class="j-q">${esc(q.title)}</div><div class="j-a">${esc(ans)}</div></div>`;
          })
          .filter(Boolean)
          .join('');
        const pillarChips = j.pillarNames
          .map((p) => `<span class="chip">${esc(p)}</span>`)
          .join('');
        return `<div class="j-card">
          <div class="j-head">
            <span><strong>${esc(r.date)} (${esc(r.dayOfWeek)})</strong> · <span class="badge ${r.locked ? 'locked' : 'logged'}">${esc(r.status)}</span></span>
            <span class="muted">${j.pillarsDone}/${j.pillarsTotal} pillars · ${j.habitsDone}/${j.habitsTotal} habits</span>
          </div>
          ${pillarChips ? `<div class="chips">${pillarChips}</div>` : ''}
          ${qItems}
        </div>`;
      })
      .join('');

    if (cards) {
      journalEntriesHtml = `<section class="section">
        <h2>Journal Reflections</h2>
        ${cards}
      </section>`;
    }
  }

  let dsaSectionHtml = '';
  if (s.include.dsa) {
    const dt = s.totals.dsa;
    const dsaLogRowsHtml =
      s.dsa.entries.length > 0
        ? s.dsa.entries
            .map((e) => {
              const complexity = [e.claimedTime, e.claimedSpace].filter(Boolean).join(' / ') || '—';
              const improveLabel =
                e.improveTotalCount > 0 ? `${e.improveDoneCount}/${e.improveTotalCount}` : '—';
              return `<tr>
                <td class="nowrap">${esc(e.date)}</td>
                <td class="num">${e.lcNumber !== null ? e.lcNumber : '—'}</td>
                <td><strong>${esc(e.title || 'Untitled problem')}</strong></td>
                <td>${esc(e.difficulty ?? '—')}</td>
                <td>${esc(e.topics.join(', ') || '—')}</td>
                <td>${e.attemptType === 'revision' ? 'Revision' : 'First'}</td>
                <td>${esc(e.result ? (PDF_DSA_RESULT_LABELS[e.result] ?? e.result) : '—')}</td>
                <td class="num">${e.minutes !== null ? `${e.minutes}m` : '—'}</td>
                <td class="num">${e.confidence !== null ? `${e.confidence}/5` : '—'}</td>
                <td>${esc(complexity)}</td>
                <td>${esc(e.mistakeTags.join(', ') || '—')}</td>
                <td class="num">${e.aiScore !== null ? `${e.aiScore}/10` : '—'}</td>
                <td>${esc(e.appliedPrevious ?? '—')}</td>
                <td class="num">${improveLabel}</td>
              </tr>`;
            })
            .join('')
        : '<tr><td colspan="14" class="muted">No DSA entries logged in this period.</td></tr>';

    let aiReportsAppendixHtml = '';
    if (!s.shareSafe) {
      const reportCards = s.dsa.entries
        .filter(
          (e) =>
            e.aiReport.trim().length > 0 ||
            e.improveItems.length > 0 ||
            e.improveNext.trim().length > 0 ||
            e.notes.trim().length > 0
        )
        .map((e) => {
          const problemTitle =
            e.lcNumber !== null
              ? `#${e.lcNumber} ${e.title || 'Untitled problem'}`
              : e.title || 'Untitled problem';
          const improveHtml =
            e.improveItems.length > 0
              ? `<div class="j-qa"><div class="j-q">Improve Checklist (${e.improveDoneCount}/${e.improveTotalCount})</div><div class="j-a">${e.improveItems.map((it) => `${it.done ? '[x]' : '[ ]'} ${esc(it.text)}`).join('\n')}</div></div>`
              : e.improveNext.trim()
                ? `<div class="j-qa"><div class="j-q">Improve Next</div><div class="j-a">${esc(e.improveNext)}</div></div>`
                : '';
          const reportHtml = e.aiReport.trim()
            ? `<div class="j-qa"><div class="j-q">AI Report${e.aiTool ? ` (${esc(e.aiTool)})` : ''}</div><div class="j-a">${esc(e.aiReport)}</div></div>`
            : '';
          const notesHtml = e.notes.trim()
            ? `<div class="j-qa"><div class="j-q">Notes</div><div class="j-a">${esc(e.notes)}</div></div>`
            : '';
          return `<div class="j-card">
            <div class="j-head">
              <span><strong>${esc(e.date)} · ${esc(problemTitle)}</strong></span>
              <span class="muted">${e.aiScore !== null ? `AI ${e.aiScore}/10` : 'No AI score'}${e.confidence !== null ? ` · Conf ${e.confidence}/5` : ''}</span>
            </div>
            ${improveHtml}
            ${reportHtml}
            ${notesHtml}
          </div>`;
        })
        .join('');

      if (reportCards) {
        aiReportsAppendixHtml = `<section class="section">
          <h2>AI Reports Appendix</h2>
          ${reportCards}
        </section>`;
      }
    }

    dsaSectionHtml = `<section class="section">
      <h2>DSA Practice Summary</h2>
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">DSA Problems</div>
          <div class="kpi-value">${dt.problems} solved (${dt.uniqueProblems} unique)</div>
          <div class="kpi-note">${dt.revisions} revisions · ${dt.revisionsDueCount} due</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">DSA Practice Time</div>
          <div class="kpi-value">${esc(fmtHM(dt.totalMinutes))}</div>
          <div class="kpi-note">Avg ${dt.avgMinutes !== null ? `${dt.avgMinutes}m` : '—'} · ${dt.loggedDays} active days</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Confidence &amp; Streak</div>
          <div class="kpi-value">${dt.avgConfidence !== null ? `${dt.avgConfidence}/5` : '—'}</div>
          <div class="kpi-note">Streak ${dt.currentStreak}d · Best ${dt.longestStreak}d</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">AI &amp; Weekly Goal</div>
          <div class="kpi-value">${dt.avgAiScore !== null ? `${dt.avgAiScore}/10 AI` : '— AI'} · ${dt.adviceAppliedRatePct !== null ? `${dt.adviceAppliedRatePct}% applied` : '—'}</div>
          <div class="kpi-note">Weekly goal hit ${dt.weeklyGoalHitRatePct !== null ? `${dt.weeklyGoalHitRatePct}%` : '—'} (${dt.weeklyGoal}/wk)</div>
        </div>
      </div>

      <div class="charts-stack">
        <div class="chart-box">
          <div class="chart-title">DSA Problems per Day (Amber: First · Indigo: Revision)</div>
          ${buildDsaProblemsPerDaySvg(s)}
        </div>
        <div class="chart-box">
          <div class="chart-title">DSA Confidence Trend (1–5)</div>
          ${buildDsaConfidenceTrendSvg(s)}
        </div>
      </div>

      <div class="two-col">
        <div class="chart-box">
          <div class="chart-title">Difficulty Split</div>
          ${buildDsaDifficultySplitSvg(s)}
        </div>
        <div class="chart-box">
          <div class="chart-title">Weak Topics (Avg Confidence, min 2 entries)</div>
          ${buildDsaWeakTopicsSvg(s)}
        </div>
      </div>

      <h2>DSA Log</h2>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th class="num">LC #</th>
            <th>Title</th>
            <th>Diff</th>
            <th>Topics</th>
            <th>Attempt</th>
            <th>Result</th>
            <th class="num">Min</th>
            <th class="num">Conf</th>
            <th>Complexity</th>
            <th>Mistakes</th>
            <th class="num">AI</th>
            <th>Applied</th>
            <th class="num">Improve</th>
          </tr>
        </thead>
        <tbody>
          ${dsaLogRowsHtml}
        </tbody>
      </table>
    </section>
    ${aiReportsAppendixHtml}`;
  }

  let checklistSectionHtml = '';
  if (s.include.dailyChecklist) {
    const dcT = s.totals.dailyChecklist;
    const dcRowsHtml =
      s.dailyChecklist.days.length > 0
        ? s.dailyChecklist.days
            .map((d) => {
              const missedCol = s.shareSafe
                ? ''
                : `<td>${esc(d.missedTexts.join(', ') || 'None')}</td>`;
              return `<tr>
                <td class="nowrap">${esc(d.date)}</td>
                <td class="num">${d.doneCount}</td>
                <td class="num">${d.totalCount}</td>
                <td class="num">${d.pct}%</td>
                <td class="num">${d.autoCount}</td>
                ${missedCol}
              </tr>`;
            })
            .join('')
        : `<tr><td colspan="${s.shareSafe ? 5 : 6}" class="muted">No checklist days logged in this period.</td></tr>`;

    const svgBars = (() => {
      const daysList = s.dailyChecklist.days;
      if (daysList.length === 0) return '<p class="muted">No checklist data in range.</p>';
      const w = 680;
      const h = 110;
      const padL = 26;
      const padB = 18;
      const innerW = w - padL - 10;
      const innerH = h - padB - 10;
      const barW = Math.max(3, Math.floor(innerW / Math.max(1, daysList.length)) - 2);
      const step = innerW / Math.max(1, daysList.length);
      const rects = daysList
        .map((d, idx) => {
          const x = Math.round(padL + idx * step);
          const barH = Math.round((d.pct / 100) * innerH);
          const y = 10 + innerH - barH;
          const fill =
            d.pct >= dcT.thresholdPct ? '#10b981' : d.pct >= 40 ? '#f59e0b' : '#f43f5e';
          return `<rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="2" fill="${fill}" />`;
        })
        .join('');
      return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Daily checklist completion chart">
        <line x1="${padL}" y1="10" x2="${padL}" y2="${10 + innerH}" stroke="#cbd5e1" stroke-width="1" />
        <line x1="${padL}" y1="${10 + innerH}" x2="${w - 10}" y2="${10 + innerH}" stroke="#cbd5e1" stroke-width="1" />
        ${rects}
      </svg>`;
    })();

    checklistSectionHtml = `<section class="section">
      <h2>Daily Checklist Summary</h2>
      <div class="kpi-grid" style="margin-bottom:12px;">
        <div class="kpi">
          <div class="kpi-label">Logged Days</div>
          <div class="kpi-value">${dcT.loggedDays}</div>
          <div class="kpi-note">${dcT.goalMetDays} reached >= ${dcT.thresholdPct}%</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Avg Completion</div>
          <div class="kpi-value">${dcT.avgCompletionPct !== null ? `${dcT.avgCompletionPct}%` : '—'}</div>
          <div class="kpi-note">${dcT.completedTasks}/${dcT.totalTasks} tasks</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Current Streak</div>
          <div class="kpi-value">${dcT.currentStreak}d</div>
          <div class="kpi-note">Best: ${dcT.bestStreak}d</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Auto-ticked</div>
          <div class="kpi-value">${dcT.autoCompletedTasks}</div>
          <div class="kpi-note">Verified automatically</div>
        </div>
      </div>

      <div class="chart-box" style="margin-bottom:14px;">
        <div class="chart-title">Daily Checklist Completion (%)</div>
        ${svgBars}
      </div>

      <h2>Daily Checklist Log</h2>
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th class="num">Done</th>
            <th class="num">Total</th>
            <th class="num">Completion</th>
            <th class="num">Auto</th>
            ${s.shareSafe ? '' : '<th>Missed Tasks</th>'}
          </tr>
        </thead>
        <tbody>
          ${dcRowsHtml}
        </tbody>
      </table>
    </section>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:;" />
  <title>UR_SPACE Report · ${esc(s.period.from)} to ${esc(s.period.to)}</title>
  <style>
    @font-face {
      font-family: 'Inter';
      font-style: normal;
      font-weight: 100 900;
      font-display: swap;
      src: url('${interWoff2DataUrl}') format('woff2');
    }
    @page {
      size: A4 portrait;
      margin: 12mm 10mm 14mm 10mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px 20px;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 10.5px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-title {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.03em;
      margin: 0;
      color: #0f172a;
    }
    .brand-sub {
      font-size: 10.5px;
      color: #475569;
      margin: 2px 0 0;
    }
    .meta {
      text-align: right;
      font-size: 9.5px;
      color: #334155;
      line-height: 1.5;
    }
    .pill-safe {
      display: inline-block;
      margin-top: 3px;
      padding: 1px 7px;
      border-radius: 999px;
      background: #dcfce7;
      color: #166534;
      border: 1px solid #86efac;
      font-size: 8.5px;
      font-weight: 700;
    }
    .balance-box {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .balance-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 12px;
    }
    .balance-card h3 {
      margin: 0 0 6px;
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #475569;
    }
    .balance-grid {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      font-size: 10px;
    }
    .balance-grid strong {
      display: block;
      font-size: 12.5px;
      color: #0f172a;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      border-radius: 8px;
      padding: 8px 10px;
    }
    .kpi-label {
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
      font-weight: 600;
    }
    .kpi-value {
      font-size: 13.5px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
    }
    .kpi-note {
      font-size: 8.5px;
      color: #64748b;
      margin-top: 1px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .panel {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 11px;
      background: #ffffff;
      break-inside: avoid;
    }
    h2 {
      font-size: 11.5px;
      font-weight: 700;
      color: #0f172a;
      margin: 0 0 7px;
      padding-bottom: 4px;
      border-bottom: 1px solid #e2e8f0;
    }
    .section { margin-bottom: 12px; }
    .hl-list { margin: 0; padding: 0; list-style: none; font-size: 9.5px; }
    .hl-list li { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px dashed #e2e8f0; }
    .hl-list li:last-child { border-bottom: none; }
    .charts-stack { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    .chart-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .chart-title {
      font-size: 10px;
      font-weight: 700;
      color: #1e293b;
      margin: 0 0 4px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9px;
      background: #ffffff;
    }
    thead { display: table-header-group; }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 4px 6px;
      text-align: left;
      vertical-align: middle;
    }
    th {
      background: #e2e8f0;
      color: #0f172a;
      font-weight: 700;
      font-size: 8.5px;
    }
    tbody tr:nth-child(even) td { background: #f8fafc; }
    tr.totals-row td {
      background: #e0e7ff !important;
      font-weight: 700;
      border-top: 2px solid #94a3b8;
    }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }
    .pos { color: #15803d; font-weight: 600; }
    .neg { color: #b91c1c; font-weight: 600; }
    .neutral { color: #334155; font-weight: 600; }
    .muted { color: #64748b; }
    .badge {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 999px;
      font-size: 8px;
      font-weight: 700;
    }
    .badge.logged { background: #dcfce7; color: #166534; }
    .badge.locked { background: #dbeafe; color: #1e40af; }
    .badge.empty { background: #f1f5f9; color: #64748b; }
    .j-card {
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      padding: 7px 10px;
      margin-bottom: 7px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .j-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
      font-size: 9.5px;
    }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
    .chip {
      padding: 1px 6px;
      border-radius: 999px;
      background: #e0e7ff;
      color: #1e3a8a;
      font-size: 8px;
      font-weight: 600;
    }
    .j-qa { margin-top: 4px; }
    .j-q { font-size: 8.5px; font-weight: 700; color: #334155; }
    .j-a { font-size: 9px; color: #0f172a; white-space: pre-wrap; word-break: break-word; }
    .disclaimer {
      margin-top: 14px;
      padding: 8px 10px;
      border-top: 1.5px solid #cbd5e1;
      background: #f8fafc;
      font-size: 8.5px;
      color: #475569;
      display: flex;
      justify-content: space-between;
      gap: 10px;
      break-inside: avoid;
    }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <div class="brand">
      <svg width="34" height="34" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="34" height="34" rx="9" fill="#eef2ff" stroke="#4f46e5" stroke-width="1.5" />
        <path d="M10 12v8a8 8 0 0 0 16 0v-8" fill="none" stroke="#4f46e5" stroke-width="2.6" stroke-linecap="round" />
        <circle cx="18" cy="11" r="2.2" fill="#059669" />
      </svg>
      <div>
        <h1 class="brand-title">UR_SPACE · Personal Report</h1>
        <p class="brand-sub"><strong>${esc(s.holderName)}</strong> · ${esc(s.period.label)} (${s.period.loggedDays} logged / ${s.period.totalDays} days)</p>
      </div>
    </div>
    <div class="meta">
      <div><strong>Report ID:</strong> ${esc(s.statementId)}</div>
      <div><strong>Generated:</strong> ${esc(s.generatedAt.slice(0, 10))}</div>
      ${s.shareSafe ? '<span class="pill-safe">Share-Safe Mode (No Free Text)</span>' : ''}
    </div>
  </header>

  <section class="section">
    <h2>Period at a Glance</h2>
    <div class="balance-box">
      <div class="balance-card">
        <h3>Start of period (${esc(s.period.from)})</h3>
        <div class="balance-grid">
          <div><span class="muted">Sleep Debt</span><strong>${esc(formatDurationMinutes(s.opening.sleepDebtMinutes))}</strong></div>
          <div><span class="muted">7-Day Debt</span><strong>${esc(formatDurationMinutes(s.opening.sevenDaySleepDebtMinutes))}</strong></div>
          <div><span class="muted">Journal Streak</span><strong>${s.opening.journalStreakDays}d</strong></div>
        </div>
      </div>
      <div class="balance-card">
        <h3>End of period (${esc(s.period.to)})</h3>
        <div class="balance-grid">
          <div><span class="muted">Sleep Debt</span><strong>${esc(formatDurationMinutes(s.closing.sleepDebtMinutes))}</strong></div>
          <div><span class="muted">7-Day Debt</span><strong>${esc(formatDurationMinutes(s.closing.sevenDaySleepDebtMinutes))}</strong></div>
          <div><span class="muted">Journal Streak</span><strong>${s.closing.journalStreakDays}d</strong></div>
        </div>
      </div>
    </div>
  </section>

  <section class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Logged Coverage</div>
      <div class="kpi-value">${s.period.loggedDays} / ${s.period.totalDays} d</div>
      <div class="kpi-note">${s.period.emptyDays} empty days</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Avg Sleep &amp; Score</div>
      <div class="kpi-value">${s.totals.sleep.avgAsleepMinutes !== null ? esc(formatDurationMinutes(s.totals.sleep.avgAsleepMinutes)) : '—'} · ${s.totals.sleep.avgScore ?? '—'}</div>
      <div class="kpi-note">Avg energy ${s.totals.sleep.avgEnergy ?? '—'}/10</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Journal Consistency</div>
      <div class="kpi-value">${s.include.journal ? `${s.totals.journal.consistencyPct}%` : '—'}</div>
      <div class="kpi-note">Avg pillars ${s.totals.journal.avgPillarsDone ?? '—'}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Habit Completion</div>
      <div class="kpi-value">${s.include.habits && s.totals.habits.overallCompletionPct !== null ? `${s.totals.habits.overallCompletionPct}%` : '—'}</div>
      <div class="kpi-note">${s.totals.habits.trackedDays} active days</div>
    </div>
  </section>

  <section class="two-col">
    <div class="panel">
      <h2>Highlights</h2>
      <ul class="hl-list">
        <li><span class="muted">Best Week</span><strong>${s.highlights.bestWeek ? `${esc(s.highlights.bestWeek.label)} (${esc(s.highlights.bestWeek.metricLabel)})` : 'N/A'}</strong></li>
        <li><span class="muted">Longest Streak</span><strong>${s.highlights.longestStreak ? `${s.highlights.longestStreak.days}d (${esc(s.highlights.longestStreak.from)} → ${esc(s.highlights.longestStreak.to)})` : 'N/A'}</strong></li>
        <li><span class="muted">Worst Sleep Night</span><strong>${s.highlights.worstSleepNight ? `${esc(s.highlights.worstSleepNight.date)} (${s.highlights.worstSleepNight.score}/100)` : 'N/A'}</strong></li>
        <li><span class="muted">Most Regular Week</span><strong>${s.highlights.mostRegularWeek ? `${esc(s.highlights.mostRegularWeek.label)} (±${s.highlights.mostRegularWeek.avgShiftMinutes}m)` : 'N/A'}</strong></li>
      </ul>
    </div>
    <div class="panel">
      <h2>vs Previous Period (${esc(s.comparison.previousFrom)} → ${esc(s.comparison.previousTo)})</h2>
      <table>
        <thead><tr><th>Metric</th><th class="num">Current</th><th class="num">Prev</th><th class="num">Delta</th></tr></thead>
        <tbody>
          ${
            compRows.length > 0
              ? compRows
                  .map(
                    (c) => `<tr><td>${esc(c.label)}</td><td class="num">${esc(c.cur)}</td><td class="num">${esc(c.prev)}</td><td class="num ${c.delta.cls}">${esc(c.delta.text)}</td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="4" class="muted">No sections selected</td></tr>'
          }
        </tbody>
      </table>
    </div>
  </section>

  <section class="charts-stack">
    ${
      s.include.sleep
        ? `<div class="chart-box">
            <div class="chart-title">Hours Asleep vs Daily Goal (${s.dailyRows.length} days)</div>
            ${buildHoursAsleepSvg(s)}
          </div>
          <div class="chart-box">
            <div class="chart-title">Sleep Score v2 Trend (0–100)</div>
            ${buildScoreTrendSvg(s)}
          </div>`
        : ''
    }
    <div class="chart-box">
      <div class="chart-title">Daily Life Pillars &amp; Activity Heatmap</div>
      ${buildPillarsHeatmapSvg(s)}
    </div>
  </section>

  <section class="section">
    <h2>Daily Log</h2>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Status</th>
          ${s.include.sleep ? '<th>Bed–Wake</th><th class="num">Asleep</th><th class="num">Goal Δ</th><th class="num">Sleep Debt (cumulative)</th><th class="num">Score</th><th class="num">Energy</th>' : ''}
          ${s.include.journal ? '<th class="num">Pillars</th><th class="num">Habits</th>' : ''}
          ${s.include.habits ? '<th class="num">Tracker</th>' : ''}
          ${s.include.dsa ? '<th class="num">DSA</th>' : ''}
          ${s.include.dailyChecklist ? '<th class="num">Checklist</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${ledgerBodyRows}
        <tr class="totals-row">
          <td>Totals / Summary</td>
          <td>${s.period.loggedDays}/${s.period.totalDays} logged</td>
          ${sleepTotalsCells}${journalTotalsCells}${habitTotalsCells}${dsaTotalsCells}${
            s.include.dailyChecklist
              ? `<td class="num">${s.totals.dailyChecklist.avgCompletionPct !== null ? `Avg ${s.totals.dailyChecklist.avgCompletionPct}%` : '—'}</td>`
              : ''
          }
        </tr>
      </tbody>
    </table>
  </section>

  ${dsaSectionHtml}

  ${checklistSectionHtml}

  ${journalEntriesHtml}

  <footer class="disclaimer">
    <span>General guidance, not medical advice. Sleep Score v2 &amp; debt figures summarize personal logs offline.</span>
    <span>UR_SPACE v${esc(s.appVersion)} · Report ${esc(s.statementId)}</span>
  </footer>
</body>
</html>`;
}
