import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ComposerChip } from './ComposerChip';

type Props = {
  /** Starter questions. Picking one only fills the draft; it is never sent from here. */
  prompts?: readonly string[];
  onPick: (prompt: string) => void;
  /** Adds a trailing 探索用法 chip that opens Explore. */
  onExplore?: () => void;
  /** Spoken before each prompt, e.g. 「填入問題：」. */
  labelPrefix: string;
};

/**
 * Starter chips under WorkspaceStart's composer. Same pills as the Today composer
 * (QuickCampusEntry): visible at once, no 「問題範例」 disclosure, one wrapping row.
 */
export function WorkspaceSuggestions({ prompts, onPick, onExplore, labelPrefix }: Props) {
  if (!prompts?.length && !onExplore) return null;
  return (
    <View style={styles.row}>
      {prompts?.map((prompt) => (
        <ComposerChip
          key={prompt}
          label={prompt}
          accessibilityLabel={labelPrefix + prompt}
          accessibilityHint="填入後可編輯問題。"
          onPress={() => onPick(prompt)}
        />
      ))}
      {onExplore ? (
        <ComposerChip
          label="探索用法"
          icon="arrow-forward"
          accessibilityLabel="探索更多 nuni 用法"
          onPress={onExplore}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
});
