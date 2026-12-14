import React, { useContext } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { NavigationRouteContext, StackActions, useNavigation } from '@react-navigation/native';
import {
  availableCalendarScopes,
  calendarScopeForRoute,
  calendarScopeStep,
  calendarScopes,
  type CalendarScope,
  type CalendarScopeStack,
} from '../features/calendarScope';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

export type ScopeNavigation = {
  getState?: () => unknown;
  goBack?: () => void;
  dispatch?: (
    action: ReturnType<typeof StackActions.push> | ReturnType<typeof StackActions.replace>,
  ) => void;
};

const NoRouteContext = React.createContext<{ name: string } | undefined>(undefined);

/** The current route name, or undefined outside a navigator (or under a partial test mock). */
export function useOptionalRouteName(): string | undefined {
  const context =
    (NavigationRouteContext as React.Context<{ name: string } | undefined> | undefined) ??
    NoRouteContext;
  return useContext(context)?.name;
}

function readStack(navigation: ScopeNavigation | undefined): CalendarScopeStack | null {
  try {
    const state = navigation?.getState?.() as Partial<CalendarScopeStack> | undefined;
    if (!state || !Array.isArray(state.routes) || typeof state.index !== 'number') return null;
    return state as CalendarScopeStack;
  } catch {
    return null;
  }
}

/**
 * Move from one calendar scope to another inside the current stack. Returns false when
 * this stack cannot host the scope (the caller decides what to do instead).
 */
export function switchCalendarScope(
  navigation: ScopeNavigation | undefined,
  current: CalendarScope,
  next: CalendarScope,
): boolean {
  const step = calendarScopeStep(readStack(navigation), current, next);
  if (step.kind === 'back') navigation?.goBack?.();
  else if (step.kind === 'replace') navigation?.dispatch?.(StackActions.replace(step.route));
  else if (step.kind === 'push') navigation?.dispatch?.(StackActions.push(step.route));
  else return step.kind === 'stay';
  return true;
}

/**
 * 校園／個人／課表 switch shown at the top of 校園行事曆, 個人行事曆 and 我的課表.
 * It switches in place inside the current tab: Back returns to the previous scope.
 * Only scopes that this stack can open are offered, so a press never jumps to another tab.
 */
export function CalendarScopeSwitch({ scope }: { scope: CalendarScope }) {
  const styles = useThemeStyleSheet(createStyles);
  const haptics = useHaptics();
  const routeName = useOptionalRouteName();
  const navigation = useNavigation() as ScopeNavigation;
  // On a stack screen the route decides (a calendar draft that reuses a screen shows no switch).
  const current = routeName ? calendarScopeForRoute(routeName) : scope;
  if (!current) return null;
  const available = availableCalendarScopes(readStack(navigation), current);
  if (available.length < 2) return null;

  const select = (next: CalendarScope) => {
    if (switchCalendarScope(navigation, current, next)) haptics.selection();
  };

  return (
    <View
      testID="calendar-scope-switch"
      accessibilityRole="tablist"
      accessibilityLabel="行事曆範圍"
      style={styles.row}
    >
      {calendarScopes
        .filter((item) => available.includes(item.id))
        .map((item) => {
          const selected = item.id === current;
          return (
            <ActionPressable
              key={item.id}
              testID={`calendar-scope-${item.id}`}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityHint={selected ? undefined : item.hint}
              accessibilityState={{ selected }}
              pressScale={1}
              onPress={() => {
                if (!selected) select(item.id);
              }}
              style={[styles.option, selected && styles.selected]}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.6}
                style={[styles.label, selected && styles.selectedLabel]}
              >
                {item.short}
              </Text>
            </ActionPressable>
          );
        })}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    option: {
      minHeight: 44,
      minWidth: 64,
      paddingHorizontal: 18,
      paddingVertical: 10,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: theme.radius.full,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    selected: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
    label: { fontSize: 15, lineHeight: 22, fontWeight: '500', color: theme.colors.text },
    selectedLabel: { fontWeight: '700', color: theme.colors.accent },
  });
