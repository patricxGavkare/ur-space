import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { registerJsonFileStore } = require('../electron/storeManager.cjs');
const { createLogger } = require('../electron/logger.cjs');

function createFakeIpcMain() {
  const asyncHandlers = new Map();
  const syncHandlers = new Map();

  return {
    handle(channel, fn) {
      asyncHandlers.set(channel, fn);
    },
    on(channel, fn) {
      syncHandlers.set(channel, fn);
    },
    async invoke(channel, ...args) {
      const fn = asyncHandlers.get(channel);
      if (!fn) throw new Error(`No async handler for ${channel}`);
      return fn({}, ...args);
    },
    sendSync(channel, ...args) {
      const fn = syncHandlers.get(channel);
      if (!fn) throw new Error(`No sync handler for ${channel}`);
      const event = { returnValue: undefined };
      fn(event, ...args);
      return event.returnValue;
    },
  };
}

function isValidTestStore(parsed) {
  return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.workspaces));
}

async function main() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ur-space-store-test-'));

  try {
    // 1. Missing file returns null; normal save + load works
    {
      const dir = path.join(rootDir, 'case-normal');
      fs.mkdirSync(dir, { recursive: true });
      const ipc = createFakeIpcMain();
      const logger = createLogger({ getLogsDir: () => path.join(dir, 'logs') });

      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        logger,
        retryDelayMs: 5,
      });

      const missing = await ipc.invoke('store:load');
      assert.equal(missing, null, 'Missing main file should return null');

      const sample = {
        activeWorkspaceId: 'ws-1',
        workspaces: [{ id: 'ws-1', name: 'Main', updatedAt: '2026-12-03T10:00:00.000Z', nodes: [] }],
      };
      const saveRes = await ipc.invoke('store:save', sample);
      assert.equal(saveRes.ok, true, 'Normal save should succeed');

      // Re-instantiate store handler to verify fresh load from disk
      const ipcReload = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipcReload,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        retryDelayMs: 5,
      });
      const loaded = await ipcReload.invoke('store:load');
      assert.equal(loaded.activeWorkspaceId, 'ws-1');
      assert.equal(loaded.recoveredFrom, undefined);
    }

    // 2. Corrupt main file quarantines bad file, picks newest valid backup by updatedAt,
    //    and refuses saves until <prefix>:accept-recovery is called.
    {
      const dir = path.join(rootDir, 'case-corrupt');
      fs.mkdirSync(dir, { recursive: true });
      const mainFile = path.join(dir, 'workspaces.json');
      fs.writeFileSync(mainFile, '{ invalid json !!!', 'utf8');

      const olderBackup = {
        activeWorkspaceId: 'ws-old',
        workspaces: [{ id: 'ws-old', updatedAt: '2026-12-02T08:00:00.000Z' }],
      };
      const newerBackup = {
        activeWorkspaceId: 'ws-new',
        workspaces: [{ id: 'ws-new', updatedAt: '2026-12-03T16:35:00.000Z' }],
      };
      // Put older in bak1 and newer in bak2 to verify selection uses updatedAt, NOT bak1 blindly
      fs.writeFileSync(path.join(dir, 'workspaces.bak1.json'), JSON.stringify(olderBackup), 'utf8');
      fs.writeFileSync(path.join(dir, 'workspaces.bak2.json'), JSON.stringify(newerBackup), 'utf8');

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        retryDelayMs: 5,
      });

      const recovered = await ipc.invoke('store:load');
      assert.equal(recovered.activeWorkspaceId, 'ws-new', 'Should pick newest backup by updatedAt');
      assert.equal(recovered.recoveredFrom, 'workspaces.bak2.json');
      assert.ok(recovered.recoveredDate, 'Recovered response should include recoveredDate');

      const files = fs.readdirSync(dir);
      assert.ok(
        files.some((f) => f.startsWith('workspaces.corrupt-') && f.endsWith('.json')),
        'Bad main file should be copied to workspaces.corrupt-<ts>.json'
      );
      assert.ok(fs.existsSync(mainFile), 'Bad main file must never be deleted');

      // Refused save until accept-recovery
      const refusedAsync = await ipc.invoke('store:save', newerBackup);
      assert.equal(refusedAsync.ok, false);
      assert.equal(refusedAsync.reason, 'recovery-pending');

      const refusedSync = ipc.sendSync('store:save-sync', newerBackup);
      assert.equal(refusedSync, false, 'Sync save must also be refused while recovery is pending');

      await ipc.invoke('store:accept-recovery');
      const allowedAfterAccept = await ipc.invoke('store:save', newerBackup);
      assert.equal(allowedAfterAccept.ok, true, 'Save should succeed after accept-recovery');
    }

    // 3. Transient read error retries and succeeds WITHOUT triggering backup recovery or corrupt quarantine
    {
      const dir = path.join(rootDir, 'case-transient');
      fs.mkdirSync(dir, { recursive: true });
      const mainData = {
        activeWorkspaceId: 'ws-live',
        workspaces: [{ id: 'ws-live', updatedAt: '2026-12-03T18:00:00.000Z' }],
      };
      const oldBackup = {
        activeWorkspaceId: 'ws-bak',
        workspaces: [{ id: 'ws-bak', updatedAt: '2026-12-01T10:00:00.000Z' }],
      };
      fs.writeFileSync(path.join(dir, 'workspaces.json'), JSON.stringify(mainData), 'utf8');
      fs.writeFileSync(path.join(dir, 'workspaces.bak1.json'), JSON.stringify(oldBackup), 'utf8');

      let readAttempt = 0;
      const flakyFs = {
        constants: fs.constants,
        existsSync: fs.existsSync,
        statSync: fs.statSync,
        mkdirSync: fs.mkdirSync,
        writeFileSync: fs.writeFileSync,
        renameSync: fs.renameSync,
        unlinkSync: fs.unlinkSync,
        copyFileSync: fs.copyFileSync,
        readdirSync: fs.readdirSync,
        promises: {
          ...fs.promises,
          async readFile(target, enc) {
            if (target.endsWith('workspaces.json') && readAttempt < 2) {
              readAttempt += 1;
              const err = new Error('Simulated temporary EBUSY lock');
              err.code = 'EBUSY';
              throw err;
            }
            return fs.promises.readFile(target, enc);
          },
        },
      };

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        fsApi: flakyFs,
        retryDelayMs: 5,
      });

      const result = await ipc.invoke('store:load');
      assert.equal(readAttempt, 2, 'Should retry transient EBUSY read failures');
      assert.equal(result.activeWorkspaceId, 'ws-live', 'Transient read should recover main file');
      assert.equal(result.recoveredFrom, undefined, 'Transient read must NOT trigger backup recovery');
      assert.ok(
        !fs.readdirSync(dir).some((f) => f.includes('.corrupt-')),
        'Transient read must NOT create corrupt quarantine file'
      );
    }

    // 4. External mtime change detection (stale-write guard) + force overwrite
    {
      const dir = path.join(rootDir, 'case-conflict');
      fs.mkdirSync(dir, { recursive: true });
      const mainFile = path.join(dir, 'workspaces.json');
      const v1 = { activeWorkspaceId: 'ws-1', workspaces: [{ id: 'ws-1', v: 1 }] };
      fs.writeFileSync(mainFile, JSON.stringify(v1), 'utf8');

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        retryDelayMs: 5,
      });

      await ipc.invoke('store:load');

      // Simulate external process updating the file + changing its mtime
      const externalData = { activeWorkspaceId: 'ws-ext', workspaces: [{ id: 'ws-ext', v: 2 }] };
      fs.writeFileSync(mainFile, JSON.stringify(externalData), 'utf8');
      const futureTime = new Date(Date.now() + 5000);
      fs.utimesSync(mainFile, futureTime, futureTime);

      const conflictRes = await ipc.invoke('store:save', {
        activeWorkspaceId: 'ws-local',
        workspaces: [{ id: 'ws-local', v: 3 }],
      });
      assert.equal(conflictRes.ok, false, 'Stale-write guard should refuse write on mtime mismatch');
      assert.equal(conflictRes.reason, 'conflict');

      const diskAfterRefusal = JSON.parse(fs.readFileSync(mainFile, 'utf8'));
      assert.equal(diskAfterRefusal.activeWorkspaceId, 'ws-ext', 'Disk file must stay untouched on refusal');

      // Overwrite allowed when force: true
      const forceRes = await ipc.invoke(
        'store:save',
        { activeWorkspaceId: 'ws-local', workspaces: [{ id: 'ws-local', v: 3 }] },
        { force: true }
      );
      assert.equal(forceRes.ok, true, 'Forced overwrite should succeed after conflict');
    }

    // 5. Sync save + 10-backup rotation pruning + 14-day logger pruning
    {
      const dir = path.join(rootDir, 'case-sync-and-backups');
      fs.mkdirSync(dir, { recursive: true });
      const logsDir = path.join(dir, 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      fs.writeFileSync(path.join(logsDir, 'ur-space-2020-01-01.log'), 'old\n', 'utf8');

      const logger = createLogger({ getLogsDir: () => logsDir, maxDays: 14 });
      logger.info('test-start');
      assert.equal(
        fs.existsSync(path.join(logsDir, 'ur-space-2020-01-01.log')),
        false,
        'Logger should prune log files older than 14 days'
      );

      const ipc = createFakeIpcMain();
      const handle = registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'store',
        filePrefix: 'workspaces',
        isValid: isValidTestStore,
        logger,
        backupIntervalMs: 0,
        maxBackups: 10,
      });

      assert.equal(await ipc.invoke('store:load'), null);

      const syncOk = ipc.sendSync('store:save-sync', {
        activeWorkspaceId: 'ws-sync',
        workspaces: [{ id: 'ws-sync', updatedAt: '2026-12-03T19:00:00.000Z' }],
      });
      assert.equal(syncOk, true, 'Sync save should succeed');

      // Take 12 backups and verify max 10 timestamped backups remain
      for (let i = 0; i < 12; i++) {
        handle.takeBackupNowSync('test');
      }
      const bakCount = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith('workspaces.bak-') && f.endsWith('.json')).length;
      assert.equal(bakCount, 10, `Expected 10 rotated backups kept, got ${bakCount}`);
    }

    // 6. DSA Store (dsa.json) resilience: load/save, corrupt quarantine + accept gate, conflict guard, sync save
    {
      const dir = path.join(rootDir, 'case-dsa-store');
      fs.mkdirSync(dir, { recursive: true });
      const isValidDsa = (parsed) =>
        Boolean(
          parsed &&
            typeof parsed === 'object' &&
            parsed.config &&
            typeof parsed.config.weeklyGoal === 'number' &&
            parsed.entries &&
            typeof parsed.entries === 'object' &&
            !Array.isArray(parsed.entries)
        );

      const dsaFile = path.join(dir, 'dsa.json');
      const backupDsa = {
        config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
        entries: { '2026-12-01': [{ id: 'p1', date: '2026-12-01', title: 'Two Sum', topics: ['Array'], attemptType: 'first', mistakeTags: [], aiReport: '', improveNext: '', improveItems: [], createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }] },
      };
      fs.writeFileSync(path.join(dir, 'dsa.bak1.json'), JSON.stringify(backupDsa), 'utf8');
      fs.writeFileSync(dsaFile, '{ corrupt dsa json', 'utf8');

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'dsa',
        filePrefix: 'dsa',
        isValid: isValidDsa,
        retryDelayMs: 5,
      });

      const loaded = await ipc.invoke('dsa:load');
      assert.equal(loaded.recoveredFrom, 'dsa.bak1.json');
      assert.equal(loaded.entries['2026-12-01'][0].title, 'Two Sum');

      // Refuses normal save before accept-recovery
      const blocked = await ipc.invoke('dsa:save', backupDsa);
      assert.equal(blocked.ok, false);
      assert.equal(blocked.reason, 'recovery-pending');

      await ipc.invoke('dsa:accept-recovery');
      const savedOk = await ipc.invoke('dsa:save', {
        ...backupDsa,
        config: { weeklyGoal: 7, customTopics: ['Trie'], reviewIntervals: [1, 3, 7, 21] },
      });
      assert.equal(savedOk.ok, true);

      const syncOk = ipc.sendSync('dsa:save-sync', backupDsa);
      assert.equal(syncOk, true);
    }

    // 7. Annotations Store (annotations.json) resilience: load/save, corrupt quarantine + accept gate, sync save
    {
      const dir = path.join(rootDir, 'case-annotations-store');
      fs.mkdirSync(dir, { recursive: true });
      const isValidAnnotations = (parsed) =>
        Boolean(
          parsed &&
            typeof parsed === 'object' &&
            parsed.docs &&
            typeof parsed.docs === 'object' &&
            !Array.isArray(parsed.docs)
        );

      const annoFile = path.join(dir, 'annotations.json');
      const backupAnno = {
        version: 1,
        docs: {
          'fileLink-1': {
            cardId: 'fileLink-1',
            imageWidth: 800,
            imageHeight: 600,
            items: [
              {
                id: 'a1',
                kind: 'pen',
                color: '#ef4444',
                width: 3,
                opacity: 1,
                points: [[10, 20], [30, 40]],
              },
            ],
            updatedAt: '2026-12-08T10:00:00Z',
          },
        },
      };
      fs.writeFileSync(path.join(dir, 'annotations.bak1.json'), JSON.stringify(backupAnno), 'utf8');
      fs.writeFileSync(annoFile, '{ corrupt annotations json', 'utf8');

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'annotations',
        filePrefix: 'annotations',
        isValid: isValidAnnotations,
        retryDelayMs: 5,
      });

      const loaded = await ipc.invoke('annotations:load');
      assert.equal(loaded.recoveredFrom, 'annotations.bak1.json');
      assert.equal(loaded.docs['fileLink-1'].items.length, 1);

      const blocked = await ipc.invoke('annotations:save', backupAnno);
      assert.equal(blocked.ok, false);
      assert.equal(blocked.reason, 'recovery-pending');

      await ipc.invoke('annotations:accept-recovery');
      const savedOk = await ipc.invoke('annotations:save', backupAnno);
      assert.equal(savedOk.ok, true);

      const syncOk = ipc.sendSync('annotations:save-sync', backupAnno);
      assert.equal(syncOk, true);
    }

    // 8. Daily Checklist store (dailyChecklist.json) resilience: corrupt recovery + accept gate + sync save
    {
      const dir = path.join(rootDir, 'dailyChecklistStore');
      fs.mkdirSync(dir, { recursive: true });
      const dcFile = path.join(dir, 'dailyChecklist.json');
      const isValidDailyChecklist = (parsed) =>
        Boolean(
          parsed &&
            typeof parsed === 'object' &&
            Array.isArray(parsed.template) &&
            parsed.settings &&
            typeof parsed.settings === 'object' &&
            !Array.isArray(parsed.settings) &&
            parsed.days &&
            typeof parsed.days === 'object' &&
            !Array.isArray(parsed.days)
        );
      const backupDc = {
        template: [{ id: 't1', text: '1 new DSA question', weekdays: [0, 1, 2, 3, 4, 5, 6], links: [{ kind: 'dsaFirstSolves', min: 1 }] }],
        settings: { dayStartHour: 0, carryOver: false, streakThresholdPct: 80 },
        days: {
          '2026-12-19': {
            date: '2026-12-19',
            tasks: [{ id: 'dt1', templateId: 't1', text: '1 new DSA question', done: false, doneBy: null, oneOff: false, manualOverride: false }],
          },
        },
      };
      fs.writeFileSync(path.join(dir, 'dailyChecklist.bak1.json'), JSON.stringify(backupDc), 'utf8');
      fs.writeFileSync(dcFile, '{ corrupt dailyChecklist json', 'utf8');

      const ipc = createFakeIpcMain();
      registerJsonFileStore({
        ipcMain: ipc,
        getUserDataDir: () => dir,
        channelPrefix: 'dailyChecklist',
        filePrefix: 'dailyChecklist',
        isValid: isValidDailyChecklist,
        retryDelayMs: 5,
      });

      const loaded = await ipc.invoke('dailyChecklist:load');
      assert.equal(loaded.recoveredFrom, 'dailyChecklist.bak1.json');
      assert.equal(loaded.template.length, 1);

      const blocked = await ipc.invoke('dailyChecklist:save', backupDc);
      assert.equal(blocked.ok, false);
      assert.equal(blocked.reason, 'recovery-pending');

      await ipc.invoke('dailyChecklist:accept-recovery');
      const savedOk = await ipc.invoke('dailyChecklist:save', backupDc);
      assert.equal(savedOk.ok, true);

      const syncOk = ipc.sendSync('dailyChecklist:save-sync', backupDc);
      assert.equal(syncOk, true);
    }

    console.log(
      'Store resilience checks PASSED (normal save/load, corrupt recovery + accept gate, transient read retry, mtime conflict guard, missing file null, sync save, 10-backup & 14-day log pruning, dsa.json, annotations.json, dailyChecklist.json).'
    );
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Store resilience checks FAILED:', err);
  process.exit(1);
});
