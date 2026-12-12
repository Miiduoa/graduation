import { useState } from 'react';

// Authentication is a fixture boundary. No session or credential leaves localhost.
export function useNuniSession() {
  const [loading, setLoading] = useState(false);
  const refresh = async () => {
    window.__campusLoginProbe.refresh += 1;
    setLoading(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    setLoading(false);
  };
  return { session: null, loading, pendingLogout: false, error: '', refresh };
}
