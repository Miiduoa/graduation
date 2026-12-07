import React from 'react';
import { Text } from 'react-native';
import { useAuth } from '../state/auth';
import { Card, Screen } from './components';
import { theme } from './theme';

type SchoolManagementAuth = Pick<ReturnType<typeof useAuth>, 'isAdmin' | 'isEditor'>;

/**
 * 校園管理（公告、活動、成員）只看「目前學校」的 membership：admin 或 editor。
 * 這與 AdminDashboardScreen 讀資料時的條件、quickCampusActions 的說明一致。
 * 全域 users.role 不能代替：主要角色是學生的公告編輯仍要能進入，
 * 主要角色寫成 admin 但不是本校管理員的帳號則不能進入。
 */
export function canManageSchoolContent(auth: SchoolManagementAuth): boolean {
  return Boolean(auth.isAdmin || auth.isEditor);
}

export function SchoolManagementGuard({
  children,
  adminOnly = false,
}: {
  children: React.ReactNode;
  /** 只開放本校管理員（例如課程認證、成員管理），不含公告編輯。 */
  adminOnly?: boolean;
}) {
  const auth = useAuth();
  if (adminOnly ? Boolean(auth.isAdmin) : canManageSchoolContent(auth)) return <>{children}</>;
  return (
    <Screen title="校園管理">
      <Card title="這個帳號沒有本校的管理工作">
        <Text style={{ color: theme.colors.muted, lineHeight: 21 }}>
          {adminOnly
            ? '這項工作只開放給本校管理員。'
            : '校園管理只開放給本校的管理員與校園內容編輯。'}
          若你負責這項工作，請確認目前瀏覽的學校與登入的學校帳號相同，或請校方管理員為你加上權限。
        </Text>
      </Card>
    </Screen>
  );
}
