import React from 'react';
import { Screen, Card, LoadingState } from '../ui/components';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useSchool } from '../state/school';
import { SchoolLearningLinks } from '../components/SchoolLearningLinks';
import { TronClassWorkspaceScreen } from './TronClassWorkspaceScreen';

export function GroupAssignmentsScreen() {
  const { school, selection, selectionReady } = useSchool();
  const schoolId = selection.schoolId;
  if (!selectionReady) {
    return <LoadingState title="作業" subtitle="正在確認學校與帳號…" rows={2} />;
  }
  if (!isProvidenceSchoolId(schoolId)) {
    return (
      <Screen>
        <Card title="校方課程與作業">
          <SchoolLearningLinks key={JSON.stringify([schoolId, school.name])}
            schoolId={schoolId ?? ''} schoolName={school.name} />
        </Card>
      </Screen>
    );
  }
  return <TronClassWorkspaceScreen initialCourse={null} />;
}
