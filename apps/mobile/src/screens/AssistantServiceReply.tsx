import React, { useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getAssistantService, type AssistantService } from '@campus/shared/src/assistantServices';
import {
  mobileAssistantServiceDestination,
  navigateMobileAssistantService,
  type AssistantServiceSelection,
  type MobileAssistantAudience,
} from '../services/assistantServiceNavigation';
import { useAuth } from '../state/auth';
import { AssignmentWatchEditor } from './AssignmentWatchEditor';
import { LectureWatchEditor } from './LectureWatchEditor';
import { AnnouncementTopicEditor } from './AnnouncementTopicEditor';
import { aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { useAssistantContinuation } from '../services/assistantContinuation';

const categories: Array<{ id: AssistantService['category']; label: string }> = [
  { id: 'study', label: '學習' },
  { id: 'campus', label: '校園' },
  { id: 'life', label: '生活' },
  { id: 'community', label: '交流' },
  { id: 'account', label: '帳號' },
];

function SchoolTopicDraft({ topic, schoolId }: { topic: string; schoolId: string }) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <AnnouncementTopicEditor
      key={JSON.stringify([user.uid, schoolId, topic])}
      uid={user.uid}
      schoolId={schoolId}
      initialTopic={topic}
    />
  );
}

export function AssistantServiceReply({
  selection,
  audience,
  schoolId,
  navigation,
  disabled,
  isCurrent,
}: {
  selection: AssistantServiceSelection;
  audience: MobileAssistantAudience;
  schoolId?: string | null;
  navigation: ServiceScreenProps['navigation'];
  disabled: boolean;
  isCurrent: () => boolean;
}) {
  const [category, setCategory] = useState<AssistantService['category']>('study');
  const [error, setError] = useState('');
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  const haptics = useHaptics();
  const openWithContinuation = useAssistantContinuation(navigation, isCurrent);
  const services = selection.serviceIds
    .map((id) => getAssistantService(id))
    .filter((service): service is AssistantService => !!service);
  const shown =
    selection.kind === 'catalog'
      ? services.filter((service) => service.category === category)
      : services;
  const manageRules = selection.kind === 'open' && selection.serviceIds.includes('watch-rules');
  const assignment =
    selection.kind === 'open' &&
    (selection.assignmentWatchRequested || selection.serviceIds.includes('assignment-due-watch'));
  const lecture = !!(selection.lectureWatch || selection.lectureWatchEdit);
  const rows = shown.map((service) => ({
    service,
    destination: mobileAssistantServiceDestination(
      service.id,
      audience,
      navigation,
      selection.importKind,
      schoolId,
    ),
  }));
  const open = async (service: AssistantService) => {
    if (disabled || opening.current || !isCurrent()) return;
    setError('');
    const destination = mobileAssistantServiceDestination(
      service.id,
      audience,
      navigation,
      selection.importKind,
      schoolId,
    );
    if (!destination) return;
    if (destination.kind === 'native') {
      if (
        !openWithContinuation(() =>
          navigateMobileAssistantService(
            service.id,
            audience,
            navigation,
            selection.importKind,
            schoolId,
          ),
        ) &&
        isCurrent()
      ) {
        setError('目前無法開啟這項服務，請回到對話後再試一次。');
      }
      return;
    }
    opening.current = true;
    setBusy(true);
    try {
      await Linking.openURL(destination.url);
    } catch {
      if (isCurrent()) setError('無法開啟網頁，請確認網路連線後再試一次。');
    } finally {
      opening.current = false;
      if (isCurrent()) setBusy(false);
    }
  };
  return (
    <View style={{ gap: 12 }}>
      {audience === 'campus' && !disabled && schoolId && (lecture || manageRules) && (
        <View style={{ gap: 12 }}>
          {selection.lectureWatch && <SchoolTopicDraft topic="" schoolId={schoolId} />}
          <LectureWatchEditor schoolId={schoolId} initial={selection.lectureWatch} edit={selection.lectureWatchEdit} />
        </View>
      )}
      {audience === 'campus' && !disabled && schoolId && (assignment || manageRules) && <AssignmentWatchEditor schoolId={schoolId} />}
      {audience === 'campus' && !disabled && schoolId && selection.announcementTopic && (
        <SchoolTopicDraft topic={selection.announcementTopic} schoolId={schoolId} />
      )}
      {selection.kind === 'catalog' ? (
        <View
          accessibilityRole="tablist"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        >
          {categories.map((item) => {
            const selected = item.id === category;
            return (
              <ActionPressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{ selected, disabled: disabled || busy }}
                disabled={disabled || busy}
                // Tabs change colour only; the haptic marks a real change of category.
                pressScale={1}
                onPress={() => {
                  if (!isCurrent()) return;
                  if (!selected) haptics.selection();
                  setCategory(item.id);
                  setError('');
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  minWidth: 54,
                  paddingHorizontal: 14,
                  justifyContent: 'center',
                  alignItems: 'center',
                  borderRadius: aiTokens.radius.pill,
                  borderWidth: 1,
                  borderColor: selected ? aiTokens.ai : aiTokens.border,
                  backgroundColor: selected
                    ? aiTokens.aiSoft
                    : pressed
                      ? aiTokens.panel
                      : aiTokens.surface,
                  opacity: disabled || busy ? 0.5 : 1,
                })}
              >
                <Text
                  style={{
                    color: selected ? aiTokens.ai : aiTokens.text,
                    fontSize: 14,
                    fontWeight: selected ? '600' : '400',
                  }}
                >
                  {item.label}
                </Text>
              </ActionPressable>
            );
          })}
        </View>
      ) : null}
      <View>
        {rows.map(({ service, destination }, index) => {
          const web = destination?.kind === 'web';
          const unavailable = disabled || busy || !destination;
          // When a rule editor is shown above, the native row only leads to notification settings.
          const settingsLabel =
            (lecture || assignment || manageRules) && destination?.kind === 'native'
              ? '開啟通知設定'
              : null;
          return (
            // Full-width rows only change background; ↗ marks a page that opens in the browser.
            <ActionPressable
              key={service.id}
              accessibilityRole="button"
              accessibilityLabel={settingsLabel ?? `${web ? '在網頁開啟' : '開啟'}${service.label}`}
              accessibilityHint={web ? '會開啟瀏覽器' : undefined}
              accessibilityState={{ disabled: unavailable }}
              disabled={unavailable}
              pressScale={1}
              onPress={() => void open(service)}
              style={({ pressed }) => ({
                minHeight: 56,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingVertical: 10,
                paddingHorizontal: 4,
                borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                borderColor: aiTokens.border,
                backgroundColor: pressed ? aiTokens.panel : 'transparent',
                opacity: unavailable ? 0.5 : 1,
              })}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ color: aiTokens.text, fontSize: 16, fontWeight: '600' }}>
                  {settingsLabel ?? service.label}
                </Text>
                <Text style={{ color: aiTokens.textSecondary, fontSize: 14, lineHeight: 21 }}>
                  {service.summary}
                </Text>
              </View>
              {web ? (
                <Text accessible={false} style={{ color: aiTokens.textSecondary, fontSize: 16 }}>
                  ↗
                </Text>
              ) : (
                <Ionicons name="chevron-forward" size={18} color={aiTokens.muted} />
              )}
            </ActionPressable>
          );
        })}
      </View>
      {rows.some(({ destination }) => destination?.kind === 'web') ? (
        <Text style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 21 }}>
          標示 ↗ 的服務會在瀏覽器開啟，請在網頁確認登入帳號與學校。
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: aiTokens.danger, lineHeight: 22 }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
