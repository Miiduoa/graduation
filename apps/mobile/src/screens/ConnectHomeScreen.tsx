import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SectionSwitcher } from '../components/SectionSwitcher';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { openPublicSocial, PublicSocialFeed } from './social/PublicSocialFeed';
import { HomeFeedScreen } from './social/HomeFeedScreen';

const audiences = ['校園', '跨校', '追蹤'] as const;

export function ConnectHomeScreen({ navigation }: ServiceScreenProps) {
  const [audience, setAudience] = useState<(typeof audiences)[number]>('校園');
  const s = useThemeStyleSheet(createStyles);
  const crossCampus = audience === '跨校';
  const publish = crossCampus ? '跨校發表（網頁）' : '發表';
  const header = (
    <View style={s.header}>
      <View style={s.row}>
        <Text testID="connect-home" accessibilityRole="header" style={s.title}>
          交流
        </Text>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel={crossCampus ? '跨校看板（網頁）' : '看板、即時動態與收藏'}
          onPress={
            crossCampus ? openPublicSocial : () => safeNavigate(navigation, 'CampusSocialScreen')
          }
          style={s.more}
        >
          <Text style={s.link}>{crossCampus ? '跨校看板（網頁）' : '更多動態'}</Text>
        </ActionPressable>
      </View>
      <View style={s.row}>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel={publish}
          onPress={crossCampus ? openPublicSocial : () => safeNavigate(navigation, 'PostCompose')}
          style={({ pressed }) => [s.action, s.primary, pressed && s.pressed]}
        >
          <Text style={s.buttonLabel}>{publish}</Text>
        </ActionPressable>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="訊息"
          onPress={() => safeNavigate(navigation, 'Inbox')}
          style={({ pressed }) => [s.action, pressed && s.pressed]}
        >
          <Text style={s.link}>訊息</Text>
        </ActionPressable>
      </View>
      <SectionSwitcher
        label="交流範圍"
        items={audiences}
        selected={audience}
        onSelect={setAudience}
      />
    </View>
  );
  // Campus posts and subscriptions are school-scoped. Never fetch another school's private feed.
  return (
    <View style={s.page}>
      {audience === '跨校' ? (
        <ScrollView>
          {header}
          <PublicSocialFeed onCampus={() => setAudience('校園')} />
        </ScrollView>
      ) : (
        <HomeFeedScreen landing={{ filter: audience === '追蹤' ? 'following' : 'all', header }} />
      )}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    header: { gap: 16, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    title: { flex: 1, color: theme.colors.text, fontSize: 30, lineHeight: 38, fontWeight: '700' },
    more: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    action: {
      minHeight: 52,
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 8,
      borderRadius: 16,
      backgroundColor: theme.colors.accentSoft,
    },
    primary: { backgroundColor: theme.colors.accent },
    pressed: { opacity: 0.8 },
    buttonLabel: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: theme.colors.onAccent },
    link: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: theme.colors.accent },
  });
