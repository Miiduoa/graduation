/**
 * 交流 (g10) building blocks composed from the interface kit:
 * AvatarInitial, PostCard, ConversationCard, ActionSheet.
 *
 * Colours come from theme.colors only, so light and dark both work.
 * No captions: secondary text is a timestamp, a place or an error.
 */
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { ActionButton, StatusPill, kitSize, kitType } from '../kit';

/** First visible character of a display name; anonymous posts pass their alias. */
export function initialOf(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '·';
  return Array.from(trimmed)[0]!.toUpperCase();
}

export function AvatarInitial({ name, size = 40 }: { name: string; size?: 36 | 40 | 44 | 48 }) {
  useThemeVersion();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: theme.colors.accentSoft,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text maxFontSizeMultiplier={1.2} style={{ ...kitType.label, color: theme.colors.accent }}>
        {initialOf(name)}
      </Text>
    </View>
  );
}

export type PostCardProps = {
  author: string;
  time: string;
  title: string;
  body?: string;
  /** Reply count from the post; 0 shows 回覆. */
  replies?: number;
  onOpen?: () => void;
  onReply?: () => void;
  onToggleSave?: () => void;
  saved?: boolean;
  saveBusy?: boolean;
  /** Hide 收藏 when bookmarks can't be written (signed out / demo). */
  canSave?: boolean;
  testID?: string;
};

/** Feed post (Figma M31): avatar 36 with name and time, title, two-line body, divider, N 則回覆 | 收藏. */
export function PostCard({
  author,
  time,
  title,
  body,
  replies = 0,
  onOpen,
  onReply,
  onToggleSave,
  saved = false,
  saveBusy = false,
  canSave = true,
  testID,
}: PostCardProps) {
  useThemeVersion();
  const c = theme.colors;
  const replyLabel = replies > 0 ? `${replies} 則回覆` : '回覆';
  const showSave = Boolean(onToggleSave && canSave);
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={`${title}，${author}，${time}`}
        accessibilityHint="開啟貼文"
        onPress={onOpen}
        pressScale={1}
        style={{ gap: 12 }}
      >
        <View style={styles.authorRow}>
          <AvatarInitial name={author} size={36} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ ...kitType.label, color: c.text }}>
              {author}
            </Text>
            {time ? <Text style={{ ...kitType.small, color: c.textSecondary }}>{time}</Text> : null}
          </View>
        </View>
        <View style={{ gap: 4 }}>
          <Text numberOfLines={2} style={{ ...kitType.label, color: c.text }}>
            {title}
          </Text>
          {body ? (
            <Text numberOfLines={2} style={{ ...kitType.body, color: c.text }}>
              {body}
            </Text>
          ) : null}
        </View>
      </ActionPressable>
      {onReply || showSave ? (
        <View style={[styles.footer, { borderTopColor: c.border }]}>
          {onReply ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={`${replyLabel}：${title}`}
              onPress={onReply}
              pressScale={1}
              style={styles.footerAction}
            >
              <Text style={{ ...kitType.small, fontWeight: '500', color: c.accent }}>{replyLabel}</Text>
            </ActionPressable>
          ) : (
            <View />
          )}
          {showSave ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={`${saved ? '取消收藏' : '收藏'}：${title}`}
              accessibilityState={{ selected: saved, busy: saveBusy, disabled: saveBusy }}
              disabled={saveBusy}
              onPress={onToggleSave}
              pressScale={1}
              style={[styles.footerAction, { opacity: saveBusy ? 0.6 : 1 }]}
            >
              <Text
                style={{
                  ...kitType.small,
                  fontWeight: saved ? '600' : '500',
                  color: saved ? c.accent : c.textSecondary,
                }}
              >
                {saved ? '已收藏' : '收藏'}
              </Text>
            </ActionPressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export type ConversationCardProps = {
  name: string;
  time: string;
  preview: string;
  unread?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
};

/** Conversation list card: avatar 48, name + time, one-line preview, 未讀 pill. */
export function ConversationCard({
  name,
  time,
  preview,
  unread = false,
  onPress,
  accessibilityLabel,
  testID,
}: ConversationCardProps) {
  useThemeVersion();
  const c = theme.colors;
  return (
    <ActionPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? `${name}${unread ? '，未讀' : ''}，${preview}`}
      onPress={onPress}
      pressScale={1}
      style={[styles.card, styles.convo, { backgroundColor: c.surface, borderColor: c.border }]}
    >
      <AvatarInitial name={name} size={48} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={styles.authorRow}>
          <Text numberOfLines={1} style={{ ...kitType.label, color: c.text, flex: 1 }}>
            {name}
          </Text>
          {time ? <Text style={{ ...kitType.small, color: c.textSecondary }}>{time}</Text> : null}
        </View>
        <Text numberOfLines={1} style={{ ...kitType.small, color: unread ? c.text : c.textSecondary }}>
          {preview}
        </Text>
        {unread ? (
          <View style={{ flexDirection: 'row' }}>
            <StatusPill label="未讀" tone="brand" icon={null} />
          </View>
        ) : null}
      </View>
    </ActionPressable>
  );
}

export type ActionSheetItem = {
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
};

export type ActionSheetProps = {
  visible: boolean;
  title: string;
  items: readonly ActionSheetItem[];
  /** Label of the closing button, e.g. 「返回貼文」「返回對話」. */
  cancelLabel: string;
  onClose: () => void;
  children?: React.ReactNode;
  testID?: string;
};

/** Bottom sheet with text actions (replaces Alert.alert option lists). */
export function ActionSheet({
  visible,
  title,
  items,
  cancelLabel,
  onClose,
  children,
  testID,
}: ActionSheetProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const c = theme.colors;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]}
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          style={{
            backgroundColor: c.bg,
            borderTopLeftRadius: kitSize.cardRadius,
            borderTopRightRadius: kitSize.cardRadius,
            padding: kitSize.cardPadding,
            paddingBottom: kitSize.cardPadding + insets.bottom,
            gap: 12,
          }}
        >
          <Text accessibilityRole="header" style={{ ...kitType.subheading, color: c.text }}>
            {title}
          </Text>
          {children}
          {items.map((item) => (
            <ActionButton
              key={item.label}
              label={item.label}
              variant={item.danger ? 'danger' : 'ghost'}
              disabled={item.disabled}
              onPress={item.onPress}
            />
          ))}
          <ActionButton label={cancelLabel} variant="secondary" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

/** 剛剛 / N 分鐘前 / N 小時前 within a day, otherwise formatPostTime. */
export function formatPostAge(value: unknown, now: number = Date.now()): string {
  const d = toDateLoose(value);
  if (!d) return '';
  const diff = now - d.getTime();
  if (diff < 0) return formatPostTime(d, true);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  return formatPostTime(d);
}

/** 12/11 10:20 style, or HH:mm for today. */
export function formatPostTime(value: unknown, full = false): string {
  const d = toDateLoose(value);
  if (!d) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const now = new Date();
  if (!full && d.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function toDateLoose(value: unknown): Date | null {
  if (!value) return null;
  const v = value as { toDate?: () => Date; seconds?: number };
  const d =
    typeof v.toDate === 'function'
      ? v.toDate()
      : typeof v.seconds === 'number'
        ? new Date(v.seconds * 1000)
        : value instanceof Date
          ? value
          : new Date(value as string | number);
  return Number.isFinite(d.getTime()) ? d : null;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: kitSize.cardRadius,
    borderWidth: StyleSheet.hairlineWidth,
    padding: kitSize.cardPadding,
    gap: 16,
  },
  convo: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 16 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 4,
    marginTop: -4,
  },
  footerAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
});
