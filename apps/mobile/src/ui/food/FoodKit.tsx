import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { StatusPill, type StatusPillTone } from '../kit/StatusPill';
import { SummaryRow, type SummaryRowProps } from '../kit/Summary';
import { kitSize, kitType } from '../kit/tokens';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/**
 * g09 food building blocks (附近餐廳 / 訂單進度 / 取餐憑證). Composed from the kit;
 * colours only from theme.colors so light and dark both work.
 */

export type RestaurantCardProps = {
  name: string;
  /** Place line (zone / location). Omitted when empty — never a walking time. */
  place?: string;
  /** Pickup window 「HH:mm–HH:mm」 when the data has one. */
  window?: string;
  /** Status pill when there is no window (暫停接單 / 休息中 / 僅供瀏覽). */
  status?: { label: string; tone: StatusPillTone };
  /** Review badge (示範 / 未核實) — a status, shown as a pill. */
  badge?: string;
  icon?: IconName;
  onPress?: () => void;
  testID?: string;
};

/** 160px restaurant card: soft identity band, then a window or status band with a chevron. */
export function RestaurantCard({
  name,
  place,
  window,
  status,
  badge,
  icon = 'restaurant-outline',
  onPress,
  testID,
}: RestaurantCardProps) {
  useThemeVersion();
  const c = theme.colors;
  const label = [name, place, window ?? status?.label, badge].filter(Boolean).join('，');
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? 0.92 : 1 },
      ]}
    >
      <View style={[styles.top, { backgroundColor: c.accentSoft }]}>
        <View style={[styles.icon, { backgroundColor: c.surface }]} importantForAccessibility="no">
          <Ionicons name={icon} size={24} color={c.accent} />
        </View>
        <View style={styles.identity}>
          <Text numberOfLines={2} style={[kitType.subheading, { color: c.text }]}>
            {name}
          </Text>
          {place ? (
            <Text numberOfLines={1} style={[kitType.small, { color: c.textSecondary }]}>
              {place}
            </Text>
          ) : null}
        </View>
        {badge ? <StatusPill label={badge} tone="neutral" icon={null} /> : null}
      </View>
      <View style={[styles.bottom, { borderTopColor: c.border }]}>
        {window ? (
          <Text style={[kitType.small, { color: c.text, fontVariant: ['tabular-nums'] }]}>
            {window}
          </Text>
        ) : status ? (
          <StatusPill label={status.label} tone={status.tone} icon={null} />
        ) : (
          <View />
        )}
        <Ionicons name="chevron-forward" size={20} color={c.muted} />
      </View>
    </Pressable>
  );
}

export type OrderStep = {
  label: string;
  icon: IconName;
  state: 'done' | 'current' | 'pending';
  /** Only when the data has a timestamp — never invented. */
  time?: string;
};

/** Vertical 3-step progress: 44px marker, label 16/24, time 14/22 on the right. */
export function OrderProgressSteps({ steps, testID }: { steps: OrderStep[]; testID?: string }) {
  useThemeVersion();
  const c = theme.colors;
  return (
    <View
      testID={testID}
      style={[styles.panel, { backgroundColor: c.surface, borderColor: c.border }]}
    >
      {steps.map((step) => {
        const reached = step.state !== 'pending';
        return (
          <View
            key={step.label}
            accessible
            accessibilityLabel={`${step.label}，${
              step.state === 'done' ? '已完成' : step.state === 'current' ? '進行中' : '尚未開始'
            }${step.time ? `，${step.time}` : ''}`}
            style={styles.step}
          >
            <View
              style={[
                styles.marker,
                {
                  backgroundColor:
                    step.state === 'current' ? c.accent : reached ? c.accentSoft : c.surface2,
                },
              ]}
            >
              <Ionicons
                name={step.icon}
                size={22}
                color={step.state === 'current' ? c.onAccent : reached ? c.accent : c.muted}
              />
            </View>
            <Text
              style={[
                kitType.label,
                styles.stepLabel,
                { color: reached ? c.text : c.textSecondary },
              ]}
            >
              {step.label}
            </Text>
            {step.time ? (
              <Text style={[kitType.small, { color: c.textSecondary }]}>{step.time}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** Selectable 30px pill chips for pickup times (wraps). */
export function TimeSlotChips({
  slots,
  selected,
  onSelect,
  disabled,
  testID,
}: {
  slots: { id: string; label: string; accessibilityLabel?: string }[];
  selected?: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  testID?: string;
}) {
  useThemeVersion();
  const c = theme.colors;
  return (
    <View testID={testID} style={styles.chips} accessibilityRole="radiogroup">
      {slots.map((slot) => {
        const on = slot.id === selected;
        return (
          <Pressable
            key={slot.id}
            testID={testID ? `${testID}-${slot.id}` : undefined}
            accessibilityRole="radio"
            accessibilityLabel={slot.accessibilityLabel ?? slot.label}
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            hitSlop={7}
            onPress={() => onSelect(slot.id)}
            style={[
              styles.chip,
              {
                backgroundColor: on ? c.accent : c.surface,
                borderColor: on ? c.accent : c.border,
                opacity: disabled ? 0.5 : 1,
              },
            ]}
          >
            <Text
              style={[
                kitType.small,
                { color: on ? c.onAccent : c.text, fontVariant: ['tabular-nums'] },
              ]}
            >
              {slot.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export type PickupTicketCardProps = {
  status: { label: string; tone: StatusPillTone };
  store: string;
  /** Pickup display code / queue number, shown 30/40 bold. */
  code?: string;
  codeLabel?: string;
  time?: string;
  rows?: readonly SummaryRowProps[];
  orderLine?: string;
  /** QR slot or the text-token fallback. */
  children?: React.ReactNode;
  testID?: string;
};

/** Centered pickup ticket: status, store, large code, time, summary rows, order id. */
export function PickupTicketCard({
  status,
  store,
  code,
  codeLabel = '取餐號碼',
  time,
  rows,
  orderLine,
  children,
  testID,
}: PickupTicketCardProps) {
  useThemeVersion();
  const c = theme.colors;
  return (
    <View
      testID={testID}
      style={[styles.panel, styles.ticket, { backgroundColor: c.surface, borderColor: c.border }]}
    >
      <StatusPill label={status.label} tone={status.tone} />
      <Text accessibilityRole="header" style={[kitType.subheading, { color: c.text }]}>
        {store}
      </Text>
      {code ? (
        <Text
          accessibilityLabel={`${codeLabel} ${code}`}
          selectable
          style={[kitType.title, { color: c.text, fontVariant: ['tabular-nums'] }]}
        >
          {code}
        </Text>
      ) : null}
      {time ? <Text style={[kitType.label, { color: c.text }]}>{time}</Text> : null}
      {children}
      {rows?.length ? (
        <View style={styles.ticketRows}>
          {rows.map((row) => (
            <SummaryRow key={row.label} {...row} />
          ))}
        </View>
      ) : null}
      {orderLine ? (
        <Text selectable style={[kitType.small, { color: c.textSecondary }]}>
          {orderLine}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: kitSize.cardRadius,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    minHeight: 160,
  },
  top: {
    minHeight: 106,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  bottom: {
    minHeight: 54,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  panel: {
    borderRadius: kitSize.cardRadius,
    borderWidth: StyleSheet.hairlineWidth,
    padding: kitSize.cardPadding,
    gap: 16,
  },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  marker: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  stepLabel: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: kitSize.pill,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: kitSize.pill / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ticket: { alignItems: 'center', gap: 12 },
  ticketRows: { alignSelf: 'stretch', gap: 8 },
});
