export async function register() {
  // Next inlines NEXT_RUNTIME only in this file. The standalone Node server
  // leaves process.env.NEXT_RUNTIME undefined, so schedulers must not re-check it.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Keep Node-only crypto, filesystem and database imports out of the Edge entry.
    const { startNodeSchedulers } = await import('./nodeSchedulers');
    await startNodeSchedulers();
  }
}
