/* eslint-disable */
import { useState, useEffect, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLatestValue } from './useLatestValue';

type StorageOptions<T> = {
  defaultValue: T;
  serialize?: (value: T) => string;
  deserialize?: (value: string) => T;
};

/**
 * AsyncStorage hook - 持久化狀態管理
 *
 * - The default (and `serialize`／`deserialize`) are read when the key is loaded, so
 *   callers may pass a new object literal every render without causing re-reads.
 * - Changing `key` (another account or course) shows the default until that key's own
 *   value has been read; one key's data is never shown under another.
 * - The setter resolves `true` only after AsyncStorage accepted the write. On failure
 *   it resolves `false` and puts the value back to what is actually stored, so the UI
 *   never shows an unsaved change as saved. Callers decide how to say so.
 */
export function useAsyncStorage<T>(
  key: string,
  options: StorageOptions<T> | T,
): [T, (value: T | ((prev: T) => T)) => Promise<boolean>, boolean, () => Promise<boolean>] {
  const normalizedOptions =
    options != null && typeof options === 'object' && 'defaultValue' in options
      ? options
      : { defaultValue: options as T };

  const { defaultValue, serialize = JSON.stringify, deserialize = JSON.parse } = normalizedOptions;
  const defaultRef = useLatestValue(defaultValue);
  const serializeRef = useLatestValue(serialize);
  const deserializeRef = useLatestValue(deserialize);

  const [value, setValue] = useState<T>(defaultValue);
  const [loading, setLoading] = useState(true);
  const keyRef = useLatestValue(key);
  // 使用 ref 來追蹤最新的 value，避免閉包陳舊問題
  const valueRef = useLatestValue(value);
  // The value AsyncStorage holds for the current key, as far as this hook knows.
  const storedRef = useRef<T>(defaultValue);
  const writeSeq = useRef(0);
  // Sequence number of the newest write or removal AsyncStorage accepted for this key,
  // and the writes／removals still waiting for AsyncStorage.
  const committedSeq = useRef(0);
  const pendingSeqs = useRef(new Set<number>());
  const [loadedKey, setLoadedKey] = useState(key);

  if (loadedKey !== key) {
    // Reset during render (state, not refs, so a discarded render cannot skip it): the
    // previous key's value is never painted under the new key.
    setLoadedKey(key);
    setValue(defaultValue);
    setLoading(true);
  }

  useEffect(() => {
    let mounted = true;
    // Until this key's read returns, what is known to be stored is the default.
    storedRef.current = defaultRef.current;
    // Writes started before this read belong to the previous key; a write started
    // after it is newer than what the read returns, so the read must not undo it.
    const readSeq = ++writeSeq.current;

    AsyncStorage.getItem(key)
      .then((stored) => {
        if (!mounted || stored === null) return;
        let next: T;
        try {
          next = deserializeRef.current(stored);
        } catch {
          next = defaultRef.current;
        }
        // A write accepted after this read began is newer than what the read returned.
        if (committedSeq.current > readSeq) return;
        // Otherwise this is what the key holds. Remember it even while a newer write
        // owns the screen: if that write fails, the screen falls back to the real stored
        // value, never to an empty default.
        storedRef.current = next;
        if ([...pendingSeqs.current].some((seq) => seq > readSeq)) return;
        // No newer write is waiting (any that started have failed): show what is stored.
        valueRef.current = next;
        setValue(next);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
    // Only a new key triggers a read; defaults and codecs are read through refs.
  }, [key]);

  const setStoredValue = useCallback(async (newValue: T | ((prev: T) => T)): Promise<boolean> => {
    // 使用 ref 取得最新值，確保連續快速調用時使用正確的 prev
    const valueToStore = newValue instanceof Function ? newValue(valueRef.current) : newValue;
    const writeKey = keyRef.current;
    const seq = ++writeSeq.current;
    pendingSeqs.current.add(seq);
    setValue(valueToStore);
    valueRef.current = valueToStore;

    try {
      await AsyncStorage.setItem(writeKey, serializeRef.current(valueToStore));
      if (keyRef.current === writeKey) {
        storedRef.current = valueToStore;
        committedSeq.current = Math.max(committedSeq.current, seq);
      }
      return true;
    } catch (e) {
      console.error(`[useAsyncStorage] Failed to save ${writeKey}:`, e);
      // Show what is really stored, unless a newer write or key has taken over.
      if (writeSeq.current === seq && keyRef.current === writeKey) {
        valueRef.current = storedRef.current;
        setValue(storedRef.current);
      }
      return false;
    } finally {
      pendingSeqs.current.delete(seq);
    }
  }, []);

  const removeValue = useCallback(async (): Promise<boolean> => {
    const removeKey = keyRef.current;
    const seq = ++writeSeq.current;
    pendingSeqs.current.add(seq);
    const fallback = defaultRef.current;
    setValue(fallback);
    valueRef.current = fallback;
    try {
      await AsyncStorage.removeItem(removeKey);
      if (keyRef.current === removeKey) {
        storedRef.current = fallback;
        committedSeq.current = Math.max(committedSeq.current, seq);
      }
      return true;
    } catch (e) {
      console.error(`[useAsyncStorage] Failed to remove ${removeKey}:`, e);
      if (writeSeq.current === seq && keyRef.current === removeKey) {
        valueRef.current = storedRef.current;
        setValue(storedRef.current);
      }
      return false;
    } finally {
      pendingSeqs.current.delete(seq);
    }
  }, []);

  return [value, setStoredValue, loading, removeValue];
}

/**
 * 多項目 Storage hook
 */
export function useMultiStorage<T extends Record<string, unknown>>(
  keys: (keyof T)[],
  defaults: T,
): {
  values: T;
  loading: boolean;
  setValue: <K extends keyof T>(key: K, value: T[K]) => Promise<void>;
  setValues: (values: Partial<T>) => Promise<void>;
  removeValue: (key: keyof T) => Promise<void>;
  clear: () => Promise<void>;
} {
  const [values, setValuesState] = useState<T>(defaults);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.multiGet(keys as string[])
      .then((results) => {
        const parsed: Partial<T> = {};
        for (const [key, stored] of results) {
          if (stored !== null) {
            try {
              parsed[key as keyof T] = JSON.parse(stored);
            } catch {
              // keep default
            }
          }
        }
        setValuesState((prev) => ({ ...prev, ...parsed }));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const setValue = useCallback(async <K extends keyof T>(key: K, value: T[K]) => {
    setValuesState((prev) => ({ ...prev, [key]: value }));
    try {
      await AsyncStorage.setItem(key as string, JSON.stringify(value));
    } catch (e) {
      console.error(`[useMultiStorage] Failed to save ${String(key)}:`, e);
    }
  }, []);

  const setValues = useCallback(async (newValues: Partial<T>) => {
    setValuesState((prev) => ({ ...prev, ...newValues }));
    try {
      const pairs = Object.entries(newValues).map(
        ([key, value]) => [key, JSON.stringify(value)] as [string, string],
      );
      await AsyncStorage.multiSet(pairs);
    } catch (e) {
      console.error('[useMultiStorage] Failed to save multiple values:', e);
    }
  }, []);

  const removeValue = useCallback(
    async (key: keyof T) => {
      setValuesState((prev) => ({ ...prev, [key]: defaults[key] }));
      try {
        await AsyncStorage.removeItem(key as string);
      } catch (e) {
        console.error(`[useMultiStorage] Failed to remove ${String(key)}:`, e);
      }
    },
    [defaults],
  );

  const clear = useCallback(async () => {
    setValuesState(defaults);
    try {
      await AsyncStorage.multiRemove(keys as string[]);
    } catch (e) {
      console.error('[useMultiStorage] Failed to clear values:', e);
    }
  }, [defaults, keys]);

  return { values, loading, setValue, setValues, removeValue, clear };
}

/**
 * 簡單的布林值 Storage hook
 */
export function useBooleanStorage(
  key: string,
  defaultValue = false,
): [boolean, () => Promise<void>, () => Promise<void>, boolean] {
  const [value, setValue, loading] = useAsyncStorage<boolean>(key, { defaultValue });

  const toggle = useCallback(async () => {
    await setValue((prev) => !prev);
  }, [setValue]);

  const setTrue = useCallback(async () => {
    await setValue(true);
  }, [setValue]);

  return [value, toggle, setTrue, loading];
}

/**
 * 歷史記錄 Storage hook
 */
export function useHistoryStorage<T>(
  key: string,
  maxItems = 50,
): {
  history: T[];
  loading: boolean;
  add: (item: T) => Promise<void>;
  remove: (index: number) => Promise<void>;
  /** Resolves `false` when the stored history could not be removed (the list stays). */
  clear: () => Promise<boolean>;
} {
  const [history, setHistory, loading, clearStorage] = useAsyncStorage<T[]>(key, {
    defaultValue: [],
  });

  const add = useCallback(
    async (item: T) => {
      await setHistory((prev) => {
        const filtered = prev.filter(
          (existing) => JSON.stringify(existing) !== JSON.stringify(item),
        );
        return [item, ...filtered].slice(0, maxItems);
      });
    },
    [maxItems, setHistory],
  );

  const remove = useCallback(
    async (index: number) => {
      await setHistory((prev) => prev.filter((_, i) => i !== index));
    },
    [setHistory],
  );

  return { history, loading, add, remove, clear: clearStorage };
}
