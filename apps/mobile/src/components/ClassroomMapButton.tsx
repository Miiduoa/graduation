import React from 'react';
import { Pressable, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { normalizeCampusClassroomQuery } from '@campus/shared/src/campusClassroomLookup';
import type { PersonalImportScope } from '../services/personalImports';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';

export function ClassroomMapButton({ location, scope }: {
  location?: string;
  scope: PersonalImportScope | null;
}) {
  const navigation = useNavigation();
  useThemeVersion();
  const query = normalizeCampusClassroomQuery(location);
  if (!query || !scope) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`找教室：${query}`}
      style={({ pressed }) => ({
        minHeight: 44, justifyContent: 'center',
        paddingHorizontal: 8, opacity: pressed ? 0.65 : 1,
      })}
      onPress={() => safeNavigate(navigation, 'MapV2', {
        schoolId: scope.schoolId, query, classroomOwner: scope.owner, classroomVisit: Date.now(),
      })}
    >
      <Text style={{ color: theme.colors.accent, fontSize: 14, fontWeight: '600' }}>找教室</Text>
    </Pressable>
  );
}
