import React from 'react';
import { Text, View } from 'react-native';
import type { AgentDeviceReplyData } from '../../features/campusAssistant';
import { AIButton, aiTokens } from '../../ui/aiFirst';

/**
 * What accompanies an answer the assistant gave from this phone ("nuni 注意到"): where to go, what
 * it just noted (with a way to take that back), where the answer came from, and what to ask next.
 * Port of apps/web/src/features/nuni/assistant/AssistantPerceptionReply.tsx. All of it stays on
 * the phone; renders nothing when there is nothing to add to the text.
 */
export function AgentDeviceReply({
  reply,
  onOpenHref,
  onSuggest,
  onUndo,
  undone = false,
  disabled = false,
}: {
  reply: AgentDeviceReplyData;
  /** Opens an engine link ("/timetable", "/announcements/<id>", ...) in the surrounding navigation. */
  onOpenHref: (href: string) => void;
  /** Offered on the latest answer only, so old answers do not pile up buttons. */
  onSuggest?: (phrase: string) => void;
  /** Forgets what this turn noted; offered while something noted is still kept. */
  onUndo?: () => void;
  /** Something this turn noted was taken back. */
  undone?: boolean;
  disabled?: boolean;
}) {
  const links = reply.links.filter((link) => !!link?.href && !!link.label);
  const suggestions = onSuggest ? reply.suggestions.filter((phrase) => !!phrase?.trim()) : [];
  const { saved, basis } = reply;
  if (!links.length && !saved.length && !basis && !undone && !suggestions.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 10 }}>
      {links.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {links.map((link) => (
            <AIButton key={link.href + ':' + link.label} label={link.label} variant="ghost" size="sm"
              disabled={disabled} onPress={() => onOpenHref(link.href)} />
          ))}
        </View>
      )}
      {saved.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text selectable style={{ color: aiTokens.textSecondary, fontSize: 14, lineHeight: 21 }}>
            已記在這支手機：{saved.map((memory) => memory.text).join('；')}
          </Text>
          {onUndo && (
            <AIButton label="不要記這個" variant="ghost" size="sm" disabled={disabled}
              // A conversation can hold several of these: each one names what it takes back.
              accessibilityLabel={`不要記這個：${saved.map((memory) => memory.text).join('、')}`}
              style={{ alignSelf: 'flex-start' }} onPress={onUndo} />
          )}
        </View>
      )}
      {undone && (
        <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 20 }}>
          已取消，這件事不會被記住。
        </Text>
      )}
      {!!basis && <Text style={{ color: aiTokens.muted, fontSize: 12, lineHeight: 18 }}>{basis}</Text>}
      {suggestions.length > 0 && (
        <View accessibilityLabel="接著問" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {suggestions.map((phrase) => (
            <AIButton key={phrase} label={phrase} variant="ghost" size="sm" disabled={disabled}
              onPress={() => onSuggest?.(phrase)} />
          ))}
        </View>
      )}
    </View>
  );
}
