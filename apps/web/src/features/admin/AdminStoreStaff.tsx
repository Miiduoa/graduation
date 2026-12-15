'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import {
  foodCounterMessage,
  inviteCounterStaff,
  listAdminCounterStores,
  removeCounterStaff,
  restoreCounterAccount,
} from '@/features/foodCounter/adminClient';
import { FOOD_COUNTER_EMAIL, type FoodCounterAdminStore } from '@/lib/foodCounter/types';
import { parseSchools } from './api';
import { useAdminResource } from './hooks';
import styles from './Admin.module.css';

/**
 * 用 Google 信箱把人加成某間店的店員。對方第一次用該信箱登入就能進「接單」；
 * 已經登入過的信箱會立即生效。移除後立刻失去權限，店裡沒有店員時自動停止接單。
 */
export function AdminStoreStaff({ context, suspended }: { context: string; suspended: boolean }) {
  const schools = useAdminResource('schools', context, parseSchools, !suspended);
  const openSchools = useMemo(
    () =>
      (schools.value ?? []).filter(
        (school): school is typeof school & { tenantId: string } =>
          school.kind === 'tenant' && school.lifecycle === 'open' && !!school.tenantId,
      ),
    [schools.value],
  );
  const [tenantId, setTenantId] = useState('');
  const activeTenant = tenantId || openSchools[0]?.tenantId || '';
  const [stores, setStores] = useState<FoodCounterAdminStore[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [restoreId, setRestoreId] = useState('');

  const load = useCallback(async () => {
    if (!activeTenant) return;
    try {
      setStores(await listAdminCounterStores(context, activeTenant));
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    }
  }, [context, activeTenant]);

  useEffect(() => {
    setStores(null);
    void load();
  }, [load]);

  if (suspended) return null;
  if (schools.error) return <p role="alert">{schools.error}</p>;
  if (!schools.value) return <p role="status">正在讀取學校…</p>;
  if (!openSchools.length) return <p role="status">目前沒有開通中的學校。</p>;

  const invite = async (store: FoodCounterAdminStore) => {
    const email = (drafts[store.locationId] ?? '').trim().toLowerCase();
    if (!FOOD_COUNTER_EMAIL.test(email)) {
      setError('請輸入正確的 Google 信箱。');
      return;
    }
    setBusy(`invite:${store.locationId}`);
    setNotice('');
    try {
      await inviteCounterStaff(context, { tenantId: store.tenantId, locationId: store.locationId, email });
      setDrafts((current) => ({ ...current, [store.locationId]: '' }));
      setNotice(`已將 ${email} 加入「${store.name}」。`);
      await load();
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    const accountId = restoreId.trim();
    if (!/^pa_[0-9a-f-]{36}$/.test(accountId)) {
      setError('請輸入正確的平台帳號。');
      return;
    }
    setBusy('restore');
    setNotice('');
    try {
      const restored = await restoreCounterAccount(context, accountId);
      setNotice(restored ? `已恢復 ${accountId} 的點餐。` : `${accountId} 目前沒有暫停點餐。`);
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (store: FoodCounterAdminStore, staffId: string, email: string) => {
    if (!window.confirm(`將 ${email} 從「${store.name}」移除？`)) return;
    setBusy(`remove:${staffId}`);
    setNotice('');
    try {
      await removeCounterStaff(context, staffId);
      setNotice(`已將 ${email} 從「${store.name}」移除。`);
      await load();
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.stack}>
      {openSchools.length > 1 ? (
        <Select
          label="學校"
          value={activeTenant}
          onChange={(event) => setTenantId(event.target.value)}
          options={openSchools.map((school) => ({ value: school.tenantId, label: school.displayName }))}
        />
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      <form
        className={styles.panel}
        aria-label="恢復點餐"
        onSubmit={(event) => {
          event.preventDefault();
          void restore();
        }}
      >
        <Input
          label="平台帳號"
          autoComplete="off"
          value={restoreId}
          onChange={(event) => setRestoreId(event.target.value)}
        />
        <Button type="submit" loading={busy === 'restore'}>
          恢復點餐
        </Button>
      </form>
      {stores === null ? (
        <p role="status">正在讀取店家…</p>
      ) : stores.length === 0 ? (
        <p role="status">這所學校還沒有店家。</p>
      ) : (
        stores.map((store) => (
          <section key={store.locationId} className={styles.panel} aria-labelledby={`staff-${store.locationId}`}>
            <h2 id={`staff-${store.locationId}`}>{store.name}</h2>
            <p>{store.accepting ? '接單中' : '未接單'}</p>
            {store.staff.length ? (
              <ul>
                {store.staff.map((member) => (
                  <li key={member.id}>
                    <span>
                      {member.email}
                      {member.bound ? '' : '（尚未登入）'}
                    </span>{' '}
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`從 ${store.name} 移除 ${member.email}`}
                      loading={busy === `remove:${member.id}`}
                      onClick={() => void remove(store, member.id, member.email)}
                    >
                      移除
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void invite(store);
              }}
            >
              <Input
                label="店員的 Google 信箱"
                type="email"
                autoComplete="off"
                value={drafts[store.locationId] ?? ''}
                onChange={(event) =>
                  setDrafts((current) => ({ ...current, [store.locationId]: event.target.value }))
                }
              />
              <Button type="submit" loading={busy === `invite:${store.locationId}`}>
                加入店員
              </Button>
            </form>
          </section>
        ))
      )}
    </div>
  );
}
