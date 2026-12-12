/**
 * 任務與申請紀錄: one place to reach each real record source. There is no aggregate feed;
 * every entry opens the source's own list, and a source is listed only when it applies.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { serviceTicketAccess } from '../services/serviceTickets';
import { rootNavigateNested } from '../app/rootNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { EntryGroup, EntryRow, PageTitle, StatePanel } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type RecordEntry = {
  id: string;
  name: string;
  icon: React.ComponentProps<typeof EntryRow>['icon'];
  onPress: () => void;
};

export function RecordsHomeScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const bottomPadding = useTabBarContentBottomPadding();
  const uid = auth.user?.uid;
  const platformReady =
    !!platform?.session && !platform.loading && !platform.error && !platform.pendingLogout;

  const entries: RecordEntry[] = [];
  if (uid || platformReady)
    entries.push({
      id: 'assistant-tasks',
      name: '助理任務',
      icon: 'checkbox-outline',
      onPress: () => {
        rootNavigateNested('助理', 'AssistantTaskLog');
      },
    });
  if (uid) {
    entries.push({
      id: 'orders',
      name: '訂單',
      icon: 'receipt-outline',
      onPress: () => {
        rootNavigateNested('校園', 'StudentOrders');
      },
    });
    entries.push({
      id: 'requests',
      name: '請假與申請進度',
      icon: 'document-text-outline',
      onPress: () => {
        rootNavigateNested('學習', 'RequestProgress');
      },
    });
  }
  if (serviceTicketAccess(auth) !== null)
    entries.push({
      id: 'service-tickets',
      name: '設施與工單',
      icon: 'construct-outline',
      onPress: () => {
        safeNavigate(navigation, 'ServiceTickets');
      },
    });
  if (uid)
    entries.push({
      id: 'support',
      name: '支援請求',
      icon: 'help-buoy-outline',
      onPress: () => {
        safeNavigate(navigation, 'Support');
      },
    });

  return (
    <ScrollView
      testID="records-home"
      style={s.page}
      contentContainerStyle={[s.content, { paddingBottom: bottomPadding }]}
    >
      <PageTitle title="任務與申請紀錄" />
      {entries.length ? (
        <EntryGroup testID="records-list">
          {entries.map((entry) => (
            <EntryRow
              key={entry.id}
              testID={`records-${entry.id}`}
              icon={entry.icon}
              name={entry.name}
              onPress={entry.onPress}
            />
          ))}
        </EntryGroup>
      ) : (
        <StatePanel kind="empty" title="目前沒有紀錄" testID="records-empty" />
      )}
    </ScrollView>
  );
}

export default RecordsHomeScreen;

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 16,
    },
  });
