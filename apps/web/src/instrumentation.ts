export async function register() {
  // Next inlines NEXT_RUNTIME only in this file. The standalone Node server
  // leaves process.env.NEXT_RUNTIME undefined, so schedulers must not re-check it.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await startNodeSchedulers();
  }
}

/** Called only after the Node runtime gate in `register()`. Safe to invoke when NEXT_RUNTIME is unset. */
export async function startNodeSchedulers(): Promise<void> {
  try {
    const { startAgentAwarenessScheduler } = await import('./lib/server/agentAwarenessScheduler');
    startAgentAwarenessScheduler();
  } catch {
    console.warn('Agent awareness worker initialization failed');
  }
  try {
    const { startPrivateFileCleanupScheduler } = await import('./lib/server/privateFileCleanupScheduler');
    startPrivateFileCleanupScheduler();
  } catch {
    console.warn('Private file cleanup initialization failed');
  }
  try {
    const { startTronClassPlatformClosureScheduler } = await import('./lib/server/tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler();
  } catch {
    console.warn('TronClass platform account cleanup initialization failed');
  }
  try {
    const { startTronClassRetentionScheduler } = await import('./lib/server/tronClassRetentionScheduler');
    startTronClassRetentionScheduler();
  } catch {
    console.warn('TronClass retention cleanup initialization failed');
  }
}
