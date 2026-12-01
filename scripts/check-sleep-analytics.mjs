import { createServer } from 'vite';

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = await server.ssrLoadModule('/src/utils/sleepAnalytics.ts');
    const result = mod.runSleepAnalyticsSanityChecks();
    if (!result.passed) {
      console.error('Sleep analytics sanity checks FAILED:');
      for (const failure of result.failures) {
        console.error(` - ${failure}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(
      'Sleep analytics sanity checks PASSED (midnight wrap, nap sum, goal forward versioning, zero entries, streak boundary).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
