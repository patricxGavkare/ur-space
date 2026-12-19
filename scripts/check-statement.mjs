import assert from 'node:assert/strict';
import { createServer } from 'vite';

function assertNoNaN(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(
      !Number.isNaN(value) && Number.isFinite(value),
      `Non-finite or NaN number at ${path}: ${value}`
    );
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
    const stmtMod = await server.ssrLoadModule('/src/export/statementData.ts');
    const filesMod = await server.ssrLoadModule('/src/export/exportFiles.ts');
    const excelMod = await server.ssrLoadModule('/src/export/buildExcel.ts');
    const pdfMod = await server.ssrLoadModule('/src/export/buildPdfHtml.ts');
    const journalTypes = await server.ssrLoadModule('/src/types/journal.ts');
    const sleepTypes = await server.ssrLoadModule('/src/types/sleep.ts');
    const dsaTypes = await server.ssrLoadModule('/src/types/dsa.ts');
    const ExcelJS = (await import('exceljs')).default;

    const SECRET_SLEEP = 'SECRET_SLEEP_TRIGGER_XYZ';
    const SECRET_JOURNAL = 'SECRET_JOURNAL_ANSWER_XYZ';
    const SECRET_HABIT = 'SECRET_HABIT_NOTE_XYZ';
    const OUT_OF_RANGE_MARKER = 'OUT_OF_RANGE_SHOULD_NOT_APPEAR';

    // Fixture crossing Nov -> Dec boundary with midnight wrap, prior debt, blank day, gap day, locked day, and CSV special chars
    const sleepStore = {
      config: { ...sleepTypes.DEFAULT_SLEEP_CONFIG, goalMinutes: 480 }, // 8h goal
      entries: {
        // Before period (Nov 28): 6h -> 120m opening debt
        '2026-11-28': {
          date: '2026-11-28',
          sleepAt: '01:00',
          wakeAt: '07:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 6, afternoon: 6, evening: 6, night: 6 },
          customTrigger: OUT_OF_RANGE_MARKER,
          updatedAt: '2026-11-28T08:00:00Z',
        },
        // Boundary `from` (Nov 29): midnight wrap 23:00 -> 06:00 (420m = 7:00 => +60m debt -> 180m running debt)
        '2026-11-29': {
          date: '2026-11-29',
          sleepAt: '23:00',
          wakeAt: '06:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 7, afternoon: 7, evening: 6, night: 6 },
          customTrigger: SECRET_SLEEP,
          locked: true,
          updatedAt: '2026-11-29T08:00:00Z',
        },
        // Nov 30: 9h sleep (22:30 -> 07:30 = 540m => +60m surplus repays 50% = 30m -> 150m running debt)
        '2026-11-30': {
          date: '2026-11-30',
          sleepAt: '22:30',
          wakeAt: '07:30',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 8, afternoon: 8, evening: 7, night: 7 },
          updatedAt: '2026-11-30T08:00:00Z',
        },
        // Dec 1: gap (missing)
        // Dec 2: untouched default entry (empty updatedAt) -> MUST NOT count as logged!
        '2026-12-02': {
          date: '2026-12-02',
          sleepAt: '00:30',
          wakeAt: '08:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 5, afternoon: 5, evening: 5, night: 5 },
          updatedAt: '',
        },
        // Boundary `to` (Dec 3): 11h sleep -> surplus 180m repays 90m -> 60m running debt
        '2026-12-03': {
          date: '2026-12-03',
          sleepAt: '21:00',
          wakeAt: '08:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 9, afternoon: 8, evening: 8, night: 7 },
          updatedAt: '2026-12-03T08:15:00Z',
        },
        // After `to` (Dec 4): must NOT leak into range
        '2026-12-04': {
          date: '2026-12-04',
          sleepAt: '23:00',
          wakeAt: '07:00',
          napEnabled: false,
          napStart: '13:00',
          napEnd: '13:45',
          energy: { morning: 7, afternoon: 7, evening: 7, night: 7 },
          customTrigger: OUT_OF_RANGE_MARKER,
          updatedAt: '2026-12-04T08:00:00Z',
        },
      },
    };

    const journalStore = {
      config: { ...journalTypes.DEFAULT_JOURNAL_CONFIG },
      entries: {
        '2026-11-28': {
          date: '2026-11-28',
          answers: { 'q-accomplish': OUT_OF_RANGE_MARKER },
          habits: {},
          pillars: { 'p-dsa': true },
          updatedAt: '2026-11-28T20:00:00Z',
        },
        '2026-11-29': {
          date: '2026-11-29',
          answers: {
            'q-accomplish': `${SECRET_JOURNAL}, with "quotes"\nand newline`,
          },
          habits: { 'h-dsa': true },
          pillars: { 'p-dsa': true, 'p-project': true },
          locked: true,
          updatedAt: '2026-11-29T21:00:00Z',
        },
        // Dec 1: whitespace-only blank entry -> must NOT count as logged
        '2026-12-01': {
          date: '2026-12-01',
          answers: { 'q-accomplish': '   \n  ' },
          habits: {},
          pillars: {},
          updatedAt: '2026-12-01T12:00:00Z',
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
            name: 'Read, 10 "pages"',
            days: { '2026-11-29': true, '2026-12-03': true, '2026-12-04': true },
            streak: 1,
            note: SECRET_HABIT,
            notes: { '2026-11-29': SECRET_HABIT },
          },
        ],
      },
    ];

    // 1. Standard statement crossing Nov->Dec month boundary
    const stFull = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
      generatedAt: '2026-12-05T00:00:00Z',
    });

    assertNoNaN(stFull, 'stFull');
    assert.equal(stFull.period.totalDays, 5);
    assert.equal(stFull.dailyRows.length, 5);
    assert.equal(stFull.dailyRows[0].date, '2026-11-29');
    assert.equal(stFull.dailyRows[4].date, '2026-12-03');
    // Month rollups split cleanly at Nov/Dec boundary
    assert.deepEqual(
      stFull.monthly.map((m) => m.key),
      ['2026-11', '2026-12']
    );
    // Out-of-range marker absent everywhere
    assert.ok(!JSON.stringify(stFull).includes(OUT_OF_RANGE_MARKER));
    // Empty/default days
    assert.equal(stFull.dailyRows[0].status, 'Locked');
    assert.equal(stFull.dailyRows[2].status, 'No log'); // Dec 1 blank journal ignored
    assert.equal(stFull.dailyRows[3].status, 'No log'); // Dec 2 blank sleep ignored
    assert.equal(stFull.period.loggedDays, 3);
    assert.equal(stFull.period.emptyDays, 2);
    // Running sleep debt math
    assert.equal(stFull.opening.sleepDebtMinutes, 120);
    assert.equal(stFull.opening.journalStreakDays, 1);
    assert.equal(stFull.dailyRows[0].runningSleepDebtMinutes, 180);
    assert.equal(stFull.dailyRows[1].runningSleepDebtMinutes, 150);
    assert.equal(stFull.dailyRows[2].runningSleepDebtMinutes, 150);
    assert.equal(stFull.dailyRows[4].runningSleepDebtMinutes, 60);
    assert.equal(stFull.closing.sleepDebtMinutes, 60);
    // Standard contains known free text
    assert.ok(JSON.stringify(stFull).includes(SECRET_SLEEP));
    assert.ok(JSON.stringify(stFull).includes(SECRET_JOURNAL));

    // 2. Statement ID stability & sensitivity
    assert.match(stFull.statementId, /^[0-9a-f]{10}$/);
    const stRepeat = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
      generatedAt: '2026-12-06T00:00:00Z',
    });
    assert.equal(stRepeat.statementId, stFull.statementId);

    const mutatedSleep = {
      ...sleepStore,
      entries: {
        ...sleepStore.entries,
        '2026-11-30': { ...sleepStore.entries['2026-11-30'], wakeAt: '07:35' },
      },
    };
    const stMutated = await stmtMod.buildStatement({
      sleepStore: mutatedSleep,
      journalStore,
      habitData,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Pratik',
    });
    assert.notEqual(stMutated.statementId, stFull.statementId);

    // 3. Share-safe removes EVERY text field across ALL outputs (JSON, CSV, Markdown, PDF HTML, XLSX)
    const stShare = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: false,
      shareSafe: true,
      holderName: 'Pratik',
    });
    assertNoNaN(stShare, 'stShare');
    assert.equal(stShare.dailyRows.length, 3);

    const csvShare = filesMod.buildStatementCsvFiles(stShare);
    const mdShare = filesMod.buildStatementMarkdown(stShare);
    const pdfShare = pdfMod.buildPdfHtml(stShare);
    const xlsxShareBuf = await excelMod.buildExcelWorkbook(stShare);

    const wbShare = new ExcelJS.Workbook();
    await wbShare.xlsx.load(xlsxShareBuf);
    let xlsxTextDump = '';
    wbShare.eachSheet((ws) => {
      ws.eachRow((row) => {
        row.eachCell((cell) => {
          xlsxTextDump += String(cell.value ?? '') + '\n';
        });
      });
    });

    for (const marker of [SECRET_SLEEP, SECRET_JOURNAL, SECRET_HABIT, OUT_OF_RANGE_MARKER]) {
      assert.ok(!JSON.stringify(stShare).includes(marker), `Marker ${marker} leaked in stShare JSON`);
      assert.ok(!mdShare.includes(marker), `Marker ${marker} leaked in shareSafe Markdown`);
      assert.ok(!pdfShare.includes(marker), `Marker ${marker} leaked in shareSafe PDF HTML`);
      assert.ok(!xlsxTextDump.includes(marker), `Marker ${marker} leaked in shareSafe XLSX`);
      for (const f of csvShare) {
        assert.ok(!f.content.includes(marker), `Marker ${marker} leaked in ${f.name}`);
      }
    }

    // 4. CSV format verification: UTF-8 BOM, per-dataset names, minutes + h:mm, proper quoting of commas/quotes/newlines
    const csvFull = filesMod.buildStatementCsvFiles(stFull);
    assert.deepEqual(
      csvFull.map((f) => f.name),
      ['sleep.csv', 'journal.csv', 'habits.csv']
    );
    for (const f of csvFull) {
      assert.ok(f.content.startsWith('\uFEFF'), `Missing UTF-8 BOM in ${f.name}`);
    }
    const sleepCsv = csvFull[0].content;
    assert.ok(sleepCsv.includes('2026-11-29') && sleepCsv.includes(',420,7:00,'));
    const journalCsv = csvFull[1].content;
    assert.ok(
      journalCsv.includes(`"${SECRET_JOURNAL}, with ""quotes""\nand newline"`),
      'CSV failed to quote commas, doubled quotes, and newlines properly'
    );

    // 5. PDF HTML offline & range checks (1-day, 30-day, 365-day)
    const pdfFull = pdfMod.buildPdfHtml(stFull);
    const pdfWithoutSvgNs = pdfFull.replaceAll('xmlns="http://www.w3.org/2000/svg"', '');
    assert.ok(
      !/https?:\/\//i.test(pdfWithoutSvgNs),
      'PDF HTML must contain zero external HTTP/HTTPS requests'
    );
    assert.ok(pdfFull.includes('data:font/woff2'), 'PDF HTML must embed Inter base64 woff2 font');
    assert.ok(pdfFull.includes('<svg') && pdfFull.includes(SECRET_JOURNAL));

    const st1Day = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-11-29',
      to: '2026-11-29',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assertNoNaN(st1Day, 'st1Day');
    assert.ok(!pdfMod.buildPdfHtml(st1Day).includes('NaN'));

    const st365Days = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      from: '2026-01-01',
      to: '2026-12-31',
      include: { sleep: true, journal: true, habits: true },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assertNoNaN(st365Days, 'st365Days');
    assert.equal(st365Days.dailyRows.length, 365);
    assert.ok(!pdfMod.buildPdfHtml(st365Days).includes('NaN'));

    // 6. Correlations hidden boundary: n = 13 -> hidden=true; n = 14 -> hidden=false
    const buildPairsData = (count) => {
      const s = {};
      const j = {};
      for (let day = 1; day <= count; day++) {
        const k = `2026-10-${String(day).padStart(2, '0')}`;
        s[k] = {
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
        j[k] = {
          date: k,
          answers: { 'q-accomplish': 'Log' },
          habits: {},
          pillars: day % 2 === 0 ? { 'p-dsa': true, 'p-project': true, 'p-core-cs': true } : { 'p-dsa': true },
          updatedAt: `${k}T21:00:00Z`,
        };
      }
      return { s, j };
    };

    const d13 = buildPairsData(13);
    const st13 = await stmtMod.buildStatement({
      sleepStore: { config: sleepTypes.DEFAULT_SLEEP_CONFIG, entries: d13.s },
      journalStore: { config: journalTypes.DEFAULT_JOURNAL_CONFIG, entries: d13.j },
      habitData: [],
      from: '2026-10-01',
      to: '2026-10-13',
      include: { sleep: true, journal: true, habits: false },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assert.equal(st13.correlations.hidden, true);
    assert.equal(st13.correlations.asleepVsAvgEnergy.n, 13);
    assert.equal(st13.correlations.asleepVsAvgEnergy.hidden, true);

    const wb13 = new ExcelJS.Workbook();
    await wb13.xlsx.load(await excelMod.buildExcelWorkbook(st13));
    assert.ok(!wb13.worksheets.some((w) => w.name === 'Correlations'));

    const d14 = buildPairsData(14);
    const st14 = await stmtMod.buildStatement({
      sleepStore: { config: sleepTypes.DEFAULT_SLEEP_CONFIG, entries: d14.s },
      journalStore: { config: journalTypes.DEFAULT_JOURNAL_CONFIG, entries: d14.j },
      habitData: [],
      from: '2026-10-01',
      to: '2026-10-14',
      include: { sleep: true, journal: true, habits: false },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assert.equal(st14.correlations.hidden, false);
    assert.equal(st14.correlations.asleepVsAvgEnergy.n, 14);
    assert.equal(st14.correlations.asleepVsAvgEnergy.hidden, false);
    assert.equal(st14.correlations.asleepVsNextDayPillars.n, 14);
    assert.equal(st14.correlations.asleepVsNextDayPillars.hidden, false);

    // 7. XLSX structure, real dates/times, SUBTOTAL formulas, print footer, Correlations sheet
    const wb14 = new ExcelJS.Workbook();
    await wb14.xlsx.load(await excelMod.buildExcelWorkbook(st14));
    assert.deepEqual(
      wb14.worksheets.map((w) => w.name),
      ['Summary', 'Sleep Log', 'Journal Log', 'Habits', 'Weekly', 'Monthly', 'Correlations', 'About']
    );
    const sleepWs = wb14.getWorksheet('Sleep Log');
    assert.ok(sleepWs.getCell('A2').value instanceof Date);
    assert.equal(sleepWs.getCell('A2').numFmt, 'dd mmm yyyy');
    const asleepCellVal = sleepWs.getCell('G2').value;
    assert.ok(typeof asleepCellVal === 'number' || asleepCellVal instanceof Date);
    assert.equal(sleepWs.getCell('G2').numFmt, '[h]:mm');
    assert.ok(String(sleepWs.getCell('G16').formula).startsWith('SUBTOTAL(109,'));
    assert.ok(String(sleepWs.getCell('G17').formula).startsWith('SUBTOTAL(101,'));
    assert.equal(sleepWs.pageSetup.orientation, 'landscape');
    assert.equal(sleepWs.pageSetup.fitToWidth, 1);
    assert.ok(String(sleepWs.headerFooter.oddFooter).includes('UR_SPACE Personal Report'));
    assert.ok(String(sleepWs.headerFooter.oddFooter).includes('Page &P of &N'));

    // 8. Report wording checks: new headings/CSV columns + zero bank/statement terminology
    const mdFull = filesMod.buildStatementMarkdown(stFull);
    assert.ok(mdFull.includes('# UR_SPACE Personal Report'));
    assert.ok(mdFull.includes('## Start & End of Period'));
    assert.ok(mdFull.includes('## Daily Log'));
    assert.ok(pdfFull.includes('Period at a Glance'));
    assert.ok(pdfFull.includes('<h2>Daily Log</h2>'));
    assert.ok(sleepCsv.split('\r\n')[0].includes('cumulative_sleep_debt_minutes,cumulative_sleep_debt_hm'));
    assert.equal(wb14.getWorksheet('About').getCell('A1').value, 'About This Report & Scoring Method');

    const BANNED_WORDING = [
      'statement',
      'ledger',
      'balance',
      'opening',
      'closing',
      'account holder',
      'running debt',
    ];
    const assertNoBannedWording = (text, label) => {
      const lower = text.toLowerCase();
      for (const banned of BANNED_WORDING) {
        assert.ok(!lower.includes(banned), `Banned wording "${banned}" found in ${label}`);
      }
    };

    const stripPdfStylesAndTags = (html) =>
      html
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<[^>]+>/g, ' ');

    assertNoBannedWording(stripPdfStylesAndTags(pdfFull), 'PDF HTML visible text (full)');
    assertNoBannedWording(stripPdfStylesAndTags(pdfShare), 'PDF HTML visible text (shareSafe)');
    assertNoBannedWording(mdFull, 'Markdown (full)');
    assertNoBannedWording(mdShare, 'Markdown (shareSafe)');
    for (const f of [...csvFull, ...csvShare]) {
      const headerLine = f.content.split(/\r?\n/)[0] ?? '';
      assertNoBannedWording(headerLine, `CSV header (${f.name})`);
    }
    for (const wbCheck of [
      { wb: wb14, tag: 'wb14' },
      { wb: wbShare, tag: 'wbShare' },
    ]) {
      wbCheck.wb.eachSheet((ws) => {
        assertNoBannedWording(ws.name, `${wbCheck.tag} sheet name "${ws.name}"`);
        assertNoBannedWording(String(ws.headerFooter?.oddFooter ?? ''), `${wbCheck.tag} footer (${ws.name})`);
        assertNoBannedWording(String(ws.headerFooter?.evenFooter ?? ''), `${wbCheck.tag} evenFooter (${ws.name})`);
        ws.eachRow((row) => {
          row.eachCell((cell) => {
            const rawVal = cell.value;
            const text =
              rawVal && typeof rawVal === 'object' && 'richText' in rawVal
                ? rawVal.richText.map((r) => r.text).join('')
                : String(rawVal ?? '');
            assertNoBannedWording(text, `${wbCheck.tag} ${ws.name}!${cell.address}`);
          });
        });
      });
    }

    console.log(
      'Report checks PASSED (range/month boundaries, midnight wrap, empty/blank exclusion, cumulative debt, SHA-256 stability/sensitivity, shareSafe redaction, CSV quoting & BOM, n<14 vs n>=14 correlations, 1d/30d/365d PDF HTML, ExcelJS, and zero banned wording).'
    );

    // 9. DSA report checks (range filtering, blank ignoring, summary math, shareSafe redaction, CSV/MD/PDF/XLSX, 1-entry & empty range)
    const SECRET_DSA_AI_REPORT = 'SECRET_DSA_AI_REPORT_XYZ';
    const SECRET_DSA_IMPROVE_NEXT = 'SECRET_DSA_IMPROVE_NEXT_XYZ';
    const SECRET_DSA_IMPROVE_ITEM = 'SECRET_DSA_IMPROVE_ITEM_XYZ';
    const SECRET_DSA_NOTE = 'SECRET_DSA_PRIVATE_NOTE_XYZ';
    const SECRET_DSA_AUDIO = 'C:\\Users\\Private\\secret_dsa_audio_xyz.wav';
    const SECRET_DSA_URL = 'https://leetcode.com/problems/secret-dsa-url-xyz/';
    const DSA_OUT_OF_RANGE = 'DSA_OUT_OF_RANGE_MARKER_XYZ';

    const dsaStore = {
      config: { ...dsaTypes.DEFAULT_DSA_CONFIG, weeklyGoal: 2, reviewIntervals: [1, 3, 7] },
      entries: {
        // Previous period (Nov 25, inside prev [Nov 24..Nov 28]) for comparison delta check
        '2026-11-25': [
          {
            id: 'dsa-prev-1',
            date: '2026-11-25',
            lcNumber: 53,
            title: 'Maximum Subarray',
            difficulty: 'Medium',
            topics: ['Array', 'DP'],
            attemptType: 'first',
            result: 'hint',
            minutes: 40,
            confidence: 2,
            claimedTime: 'O(n)',
            claimedSpace: 'O(1)',
            mistakeTags: ['Wrong pattern'],
            aiTool: 'gemini',
            aiReport: DSA_OUT_OF_RANGE,
            aiScore: 6.5,
            improveNext: '',
            improveItems: [],
            appliedPrevious: 'no',
            notes: DSA_OUT_OF_RANGE,
            createdAt: '2026-11-25T10:00:00Z',
            updatedAt: '2026-11-25T10:40:00Z',
          },
        ],
        // In-range day 1 (Nov 29)
        '2026-11-29': [
          {
            id: 'dsa-in-1',
            date: '2026-11-29',
            lcNumber: 1,
            title: 'Two Sum, "Classic"',
            url: SECRET_DSA_URL,
            difficulty: 'Easy',
            topics: ['Array', 'Hash Map'],
            attemptType: 'first',
            result: 'alone',
            minutes: 20,
            confidence: 4,
            claimedTime: 'O(n)',
            claimedSpace: 'O(n)',
            mistakeTags: ['Edge cases missed'],
            audioFilePath: SECRET_DSA_AUDIO,
            aiTool: 'gemini',
            aiReport: `Coach feedback:\n${SECRET_DSA_AI_REPORT}`,
            aiScore: 8.5,
            improveNext: SECRET_DSA_IMPROVE_NEXT,
            improveItems: [
              { id: 'imp-1', text: SECRET_DSA_IMPROVE_ITEM, done: true },
              { id: 'imp-2', text: 'Check integer overflow notes', done: false },
            ],
            appliedPrevious: 'yes',
            notes: SECRET_DSA_NOTE,
            createdAt: '2026-11-29T09:00:00Z',
            updatedAt: '2026-11-29T09:20:00Z',
          },
          // Second attempt same day on Array/DP (failed) -> makes Array weak/2+ entries
          {
            id: 'dsa-in-2',
            date: '2026-11-29',
            lcNumber: 42,
            title: 'Trapping Rain Water',
            difficulty: 'Hard',
            topics: ['Array', 'Two Pointers'],
            attemptType: 'first',
            result: 'failed',
            minutes: 50,
            confidence: 2,
            claimedTime: 'O(n)',
            claimedSpace: 'O(1)',
            mistakeTags: ['Off-by-one'],
            aiReport: '',
            aiScore: 5.5,
            improveNext: '',
            improveItems: [{ id: 'imp-3', text: 'Dry run two pointers', done: false }],
            appliedPrevious: 'partly',
            createdAt: '2026-11-29T11:00:00Z',
            updatedAt: '2026-11-29T11:50:00Z',
          },
        ],
        // Blank entry inside range (Dec 1) -> MUST BE IGNORED
        '2026-12-01': [dsaTypes.createEmptyDsaProblemEntry('2026-12-01')],
        // Revision entry inside range (Dec 2) -> Two Pointers 2+ entries too
        '2026-12-02': [
          {
            id: 'dsa-in-3',
            date: '2026-12-02',
            lcNumber: 42,
            title: 'Trapping Rain Water',
            difficulty: 'Hard',
            topics: ['Two Pointers'],
            attemptType: 'revision',
            result: 'solution',
            minutes: 35,
            confidence: 3,
            mistakeTags: [],
            aiReport: '',
            improveNext: '',
            improveItems: [],
            createdAt: '2026-12-02T14:00:00Z',
            updatedAt: '2026-12-02T14:35:00Z',
          },
        ],
        // After `to` (Dec 4) -> MUST NOT appear in [2026-11-29..2026-12-03]
        '2026-12-04': [
          {
            id: 'dsa-future-1',
            date: '2026-12-04',
            lcNumber: 999,
            title: DSA_OUT_OF_RANGE,
            difficulty: 'Easy',
            topics: ['Math'],
            attemptType: 'first',
            result: 'alone',
            minutes: 10,
            confidence: 5,
            aiReport: DSA_OUT_OF_RANGE,
            improveNext: '',
            improveItems: [],
            createdAt: '2026-12-04T10:00:00Z',
            updatedAt: '2026-12-04T10:10:00Z',
          },
        ],
      },
    };

    const stDsaFull = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      dsaStore,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: false, journal: false, habits: false, dsa: true },
      includeEmptyDays: true,
      shareSafe: false,
      holderName: 'Test User',
      generatedAt: '2026-12-03T12:00:00.000Z',
    });
    assertNoNaN(stDsaFull, 'stDsaFull');

    // Range & blank filtering assertions
    assert.equal(stDsaFull.dsa.entries.length, 3);
    assert.equal(stDsaFull.totals.dsa.problems, 3);
    assert.equal(stDsaFull.totals.dsa.uniqueProblems, 2); // lcNumber 1 & 42
    assert.equal(stDsaFull.totals.dsa.revisions, 1);
    assert.equal(stDsaFull.totals.dsa.firstAttempts, 2);
    assert.equal(stDsaFull.totals.dsa.loggedDays, 2); // Nov 29 & Dec 2 (Dec 1 blank ignored)
    assert.equal(stDsaFull.totals.dsa.emptyDays, 3);
    assert.equal(stDsaFull.totals.dsa.totalMinutes, 105);
    assert.equal(stDsaFull.totals.dsa.avgMinutes, 35);
    assert.equal(stDsaFull.totals.dsa.avgConfidence, 3); // (4+2+3)/3 = 3
    assert.deepEqual(stDsaFull.totals.dsa.difficultySplit, {
      Easy: 1,
      Medium: 0,
      Hard: 2,
      Unspecified: 0,
    });
    assert.deepEqual(stDsaFull.totals.dsa.resultSplit, {
      alone: 1,
      hint: 0,
      solution: 1,
      failed: 1,
      unspecified: 0,
    });
    assert.equal(stDsaFull.totals.dsa.avgAiScore, 7); // (8.5 + 5.5)/2 = 7.0
    assert.equal(stDsaFull.totals.dsa.adviceAppliedRatePct, 75); // (1 + 0.5)/2 = 75%
    assert.equal(stDsaFull.totals.dsa.longestStreak, 1);
    assert.equal(stDsaFull.totals.dsa.weakTopics.length, 2); // Array (2 entries), Two Pointers (2 entries)
    assert.ok(stDsaFull.totals.dsa.revisionsDueCount >= 1); // Two Sum & Rain Water due by Dec 3
    assert.equal(stDsaFull.comparison.dsa.problems.previous, 1);
    assert.equal(stDsaFull.comparison.dsa.problems.delta, 2);

    const csvDsaFull = filesMod.buildStatementCsvFiles(stDsaFull);
    assert.deepEqual(
      csvDsaFull.map((f) => f.name),
      ['dsa.csv']
    );
    const dsaCsvFullText = csvDsaFull[0].content;
    assert.ok(dsaCsvFullText.startsWith('\uFEFF'), 'dsa.csv must start with UTF-8 BOM');
    assert.ok(dsaCsvFullText.includes('"Two Sum, ""Classic"""'), 'dsa.csv must quote title with comma/quotes');
    assert.ok(dsaCsvFullText.includes(SECRET_DSA_AI_REPORT));
    assert.ok(dsaCsvFullText.includes(SECRET_DSA_URL));
    assert.ok(!dsaCsvFullText.includes(DSA_OUT_OF_RANGE));

    const mdDsaFull = filesMod.buildStatementMarkdown(stDsaFull);
    assert.ok(mdDsaFull.includes('## DSA Practice'));
    assert.ok(mdDsaFull.includes('### AI Reports Appendix'));
    assert.ok(mdDsaFull.includes(SECRET_DSA_AI_REPORT));
    assert.ok(!mdDsaFull.includes(DSA_OUT_OF_RANGE));

    const pdfDsaFull = pdfMod.buildPdfHtml(stDsaFull);
    assert.ok(!pdfDsaFull.includes('NaN'));
    assert.ok(pdfDsaFull.includes('<h2>DSA Log</h2>'));
    assert.ok(pdfDsaFull.includes('<h2>AI Reports Appendix</h2>'));
    assert.ok(pdfDsaFull.includes(SECRET_DSA_AI_REPORT));
    assert.ok(!pdfDsaFull.includes(DSA_OUT_OF_RANGE));

    const xlsxDsaFullBytes = await excelMod.buildExcelWorkbook(stDsaFull);
    const wbDsaFull = new ExcelJS.Workbook();
    await wbDsaFull.xlsx.load(xlsxDsaFullBytes);
    assert.deepEqual(
      wbDsaFull.worksheets.map((w) => w.name),
      [
        'Summary',
        'Sleep Log',
        'Journal Log',
        'Habits',
        'DSA Log',
        'DSA Topics',
        'DSA Weekly',
        'DSA Reports',
        'Weekly',
        'Monthly',
        'About',
      ]
    );
    const dsaLogWs = wbDsaFull.getWorksheet('DSA Log');
    assert.ok(dsaLogWs.getCell('A2').value instanceof Date);
    assert.equal(dsaLogWs.getCell('A2').numFmt, 'dd mmm yyyy');
    assert.ok(wbDsaFull.getWorksheet('DSA Reports').getCell('F2').value.toString().includes(SECRET_DSA_AI_REPORT));

    // Share-safe DSA export assertions across JSON, CSV, Markdown, PDF, and XLSX
    const stDsaShare = await stmtMod.buildStatement({
      sleepStore,
      journalStore,
      habitData,
      dsaStore,
      from: '2026-11-29',
      to: '2026-12-03',
      include: { sleep: false, journal: false, habits: false, dsa: true },
      includeEmptyDays: true,
      shareSafe: true,
      holderName: 'Test User',
      generatedAt: '2026-12-03T12:00:00.000Z',
    });
    assertNoNaN(stDsaShare, 'stDsaShare');
    assert.notEqual(stDsaShare.statementId, stDsaFull.statementId);
    // Keeps public LeetCode info & numbers
    assert.equal(stDsaShare.dsa.entries[0].lcNumber, 1);
    assert.equal(stDsaShare.dsa.entries[0].title, 'Two Sum, "Classic"');
    assert.equal(stDsaShare.dsa.entries[0].improveDoneCount, 1);
    assert.equal(stDsaShare.dsa.entries[0].improveTotalCount, 2);

    const csvDsaShare = filesMod.buildStatementCsvFiles(stDsaShare);
    const mdDsaShare = filesMod.buildStatementMarkdown(stDsaShare);
    const pdfDsaShare = pdfMod.buildPdfHtml(stDsaShare);
    const xlsxDsaShareBytes = await excelMod.buildExcelWorkbook(stDsaShare);
    const wbDsaShare = new ExcelJS.Workbook();
    await wbDsaShare.xlsx.load(xlsxDsaShareBytes);
    assert.ok(!wbDsaShare.worksheets.some((w) => w.name === 'DSA Reports'));

    const dsaShareMarkers = [
      SECRET_DSA_AI_REPORT,
      SECRET_DSA_IMPROVE_NEXT,
      SECRET_DSA_IMPROVE_ITEM,
      SECRET_DSA_NOTE,
      SECRET_DSA_AUDIO,
      SECRET_DSA_URL,
      DSA_OUT_OF_RANGE,
    ];
    const jsonShareStr = JSON.stringify(stDsaShare);
    const dsaCsvShareText = csvDsaShare[0].content;
    for (const marker of dsaShareMarkers) {
      assert.ok(!jsonShareStr.includes(marker), `Share-safe Statement JSON leaked ${marker}`);
      assert.ok(!dsaCsvShareText.includes(marker), `Share-safe dsa.csv leaked ${marker}`);
      assert.ok(!mdDsaShare.includes(marker), `Share-safe Markdown leaked ${marker}`);
      assert.ok(!pdfDsaShare.includes(marker), `Share-safe PDF leaked ${marker}`);
    }
    assert.ok(!mdDsaShare.includes('AI Reports Appendix'));
    assert.ok(!pdfDsaShare.includes('AI Reports Appendix'));

    // 1-entry DSA edge case
    const stDsaOne = await stmtMod.buildStatement({
      dsaStore: {
        config: { ...dsaTypes.DEFAULT_DSA_CONFIG },
        entries: { '2026-12-02': dsaStore.entries['2026-12-02'] },
      },
      from: '2026-12-02',
      to: '2026-12-02',
      include: { sleep: false, journal: false, habits: false, dsa: true },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assertNoNaN(stDsaOne, 'stDsaOne');
    assert.equal(stDsaOne.dsa.entries.length, 1);
    assert.ok(!pdfMod.buildPdfHtml(stDsaOne).includes('NaN'));
    const wbDsaOne = new ExcelJS.Workbook();
    await wbDsaOne.xlsx.load(await excelMod.buildExcelWorkbook(stDsaOne));
    assert.ok(wbDsaOne.worksheets.some((w) => w.name === 'DSA Log'));

    // Empty-range DSA edge case (only blank entry present)
    const stDsaEmpty = await stmtMod.buildStatement({
      dsaStore: {
        config: { ...dsaTypes.DEFAULT_DSA_CONFIG },
        entries: { '2026-12-01': dsaStore.entries['2026-12-01'] },
      },
      from: '2026-12-01',
      to: '2026-12-01',
      include: { sleep: false, journal: false, habits: false, dsa: true },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assertNoNaN(stDsaEmpty, 'stDsaEmpty');
    assert.equal(stDsaEmpty.totals.dsa.problems, 0);
    assert.equal(stDsaEmpty.totals.dsa.avgMinutes, null);
    assert.equal(stDsaEmpty.totals.dsa.avgConfidence, null);
    assert.equal(stDsaEmpty.totals.dsa.avgAiScore, null);
    const pdfDsaEmpty = pdfMod.buildPdfHtml(stDsaEmpty);
    assert.ok(!pdfDsaEmpty.includes('NaN'));
    const mdDsaEmpty = filesMod.buildStatementMarkdown(stDsaEmpty);
    const csvDsaEmpty = filesMod.buildStatementCsvFiles(stDsaEmpty);
    const wbDsaEmpty = new ExcelJS.Workbook();
    await wbDsaEmpty.xlsx.load(await excelMod.buildExcelWorkbook(stDsaEmpty));
    assert.ok(wbDsaEmpty.worksheets.some((w) => w.name === 'DSA Log'));

    // Enforce zero banned wording across ALL new DSA outputs too
    assertNoBannedWording(stripPdfStylesAndTags(pdfDsaFull), 'PDF HTML DSA (full)');
    assertNoBannedWording(stripPdfStylesAndTags(pdfDsaShare), 'PDF HTML DSA (shareSafe)');
    assertNoBannedWording(stripPdfStylesAndTags(pdfDsaEmpty), 'PDF HTML DSA (empty)');
    assertNoBannedWording(mdDsaFull, 'Markdown DSA (full)');
    assertNoBannedWording(mdDsaShare, 'Markdown DSA (shareSafe)');
    assertNoBannedWording(mdDsaEmpty, 'Markdown DSA (empty)');
    for (const f of [...csvDsaFull, ...csvDsaShare, ...csvDsaEmpty]) {
      assertNoBannedWording(f.content.split(/\r?\n/)[0] ?? '', `CSV header DSA (${f.name})`);
    }
    for (const wbCheck of [
      { wb: wbDsaFull, tag: 'wbDsaFull' },
      { wb: wbDsaShare, tag: 'wbDsaShare' },
      { wb: wbDsaEmpty, tag: 'wbDsaEmpty' },
    ]) {
      wbCheck.wb.eachSheet((ws) => {
        assertNoBannedWording(ws.name, `${wbCheck.tag} sheet name "${ws.name}"`);
        assertNoBannedWording(String(ws.headerFooter?.oddFooter ?? ''), `${wbCheck.tag} footer (${ws.name})`);
        assertNoBannedWording(String(ws.headerFooter?.evenFooter ?? ''), `${wbCheck.tag} evenFooter (${ws.name})`);
        ws.eachRow((row) => {
          row.eachCell((cell) => {
            const rawVal = cell.value;
            const text =
              rawVal && typeof rawVal === 'object' && 'richText' in rawVal
                ? rawVal.richText.map((r) => r.text).join('')
                : String(rawVal ?? '');
            // Skip checking user-supplied marker strings if any; none contain banned words anyway
            assertNoBannedWording(text, `${wbCheck.tag} ${ws.name}!${cell.address}`);
          });
        });
      });
    }

    console.log(
      'DSA report checks PASSED (range filtering, blank ignoring, summary math/no NaN, shareSafe markers, dsa.csv/Markdown/PDF/XLSX, 1-entry & empty-range edge cases, and zero banned wording).'
    );

    // 10. Daily Checklist report checks (full + shareSafe + Excel + PDF + CSV + MD + zero banned wording)
    const SECRET_CHECKLIST_TASK = 'SECRET_CHECKLIST_PRIVATE_TASK_XYZ';
    const dcStore = {
      template: [
        { id: 't1', text: SECRET_CHECKLIST_TASK, weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'dsaAny', min: 1 }] },
        { id: 't2', text: 'Evening reflection', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [] },
      ],
      settings: { dayStartHour: 0, carryOver: false, streakThresholdPct: 80 },
      days: {
        '2026-12-01': {
          date: '2026-12-01',
          tasks: [
            { id: 'd1', templateId: 't1', text: SECRET_CHECKLIST_TASK, done: true, doneBy: 'auto', oneOff: false, manualOverride: false },
            { id: 'd2', templateId: 't2', text: 'Evening reflection', done: true, doneBy: 'manual', oneOff: false, manualOverride: false },
          ],
        },
        '2026-12-02': {
          date: '2026-12-02',
          tasks: [
            { id: 'd3', templateId: 't1', text: SECRET_CHECKLIST_TASK, done: false, doneBy: null, oneOff: false, manualOverride: false },
            { id: 'd4', templateId: 't2', text: 'Evening reflection', done: true, doneBy: 'manual', oneOff: false, manualOverride: false },
          ],
        },
      },
    };

    const stDcFull = await stmtMod.buildStatement({
      dailyChecklistStore: dcStore,
      from: '2026-12-01',
      to: '2026-12-02',
      include: { sleep: false, journal: false, habits: false, dsa: false, dailyChecklist: true },
      includeEmptyDays: true,
      shareSafe: false,
    });
    assertNoNaN(stDcFull, 'stDcFull');
    assert.equal(stDcFull.totals.dailyChecklist.loggedDays, 2);
    assert.equal(stDcFull.totals.dailyChecklist.completedTasks, 3);
    assert.equal(stDcFull.totals.dailyChecklist.totalTasks, 4);
    assert.equal(stDcFull.totals.dailyChecklist.autoCompletedTasks, 1);
    assert.equal(stDcFull.totals.dailyChecklist.avgCompletionPct, 75);

    const stDcShare = await stmtMod.buildStatement({
      dailyChecklistStore: dcStore,
      from: '2026-12-01',
      to: '2026-12-02',
      include: { sleep: false, journal: false, habits: false, dsa: false, dailyChecklist: true },
      includeEmptyDays: true,
      shareSafe: true,
    });
    assert.ok(!JSON.stringify(stDcShare).includes(SECRET_CHECKLIST_TASK));
    const mdDcShare = filesMod.buildStatementMarkdown(stDcShare);
    const csvDcShare = filesMod.buildStatementCsvFiles(stDcShare);
    const pdfDcShare = pdfMod.buildPdfHtml(stDcShare);
    assert.ok(!mdDcShare.includes(SECRET_CHECKLIST_TASK));
    assert.ok(!pdfDcShare.includes(SECRET_CHECKLIST_TASK));
    assert.ok(csvDcShare.some((f) => f.name === 'daily_checklist.csv' && f.content.startsWith('\uFEFF') && !f.content.includes(SECRET_CHECKLIST_TASK)));
    assertNoBannedWording(stripPdfStylesAndTags(pdfDcShare), 'PDF HTML Daily Checklist (shareSafe)');
    assertNoBannedWording(mdDcShare, 'Markdown Daily Checklist (shareSafe)');

    const wbDc = new ExcelJS.Workbook();
    await wbDc.xlsx.load(await excelMod.buildExcelWorkbook(stDcFull));
    assert.ok(wbDc.worksheets.some((w) => w.name === 'Daily Checklist Log'));
    assert.ok(wbDc.worksheets.some((w) => w.name === 'Daily Checklist Tasks'));
    wbDc.eachSheet((ws) => {
      assertNoBannedWording(ws.name, `wbDc sheet "${ws.name}"`);
      ws.eachRow((row) => {
        row.eachCell((cell) => {
          const rawVal = cell.value;
          const text =
            rawVal && typeof rawVal === 'object' && 'richText' in rawVal
              ? rawVal.richText.map((r) => r.text).join('')
              : String(rawVal ?? '');
          assertNoBannedWording(text, `wbDc ${ws.name}!${cell.address}`);
        });
      });
    });

    console.log('Daily Checklist report checks PASSED (summary math, shareSafe redaction, daily_checklist.csv/MD/PDF/XLSX, and zero banned wording).');
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
