import React from 'react';
import { Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { normalizeCampusClassroomQuery } from '@campus/shared/src/campusClassroomLookup';
import type { PersonalImportScope } from '../services/personalImports';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { safeNavigate } from '../utils/safeNavigate';

/**
 * 找教室: opens the campus map at a class's room. Renders nothing when the room cannot
 * be searched or the timetable has no verified owner.
 *
 * - `link` (default): a text action beside a class row; dims while pressed, never scales.
 * - `prominent`: the filled action of the Today 下一件事 card (button press scale).
 */
export function ClassroomMapButton({
  location,
  scope,
  variant = 'link',
}: {
  location?: string;
  scope: PersonalImportScope | null;
  variant?: 'link' | 'prominent';
}) {
  const navigation = useNavigation();
  useThemeVersion();
  const query = normalizeCampusClassroomQuery(location);
  if (!query || !scope) return null;
  const open = () =>
    safeNavigate(navigation, 'MapV2', {
      schoolId: scope.schoolId,
      query,
      classroomOwner: scope.owner,
      classroomVisit: Date.now(),
    });
  if (variant === 'prominent') {
    return (
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={`找教室：${query}`}
        onPress={open}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 6,
          paddingHorizontal: 16,
          borderRadius: theme.radius.sm,
          backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
        })}
      >
        <Ionicons name="location-outline" size={16} color={theme.colors.onAccent} />
        <Text style={{ ...theme.typography.label, color: theme.colors.onAccent }}>找教室</Text>
      </ActionPressable>
    );
  }
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={`找教室：${query}`}
      pressScale={1}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 8,
        opacity: pressed ? 0.65 : 1,
      })}
      onPress={open}
    >
      <Text style={{ ...theme.typography.label, color: theme.colors.accent }}>找教室</Text>
    </ActionPressable>
  );
}
