/**
 * 設施服務工作台 — 校方工作人員的報修備忘與列印紀錄（Figma LA1451–LA1471）
 * ═══════════════════════════════════════════════════════════════════════
 * - 入口與畫面用同一個條件（serviceTicketAccess），與伺服器授權一致。
 * - 讀取：讀取中、沒有權限、暫時讀不到、沒有這個狀態的紀錄、尚未全部讀完是不同狀態。
 * - 更新：只有 callable 回覆 success 才顯示「服務狀態已更新」；未確認、無權限、登入失效、
 *   找不到紀錄、變更未被接受各自有自己的狀態，不會顯示成成功。
 * - 換帳號或換學校時整個工作區重設，舊回應不寫入新帳號畫面。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { isPermissionDeniedError } from '@campus/shared/src/signedInSocialReads';
import type { StatusPillStatus } from '@campus/shared/src/statusPill';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitSize,
  kitType,
  type SummaryRowProps,
} from '../ui/kit';
import { useAuth } from '../state/auth';
import { safeNavigate } from '../utils/safeNavigate';
import {
  SERVICE_TICKET_KINDS,
  listServiceTickets,
  nextServiceTicketStatuses,
  serviceTicketAccess,
  serviceTicketStatusLabel,
  updateServiceTicketStatus,
  type ServiceTicket,
  type ServiceTicketKind,
  type ServiceTicketUpdateOutcome,
} from '../services/serviceTickets';

type Navigation = Parameters<typeof safeNavigate>[0] & { goBack?: () => void };

/** 讀屏用的範圍說明；畫面上不放常駐說明文字。 */
const KIND_HINTS: Record<ServiceTicketKind, string> = {
  repairs: '同學在 nuni 存下的報修備忘，不是學校報修系統的正式工單。更新的狀態會顯示在同學的宿舍頁。',
  printing: '遠端列印目前沒有開放，這裡只列出既有的列印紀錄。',
};

const STATUS_PILL: Record<string, StatusPillStatus> = {
  pending: 'pending',
  assigned: 'processing',
  in_progress: 'processing',
  queued: 'processing',
  printing: 'processing',
  completed: 'done',
  failed: 'error',
  cancelled: 'cancelled',
};

export function serviceTicketPillStatus(status: string): StatusPillStatus {
  return STATUS_PILL[status] ?? 'unknown';
}

function formatTime(value: number | null): string {
  if (value === null) return '建立時間未知';
  return new Date(value).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour12: false,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 卡片標題已是類別／檔案名稱，列上不再重複。 */
function ticketRows(ticket: ServiceTicket): SummaryRowProps[] {
  const created = { label: '建立時間', value: formatTime(ticket.createdAt) };
  if (ticket.kind === 'printing') {
    return [
      ...(ticket.location ? [{ label: '印表機', value: ticket.location }] : []),
      { label: '設定', value: ticket.detail },
      created,
    ];
  }
  return [
    ...(ticket.location ? [{ label: '地點', value: ticket.location }] : []),
    ...(ticket.detail ? [{ label: '說明', value: ticket.detail }] : []),
    {
      label: '緊急程度',
      value: ticket.urgent ? '緊急' : '一般',
      tone: ticket.urgent ? ('danger' as const) : ('default' as const),
    },
    created,
  ];
}

type ListState =
  | { state: 'loading' }
  | { state: 'ready'; tickets: ServiceTicket[]; truncated: boolean }
  | { state: 'denied' }
  | { state: 'error' };

type UpdateResult = {
  outcome: ServiceTicketUpdateOutcome;
  title: string;
  kind: ServiceTicketKind;
  next: string;
};

function FilterChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  useThemeVersion();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: kitSize.touch,
        paddingHorizontal: 16,
        borderRadius: kitSize.controlRadius,
        justifyContent: 'center',
        backgroundColor: selected ? theme.colors.accentSoft : theme.colors.surface,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
      }}
    >
      <Text style={{ ...kitType.small, color: selected ? theme.colors.accent : theme.colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 更新結果（LA1466–LA1471）：只有 confirmed 是成功；其餘各自說明下一步。 */
function UpdateResultPanel({
  result,
  onReload,
  onBack,
  onSignIn,
  onCheckAccount,
}: {
  result: UpdateResult;
  onReload: () => void;
  onBack: () => void;
  onSignIn: () => void;
  onCheckAccount: () => void;
}) {
  const nextLabel = serviceTicketStatusLabel(result.kind, result.next);
  const record = { label: '紀錄', value: result.title };
  switch (result.outcome) {
    case 'confirmed':
      return (
        <StatePanel
          testID="service-update-result"
          kind="done"
          title="服務狀態已更新"
          rows={[record, { label: '新狀態', value: <StatusPill status={serviceTicketPillStatus(result.next)} label={nextLabel} /> }]}
          primaryAction={{ label: '查看最新紀錄', onPress: onReload }}
        />
      );
    case 'unknown':
      return (
        <StatePanel
          testID="service-update-result"
          kind="pending"
          title="尚未確認服務狀態是否更新"
          rows={[
            record,
            { label: '想變更為', value: nextLabel },
            { label: '結果', value: <StatusPill status="unknown" /> },
          ]}
          primaryAction={{
            label: '先讀取目前狀態',
            onPress: onReload,
            accessibilityHint: '連線中斷或伺服器沒有回應，請先確認目前狀態再操作',
          }}
        />
      );
    case 'denied':
      return (
        <StatePanel
          testID="service-update-result"
          kind="unavailable"
          title="目前無權處理這類紀錄"
          rows={[
            { label: '狀態', value: '沒有改變' },
            { label: '下一步', value: '洽校方管理員確認服務角色' },
          ]}
          primaryAction={{
            label: '確認學校帳號',
            onPress: onCheckAccount,
            accessibilityHint: '伺服器拒絕這次更新，這個帳號目前沒有處理這類紀錄的權限',
          }}
          secondaryAction={{ label: '返回工作', onPress: onBack }}
        />
      );
    case 'signed-out':
      return (
        <StatePanel
          testID="service-update-result"
          kind="unavailable"
          title="登入已失效"
          rows={[{ label: '服務狀態', value: '沒有更新' }]}
          primaryAction={{ label: '重新登入學校帳號', onPress: onSignIn }}
        />
      );
    case 'missing':
      return (
        <StatePanel
          testID="service-update-result"
          kind="error"
          title="找不到這筆服務紀錄"
          rows={[{ label: '可能原因', value: '紀錄已被移除' }]}
          primaryAction={{ label: '重新讀取清單', onPress: onReload }}
        />
      );
    case 'rejected':
      return (
        <StatePanel
          testID="service-update-result"
          kind="error"
          title="這次狀態變更未被接受"
          rows={[record, { label: '狀態', value: '沒有改變', tone: 'danger' }]}
          primaryAction={{ label: '讀取最新狀態', onPress: onReload }}
        />
      );
  }
}

function ServiceTicketWorkspace({
  schoolId,
  kinds,
  onOpenDormitory,
  onBack,
  onSignIn,
  onCheckAccount,
}: {
  schoolId: string;
  kinds: ServiceTicketKind[];
  onOpenDormitory: () => void;
  onBack: () => void;
  onSignIn: () => void;
  onCheckAccount: () => void;
}) {
  useThemeVersion();
  const [kind, setKind] = useState<ServiceTicketKind>(kinds[0]);
  const activeKind = kinds.includes(kind) ? kind : kinds[0];
  const [status, setStatus] = useState<string>(SERVICE_TICKET_KINDS[activeKind].statuses[0]);
  const activeStatus = SERVICE_TICKET_KINDS[activeKind].statuses.includes(status)
    ? status
    : SERVICE_TICKET_KINDS[activeKind].statuses[0];
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [result, setResult] = useState<UpdateResult | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);

  useEffect(() => {
    const token = ++generation.current;
    setList({ state: 'loading' });
    listServiceTickets(schoolId, activeKind, activeStatus)
      .then((value) => {
        if (token === generation.current) setList({ state: 'ready', ...value });
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return;
        setList(isPermissionDeniedError(error) ? { state: 'denied' } : { state: 'error' });
      });
  }, [schoolId, activeKind, activeStatus, reload]);

  const selectKind = (next: ServiceTicketKind) => {
    if (updating) return;
    setResult(null);
    setKind(next);
    setStatus(SERVICE_TICKET_KINDS[next].statuses[0]);
  };
  const selectStatus = (next: string) => {
    if (updating) return;
    setResult(null);
    setStatus(next);
  };
  const refresh = useCallback(() => setReload((value) => value + 1), []);
  const reloadAndClear = () => {
    setResult(null);
    refresh();
  };

  const change = async (ticket: ServiceTicket, next: string) => {
    if (updating) return;
    setUpdating(ticket.id);
    setResult(null);
    const outcome = await updateServiceTicketStatus(schoolId, ticket.kind, ticket.id, next);
    if (!mounted.current) return;
    setUpdating(null);
    setResult({ outcome, title: ticket.title, kind: ticket.kind, next });
    refresh();
  };

  const config = SERVICE_TICKET_KINDS[activeKind];
  const statusLabel = serviceTicketStatusLabel(activeKind, activeStatus);
  const otherKind = kinds.find((item) => item !== activeKind);
  const firstStatus = config.statuses[0];
  // 空結果時帶到另一個狀態；目前就在第一個狀態時改看下一個。
  const otherStatus = activeStatus !== firstStatus ? firstStatus : config.statuses[1];

  let content: React.ReactNode;
  if (list.state === 'loading') {
    content = <StatePanel kind="loading" title="正在讀取服務紀錄" />;
  } else if (list.state === 'denied') {
    content = (
      <StatePanel
        kind="unavailable"
        title="目前無權處理這類紀錄"
        rows={[
          { label: '狀態', value: `無法讀取${config.label}` },
          { label: '下一步', value: '洽校方管理員確認服務角色' },
        ]}
        primaryAction={{
          label: '確認學校帳號',
          onPress: onCheckAccount,
          accessibilityHint: '可能是校方已調整你的工作指派，或目前登入的不是本校學校帳號',
        }}
        secondaryAction={{ label: '返回工作', onPress: onBack }}
      />
    );
  } else if (list.state === 'error') {
    content = (
      <StatePanel
        kind="error"
        title="服務紀錄暫時讀不到"
        rows={[{ label: '狀態', value: '讀取失敗，請確認網路後重試', tone: 'danger' }]}
        primaryAction={{ label: '重新讀取', onPress: refresh }}
        secondaryAction={{ label: '返回工作', onPress: onBack }}
      />
    );
  } else {
    const truncatedPanel = list.truncated ? (
      <StatePanel
        testID="service-list-truncated"
        kind="pending"
        title="服務紀錄尚未全部讀完"
        rows={[
          { label: '顯示範圍', value: `前 ${list.tickets.length} 筆` },
          { label: '資料狀態', value: <StatusPill status="unknown" label="尚未全部讀完" /> },
        ]}
        primaryAction={{ label: '處理後重新讀取', onPress: refresh }}
        secondaryAction={{
          label: '宿舍輔導員紀錄',
          onPress: onOpenDormitory,
          accessibilityHint: '部分紀錄屬於宿舍輔導員流程，請到宿舍頁處理',
        }}
      />
    ) : null;
    if (!list.tickets.length) {
      content = truncatedPanel ?? (
        <StatePanel
          kind="empty"
          title="目前沒有這個狀態的紀錄"
          rows={[
            { label: '類型', value: config.label },
            { label: '篩選', value: statusLabel },
          ]}
          primaryAction={
            otherKind
              ? {
                  label: `查看${SERVICE_TICKET_KINDS[otherKind].label}`,
                  onPress: () => selectKind(otherKind),
                }
              : undefined
          }
          secondaryAction={
            otherStatus
              ? { label: '查看其他狀態', onPress: () => selectStatus(otherStatus) }
              : undefined
          }
        />
      );
    } else {
      content = (
        <>
          {truncatedPanel}
          {list.tickets.map((ticket) => (
            <SummaryCard
              key={ticket.id}
              testID={`service-ticket-${ticket.id}`}
              title={ticket.title}
              titleAccessory={
                <StatusPill
                  status={serviceTicketPillStatus(ticket.status)}
                  label={serviceTicketStatusLabel(ticket.kind, ticket.status)}
                />
              }
              rows={ticketRows(ticket)}
            >
              {updating === ticket.id ? (
                <Text
                  accessibilityRole="progressbar"
                  accessibilityState={{ busy: true }}
                  style={{ ...kitType.small, color: theme.colors.textSecondary }}
                >
                  正在更新，請稍候…
                </Text>
              ) : null}
              {nextServiceTicketStatuses(ticket.kind, ticket.status).map((next) => (
                <ActionButton
                  key={next}
                  variant={next === 'cancelled' || next === 'failed' ? 'danger' : 'secondary'}
                  label={`標成「${serviceTicketStatusLabel(ticket.kind, next)}」`}
                  accessibilityHint={`${ticket.title}`}
                  disabled={updating !== null}
                  onPress={() => void change(ticket, next)}
                />
              ))}
            </SummaryCard>
          ))}
        </>
      );
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <PageTitle title={`${config.label}・${statusLabel}`} />
      {kinds.length > 1 ? (
        <SegmentedTabs
          accessibilityLabel="服務類型"
          tabs={kinds.map((item) => ({ id: item, label: SERVICE_TICKET_KINDS[item].label }))}
          selected={activeKind}
          onSelect={selectKind}
          testID="service-kind-tabs"
        />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel="狀態篩選"
        accessibilityHint={KIND_HINTS[activeKind]}
        contentContainerStyle={{ gap: 8 }}
      >
        {config.statuses.map((item) => (
          <FilterChip
            key={item}
            label={serviceTicketStatusLabel(activeKind, item)}
            selected={item === activeStatus}
            onPress={() => selectStatus(item)}
          />
        ))}
      </ScrollView>
      {result ? (
        <UpdateResultPanel
          result={result}
          onReload={reloadAndClear}
          onBack={() => setResult(null)}
          onSignIn={onSignIn}
          onCheckAccount={onCheckAccount}
        />
      ) : null}
      {content}
      <EntryGroup>
        <EntryRow
          name="宿舍輔導員工作台"
          icon="home-outline"
          onPress={onOpenDormitory}
          accessibilityHint="宿舍輔導員的報修、外宿與包裹，在宿舍頁處理"
        />
      </EntryGroup>
    </View>
  );
}

export function ServiceTicketsScreen({ navigation }: { navigation?: Navigation }) {
  useThemeVersion();
  const auth = useAuth();
  const access = serviceTicketAccess(auth);
  const openDormitory = () => safeNavigate(navigation, 'Dormitory');
  const onBack = () => navigation?.goBack?.();
  const onSignIn = () => safeNavigate(navigation, 'SSOLogin');
  const onCheckAccount = () => safeNavigate(navigation, 'LoginMethods');

  let body: React.ReactNode;
  if (auth.loading || auth.profileLoading) {
    body = (
      <>
        <PageTitle title="設施服務工作台" />
        <StatePanel kind="loading" title="正在確認帳號與工作指派" />
      </>
    );
  } else if (!access) {
    body = (
      <>
        <PageTitle title="設施服務工作台" />
        <StatePanel
          kind="unavailable"
          title="沒有可處理的服務工作"
          rows={[{ label: '目前狀態', value: '未指派報修或列印工作' }]}
          primaryAction={{
            label: '前往宿舍頁',
            onPress: openDormitory,
            accessibilityHint: '只開放給本校管理員與校方指派報修或列印工作的人員；宿舍輔導員請到宿舍頁',
          }}
          secondaryAction={{ label: '返回工作', onPress: onBack }}
        />
      </>
    );
  } else {
    body = (
      <ServiceTicketWorkspace
        key={JSON.stringify([auth.user?.uid, access.schoolId, access.kinds])}
        schoolId={access.schoolId}
        kinds={access.kinds}
        onOpenDormitory={openDormitory}
        onBack={onBack}
        onSignIn={onSignIn}
        onCheckAccount={onCheckAccount}
      />
    );
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 8,
        paddingBottom: 48,
        gap: 16,
      }}
    >
      {body}
    </ScrollView>
  );
}

export default ServiceTicketsScreen;
