import assert from 'node:assert/strict';
import { createServer } from 'vite';

function assertNoNaN(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(!Number.isNaN(value) && Number.isFinite(value), `Non-finite/NaN at ${path}: ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoNaN(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaN(v, `${path}.${k}`);
    }
  }
}

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = await server.ssrLoadModule('/src/export/statementData.ts');
    const journalTypes = await server.ssrLoadModule('/src/types/journal.ts');
    const sleepTypes = await server.ssrLoadModule('/src/types/sleep.ts');

    const sleepStore = {
      config: { ...sleepTypes.DEFAULT_SLEEP_CONFIG, goalMinutes: 480 }, // 8h goal
      entries: {
        // Prior to period: 6h sleep -> 120m opening debt
        '2026-10-31': {
          date: '2026-10-31',
          sleepAt: '01:00',
          wakeAt: '07:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 6, afternoon: 6, evening: 6, night: 6 },
          updatedAt: '2026-10-31T08:00:00Z',
        },
        // In period Nov 1: 7h sleep -> +60m debt => 180m running debt
        '2026-11-01': {
          date: '2026-11-01',
          sleepAt: '00:00',
          wakeAt: '07:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 7, afternoon: 7, evening: 7, night: 7 },
          customTrigger: 'Secret coffee note',
          locked: true,
          updatedAt: '2026-11-01T08:00:00Z',
        },
        // Nov 2: intentionally missing (gap)
        // Nov 3: blank/default entry without updatedAt -> must NOT count as logged!
        '2026-11-03': {
          date: '2026-11-03',
          sleepAt: '00:30',
          wakeAt: '08:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 5, afternoon: 5, evening: 5, night: 5 },
          updatedAt: '',
        },
        // Nov 4: 9h sleep -> 60m surplus repays 50% (30m) => 150m running debt
        '2026-11-04': {
          date: '2026-11-04',
          sleepAt: '23:00',
          wakeAt: '08:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 8, afternoon: 8, evening: 7, night: 7 },
          updatedAt: '2026-11-04T08:30:00Z',
        },
      },
    };

    const journalStore = {
      config: { ...journalTypes.DEFAULT_JOURNAL_CONFIG },
      entries: {
        '2026-10-30': {
          date: '2026-10-30',
          answers: { 'q-accomplish': 'Prior streak 1' },
          habits: {},
          pillars: { 'p-dsa': true },
          updatedAt: '2026-10-30T21:00:00Z',
        },
        '2026-10-31': {
          date: '2026-10-31',
          answers: { 'q-accomplish': 'Prior streak 2' },
          habits: {},
          pillars: { 'p-dsa': true, 'p-project': true },
          updatedAt: '2026-10-31T21:00:00Z',
        },
        '2026-11-01': {
          date: '2026-11-01',
          answers: { 'q-accomplish': 'Private diary entry' },
          habits: { 'h-dsa': true },
          pillars: { 'p-dsa': true },
          locked: true,
          updatedAt: '2026-11-01T21:00:00Z',
        },
        // Nov 2: blank default journal entry -> must NOT count as logged
        '2026-11-02': {
          date: '2026-11-02',
          answers: { 'q-accomplish': '   ' },
          habits: {},
          pillars: {},
          updatedAt: '2026-11-02T10:00:00Z',
        },
      },
    };

    const habitData = [
      {
        workspaceId: 'ws-1',
        workspaceName: 'Main',
        nodeId: 'node-h1',
        title: 'Daily Habits',
        habits: [
          {
            id: 'hb-1',
            name: 'Read',
            days: { '2026-11-01': true, '2026-11-05': true },
            streak: 1,
            note: 'Private habit note',
          },
        ],
      },
    ];

    const stFull = await mod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-01',
      to: '2026-11-05',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
      generatedAt: '2026-12-04T12:00:00Z',
    });

    assertNoNaN(stFull, 'stFull');
    assert.equal(stFull.holderName, 'Pratik');
    assert.equal(stFull.statementId.length, 10);
    assert.match(stFull.statementId, /^[0-9a-f]{10}$/);
    assert.equal(stFull.period.totalDays, 5);
    assert.equal(stFull.period.loggedDays, 3); // Nov 1, Nov 4, Nov 5 (Nov 2/3 are blank/gaps)
    assert.equal(stFull.period.emptyDays, 2);
    assert.equal(stFull.dailyRows.length, 5);
    assert.equal(stFull.dailyRows[0].status, 'Locked');
    assert.equal(stFull.dailyRows[1].status, 'No log');
    assert.equal(stFull.dailyRows[2].status, 'No log'); // Blank Nov 3 sleep ignored
    assert.equal(stFull.dailyRows[3].status, 'Logged');
    assert.equal(stFull.opening.sleepDebtMinutes, 120);
    assert.equal(stFull.opening.journalStreakDays, 2);
    assert.equal(stFull.dailyRows[0].runningSleepDebtMinutes, 180);
    assert.equal(stFull.closing.sleepDebtMinutes, 150);
    assert.equal(stFull.correlations.hidden, true);
    assert.equal(stFull.correlations.asleepVsAvgEnergy.n, 2);
    assert.equal(stFull.dailyRows[0].sleep.customTrigger, 'Secret coffee note');
    assert.equal(stFull.dailyRows[0].journal.answers['q-accomplish'], 'Private diary entry');

    // Share-safe strips all free text and excludes empty days when includeEmptyDays=false
    const stShare = await mod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-01',
      to: '2026-11-05',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: false,
      shareSafe: true,
      holderName: 'Pratik',
    });
    assertNoNaN(stShare, 'stShare');
    assert.equal(stShare.dailyRows.length, 3);
    assert.equal(stShare.dailyRows[0].sleep.customTrigger, '');
    assert.deepEqual(stShare.dailyRows[0].journal.answers, {});
    assert.equal(stShare.dailyRows[0].journal.answerSummary, '');
    assert.deepEqual(stShare.dailyRows[0].habits.notes, {});

    // Deterministic ID verification
    const stFullRepeat = await mod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-01',
      to: '2026-11-05',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
    });
    assert.equal(stFullRepeat.statementId, stFull.statementId);

    // Correlation threshold: n >= 14 unhides correlations
    const sleepMany = {};
    const journalMany = {};
    for (let day = 1; day <= 15; day++) {
      const k = `2026-10-${String(day).padStart(2, '0')}`;
      sleepMany[k] = {
        date: k,
        sleepAt: day % 2 === 0 ? '23:00' : '01:00',
        wakeAt: '07:30',
        napEnabled: false,
        napStart: '13:00',
        napEnd: '13:45',
        energy: {
          morning: day % 2 === 0 ? 8 : 5,
          afternoon: day % 2 === 0 ? 8 : 5,
          evening: 7,
          night: 6,
        },
        updatedAt: `${k}T08:00:00Z`,
      };
      journalMany[k] = {
        date: k,
        answers: { 'q-accomplish': 'Worked' },
        habits: {},
        pillars: day % 2 === 0 ? { 'p-dsa': true, 'p-project': true, 'p-core-cs': true } : { 'p-dsa': true },
        updatedAt: `${k}T21:00:00Z`,
      };
    }
    const stCorr = await mod.buildStatement({
      sleepStore: { config: sleepTypes.DEFAULT_SLEEP_CONFIG, entries: sleepMany },
      journalStore: { config: journalTypes.DEFAULT_JOURNAL_CONFIG, entries: journalMany },
      habitData: [],
      from: '2026-10-01',
      to: '2026-10-15',
      include: { sleep: true, journal: true, habits: false },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
    });
    assertNoNaN(stCorr, 'stCorr');
    assert.equal(stCorr.correlations.hidden, false);
    assert.equal(stCorr.correlations.asleepVsAvgEnergy.n, 15);
    assert.equal(stCorr.correlations.asleepVsAvgEnergy.hidden, false);
    assert.equal(stCorr.correlations.asleepVsNextDayPillars.n, 15);
    assert.equal(stCorr.correlations.asleepVsNextDayPillars.hidden, false);
    assert.ok((stCorr.correlations.asleepVsNextDayPillars.r ?? 0) > 0.9);

    // Excel workbook verification (round-trip via ExcelJS)
    const excelMod = await server.ssrLoadModule('/src/export/buildExcel.ts');
    const ExcelJS = (await import('exceljs')).default;

    const xlsxSmallBuf = await excelMod.buildExcelWorkbook(stFull);
    const wbSmall = new ExcelJS.Workbook();
    await wbSmall.xlsx.load(xlsxSmallBuf);
    const smallNames = wbSmall.worksheets.map((w) => w.name);
    assert.deepEqual(smallNames, [
      'Summary',
      'Sleep Ledger',
      'Journal Ledger',
      'Habits',
      'Weekly',
      'Monthly',
      'About',
    ]);

    const sleepSheet = wbSmall.getWorksheet('Sleep Ledger');
    assert.equal(sleepSheet.pageSetup.orientation, 'landscape');
    assert.equal(sleepSheet.pageSetup.fitToPage, true);
    assert.equal(sleepSheet.pageSetup.fitToWidth, 1);
    assert.ok(String(sleepSheet.headerFooter.oddFooter).includes('Page &P of &N'));
    assert.equal(sleepSheet.views[0]?.state, 'frozen');
    assert.ok(sleepSheet.autoFilter);
    assert.ok(sleepSheet.getCell('A2').value instanceof Date);
    assert.equal(sleepSheet.getCell('A2').numFmt, 'dd mmm yyyy');
    const g2Val = sleepSheet.getCell('G2').value;
    assert.ok(
      typeof g2Val === 'number' || g2Val instanceof Date,
      `Expected numeric/Date Excel time in G2, got ${typeof g2Val}`
    );
    assert.equal(sleepSheet.getCell('G2').numFmt, '[h]:mm');
    // Row 7 is Totals (5 data rows: rows 2..6), Row 8 is Averages
    assert.ok(String(sleepSheet.getCell('G7').formula).startsWith('SUBTOTAL(109,'));
    assert.ok(String(sleepSheet.getCell('G8').formula).startsWith('SUBTOTAL(101,'));

    // Large n>=14 statement includes Correlations sheet
    const xlsxCorrBuf = await excelMod.buildExcelWorkbook(stCorr);
    const wbCorr = new ExcelJS.Workbook();
    await wbCorr.xlsx.load(xlsxCorrBuf);
    const corrNames = wbCorr.worksheets.map((w) => w.name);
    assert.ok(corrNames.includes('Correlations'));
    assert.ok(
      String(wbCorr.getWorksheet('Correlations').getCell('A1').value).includes(
        'A pattern in your own data, not proof of cause'
      )
    );

    console.log(
      'Statement data & Excel checks PASSED (SHA-256 statementId, shareSafe stripping, opening/running/closing sleep debt, empty/blank day exclusion, rollups, period deltas, highlights, n>=14 correlations, ExcelJS workbook round-trip).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
