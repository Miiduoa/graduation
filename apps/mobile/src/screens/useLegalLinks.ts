import { useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { getLegalUrl } from '../services/release';

export type LegalKind = 'privacy' | 'terms';

/**
 * Opens the configured legal documents (SV944 when unconfigured, SV945 on an open error).
 * An error belongs to the identity scope and the request that raised it: a late rejection
 * after switching accounts, or after a newer request, is dropped.
 */
export function useLegalLinks(scope: unknown) {
  const mounted = useRef(true);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const request = useRef(0);
  const [error, setError] = useState<{ scope: unknown; message: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const urls = { privacy: getLegalUrl('privacy'), terms: getLegalUrl('terms') } as const;
  const open = async (kind: LegalKind) => {
    const url = urls[kind];
    if (!url) return;
    const requestedScope = scope;
    const id = ++request.current;
    setError(null);
    try {
      await Linking.openURL(url);
    } catch {
      if (mounted.current && currentScope.current === requestedScope && request.current === id) {
        setError({ scope: requestedScope, message: '無法開啟網頁，請確認網路連線後重試。' });
      }
    }
  };
  return { urls, open, error: error?.scope === scope ? error.message : null };
}
