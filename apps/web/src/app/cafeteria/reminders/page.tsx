'use client';

import Link from 'next/link';
import {
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { SiteShell } from '@/components/SiteShell';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { useAuth } from '@/components/AuthGuard';
import { Button, Select } from '@/components/ui';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useFoodRead } from '@/features/food/foodState';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { fetchCafeteriaCatalog } from '@/lib/cafeteriaCatalog';
import {
  agentNotificationPermission,
  requestAgentNotificationPermission,
} from '@/lib/agentPerception/notify';
import {
  days,
  meals,
  leads,
  parseReminders,
  reminderKey,
  reminderCalendar,
  scheduleSummary,
  type Meal,
  type MenuReminders,
  type Preferences,
  type Reminder,
} from './menuReminders';
import { MenuReminderDelivery } from './MenuReminderDelivery';
import styles from './reminders.module.css';

function read(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return null;
  }
}
function listen(refresh: () => void) {
  window.addEventListener('storage', refresh);
  return () => window.removeEventListener('storage', refresh);
}
const server = () => undefined;
async function currentRestaurants(schoolId: string) {
  const catalog = await fetchCafeteriaCatalog(schoolId);
  return catalog.cafeterias.filter(
    (row) => row.schoolId === schoolId && row.reviewStatus !== 'demo',
  );
}

export default function MenuRemindersPage({
  searchParams,
}: {
  searchParams?: Promise<{ schoolId?: string; school?: string; campus?: string }>;
}) {
  const params = searchParams ? use(searchParams) : undefined;
  const campus = useCampusBrowseContext(params);
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const pending =
    campus.status === 'loading' || auth.loading || platform?.loading || platform?.pendingLogout;
  const failed = campus.status === 'error' || auth.error || platform?.error;
  if (pending || failed || !campus.schoolId)
    return (
      <SiteShell title="我的菜單提醒" compactHeading>
        <p role={failed ? 'alert' : 'status'}>
          {pending
            ? '正在確認校園與帳號…'
            : failed
              ? '無法確認目前校園與帳號，請重新載入。'
              : '請先選擇校園。'}
        </p>
        {campus.status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}
      </SiteShell>
    );
  const storageKey = reminderKey(
    campus.schoolId,
    auth.user?.uid,
    platform?.session?.platformAccountId,
  );
  return (
    <Workspace
      key={storageKey}
      storageKey={storageKey}
      schoolId={campus.schoolId}
      schoolName={campus.schoolName}
    />
  );
}

type Panel = 'list' | 'create' | 'detail' | 'delete' | 'settings';
function Workspace({
  storageKey,
  schoolId,
  schoolName,
}: {
  storageKey: string;
  schoolId: string;
  schoolName: string;
}) {
  const raw = useSyncExternalStore(listen, () => read(storageKey), server);
  const state = useMemo(() => (typeof raw === 'string' ? parseReminders(raw) : null), [raw]);
  const load = useCallback(() => currentRestaurants(schoolId), [schoolId]);
  const catalog = useFoodRead(load);
  const restaurantIds = useMemo(() => new Set(catalog.data?.map((row) => row.id)), [catalog.data]);
  const [panel, setPanel] = useState<Panel>('list');
  const [selectedId, setSelectedId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState(false);
  const selected = state?.items.find((item) => item.id === selectedId);
  function open(next: Panel, id = '') {
    setPanel(next);
    setSelectedId(id);
    setError('');
    setStatus('');
    setCreated(false);
  }
  function persist(next: MenuReminders) {
    try {
      if (!state || read(storageKey) !== raw) throw new Error();
      localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new StorageEvent('storage', { key: storageKey }));
      setError('');
      return true;
    } catch {
      setError('菜單提醒尚未變更。請重新讀取提醒，並確認瀏覽器儲存空間。');
      return false;
    }
  }
  function reload() {
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey }));
    void catalog.reload();
    setError('');
    setStatus('');
  }
  const activePanel = (panel === 'detail' || panel === 'delete') && !selected ? 'list' : panel;
  const title =
    activePanel === 'create'
      ? '新增菜單提醒'
      : activePanel === 'delete'
        ? '刪除這則菜單提醒'
        : activePanel === 'detail'
          ? created
            ? '菜單提醒已建立'
            : '管理菜單提醒'
          : activePanel === 'settings'
            ? '菜單提醒設定'
            : '我的菜單提醒';
  return (
    <SiteShell title={title} schoolName={schoolName} compactHeading>
      <div className={styles.page}>
        {raw === undefined ? (
          <p role="status">正在讀取提醒…</p>
        ) : !state ? (
          <section role="alert">
            <p>無法讀取這個瀏覽器的菜單提醒。</p>
            <Button onClick={reload}>重新讀取提醒</Button>
          </section>
        ) : (
          <>
            <MenuReminderDelivery state={state} schoolId={schoolId} restaurantIds={restaurantIds} />
            {activePanel === 'list' && (
              <>
                <div className={styles.card}>
                  <div className={styles.row}>
                    <strong>校園</strong>
                    <span>{schoolName}</span>
                  </div>
                  {state.items.length ? (
                    state.items.map((item) => (
                      <button
                        key={item.id}
                        className={styles.item}
                        onClick={() => open('detail', item.id)}
                      >
                        <strong>{item.name}</strong>
                        <span>
                          {item.enabled ? '已啟用' : '已停用'} · {scheduleSummary(item)}
                        </span>
                        <CampusIcon name="chevron" size={20} />
                      </button>
                    ))
                  ) : (
                    <h2>尚未設定菜單提醒</h2>
                  )}
                </div>
                <Button variant="primary" onClick={() => open('create')}>
                  新增提醒
                </Button>
                <Button onClick={() => open('settings')}>提醒設定</Button>
                <Button onClick={reload}>重新整理</Button>
                <Link href={'/cafeteria?schoolId=' + encodeURIComponent(schoolId)}>
                  返回附近餐廳
                </Link>
              </>
            )}
            {activePanel === 'create' && (
              <>
                {catalog.loading && <p role="status">正在讀取校園餐廳…</p>}
                {catalog.error && <p role="alert">無法讀取目前校園餐廳。</p>}
                {catalog.data && !catalog.data.length && <h2>目前沒有可用餐廳</h2>}
                {catalog.data && catalog.data.length > 0 && (
                  <CreateReminder
                    restaurants={catalog.data}
                    load={load}
                    onCreate={(item) => {
                      if (persist({ ...state, items: [...state.items, item] })) {
                        open('detail', item.id);
                        setCreated(true);
                      }
                    }}
                  />
                )}
                {!catalog.loading && <Button onClick={reload}>重新整理</Button>}
                <Button onClick={() => open('list')}>返回我的提醒</Button>
              </>
            )}
            {(activePanel === 'detail' || activePanel === 'delete') && selected && (
              <>
                <div className={styles.card}>
                  <div className={styles.row}>
                    <strong>餐廳</strong>
                    <span>{selected.name}</span>
                  </div>
                  <div className={styles.row}>
                    <strong>星期與時段</strong>
                    <span>{scheduleSummary(selected)}</span>
                  </div>
                  <div className={styles.row}>
                    <strong>提前通知</strong>
                    <span>{state.prefs.lead} 分鐘</span>
                  </div>
                  <div className={styles.row}>
                    <strong>瀏覽器提醒</strong>
                    <span>此頁開啟時</span>
                  </div>
                  <div className={styles.row}>
                    <strong>啟用此提醒</strong>
                    <span>{selected.enabled ? '已啟用' : '已停用'}</span>
                  </div>
                </div>
                {activePanel === 'detail' ? (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => {
                        if (!selected.enabled && !restaurantIds.has(selected.restaurant)) {
                          setError('請重新選擇目前校園餐廳。');
                          return;
                        }
                        const enabled = !selected.enabled;
                        if (
                          persist({
                            ...state,
                            items: state.items.map((item) =>
                              item.id === selected.id ? { ...item, enabled } : item,
                            ),
                          })
                        ) {
                          setCreated(false);
                          setStatus(enabled ? '菜單提醒已啟用' : '菜單提醒已停用');
                        }
                      }}
                    >
                      {selected.enabled ? '停用提醒' : '重新啟用'}
                    </Button>
                    {selected.enabled &&
                      state.prefs.enabled &&
                      restaurantIds.has(selected.restaurant) && (
                        <CalendarExport
                          key={selected.id + '-' + state.prefs.lead}
                          item={selected}
                          lead={state.prefs.lead}
                        />
                      )}
                    <Button onClick={() => open('settings')}>提醒設定</Button>
                    <Button onClick={() => open('delete', selected.id)}>刪除提醒</Button>
                    <Button onClick={() => open('list')}>返回我的提醒</Button>
                  </>
                ) : (
                  <>
                    <Button variant="primary" onClick={() => open('detail', selected.id)}>
                      保留提醒
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => {
                        if (
                          persist({
                            ...state,
                            items: state.items.filter((item) => item.id !== selected.id),
                          })
                        ) {
                          open('list');
                          setStatus('菜單提醒已刪除');
                        }
                      }}
                    >
                      確認刪除
                    </Button>
                  </>
                )}
              </>
            )}
            {activePanel === 'settings' && (
              <Settings
                key={JSON.stringify(state.prefs)}
                state={state}
                onApply={(prefs) => {
                  if (persist({ ...state, prefs }))
                    setStatus(prefs.enabled ? '菜單提醒設定已套用' : '菜單通知已關閉');
                }}
                onBack={() => open('list')}
              />
            )}
            {status && <p role="status">{status}</p>}
            {error && (
              <div role="alert">
                <p>{error}</p>
                <Button onClick={reload}>重新讀取提醒</Button>
              </div>
            )}
          </>
        )}
      </div>
    </SiteShell>
  );
}

function CreateReminder({
  restaurants,
  load,
  onCreate,
}: {
  restaurants: { id: string; name: string }[];
  load: () => Promise<{ id: string; name: string }[]>;
  onCreate: (reminder: Reminder) => void;
}) {
  const [restaurant, setRestaurant] = useState('');
  const [daysPicked, setDays] = useState<number[]>([]);
  const [mealsPicked, setMeals] = useState<Meal[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<typeof restaurants | null>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function create() {
    if (inFlight.current) return;
    if (!restaurant || !daysPicked.length || !mealsPicked.length) {
      setError('請選擇餐廳、星期與時段');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const fresh = await load();
      if (!mounted.current) return;
      setLatest(fresh);
      const row = fresh.find((row) => row.id === restaurant);
      if (!row) {
        setRestaurant('');
        setError(fresh.length ? '重新選擇目前校園餐廳' : '目前沒有可用餐廳');
        return;
      }
      onCreate({
        id: crypto.randomUUID(),
        restaurant: row.id,
        name: row.name,
        days: daysPicked,
        meals: mealsPicked,
        enabled: true,
      });
    } catch {
      if (mounted.current) setError('無法確認目前校園餐廳，請重新整理後再試。');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <fieldset className={styles.card} disabled={busy} aria-label="設定提醒">
        <Select
          label="餐廳"
          value={restaurant}
          placeholder="選擇餐廳"
          options={(latest ?? restaurants).map((row) => ({ value: row.id, label: row.name }))}
          onChange={(event) => setRestaurant(event.target.value)}
        />
        <fieldset className={styles.options}>
          <legend>星期</legend>
          {days.map((day) => (
            <label key={day.id}>
              <input
                type="checkbox"
                checked={daysPicked.includes(day.id)}
                onChange={(event) =>
                  setDays(
                    event.target.checked
                      ? [...daysPicked, day.id]
                      : daysPicked.filter((id) => id !== day.id),
                  )
                }
              />
              {day.label}
            </label>
          ))}
        </fieldset>
        <fieldset className={styles.options}>
          <legend>餐點時段</legend>
          {meals.map((meal) => (
            <label key={meal.id}>
              <input
                type="checkbox"
                checked={mealsPicked.includes(meal.id)}
                onChange={(event) =>
                  setMeals(
                    event.target.checked
                      ? [...mealsPicked, meal.id]
                      : mealsPicked.filter((id) => id !== meal.id),
                  )
                }
              />
              {meal.label} {meal.time}
            </label>
          ))}
        </fieldset>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" variant="primary" loading={busy}>
        建立提醒
      </Button>
      {(['平日', '週末', '每天'] as const).map((label, i) => (
        <Button
          key={label}
          disabled={busy}
          type="button"
          onClick={() =>
            setDays(
              (i === 0 ? days.slice(0, 5) : i === 1 ? days.slice(5) : days).map((day) => day.id),
            )
          }
        >
          選擇{label}
        </Button>
      ))}
    </form>
  );
}

function Settings({
  state,
  onApply,
  onBack,
}: {
  state: MenuReminders;
  onApply: (prefs: Preferences) => void;
  onBack: () => void;
}) {
  const [prefs, setPrefs] = useState(state.prefs);
  const [permission, setPermission] = useState(agentNotificationPermission);
  const [requesting, setRequesting] = useState(false);
  useEffect(() => {
    const checkPermission = () => setPermission(agentNotificationPermission());
    window.addEventListener('focus', checkPermission);
    return () => window.removeEventListener('focus', checkPermission);
  }, []);
  return (
    <>
      <div className={styles.card}>
        <label className={styles.row}>
          啟用菜單通知
          <input
            type="checkbox"
            role="switch"
            checked={prefs.enabled}
            onChange={(event) => setPrefs({ ...prefs, enabled: event.target.checked })}
          />
        </label>
        <fieldset className={styles.options} disabled={!prefs.enabled}>
          <legend>提前通知時間</legend>
          {leads.map((lead) => (
            <label key={lead}>
              <input
                type="radio"
                name="lead"
                checked={lead === prefs.lead}
                onChange={() => setPrefs({ ...prefs, lead })}
              />
              {lead} 分鐘
            </label>
          ))}
        </fieldset>
        <div className={styles.row}>
          <strong>啟用中的訂閱</strong>
          <span>{state.items.filter((item) => item.enabled).length}</span>
        </div>
        <div className={styles.row}>
          <strong>全部訂閱</strong>
          <span>{state.items.length}</span>
        </div>
      </div>
      <details className={styles.card}>
        <summary>檢查裝置通知</summary>
        <p>設定保存在這個瀏覽器，依目前帳號與校園區分。此提醒頁開啟時才會檢查用餐時間。</p>
        <p role="status">
          {permission === 'unsupported'
            ? '這個瀏覽器僅支援頁面內提醒。'
            : permission === 'denied'
              ? '系統通知權限已封鎖，可在瀏覽器網站設定中變更。'
              : permission === 'granted'
                ? '瀏覽器已允許系統通知。'
                : '尚未取得系統通知權限。'}
        </p>
        {permission === 'granted' ? (
          <label className={styles.row}>
            同時顯示系統通知
            <input
              type="checkbox"
              checked={prefs.system}
              disabled={!prefs.enabled}
              onChange={(event) => setPrefs({ ...prefs, system: event.target.checked })}
            />
          </label>
        ) : (
          permission === 'default' && (
            <Button
              disabled={!prefs.enabled || requesting}
              onClick={async () => {
                setRequesting(true);
                try {
                  const result = await requestAgentNotificationPermission();
                  setPermission(result);
                  if (result === 'granted') setPrefs((current) => ({ ...current, system: true }));
                } finally {
                  setRequesting(false);
                }
              }}
            >
              允許系統通知
            </Button>
          )
        )}
      </details>
      <Button variant="primary" disabled={requesting} onClick={() => onApply(prefs)}>
        套用提醒設定
      </Button>
      <Button onClick={onBack}>返回我的提醒</Button>
    </>
  );
}

function CalendarExport({ item, lead }: { item: Reminder; lead: number }) {
  const [calendar, setCalendar] = useState('');
  if (!calendar)
    return (
      <Button onClick={() => setCalendar(reminderCalendar(item, lead))}>加入系統行事曆</Button>
    );
  return (
    <div className={styles.card}>
      <strong>匯出每週菜單提醒</strong>
      <span>
        {scheduleSummary(item)} · 提前 {lead} 分鐘
      </span>
      <p>
        請下載後匯入行事曆，並確認行事曆已開啟通知。之後變更或停用提醒，也要在行事曆中更新或刪除。
      </p>
      <a
        download="nuni-menu-reminder.ics"
        href={'data:text/calendar;charset=utf-8,' + encodeURIComponent(calendar)}
      >
        下載行事曆檔（.ics）
      </a>
      <Button onClick={() => setCalendar('')}>取消</Button>
    </div>
  );
}
