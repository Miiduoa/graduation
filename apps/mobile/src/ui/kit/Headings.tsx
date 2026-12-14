import React from 'react';
import { Text, View } from 'react-native';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type PageTitleProps = {
  /** Title 30/40 bold. No intro line below it (DEVELOPMENT.md). */
  title: string;
  /** One trailing control (e.g. a Ghost 「篩選」 icon button or a StatusPill). */
  trailing?: React.ReactNode;
  testID?: string;
};

/** In-content page title shown under the shared AppTopBar. */
export function PageTitle({ title, trailing, testID }: PageTitleProps) {
  useThemeVersion();
  return (
    <View
      testID={testID}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: kitSize.touch }}
    >
      <Text
        accessibilityRole="header"
        style={{ ...kitType.title, color: theme.colors.text, flex: 1 }}
      >
        {title}
      </Text>
      {trailing}
    </View>
  );
}

export type SectionHeadingProps = {
  /** Subheading 18/28. */
  title: string;
  /** Right-side text action (看全部, 新增, 行事曆…), 44px hit area. */
  actionLabel?: string;
  onAction?: () => void;
  /** Screen-reader label when the visible action word alone is ambiguous. */
  actionAccessibilityLabel?: string;
  /** Replaces the text action (e.g. month chevrons). */
  trailing?: React.ReactNode;
  testID?: string;
};

/** Section header with an optional right-side text action. */
export function SectionHeading({
  title,
  actionLabel,
  onAction,
  actionAccessibilityLabel,
  trailing,
  testID,
}: SectionHeadingProps) {
  useThemeVersion();
  return (
    <View
      testID={testID}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: kitSize.touch }}
    >
      <Text
        accessibilityRole="header"
        style={{ ...kitType.subheading, color: theme.colors.text, flex: 1 }}
      >
        {title}
      </Text>
      {trailing}
      {!trailing && actionLabel && onAction ? (
        <ActionPressable
          onPress={onAction}
          pressScale={1}
          accessibilityRole="button"
          accessibilityLabel={actionAccessibilityLabel ?? `${title}，${actionLabel}`}
          hitSlop={{ top: 4, bottom: 4 }}
          style={{
            minHeight: kitSize.touch,
            minWidth: kitSize.touch,
            justifyContent: 'center',
            alignItems: 'flex-end',
          }}
        >
          <Text style={{ ...kitType.small, fontWeight: '600', color: theme.colors.accent }}>
            {actionLabel}
          </Text>
        </ActionPressable>
      ) : null}
    </View>
  );
}
