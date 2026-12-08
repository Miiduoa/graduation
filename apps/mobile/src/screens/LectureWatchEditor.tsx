import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  formatLectureWatchWindow,
  lectureWatchSchoolId,
  LECTURE_WATCH_PERIODS,
  type LectureWatchWindow,
} from '@campus/shared/src/lectureWatch';
import {
  changeLectureWatch,
  LectureWatchError,
  localLectureSource,
  observeLectureWatch,
  newLectureId,
  type MobileLectureRule,
} from '../features/lectureWatches';
import {
  matchesLectureWatchEdit,
  type LectureWatchEdit,
} from '@campus/shared/src/assistantWatchRules';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import { useAuth } from '../state/auth';
import { usePersonalImportScope } from '../state/personalImportScope';
import { AIButton, AICard, aiTokens } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';

const defaultWindow: LectureWatchWindow = { weekday: 3, startMinute: 720, endMinute: 1080 };
const days = ['一', '二', '三', '四', '五', '六', '日'];
type Props = { schoolId: string; initial?: LectureWatchWindow; edit?: LectureWatchEdit };

export function LectureWatchEditor({ schoolId, initial, edit }: Props) {
  const { user } = useAuth();
  const imports = usePersonalImportScope();
  const school = lectureWatchSchoolId(schoolId);
  const uid = user?.uid;
  return (
    <AICard title="空檔講座提醒">
      {school &&
      uid &&
      imports?.owner === 'firebase:' + uid &&
      lectureWatchSchoolId(imports.schoolId) === school ? (
        <LectureForm
          key={JSON.stringify([uid, imports.schoolId, initial, edit])}
          uid={uid}
          schoolId={imports.schoolId}
          initial={initial}
          edit={edit}
        />
      ) : (
        <Text style={{ color: aiTokens.muted }}>
          請登入學校帳號並選擇校園，以這台手機的課表與個人行事曆設定提醒。
        </Text>
      )}
    </AICard>
  );
}

function Choice({
  label,
  selected,
  disabled,
  choose,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  choose: () => void;
}) {
  return (
    <ActionPressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      haptic="selection"
      onPress={choose}
      style={{
        padding: 10,
        minHeight: 44,
        borderWidth: 1,
        borderColor: selected ? aiTokens.text : aiTokens.border,
        borderRadius: aiTokens.radius.md,
      }}
    >
      <Text style={{ color: aiTokens.text }}>{label}</Text>
    </ActionPressable>
  );
}

function LectureForm({ uid, schoolId, initial, edit }: Props & { uid: string }) {
  const [draft, setDraft] = useState(initial ?? defaultWindow);
  const [unreadable, setUnreadable] = useState(0);
  const [rules, setRules] = useState<MobileLectureRule[] | undefined>();
  // Keep the version the user actually selected. A live update must not authorize an unseen edit.
  const [rule, setRule] = useState<MobileLectureRule | null>(null);
  const [showForm, setShowForm] = useState(false);
  const pendingCreate = useRef<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [topics, setTopics] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const initialized = useRef(false);
  const choose = useCallback(
    (selected: MobileLectureRule) => {
      setRule(selected);
      setDraft({
        weekday: edit?.weekday ?? selected.weekday,
        startMinute: selected.startMinute,
        endMinute: selected.endMinute,
      });
      pendingCreate.current = null;
      setShowForm(true);
    },
    [edit],
  );
  const newDraft = useCallback(() => {
    setRule(null);
    setDraft(initial ?? defaultWindow);
    pendingCreate.current = null;
    setShowForm(true);
  }, [initial]);
  const live = useRef(false);
  const lock = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let subscribed = true;
    const scope = { uid, schoolId, isCurrent: () => subscribed && live.current };
    const fail = () => {
      if (scope.isCurrent()) {
        setRules(undefined);
        setError('暫時無法核對帳號的講座提醒，請連線後重新讀取。');
      }
    };
    let unsubscribe = () => {};
    void (async () => {
      try {
        const local = await localLectureSource(scope);
        if (!scope.isCurrent()) return;
        setSource(local);
        unsubscribe = observeLectureWatch(
          scope,
          (confirmed, missing) => {
            if (!scope.isCurrent()) return;
            setUnreadable(missing);
            setRules(confirmed);
            setError('');
            if (initialized.current) return;
            initialized.current = true;
            if (edit) {
              const candidates = confirmed.filter((row) => matchesLectureWatchEdit(row, edit));
              if (candidates.length === 1 && !missing) choose(candidates[0]);
            } else if (initial) {
              const same = confirmed.filter(
                (row) =>
                  row.weekday === initial.weekday &&
                  row.startMinute === initial.startMinute &&
                  row.endMinute === initial.endMinute,
              );
              if (same.length === 1) choose(same[0]);
              else newDraft();
            } else if (confirmed.length === 1) choose(confirmed[0]);
            else if (!confirmed.length) newDraft();
          },
          fail,
          setTopics,
        );
      } catch {
        fail();
      }
    })();
    return () => {
      subscribed = false;
      unsubscribe();
    };
  }, [uid, schoolId, initial, edit, retry, choose, newDraft]);

  const save = async (stop = false) => {
    if (lock.current || !rules || (stop && !rule)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const scope = { uid, schoolId, isCurrent: () => live.current };
    try {
      const id = rule?.id ?? (pendingCreate.current ??= newLectureId(scope));
      const confirmed = await changeLectureWatch(scope, rule, stop ? null : draft, id);
      const local = await localLectureSource(scope);
      if (scope.isCurrent()) {
        setSource(local);
        setRules((current) => {
          const other = (current ?? []).filter((row) => row.id !== id);
          return confirmed ? [...other, confirmed] : other;
        });
        setRule(confirmed);
        if (confirmed) setDraft(confirmed);
        pendingCreate.current = null;
        if (!confirmed) setShowForm(false);
      }
    } catch (err) {
      if (scope.isCurrent()) {
        setRules(undefined);
        setError(
          err instanceof LectureWatchError ? err.message : '尚未確認規則變更，請連線後重新讀取。',
        );
      }
    } finally {
      lock.current = false;
      if (scope.isCurrent()) setBusy(false);
    }
  };
  const latest = rule && rules?.find((row) => row.id === rule.id);
  const changedElsewhere =
    rule &&
    (!latest ||
      latest.sourceId !== rule.sourceId ||
      latest.weekday !== rule.weekday ||
      latest.startMinute !== rule.startMinute ||
      latest.endMinute !== rule.endMinute);
  const remoteSource = !!rule && source !== rule.sourceId;
  const today = classDate(new Date());
  const hasUpcomingSlots =
    latest &&
    Object.entries(latest.availability.days).some(
      ([date, slots]) => date >= today && slots.length > 0,
    );
  let coverage = '目前沒有可核對的空檔，請確認已儲存本學期的課表與個人行事曆。';
  if (latest && latest.availability.throughDate < today)
    coverage = '先前核對的日期已過，請用提供空檔的裝置連線並開啟 nuni 更新。';
  else if (latest && hasUpcomingSlots)
    coverage = '最近一次核對涵蓋至 ' + latest.availability.throughDate + '。';
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: aiTokens.muted }}>
        只比對本校講座公告與你已設定的公告追蹤詞。整場講座落在指定空檔時，nuni 會在通知匣提醒。
      </Text>
      {rules === undefined ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
            {error || '正在核對講座提醒…'}
          </Text>
          {!!error && (
            <AIButton label="重新讀取講座提醒" onPress={() => setRetry((count) => count + 1)} />
          )}
        </>
      ) : (
        <>
          {unreadable > 0 && (
            <Text style={{ color: aiTokens.muted }}>
              另有 {unreadable} 條講座規則暫時無法核對。
            </Text>
          )}
          {edit && !showForm && (
            <Text style={{ color: aiTokens.text }}>
              {rules.some((item) => matchesLectureWatchEdit(item, edit))
                ? '請選擇要改到週' + days[edit.weekday - 1] + '的講座規則。'
                : '找不到符合的講座規則，請先新增講座提醒。'}
            </Text>
          )}
          {(edit ? rules.filter((row) => matchesLectureWatchEdit(row, edit)) : rules).map((row) => (
            <AIButton
              key={row.id}
              variant="ghost"
              disabled={busy}
              label={
                '選擇' +
                formatLectureWatchWindow(row) +
                (rules.some(
                  (other) =>
                    other.id !== row.id &&
                    other.weekday === row.weekday &&
                    other.startMinute === row.startMinute &&
                    other.endMinute === row.endMinute,
                )
                  ? ' · ' + row.id.slice(-6)
                  : '')
              }
              onPress={() => choose(row)}
            />
          ))}
          {!edit && (
            <AIButton label="新增講座規則" variant="ghost" disabled={busy} onPress={newDraft} />
          )}
          {!unreadable && !rules.length && !showForm && (
            <Text style={{ color: aiTokens.text }}>尚未啟用講座提醒。</Text>
          )}
          {showForm && changedElsewhere && (
            <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
              這條講座規則已在其他裝置變更，請從清單重新選擇。
            </Text>
          )}
          {showForm && !changedElsewhere && (
            <>
              <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text }}>
                {rule
                  ? '帳號已儲存 ' +
                    formatLectureWatchWindow(rule) +
                    '。空檔由' +
                    (remoteSource ? '其他資料來源' : '這台手機') +
                    '提供。'
                  : rules.length
                    ? '新增一條獨立的講座提醒。'
                    : unreadable
                      ? '正在新增一條講座規則。'
                      : '尚未啟用講座提醒。'}
              </Text>
              <Text style={{ color: aiTokens.muted }}>
                {topics === null
                  ? '正在核對公告追蹤詞…'
                  : topics.length
                    ? '關注的公告關鍵字：' + topics.join('、')
                    : '請先在「追蹤校園公告」新增想關注的關鍵字。'}
              </Text>
              {rule && (
                <>
                  <Text style={{ color: aiTokens.muted }}>{coverage}</Text>
                  <Text style={{ color: aiTokens.muted }}>
                    符合條件的提醒會進入通知匣。若希望關閉 App
                    後也在這台手機收到推播，請到「通知設定」開啟「通知總開關」和「公告通知」、儲存設定，再點「啟用推播通知」確認裝置註冊。免打擾時段會依你的設定處理。
                  </Text>
                </>
              )}
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="每週星期"
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}
              >
                {days.map((day, index) => (
                  <Choice
                    key={day}
                    label={'週' + day}
                    disabled={busy}
                    selected={draft.weekday === index + 1}
                    choose={() =>
                      setDraft({ ...draft, weekday: (index + 1) as LectureWatchWindow['weekday'] })
                    }
                  />
                ))}
              </View>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="每日時段"
                style={{ flexDirection: 'row', gap: 4 }}
              >
                {Object.entries(LECTURE_WATCH_PERIODS).map(([label, [startMinute, endMinute]]) => (
                  <Choice
                    key={label}
                    label={label}
                    selected={draft.startMinute === startMinute}
                    disabled={busy}
                    choose={() => setDraft({ ...draft, startMinute, endMinute })}
                  />
                ))}
              </View>
              <Text style={{ color: aiTokens.text }}>{formatLectureWatchWindow(draft)}</Text>
              <Text style={{ color: aiTokens.muted }}>
                請確認這台手機的課表與行事曆完整。尚未建立的本機行事曆會從空白開始。只同步這個時段的空檔日期與起訖時間。課表或行程變更、重新開啟
                App 並連線時會更新。
              </Text>
              <AIButton
                disabled={busy || !topics?.length}
                label={
                  remoteSource
                    ? '改由這台手機提供空檔並儲存'
                    : rule
                      ? '確認更新講座提醒'
                      : '確認啟用講座提醒'
                }
                onPress={() => void save()}
              />
              {rule && (
                <AIButton
                  variant="ghost"
                  disabled={busy}
                  label="停止講座提醒"
                  onPress={() => void save(true)}
                />
              )}
              {busy && (
                <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
                  正在向帳號確認變更…
                </Text>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}
