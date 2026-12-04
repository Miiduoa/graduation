function schoolAccount(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const account = value.trim().toLowerCase();
  return account || null;
}

/** Page-lifetime consent follows the school account, not a CAS revision bump. */
export function createTronClassBindingConsent() {
  const verified = new Map<string, { revision: string | null; account: string | null; changed: boolean }>();
  return {
    permits(owner: string, revision: string | null, account?: string | null) {
      const source = verified.get(owner);
      if (!source) return true;
      if (source.changed) return false;
      const accepted = schoolAccount(source.account);
      const incoming = schoolAccount(account);
      if (accepted && incoming && accepted !== incoming) {
        source.changed = true;
        source.revision = revision;
        source.account = incoming;
        return false;
      }
      return true;
    },
    accept(owner: string, revision: string | null, account?: string | null) {
      verified.set(owner, { revision, account: schoolAccount(account), changed: false });
    },
    changed(owner: string, revision: string | null, account?: string | null) {
      verified.set(owner, { revision, account: schoolAccount(account), changed: true });
    },
  };
}

export type TronClassBindingConsent = ReturnType<typeof createTronClassBindingConsent>;
