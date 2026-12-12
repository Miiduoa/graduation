'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import {
  defaultStudyWorkloadPreferences, readStudyWorkloadPreferences, saveStudyWorkloadPreferences,
  StudyWorkloadPreferencesChanged, subscribeStudyWorkloadPreferences,
  type StudyWorkloadPreferencePatch, type StudyWorkloadPreferences,
} from './studyWorkloadPreferences';
import type { StudyWorkloadScope } from './studyWorkloadClient';

type State = { ready: boolean; loaded: StudyWorkloadPreferences; generation: number; epoch: number; error: string };
type Lifetime = { key: string; active: boolean; writable: boolean; raw: string | null; queue: Promise<void>; writer: symbol };
const initial = (): State => ({ ready: false, loaded: defaultStudyWorkloadPreferences(), generation: 0, epoch: 0, error: '' });

/** Serialized scope-bound writes never adopt a different tab's settings silently. */
export function useStudyWorkloadPreferences(scope: StudyWorkloadScope) {
  const key = JSON.stringify([scope.context, scope.accountId, scope.schoolId]);
  const [state, render] = useState<State>(initial);
  const lifetime = useRef<Lifetime | null>(null);
  const binding = useRef({ key, scope });
  const unsubscribe = useRef<(() => void) | null>(null);
  const current = (run: Lifetime) => run.active && lifetime.current === run && binding.current.key === run.key;

  function initialize() {
    if (lifetime.current) lifetime.current.active = false;
    unsubscribe.current?.();
    const run: Lifetime = { key: binding.current.key, active: true, writable: true, raw: null,
      queue: Promise.resolve(), writer: Symbol('workload-preferences') };
    lifetime.current = run;
    const target = { owner: 'platform:' + binding.current.scope.accountId, schoolId: binding.current.scope.schoolId };
    let loaded = defaultStudyWorkloadPreferences(), error = '';
    try {
      const saved = readStudyWorkloadPreferences(target);
      loaded = saved.value;
      run.raw = saved.raw;
    } catch (failure) {
      run.writable = false;
      error = failure instanceof Error ? failure.message : '安排設定暫時無法讀取，請手動輸入。';
    }
    render(previous => ({ ready: true, loaded, generation: previous.generation + 1,
      epoch: previous.epoch + 1, error }));
    unsubscribe.current = subscribeStudyWorkloadPreferences(target, () => {
      if (!current(run)) return;
      run.writable = false;
      render(previous => ({ ...previous, epoch: previous.epoch + 1, error: new StudyWorkloadPreferencesChanged().message }));
    }, run.writer);
  }

  useLayoutEffect(() => {
    binding.current = { key, scope };
    initialize();
    return () => {
      if (lifetime.current) lifetime.current.active = false;
      unsubscribe.current?.();
    };
    // Scope identity, rather than object identity, defines the entire storage lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function save(patch: StudyWorkloadPreferencePatch) {
    const run = lifetime.current;
    if (!run || !current(run) || !run.writable) return;
    const target = { owner: 'platform:' + binding.current.scope.accountId, schoolId: binding.current.scope.schoolId };
    run.queue = run.queue.then(async () => {
      if (!current(run) || !run.writable) return;
      const saved = await saveStudyWorkloadPreferences(target, run.raw, patch,
        () => current(run) && run.writable, run.writer);
      if (current(run)) run.raw = saved.raw;
    }).catch(failure => {
      if (!current(run)) return;
      run.writable = false;
      render(previous => ({ ...previous, epoch: previous.epoch + 1,
        error: failure instanceof Error ? failure.message : '這次安排設定尚未保存。' }));
    });
  }
  return { ...state, save, reload: initialize };
}
