import assert from 'node:assert/strict';
import { createServer } from 'vite';

function assertNoNaN(value, pathLabel = 'root') {
  if (typeof value === 'number') {
    assert.ok(!Number.isNaN(value), `Encountered NaN at ${pathLabel}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, idx) => assertNoNaN(v, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaN(v, `${pathLabel}.${k}`);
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
    const typesMod = await server.ssrLoadModule('/src/types/dailyChecklist.ts');
    const logicMod = await server.ssrLoadModule('/src/utils/dailyChecklistLogic.ts');
    const storageMod = await server.ssrLoadModule('/src/services/dailyChecklistStorage.ts');

    // 1. Effective date across midnight (dayStartHour = 0) and late-night rollover (dayStartHour = 4)
    const beforeMidnight = new Date(2026, 11, 19, 23, 59, 30);
    const afterMidnight = new Date(2026, 11, 20, 0, 0, 5);
    assert.equal(logicMod.getEffectiveDateKey(beforeMidnight, 0), '2026-12-19');
    assert.equal(logicMod.getEffectiveDateKey(afterMidnight, 0), '2026-12-20');

    const twoAm = new Date(2026, 11, 20, 2, 0, 0);
    const fourAm = new Date(2026, 11, 20, 4, 0, 0);
    assert.equal(logicMod.getEffectiveDateKey(twoAm, 4), '2026-12-19');
    assert.equal(logicMod.getEffectiveDateKey(fourAm, 4), '2026-12-20');

    // 2. Weekday filters & ensureDay across midnight
    // 2026-12-19 = Sat (6), 2026-12-20 = Sun (0), 2026-12-21 = Mon (1)
    let store = typesMod.createDefaultDailyChecklistStore();
    store = {
      ...store,
      template: [
        { id: 't-daily', text: 'Daily DSA', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'dsaFirstSolves', min: 1 }, { kind: 'dsaRevisions', min: 1 }] },
        { id: 't-weekday', text: 'Mon-Fri Standup', weekdays: [1, 2, 3, 4, 5], links: [] },
        { id: 't-sun', text: 'Sunday Review', weekdays: [0], links: [] },
      ],
    };

    const satRes = logicMod.ensureDay(store, undefined, beforeMidnight);
    assert.equal(satRes.created, true);
    assert.equal(satRes.dateKey, '2026-12-19');
    assert.deepEqual(satRes.store.days['2026-12-19'].tasks.map((t) => t.templateId), ['t-daily']);

    const sunRes = logicMod.ensureDay(satRes.store, undefined, afterMidnight);
    assert.equal(sunRes.created, true);
    assert.equal(sunRes.dateKey, '2026-12-20');
    assert.deepEqual(sunRes.store.days['2026-12-20'].tasks.map((t) => t.templateId), ['t-daily', 't-sun']);

    const monRes = logicMod.ensureDay(sunRes.store, '2026-12-21');
    assert.deepEqual(monRes.store.days['2026-12-21'].tasks.map((t) => t.templateId), ['t-daily', 't-weekday']);

    // 3. No back-fill for skipped days
    const jumpRes = logicMod.ensureDay(monRes.store, '2026-12-25');
    assert.equal(jumpRes.store.days['2026-12-22'], undefined);
    assert.equal(jumpRes.store.days['2026-12-23'], undefined);
    assert.equal(jumpRes.store.days['2026-12-24'], undefined);
    assert.ok(jumpRes.store.days['2026-12-25']);

    // 4. Carry-over unfinished one-offs (on vs off)
    let carryBase = logicMod.addOneOffTask(satRes.store, '2026-12-19', 'Call mentor');
    carryBase = logicMod.addOneOffTask(carryBase, '2026-12-19', 'Completed errand');
    const doneOneOffId = carryBase.days['2026-12-19'].tasks.find((t) => t.text === 'Completed errand').id;
    carryBase = logicMod.toggleDayTask(carryBase, '2026-12-19', doneOneOffId);

    const noCarryNext = logicMod.ensureDay(
      { ...carryBase, settings: { ...carryBase.settings, carryOver: false } },
      '2026-12-20'
    );
    assert.equal(noCarryNext.carriedCount, 0);
    assert.equal(noCarryNext.store.days['2026-12-20'].tasks.some((t) => t.text === 'Call mentor'), false);
    assert.equal(noCarryNext.store.days['2026-12-19'].tasks.some((t) => t.text === 'Call mentor'), true);

    const yesCarryNext = logicMod.ensureDay(
      { ...carryBase, settings: { ...carryBase.settings, carryOver: true } },
      '2026-12-20'
    );
    assert.equal(yesCarryNext.carriedCount, 1);
    const carriedTask = yesCarryNext.store.days['2026-12-20'].tasks.find((t) => t.text === 'Call mentor');
    assert.ok(carriedTask);
    assert.equal(carriedTask.carried, true);
    assert.equal(carriedTask.oneOff, true);
    assert.equal(carriedTask.done, false);
    // Moved off the previous day cleanly; completed errand stayed on 2026-12-19
    assert.equal(yesCarryNext.store.days['2026-12-19'].tasks.some((t) => t.text === 'Call mentor'), false);
    assert.equal(yesCarryNext.store.days['2026-12-19'].tasks.some((t) => t.text === 'Completed errand'), true);

    // 5. Template editing rules: today gets unticked add; removing only removes unticked from today; past untouched
    let tplStore = yesCarryNext.store;
    const pastSnapshotBefore = JSON.stringify(tplStore.days['2026-12-19']);
    tplStore = logicMod.addTemplateTask(tplStore, 'Read 10 pages', '2026-12-20', [0, 1, 2, 3, 4, 5, 6], []);
    assert.equal(JSON.stringify(tplStore.days['2026-12-19']), pastSnapshotBefore);
    const addedToday = tplStore.days['2026-12-20'].tasks.find((t) => t.text === 'Read 10 pages');
    assert.ok(addedToday && !addedToday.done);
    const readTplId = addedToday.templateId;

    tplStore = logicMod.renameTemplateTask(tplStore, readTplId, 'Read 15 pages', '2026-12-20');
    assert.equal(
      tplStore.days['2026-12-20'].tasks.find((t) => t.templateId === readTplId).text,
      'Read 15 pages'
    );
    assert.equal(JSON.stringify(tplStore.days['2026-12-19']), pastSnapshotBefore);

    // Remove while unticked -> gone from today
    tplStore = logicMod.removeTemplateTask(tplStore, readTplId, '2026-12-20');
    assert.equal(
      tplStore.days['2026-12-20'].tasks.some((t) => t.templateId === readTplId),
      false
    );

    // Add again, tick it, then remove template -> stays ticked in today
    tplStore = logicMod.addTemplateTask(tplStore, 'Stretch 5 min', '2026-12-20', [0, 1, 2, 3, 4, 5, 6], []);
    const stretchTask = tplStore.days['2026-12-20'].tasks.find((t) => t.text === 'Stretch 5 min');
    tplStore = logicMod.toggleDayTask(tplStore, '2026-12-20', stretchTask.id);
    tplStore = logicMod.removeTemplateTask(tplStore, stretchTask.templateId, '2026-12-20');
    assert.equal(
      tplStore.days['2026-12-20'].tasks.some((t) => t.id === stretchTask.id && t.done),
      true
    );
    assert.equal(JSON.stringify(tplStore.days['2026-12-19']), pastSnapshotBefore);

    // 6. evaluateLinks: blank DSA ignored, composite DSA link (1 first + 1 revision), audio path, journal, sleep, habits + manualOverride + no auto-untick
    let linkStore = {
      template: [
        {
          id: 'l-dsa',
          text: '1 new + 1 old DSA',
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          links: [
            { kind: 'dsaFirstSolves', min: 1 },
            { kind: 'dsaRevisions', min: 1 },
          ],
        },
        { id: 'l-voice', text: 'Voice note', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'dsaAudioRecorded', min: 1 }] },
        { id: 'l-journal', text: 'Journal saved', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'journalSaved' }] },
        { id: 'l-sleep', text: 'Sleep logged', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'sleepLogged' }] },
        { id: 'l-habits', text: 'All habits done', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'habitsAllDone' }] },
      ],
      settings: { dayStartHour: 0, carryOver: false, streakThresholdPct: 80 },
      days: {},
    };
    linkStore = logicMod.ensureDay(linkStore, '2026-12-19').store;

    // Blank DSA + empty journal + default sleep + zero habits -> NOTHING auto-ticks
    const dsaOnlyBlank = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7] },
      entries: {
        '2026-12-19': [
          {
            id: 'blank-1',
            date: '2026-12-19',
            title: '   ',
            topics: [],
            attemptType: 'first',
            mistakeTags: [],
            audioFilePath: 'C:\\should-be-ignored.wav',
            aiReport: '',
            improveNext: '',
            improveItems: [],
            createdAt: '2026-12-19T10:00:00Z',
            updatedAt: '2026-12-19T10:00:00Z',
          },
        ],
      },
    };
    const blankEval = logicMod.evaluateLinks(
      linkStore.days['2026-12-19'],
      null,
      null,
      [],
      dsaOnlyBlank,
      linkStore.template
    );
    assert.equal(blankEval.changed, false);
    assert.equal(blankEval.autoTickedIds.length, 0);

    // Only 1 first solve (no revision yet) -> l-dsa stays false, l-voice ticks (has audioFilePath)
    const dsaPartial = {
      ...dsaOnlyBlank,
      entries: {
        '2026-12-19': [
          {
            ...dsaOnlyBlank.entries['2026-12-19'][0],
            id: 'first-1',
            lcNumber: 1,
            title: 'Two Sum',
            attemptType: 'first',
            audioFilePath: 'D:\\audio\\two_sum.wav',
          },
        ],
      },
    };
    const partialEval = logicMod.evaluateLinks(
      linkStore.days['2026-12-19'],
      null,
      null,
      [],
      dsaPartial,
      linkStore.template
    );
    assert.equal(partialEval.changed, true);
    assert.equal(partialEval.day.tasks.find((t) => t.templateId === 'l-dsa').done, false);
    assert.equal(partialEval.day.tasks.find((t) => t.templateId === 'l-voice').done, true);
    assert.equal(partialEval.day.tasks.find((t) => t.templateId === 'l-voice').doneBy, 'auto');

    // Add 1 revision + journal + sleep + 100% habits -> all 5 tick
    const dsaComplete = {
      ...dsaPartial,
      entries: {
        '2026-12-19': [
          ...dsaPartial.entries['2026-12-19'],
          {
            ...dsaOnlyBlank.entries['2026-12-19'][0],
            id: 'rev-1',
            lcNumber: 19,
            title: '',
            attemptType: 'revision',
            audioFilePath: '',
          },
        ],
      },
    };
    const journalComplete = {
      config: { questions: [], habits: [], pillars: [] },
      entries: {
        '2026-12-19': {
          date: '2026-12-19',
          answers: { q1: 'Solved two problems cleanly.' },
          habits: {},
          pillars: {},
          updatedAt: '2026-12-19T20:00:00Z',
        },
      },
    };
    const sleepComplete = {
      config: { goalMinutes: 450, goalVersions: [] },
      entries: {
        '2026-12-19': {
          date: '2026-12-19',
          sleepAt: '23:30',
          wakeAt: '07:00',
          napEnabled: false,
          energy: { morning: 7, afternoon: 7, evening: 7, night: 7 },
          triggers: { lateCaffeine: false, screensBeforeBed: false, lateWorkout: false, heavyLateMeal: false },
          updatedAt: '2026-12-19T07:05:00Z',
        },
      },
    };
    const habitsComplete = [
      { id: 'h1', name: 'Read', days: { '2026-12-19': true }, streak: 1 },
    ];

    const fullEval = logicMod.evaluateLinks(
      partialEval.day,
      journalComplete,
      sleepComplete,
      habitsComplete,
      dsaComplete,
      linkStore.template
    );
    assert.equal(fullEval.day.tasks.every((t) => t.done && t.doneBy === 'auto'), true);

    // Data later becomes empty/false -> must NOT auto-untick!
    const revertDataEval = logicMod.evaluateLinks(
      fullEval.day,
      null,
      null,
      [],
      null,
      linkStore.template
    );
    assert.equal(revertDataEval.changed, false);
    assert.equal(revertDataEval.day.tasks.every((t) => t.done), true);

    // User manually unticks an auto task -> sets manualOverride=true -> evaluateLinks never re-auto-ticks that day
    let overrideStore = {
      ...linkStore,
      days: { '2026-12-19': fullEval.day },
    };
    const dsaTaskId = overrideStore.days['2026-12-19'].tasks.find((t) => t.templateId === 'l-dsa').id;
    overrideStore = logicMod.toggleDayTask(overrideStore, '2026-12-19', dsaTaskId);
    const untickedTask = overrideStore.days['2026-12-19'].tasks.find((t) => t.id === dsaTaskId);
    assert.equal(untickedTask.done, false);
    assert.equal(untickedTask.manualOverride, true);
    assert.equal(untickedTask.doneBy, null);

    const afterOverrideEval = logicMod.evaluateDayInStore(
      overrideStore,
      '2026-12-19',
      journalComplete,
      sleepComplete,
      habitsComplete,
      dsaComplete
    );
    assert.equal(afterOverrideEval.changed, false);
    assert.equal(
      afterOverrideEval.store.days['2026-12-19'].tasks.find((t) => t.id === dsaTaskId).done,
      false
    );

    // 7. Streak & history calculation (thresholdPct=80, today grace, skipped day breaks streak, topSkipped)
    const streakStore = {
      template: [
        { id: 't1', text: 'Task A', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [] },
        { id: 't2', text: 'Task B', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [] },
      ],
      settings: { dayStartHour: 0, carryOver: false, streakThresholdPct: 80 },
      days: {
        // Past 3-day qualifying run: Dec 10, 11, 12 (100%) -> Dec 13 missing -> bestStreak 3
        '2026-12-10': { date: '2026-12-10', tasks: [{ id: '1', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false }] },
        '2026-12-11': { date: '2026-12-11', tasks: [{ id: '2', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false }] },
        '2026-12-12': { date: '2026-12-12', tasks: [{ id: '3', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false }] },
        // Current 2-day qualifying run: Dec 17, Dec 18 (100%), Today Dec 19 at 50% (incomplete -> grace from yesterday = 2)
        '2026-12-17': { date: '2026-12-17', tasks: [{ id: '4', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false }] },
        '2026-12-18': { date: '2026-12-18', tasks: [{ id: '5', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false }] },
        '2026-12-19': {
          date: '2026-12-19',
          tasks: [
            { id: '6', templateId: 't1', text: 'Task A', done: true, doneBy: 'manual', oneOff: false, manualOverride: false },
            { id: '7', templateId: 't2', text: 'Task B', done: false, doneBy: null, oneOff: false, manualOverride: false },
          ],
        },
      },
    };
    const hist = logicMod.computeDailyChecklistHistory(streakStore, '2026-12-19');
    assertNoNaN(hist, 'history');
    assert.equal(hist.bestStreak, 3);
    assert.equal(hist.currentStreak, 2);
    assert.equal(hist.heat30Days.length, 30);
    assert.equal(hist.heat30Days.find((c) => c.date === '2026-12-13').hasEntry, false);
    assert.equal(hist.topSkipped.length, 1);
    assert.equal(hist.topSkipped[0].text, 'Task B');
    assert.equal(hist.topSkipped[0].missRatePct, 100);

    // 8. DST spring-forward & fall-back calendar consistency (no off-by-one shift)
    assert.equal(logicMod.shiftDateKey('2026-03-08', 1), '2026-03-09');
    assert.equal(logicMod.shiftDateKey('2026-03-08', -1), '2026-03-07');
    assert.equal(logicMod.shiftDateKey('2026-11-01', 1), '2026-11-02');
    assert.equal(logicMod.shiftDateKey('2026-11-01', -1), '2026-10-31');
    assert.equal(logicMod.getEffectiveDateKey(new Date(2026, 2, 8, 2, 30, 0), 4), '2026-03-07');
    assert.equal(logicMod.getEffectiveDateKey(new Date(2026, 10, 1, 1, 30, 0), 4), '2026-10-31');
    assert.equal(logicMod.getWeekdayFromDateKey('2026-03-08'), 0);
    assert.equal(logicMod.getWeekdayFromDateKey('2026-11-01'), 0);

    // 9. Serialization round trip + corrupt inputs
    assert.equal(storageMod.normalizeDailyChecklistStore(null), null);
    assert.equal(storageMod.normalizeDailyChecklistStore('corrupt'), null);
    assert.equal(storageMod.normalizeDailyChecklistStore({ template: 'bad', settings: {}, days: {} }), null);
    assert.equal(storageMod.normalizeDailyChecklistStore({ template: [], settings: [], days: {} }), null);
    assert.equal(storageMod.normalizeDailyChecklistStore({ template: [], settings: {}, days: [] }), null);

    const messyInput = {
      template: [
        { id: 't1', text: '  Valid task  ', weekdays: [1, 1, 9, 5], links: [{ kind: 'dsaFirstSolves', min: 2 }, { kind: 'bogusKind', min: 3 }] },
        { id: 't-empty', text: '   ', weekdays: [0], links: [] },
      ],
      settings: { dayStartHour: 99, carryOver: 1, streakThresholdPct: 150 },
      days: {
        'bad-date': { date: 'bad-date', tasks: [] },
        '2026-12-19': {
          date: '2026-12-19',
          tasks: [{ id: 'x1', templateId: 't1', text: 'Valid task', done: true, doneBy: 'bogus', oneOff: false, manualOverride: false }],
        },
      },
    };
    const normalized = storageMod.normalizeDailyChecklistStore(messyInput);
    assertNoNaN(normalized, 'normalized');
    assert.equal(normalized.template.length, 1);
    assert.deepEqual(normalized.template[0].weekdays, [1, 5]);
    assert.deepEqual(normalized.template[0].links, [{ kind: 'dsaFirstSolves', min: 2 }]);
    assert.equal(normalized.settings.dayStartHour, 6);
    assert.equal(normalized.settings.carryOver, true);
    assert.equal(normalized.settings.streakThresholdPct, 100);
    assert.equal(normalized.days['bad-date'], undefined);
    assert.equal(normalized.days['2026-12-19'].tasks[0].doneBy, 'manual');

    const roundTrip = storageMod.normalizeDailyChecklistStore(JSON.parse(JSON.stringify(normalized)));
    assert.deepEqual(roundTrip, normalized);

    // 10. Upgrades: starter bundle, live progress hints, rename, priority, promote, move-to-tomorrow
    let upgradedStore = logicMod.applyStarterBundle(
      typesMod.createDefaultDailyChecklistStore(),
      'engineering-dsa',
      '2026-12-19'
    );
    assert.equal(upgradedStore.template.length, 5);
    assert.equal(upgradedStore.days['2026-12-19'].tasks.length, 5);
    assert.equal(upgradedStore.days['2026-12-19'].tasks[0].priority, 'high');
    assert.equal(upgradedStore.days['2026-12-19'].tasks[0].timeOfDay, 'study');

    const progressHint = logicMod.describeAutoLinkProgress(upgradedStore.template[0].links, {
      dsaFirstSolves: 1,
      dsaRevisions: 0,
      dsaAudioRecorded: 0,
      dsaAny: 1,
      journalSaved: false,
      sleepLogged: true,
      habitsDoneCount: 2,
      habitsDueCount: 4,
      habitsPct: 50,
    });
    assert.equal(progressHint.hintText, '1/1 new · 0/1 rev');
    assert.equal(progressHint.targetType, 'dsa');

    upgradedStore = logicMod.addOneOffTask(upgradedStore, '2026-12-19', 'Fix bug');
    const oneOffA = upgradedStore.days['2026-12-19'].tasks.find((t) => t.text === 'Fix bug');
    upgradedStore = logicMod.renameDayTask(upgradedStore, '2026-12-19', oneOffA.id, 'Fix edge case');
    upgradedStore = logicMod.toggleDayTaskPriority(upgradedStore, '2026-12-19', oneOffA.id);
    assert.equal(
      upgradedStore.days['2026-12-19'].tasks.find((t) => t.id === oneOffA.id).text,
      'Fix edge case'
    );
    assert.equal(
      upgradedStore.days['2026-12-19'].tasks.find((t) => t.id === oneOffA.id).priority,
      'high'
    );

    upgradedStore = logicMod.moveOneOffToDate(upgradedStore, '2026-12-19', oneOffA.id, '2026-12-20');
    assert.equal(
      upgradedStore.days['2026-12-19'].tasks.some((t) => t.id === oneOffA.id),
      false
    );
    assert.equal(
      upgradedStore.days['2026-12-20'].tasks.some((t) => t.text === 'Fix edge case' && t.carried),
      true
    );

    upgradedStore = logicMod.addOneOffTask(upgradedStore, '2026-12-19', 'Drink 3L water');
    const promoteTarget = upgradedStore.days['2026-12-19'].tasks.find((t) => t.text === 'Drink 3L water');
    upgradedStore = logicMod.promoteOneOffToRoutine(upgradedStore, '2026-12-19', promoteTarget.id);
    assert.equal(upgradedStore.template.some((t) => t.text === 'Drink 3L water'), true);
    assert.equal(
      upgradedStore.days['2026-12-19'].tasks.find((t) => t.id === promoteTarget.id).oneOff,
      false
    );

    const deletedCountBefore = upgradedStore.days['2026-12-19'].tasks.length;
    upgradedStore = logicMod.deleteDayTask(upgradedStore, '2026-12-19', promoteTarget.id);
    assert.equal(upgradedStore.days['2026-12-19'].tasks.length, deletedCountBefore - 1);

    console.log(
      'Daily Checklist checks PASSED (midnight/dayStartHour rollover, weekdays, no back-fill, carry-over, template edit rules, evaluateLinks, blank DSA ignored, manualOverride, streaks, DST days, serialization, corrupt input, and zero NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error('Daily Checklist checks FAILED:', err);
  process.exit(1);
});
