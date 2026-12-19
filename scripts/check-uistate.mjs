import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ALLOWED_KEYS, createUiStateManager } = require('../electron/uiState.cjs');

function main() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ur-space-uistate-test-'));

  try {
    const docsDir = path.join(rootDir, 'Documents');
    fs.mkdirSync(docsDir, { recursive: true });

    const studyDir = path.join(rootDir, 'Study');
    const nestedDir = path.join(studyDir, 'Level1', 'Level2', 'Deep');
    const audioDir = path.join(rootDir, 'Audio');
    const exportDir = path.join(rootDir, 'Exports');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });

    const sampleDoc = path.join(nestedDir, 'trees.pdf');
    fs.writeFileSync(sampleDoc, 'pdf', 'utf8');

    const uiStateFile = path.join(rootDir, 'userData', 'ui-state.json');

    // 1. Missing ui-state.json falls back to Documents folder without throwing
    {
      const mgr = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(docsDir));
      assert.equal(mgr.getDialogDefaultPath('audio'), path.resolve(docsDir));
      assert.equal(mgr.getDialogDefaultPath('export'), path.resolve(docsDir));
    }

    // 2. Remember dirs (files, audio, export) and persist across fresh manager restart
    {
      const mgr = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(mgr.rememberDialogDir('files', sampleDoc), true);
      assert.equal(mgr.rememberDialogDir('audio', path.join(audioDir, 'rec.mp3')), true);
      assert.equal(mgr.rememberDialogDir('export', exportDir), true);

      // Fresh instance simulating app restart
      const restarted = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(restarted.getDialogDefaultPath('files'), path.resolve(nestedDir));
      assert.equal(restarted.getDialogDefaultPath('audio'), path.resolve(audioDir));
      assert.equal(restarted.getDialogDefaultPath('export'), path.resolve(exportDir));

      const rawJson = JSON.parse(fs.readFileSync(uiStateFile, 'utf8'));
      const keys = Object.keys(rawJson);
      assert.equal(keys.every((k) => ALLOWED_KEYS.includes(k)), true);
      assert.equal(keys.includes('lastFilesDir'), true);
      assert.equal(keys.includes('lastAudioDir'), true);
      assert.equal(keys.includes('lastExportDir'), true);
      assert.equal(
        Object.entries(rawJson).some(([k, v]) => k !== 'recentDirs' && Array.isArray(v)),
        false
      );
    }

    // 3. Nested parent walk-up when saved directory and middle ancestors are deleted
    {
      fs.rmSync(path.join(studyDir, 'Level1'), { recursive: true, force: true });
      const mgr = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(studyDir));
    }

    // 4. Fallback to Documents when no ancestor exists on disk (never throws)
    {
      const isolatedStateFile = path.join(rootDir, 'userData', 'ui-state-isolated.json');
      const virtualDeletedPath = path.join(rootDir, 'MissingRoot', 'Sub', 'Leaf');
      // Wrap fsApi so only docsDir (and ui-state JSON itself) reports isDirectory() = true
      const customFs = {
        existsSync: (p) => fs.existsSync(p),
        readFileSync: (p, enc) => fs.readFileSync(p, enc),
        mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
        writeFileSync: (p, d, enc) => fs.writeFileSync(p, d, enc),
        renameSync: (a, b) => fs.renameSync(a, b),
        unlinkSync: (p) => fs.unlinkSync(p),
        statSync: (p) => {
          if (path.resolve(p) === path.resolve(docsDir)) {
            return fs.statSync(p);
          }
          throw new Error('ENOENT');
        },
      };
      fs.writeFileSync(
        isolatedStateFile,
        JSON.stringify({ lastFilesDir: virtualDeletedPath }),
        'utf8'
      );
      const mgr = createUiStateManager({
        getFilePath: () => isolatedStateFile,
        getDocumentsDir: () => docsDir,
        fsApi: customFs,
      });
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(docsDir));
    }

    // 5. Corrupt ui-state.json (invalid JSON, array, extra disallowed keys) handled safely & cleaned
    {
      fs.writeFileSync(uiStateFile, '{ corrupt json !!!', 'utf8');
      const mgr = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(docsDir));
      assert.deepEqual(mgr.readState(), {});

      // File with disallowed keys (file lists / history) and non-string fields
      fs.writeFileSync(
        uiStateFile,
        JSON.stringify({
          lastFilesDir: 42,
          fileList: ['secret.pdf'],
          history: ['C:\\tmp'],
          lastAudioDir: audioDir,
        }),
        'utf8'
      );
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(docsDir));
      assert.equal(mgr.getDialogDefaultPath('audio'), path.resolve(audioDir));
      assert.equal(mgr.rememberDialogDir('files', path.join(studyDir, 'new.pdf')), true);
      const rewritten = JSON.parse(fs.readFileSync(uiStateFile, 'utf8'));
      assert.equal('fileList' in rewritten, false);
      assert.equal('history' in rewritten, false);
    }

    // 6. rememberExistingDir (ui:remember-dir validation: string & existing directory only)
    {
      const fileNotDir = path.join(studyDir, 'only-a-file.txt');
      fs.writeFileSync(fileNotDir, 'hi', 'utf8');

      const mgr = createUiStateManager({
        getFilePath: () => uiStateFile,
        getDocumentsDir: () => docsDir,
      });
      assert.equal(mgr.rememberExistingDir('files', null), false);
      assert.equal(mgr.rememberExistingDir('files', 123), false);
      assert.equal(mgr.rememberExistingDir('files', ''), false);
      assert.equal(mgr.rememberExistingDir('files', path.join(studyDir, 'does-not-exist')), false);
      assert.equal(mgr.rememberExistingDir('files', fileNotDir), false);
      assert.equal(mgr.rememberExistingDir('files', exportDir), true);
      assert.equal(mgr.getDialogDefaultPath('files'), path.resolve(exportDir));
    }

    console.log(
      'UI state checks PASSED (missing file Documents fallback, restart persistence, nested parent walk-up, no-ancestor Documents fallback, corrupt JSON + whitelist cleanup, ui:remember-dir validation).'
    );
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

main();
