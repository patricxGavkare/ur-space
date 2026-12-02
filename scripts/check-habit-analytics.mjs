import { createServer } from 'vite';

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = await server.ssrLoadModule('/src/utils/habitAnalytics.ts');
    const result = mod.runHabitAnalyticsSanityChecks();
    if (!result.passed) {
      console.error('Habit analytics sanity checks FAILED:');
      for (const failure of result.failures) {
        console.error(` - ${failure}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(
      'Habit analytics sanity checks PASSED (multi-week streak, streak freeze, target counts, zero-habit heatmap).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
