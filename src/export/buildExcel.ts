import type ExcelJS from 'exceljs';
import { formatDurationMinutes, parseTimeToMinutes } from '../utils/sleepAnalytics';
import type { Statement, StatementRollup } from './statementData';

const COLORS = {
  ink: 'FF0F172A',
  mutedInk: 'FF475569',
  headerFill: 'FFE2E8F0',
  subHeaderFill: 'FFF1F5F9',
  zebraFill: 'FFF8FAFC',
  white: 'FFFFFFFF',
  border: 'FFCBD5E1',
  accentLight: 'FFE0E7FF',
  accentInk: 'FF1E3A8A',
  greenInk: 'FF15803D',
  greenFill: 'FFDCFCE7',
  redInk: 'FFB91C1C',
  redFill: 'FFFEE2E2',
  amberInk: 'FF92400E',
  amberFill: 'FFFEF3C7',
  blueInk: 'FF075985',
  blueFill: 'FFE0F2FE',
} as const;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

function toExcelDate(dateKey: string): Date | string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!parts) return dateKey;
  return new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
}

function minutesToExcelTime(minutes: number): number {
  return Math.max(0, minutes) / 1440;
}

function colLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function applyPrintSetup(ws: ExcelJS.Worksheet, repeatHeaderRowSpec = '1:1'): void {
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: repeatHeaderRowSpec,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
  ws.headerFooter = {
    differentFirst: false,
    differentOddEven: false,
    oddFooter: '&LUR_SPACE Personal Report&CGeneral guidance, not medical advice.&RPage &P of &N',
    evenFooter: '&LUR_SPACE Personal Report&CGeneral guidance, not medical advice.&RPage &P of &N',
  };
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 24;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { bold: true, size: 10, color: { argb: COLORS.ink } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: COLORS.headerFill },
    };
    cell.border = {
      ...THIN_BORDER,
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  }
}

function styleDataBandRow(row: ExcelJS.Row, colCount: number, isEven: boolean): void {
  const bg = isEven ? COLORS.zebraFill : COLORS.white;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    if (!cell.font) {
      cell.font = { size: 10, color: { argb: COLORS.ink } };
    } else if (!cell.font.color) {
      cell.font = { ...cell.font, color: { argb: COLORS.ink } };
    }
    if (!cell.fill) {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: bg },
      };
    }
    cell.border = THIN_BORDER;
    if (!cell.alignment) {
      cell.alignment = { vertical: 'middle' };
    }
  }
}

function styleFooterSummaryRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 21;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { ...(cell.font ?? {}), bold: true, size: 10, color: { argb: COLORS.ink } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: COLORS.subHeaderFill },
    };
    cell.border = {
      ...THIN_BORDER,
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    };
    if (!cell.alignment) {
      cell.alignment = { vertical: 'middle' };
    }
  }
}

function applySubtotalTotalsAndAverages(args: {
  ws: ExcelJS.Worksheet;
  firstDataRow: number;
  lastDataRow: number;
  colCount: number;
  sumCols?: number[];
  avgCols?: number[];
  timeCols?: number[];
  integerCols?: number[];
  decimalCols?: number[];
}): void {
  const {
    ws,
    firstDataRow,
    lastDataRow,
    colCount,
    sumCols = [],
    avgCols = [],
    timeCols = [],
    integerCols = [],
    decimalCols = [],
  } = args;

  if (lastDataRow < firstDataRow) return;

  const totalsRowIdx = lastDataRow + 1;
  const totalsRow = ws.getRow(totalsRowIdx);
  totalsRow.getCell(1).value = 'Totals (Filtered)';
  totalsRow.getCell(2).value = { formula: `SUBTOTAL(103,A${firstDataRow}:A${lastDataRow})` };
  totalsRow.getCell(2).numFmt = '#,##0" rows"';

  for (const colIdx of sumCols) {
    const col = colLetter(colIdx);
    const cell = totalsRow.getCell(colIdx);
    cell.value = { formula: `SUBTOTAL(109,${col}${firstDataRow}:${col}${lastDataRow})` };
    if (timeCols.includes(colIdx)) cell.numFmt = '[h]:mm';
    else if (integerCols.includes(colIdx)) cell.numFmt = '#,##0';
    else cell.numFmt = '0.00';
  }
  styleFooterSummaryRow(totalsRow, colCount);

  const avgRowIdx = totalsRowIdx + 1;
  const avgRow = ws.getRow(avgRowIdx);
  avgRow.getCell(1).value = 'Averages (Filtered)';

  for (const colIdx of avgCols) {
    const col = colLetter(colIdx);
    const cell = avgRow.getCell(colIdx);
    cell.value = { formula: `SUBTOTAL(101,${col}${firstDataRow}:${col}${lastDataRow})` };
    if (timeCols.includes(colIdx)) cell.numFmt = '[h]:mm';
    else if (integerCols.includes(colIdx)) cell.numFmt = '0.0';
    else if (decimalCols.includes(colIdx)) cell.numFmt = '0.00';
    else cell.numFmt = '0.0';
  }
  styleFooterSummaryRow(avgRow, colCount);
}

function finalizeTableSheet(args: {
  ws: ExcelJS.Worksheet;
  headerRowNumber: number;
  lastDataRow: number;
  colCount: number;
  columnWidths: number[];
}): void {
  const { ws, headerRowNumber, lastDataRow, colCount, columnWidths } = args;
  for (let i = 0; i < columnWidths.length; i++) {
    ws.getColumn(i + 1).width = columnWidths[i];
  }
  ws.views = [{ state: 'frozen', ySplit: headerRowNumber }];
  if (lastDataRow >= headerRowNumber) {
    ws.autoFilter = {
      from: { row: headerRowNumber, column: 1 },
      to: { row: Math.max(headerRowNumber, lastDataRow), column: colCount },
    };
  }
  applyPrintSetup(ws, `1:${headerRowNumber}`);
}

function renderOffscreenChartPng(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): Uint8Array | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

  draw(ctx, width, height);

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1];
  if (!base64) return null;
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function buildSleepHoursVsGoalChartPng(statement: Statement): Uint8Array | null {
  const points = statement.dailyRows.map((r) => ({
    date: r.date.slice(5),
    hours: r.sleep ? r.sleep.totalMinutes / 60 : null,
    goalHours: r.sleep ? r.sleep.goalMinutes / 60 : statement.sleepGoalMinutes / 60,
  }));
  return renderOffscreenChartPng(640, 260, (ctx, w, h) => {
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('Sleep Hours Asleep vs Daily Goal', 16, 24);

    const padL = 44;
    const padR = 16;
    const padT = 40;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxY = 12;

    // Gridlines
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    for (let hr = 0; hr <= 12; hr += 3) {
      const y = padT + plotH - (hr / maxY) * plotH;
      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = '#64748B';
      ctx.fillText(`${hr}h`, padL - 6, y + 3);
    }

    if (points.length === 0) return;
    const slotW = plotW / points.length;
    const barW = Math.max(3, Math.min(22, slotW * 0.68));

    // Bars
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (pt.hours !== null) {
        const barH = Math.min(plotH, (pt.hours / maxY) * plotH);
        const x = padL + i * slotW + (slotW - barW) / 2;
        const y = padT + plotH - barH;
        ctx.fillStyle = pt.hours >= pt.goalHours ? '#059669' : '#6366F1';
        ctx.fillRect(x, y, barW, barH);
      }
      if (points.length <= 16 || i % Math.ceil(points.length / 10) === 0) {
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.fillText(pt.date, padL + i * slotW + slotW / 2, h - 14);
      }
    }

    // Goal dashed line
    const avgGoal =
      points.reduce((s, p) => s + p.goalHours, 0) / Math.max(1, points.length);
    const goalY = padT + plotH - Math.min(1, avgGoal / maxY) * plotH;
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(padL, goalY);
    ctx.lineTo(w - padR, goalY);
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.fillStyle = '#DC2626';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(`Goal ${avgGoal.toFixed(1)}h`, w - padR, Math.max(padT + 10, goalY - 5));
  });
}

function buildSleepScoreLineChartPng(statement: Statement): Uint8Array | null {
  const points = statement.dailyRows.map((r) => ({
    date: r.date.slice(5),
    score: r.sleep ? r.sleep.score : null,
  }));
  return renderOffscreenChartPng(640, 260, (ctx, w, h) => {
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('Sleep Score v2 Trend (0–100)', 16, 24);

    const padL = 44;
    const padR = 16;
    const padT = 40;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    for (const val of [0, 25, 50, 75, 100]) {
      const y = padT + plotH - (val / 100) * plotH;
      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = '#64748B';
      ctx.fillText(String(val), padL - 6, y + 3);
    }

    if (points.length === 0) return;
    const stepX = points.length > 1 ? plotW / (points.length - 1) : 0;

    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i < points.length; i++) {
      const sc = points[i].score;
      const x = points.length > 1 ? padL + i * stepX : padL + plotW / 2;
      if (sc !== null) {
        const y = padT + plotH - (sc / 100) * plotH;
        if (!penDown) {
          ctx.moveTo(x, y);
          penDown = true;
        } else {
          ctx.lineTo(x, y);
        }
      } else {
        penDown = false;
      }
    }
    ctx.stroke();

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const x = points.length > 1 ? padL + i * stepX : padL + plotW / 2;
      if (pt.score !== null) {
        const y = padT + plotH - (pt.score / 100) * plotH;
        ctx.fillStyle = pt.score >= 80 ? '#16A34A' : pt.score >= 60 ? '#D97706' : '#DC2626';
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (points.length <= 16 || i % Math.ceil(points.length / 10) === 0) {
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.fillText(pt.date, x, h - 14);
      }
    }
  });
}

function buildDsaTrendChartPng(statement: Statement): Uint8Array | null {
  const series = statement.dsa.dailySeries;
  if (series.length === 0) return null;
  const maxProblems = Math.max(1, ...series.map((d) => d.problems));

  return renderOffscreenChartPng(640, 260, (ctx, w, h) => {
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('DSA Problems per Day (Bars) & Avg Confidence 1–5 (Line)', 16, 24);

    const padL = 40;
    const padR = 40;
    const padT = 40;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const slotW = plotW / Math.max(1, series.length);
    const barW = Math.max(3, Math.min(20, slotW * 0.6));

    ctx.font = '10px sans-serif';
    for (let tick = 1; tick <= 5; tick++) {
      const y = padT + plotH - ((tick - 1) / 4) * plotH;
      ctx.strokeStyle = '#E2E8F0';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.fillText(`${tick}`, w - padR + 6, y + 3);
    }

    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'right';
    ctx.fillText('0', padL - 6, padT + plotH + 3);
    ctx.fillText(String(maxProblems), padL - 6, padT + 6);

    for (let i = 0; i < series.length; i++) {
      const pt = series[i];
      const cx = padL + i * slotW + slotW / 2;
      if (pt.problems > 0) {
        const barH = (pt.problems / maxProblems) * (plotH * 0.85);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(cx - barW / 2, padT + plotH - barH, barW, barH);
      }
      if (series.length <= 16 || i % Math.ceil(series.length / 10) === 0) {
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.fillText(pt.date.slice(5), cx, h - 14);
      }
    }

    ctx.strokeStyle = '#4F46E5';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i < series.length; i++) {
      const conf = series[i].avgConfidence;
      const cx = padL + i * slotW + slotW / 2;
      if (conf !== null) {
        const y = padT + plotH - ((Math.max(1, Math.min(5, conf)) - 1) / 4) * plotH;
        if (!penDown) {
          ctx.moveTo(cx, y);
          penDown = true;
        } else {
          ctx.lineTo(cx, y);
        }
      } else {
        penDown = false;
      }
    }
    ctx.stroke();

    for (let i = 0; i < series.length; i++) {
      const conf = series[i].avgConfidence;
      if (conf === null) continue;
      const cx = padL + i * slotW + slotW / 2;
      const y = padT + plotH - ((Math.max(1, Math.min(5, conf)) - 1) / 4) * plotH;
      ctx.fillStyle = '#4F46E5';
      ctx.beginPath();
      ctx.arc(cx, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function buildPillarsHeatmapChartPng(statement: Statement): Uint8Array | null {
  const days = statement.dailyRows;
  return renderOffscreenChartPng(640, 220, (ctx, w) => {
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('Daily Life Pillars & Activity Heatmap', 16, 24);

    if (days.length === 0) return;

    const cols = Math.min(15, Math.max(7, Math.ceil(days.length / 3)));
    const rows = Math.ceil(days.length / cols);
    const padX = 16;
    const padY = 42;
    const cellW = Math.floor((w - padX * 2 - (cols - 1) * 4) / cols);
    const cellH = Math.min(34, Math.floor((156 - (rows - 1) * 4) / rows));

    for (let i = 0; i < days.length; i++) {
      const rIdx = Math.floor(i / cols);
      const cIdx = i % cols;
      const x = padX + cIdx * (cellW + 4);
      const y = padY + rIdx * (cellH + 4);
      const day = days[i];

      let bg = '#F1F5F9';
      let fg = '#64748B';
      if (day.journal) {
        const ratio =
          day.journal.pillarsTotal > 0 ? day.journal.pillarsDone / day.journal.pillarsTotal : 0;
        if (ratio >= 0.75) {
          bg = '#86EFAC';
          fg = '#14532D';
        } else if (ratio >= 0.45) {
          bg = '#BBF7D0';
          fg = '#166534';
        } else if (ratio > 0) {
          bg = '#DCFCE7';
          fg = '#166534';
        } else {
          bg = '#E2E8F0';
          fg = '#334155';
        }
      } else if (day.sleep || day.habitsLogged) {
        bg = '#DBEAFE';
        fg = '#1E3A8A';
      }

      ctx.fillStyle = bg;
      ctx.fillRect(x, y, cellW, cellH);
      ctx.strokeStyle = '#CBD5E1';
      ctx.strokeRect(x, y, cellW, cellH);

      ctx.fillStyle = fg;
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      const valText = day.journal
        ? `${day.journal.pillarsDone}P`
        : day.sleep
          ? `${day.sleep.score}S`
          : '—';
      ctx.fillText(day.date.slice(8), x + cellW / 2, y + Math.min(13, cellH / 2 - 1));
      ctx.font = '9px sans-serif';
      ctx.fillText(valText, x + cellW / 2, y + Math.min(25, cellH - 4));
    }
  });
}

function formatComparisonArrow(delta: number | null, suffix = '', invertGood = false): {
  text: string;
  argb: string;
} {
  if (delta === null) return { text: '—', argb: COLORS.mutedInk };
  if (delta === 0) return { text: `→ 0${suffix}`, argb: COLORS.ink };
  const isUp = delta > 0;
  const good = invertGood ? !isUp : isUp;
  const arrow = isUp ? '↑' : '↓';
  const sign = isUp ? '+' : '';
  return {
    text: `${arrow} ${sign}${delta}${suffix}`,
    argb: good ? COLORS.greenInk : COLORS.redInk,
  };
}

function buildSummarySheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Summary');
  ws.views = [{ showGridLines: true }];

  // Title Block (dark text on light fill)
  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'UR_SPACE PERSONAL REPORT';
  titleCell.font = { bold: true, size: 16, color: { argb: COLORS.ink } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.accentLight } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:F2');
  const subCell = ws.getCell('A2');
  subCell.value = `Name: ${statement.holderName}   |   Period: ${statement.period.label}   |   Report ID: ${statement.statementId}${statement.shareSafe ? '   |   Share-Safe Mode' : ''}`;
  subCell.font = { size: 10, color: { argb: COLORS.mutedInk } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.subHeaderFill } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 22;

  // KPI Tiles (rows 4..5 and 7..8)
  const tiles: Array<{ label: string; value: string; note?: string }> = [
    {
      label: 'Period Coverage',
      value: `${statement.period.loggedDays} / ${statement.period.totalDays} days`,
      note: `${statement.period.emptyDays} empty`,
    },
    {
      label: 'Sleep Debt (Start → End)',
      value: `${formatDurationMinutes(statement.opening.sleepDebtMinutes)} → ${formatDurationMinutes(statement.closing.sleepDebtMinutes)}`,
      note: `7d rolling at end: ${formatDurationMinutes(statement.closing.sevenDaySleepDebtMinutes)}`,
    },
    {
      label: 'Avg Sleep & Score',
      value: `${statement.totals.sleep.avgAsleepMinutes !== null ? formatDurationMinutes(statement.totals.sleep.avgAsleepMinutes) : '—'} · ${statement.totals.sleep.avgScore ?? '—'}`,
      note: `Avg energy ${statement.totals.sleep.avgEnergy ?? '—'}/10`,
    },
    {
      label: 'Journal Streak (Start → End)',
      value: `${statement.opening.journalStreakDays}d → ${statement.closing.journalStreakDays}d`,
      note: `Avg pillars ${statement.totals.journal.avgPillarsDone ?? '—'}`,
    },
    {
      label: 'Habit Completion',
      value:
        statement.totals.habits.overallCompletionPct !== null
          ? `${statement.totals.habits.overallCompletionPct}%`
          : '—',
      note: `${statement.totals.habits.trackedDays} active days`,
    },
    {
      label: 'Report Fingerprint',
      value: statement.statementId,
      note: `Generated ${statement.generatedAt.slice(0, 10)}`,
    },
  ];

  if (statement.include.dsa) {
    const d = statement.totals.dsa;
    tiles.push(
      {
        label: 'DSA Solved & Unique',
        value: `${d.problems} problems (${d.uniqueProblems} unique)`,
        note: `${d.revisions} revisions · ${d.revisionsDueCount} due`,
      },
      {
        label: 'DSA Confidence & Time',
        value: `${d.avgConfidence !== null ? `${d.avgConfidence}/5 conf` : '— conf'} · ${formatDurationMinutes(d.totalMinutes)}`,
        note: `Avg ${d.avgMinutes !== null ? `${d.avgMinutes}m` : '—'} · Streak ${d.currentStreak}d (best ${d.longestStreak}d)`,
      },
      {
        label: 'DSA AI & Goal',
        value: `${d.avgAiScore !== null ? `${d.avgAiScore}/10 AI` : '— AI'} · ${d.adviceAppliedRatePct !== null ? `${d.adviceAppliedRatePct}% applied` : '—'}`,
        note: `Goal hit rate ${d.weeklyGoalHitRatePct !== null ? `${d.weeklyGoalHitRatePct}%` : '—'}`,
      }
    );
  }
  if (statement.include.dailyChecklist) {
    const dc = statement.totals.dailyChecklist;
    tiles.push({
      label: 'Daily Checklist',
      value: dc.avgCompletionPct !== null ? `${dc.avgCompletionPct}% avg (${dc.loggedDays}d)` : `${dc.loggedDays}d`,
      note: `${dc.completedTasks}/${dc.totalTasks} tasks · Streak ${dc.currentStreak}d (best ${dc.bestStreak}d)`,
    });
  }

  tiles.forEach((tile, idx) => {
    const rowGroup = Math.floor(idx / 3);
    const col = (idx % 3) * 2 + 1;
    const baseRow = 4 + rowGroup * 3;
    ws.mergeCells(baseRow, col, baseRow, col + 1);
    ws.mergeCells(baseRow + 1, col, baseRow + 1, col + 1);

    const lblCell = ws.getCell(baseRow, col);
    lblCell.value = tile.label;
    lblCell.font = { bold: true, size: 9, color: { argb: COLORS.mutedInk } };
    lblCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.zebraFill } };
    lblCell.border = { top: THIN_BORDER.top, left: THIN_BORDER.left, right: THIN_BORDER.right };

    const valCell = ws.getCell(baseRow + 1, col);
    valCell.value = tile.note ? `${tile.value} (${tile.note})` : tile.value;
    valCell.font = { bold: true, size: 11, color: { argb: COLORS.ink } };
    valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.white } };
    valCell.border = { bottom: THIN_BORDER.bottom, left: THIN_BORDER.left, right: THIN_BORDER.right };
  });
  const tileGroupCount = Math.ceil(tiles.length / 3);
  for (let g = 0; g < tileGroupCount; g++) {
    ws.getRow(4 + g * 3).height = 18;
    ws.getRow(5 + g * 3).height = 24;
  }

  // Highlights section
  const highlightsRow = 4 + tileGroupCount * 3;
  ws.getCell(highlightsRow, 1).value = 'Period Highlights';
  ws.getCell(highlightsRow, 1).font = { bold: true, size: 12, color: { argb: COLORS.ink } };

  const highlightHeader = ws.getRow(highlightsRow + 1);
  highlightHeader.values = ['Highlight', 'Detail', 'Metric'];
  ws.mergeCells(highlightsRow + 1, 3, highlightsRow + 1, 6);
  styleHeaderRow(highlightHeader, 6);

  const highlightRows: Array<[string, string, string]> = [
    [
      'Best Week',
      statement.highlights.bestWeek ? statement.highlights.bestWeek.label : 'N/A',
      statement.highlights.bestWeek ? statement.highlights.bestWeek.metricLabel : '—',
    ],
    [
      'Longest Streak (in period)',
      statement.highlights.longestStreak
        ? `${statement.highlights.longestStreak.from} to ${statement.highlights.longestStreak.to}`
        : 'N/A',
      statement.highlights.longestStreak ? `${statement.highlights.longestStreak.days} days (${statement.highlights.longestStreak.domain})` : '—',
    ],
    [
      'Worst Sleep Night',
      statement.highlights.worstSleepNight ? statement.highlights.worstSleepNight.date : 'N/A',
      statement.highlights.worstSleepNight
        ? `Score ${statement.highlights.worstSleepNight.score}/100 · ${formatDurationMinutes(statement.highlights.worstSleepNight.totalMinutes)}`
        : '—',
    ],
    [
      'Most Regular Week',
      statement.highlights.mostRegularWeek ? statement.highlights.mostRegularWeek.label : 'N/A',
      statement.highlights.mostRegularWeek
        ? `±${statement.highlights.mostRegularWeek.avgShiftMinutes}m avg schedule shift`
        : '—',
    ],
  ];

  highlightRows.forEach(([name, detail, metric], idx) => {
    const rIdx = highlightsRow + 2 + idx;
    ws.mergeCells(rIdx, 3, rIdx, 6);
    const row = ws.getRow(rIdx);
    row.getCell(1).value = name;
    row.getCell(1).font = { bold: true, size: 10, color: { argb: COLORS.ink } };
    row.getCell(2).value = detail;
    row.getCell(3).value = metric;
    styleDataBandRow(row, 6, idx % 2 === 1);
  });

  // Comparison table
  const compTitleRow = highlightsRow + 2 + highlightRows.length + 1;
  ws.getCell(compTitleRow, 1).value = `Period Comparison (vs Previous ${statement.period.totalDays} Days: ${statement.comparison.previousFrom} to ${statement.comparison.previousTo})`;
  ws.getCell(compTitleRow, 1).font = { bold: true, size: 12, color: { argb: COLORS.ink } };

  const compHeader = ws.getRow(compTitleRow + 1);
  compHeader.values = ['Metric', 'Current', 'Previous', 'Delta (Arrows)', 'Notes'];
  ws.mergeCells(compTitleRow + 1, 5, compTitleRow + 1, 6);
  styleHeaderRow(compHeader, 6);

  const compEntries: Array<{
    label: string;
    cur: string;
    prev: string;
    arrow: { text: string; argb: string };
    note: string;
  }> = [];

  if (statement.include.sleep) {
    const c = statement.comparison.sleep;
    compEntries.push(
      {
        label: 'Sleep Avg Asleep',
        cur: c.avgAsleepMinutes.current !== null ? formatDurationMinutes(c.avgAsleepMinutes.current) : '—',
        prev: c.avgAsleepMinutes.previous !== null ? formatDurationMinutes(c.avgAsleepMinutes.previous) : '—',
        arrow: formatComparisonArrow(
          c.avgAsleepMinutes.delta !== null ? Number((c.avgAsleepMinutes.delta / 60).toFixed(2)) : null,
          'h'
        ),
        note: 'Duration change',
      },
      {
        label: 'Avg Sleep Score',
        cur: c.avgScore.current !== null ? `${c.avgScore.current}` : '—',
        prev: c.avgScore.previous !== null ? `${c.avgScore.previous}` : '—',
        arrow: formatComparisonArrow(c.avgScore.delta, ' pts'),
        note: 'Sleep Score v2',
      },
      {
        label: 'Avg Daytime Energy',
        cur: c.avgEnergy.current !== null ? `${c.avgEnergy.current}/10` : '—',
        prev: c.avgEnergy.previous !== null ? `${c.avgEnergy.previous}/10` : '—',
        arrow: formatComparisonArrow(c.avgEnergy.delta, ''),
        note: 'Morning–Night avg',
      },
      {
        label: 'Sleep Debt at End',
        cur: c.closingDebtMinutes.current !== null ? formatDurationMinutes(c.closingDebtMinutes.current) : '—',
        prev: c.closingDebtMinutes.previous !== null ? formatDurationMinutes(c.closingDebtMinutes.previous) : '—',
        arrow: formatComparisonArrow(
          c.closingDebtMinutes.delta !== null ? Number((c.closingDebtMinutes.delta / 60).toFixed(2)) : null,
          'h',
          true
        ),
        note: 'Lower debt is better',
      }
    );
  }
  if (statement.include.journal) {
    const j = statement.comparison.journal;
    compEntries.push(
      {
        label: 'Journal Consistency',
        cur: j.consistencyPct.current !== null ? `${j.consistencyPct.current}%` : '—',
        prev: j.consistencyPct.previous !== null ? `${j.consistencyPct.previous}%` : '—',
        arrow: formatComparisonArrow(j.consistencyPct.delta, '%'),
        note: 'Logged days ratio',
      },
      {
        label: 'Avg Pillars Done',
        cur: j.avgPillarsDone.current !== null ? `${j.avgPillarsDone.current}` : '—',
        prev: j.avgPillarsDone.previous !== null ? `${j.avgPillarsDone.previous}` : '—',
        arrow: formatComparisonArrow(j.avgPillarsDone.delta, ''),
        note: 'Daily life pillars',
      }
    );
  }
  if (statement.include.habits) {
    const h = statement.comparison.habits;
    compEntries.push({
      label: 'Habit Completion %',
      cur: h.overallCompletionPct.current !== null ? `${h.overallCompletionPct.current}%` : '—',
      prev: h.overallCompletionPct.previous !== null ? `${h.overallCompletionPct.previous}%` : '—',
      arrow: formatComparisonArrow(h.overallCompletionPct.delta, '%'),
      note: 'Tracked habits done / due',
    });
  }
  if (statement.include.dsa) {
    const d = statement.comparison.dsa;
    compEntries.push(
      {
        label: 'DSA Problems Solved',
        cur: d.problems.current !== null ? `${d.problems.current}` : '—',
        prev: d.problems.previous !== null ? `${d.problems.previous}` : '—',
        arrow: formatComparisonArrow(d.problems.delta, ''),
        note: 'Non-blank entries',
      },
      {
        label: 'DSA Avg Confidence',
        cur: d.avgConfidence.current !== null ? `${d.avgConfidence.current}/5` : '—',
        prev: d.avgConfidence.previous !== null ? `${d.avgConfidence.previous}/5` : '—',
        arrow: formatComparisonArrow(d.avgConfidence.delta, ''),
        note: '1–5 self rating',
      },
      {
        label: 'DSA Avg AI Score',
        cur: d.avgAiScore.current !== null ? `${d.avgAiScore.current}/10` : '—',
        prev: d.avgAiScore.previous !== null ? `${d.avgAiScore.previous}/10` : '—',
        arrow: formatComparisonArrow(d.avgAiScore.delta, ''),
        note: 'Rated attempts',
      }
    );
  }
  if (statement.include.dailyChecklist) {
    const dc = statement.comparison.dailyChecklist;
    compEntries.push({
      label: 'Daily Checklist %',
      cur: dc.avgCompletionPct.current !== null ? `${dc.avgCompletionPct.current}%` : '—',
      prev: dc.avgCompletionPct.previous !== null ? `${dc.avgCompletionPct.previous}%` : '—',
      arrow: formatComparisonArrow(dc.avgCompletionPct.delta, '%'),
      note: 'Average daily task completion',
    });
  }

  const compDataStartRow = compTitleRow + 2;
  compEntries.forEach((item, idx) => {
    const rIdx = compDataStartRow + idx;
    ws.mergeCells(rIdx, 5, rIdx, 6);
    const row = ws.getRow(rIdx);
    row.getCell(1).value = item.label;
    row.getCell(2).value = item.cur;
    row.getCell(3).value = item.prev;
    row.getCell(4).value = item.arrow.text;
    row.getCell(4).font = { bold: true, size: 10, color: { argb: item.arrow.argb } };
    row.getCell(5).value = item.note;
    styleDataBandRow(row, 6, idx % 2 === 1);
  });

  // Embed offscreen chart PNGs (row below comparison table)
  const chartStartRow = compDataStartRow + compEntries.length + 2;
  const chart1 = statement.include.sleep ? buildSleepHoursVsGoalChartPng(statement) : null;
  const chart2 = statement.include.sleep ? buildSleepScoreLineChartPng(statement) : null;
  const chart3 = statement.include.journal ? buildPillarsHeatmapChartPng(statement) : null;
  const chart4 = statement.include.dsa ? buildDsaTrendChartPng(statement) : null;

  let nextRow = chartStartRow;
  const embedChart = (png: Uint8Array | null, colStart0: number, heightPx: number) => {
    if (!png) return;
    // ExcelJS browser bundle accepts Uint8Array/ArrayBuffer or base64 cleanly via base64 string
    let binary = '';
    for (let i = 0; i < png.length; i++) {
      binary += String.fromCharCode(png[i]);
    }
    const base64 = btoa(binary);
    const imgId = wb.addImage({
      base64,
      extension: 'png',
    });
    ws.addImage(imgId, {
      tl: { col: colStart0, row: nextRow },
      ext: { width: 520, height: heightPx },
    });
  };

  if (chart1 || chart2 || chart3 || chart4) {
    ws.getCell(nextRow, 1).value = 'Visual Trends';
    ws.getCell(nextRow, 1).font = { bold: true, size: 12, color: { argb: COLORS.ink } };
    nextRow += 1;
    if (chart1) {
      embedChart(chart1, 0, 210);
      if (chart2) {
        embedChart(chart2, 3.2, 210);
      }
      nextRow += 12;
    } else if (chart2) {
      embedChart(chart2, 0, 210);
      nextRow += 12;
    }
    if (chart3 || chart4) {
      if (chart3) {
        embedChart(chart3, 0, 180);
        if (chart4) {
          embedChart(chart4, 3.2, 210);
        }
      } else if (chart4) {
        embedChart(chart4, 0, 210);
      }
    }
  }

  ws.columns = [
    { width: 28 },
    { width: 22 },
    { width: 20 },
    { width: 18 },
    { width: 18 },
    { width: 22 },
  ];
  applyPrintSetup(ws, '1:2');
}

function buildSleepLedgerSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Sleep Log');
  const headers = [
    'Date',
    'Day',
    'Status',
    'Locked',
    'Sleep At',
    'Wake At',
    'Asleep',
    'Main Sleep',
    'In Bed',
    'Nap',
    'Goal',
    'Deficit / Surplus (h)',
    'Sleep Debt (cumulative)',
    'Avg Energy',
    'Sleep Score',
    'Triggers / Notes',
  ];
  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dailyRows.length; i++) {
    const d = statement.dailyRows[i];
    const row = ws.getRow(rowIdx);
    const s = d.sleep;

    row.getCell(1).value = toExcelDate(d.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';
    row.getCell(2).value = d.dayOfWeek;
    row.getCell(3).value = d.status;
    row.getCell(4).value = d.locked ? 'Locked' : '';

    if (s) {
      row.getCell(5).value = parseTimeToMinutes(s.sleepAt) / 1440;
      row.getCell(5).numFmt = 'hh:mm';
      row.getCell(6).value = parseTimeToMinutes(s.wakeAt) / 1440;
      row.getCell(6).numFmt = 'hh:mm';

      row.getCell(7).value = minutesToExcelTime(s.totalMinutes);
      row.getCell(7).numFmt = '[h]:mm';
      row.getCell(8).value = minutesToExcelTime(s.mainSleepMinutes);
      row.getCell(8).numFmt = '[h]:mm';
      row.getCell(9).value = minutesToExcelTime(s.timeInBedMinutes);
      row.getCell(9).numFmt = '[h]:mm';
      row.getCell(10).value = minutesToExcelTime(s.napMinutes);
      row.getCell(10).numFmt = '[h]:mm';
      row.getCell(11).value = minutesToExcelTime(s.goalMinutes);
      row.getCell(11).numFmt = '[h]:mm';

      const deficitHours = Number((s.deficitMinutes / 60).toFixed(2));
      row.getCell(12).value = deficitHours;
      row.getCell(12).numFmt = '+0.00"h";-0.00"h";0.00"h"';
      row.getCell(12).font = {
        bold: true,
        size: 10,
        color: { argb: deficitHours < 0 ? COLORS.redInk : COLORS.greenInk },
      };

      if (d.runningSleepDebtMinutes !== null) {
        row.getCell(13).value = minutesToExcelTime(d.runningSleepDebtMinutes);
        row.getCell(13).numFmt = '[h]:mm';
      }

      row.getCell(14).value = s.avgEnergy;
      row.getCell(14).numFmt = '0.0';
      row.getCell(15).value = s.score;
      row.getCell(15).numFmt = '0';

      const trigList: string[] = [];
      if (s.triggers.lateCaffeine) trigList.push('Caffeine');
      if (s.triggers.screensBeforeBed) trigList.push('Screens');
      if (s.triggers.lateWorkout) trigList.push('Workout');
      if (s.triggers.heavyLateMeal) trigList.push('Heavy meal');
      if (!statement.shareSafe && s.customTrigger) trigList.push(s.customTrigger);
      row.getCell(16).value = trigList.join(', ');
    } else if (d.runningSleepDebtMinutes !== null) {
      row.getCell(13).value = minutesToExcelTime(d.runningSleepDebtMinutes);
      row.getCell(13).numFmt = '[h]:mm';
    }

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [7, 8, 9, 10, 11, 12],
      avgCols: [7, 8, 9, 10, 11, 12, 13, 14, 15],
      timeCols: [7, 8, 9, 10, 11, 13],
      decimalCols: [12, 14, 15],
    });

    // Data bars on Asleep hours (column G)
    ws.addConditionalFormatting({
      ref: `G${firstDataRow}:G${lastDataRow}`,
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          showValue: true,
          gradient: false,
          cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 0.5 }],
        },
      ],
    });

    // 3-color scale on Sleep Score (column O)
    ws.addConditionalFormatting({
      ref: `O${firstDataRow}:O${lastDataRow}`,
      rules: [
        {
          type: 'colorScale',
          priority: 2,
          cfvo: [
            { type: 'num', value: 30 },
            { type: 'num', value: 70 },
            { type: 'num', value: 95 },
          ],
          color: [
            { argb: 'FFFCA5A5' }, // light red
            { argb: 'FFFDE68A' }, // light amber
            { argb: 'FF86EFAC' }, // light green
          ],
        },
      ],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [14, 7, 10, 9, 10, 10, 10, 11, 10, 9, 9, 18, 13, 11, 12, 28],
  });
}

function buildJournalLedgerSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Journal Log');
  const includeQuestions = !statement.shareSafe;
  const questionCols = includeQuestions ? statement.journalQuestions : [];

  const headers = [
    'Date',
    'Day',
    'Status',
    'Locked',
    'Pillars Done',
    'Pillars Total',
    'Habits Done',
    'Habits Total',
    'Answers Count',
    'Ticked Pillars',
    ...questionCols.map((q) => q.title),
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dailyRows.length; i++) {
    const d = statement.dailyRows[i];
    const row = ws.getRow(rowIdx);
    const j = d.journal;

    row.getCell(1).value = toExcelDate(d.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';
    row.getCell(2).value = d.dayOfWeek;
    row.getCell(3).value = d.status;
    row.getCell(4).value = d.locked ? 'Locked' : '';

    if (j) {
      row.getCell(5).value = j.pillarsDone;
      row.getCell(6).value = j.pillarsTotal;
      row.getCell(7).value = j.habitsDone;
      row.getCell(8).value = j.habitsTotal;
      row.getCell(9).value = j.answersCount;
      row.getCell(10).value = j.pillarNames.join(', ');
      row.getCell(10).alignment = { wrapText: true, vertical: 'top' };

      if (includeQuestions) {
        questionCols.forEach((q, qIdx) => {
          const cell = row.getCell(11 + qIdx);
          cell.value = j.answers[q.id] ?? '';
          cell.alignment = { wrapText: true, vertical: 'top' };
        });
      }
    }

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [5, 7, 9],
      avgCols: [5, 6, 7, 8, 9],
      integerCols: [5, 7, 9],
      decimalCols: [5, 6, 7, 8, 9],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [14, 7, 10, 9, 12, 12, 12, 12, 14, 28, ...questionCols.map(() => 38)],
  });
}

function buildHabitsSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Habits');
  const hCols = statement.habitColumns;
  const multiTracker = new Set(hCols.map((c) => c.trackerId)).size > 1;
  const habitHeaders = hCols.map((c) =>
    multiTracker ? `${c.trackerTitle}: ${c.habitName}` : c.habitName
  );
  const headers = ['Date', 'Day', 'Status', 'Done', 'Due', 'Completion %', ...habitHeaders];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dailyRows.length; i++) {
    const d = statement.dailyRows[i];
    const row = ws.getRow(rowIdx);

    row.getCell(1).value = toExcelDate(d.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';
    row.getCell(2).value = d.dayOfWeek;
    row.getCell(3).value = d.status;

    if (d.habits) {
      row.getCell(4).value = d.habits.doneCount;
      row.getCell(5).value = d.habits.dueCount;
      row.getCell(6).value =
        d.habits.dueCount > 0 ? Number((d.habits.doneCount / d.habits.dueCount).toFixed(3)) : 0;
      row.getCell(6).numFmt = '0%';

      hCols.forEach((col, cIdx) => {
        const cell = row.getCell(7 + cIdx);
        const st = d.habits!.statuses[col.key];
        const cnt = d.habits!.counts[col.key] ?? 0;
        if (st === 'done') {
          cell.value = col.targetCount > 1 ? `✓ (${cnt}/${col.targetCount})` : '✓';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.greenFill } };
          cell.font = { bold: true, size: 10, color: { argb: COLORS.greenInk } };
        } else if (st === 'partial') {
          cell.value = `◐ (${cnt}/${col.targetCount})`;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.amberFill } };
          cell.font = { size: 10, color: { argb: COLORS.amberInk } };
        } else if (st === 'frozen') {
          cell.value = '❄';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.blueFill } };
          cell.font = { size: 10, color: { argb: COLORS.blueInk } };
        } else if (st === 'rest') {
          cell.value = '—';
        } else {
          cell.value = '✗';
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.redFill } };
          cell.font = { size: 10, color: { argb: COLORS.redInk } };
        }
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
    }

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [4, 5],
      avgCols: [4, 6],
      integerCols: [4, 5],
      decimalCols: [4],
    });
    const avgRow = ws.getRow(lastDataRow + 2);
    avgRow.getCell(6).numFmt = '0%';
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [14, 7, 10, 8, 8, 13, ...hCols.map(() => 16)],
  });
}

function buildRollupSheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  rollups: StatementRollup[]
): void {
  const ws = wb.addWorksheet(sheetName);
  const headers = [
    'Key',
    'Period',
    'From',
    'To',
    'Calendar Days',
    'Logged Days',
    'Sleep Logged',
    'Total Sleep',
    'Avg Sleep',
    'Avg Score',
    'Avg Energy',
    'Net Deficit / Surplus (h)',
    'Sleep Debt at End',
    'Schedule Shift (m)',
    'Journal Logged',
    'Avg Pillars',
    'Habit Completion',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  rollups.forEach((r, idx) => {
    const row = ws.getRow(rowIdx);
    row.getCell(1).value = r.key;
    row.getCell(2).value = r.label;
    row.getCell(3).value = toExcelDate(r.from);
    row.getCell(3).numFmt = 'dd mmm yyyy';
    row.getCell(4).value = toExcelDate(r.to);
    row.getCell(4).numFmt = 'dd mmm yyyy';
    row.getCell(5).value = r.calendarDays;
    row.getCell(6).value = r.loggedDays;
    row.getCell(7).value = r.sleepLoggedDays;
    row.getCell(8).value = minutesToExcelTime(r.totalSleepMinutes);
    row.getCell(8).numFmt = '[h]:mm';
    if (r.avgSleepMinutes !== null) {
      row.getCell(9).value = minutesToExcelTime(r.avgSleepMinutes);
      row.getCell(9).numFmt = '[h]:mm';
    }
    if (r.avgSleepScore !== null) {
      row.getCell(10).value = r.avgSleepScore;
      row.getCell(10).numFmt = '0.0';
    }
    if (r.avgEnergy !== null) {
      row.getCell(11).value = r.avgEnergy;
      row.getCell(11).numFmt = '0.0';
    }

    const netHours = Number((r.netDeficitMinutes / 60).toFixed(2));
    row.getCell(12).value = netHours;
    row.getCell(12).numFmt = '+0.00"h";-0.00"h";0.00"h"';
    row.getCell(12).font = {
      bold: true,
      size: 10,
      color: { argb: netHours < 0 ? COLORS.redInk : COLORS.greenInk },
    };

    if (r.closingDebtMinutes !== null) {
      row.getCell(13).value = minutesToExcelTime(r.closingDebtMinutes);
      row.getCell(13).numFmt = '[h]:mm';
    }
    if (r.scheduleRegularityMinutes !== null) {
      row.getCell(14).value = r.scheduleRegularityMinutes;
      row.getCell(14).numFmt = '0';
    }
    row.getCell(15).value = r.journalLoggedDays;
    if (r.avgPillarsDone !== null) {
      row.getCell(16).value = r.avgPillarsDone;
      row.getCell(16).numFmt = '0.0';
    }
    if (r.habitCompletionPct !== null) {
      row.getCell(17).value = Number((r.habitCompletionPct / 100).toFixed(3));
      row.getCell(17).numFmt = '0%';
    }

    styleDataBandRow(row, headers.length, idx % 2 === 1);
    rowIdx += 1;
  });

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [5, 6, 7, 8, 12, 15],
      avgCols: [8, 9, 10, 11, 12, 13, 14, 16, 17],
      timeCols: [8, 9, 13],
      integerCols: [5, 6, 7, 15],
      decimalCols: [10, 11, 12, 14, 16],
    });
    const avgRow = ws.getRow(lastDataRow + 2);
    avgRow.getCell(17).numFmt = '0%';
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [12, 24, 14, 14, 12, 12, 12, 12, 11, 11, 11, 20, 13, 15, 13, 11, 15],
  });
}

function buildCorrelationsSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  if (statement.correlations.hidden) return;
  const ws = wb.addWorksheet('Correlations');

  ws.mergeCells('A1:F1');
  const noteCell = ws.getCell('A1');
  noteCell.value = 'Correlation Analysis — A pattern in your own data, not proof of cause.';
  noteCell.font = { bold: true, size: 12, color: { argb: COLORS.ink } };
  noteCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.amberFill } };
  noteCell.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 24;

  const headerRowNumber = 3;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = ['Metric', 'X Variable', 'Y Variable', 'Sample Size (n)', 'Pearson r', 'Visibility'];
  styleHeaderRow(headerRow, 6);

  const metrics = [
    statement.correlations.asleepVsNextDayPillars,
    statement.correlations.asleepVsAvgEnergy,
  ];
  metrics.forEach((m, idx) => {
    const rIdx = 4 + idx;
    const row = ws.getRow(rIdx);
    row.getCell(1).value = m.label;
    row.getCell(2).value = m.xLabel;
    row.getCell(3).value = m.yLabel;
    row.getCell(4).value = m.n;
    row.getCell(5).value = m.hidden ? 'Hidden (n < 14)' : m.r ?? 'N/A';
    row.getCell(6).value = m.hidden ? 'Hidden' : 'Visible';
    styleDataBandRow(row, 6, idx % 2 === 1);
  });

  // Paired observations for non-hidden metrics
  let nextRow = 7;
  for (const m of metrics) {
    if (m.hidden || m.pairs.length === 0) continue;
    ws.getCell(nextRow, 1).value = `${m.label} — Paired Observations`;
    ws.getCell(nextRow, 1).font = { bold: true, size: 11, color: { argb: COLORS.ink } };
    nextRow += 1;

    const pHeader = ws.getRow(nextRow);
    pHeader.values = ['Date', m.xLabel, m.yLabel];
    styleHeaderRow(pHeader, 3);
    nextRow += 1;

    m.pairs.forEach((p, idx) => {
      const r = ws.getRow(nextRow);
      r.getCell(1).value = toExcelDate(p.date);
      r.getCell(1).numFmt = 'dd mmm yyyy';
      r.getCell(2).value = p.x;
      r.getCell(2).numFmt = '0.00';
      r.getCell(3).value = p.y;
      r.getCell(3).numFmt = '0.0';
      styleDataBandRow(r, 3, idx % 2 === 1);
      nextRow += 1;
    });
    nextRow += 1;
  }

  ws.columns = [
    { width: 38 },
    { width: 16 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
  ];
  applyPrintSetup(ws, '1:3');
}

const DSA_RESULT_LABELS: Record<string, string> = {
  alone: 'Solved alone',
  hint: 'Used hint',
  solution: 'Saw solution',
  failed: 'Failed',
};

function buildDsaLogSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('DSA Log');
  const headers = [
    'Date',
    'LC #',
    'Title',
    'Difficulty',
    'Topics',
    'Attempt Type',
    'Result',
    'Minutes',
    'Confidence',
    'Claimed Time',
    'Claimed Space',
    'Mistake Tags',
    'AI Tool',
    'AI Score',
    'Applied Advice',
    'Improve Done',
    'Improve Total',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dsa.entries.length; i++) {
    const e = statement.dsa.entries[i];
    const row = ws.getRow(rowIdx);

    row.getCell(1).value = toExcelDate(e.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';

    if (e.lcNumber !== null) {
      row.getCell(2).value = e.lcNumber;
      row.getCell(2).numFmt = '0';
    }
    row.getCell(3).value = e.title || 'Untitled problem';
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };

    row.getCell(4).value = e.difficulty ?? '—';
    row.getCell(5).value = e.topics.join(', ');
    row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(6).value = e.attemptType === 'revision' ? 'Revision' : 'First';
    row.getCell(7).value = e.result ? (DSA_RESULT_LABELS[e.result] ?? e.result) : '—';

    if (e.minutes !== null) {
      row.getCell(8).value = e.minutes;
      row.getCell(8).numFmt = '0';
    }
    if (e.confidence !== null) {
      row.getCell(9).value = e.confidence;
      row.getCell(9).numFmt = '0';
    }
    row.getCell(10).value = e.claimedTime || '';
    row.getCell(11).value = e.claimedSpace || '';
    row.getCell(12).value = e.mistakeTags.join(', ');
    row.getCell(12).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(13).value = e.aiTool ?? '';
    if (e.aiScore !== null) {
      row.getCell(14).value = e.aiScore;
      row.getCell(14).numFmt = '0.0';
    }
    row.getCell(15).value = e.appliedPrevious ?? '';
    row.getCell(16).value = e.improveDoneCount;
    row.getCell(16).numFmt = '0';
    row.getCell(17).value = e.improveTotalCount;
    row.getCell(17).numFmt = '0';

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [8, 16, 17],
      avgCols: [8, 9, 14],
      integerCols: [8, 16, 17],
      decimalCols: [8, 9, 14],
    });

    ws.addConditionalFormatting({
      ref: `I${firstDataRow}:I${lastDataRow}`,
      rules: [
        {
          type: 'colorScale',
          priority: 1,
          cfvo: [
            { type: 'num', value: 1 },
            { type: 'num', value: 3 },
            { type: 'num', value: 5 },
          ],
          color: [
            { argb: 'FFFCA5A5' },
            { argb: 'FFFDE68A' },
            { argb: 'FF86EFAC' },
          ],
        },
      ],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [14, 8, 28, 11, 26, 13, 14, 10, 12, 14, 14, 24, 10, 10, 14, 13, 13],
  });
}

function buildDsaTopicsSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('DSA Topics');
  const headers = [
    'Topic',
    'Entries',
    'Rated Entries',
    'Avg Confidence',
    'Fail / Solution Count',
    'Fail / Solution Rate %',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.totals.dsa.allTopics.length; i++) {
    const t = statement.totals.dsa.allTopics[i];
    const row = ws.getRow(rowIdx);
    row.getCell(1).value = t.topic;
    row.getCell(2).value = t.count;
    row.getCell(2).numFmt = '0';
    row.getCell(3).value = t.ratedConfidenceCount;
    row.getCell(3).numFmt = '0';
    if (t.avgConfidence !== null) {
      row.getCell(4).value = t.avgConfidence;
      row.getCell(4).numFmt = '0.00';
    }
    row.getCell(5).value = t.failSolutionCount;
    row.getCell(5).numFmt = '0';
    row.getCell(6).value = t.failSolutionRatePct;
    row.getCell(6).numFmt = '0"%"';

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [2, 3, 5],
      avgCols: [2, 4, 6],
      integerCols: [2, 3, 5],
      decimalCols: [2, 4, 6],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [24, 11, 13, 15, 20, 21],
  });
}

function buildDsaWeeklySheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('DSA Weekly');
  const headers = [
    'Week',
    'From',
    'To',
    'Problems',
    'Revisions',
    'Minutes',
    'Avg Confidence',
    'Weekly Goal',
    'Goal Met',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dsa.weekly.length; i++) {
    const w = statement.dsa.weekly[i];
    const row = ws.getRow(rowIdx);
    row.getCell(1).value = w.label;
    row.getCell(2).value = toExcelDate(w.from);
    row.getCell(2).numFmt = 'dd mmm yyyy';
    row.getCell(3).value = toExcelDate(w.to);
    row.getCell(3).numFmt = 'dd mmm yyyy';
    row.getCell(4).value = w.problems;
    row.getCell(4).numFmt = '0';
    row.getCell(5).value = w.revisions;
    row.getCell(5).numFmt = '0';
    row.getCell(6).value = w.minutes;
    row.getCell(6).numFmt = '0';
    if (w.avgConfidence !== null) {
      row.getCell(7).value = w.avgConfidence;
      row.getCell(7).numFmt = '0.00';
    }
    row.getCell(8).value = w.weeklyGoal;
    row.getCell(8).numFmt = '0';
    row.getCell(9).value = w.metGoal ? 'Yes' : 'No';

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [4, 5, 6],
      avgCols: [4, 5, 6, 7],
      integerCols: [4, 5, 6],
      decimalCols: [4, 5, 6, 7],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [24, 14, 14, 11, 11, 11, 15, 13, 11],
  });
}

function buildDsaReportsSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  if (statement.shareSafe) return;
  const ws = wb.addWorksheet('DSA Reports');
  const headers = [
    'Date',
    'Problem',
    'AI Tool',
    'AI Score',
    'Improve Items',
    'AI Report',
    'Notes',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dsa.entries.length; i++) {
    const e = statement.dsa.entries[i];
    const row = ws.getRow(rowIdx);
    const problemLabel =
      e.lcNumber !== null
        ? `#${e.lcNumber} ${e.title || 'Untitled problem'}`
        : e.title || 'Untitled problem';
    const improveText =
      e.improveItems.length > 0
        ? e.improveItems.map((item) => `${item.done ? '[x]' : '[ ]'} ${item.text}`).join('\n')
        : e.improveNext;

    row.getCell(1).value = toExcelDate(e.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';
    row.getCell(2).value = problemLabel;
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(3).value = e.aiTool ?? '';
    if (e.aiScore !== null) {
      row.getCell(4).value = e.aiScore;
      row.getCell(4).numFmt = '0.0';
    }
    row.getCell(5).value = improveText;
    row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(6).value = e.aiReport;
    row.getCell(6).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(7).value = e.notes;
    row.getCell(7).alignment = { wrapText: true, vertical: 'top' };

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [14, 28, 10, 10, 38, 60, 34],
  });
}

function buildAboutSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('About');

  ws.mergeCells('A1:B1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'About This Report & Scoring Method';
  titleCell.font = { bold: true, size: 14, color: { argb: COLORS.ink } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.accentLight } };
  ws.getRow(1).height = 28;

  const headerRow = ws.getRow(3);
  headerRow.values = ['Topic / Field', 'Details'];
  styleHeaderRow(headerRow, 2);

  const rows: Array<[string, string]> = [
    ['Application', `UR_SPACE v${statement.appVersion}`],
    ['Report ID (SHA-256 prefix)', statement.statementId],
    ['Name', statement.holderName],
    ['Report Period', `${statement.period.label} (${statement.period.from} to ${statement.period.to})`],
    ['Generated At', statement.generatedAt],
    ['Privacy / Share-Safe Mode', statement.shareSafe ? 'Enabled (all free text stripped)' : 'Standard (full answers & notes included)'],
    [
      'Sleep Score v2 — Duration (35 pts)',
      'Full credit around 7–9 hours asleep; tapers smoothly below 7h or above 9.5h.',
    ],
    [
      'Sleep Score v2 — Regularity (25 pts)',
      'Measures consistency of bedtime and wake time against recent logged days plus social jetlag penalty.',
    ],
    [
      'Sleep Score v2 — Quality (15 pts, optional)',
      'Combines fall-asleep latency, night wake count / awake duration, and rested rating (1–5). Weight redistributes cleanly if omitted.',
    ],
    [
      'Sleep Score v2 — Wake Target (10 pts, optional)',
      'Scores alignment with your explicitly chosen target wake time. Redistributed when unset.',
    ],
    [
      'Sleep Score v2 — Sleep Habits (10 pts)',
      'Accounts for late caffeine, pre-bed screens, late vigorous exercise, heavy late meals, and late/long naps.',
    ],
    [
      'Sleep Score v2 — Daytime Energy (5 pts)',
      'Uses your 4-part daytime energy average (morning, afternoon, evening, night).',
    ],
    [
      'Sleep Debt Accounting',
      'Deficit increases cumulative debt; catch-up surplus repays prior debt at 50% credit, floored at 0.',
    ],
    [
      'Disclaimer',
      'General guidance, not medical advice. Ongoing trouble sleeping or heavy daytime sleepiness: consult a qualified clinician.',
    ],
  ];

  rows.forEach(([topic, detail], idx) => {
    const r = ws.getRow(4 + idx);
    r.getCell(1).value = topic;
    r.getCell(1).font = { bold: true, size: 10, color: { argb: COLORS.ink } };
    r.getCell(2).value = detail;
    r.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    styleDataBandRow(r, 2, idx % 2 === 1);
  });

  ws.columns = [{ width: 34 }, { width: 78 }];
  applyPrintSetup(ws, '1:3');
}

async function resolveExcelJS(): Promise<typeof ExcelJS> {
  const mod = (await import('exceljs')) as unknown as Record<string, unknown>;
  const candidate = mod.Workbook
    ? mod
    : mod.default && (mod.default as Record<string, unknown>).Workbook
      ? mod.default
      : (globalThis as Record<string, unknown>).ExcelJS;

  if (!candidate || !(candidate as Record<string, unknown>).Workbook) {
    throw new Error('Failed to load ExcelJS Workbook constructor.');
  }
  return candidate as typeof ExcelJS;
}

export async function buildExcelWorkbook(statement: Statement): Promise<Uint8Array> {
  const Excel = await resolveExcelJS();
  const wb = new Excel.Workbook();
  wb.creator = 'UR_SPACE';
  wb.created = new Date();

  buildSummarySheet(wb, statement);
  buildSleepLedgerSheet(wb, statement);
  buildJournalLedgerSheet(wb, statement);
  buildHabitsSheet(wb, statement);
  if (statement.include.dsa) {
    buildDsaLogSheet(wb, statement);
    buildDsaTopicsSheet(wb, statement);
    buildDsaWeeklySheet(wb, statement);
    if (!statement.shareSafe) {
      buildDsaReportsSheet(wb, statement);
    }
  }
  if (statement.include.dailyChecklist) {
    buildDailyChecklistLogSheet(wb, statement);
    buildDailyChecklistTasksSheet(wb, statement);
  }
  buildRollupSheet(wb, 'Weekly', statement.weekly);
  buildRollupSheet(wb, 'Monthly', statement.monthly);
  buildCorrelationsSheet(wb, statement);
  buildAboutSheet(wb, statement);

  const buffer = await wb.xlsx.writeBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

function buildDailyChecklistLogSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Daily Checklist Log');
  const headers = [
    'Date',
    'Done',
    'Total',
    'Completion %',
    'Auto-ticked',
    'Carried',
    ...(statement.shareSafe ? [] : ['Missed Tasks']),
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dailyChecklist.days.length; i++) {
    const d = statement.dailyChecklist.days[i];
    const row = ws.getRow(rowIdx);

    row.getCell(1).value = toExcelDate(d.date);
    row.getCell(1).numFmt = 'dd mmm yyyy';

    row.getCell(2).value = d.doneCount;
    row.getCell(2).numFmt = '0';
    row.getCell(3).value = d.totalCount;
    row.getCell(3).numFmt = '0';
    row.getCell(4).value = d.pct;
    row.getCell(4).numFmt = '0"%"';
    row.getCell(5).value = d.autoCount;
    row.getCell(5).numFmt = '0';
    row.getCell(6).value = d.carriedCount;
    row.getCell(6).numFmt = '0';

    if (!statement.shareSafe) {
      row.getCell(7).value = d.missedTexts.join(', ');
      row.getCell(7).alignment = { wrapText: true, vertical: 'top' };
    }

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [2, 3, 5, 6],
      avgCols: [2, 3, 4],
      integerCols: [2, 3, 5, 6],
      decimalCols: [4],
    });

    ws.addConditionalFormatting({
      ref: `D${firstDataRow}:D${lastDataRow}`,
      rules: [
        {
          type: 'colorScale',
          priority: 1,
          cfvo: [
            { type: 'num', value: 0 },
            { type: 'num', value: 50 },
            { type: 'num', value: 100 },
          ],
          color: [
            { argb: 'FFFCA5A5' },
            { argb: 'FFFDE68A' },
            { argb: 'FF86EFAC' },
          ],
        },
      ],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: statement.shareSafe ? [14, 10, 10, 15, 13, 10] : [14, 10, 10, 15, 13, 10, 42],
  });
}

function buildDailyChecklistTasksSheet(wb: ExcelJS.Workbook, statement: Statement): void {
  const ws = wb.addWorksheet('Daily Checklist Tasks');
  const headers = [
    'Task',
    'Scheduled Days',
    'Done',
    'Missed',
    'Completion %',
    'Miss Rate %',
  ];

  const headerRowNumber = 1;
  const headerRow = ws.getRow(headerRowNumber);
  headerRow.values = headers;
  styleHeaderRow(headerRow, headers.length);

  const firstDataRow = 2;
  let rowIdx = firstDataRow;

  for (let i = 0; i < statement.dailyChecklist.tasks.length; i++) {
    const t = statement.dailyChecklist.tasks[i];
    const row = ws.getRow(rowIdx);
    row.getCell(1).value = t.text;
    row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(2).value = t.scheduledCount;
    row.getCell(2).numFmt = '0';
    row.getCell(3).value = t.doneCount;
    row.getCell(3).numFmt = '0';
    row.getCell(4).value = t.missedCount;
    row.getCell(4).numFmt = '0';
    row.getCell(5).value = t.completionPct;
    row.getCell(5).numFmt = '0"%"';
    row.getCell(6).value = t.missRatePct;
    row.getCell(6).numFmt = '0"%"';

    styleDataBandRow(row, headers.length, i % 2 === 1);
    rowIdx += 1;
  }

  const lastDataRow = rowIdx - 1;
  if (lastDataRow >= firstDataRow) {
    applySubtotalTotalsAndAverages({
      ws,
      firstDataRow,
      lastDataRow,
      colCount: headers.length,
      sumCols: [2, 3, 4],
      avgCols: [5, 6],
      integerCols: [2, 3, 4],
      decimalCols: [5, 6],
    });
  }

  finalizeTableSheet({
    ws,
    headerRowNumber,
    lastDataRow,
    colCount: headers.length,
    columnWidths: [34, 15, 10, 10, 14, 14],
  });
}
