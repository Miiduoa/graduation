import React from 'react';
import { Text, View } from 'react-native';
import { useHaptics } from '../haptics';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type SegmentedTab<Id extends string> = {
  id: Id;
  label: string;
  /** Optional count shown only while it is real (e.g. unread); screen readers hear it. */
  badge?: number;
  /** Spoken unit after the badge count, e.g. 「則未讀」; defaults to 「項」. */
  badgeUnit?: string;
  disabled?: boolean;
};

export type SegmentedTabsProps<Id extends string> = {
  tabs: readonly SegmentedTab<Id>[];
  /** `undefined` when the page shows a view that no segment stands for, so every segment can be pressed. */
  selected: Id | undefined;
  onSelect: (id: Id) => void;
  /** Accessible name of the tab list, e.g. 「作業狀態」. */
  accessibilityLabel?: string;
  testID?: string;
};

/**
 * Segmented tabs: 52px soft track, 2–6 equal 44px segments,
 * selected segment on surface with brand text. Selection haptic only on change.
 */
export function SegmentedTabs<Id extends string>({
  tabs,
  selected,
  onSelect,
  accessibilityLabel,
  testID,
}: SegmentedTabsProps<Id>) {
  useThemeVersion();
  const haptics = useHaptics();
  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={{
        minHeight: kitSize.segmentTrack,
        flexDirection: 'row',
        padding: 4,
        gap: 4,
        borderRadius: kitSize.controlRadius,
        backgroundColor: theme.colors.surface2,
      }}
    >
      {tabs.map((tab) => {
        const isSelected = tab.id === selected;
        const label = tab.badge ? `${tab.label}，${tab.badge} ${tab.badgeUnit ?? '項'}` : tab.label;
        return (
          <ActionPressable
            key={tab.id}
            testID={testID ? `${testID}-${tab.id}` : undefined}
            disabled={tab.disabled}
            pressScale={1}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: isSelected, disabled: !!tab.disabled }}
            onPress={() => {
              if (isSelected) return;
              haptics.selection();
              onSelect(tab.id);
            }}
            style={{
              flex: 1,
              minHeight: kitSize.segment,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingHorizontal: 8,
              borderRadius: 12,
              backgroundColor: isSelected ? theme.colors.surface : 'transparent',
              opacity: tab.disabled ? 0.5 : 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                ...kitType.label,
                fontWeight: isSelected ? '600' : '500',
                color: isSelected ? theme.colors.accent : theme.colors.textSecondary,
              }}
            >
              {tab.label}
            </Text>
            {tab.badge ? (
              <View
                accessible={false}
                style={{
                  minWidth: 20,
                  paddingHorizontal: 6,
                  borderRadius: theme.radius.full,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Text
                  style={{ ...kitType.tiny, color: theme.colors.onAccent, textAlign: 'center' }}
                >
                  {tab.badge > 99 ? '99+' : tab.badge}
                </Text>
              </View>
            ) : null}
          </ActionPressable>
        );
      })}
    </View>
  );
}
