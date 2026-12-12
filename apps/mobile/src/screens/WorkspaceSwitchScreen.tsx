/**
 * M49 切換工作: the current (personal) workspace, then every workspace the account holds a
 * verified role for. Roles are never described with captions; the destination screens
 * keep their own guards. Switching the assistant work context stays in the assistant.
 */
import React, { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { usePermissions } from '../hooks/usePermissions';
import { rootNavigate } from '../app/rootNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useWorkspaceRoles, type WorkspaceEntry } from './workspaceRoles';

const WEB_ADMIN_URL = 'https://nuni.tw/admin';

export default function WorkspaceSwitchScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const nuni = useNuniSession();
  const { school } = useSchool();
  const { isStudent } = usePermissions();
  const bottomPadding = useTabBarContentBottomPadding();
  const roles = useWorkspaceRoles(nuni);
  const [linkError, setLinkError] = useState(false);

  const open = (entry: WorkspaceEntry) => () => {
    switch (entry.id) {
      case 'teacher':
        rootNavigate('學習');
        return;
      case 'merchant':
        safeNavigate(navigation, 'MerchantHub');
        return;
      case 'platformMerchant':
        safeNavigate(navigation, 'NuniWorkspace', { tab: 'merchant' });
        return;
      case 'school':
        safeNavigate(navigation, 'AdminDashboard');
        return;
      case 'courseVerify':
        safeNavigate(navigation, 'AdminCourseVerify');
        return;
      case 'serviceTickets':
        safeNavigate(navigation, 'ServiceTickets');
        return;
      case 'platform':
        setLinkError(false);
        void Linking.openURL(WEB_ADMIN_URL).catch(() => setLinkError(true));
        return;
      default: {
        const never: never = entry.id;
        return never;
      }
    }
  };

  return (
    <ScrollView
      testID="workspace-switch"
      style={s.page}
      contentContainerStyle={[s.content, { paddingBottom: bottomPadding }]}
    >
      <PageTitle title="切換工作" />
      <SummaryCard
        testID="workspace-current"
        titleAccessory={<StatusPill label="目前使用" tone="brand" icon={null} />}
      >
        <Text accessibilityRole="header" style={s.workspaceName}>
          {isStudent ? '學生' : '個人'}
        </Text>
        {school.name ? <Text style={s.schoolName}>{school.name}</Text> : null}
        <ActionButton label="回到今天" onPress={() => {
            rootNavigate('Today');
          }} testID="workspace-today" />
      </SummaryCard>

      {roles.entries.length ? (
        <>
          <SectionHeading title="工作區" />
          <EntryGroup testID="workspace-list">
            {roles.entries.map((entry) => (
              <EntryRow
                key={entry.id}
                testID={`workspace-${entry.id}`}
                icon={entry.icon}
                name={entry.name}
                external={entry.web}
                onPress={open(entry)}
              />
            ))}
          </EntryGroup>
        </>
      ) : null}
      {roles.pending ? (
        <StatePanel kind="loading" title="正在確認工作身分" testID="workspace-loading" />
      ) : roles.failed ? (
        <StatePanel
          kind="error"
          title="目前無法核對工作身分"
          primaryAction={{ label: '重新核對', onPress: roles.retry }}
          testID="workspace-error"
        />
      ) : null}
      {linkError ? (
        <Text accessibilityRole="alert" style={s.error}>
          無法開啟網頁，請稍後再試。
        </Text>
      ) : null}
    </ScrollView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 20,
    },
    workspaceName: { ...kitType.heading, color: theme.colors.text },
    schoolName: { ...kitType.label, color: theme.colors.textSecondary, marginBottom: 16 },
    error: { ...kitType.small, color: theme.colors.danger },
  });
