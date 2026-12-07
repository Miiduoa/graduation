import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { httpsCallable } from 'firebase/functions';
import {
  assistantWritePermissionDeniedMessage,
  isAssistantWriteToolAllowed,
} from '@campus/shared/src/assistantPermissions';
import { getAuthInstance, getFunctionsInstance } from '../firebase';
import { safeNavigate } from '../utils/safeNavigate';
import { resolveDeprecatedRouteRedirect } from '../app/deprecatedRouteRedirect';
import { DORM_REPAIR_COPY, dormRepairAssistantStatusLabel } from '@campus/shared/src/dormitory';
import {
  describePickupNumber,
  describeTerminalOrderReceipt,
  formatShortOrderCode,
} from '@campus/shared/src/ordering/pickupNumber';
import {
  ORDER_NOT_SENT_TEXT,
  placedItems,
  resolveUnknownOrderOutcome,
  type PlacedOrder,
} from '../services/orderLookup';
import { loadAssistantWritePermissionsState } from '../services/assistantPermissions';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type IconName = keyof typeof Ionicons.glyphMap;

/** Every card reads its colours from the theme, so light and dark follow the app. */
function useStyles() {
  return useThemeStyleSheet(createStyles);
}

function PlacedOrderLines({ order }: { order: PlacedOrder }) {
  const styles = useStyles();
  const terminalText = describeTerminalOrderReceipt(order.status);
  const pickup = terminalText ? null : describePickupNumber(order);
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.resultOkText}>{formatShortOrderCode(order.orderId)}</Text>
      <Text style={[styles.resultOkText, { fontWeight: '700' }]}>
        {terminalText ?? pickup?.text}
      </Text>
      {pickup?.state === 'pending' && pickup.detail ? (
        <Text style={styles.resultOkText}>{pickup.detail}</Text>
      ) : null}
      {pickup?.state === 'pending' ? (
        <Text style={styles.resultOkText}>狀態：{pickup.label}</Text>
      ) : null}
    </View>
  );
}

export interface AgentCard {
  kind:
    | 'navigate'
    | 'assignment_list'
    | 'schedule_today'
    | 'grades_list'
    | 'announcements_list'
    | 'repair_submitted'
    | 'repair_list'
    | 'order_submitted'
    | 'tool_failed'
    | 'route_card'
    | 'poi_card'
    | 'menu_card'
    | 'cafeteria_list_card'
    | 'order_draft_card';
  payload: Record<string, any>;
}

export function AgentCardList({ cards }: { cards: AgentCard[] }) {
  const styles = useStyles();
  if (!cards || cards.length === 0) return null;
  return (
    <View style={styles.listWrapper}>
      {cards.map((card, i) => (
        <AgentCardItem key={`${card.kind}-${i}`} card={card} />
      ))}
    </View>
  );
}

function AgentCardItem({ card }: { card: AgentCard }) {
  switch (card.kind) {
    case 'navigate':
      return <NavigateCard payload={card.payload} />;
    case 'assignment_list':
      return <AssignmentListCard payload={card.payload} />;
    case 'schedule_today':
      return <ScheduleTodayCard payload={card.payload} />;
    case 'grades_list':
      return <GradesListCard payload={card.payload} />;
    case 'announcements_list':
      return <AnnouncementsCard payload={card.payload} />;
    case 'repair_submitted':
      return <RepairSubmittedCard payload={card.payload} />;
    case 'repair_list':
      return <RepairListCard payload={card.payload} />;
    case 'order_submitted':
      return <OrderSubmittedCard payload={card.payload} />;
    case 'tool_failed':
      return <ToolFailedCard payload={card.payload} />;
    case 'route_card':
      return <RouteCard payload={card.payload} />;
    case 'poi_card':
      return <PoiListCard payload={card.payload} />;
    case 'menu_card':
      return <MenuCard payload={card.payload} />;
    case 'cafeteria_list_card':
      return <CafeteriaListCard payload={card.payload} />;
    case 'order_draft_card':
      return <OrderDraftCard payload={card.payload} />;
    default:
      return null;
  }
}

// ───────────────────────────────────────────────
// Campus navigation and ordering
// ───────────────────────────────────────────────

function RouteCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const nav = useNavigation<any>();
  const from = payload.from || {};
  const to = payload.to || {};
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`在地圖開啟路線：${from.name || '起點'}到${to.name || '終點'}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={() =>
        nav.navigate('GoogleMapsLike', { fromPoiId: from.id, toPoiId: to.id, autoStart: true })
      }
    >
      <CardHeader
        icon="map-outline"
        title="校園路線"
        meta={`${payload.walkMinutes || 0} 分 · ${payload.distanceMeters || 0} m`}
      />
      <View style={styles.routeEndpoints}>
        <View style={styles.routeEpRow}>
          <View style={[styles.routeDot, styles.routeDotStart]} />
          <Text style={styles.routeEpText}>{from.name || '起點'}</Text>
        </View>
        <View style={styles.routeEpRow}>
          <View style={[styles.routeDot, styles.routeDotEnd]} />
          <Text style={styles.routeEpText}>
            {to.name || '終點'}
            {to.floor ? `（${to.floor}）` : ''}
          </Text>
        </View>
      </View>
      {steps.slice(0, 3).map((s: any, i: number) => (
        <Text key={i} style={styles.routeStep}>
          {i + 1}. {s.instruction}
        </Text>
      ))}
      <View style={styles.linkRow}>
        <Text style={styles.linkText}>在地圖開啟路線</Text>
        <Ionicons name="chevron-forward" size={16} color={theme.colors.accent} />
      </View>
    </Pressable>
  );
}

function PoiListCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const pois: any[] = payload.pois || [];
  const nav = useNavigation<any>();
  return (
    <View style={styles.card}>
      <CardHeader icon="location-outline" title={`找到 ${pois.length} 個地點`} />
      <View style={styles.rows}>
        {pois.slice(0, 4).map((p, i) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={`在地圖查看${p.name}`}
            style={({ pressed }) => [
              styles.ruledRow,
              i === 0 && styles.ruledRowFirst,
              styles.tapRow,
              pressed && styles.pressed,
            ]}
            onPress={() => nav.navigate('GoogleMapsLike', { focusPoiId: p.id })}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>
                {p.name}
                {p.code ? `（${p.code}）` : ''}
              </Text>
              <Text style={styles.rowMeta}>
                {p.floor || ''} {p.openTime && p.closeTime ? `· ${p.openTime}–${p.closeTime}` : ''}
                {p.openNow === true ? ' · 營業中' : p.openNow === false ? ' · 未營業' : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function CafeteriaListCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const cafs: any[] = payload.cafeterias || [];
  return (
    <View style={styles.card}>
      <CardHeader icon="restaurant-outline" title={`校園餐廳（${cafs.length}）`} />
      <View style={styles.rows}>
        {cafs.map((c, i) => (
          <View key={c.id} style={[styles.ruledRow, i === 0 && styles.ruledRowFirst]}>
            <Text style={styles.rowTitle}>{c.name}</Text>
            <Text style={styles.rowMeta}>
              {c.openTime && c.closeTime ? `${c.openTime}–${c.closeTime}` : ''}
              {c.seats ? ` · ${c.seats} 座` : ''}
              {c.openNow === true ? ' · 營業中' : c.openNow === false ? ' · 未營業' : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function MenuCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const items: any[] = payload.items || [];
  return (
    <View style={styles.card}>
      <CardHeader
        icon="reader-outline"
        title={`${payload.cafeteriaName || '餐廳'} 菜單（${items.length}）`}
      />
      <View style={styles.rows}>
        {items.slice(0, 6).map((it, i) => (
          <View
            key={it.menuItemId || it.id}
            style={[styles.menuRow, i === 0 && styles.ruledRowFirst]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{it.name}</Text>
              {it.description ? <Text style={styles.rowMeta}>{it.description}</Text> : null}
            </View>
            <Text style={styles.price}>${it.price}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const PAYMENT_OPTIONS = [
  { id: 'campus_card', label: '校園卡' },
  { id: 'tappay', label: 'TapPay\n尚未開放' },
  { id: 'linepay', label: 'LINE Pay\n尚未開放' },
];

function OrderDraftCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const [paymentMethod, setPaymentMethod] = useState<string>(
    payload.paymentMethod || 'campus_card',
  );
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    order?: PlacedOrder;
    message?: string;
    checking?: boolean;
    permissionDenied?: boolean;
  } | null>(null);
  const nav = useNavigation<any>();
  // 同一張草稿「再試一次」沿用同一個送出編號，伺服器不會建出第二筆
  const requestIdRef = useRef<string | null>(null);
  // 連點時第二下還沒等到畫面變灰就進來了，用 ref 擋住，同時只會有一個請求在路上
  const inFlightRef = useRef(false);
  const items: any[] = payload.items || [];

  const handleConfirm = async () => {
    if (paymentMethod === 'tappay' || paymentMethod === 'linepay') {
      Alert.alert(
        '金流尚未審核',
        `${paymentMethod === 'tappay' ? 'TapPay' : 'Line Pay'} sandbox 待商家審核中（本 demo 暫不串接金流）。請改用「校園卡 / 取餐付款」。`,
      );
      return;
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setResult(null);
    const schoolId = payload.confirmAction?.input?.schoolId || 'pu';
    try {
      // 助理來源確認卡：先查「餐廳下單」開關，不影響學餐頁一般下單。
      const uid = getAuthInstance().currentUser?.uid;
      if (!uid) {
        setResult({ ok: false, message: '請先登入後再確認下單。' });
        return;
      }
      const permissionState = await loadAssistantWritePermissionsState(uid);
      if (!isAssistantWriteToolAllowed(permissionState.permissions, 'createOrder')) {
        setResult({
          ok: false,
          message: assistantWritePermissionDeniedMessage('createOrder'),
          permissionDenied: true,
        });
        return;
      }
      requestIdRef.current ??=
        typeof globalThis.crypto?.randomUUID === 'function'
          ? `app-${globalThis.crypto.randomUUID()}`
          : `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      const requestId = requestIdRef.current;
      const callable = httpsCallable(getFunctionsInstance(), 'createOrder');
      const res = await callable({
        requestId,
        schoolId,
        cafeteriaId: payload.cafeteriaId,
        items: items.map((it) => ({
          menuItemId: it.menuItemId,
          name: it.name,
          price: it.price,
          quantity: it.quantity,
          note: it.note,
        })),
        pickupTime: payload.pickupTime,
        paymentMethod,
        note: payload.note,
        source: 'ai_agent',
      });
      const data = (res.data as any) || {};
      if (data.success && data.orderId) {
        setResult({
          ok: true,
          order: {
            orderId: data.orderId,
            queueNumber: data.queueNumber,
            createdAt: data.createdAt,
            status: data.status,
            items: placedItems(data.items),
          },
        });
      } else {
        setResult({ ok: false, message: ORDER_NOT_SENT_TEXT });
      }
    } catch (e: any) {
      // 伺服器明確說不成立（菜單或金額變了、還不能線上點餐）才照實轉述並換新編號
      if (e?.details?.orderOutcome === 'not_created') {
        requestIdRef.current = null;
        setResult({ ok: false, message: e?.message || ORDER_NOT_SENT_TEXT });
      } else {
        // 結果不明：先用同一個編號查一次，查到就顯示那張單；確定沒有才請學生再試；查不出結果就請學生看我的訂單
        const requestId = requestIdRef.current;
        if (!requestId) {
          setResult({ ok: false, message: ORDER_NOT_SENT_TEXT });
          return;
        }
        const outcome = await resolveUnknownOrderOutcome(schoolId, requestId);
        setResult(
          outcome.kind === 'found'
            ? { ok: true, order: outcome.order }
            : { ok: false, message: outcome.message, checking: outcome.kind === 'checking' },
        );
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const paymentLocked = submitting || Boolean(result?.ok);
  return (
    <View style={styles.card}>
      <CardHeader icon="receipt-outline" title={`${payload.cafeteriaName || ''} 訂單草稿`} />
      {items.map((it: any, i: number) => (
        <View key={i} style={[styles.menuRow, i === 0 && styles.ruledRowFirst]}>
          <Text style={[styles.rowTitle, { flex: 1 }]}>
            {it.name} × {it.quantity}
          </Text>
          <Text style={styles.price}>${it.price * it.quantity}</Text>
        </View>
      ))}
      <View style={styles.totals}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>小計</Text>
          <Text style={styles.totalValue}>${payload.subtotal || 0}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>稅 (5%)</Text>
          <Text style={styles.totalValue}>${payload.tax || 0}</Text>
        </View>
        <View style={[styles.totalRow, { marginTop: 4 }]}>
          <Text style={styles.totalLabelBold}>總計</Text>
          <Text style={styles.totalValueBold}>${payload.total || 0}</Text>
        </View>
      </View>
      <Text style={styles.fieldLabel}>付款方式</Text>
      <View style={styles.paymentRow} accessibilityRole="radiogroup">
        {PAYMENT_OPTIONS.map((opt) => {
          const selected = paymentMethod === opt.id;
          return (
            <Pressable
              key={opt.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, disabled: paymentLocked }}
              accessibilityLabel={opt.label.replace(/\n/g, ' ')}
              style={({ pressed }) => [
                styles.payChip,
                selected && styles.payChipSel,
                pressed && styles.pressed,
              ]}
              onPress={() => setPaymentMethod(opt.id)}
              disabled={paymentLocked}
            >
              <Text style={[styles.payChipText, selected && styles.payChipTextSel]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {result ? (
        <View
          accessibilityRole={result.ok ? undefined : 'alert'}
          style={[styles.resultBox, result.ok ? styles.resultOk : styles.resultErr]}
        >
          {result.ok && result.order ? (
            <>
              <Text style={[styles.resultOkText, { fontWeight: '700' }]}>
                {describeTerminalOrderReceipt(result.order.status) ? '訂單紀錄' : '下單成功'}
              </Text>
              <PlacedOrderLines order={result.order} />
            </>
          ) : (
            <Text style={styles.resultErrText}>{result.message}</Text>
          )}
        </View>
      ) : null}
      {result?.ok ? (
        <CardButton label="我的訂單" onPress={() => safeNavigate(nav, 'StudentOrders')} />
      ) : result?.permissionDenied ? (
        <CardButton label="前往設定" onPress={() => safeNavigate(nav, 'AssistantPermissions')} />
      ) : result && !result.ok && result.checking ? (
        <CardButton label="我的訂單" onPress={() => safeNavigate(nav, 'StudentOrders')} />
      ) : result ? (
        <CardButton label="再試一次" primary busy={submitting} onPress={handleConfirm} />
      ) : (
        <CardButton label="確認下單" primary busy={submitting} onPress={handleConfirm} />
      )}
    </View>
  );
}

function NavigateCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const nav = useNavigation<any>();
  const redirect = resolveDeprecatedRouteRedirect(payload.screen);
  const screenLabel =
    redirect?.screen === 'Dormitory'
      ? '宿舍服務'
      : String(payload.screen || '')
          .replace('Screen', '')
          .replace(/([A-Z])/g, ' $1')
          .trim();
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, styles.navigateCard, pressed && styles.pressed]}
      onPress={() => {
        if (redirect) {
          safeNavigate(
            nav,
            redirect.screen,
            redirect.screen === 'Dormitory' ? undefined : payload.params || {},
          );
          return;
        }
        nav.navigate(payload.screen, payload.params || {});
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>前往{screenLabel}</Text>
        {payload.reason ? <Text style={styles.rowMeta}>{payload.reason}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.colors.muted} />
    </Pressable>
  );
}

function AssignmentListCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const items: any[] = payload.items || [];
  return (
    <View style={styles.card}>
      <CardHeader
        icon="clipboard-outline"
        title={`待繳作業（${payload.count ?? items.length} 筆）`}
      />
      {items.length === 0 ? (
        <Text style={styles.emptyText}>目前沒有待繳作業，繼續加油！</Text>
      ) : (
        <View style={styles.rows}>
          {items.slice(0, 6).map((it, i) => (
            <View key={i} style={[styles.ruledRow, i === 0 && styles.ruledRowFirst]}>
              <Text style={styles.rowTitle}>{it.title || '未知作業'}</Text>
              <Text style={styles.rowMeta}>
                截止：{it.dueAt ? it.dueAt.slice(0, 10) : '未知'}
                {it.courseName ? ` ${it.courseName}` : ''}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const WEEKDAY_ZH = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
const PERIOD_TIME: Record<number, string> = {
  1: '08:10',
  2: '09:10',
  3: '10:10',
  4: '11:10',
  5: '13:10',
  6: '14:10',
  7: '15:10',
  8: '16:10',
  9: '17:10',
  10: '18:05',
  11: '19:00',
  12: '19:55',
  13: '20:50',
};

function ScheduleTodayCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const courses: any[] = payload.courses || [];
  const today = (new Date().getDay() + 6) % 7;
  const wd = WEEKDAY_ZH[payload.weekday ?? today] ?? '今天';

  return (
    <View style={styles.card}>
      <CardHeader icon="calendar-outline" title={`${wd}課表`} />
      {courses.length === 0 ? (
        <Text style={styles.emptyText}>今天沒有排課，好好休息！</Text>
      ) : (
        <View style={styles.rows}>
          {courses.map((c, i) => {
            // PERIOD_TIME holds when a period starts, so the second line names the
            // periods instead of passing the last one's start off as the end.
            const startTime = PERIOD_TIME[c.periodStart];
            const periods =
              c.periodStart == null
                ? '節次未填'
                : c.periodEnd != null && c.periodEnd !== c.periodStart
                  ? `第 ${c.periodStart}–${c.periodEnd} 節`
                  : `第 ${c.periodStart} 節`;
            return (
              <View key={i} style={[styles.scheduleRow, i === 0 && styles.ruledRowFirst]}>
                <View style={styles.scheduleTime}>
                  <Text style={styles.scheduleTimeText}>{startTime ?? periods}</Text>
                  {startTime ? <Text style={styles.scheduleTimeEnd}>{periods}</Text> : null}
                </View>
                <View style={styles.scheduleCourse}>
                  <Text style={styles.rowTitle}>{c.courseName || '課程'}</Text>
                  {c.room ? <Text style={styles.rowMeta}>{c.room}</Text> : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function GradesListCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const items: any[] = payload.items || [];
  return (
    <View style={styles.card}>
      <CardHeader icon="school-outline" title={`成績（${payload.count ?? items.length} 筆）`} />
      {items.length === 0 ? (
        <Text style={styles.emptyText}>目前查無成績資料。</Text>
      ) : (
        <View style={styles.rows}>
          {items.slice(0, 8).map((it, i) => {
            const score = it.score ?? it.grade ?? '未登錄';
            const name = it.courseName || it.name || '課程';
            const isPassing = typeof score === 'number' ? score >= 60 : null;
            return (
              <View key={i} style={[styles.menuRow, i === 0 && styles.ruledRowFirst]}>
                <Text style={[styles.rowTitle, { flex: 1, marginRight: 8 }]} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={[styles.score, isPassing === false && styles.scoreFail]}>{score}</Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function AnnouncementsCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const items: any[] = payload.items || [];
  return (
    <View style={styles.card}>
      <CardHeader
        icon="megaphone-outline"
        title={`最新公告（${payload.count ?? items.length} 則）`}
      />
      {items.length === 0 ? (
        <Text style={styles.emptyText}>目前沒有最新公告。</Text>
      ) : (
        <View style={styles.rows}>
          {items.slice(0, 5).map((it, i) => (
            <View key={i} style={[styles.ruledRow, i === 0 && styles.ruledRowFirst]}>
              <Text style={styles.rowTitle}>{it.title || '公告'}</Text>
              {it.publishedAt ? (
                <Text style={styles.rowMeta}>{String(it.publishedAt).slice(0, 10)}</Text>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function RepairSubmittedCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const nav = useNavigation<any>();
  return (
    <View style={styles.card}>
      <CardHeader
        icon="checkmark-circle-outline"
        tone="success"
        title={DORM_REPAIR_COPY.assistantCardTitle}
      />
      <InfoRow label="地點" value={payload.location || payload.dormitory || '—'} />
      <InfoRow label="類別" value={payload.category || '—'} />
      <Text style={styles.emptyText}>{DORM_REPAIR_COPY.assistantSavedMemo}</Text>
      <CardButton label="開啟宿舍服務" onPress={() => safeNavigate(nav, 'Dormitory')} />
    </View>
  );
}

function RepairListCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const items: any[] = payload.items || [];
  return (
    <View style={styles.card}>
      <CardHeader
        icon="construct-outline"
        title={`${DORM_REPAIR_COPY.assistantListTitle}（${payload.count ?? items.length} 筆）`}
      />
      {items.length === 0 ? (
        <Text style={styles.emptyText}>{DORM_REPAIR_COPY.assistantListEmpty}</Text>
      ) : (
        <View style={styles.rows}>
          {items.slice(0, 5).map((it, i) => (
            <View key={i} style={[styles.ruledRow, i === 0 && styles.ruledRowFirst]}>
              <Text style={styles.rowTitle}>{it.category || '報修'}</Text>
              <Text style={styles.rowMeta}>
                {dormRepairAssistantStatusLabel(it.status)}
                {it.dormitory ? ` ${it.dormitory}` : ''}
                {it.room ? ` ${it.room}` : ''}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function OrderSubmittedCard({ payload }: { payload: any }) {
  const styles = useStyles();
  const nav = useNavigation<any>();
  return (
    <View style={styles.card}>
      <CardHeader
        icon="checkmark-circle-outline"
        tone="success"
        title={describeTerminalOrderReceipt(payload.status) ? '訂單紀錄' : '下單成功'}
      />
      <InfoRow label="餐廳" value={payload.cafeteria || payload.restaurantId || '—'} />
      <InfoRow label="金額" value={payload.total ? `NT$${payload.total}` : '—'} />
      {payload.orderId ? (
        <PlacedOrderLines
          order={{
            orderId: String(payload.orderId),
            queueNumber: payload.queueNumber,
            createdAt: payload.createdAt,
            status: payload.status,
            items: placedItems(payload.items),
          }}
        />
      ) : null}
      <CardButton label="查看我的訂單" onPress={() => safeNavigate(nav, 'StudentOrders')} />
    </View>
  );
}

function ToolFailedCard({ payload }: { payload: any }) {
  const styles = useStyles();
  return (
    <View style={styles.card} accessibilityRole="alert">
      <CardHeader icon="alert-circle-outline" tone="danger" title="操作失敗" />
      <Text style={styles.errorMessage}>
        {payload.errorMessage || '發生未知錯誤，請稍後再試。'}
      </Text>
      {payload.suggestion ? <Text style={styles.rowMeta}>{payload.suggestion}</Text> : null}
    </View>
  );
}

function CardHeader({
  icon,
  title,
  meta,
  tone,
}: {
  icon: IconName;
  title: string;
  meta?: string;
  tone?: 'success' | 'danger';
}) {
  const styles = useStyles();
  const color =
    tone === 'success'
      ? theme.colors.success
      : tone === 'danger'
        ? theme.colors.danger
        : theme.colors.muted;
  return (
    <View style={styles.cardHeader}>
      <Ionicons name={icon} size={17} color={color} />
      <Text style={styles.cardHeaderTitle}>{title}</Text>
      {meta ? <Text style={styles.cardHeaderMeta}>{meta}</Text> : null}
    </View>
  );
}

/** One filled button per card at most: the step that commits. Everything else is outlined. */
function CardButton({
  label,
  onPress,
  primary = false,
  busy = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.buttonPrimary,
        busy && styles.buttonBusy,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? theme.colors.onAccent : theme.colors.accent} />
      ) : (
        <Text style={[styles.buttonText, primary && styles.buttonPrimaryText]}>{label}</Text>
      )}
    </Pressable>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}：</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    listWrapper: { gap: 8, marginTop: 4 },

    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.lg,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    pressed: { opacity: 0.85 },

    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
    cardHeaderTitle: {
      flex: 1,
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '700',
      color: theme.colors.text,
    },
    cardHeaderMeta: {
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },

    navigateCard: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56 },

    // Rows are separated by a hairline, like lines on a planner page.
    ruledRow: {
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    ruledRowFirst: { borderTopWidth: 0 },
    // The last row brings its own padding, so the list gives some of it back to the card.
    rows: { marginBottom: -8 },
    tapRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
    menuRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    rowTitle: { fontSize: 14, lineHeight: 20, color: theme.colors.text, fontWeight: '600' },
    rowMeta: { marginTop: 2, fontSize: 13, lineHeight: 19, color: theme.colors.textSecondary },
    emptyText: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 21 },
    price: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },

    // Time rail: the time stands in its own column, a rule divides it from the class.
    scheduleRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    scheduleTime: { width: 76, justifyContent: 'center' },
    scheduleTimeText: {
      fontSize: 15,
      lineHeight: 21,
      color: theme.colors.text,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    scheduleTimeEnd: {
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    scheduleCourse: {
      flex: 1,
      paddingLeft: 12,
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.border,
      justifyContent: 'center',
    },

    score: {
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '700',
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    scoreFail: { color: theme.colors.danger },

    infoRow: { flexDirection: 'row', marginBottom: 6 },
    infoLabel: { width: 62, color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20 },
    infoValue: {
      flex: 1,
      color: theme.colors.text,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
    },

    button: {
      marginTop: 12,
      minHeight: 44,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    buttonPrimary: {
      minHeight: 48,
      borderColor: theme.colors.accent,
      backgroundColor: theme.colors.accent,
    },
    buttonBusy: { opacity: 0.7 },
    buttonText: { color: theme.colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
    buttonPrimaryText: { color: theme.colors.onAccent, fontSize: 15, fontWeight: '700' },

    errorMessage: { fontSize: 14, color: theme.colors.text, lineHeight: 21 },

    routeEndpoints: { paddingVertical: 6, gap: 6 },
    routeEpRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    routeDot: { width: 8, height: 8, borderRadius: 4 },
    routeDotStart: { backgroundColor: theme.colors.accent },
    routeDotEnd: { backgroundColor: theme.colors.danger },
    routeEpText: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.colors.text },
    routeStep: { fontSize: 13, lineHeight: 19, color: theme.colors.textSecondary, marginTop: 2 },
    linkRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 10, minHeight: 24 },
    linkText: { color: theme.colors.accent, fontWeight: '600', fontSize: 14, lineHeight: 20 },

    totals: {
      marginTop: 4,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
    totalLabel: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
    totalValue: {
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    totalLabelBold: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: theme.colors.text },
    totalValueBold: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    fieldLabel: {
      marginTop: 12,
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
      fontWeight: '600',
    },
    paymentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
    payChip: {
      minHeight: 44,
      justifyContent: 'center',
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: theme.radius.md,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    payChipSel: { backgroundColor: theme.colors.accentSoft, borderColor: theme.colors.accent },
    payChipText: { color: theme.colors.text, fontSize: 13, lineHeight: 18, textAlign: 'center' },
    payChipTextSel: { color: theme.colors.accent, fontWeight: '700' },
    resultBox: { marginTop: 12, padding: 12, borderRadius: theme.radius.md },
    resultOk: { backgroundColor: theme.colors.successSoft },
    resultErr: { backgroundColor: theme.colors.dangerSoft },
    resultOkText: { color: theme.colors.text, fontSize: 14, lineHeight: 20 },
    resultErrText: { color: theme.colors.text, fontSize: 14, lineHeight: 20 },
  });
