/* eslint-disable */
import React, { useEffect, useRef, useCallback } from 'react';
import {
  Animated,
  Dimensions,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from './navigationTheme';
import { theme, softShadowStyle } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

function useSafeInsets() {
  const context = React.useContext(SafeAreaInsetsContext);
  return context ?? { top: 0, bottom: 0, left: 0, right: 0 };
}

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
/** How long the sheet takes to leave before the caller hears that it closed. */
const CLOSE_MS = 300;

/**
 * Where a released drag settles: the index of a snap point, or 'close'.
 * `rests` are the resting offsets of the snap points, smallest snap point first.
 */
export function settleAfterDrag(
  rests: number[],
  from: number,
  dy: number,
  vy: number,
  sheetHeight: number,
): number | 'close' {
  const y = Math.max(0, rests[from] + dy);
  const lowest = Math.max(...rests);
  // A flick down closes it, and so does dragging away half of what was showing.
  if (vy > 0.5 || y - lowest > (sheetHeight - lowest) / 2) return 'close';
  if (vy < -0.5 && from < rests.length - 1) return from + 1;
  let closest = 0;
  for (let i = 1; i < rests.length; i++) {
    if (Math.abs(y - rests[i]) < Math.abs(y - rests[closest])) closest = i;
  }
  return closest;
}

type BottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  /** Fractions of the screen height, smallest first. The sheet opens at the first. */
  snapPoints?: number[];
  enableDrag?: boolean;
  showHandle?: boolean;
  showCloseButton?: boolean;
  closeOnBackdrop?: boolean;
  footer?: React.ReactNode;
};

export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  snapPoints = [0.5],
  enableDrag = true,
  showHandle = true,
  showCloseButton = false,
  closeOnBackdrop = true,
  footer,
}: BottomSheetProps) {
  useThemeVersion();
  const insets = useSafeInsets();
  const reducedMotion = useReducedMotion();
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const currentSnapIndex = useRef(0);
  const sheetHeight = useRef(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The sheet is pinned to the bottom edge and may grow to its largest snap point,
  // so that point rests at 0 and a smaller one rests lower by the difference.
  const largest = Math.max(...snapPoints);
  const maxSheetHeight = SCREEN_HEIGHT * largest;
  const offsets = snapPoints.map((point) => SCREEN_HEIGHT * (largest - point));

  // The drag handlers are created once; they read the current props from here.
  const latest = useRef({ enableDrag, offsets, maxSheetHeight, onClose, reducedMotion });
  latest.current = { enableDrag, offsets, maxSheetHeight, onClose, reducedMotion };

  const moveTo = useCallback(
    (toValue: number) => {
      const backdrop = toValue >= SCREEN_HEIGHT ? 0 : 1;
      if (latest.current.reducedMotion) {
        translateY.stopAnimation();
        backdropOpacity.stopAnimation();
        translateY.setValue(toValue);
        backdropOpacity.setValue(backdrop);
        return;
      }
      Animated.parallel([
        // Critically damped, so the sheet never lifts off the bottom edge.
        Animated.spring(translateY, { toValue, ...theme.animation.spring, useNativeDriver: true }),
        Animated.timing(backdropOpacity, {
          toValue: backdrop,
          duration: CLOSE_MS / 2,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [backdropOpacity, translateY],
  );

  const close = useCallback(() => {
    if (closeTimer.current) return;
    moveTo(SCREEN_HEIGHT);
    if (latest.current.reducedMotion) {
      latest.current.onClose();
      return;
    }
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      latest.current.onClose();
    }, CLOSE_MS);
  }, [moveTo]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enableDrag,
      onMoveShouldSetPanResponder: (_, gs) => latest.current.enableDrag && Math.abs(gs.dy) > 5,
      onPanResponderMove: (_, gs) => {
        // The sheet follows the finger, and stops rising at its largest snap point.
        const from = latest.current.offsets[currentSnapIndex.current];
        translateY.setValue(Math.max(0, from + gs.dy));
      },
      onPanResponderRelease: (_, gs) => {
        const { offsets: rests, maxSheetHeight: tallest } = latest.current;
        const next = settleAfterDrag(
          rests,
          currentSnapIndex.current,
          gs.dy,
          gs.vy,
          sheetHeight.current || tallest,
        );
        if (next === 'close') {
          close();
          return;
        }
        currentSnapIndex.current = next;
        moveTo(rests[next]);
      },
      // The system took the touch away: settle where the sheet was resting.
      onPanResponderTerminate: () => moveTo(latest.current.offsets[currentSnapIndex.current]),
    }),
  ).current;

  useEffect(() => {
    if (!visible) return;
    currentSnapIndex.current = 0;
    translateY.setValue(SCREEN_HEIGHT);
    backdropOpacity.setValue(0);
    moveTo(latest.current.offsets[0]);
    return () => {
      // Closed by the caller, or unmounted, while it was on its way out.
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = null;
    };
  }, [visible, moveTo, translateY, backdropOpacity]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={close}
      statusBarTranslucent
    >
      <View style={{ flex: 1 }}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.colors.overlay, opacity: backdropOpacity },
          ]}
        >
          {/* A screen reader closes the sheet from the grabber or the close button. */}
          <Pressable
            testID="bottom-sheet-backdrop"
            style={StyleSheet.absoluteFill}
            onPress={closeOnBackdrop ? close : undefined}
            accessible={false}
            importantForAccessibility="no"
          />
        </Animated.View>

        <Animated.View
          testID="bottom-sheet"
          accessibilityViewIsModal
          onLayout={(event) => {
            sheetHeight.current = event.nativeEvent.layout.height;
          }}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            // Several snap points need the full height, so each one shows a known part.
            height: snapPoints.length > 1 ? maxSheetHeight : undefined,
            maxHeight: maxSheetHeight,
            paddingBottom: insets.bottom,
            backgroundColor: theme.colors.surface,
            // iOS Page Sheet：上邊圓角約 24pt（HIG）
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderWidth: 1,
            borderBottomWidth: 0,
            borderColor: theme.colors.border,
            ...softShadowStyle(theme.shadows.soft),
            transform: [{ translateY }],
          }}
        >
          {/* Only the grabber and the title drag the sheet, so its content can scroll. */}
          <View {...panResponder.panHandlers}>
            {showHandle && (
              <View style={{ alignItems: 'center' }}>
                {/* The grabber is a button too, so a sheet without a close button can be
                  closed without dragging. Beside one, a screen reader is offered that. */}
                <Pressable
                  onPress={close}
                  accessible={!showCloseButton}
                  importantForAccessibility={showCloseButton ? 'no' : 'auto'}
                  accessibilityRole="button"
                  accessibilityLabel="關閉"
                  hitSlop={{ top: 10, bottom: 10 }}
                  style={{ width: 64, alignItems: 'center', paddingTop: 8, paddingBottom: 12 }}
                >
                  {/* iOS Grabber：36×5、radius 2.5、tertiaryLabel 50% opacity */}
                  <View
                    style={{
                      width: 36,
                      height: 5,
                      borderRadius: 2.5,
                      backgroundColor: theme.colors.muted,
                      opacity: 0.5,
                    }}
                  />
                </Pressable>
              </View>
            )}

            {(title || showCloseButton) && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 22,
                  paddingBottom: 16,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.colors.border,
                }}
              >
                {title && (
                  <Text
                    accessibilityRole="header"
                    style={{
                      fontSize: 18,
                      fontWeight: '700',
                      color: theme.colors.text,
                      flex: 1,
                      letterSpacing: 0,
                    }}
                  >
                    {title}
                  </Text>
                )}
                {showCloseButton && (
                  <Pressable
                    onPress={close}
                    accessibilityRole="button"
                    accessibilityLabel="關閉"
                    style={({ pressed }) => ({
                      width: 32,
                      height: 32,
                      borderRadius: 16,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
                      marginLeft: 12,
                    })}
                    hitSlop={8}
                  >
                    <Ionicons name="close" size={20} color={theme.colors.muted} />
                  </Pressable>
                )}
              </View>
            )}
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 22, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING }}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {children}
          </ScrollView>

          {footer && (
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'flex-end',
                gap: 12,
                paddingHorizontal: 22,
                paddingVertical: 18,
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
              }}
            >
              {footer}
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

type ActionSheetAction = {
  text: string;
  icon?: string;
  onPress?: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

type ActionSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  actions: ActionSheetAction[];
  cancelText?: string;
};

export function ActionSheet({
  visible,
  onClose,
  title,
  message,
  actions,
  cancelText = '取消',
}: ActionSheetProps) {
  useThemeVersion();
  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={[0.35]} enableDrag showHandle>
      <View>
        {(title || message) && (
          <View
            style={{
              alignItems: 'center',
              paddingBottom: 16,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              marginBottom: 8,
            }}
          >
            {title && (
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: '700',
                  color: theme.colors.text,
                  textAlign: 'center',
                }}
              >
                {title}
              </Text>
            )}
            {message && (
              <Text
                style={{
                  fontSize: 13,
                  color: theme.colors.muted,
                  textAlign: 'center',
                  marginTop: 4,
                  lineHeight: 19,
                }}
              >
                {message}
              </Text>
            )}
          </View>
        )}

        <View style={{ marginBottom: 12 }}>
          {actions.map((action, index) => (
            <Pressable
              key={index}
              onPress={() => {
                action.onPress?.();
                onClose();
              }}
              disabled={action.disabled}
              accessibilityRole="button"
              accessibilityState={{ disabled: action.disabled === true }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 15,
                paddingHorizontal: 16,
                borderRadius: theme.radius.md,
                backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
                opacity: action.disabled ? 0.4 : 1,
              })}
            >
              {action.icon && (
                <Ionicons
                  name={action.icon as any}
                  size={22}
                  color={action.destructive ? theme.colors.danger : theme.colors.text}
                  style={{ marginRight: 14 }}
                />
              )}
              <Text
                style={{
                  fontSize: 16,
                  color: action.destructive ? theme.colors.danger : theme.colors.text,
                  flex: 1,
                  fontWeight: '500',
                }}
              >
                {action.text}
              </Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          style={({ pressed }) => ({
            alignItems: 'center',
            paddingVertical: 15,
            marginTop: 8,
            borderRadius: theme.radius.md,
            backgroundColor: pressed ? theme.colors.surface2 : theme.colors.bg,
          })}
        >
          <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colors.accent }}>
            {cancelText}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

type PickerOption<T> = {
  value: T;
  label: string;
  description?: string;
  icon?: string;
};

type BottomPickerProps<T> = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  options: PickerOption<T>[];
  value?: T;
  onSelect: (value: T) => void;
  multiple?: boolean;
  selectedValues?: T[];
};

export function BottomPicker<T>({
  visible,
  onClose,
  title,
  options,
  value,
  onSelect,
  multiple = false,
  selectedValues = [],
}: BottomPickerProps<T>) {
  useThemeVersion();
  const handleSelect = (v: T) => {
    onSelect(v);
    if (!multiple) onClose();
  };
  const isSelected = (v: T) => (multiple ? selectedValues.some((sv) => sv === v) : value === v);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      snapPoints={[0.5]}
      showCloseButton
    >
      <View>
        {options.map((option, index) => (
          <Pressable
            key={index}
            onPress={() => handleSelect(option.value)}
            accessibilityRole={multiple ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: isSelected(option.value) }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 14,
              paddingHorizontal: 16,
              borderRadius: theme.radius.md,
              marginBottom: 4,
              backgroundColor: isSelected(option.value)
                ? theme.colors.accentSoft
                : pressed
                  ? theme.colors.surface2
                  : 'transparent',
            })}
          >
            {option.icon && (
              <View style={{ width: 32, marginRight: 14 }}>
                <Ionicons
                  name={option.icon as any}
                  size={20}
                  color={isSelected(option.value) ? theme.colors.accent : theme.colors.muted}
                />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 16,
                  color: isSelected(option.value) ? theme.colors.accent : theme.colors.text,
                  fontWeight: isSelected(option.value) ? '600' : '400',
                }}
              >
                {option.label}
              </Text>
              {option.description && (
                <Text style={{ fontSize: 13, color: theme.colors.muted, marginTop: 2 }}>
                  {option.description}
                </Text>
              )}
            </View>
            {isSelected(option.value) && (
              <Ionicons name="checkmark" size={22} color={theme.colors.accent} />
            )}
          </Pressable>
        ))}
      </View>
    </BottomSheet>
  );
}
