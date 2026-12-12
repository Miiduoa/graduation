import React from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { ActionButton, EntryGroup, EntryRow, SectionHeading } from '../../ui/kit';

export type SheetOption<Id extends string> = { id: Id; label: string };

/** Bottom sheet chooser for the FieldPicker inputs (dates, leave kind, course, item). */
export function OptionSheet<Id extends string>({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
  testID,
}: {
  visible: boolean;
  title: string;
  options: ReadonlyArray<SheetOption<Id>>;
  selected?: Id | null;
  onSelect: (id: Id) => void;
  onClose: () => void;
  testID?: string;
}) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="關閉"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: theme.colors.overlay }}
      />
      <View
        testID={testID}
        style={{
          maxHeight: '70%',
          backgroundColor: theme.colors.bg,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: insets.bottom + 16,
          gap: 12,
        }}
      >
        <SectionHeading title={title} />
        <ScrollView contentContainerStyle={{ gap: 12 }}>
          <EntryGroup>
            {options.map((option) => (
              <EntryRow
                key={option.id}
                name={option.label}
                selected={option.id === selected}
                onPress={() => {
                  onSelect(option.id);
                  onClose();
                }}
                testID={testID ? `${testID}-${option.id}` : undefined}
              />
            ))}
          </EntryGroup>
        </ScrollView>
        <ActionButton label="取消" variant="ghost" onPress={onClose} />
      </View>
    </Modal>
  );
}
