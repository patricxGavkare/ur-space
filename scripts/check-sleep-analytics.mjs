import assert from 'node:assert/strict';
import { createServer } from 'vite';

function assertNoNaN(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(!Number.isNaN(value) && Number.isFinite(value), `Non-finite or NaN number at ${path}: ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoNaN(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      assertNoNaN(val, `${path}.${key}`);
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
    const mod = await server.ssrLoadModule('/src/utils/sleepAnalytics.ts');
    const types = await server.ssrLoadModule('/src/types/sleep.ts');

    // 1. Existing built-in sanity checks
    const builtIn = mod.runSleepAnalyticsSanityChecks();
    if (!builtIn.passed) {
      console.error('Built-in sleep analytics sanity checks FAILED:');
      for (const failure of builtIn.failures) {
        console.error(` - ${failure}`);
      }
      process.exitCode = 1;
      return;
    }

    // 2. Empty / default / untouched days must never count as logged, streak, or consistency
    const incompleteStore = {
      config: { ...types.DEFAULT_SLEEP_CONFIG },
      entries: {
        '2026-12-03': {
          date: '2026-12-03',
          sleepAt: '',
          wakeAt: '',
          napEnabled: false,
          napStart: '',
          napEnd: '',
          energy: { morning: 5, afternoon: 5, evening: 5, night: 5 },
          updatedAt: '2026-12-03T10:00:00.000Z',
        },
        '2026-12-02': {
          date: '2026-12-02',
          sleepAt: '00:30',
          wakeAt: '08:00',
          napEnabled: false,
          napStart: '',
          napEnd: '',
          energy: { morning: 5, afternoon: 5, evening: 5, night: 5 },
          updatedAt: '',
        },
      },
    };
    assert.equal(mod.isSleepEntryLogged(incompleteStore.entries['2026-12-03']), false, 'Empty times must not count as logged');
    assert.equal(mod.isSleepEntryLogged(incompleteStore.entries['2026-12-02']), false, 'Missing updatedAt must not count as logged');
    assert.equal(mod.computeSleepCurrentStreak(incompleteStore, '2026-12-03'), 0, 'Empty/default days must yield 0 streak');
    assert.equal(mod.computeSleepConsistency30Days(incompleteStore, '2026-12-03'), 0, 'Empty/default days must yield 0% consistency');
    const emptyReport = mod.computeSleepHistoryReport(incompleteStore, '30d', '2026-12-03');
    assert.equal(emptyReport.loggedCount, 0);
    assert.equal(emptyReport.sevenDayDebt.debtMinutes, 0);
    assert.equal(emptyReport.socialJetlagMinutes, null);
    assertNoNaN(emptyReport, 'emptyReport');

    const emptyDraftMetrics = mod.computeSleepEntryMetrics(
      incompleteStore.entries['2026-12-03'],
      450,
      { dateKey: '2026-12-03', storeEntries: incompleteStore.entries, config: incompleteStore.config }
    );
    assert.equal(emptyDraftMetrics.score, 0);
    assert.equal(emptyDraftMetrics.timeInBedMinutes, 0);
    assert.equal(emptyDraftMetrics.timeAsleepMinutes, 0);
    assertNoNaN(emptyDraftMetrics, 'emptyDraftMetrics');

    // 3. Midnight crossing + Night-of span + incomplete time safety
    assert.equal(mod.computeSegmentMinutes('23:45', '06:45'), 420);
    assert.equal(mod.computeSegmentMinutes('01:30', '09:00'), 450);
    assert.equal(mod.computeSegmentMinutes('', '08:00'), 0, 'Blank start time must yield 0 minutes');
    assert.equal(mod.formatSleepNightSpan('2026-12-03'), 'Night of Dec 2 → Dec 3');

    // 4. Latency / awake / rested handling + Time in bed vs Time asleep + Score v2 redistribution
    const measuredMetrics = mod.computeSleepEntryMetrics(
      {
        sleepAt: '23:30',
        wakeAt: '07:30',
        napEnabled: false,
        napStart: '',
        napEnd: '',
        sleepLatencyMinutes: 25,
        nightWakeCount: 2,
        nightAwakeMinutes: 35,
        restedRating: 4,
        energy: { morning: 7, afternoon: 7, evening: 6, night: 6 },
      },
      450,
      { dateKey: '2026-12-03', config: { ...types.DEFAULT_SLEEP_CONFIG } }
    );
    assert.equal(measuredMetrics.timeInBedMinutes, 480);
    assert.equal(measuredMetrics.timeAsleepMinutes, 420);
    assert.equal(measuredMetrics.deficitMinutes, -30, 'Deficit must use time asleep (420 - 450 = -30)');
    assert.equal(measuredMetrics.scoreBreakdown.qualityRedistributed, false);
    assert.equal(measuredMetrics.scoreBreakdown.wakeTargetRedistributed, true, 'Unset targetWakeTime must skip & redistribute Wake target');
    assert.equal(measuredMetrics.scoreBreakdown.wakeTargetMax, 0);
    assertNoNaN(measuredMetrics, 'measuredMetrics');

    // Extreme latency + awake clamps cleanly at 0 asleep minutes without negative/NaN
    const extremeClamped = mod.computeSleepEntryMetrics(
      {
        sleepAt: '02:00',
        wakeAt: '04:00',
        napEnabled: false,
        napStart: '',
        napEnd: '',
        sleepLatencyMinutes: 200,
        nightAwakeMinutes: 200,
        energy: { morning: 3, afternoon: 3, evening: 3, night: 3 },
      },
      450,
      { dateKey: '2026-12-03', config: { ...types.DEFAULT_SLEEP_CONFIG } }
    );
    assert.equal(extremeClamped.timeInBedMinutes, 120);
    assert.equal(extremeClamped.timeAsleepMinutes, 0);
    assertNoNaN(extremeClamped, 'extremeClamped');

    // Old legacy entry (no optional v2 fields) still loads & computes cleanly without NaN
    const legacyMetrics = mod.computeSleepEntryMetrics(
      {
        sleepAt: '00:30',
        wakeAt: '08:00',
        napEnabled: false,
        napStart: '13:00',
        napEnd: '13:45',
        energy: { morning: 7, afternoon: 7, evening: 7, night: 6 },
      },
      450,
      { dateKey: '2026-12-01', config: { ...types.DEFAULT_SLEEP_CONFIG } }
    );
    assert.equal(legacyMetrics.timeInBedMinutes, 450);
    assert.equal(legacyMetrics.timeAsleepMinutes, 450);
    assert.equal(legacyMetrics.scoreBreakdown.qualityRedistributed, true);
    assertNoNaN(legacyMetrics, 'legacyMetrics');

    // 5. Regularity & social jetlag (2026-11-30 Mon .. 2026-12-06 Sun)
    const makeEntry = (date, sleepAt, wakeAt) => ({
      date,
      sleepAt,
      wakeAt,
      napEnabled: false,
      napStart: '',
      napEnd: '',
      energy: { morning: 7, afternoon: 7, evening: 7, night: 6 },
      scoreVersion: 2,
      updatedAt: `${date}T09:00:00.000Z`,
    });

    const regularEntries = {
      '2026-11-30': makeEntry('2026-11-30', '23:00', '06:30'), // Mon
      '2026-12-01': makeEntry('2026-12-01', '23:05', '06:35'), // Tue
      '2026-12-02': makeEntry('2026-12-02', '23:00', '06:30'), // Wed
      '2026-12-03': makeEntry('2026-12-03', '22:55', '06:25'), // Thu
      '2026-12-04': makeEntry('2026-12-04', '23:00', '06:30'), // Fri
      '2026-12-05': makeEntry('2026-12-05', '23:05', '06:35'), // Sat
    };
    const irregularEntries = {
      '2026-11-30': makeEntry('2026-11-30', '23:00', '06:30'), // Mon
      '2026-12-01': makeEntry('2026-12-01', '23:00', '06:30'), // Tue
      '2026-12-02': makeEntry('2026-12-02', '23:00', '06:30'), // Wed
      '2026-12-03': makeEntry('2026-12-03', '23:00', '06:30'), // Thu
      '2026-12-04': makeEntry('2026-12-04', '23:00', '06:30'), // Fri
      '2026-12-05': makeEntry('2026-12-05', '03:00', '10:30'), // Sat (+4h social jetlag)
    };
    const sundayCandidate = makeEntry('2026-12-06', '03:00', '10:30'); // Sun
    const steadySunday = makeEntry('2026-12-06', '23:00', '06:30');

    const regularMetrics = mod.computeSleepEntryMetrics(steadySunday, 450, {
      dateKey: '2026-12-06',
      storeEntries: regularEntries,
      config: { ...types.DEFAULT_SLEEP_CONFIG },
    });
    const jetlaggedMetrics = mod.computeSleepEntryMetrics(sundayCandidate, 450, {
      dateKey: '2026-12-06',
      storeEntries: irregularEntries,
      config: { ...types.DEFAULT_SLEEP_CONFIG },
    });
    assert.ok(
      regularMetrics.scoreBreakdown.regularityPts > jetlaggedMetrics.scoreBreakdown.regularityPts,
      `Expected higher regularityPts for steady schedule (${regularMetrics.scoreBreakdown.regularityPts}) vs shifted weekend (${jetlaggedMetrics.scoreBreakdown.regularityPts})`
    );
    const jetlagLow = mod.computeSocialJetlagMinutes({ ...regularEntries, '2026-12-06': steadySunday }, '2026-12-06', 14);
    const jetlagHigh = mod.computeSocialJetlagMinutes({ ...irregularEntries, '2026-12-06': sundayCandidate }, '2026-12-06', 14);
    assert.ok(jetlagLow !== null && jetlagLow <= 10, `Expected near-zero social jetlag, got ${jetlagLow}`);
    assert.ok(jetlagHigh !== null && jetlagHigh >= 200, `Expected large social jetlag (>=200m), got ${jetlagHigh}`);

    // Weekdays-only store yields null social jetlag (no misleading 0)
    const weekdaysOnly = {
      '2026-11-30': regularEntries['2026-11-30'],
      '2026-12-01': regularEntries['2026-12-01'],
    };
    assert.equal(mod.computeSocialJetlagMinutes(weekdaysOnly, '2026-12-01', 14), null);

    // 6. 7-day sleep debt: accumulates deficits, partial 50% weekend catch-up credit, and cap
    const debtStore = {
      config: { ...types.DEFAULT_SLEEP_CONFIG, goalMinutes: 450 },
      entries: {
        '2026-12-01': makeEntry('2026-12-01', '01:00', '06:30'), // 330m => -120m
        '2026-12-02': makeEntry('2026-12-02', '01:00', '06:30'), // 330m => -120m (total 240m)
        '2026-12-03': makeEntry('2026-12-03', '23:00', '08:30'), // 570m => +120m surplus => 50% offset (-60m) => 180m
      },
    };
    const debtRes = mod.compute7DaySleepDebt(debtStore, '2026-12-03');
    assert.equal(debtRes.debtMinutes, 180, 'Expected +120m catch-up to repay 60m (50%) leaving 180m debt');
    assert.equal(debtRes.isCapped, false);
    assertNoNaN(debtRes, 'debtRes');

    const extremeDebtStore = {
      config: { ...types.DEFAULT_SLEEP_CONFIG, goalMinutes: 480 },
      entries: {
        '2026-12-01': makeEntry('2026-12-01', '04:00', '06:00'), // -360m
        '2026-12-02': makeEntry('2026-12-02', '04:00', '06:00'), // -360m
        '2026-12-03': makeEntry('2026-12-03', '04:00', '06:00'), // -360m (raw 1080m > 900m cap)
      },
    };
    const cappedDebtRes = mod.compute7DaySleepDebt(extremeDebtStore, '2026-12-03');
    assert.equal(cappedDebtRes.debtMinutes, 900);
    assert.equal(cappedDebtRes.isCapped, true);

    // 7. Full 14-day chart + report no-NaN sweep
    const fullReport = mod.computeSleepHistoryReport(
      { config: types.DEFAULT_SLEEP_CONFIG, entries: { ...irregularEntries, '2026-12-06': sundayCandidate } },
      '30d',
      '2026-12-06'
    );
    assert.equal(fullReport.chart14Days.length, 14);
    assertNoNaN(fullReport, 'fullReport');

    console.log(
      'Sleep analytics sanity checks PASSED (empty/default ignored, midnight wrap, latency/awake, Score v2 redistribution, regularity & social jetlag, 7d debt cap & partial catch-up, 14d chart, no NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
