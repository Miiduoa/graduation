export async function register() {
  // Keep the Node-only import inside this branch so the Edge compiler does not
  // follow the schedulers' Firebase Admin and other Node dependencies.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startNodeSchedulers } = await import('./instrumentation-node');
    await startNodeSchedulers();
  }
}
