/**
 * ServiceTile — 校園分頁（Figma M26）的服務方塊：白底、圓角 16、左上 26px 品牌色圖示，
 * 底列為名稱 16/24 與 16px 箭頭。只顯示名稱，條件放在 accessibilityHint。
 */
import React from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { kitSize, kitType } from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { useEffectiveFontScale } from '../../ui/useEffectiveFontScale';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export type ServiceTileProps = {
  name: string;
  icon: IconName;
  onPress: () => void;
  accessibilityHint?: string;
  testID?: string;
};

export function ServiceTile({ name, icon, onPress, accessibilityHint, testID }: ServiceTileProps) {
  useThemeVersion();
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={`開啟${name}`}
      accessibilityHint={accessibilityHint}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 96,
        padding: 16,
        justifyContent: 'space-between',
        gap: 12,
        borderRadius: kitSize.controlRadius,
        backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
      })}
    >
      <Ionicons name={icon} size={26} color={theme.colors.accent} accessible={false} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>{name}</Text>
        <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} accessible={false} />
      </View>
    </ActionPressable>
  );
}

/** 2 欄方塊；字級 ≥1.3 或寬度 <340 時改為單欄。 */
export function ServiceTileGrid({ children, testID }: { children: React.ReactNode; testID?: string }) {
  const { width } = useWindowDimensions();
  const fontScale = useEffectiveFontScale();
  const single = fontScale >= 1.3 || width < 340;
  const items = React.Children.toArray(children);
  const rows: React.ReactNode[][] = [];
  const perRow = single ? 1 : 2;
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow));
  return (
    <View testID={testID} style={{ gap: 12 }}>
      {rows.map((row, index) => (
        <View key={index} style={{ flexDirection: 'row', gap: 12 }}>
          {row}
          {row.length < perRow ? <View style={{ flex: 1 }} /> : null}
        </View>
      ))}
    </View>
  );
}
