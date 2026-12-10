import React from 'react';
import { Text, View } from 'react-native';
import { AIButton, aiTokens } from '../ui/aiFirst';
import type { AssistantPublicCampusRead, AssistantPublicCampusItem } from '../services/assistantPublicCampusRead';

const date = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function AssistantPublicCampusReply({ read, disabled, onOpen, canOpen }: {
  read: AssistantPublicCampusRead; disabled: boolean;
  onOpen?: (item: AssistantPublicCampusItem) => void;
  canOpen?: (item: AssistantPublicCampusItem) => boolean;
}) {
  return <View style={{ gap: 16 }}>
    {read.sections.map(section => <View key={section.kind} style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: aiTokens.text, fontSize: 16, fontWeight: '700' }}>
        {section.kind === 'announcements' ? '校園公告' : '近期活動'}
      </Text>
      {section.status === 'unavailable' ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
        {section.message}
      </Text> : <>
        {section.partial ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>
          {section.kind === 'announcements' ? '公告來源或其餘項目尚未完整讀取。' : '活動來源或其餘頁面尚未完整讀取。'}
        </Text> : null}
        {section.items.length ? section.items.map(item => <View key={item.id} style={{ gap: 4 }}>
          {onOpen && canOpen?.(item) ? <AIButton label={item.title} variant="ghost" disabled={disabled}
            onPress={() => onOpen(item)} />
            : <Text style={{ color: aiTokens.text, fontWeight: '600' }}>{item.title}</Text>}
          <Text style={{ color: aiTokens.textSecondary }}>
            {date.format(new Date(item.at))}{item.location ? ` · ${item.location}` : ''}
          </Text>
        </View>) : <Text style={{ color: aiTokens.text }}>
          {section.kind === 'announcements' ? '本次讀取的公告牆沒有可顯示的公告。' : '本次讀取的資料沒有時間可核對的近期活動。'}
        </Text>}
      </>}
    </View>)}
    {read.unhandled.length ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>
      尚未處理：{read.unhandled.join('；')}
    </Text> : null}
  </View>;
}
