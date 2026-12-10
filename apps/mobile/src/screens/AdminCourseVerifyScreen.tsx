/* eslint-disable */
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View, Pressable, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  Screen,
  Button,
  LoadingState,
  ErrorState,
  AnimatedCard,
  SearchBar,
  SegmentedControl,
  Avatar,
} from '../ui/components';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { getDb, isFirebaseMockMode } from '../firebase';
import { useAsyncList } from '../hooks/useAsyncList';
import { fetchSchoolDirectoryProfiles } from '../services/memberDirectory';
import {
  courseVerificationErrorMessage,
  decideCourseVerification,
  listCourseVerifications,
  type CourseVerificationItem,
  type CourseVerificationStatus,
} from '../services/courseVerification';
import { formatRelativeTime, toDate } from '../utils/format';

type VerificationStatus = CourseVerificationStatus;
type CourseGroup = CourseVerificationItem;
type Decision = 'approve' | 'reject';

type UserProfile = {
  uid: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  department?: string | null;
};

// ─── Demo data ─────────────────────────────────────────────────────────────
// 示範資料模式不連伺服器；決定只改畫面上的狀態，規則比照伺服器（已有其他成員時不能直接認證）。
function demoCourse(
  id: string,
  name: string,
  memberCount: number,
  status: VerificationStatus,
): CourseGroup {
  return {
    id,
    name,
    description: null,
    createdBy: 'demo_teacher_chen',
    createdAt: null,
    memberCount,
    verification: { status, decidedBy: null, decidedAt: null, note: null, rejectionReason: null },
  };
}

const DEMO_COURSE_GROUPS: CourseGroup[] = [
  demoCourse('grp-db-sys', '資料庫系統', 1, 'unverified'),
  demoCourse('grp-prog2', '程式設計二', 45, 'verified_teacher'),
  demoCourse('grp-algo', '演算法導論', 30, 'unverified'),
  demoCourse('grp-web', 'Web 程式設計', 52, 'verified_teacher'),
  demoCourse('grp-os', '作業系統', 1, 'rejected'),
];

function demoDecision(course: CourseGroup, decision: Decision): VerificationStatus {
  if (decision === 'approve' && (course.memberCount ?? 0) > 1) {
    throw Object.assign(new Error('course-members-joined'), {
      code: 'functions/failed-precondition',
      details: { reason: 'course-members-joined' },
    });
  }
  return decision === 'approve' ? 'verified_teacher' : 'rejected';
}
// ─────────────────────────────────────────────────────────────────────────────

const isPendingStatus = (status?: VerificationStatus) => !status || status === 'unverified';

export function AdminCourseVerifyScreen() {
  const { school } = useSchool();
  const auth = useAuth();
  const db = getDb();
  const mockMode = isFirebaseMockMode();

  const [err, setErr] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'verified' | 'rejected'>(
    'pending',
  );
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [selectedForBatch, setSelectedForBatch] = useState<string[]>([]);
  const [showBatchMode, setShowBatchMode] = useState(false);
  const [truncated, setTruncated] = useState(false);

  const { items, setItems, loading, error, reload } = useAsyncList<CourseGroup>(async () => {
    if (!auth.isAdmin) return [];
    if (mockMode) return DEMO_COURSE_GROUPS;
    try {
      const result = await listCourseVerifications(school.id);
      setTruncated(Boolean(result.truncated));
      return Array.isArray(result.courses) ? result.courses : [];
    } catch (e) {
      throw new Error(courseVerificationErrorMessage(e));
    }
  }, [auth.isAdmin, school.id, mockMode]);

  // 建立者與處理者的名稱從本校名錄取得
  const profileUids = useMemo(
    () =>
      [
        ...new Set(
          items
            .flatMap((group) => [group.createdBy, group.verification?.decidedBy])
            .filter(Boolean) as string[],
        ),
      ].sort(),
    [items],
  );
  const { items: userProfiles } = useAsyncList<UserProfile>(async () => {
    if (profileUids.length === 0) return [];
    return fetchSchoolDirectoryProfiles(school.id, profileUids, db);
  }, [db, school.id, profileUids.join(',')]);

  const profilesById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    for (const p of userProfiles) map[p.uid] = p;
    return map;
  }, [userProfiles]);

  // Calculate stats
  const stats = useMemo(() => {
    const total = items.length;
    const pending = items.filter((g) => isPendingStatus(g.verification?.status)).length;
    const verified = items.filter(
      (g) =>
        g.verification?.status === 'verified_teacher' || g.verification?.status === 'verified_org',
    ).length;
    const rejected = items.filter((g) => g.verification?.status === 'rejected').length;
    return { total, pending, verified, rejected };
  }, [items]);

  // Filtered items
  const filteredItems = useMemo(() => {
    let list = items;

    // Filter by status
    if (filterStatus === 'pending') {
      list = list.filter((g) => isPendingStatus(g.verification?.status));
    } else if (filterStatus === 'verified') {
      list = list.filter(
        (g) =>
          g.verification?.status === 'verified_teacher' ||
          g.verification?.status === 'verified_org',
      );
    } else if (filterStatus === 'rejected') {
      list = list.filter((g) => g.verification?.status === 'rejected');
    }

    // Filter by search
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (g) =>
          g.name?.toLowerCase().includes(q) ||
          profilesById[g.createdBy ?? '']?.displayName?.toLowerCase().includes(q),
      );
    }

    return list;
  }, [items, filterStatus, searchQuery, profilesById]);

  /** 送出一筆決定；成功回傳結果說明，失敗丟出原始錯誤。 */
  const submitDecision = async (g: CourseGroup, decision: Decision, text?: string | null) => {
    const expectedStatus = g.verification?.status ?? 'unverified';
    if (mockMode) {
      const status = demoDecision(g, decision);
      setItems((prev) =>
        prev.map((item) =>
          item.id === g.id
            ? {
                ...item,
                verification: {
                  ...item.verification,
                  status,
                  decidedBy: auth.user?.uid ?? null,
                  decidedAt: new Date().toISOString(),
                  note: decision === 'approve' ? text ?? null : null,
                  rejectionReason: decision === 'reject' ? text ?? null : null,
                },
              }
            : item,
        ),
      );
      return { alreadyDecided: false };
    }
    return decideCourseVerification({
      schoolId: school.id,
      groupId: g.id,
      decision,
      expectedStatus,
      ...(decision === 'approve' ? { note: text ?? null } : { reason: text ?? null }),
    });
  };

  const runDecision = async (g: CourseGroup, decision: Decision, text?: string | null) => {
    setErr(null);
    setSuccessMsg(null);
    setProcessingId(g.id);
    try {
      const result = await submitDecision(g, decision, text);
      const verb = decision === 'approve' ? '已認證為老師課程' : '已拒絕認證';
      setSuccessMsg(
        result.alreadyDecided ? `「${g.name}」先前已處理過（${verb}），沒有重複寫入` : `「${g.name}」${verb}`,
      );
    } catch (e) {
      setErr(`「${g.name}」：${courseVerificationErrorMessage(e)}`);
    } finally {
      setProcessingId(null);
      if (!mockMode) reload();
    }
  };

  const verifyTeacher = (g: CourseGroup, note?: string) => runDecision(g, 'approve', note);

  const rejectCourse = (g: CourseGroup) => {
    if (typeof Alert.prompt === 'function') {
      Alert.prompt(
        '拒絕認證',
        '請輸入拒絕原因（選填，最多 500 字）',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '確認拒絕',
            style: 'destructive',
            onPress: (reason?: string) => runDecision(g, 'reject', reason || null),
          },
        ],
        'plain-text',
        '',
      );
      return;
    }

    Alert.alert('拒絕認證', `確定要拒絕「${g.name}」的認證申請嗎？`, [
      { text: '取消', style: 'cancel' },
      { text: '確認拒絕', style: 'destructive', onPress: () => runDecision(g, 'reject') },
    ]);
  };

  // 批量認證：逐筆送出，最後列出每一筆失敗的原因
  const handleBatchVerify = () => {
    if (selectedForBatch.length === 0) {
      Alert.alert('提示', '請先選擇要認證的課程');
      return;
    }
    Alert.alert('批量認證', `確定要認證 ${selectedForBatch.length} 個課程嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '確認認證',
        onPress: async () => {
          setErr(null);
          setSuccessMsg(null);
          const selected = items.filter((g) => selectedForBatch.includes(g.id));
          let done = 0;
          const failures: string[] = [];
          for (const g of selected) {
            setProcessingId(g.id);
            try {
              await submitDecision(g, 'approve', '批量認證');
              done += 1;
            } catch (e) {
              failures.push(`「${g.name}」：${courseVerificationErrorMessage(e)}`);
            }
          }
          setProcessingId(null);
          setSelectedForBatch([]);
          setShowBatchMode(false);
          if (!mockMode) reload();
          if (done > 0) setSuccessMsg(`已認證 ${done} 個課程`);
          if (failures.length > 0) {
            setErr(`${failures.length} 個課程未認證：\n${failures.join('\n')}`);
          }
        },
      },
    ]);
  };

  const toggleSelection = (gid: string) => {
    setSelectedForBatch((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid],
    );
  };

  const getStatusLabel = (status?: VerificationStatus) => {
    switch (status) {
      case 'verified_teacher':
        return '老師認證';
      case 'verified_org':
        return '官方認證';
      case 'rejected':
        return '已拒絕';
      default:
        return '待審核';
    }
  };

  const getStatusColor = (status?: VerificationStatus) => {
    switch (status) {
      case 'verified_teacher':
      case 'verified_org':
        return theme.colors.success;
      case 'rejected':
        return theme.colors.danger;
      default:
        return '#FF9500';
    }
  };

  if (!auth.isAdmin) {
    return (
      <Screen>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 12, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING }}
        >
          <AnimatedCard>
            <View style={{ alignItems: 'center', paddingVertical: 30 }}>
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderRadius: 40,
                  backgroundColor: `${theme.colors.danger}20`,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 16,
                }}
              >
                <Ionicons name="shield-outline" size={40} color={theme.colors.danger} />
              </View>
              <Text
                style={{
                  color: theme.colors.text,
                  fontWeight: '700',
                  fontSize: 18,
                  marginBottom: 8,
                }}
              >
                管理員專區
              </Text>
              <Text style={{ color: theme.colors.muted, textAlign: 'center', lineHeight: 20 }}>
                此功能僅限管理員帳號使用。{'\n'}
                若你確定擁有管理權限，請重新登入並確認帳號角色已由後端授權。
              </Text>
            </View>
          </AnimatedCard>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen>
      {loading ? (
        <LoadingState title="課程認證" subtitle="載入中..." rows={3} />
      ) : error ? (
        <ErrorState
          title="課程認證"
          subtitle="讀取失敗"
          hint={error}
          actionText="重試"
          onAction={reload}
        />
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 12, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {/* Error/Success Messages */}
          {err && (
            <AnimatedCard>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  backgroundColor: `${theme.colors.danger}15`,
                  borderRadius: theme.radius.md,
                }}
              >
                <Ionicons name="alert-circle" size={20} color={theme.colors.danger} />
                <Text style={{ flex: 1, color: theme.colors.danger }}>{err}</Text>
                <Pressable onPress={() => setErr(null)}>
                  <Ionicons name="close" size={20} color={theme.colors.danger} />
                </Pressable>
              </View>
            </AnimatedCard>
          )}
          {successMsg && (
            <AnimatedCard>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  backgroundColor: `${theme.colors.success}15`,
                  borderRadius: theme.radius.md,
                }}
              >
                <Ionicons name="checkmark-circle" size={20} color={theme.colors.success} />
                <Text style={{ flex: 1, color: theme.colors.success }}>{successMsg}</Text>
                <Pressable onPress={() => setSuccessMsg(null)}>
                  <Ionicons name="close" size={20} color={theme.colors.success} />
                </Pressable>
              </View>
            </AnimatedCard>
          )}

          {/* Admin Header */}
          <AnimatedCard
            title="課程認證管理"
            subtitle={school.name}
          >
            {/* Stats */}
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
              <View
                style={{
                  flex: 1,
                  alignItems: 'center',
                  padding: 12,
                  borderRadius: theme.radius.md,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 24 }}>
                  {stats.total}
                </Text>
                <Text style={{ color: theme.colors.muted, fontSize: 11 }}>總課程數</Text>
              </View>
              <View
                style={{
                  flex: 1,
                  alignItems: 'center',
                  padding: 12,
                  borderRadius: theme.radius.md,
                  backgroundColor: `#FF950015`,
                }}
              >
                <Text style={{ color: '#FF9500', fontWeight: '700', fontSize: 24 }}>
                  {stats.pending}
                </Text>
                <Text style={{ color: theme.colors.muted, fontSize: 11 }}>待審核</Text>
              </View>
              <View
                style={{
                  flex: 1,
                  alignItems: 'center',
                  padding: 12,
                  borderRadius: theme.radius.md,
                  backgroundColor: `${theme.colors.success}15`,
                }}
              >
                <Text style={{ color: theme.colors.success, fontWeight: '700', fontSize: 24 }}>
                  {stats.verified}
                </Text>
                <Text style={{ color: theme.colors.muted, fontSize: 11 }}>已認證</Text>
              </View>
              <View
                style={{
                  flex: 1,
                  alignItems: 'center',
                  padding: 12,
                  borderRadius: theme.radius.md,
                  backgroundColor: `${theme.colors.danger}15`,
                }}
              >
                <Text style={{ color: theme.colors.danger, fontWeight: '700', fontSize: 24 }}>
                  {stats.rejected}
                </Text>
                <Text style={{ color: theme.colors.muted, fontSize: 11 }}>已拒絕</Text>
              </View>
            </View>

            {/* Actions */}
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              <Button text="重新整理" onPress={reload} />
              <Button
                text={showBatchMode ? '取消批量' : '批量認證'}
                kind={showBatchMode ? 'secondary' : 'primary'}
                onPress={() => {
                  setShowBatchMode(!showBatchMode);
                  setSelectedForBatch([]);
                }}
              />
            </View>

            {truncated && (
              <Text style={{ color: theme.colors.text, fontSize: 12, marginTop: 10 }}>
                目前列出 200 門
              </Text>
            )}

            {showBatchMode && selectedForBatch.length > 0 && (
              <View style={{ marginTop: 12 }}>
                <Button
                  text={`認證已選 (${selectedForBatch.length})`}
                  kind="primary"
                  onPress={handleBatchVerify}
                />
              </View>
            )}
          </AnimatedCard>

          {/* Search & Filter */}
          <AnimatedCard delay={50}>
            <SearchBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="搜尋課程名稱、建立者..."
            />
            <View style={{ marginTop: 10 }}>
              <SegmentedControl
                options={[
                  { key: 'pending', label: `待審核 (${stats.pending})` },
                  { key: 'verified', label: `已認證 (${stats.verified})` },
                  { key: 'rejected', label: `已拒絕 (${stats.rejected})` },
                  { key: 'all', label: `全部 (${stats.total})` },
                ]}
                selected={filterStatus}
                onChange={(k) => setFilterStatus(k as any)}
              />
            </View>
          </AnimatedCard>

          {/* Course List */}
          <AnimatedCard
            title={`${getStatusLabel(filterStatus === 'all' ? undefined : filterStatus === 'pending' ? 'unverified' : filterStatus === 'verified' ? 'verified_teacher' : 'rejected')}課程`}
            subtitle={`共 ${filteredItems.length} 個`}
            delay={100}
          >
            <View style={{ gap: 12 }}>
              {filteredItems.map((g, idx) => {
                const creator = profilesById[g.createdBy ?? ''];
                const creatorName = creator?.displayName || g.createdBy?.slice(0, 8) || '未知';
                const isProcessing = processingId === g.id;
                const isSelected = selectedForBatch.includes(g.id);
                const isPending = isPendingStatus(g.verification?.status);
                const decider = profilesById[g.verification?.decidedBy ?? '']?.displayName;

                return (
                  <AnimatedCard key={g.id} delay={idx * 20}>
                    <Pressable
                      onPress={() => (showBatchMode && isPending ? toggleSelection(g.id) : null)}
                      style={{
                        padding: 14,
                        borderRadius: theme.radius.lg,
                        borderWidth: 1,
                        borderColor: isSelected ? theme.colors.accent : theme.colors.border,
                        backgroundColor: isSelected
                          ? theme.colors.accentSoft
                          : theme.colors.surface2,
                      }}
                    >
                      {/* Header */}
                      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                        {showBatchMode && isPending && (
                          <View
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 12,
                              borderWidth: 2,
                              borderColor: isSelected ? theme.colors.accent : theme.colors.border,
                              backgroundColor: isSelected ? theme.colors.accent : 'transparent',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {isSelected && <Ionicons name="checkmark" size={16} color="#fff" />}
                          </View>
                        )}
                        <View style={{ flex: 1 }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <Text
                              style={{ color: theme.colors.text, fontWeight: '700', fontSize: 16 }}
                            >
                              {g.name}
                            </Text>
                            <View
                              style={{
                                paddingHorizontal: 8,
                                paddingVertical: 2,
                                borderRadius: 8,
                                backgroundColor: `${getStatusColor(g.verification?.status)}15`,
                              }}
                            >
                              <Text
                                style={{
                                  color: getStatusColor(g.verification?.status),
                                  fontSize: 11,
                                  fontWeight: '600',
                                }}
                              >
                                {getStatusLabel(g.verification?.status)}
                              </Text>
                            </View>
                          </View>

                          {g.description && (
                            <Text
                              style={{ color: theme.colors.muted, fontSize: 13, marginTop: 4 }}
                              numberOfLines={2}
                            >
                              {g.description}
                            </Text>
                          )}
                        </View>
                      </View>

                      {/* Info */}
                      <View style={{ marginTop: 12, gap: 6 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Ionicons name="person-outline" size={14} color={theme.colors.muted} />
                          <Text style={{ color: theme.colors.muted, fontSize: 12 }}>建立者：</Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            {creator?.avatarUrl ? (
                              <Avatar name={creatorName} size={20} imageUrl={creator.avatarUrl} />
                            ) : null}
                            <Text style={{ color: theme.colors.text, fontSize: 12 }}>
                              {creatorName}
                            </Text>
                            {creator?.department && (
                              <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
                                ({creator.department})
                              </Text>
                            )}
                          </View>
                        </View>

                        {g.createdAt && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Ionicons name="time-outline" size={14} color={theme.colors.muted} />
                            <Text style={{ color: theme.colors.muted, fontSize: 12 }}>
                              建立於 {formatRelativeTime(toDate(g.createdAt))}
                            </Text>
                          </View>
                        )}

                        {g.memberCount != null && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Ionicons name="people-outline" size={14} color={theme.colors.muted} />
                            <Text style={{ color: theme.colors.muted, fontSize: 12 }}>
                              {g.memberCount} 位成員
                            </Text>
                          </View>
                        )}
                      </View>

                      {/* Verification Info */}
                      {(g.verification?.decidedAt ||
                        g.verification?.rejectionReason ||
                        g.verification?.note) && (
                        <View
                          style={{
                            marginTop: 12,
                            padding: 10,
                            borderRadius: theme.radius.sm,
                            backgroundColor: `${getStatusColor(g.verification.status)}10`,
                            borderLeftWidth: 3,
                            borderLeftColor: getStatusColor(g.verification.status),
                          }}
                        >
                          {g.verification.decidedAt ? (
                            <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
                              {g.verification.status === 'rejected' ? '拒絕' : '認證'}於{' '}
                              {formatRelativeTime(toDate(g.verification.decidedAt))}
                              {decider ? ` · ${decider}` : ''}
                            </Text>
                          ) : null}
                          {g.verification.rejectionReason && (
                            <Text
                              style={{ color: theme.colors.danger, fontSize: 12, marginTop: 4 }}
                            >
                              原因：{g.verification.rejectionReason}
                            </Text>
                          )}
                          {g.verification.note && (
                            <Text style={{ color: theme.colors.muted, fontSize: 12, marginTop: 4 }}>
                              備註：{g.verification.note}
                            </Text>
                          )}
                        </View>
                      )}

                      {isPending && (g.memberCount ?? 0) > 1 && (
                        <View
                          style={{ marginTop: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}
                        >
                          <Ionicons name="information-circle-outline" size={16} color="#FF9500" />
                          <Text
                            accessibilityRole="alert"
                            style={{ flex: 1, color: theme.colors.warning, fontSize: 12, lineHeight: 18 }}
                          >
                            這門課已有多位成員。只要有建立者以外的成員加入，系統就不會接受直接認證；請先與建立者確認課程來源，或拒絕認證。
                          </Text>
                        </View>
                      )}

                      {/* Actions */}
                      {!showBatchMode && isPending && (
                        <View
                          style={{ marginTop: 14, flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}
                        >
                          <Button
                            text={isProcessing ? '處理中...' : '認證為老師課程'}
                            kind="primary"
                            disabled={isProcessing}
                            onPress={() => verifyTeacher(g)}
                          />
                          <Pressable
                            onPress={() => rejectCourse(g)}
                            disabled={isProcessing}
                            style={{
                              paddingVertical: 12,
                              paddingHorizontal: 16,
                              borderRadius: theme.radius.md,
                              borderWidth: 1,
                              borderColor: theme.colors.danger,
                              backgroundColor: `${theme.colors.danger}10`,
                            }}
                          >
                            <Text style={{ color: theme.colors.danger, fontWeight: '600' }}>
                              拒絕
                            </Text>
                          </Pressable>
                        </View>
                      )}

                      {/* Re-verify rejected */}
                      {g.verification?.status === 'rejected' && (
                        <View style={{ marginTop: 14 }}>
                          <Button
                            text={isProcessing ? '處理中...' : '重新認證'}
                            kind="primary"
                            disabled={isProcessing}
                            onPress={() => verifyTeacher(g, '重新認證')}
                          />
                        </View>
                      )}
                    </Pressable>
                  </AnimatedCard>
                );
              })}

              {filteredItems.length === 0 && (
                <View style={{ alignItems: 'center', paddingVertical: 30 }}>
                  <Ionicons name="school-outline" size={40} color={theme.colors.muted} />
                  <Text style={{ color: theme.colors.muted, marginTop: 10 }}>
                    {searchQuery ? '找不到符合的課程' : '目前沒有課程'}
                  </Text>
                </View>
              )}
            </View>
          </AnimatedCard>
        </ScrollView>
      )}
    </Screen>
  );
}
