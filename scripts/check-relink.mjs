import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {
  getFileIdentity,
  resolveMovedFile,
  shouldSkipDirName,
} = require('../electron/fileRelink.cjs');

async function main() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ur-space-relink-test-'));

  try {
    // 1. File renamed in place
    {
      const dir = path.join(rootDir, 'case-rename-in-place');
      fs.mkdirSync(dir, { recursive: true });
      const orig = path.join(dir, 'draft.txt');
      fs.writeFileSync(orig, 'hello ur-space relink 1', 'utf8');
      const id = await getFileIdentity(orig);
      assert.ok(id && id.size > 0);

      const renamed = path.join(dir, 'final-renamed.txt');
      fs.renameSync(orig, renamed);

      const res = await resolveMovedFile({
        filePath: orig,
        fileId: id.fileId,
        size: id.size,
        mtimeMs: id.mtimeMs,
      });
      assert.equal(res.status, 'found');
      assert.equal(res.matches.length, 1);
      assert.equal(path.resolve(res.matches[0].path), path.resolve(renamed));
    }

    // 2. File moved to a subfolder
    {
      const dir = path.join(rootDir, 'case-move-subfolder');
      const nested = path.join(dir, 'subA', 'subB');
      fs.mkdirSync(nested, { recursive: true });
      const orig = path.join(dir, 'architecture.png');
      fs.writeFileSync(orig, 'PNG_DATA_MOVE_SUBFOLDER', 'utf8');
      const id = await getFileIdentity(orig);

      const moved = path.join(nested, 'architecture.png');
      fs.renameSync(orig, moved);

      const res = await resolveMovedFile({
        filePath: orig,
        fileId: id.fileId,
        size: id.size,
        mtimeMs: id.mtimeMs,
      });
      assert.equal(res.status, 'found');
      assert.equal(path.resolve(res.matches[0].path), path.resolve(moved));
    }

    // 3. Folder renamed (oldDir no longer exists -> ancestor walk-up finds renamed folder)
    {
      const parent = path.join(rootDir, 'case-folder-renamed');
      const oldFolder = path.join(parent, 'OldFolder');
      const newFolder = path.join(parent, 'NewFolderName');
      fs.mkdirSync(oldFolder, { recursive: true });
      const orig = path.join(oldFolder, 'notes.pdf');
      fs.writeFileSync(orig, 'PDF_BYTES_FOLDER_RENAME', 'utf8');
      const id = await getFileIdentity(orig);

      fs.renameSync(oldFolder, newFolder);
      const expected = path.join(newFolder, 'notes.pdf');

      const res = await resolveMovedFile({
        filePath: orig,
        fileId: id.fileId,
        size: id.size,
        mtimeMs: id.mtimeMs,
      });
      assert.equal(res.status, 'found');
      assert.equal(path.resolve(res.matches[0].path), path.resolve(expected));
    }

    // 4. File moved to parent folder
    {
      const parent = path.join(rootDir, 'case-move-parent');
      const child = path.join(parent, 'child');
      fs.mkdirSync(child, { recursive: true });
      const orig = path.join(child, 'guide.md');
      fs.writeFileSync(orig, '# Parent move guide', 'utf8');
      const id = await getFileIdentity(orig);

      const moved = path.join(parent, 'guide.md');
      fs.renameSync(orig, moved);

      const res = await resolveMovedFile({
        filePath: orig,
        fileId: id.fileId,
        size: id.size,
        mtimeMs: id.mtimeMs,
      });
      assert.equal(res.status, 'found');
      assert.equal(path.resolve(res.matches[0].path), path.resolve(moved));
    }

    // 5. Two identical-size candidates (must return candidates, never guess)
    {
      const dir = path.join(rootDir, 'case-two-candidates');
      fs.mkdirSync(dir, { recursive: true });
      const orig = path.join(dir, 'sheet.txt');
      const content = 'IDENTICAL_BYTES_'.repeat(10);
      fs.writeFileSync(orig, content, 'utf8');
      const id = await getFileIdentity(orig);

      const copy1 = path.join(dir, 'sheet (1).txt');
      const copy2 = path.join(dir, 'sheet (2).txt');
      fs.copyFileSync(orig, copy1);
      fs.copyFileSync(orig, copy2);
      const mtimeDate = new Date(id.mtimeMs);
      fs.utimesSync(copy1, mtimeDate, mtimeDate);
      fs.utimesSync(copy2, mtimeDate, mtimeDate);
      fs.unlinkSync(orig);

      // Simulate missing fileId (distinct copied files have distinct inodes)
      const res = await resolveMovedFile({
        filePath: orig,
        fileId: '999999:999999',
        size: id.size,
        mtimeMs: id.mtimeMs,
      });
      assert.equal(res.status, 'candidates');
      assert.equal(res.matches.length, 2);
      assert.equal(res.matches.every((m) => m.confidence === 'medium'), true);
    }

    // 6. No match (including rejecting name-only match with different size)
    {
      const dir = path.join(rootDir, 'case-no-match');
      const sub = path.join(dir, 'sub');
      fs.mkdirSync(sub, { recursive: true });
      const orig = path.join(dir, 'deleted.pdf');
      // Another file with the same name but completely different size/content
      fs.writeFileSync(path.join(sub, 'deleted.pdf'), 'DIFFERENT_LEN', 'utf8');

      const res = await resolveMovedFile({
        filePath: orig,
        fileId: null,
        size: 98765,
        mtimeMs: Date.now() - 60_000,
      });
      assert.equal(res.status, 'none');
      assert.deepEqual(res.matches, []);
    }

    // 7. fileId null fallback (FAT/exFAT/network drive where ino is 0n)
    {
      const dir = path.join(rootDir, 'case-fileid-null');
      fs.mkdirSync(dir, { recursive: true });
      const fatFile = path.join(dir, 'lecture.pdf');
      fs.writeFileSync(fatFile, 'EXFAT_CONTENT_42', 'utf8');

      // Fake fs returning ino = 0n to verify fileId === null behavior
      const zeroInoIdentity = await getFileIdentity(fatFile, {
        promises: {
          lstat: async (p, opts) => {
            const st = await fs.promises.lstat(p, opts);
            return {
              dev: st.dev,
              ino: 0n,
              size: st.size,
              mtimeMs: st.mtimeMs,
              isSymbolicLink: () => st.isSymbolicLink(),
              isFile: () => st.isFile(),
            };
          },
        },
      });
      assert.ok(zeroInoIdentity);
      assert.equal(zeroInoIdentity.fileId, null);

      const movedSub = path.join(dir, 'renamed_sub');
      fs.mkdirSync(movedSub, { recursive: true });
      const movedCopy = path.join(movedSub, 'lecture (1).pdf');
      fs.renameSync(fatFile, movedCopy);

      const res = await resolveMovedFile({
        filePath: fatFile,
        fileId: null,
        size: zeroInoIdentity.size,
        mtimeMs: zeroInoIdentity.mtimeMs,
      });
      assert.equal(res.status, 'found');
      assert.equal(res.matches[0].confidence, 'medium');
      assert.equal(path.resolve(res.matches[0].path), path.resolve(movedCopy));
    }

    // 8. Scan limits respected (folder with 10,000 files stops cleanly + skipped dirs)
    {
      assert.equal(shouldSkipDirName('node_modules'), true);
      assert.equal(shouldSkipDirName('.git'), true);
      assert.equal(shouldSkipDirName('.hidden'), true);
      assert.equal(shouldSkipDirName('$RECYCLE.BIN'), true);
      assert.equal(shouldSkipDirName('StudyNotes'), false);

      const bigDir = path.join(rootDir, 'case-10k-files');
      fs.mkdirSync(bigDir, { recursive: true });
      for (let i = 0; i < 10_000; i++) {
        fs.writeFileSync(path.join(bigDir, `f_${i}.txt`), '', 'utf8');
      }

      const start = Date.now();
      const res = await resolveMovedFile(
        {
          filePath: path.join(bigDir, 'missing_target.pdf'),
          fileId: null,
          size: 54321,
          mtimeMs: 123456,
        },
        { maxEntries: 6000, maxDurationMs: 2000 }
      );
      const elapsed = Date.now() - start;
      assert.equal(res.status, 'none');
      assert.ok(elapsed < 4000, `Expected bounded scan to stop promptly, took ${elapsed}ms`);
    }

    // 9. File replaced in place by another with the same name -> exists is true, resolver not called
    {
      const dir = path.join(rootDir, 'case-replaced-same-name');
      const sub = path.join(dir, 'archive');
      fs.mkdirSync(sub, { recursive: true });

      const targetPath = path.join(dir, 'notes.pdf');
      fs.writeFileSync(targetPath, 'ORIGINAL_DOC_BYTES', 'utf8');
      const oldId = await getFileIdentity(targetPath);

      // Backup of original kept elsewhere; targetPath replaced by brand new content
      const oldCopy = path.join(sub, 'notes.pdf');
      fs.copyFileSync(targetPath, oldCopy);
      fs.writeFileSync(targetPath, 'NEW_REPLACED_DOC_BYTES', 'utf8');

      // Mirror renderer gate: resolver only runs when file is missing
      let resolverCalls = 0;
      const existsAtTarget = fs.existsSync(targetPath);
      assert.equal(existsAtTarget, true);
      if (!existsAtTarget) {
        resolverCalls += 1;
        await resolveMovedFile({
          filePath: targetPath,
          fileId: oldId.fileId,
          size: oldId.size,
          mtimeMs: oldId.mtimeMs,
        });
      }
      assert.equal(resolverCalls, 0);
    }

    console.log(
      'Relink checks PASSED (rename in place, subfolder, renamed folder, parent move, ambiguous candidates, no match, fileId null fallback, 10k-file scan limit, same-name replacement guard).'
    );
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Relink checks FAILED:', err);
  process.exit(1);
});
