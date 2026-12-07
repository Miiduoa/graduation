/**
 * 設施與工單 — 校方工作人員的報修備忘與列印紀錄
 * ═══════════════════════════════════════════════════════════════════════
 * - 入口與畫面用同一個條件（serviceTicketAccess），與伺服器授權一致。
 * - 讀取失敗分成「沒有權限」與「暫時讀不到」；更新結果未確認時不顯示成功。
 * - 換帳號或換學校時整個工作區重設，舊回應不寫入新帳號畫面。
 */
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { isPermissionDeniedError } from '@campus/shared/src/signedInSocialReads';
import { AIButton, AICard, AIChip, AIDetailScreen, aiTokens } from '../ui/aiFirst';
import { getThemeVersion, subscribeToTheme } from '../ui/theme';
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

const KIND_NOTES: Record<ServiceTicketKind, string> = {
  repairs:
    '這裡列出同學在 nuni 存下的報修備忘，不是學校報修系統的正式工單。你更新的狀態會顯示在同學的宿舍頁。',
  printing: '遠端列印目前沒有開放，這裡只會列出既有的列印紀錄。',
};

const OUTCOME_NOTICE: Record<Exclude<ServiceTicketUpdateOutcome, 'confirmed'>, string> = {
  denied:
    '伺服器拒絕了這次更新：這個帳號目前沒有處理這類工單的權限，狀態沒有改變。若你仍負責這項工作，請洽校方管理員確認指派。',
  'signed-out': '登入已失效，狀態沒有更新。請重新登入學校帳號後再試。',
  missing: '找不到這張工單，可能已被移除。已重新讀取清單。',
  rejected: '這次更新沒有被接受，狀態沒有改變。已重新讀取清單，請確認目前狀態後再操作。',
  unknown:
    '無法確認狀態是否已更新（連線中斷或伺服器沒有回應）。已重新讀取清單，請以清單上的狀態為準，確認前請不要重複操作。',
};

function Body({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <Text style={{ color: muted ? aiTokens.muted : aiTokens.text, fontSize: 14, lineHeight: 22 }}>
      {children}
    </Text>
  );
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

type ListState =
  | { state: 'loading' }
  | { state: 'ready'; tickets: ServiceTicket[]; truncated: boolean }
  | { state: 'denied' }
  | { state: 'error' };

function ServiceTicketWorkspace({
  schoolId,
  kinds,
  onOpenDormitory,
}: {
  schoolId: string;
  kinds: ServiceTicketKind[];
  onOpenDormitory: () => void;
}) {
  const [kind, setKind] = useState<ServiceTicketKind>(kinds[0]);
  const activeKind = kinds.includes(kind) ? kind : kinds[0];
  const [status, setStatus] = useState<string>(SERVICE_TICKET_KINDS[activeKind].statuses[0]);
  const activeStatus = SERVICE_TICKET_KINDS[activeKind].statuses.includes(status)
    ? status
    : SERVICE_TICKET_KINDS[activeKind].statuses[0];
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [notice, setNotice] = useState('');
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
      .then((result) => {
        if (token === generation.current) setList({ state: 'ready', ...result });
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return;
        setList(isPermissionDeniedError(error) ? { state: 'denied' } : { state: 'error' });
      });
  }, [schoolId, activeKind, activeStatus, reload]);

  const selectKind = (next: ServiceTicketKind) => {
    if (updating) return;
    setNotice('');
    setKind(next);
    setStatus(SERVICE_TICKET_KINDS[next].statuses[0]);
  };
  const selectStatus = (next: string) => {
    if (updating) return;
    setNotice('');
    setStatus(next);
  };
  const refresh = useCallback(() => setReload((value) => value + 1), []);

  const change = async (ticket: ServiceTicket, next: string) => {
    if (updating) return;
    setUpdating(ticket.id);
    setNotice('');
    const outcome = await updateServiceTicketStatus(schoolId, ticket.kind, ticket.id, next);
    if (!mounted.current) return;
    setUpdating(null);
    setNotice(
      outcome === 'confirmed'
        ? `已將「${ticket.title}」更新為「${serviceTicketStatusLabel(ticket.kind, next)}」。`
        : OUTCOME_NOTICE[outcome],
    );
    refresh();
  };

  const config = SERVICE_TICKET_KINDS[activeKind];
  let content: React.ReactNode;
  if (list.state === 'loading') {
    content = <Body muted>正在讀取工單…</Body>;
  } else if (list.state === 'denied') {
    content = (
      <>
        <Body>
          這個帳號目前沒有讀取{config.label}的權限。可能是校方已調整你的工作指派，或目前登入的不是本校學校帳號。
        </Body>
        <Body muted>若你仍負責這項工作，請洽校方管理員確認服務角色。</Body>
      </>
    );
  } else if (list.state === 'error') {
    content = (
      <>
        <Body>工單暫時讀不到，請確認網路後重試。</Body>
        <AIButton label="重新讀取工單" variant="ghost" onPress={refresh} />
      </>
    );
  } else if (!list.tickets.length) {
    content = list.truncated ? (
      <Body muted>
        讀到的「{serviceTicketStatusLabel(activeKind, activeStatus)}」紀錄都屬於宿舍輔導員流程，不在這裡處理；符合條件的紀錄太多，這裡沒有全部讀完，請稍後重新讀取。
      </Body>
    ) : (
      <Body muted>目前沒有「{serviceTicketStatusLabel(activeKind, activeStatus)}」的{config.label}。</Body>
    );
  } else {
    content = (
      <>
        {list.truncated ? (
          <Body muted>
            符合條件的紀錄沒有全部讀完，這裡只列出其中 {list.tickets.length} 筆；處理後重新讀取可看到其餘紀錄。
          </Body>
        ) : null}
        {list.tickets.map((ticket) => (
          <View
            key={ticket.id}
            testID={`service-ticket-${ticket.id}`}
            style={{ gap: 6, paddingVertical: 12, borderTopWidth: 1, borderTopColor: aiTokens.border }}
          >
            <Text style={{ color: aiTokens.text, fontSize: 15, fontWeight: '700' }}>
              {ticket.urgent ? '【緊急】' : ''}
              {ticket.title}
            </Text>
            {ticket.location ? <Body muted>{ticket.location}</Body> : null}
            {ticket.detail ? <Body>{ticket.detail}</Body> : null}
            <Body muted>
              {serviceTicketStatusLabel(ticket.kind, ticket.status)} · {formatTime(ticket.createdAt)}
            </Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {nextServiceTicketStatuses(ticket.kind, ticket.status).map((next) => (
                <AIButton
                  key={next}
                  size="sm"
                  variant={next === 'cancelled' || next === 'failed' ? 'danger' : 'ghost'}
                  label={`標成「${serviceTicketStatusLabel(ticket.kind, next)}」`}
                  disabled={updating !== null}
                  onPress={() => void change(ticket, next)}
                />
              ))}
            </View>
            {updating === ticket.id ? <Body muted>正在更新，請稍候…</Body> : null}
          </View>
        ))}
      </>
    );
  }

  return (
    <>
      <AICard title={config.label}>
        {kinds.length > 1 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {kinds.map((item) => (
              <AIChip
                key={item}
                label={SERVICE_TICKET_KINDS[item].label}
                active={item === activeKind}
                onPress={() => selectKind(item)}
              />
            ))}
          </View>
        ) : null}
        <Body muted>{KIND_NOTES[activeKind]}</Body>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {config.statuses.map((item) => (
            <AIChip
              key={item}
              label={serviceTicketStatusLabel(activeKind, item)}
              active={item === activeStatus}
              onPress={() => selectStatus(item)}
            />
          ))}
        </View>
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text, fontSize: 14, lineHeight: 22, fontWeight: '600' }}>
            {notice}
          </Text>
        ) : null}
        {content}
      </AICard>
      <AICard title="宿舍輔導員工作">
        <Body muted>宿舍輔導員的報修、外宿與包裹，請到宿舍頁的輔導員工作台處理。</Body>
        <AIButton label="前往宿舍頁" variant="ghost" onPress={onOpenDormitory} />
      </AICard>
    </>
  );
}

export function ServiceTicketsScreen({ navigation }: { navigation?: Navigation }) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const auth = useAuth();
  const access = serviceTicketAccess(auth);
  const openDormitory = () => safeNavigate(navigation, 'Dormitory');
  const onBack = () => navigation?.goBack?.();

  if (auth.loading || auth.profileLoading) {
    return (
      <AIDetailScreen title="設施與工單" onBack={onBack}>
        <AICard>
          <Body muted>正在確認帳號與工作指派…</Body>
        </AICard>
      </AIDetailScreen>
    );
  }
  if (!access) {
    return (
      <AIDetailScreen title="設施與工單" onBack={onBack}>
        <AICard title="這個帳號沒有可處理的工單">
          <Body>
            設施與工單只開放給本校管理員，以及校方指派了報修或列印工作的工作人員。
          </Body>
          <Body muted>
            若你負責這項工作，請確認登入的是本校的學校帳號，或請校方管理員為你加上服務角色。宿舍輔導員請到宿舍頁的輔導員工作台。
          </Body>
          <AIButton label="前往宿舍頁" variant="ghost" onPress={openDormitory} />
        </AICard>
      </AIDetailScreen>
    );
  }
  return (
    <AIDetailScreen title="設施與工單" onBack={onBack}>
      <ServiceTicketWorkspace
        key={JSON.stringify([auth.user?.uid, access.schoolId, access.kinds])}
        schoolId={access.schoolId}
        kinds={access.kinds}
        onOpenDormitory={openDormitory}
      />
    </AIDetailScreen>
  );
}

export default ServiceTicketsScreen;
