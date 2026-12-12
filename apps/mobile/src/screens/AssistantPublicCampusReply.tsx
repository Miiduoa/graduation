import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import type { AssistantPublicCampusRead, AssistantPublicCampusItem } from '../services/assistantPublicCampusRead';

const date = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function AssistantPublicCampusReply({ read, disabled, onOpen, canOpen, onOpenEvents }: {
  read: AssistantPublicCampusRead; disabled: boolean;
  onOpen?: (item: AssistantPublicCampusItem) => void;
  canOpen?: (item: AssistantPublicCampusItem) => boolean;
  onOpenEvents?: () => void;
}) {
  useThemeVersion();
  const partial = read.sections.filter(section => section.partial && section.status === 'ready');
  const card = { gap: 12, padding: 16, borderWidth: 1, borderColor: aiTokens.border,
    borderRadius: 14, backgroundColor: aiTokens.surface } as const;
  return <View style={{ gap: 16 }}>
    {read.sections.map(section => <View key={section.kind} style={card}>
      <Text accessibilityRole="header" style={{ color: aiTokens.text, fontSize: 17, lineHeight: 26, fontWeight: '600' }}>
        {section.kind === 'announcements' ? '校園公告' : '近期活動'}
      </Text>
      {section.status === 'unavailable' ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
        {section.message}
      </Text> : <>
        {section.items.length ? section.items.map(item => <View key={item.id} style={{ gap: 4 }}>
          {onOpen && canOpen?.(item) ? <ActionPressable accessibilityRole="button" accessibilityLabel={item.title}
            accessibilityState={{ disabled }} disabled={disabled} onPress={() => onOpen(item)}
            style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12,
              borderRadius: 10, padding: 12, backgroundColor: pressed ? aiTokens.panel : aiTokens.surface })}>
            <Ionicons name="grid-outline" size={22} color={aiTokens.ai} accessible={false} />
            <Text style={{ flex: 1, color: aiTokens.text, fontSize: 15, lineHeight: 24, fontWeight: '600' }}>{item.title}</Text>
            <Ionicons name="arrow-forward" size={20} color={aiTokens.ai} accessible={false} />
          </ActionPressable>
            : <Text style={{ color: aiTokens.text, fontWeight: '600' }}>{item.title}</Text>}
          <Text style={{ color: aiTokens.text, fontSize: 16, lineHeight: 26 }}>
            {date.format(new Date(item.at))}{item.location ? ` · ${item.location}` : ''}
          </Text>
        </View>) : <Text style={{ color: aiTokens.text }}>
          {section.kind === 'announcements' ? '本次讀取的公告牆沒有可顯示的公告。' : '本次讀取的資料沒有時間可核對的近期活動。'}
        </Text>}
      </>}
    </View>)}
    {partial.length || read.unhandled.length ? <View style={card}>
      <Text accessibilityRole="header" style={{ color: aiTokens.text, fontSize: 17, lineHeight: 26, fontWeight: '600' }}>查詢結果</Text>
      {partial.map(section => <View key={section.kind} style={{ alignSelf: 'flex-start', backgroundColor: aiTokens.warningSoft,
        borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 }}>
        <Text accessibilityRole="alert" style={{ color: aiTokens.warning, fontSize: 13, lineHeight: 22 }}>
          {section.kind === 'announcements' ? '公告來源尚未完整讀取' : '活動來源尚未完整讀取'}
        </Text>
      </View>)}
      {read.unhandled.length ? <Text accessibilityRole="alert" style={{ color: aiTokens.text, fontSize: 16, lineHeight: 26 }}>
        尚未處理：{read.unhandled.join('；')}
      </Text> : null}
      {onOpenEvents && (partial.some(section => section.kind === 'events') || read.unhandled.some(clause => /活動/u.test(clause)))
        ? <AIButton label="開啟活動" disabled={disabled} onPress={onOpenEvents} /> : null}
    </View> : null}
  </View>;
}
