'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createMerchantMenuClient,
  validateMerchantMenuCreate,
  validateMerchantMenuUpdate,
  type MerchantMenuItem,
  type MerchantMenuReceipt,
} from '@campus/shared/src/nuniMerchantMenu';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { FoodMutationStatus, useFoodDraft, useFoodMutation, useFoodRead, type FoodDraftCache } from '@/features/food/foodState';
import styles from './MerchantMenuWorkspace.module.css';

type Draft = {
  name: string;
  description: string;
  price: string;
  stock: string;
  allergens: string;
  available: boolean;
  revision?: string;
  menuVersionId: string;
};
function edit(item: MerchantMenuItem, menuVersionId: string): Draft {
  return {
    name: item.name, description: item.description, price: String(item.priceMinor),
    stock: String(item.remainingStock), allergens: item.allergens.join('、'),
    available: item.available, revision: item.revision, menuVersionId,
  };
}
const mutationMessages = {
  conflict: '餐點或庫存已有變更。請讀取最新餐點後再儲存。',
  rejected: '這次變更未被接受，請確認餐點資料與門市權限。',
  unknown: '尚未確認菜單是否儲存。請重試同一份變更，保留原本的操作識別碼。',
  completed: '菜單已儲存。',
};

export function MerchantMenuWorkspace({
  context, tenantId, locationId, cache, suspended = false, accessConfirmed = true,
  canSend, captureSession, onExpired, onRevoked, onSaved,
  showTitle = true,
}: {
  context: string;
  tenantId: string;
  locationId: string;
  cache: FoodDraftCache;
  suspended?: boolean;
  accessConfirmed?: boolean;
  canSend?: () => boolean;
  captureSession?: () => () => boolean;
  onExpired?: () => void;
  onRevoked?: () => void;
  onSaved?: () => void;
  showTitle?: boolean;
}) {
  const auth = useNuniSession();
  const client = useMemo(() => createMerchantMenuClient((path, input, method) =>
    browserRequest(path, context, input, method)), [context]);
  const scope = `merchant-menu:${tenantId}:${locationId}`;
  const [drafts, setDrafts] = useFoodDraft<Record<string, Draft>>(cache, `${scope}:drafts`, {});
  const [selection, setSelection] = useFoodDraft<string | null>(cache, `${scope}:selection`, null);
  const [formError, setFormError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const access = useRef({ suspended, accessConfirmed, canSend, captureSession, onExpired, onRevoked });
  useLayoutEffect(() => {
    access.current = { suspended, accessConfirmed, canSend, captureSession, onExpired, onRevoked };
  }, [suspended, accessConfirmed, canSend, captureSession, onExpired, onRevoked]);
  const reject = useCallback((failure: unknown): never => {
    if (failure instanceof NuniError) {
      if (failure.status === 401) access.current.onExpired?.();
      if (failure.status === 403) access.current.onRevoked?.();
    }
    throw failure;
  }, []);
  const load = useCallback(async () => {
    const current = access.current.captureSession?.() ?? (() => true);
    if (!current()) throw new NuniError(409, 'SESSION_CHANGED');
    try {
      const value = await client.get(tenantId, locationId);
      if (!current()) throw new NuniError(409, 'SESSION_CHANGED');
      return value;
    } catch (failure) {
      if (!current()) throw new NuniError(409, 'SESSION_CHANGED');
      return reject(failure);
    }
  }, [client, tenantId, locationId, reject]);
  const data = useFoodRead(load, { paused: suspended || !accessConfirmed, serializeReads: true });
  const menu = data.data;
  const selectedId = selection ?? menu?.items[0]?.id ?? null;
  const item = menu?.items.find(value => value.id === selectedId);
  const saved = selectedId ? drafts[selectedId] : undefined;
  const draft = saved ?? (item && menu ? edit(item, menu.menuVersionId) : undefined);
  const stale = !!draft && !!menu && (draft.menuVersionId !== menu.menuVersionId ||
    (selectedId !== 'new' && (!item || draft.revision !== item.revision)));
  const canAct = useCallback(() => !access.current.suspended && access.current.accessConfirmed &&
    (access.current.canSend?.() ?? true), []);
  const task = useFoodMutation({
    cache, scope, accountId: auth.session?.platformAccountId ?? '',
    enabled: !!menu && !data.loading && !stale && !suspended && accessConfirmed,
    canSend: canAct,
    captureSession,
    settleAfterUnmount: true,
    messages: mutationMessages,
    async execute(intent) {
      const current = access.current.captureSession?.() ?? (() => true);
      try {
        if (intent.action === 'menu-create') return await client.create(tenantId, locationId, intent.input);
        if (intent.action === 'menu-update' && intent.orderId)
          return await client.update(tenantId, locationId, intent.orderId, intent.input);
        throw new NuniError(422, 'INVALID_INPUT');
      } catch (failure) {
        if (!current()) throw new NuniError(409, 'SESSION_CHANGED');
        // An in-flight idempotency claim is not a rejected write.
        if (failure instanceof NuniError && failure.code === 'IDEMPOTENCY_IN_PROGRESS')
          throw new NuniError(503, failure.code);
        return reject(failure);
      }
    },
    onSuccess(result, intent) {
      const receipt = result as MerchantMenuReceipt;
      setDrafts(previous => {
        const next = { ...previous };
        delete next[intent.action === 'menu-create' ? 'new' : receipt.item.id];
        return next;
      });
      setSelection(receipt.item.id);
      onSaved?.();
    },
    reload: data.reload,
  });
  const locked = task.busy || !!task.pending || task.storageBlocked || data.loading || !menu ||
    suspended || !accessConfirmed;
  function choose(id: string) {
    if (locked) return;
    setFormError('');
    setSelection(id);
    requestAnimationFrame(() => nameInput.current?.focus());
  }
  function add() {
    if (!menu || locked || menu.items.length >= 500) return;
    if (!drafts.new) setDrafts(previous => ({ ...previous, new: {
      name: '', description: '', price: '', stock: '', allergens: '', available: true,
      menuVersionId: menu.menuVersionId,
    } }));
    choose('new');
  }
  function change(fields: Partial<Draft>) {
    if (!selectedId || !draft || locked) return;
    setDrafts(previous => ({ ...previous, [selectedId]: { ...draft, ...fields } }));
    setFormError('');
  }
  function resetSelected() {
    if (!selectedId || locked) return;
    setDrafts(previous => {
      const next = { ...previous };
      delete next[selectedId];
      return next;
    });
    if (selectedId === 'new' || !item) setSelection(null);
    setFormError('');
  }
  function save() {
    if (locked || stale || !draft || !selectedId || !canAct()) return;
    try {
      if (!/^\d+$/.test(draft.price) || !/^\d+$/.test(draft.stock)) throw new Error('number');
      const fields = {
        idempotencyKey: crypto.randomUUID(), name: draft.name, description: draft.description,
        priceMinor: Number(draft.price), remainingStock: Number(draft.stock),
        allergens: draft.allergens.split(/[,、，]/).map(value => value.trim()).filter(Boolean),
        available: draft.available,
      };
      if (selectedId === 'new') {
        const input = validateMerchantMenuCreate({ ...fields, expectedMenuVersionId: draft.menuVersionId });
        void task.send({ action: 'menu-create', input });
      } else {
        const input = validateMerchantMenuUpdate({ ...fields, expectedRevision: draft.revision });
        void task.send({ action: 'menu-update', orderId: selectedId, input });
      }
    } catch {
      setFormError('請填寫餐點名稱、有效整數售價與剩餘份數，過敏原請勿重複。');
    }
  }
  if (suspended || !accessConfirmed) return null;
  return (
    <section className={styles.workspace} aria-labelledby="merchant-menu-title">
      <header className={styles.header}>
        <h3 id="merchant-menu-title" className={showTitle ? undefined : styles.srOnly}>菜單與庫存</h3>
        <div className={styles.actions}>
          <Button disabled={task.busy || !!task.pending || data.loading} onClick={() => void data.reload()}>重新讀取菜單</Button>
          <Button variant="primary" disabled={locked || (menu?.items.length ?? 0) >= 500} onClick={add}>新增餐點</Button>
        </div>
      </header>
      {data.loading && <p role="status">正在讀取菜單…</p>}
      {data.error && <p role="alert">{data.error}</p>}
      <FoodMutationStatus task={task} canRetry={canAct} retryDisabled={!menu || data.loading} />
      {menu && (
        <div className={styles.layout}>
          <div className={styles.menu}>
            {menu.items.length === 0 ? <p className={styles.empty}>尚無餐點</p> : (
              <table className={styles.table}>
                <caption className={styles.srOnly}>門市菜單</caption>
                <thead><tr><th scope="col">餐點</th><th scope="col">售價</th><th scope="col">剩餘份數</th><th scope="col">供應狀態</th><th scope="col">操作</th></tr></thead>
                <tbody>{menu.items.map(value => (
                  <tr key={value.id} className={selectedId === value.id ? styles.selected : undefined}>
                    <th scope="row">{value.name}</th>
                    <td data-label="售價">NT${value.priceMinor.toLocaleString('zh-TW')}</td>
                    <td data-label="剩餘份數">{value.remainingStock}</td>
                    <td data-label="供應狀態"><span className={value.available && value.remainingStock > 0 ? styles.available : styles.unavailable}>
                      {!value.available ? '暫停供應' : value.remainingStock === 0 ? '售完' : '供應中'}
                    </span></td>
                    <td><Button disabled={locked} aria-label={`${value.remainingStock === 0 ? '補貨' : '編輯'}${value.name}`} aria-pressed={selectedId === value.id} onClick={() => choose(value.id)}>{value.remainingStock === 0 ? '補貨' : '編輯'}</Button></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
          {draft && (
            <form className={styles.editor} onSubmit={event => { event.preventDefault(); save(); }} aria-labelledby="merchant-menu-editor-title">
              <h4 id="merchant-menu-editor-title">{selectedId === 'new' ? '新增餐點' : '編輯餐點'}</h4>
              {stale && <div role="alert"><p>這份餐點或庫存已更新。</p><Button disabled={locked} onClick={resetSelected}>載入最新餐點</Button></div>}
              <fieldset disabled={locked || stale} className={styles.fields}>
                <Input ref={nameInput} label="餐點名稱" value={draft.name} required maxLength={200} onChange={event => change({ name: event.target.value })} />
                <Input label="售價（NT$）" type="number" inputMode="numeric" min={1} max={10_000_000} step={1} required value={draft.price} onChange={event => change({ price: event.target.value })} />
                <Input label="剩餘份數" type="number" inputMode="numeric" min={0} max={100_000} step={1} required value={draft.stock} onChange={event => change({ stock: event.target.value })} />
                {!!item?.reservedStock && <p className={styles.reserved}>訂單已保留 {item.reservedStock} 份</p>}
                <Input label="過敏原" value={draft.allergens} maxLength={2430} onChange={event => change({ allergens: event.target.value })} />
                <Select label="供應狀態" value={draft.available ? 'available' : 'paused'} options={[{ value: 'available', label: '供應中' }, { value: 'paused', label: '暫停供應' }]} onChange={event => change({ available: event.target.value === 'available' })} />
                <Textarea label="餐點內容" value={draft.description} maxLength={1000} onChange={event => change({ description: event.target.value })} />
                {formError && <p role="alert">{formError}</p>}
                <Button type="submit" variant="primary" disabled={locked || stale}>{task.busy ? '儲存中…' : '儲存變更'}</Button>
              </fieldset>
              {saved && !stale && <Button disabled={locked} onClick={resetSelected}>{selectedId === 'new' ? '取消新增' : '捨棄變更'}</Button>}
            </form>
          )}
        </div>
      )}
    </section>
  );
}
