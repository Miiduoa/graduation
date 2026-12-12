import React from 'react';
import { ScrollView, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionButton, PageTitle, StatePanel, SummaryCard } from '../ui/kit';
import type { Grade } from '../data/types';
import { safeNavigate } from '../utils/safeNavigate';
import { gradeValue, isOfficialGrade } from './GradesAiFirstScreen';

/**
 * LA243 成績原始紀錄 / LA528 成績尚未公布. Shows the record exactly as the
 * source returned it; an absent score stays 未公布 and is never turned into 0.
 */
export default function GradeRecordDetailScreen() {
  useThemeVersion();
  const navigation = useNavigation();
  const bottomPadding = useTabBarContentBottomPadding();
  const route = useRoute();
  const grade = (route.params as { grade?: Grade } | undefined)?.grade;
  const back = () => (navigation as { goBack?: () => void }).goBack?.();

  if (!grade) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.bg, padding: theme.layout.screenHorizontalPadding }}>
        <StatePanel
          kind="unavailable"
          title="找不到這筆成績"
          secondaryAction={{ label: '返回成績', onPress: back }}
        />
      </View>
    );
  }

  const value = gradeValue(grade);
  const official = isOfficialGrade(grade);
  const credits =
    typeof grade.credits === 'number' && Number.isFinite(grade.credits) && grade.credits >= 0
      ? `${grade.credits} 學分`
      : '未提供';
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 20,
      }}
    >
      <PageTitle title={value.published ? '成績原始紀錄' : '成績尚未公布'} />
      <SummaryCard
        rows={[
          { label: '科目', value: grade.courseName || '課程成績' },
          { label: '學期', value: grade.semester || '未提供' },
          { label: '原始成績', value: value.published ? value.text : '未公布' },
          { label: '學分', value: credits },
          { label: '資料來源', value: official ? '校方正式紀錄' : 'nuni 課程' },
        ]}
      />
      <View style={{ gap: 12 }}>
        {official ? (
          <ActionButton
            label="核對採計"
            variant="secondary"
            onPress={() => {
              safeNavigate(navigation, 'CreditAuditStack', { screen: 'CreditTranscriptReview' });
            }}
          />
        ) : grade.courseId ? (
          <ActionButton
            label="查看課內成績"
            variant="secondary"
            onPress={() => {
              safeNavigate(navigation, 'CourseGradebook', {
                groupId: grade.courseId,
                groupName: grade.courseName,
                sourceSystem: 'workspace',
              });
            }}
          />
        ) : null}
        <ActionButton label="返回成績" variant="ghost" onPress={back} />
      </View>
    </ScrollView>
  );
}
