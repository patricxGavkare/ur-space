import { createServer } from 'vite';

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = await server.ssrLoadModule('/src/utils/journalAnalytics.ts');
    const result = mod.runJournalAnalyticsSanityChecks();
    if (!result.passed) {
      console.error('Journal analytics sanity checks FAILED:');
      for (const failure of result.failures) {
        console.error(` - ${failure}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log('Journal analytics sanity checks PASSED (streak boundary, today-not-logged, zero entries, keyword matching).');
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
