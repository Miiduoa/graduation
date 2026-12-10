import React, { useContext, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, TextInput, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentCoverageLine } from '@campus/shared/src/agentMind';
import { agentDayStart, agentReachDay, agentWhen } from '@campus/shared/src/agentPerception';
import {
  agentReminderCancelLabel,
  agentReminderRepeatLabel,
  agentReminderTextAt,
  upcomingAgentReminders,
} from '@campus/shared/src/agentReminders';
import { describeAgentWatch } from '@campus/shared/src/agentWatch';
import { isSchoolNavigationReady, rootNavigateNested, rootNavigateNested2 } from '../../app/rootNavigation';
import {
  AGENT_SETTINGS_SCREEN,
  agentHrefOpens,
  agentRouteForHref,
} from '../../services/agentPerception/routes';
import { useOptionalAgentPerception } from '../../state/agentPerceptionContext';
import { AICard } from '../../ui/aiFirst';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Items shown before 「顯示全部」. */
const SHORT_LIST = 3;
/** Looking at the card for this long counts as having seen what is on it. */
export const AGENT_SEEN_AFTER_MS = 1200;
/** Longer than any sentence the phone understands; the rest is the conversation's business. */
const SAY_MAX = 200;

/**
 * 「明天早上」 as people mean it: 08:00 Taipei on the next day, except in the small hours,
 * when the morning that is coming is today's. Same rule as the web AgentNoticed.
 */
export function agentNextMorning(now: number): number {
  const today = agentDayStart(now);
  return now < today + 5 * HOUR ? today + 8 * HOUR : today + DAY + 8 * HOUR;
}

/** Why a domain is missing on the phone (the notes collect.ts writes); shown after 「沒有接上」. */
const MISSING_REASON: Record<string, string> = {
  needs_school_login: '需要以學校帳號登入',
  not_connected: '登入學校帳號後才讀得到',
  no_source_on_phone: '這支手機上沒有這項資料',
};

/** How one source reads on the phone, in the card's 「我看得到的資料」 line and on the settings screen. */
export function agentCoverageStatusText(line: Pick<AgentCoverageLine, 'status' | 'note'>): string {
  if (line.status === 'unavailable') return '暫時讀不到';
  if (line.status === 'off') return '已關閉';
  if (line.status === 'missing') {
    const reason = MISSING_REASON[line.note];
    return reason ? `沒有接上，${reason}` : '沒有接上';
  }
  return line.status === 'partial' ? '部分' : '';
}

/**
 * For a source that lists only a window ahead (the phone's coursework: what is due within seven
 * days): 「・只列到週日截止的項目」. '' for every other source.
 */
export function agentCoverageReachText(line: Pick<AgentCoverageLine, 'status' | 'until'>, now: number): string {
  if (line.until === undefined || (line.status !== 'ready' && line.status !== 'partial')) return '';
  const day = agentReachDay(line.until, now);
  if (!day) return '・只列出近期截止的項目';
  return `・只列到${/^\d/.test(day) ? ` ${day}` : day}截止的項目`;
}

/**
 * Whether the card is on screen: its screen is focused and the app is in the foreground.
 * Without a navigator around it (tests, a host that has none) the screen counts as focused.
 * 'inactive' is transient on iOS (app switcher, Control Center) and is ignored.
 */
function useOnScreen(visible: boolean): boolean {
  const navigation = useContext(NavigationContext) as
    | {
        isFocused?: () => boolean;
        addListener?: (event: 'focus' | 'blur', listener: () => void) => (() => void) | undefined;
      }
    | undefined;
  const [focused, setFocused] = useState(() =>
    typeof navigation?.isFocused === 'function' ? navigation.isFocused() : true,
  );
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') return;
    if (typeof navigation.isFocused === 'function') setFocused(navigation.isFocused());
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      offFocus?.();
      offBlur?.();
    };
  }, [navigation]);
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') setForeground(true);
      else if (next === 'background') setForeground(false);
    });
    return () => subscription.remove();
  }, []);
  return visible && focused && foreground;
}

type ButtonProps = {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'plain' | 'chip';
  testID?: string;
};

function CardButton({
  label,
  accessibilityLabel,
  onPress,
  disabled = false,
  tone = 'plain',
  testID,
  s,
}: ButtonProps & { s: ReturnType<typeof createStyles> }) {
  return (
    <ActionPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        tone === 'primary' && s.primary,
        tone === 'chip' && s.chip,
        pressed && !disabled && (tone === 'primary' ? s.primaryPressed : s.pressed),
        disabled && s.disabled,
      ]}
    >
      <Text style={[s.buttonText, tone === 'primary' && s.primaryText]}>{label}</Text>
    </ActionPressable>
  );
}

/**
 * What the user said to the card, and what came back.
 */
type Answer = { question: string; reply: AgentAskReply };

/**
 * 「nuni 注意到」 on the phone: a short brief, the things worth attention with one-tap answers,
 * and the standing instructions the user gave. Port of apps/web AgentNoticed.tsx; everything it
 * shows was read on this phone. Renders nothing where the provider is not mounted or has not
 * finished its first look.
 */
export function AgentNoticedCard({
  placement,
  onOpenSettings,
  nav,
  visible = true,
  onAsk,
  onOpenHref,
  withField = false,
}: {
  /** 'settings' is the "nuni 注意到" screen itself: the switches are right under the card. */
  placement: 'today' | 'assistant' | 'settings';
  /** Open the "nuni 注意到" settings. Left out where the card already sits on that screen. */
  onOpenSettings?: () => void;
  /** Which navigation the card lives in. Today is in the school navigation; elsewhere it is detected. */
  nav?: 'school' | 'public';
  /** The surface holding the card is open (an assistant panel, say). Defaults to true. */
  visible?: boolean;
  /**
   * Hand a sentence the phone cannot answer by itself to a conversation.
   * Returning false says it was not taken.
   */
  onAsk?: (question: string) => boolean | void;
  /** Open an engine link; by default the card follows agentRouteForHref in its own navigation. */
  onOpenHref?: (href: string | null) => void;
  /** Give the card a text field of its own, for a surface with no conversation to type into. */
  withField?: boolean;
}) {
  const s = useThemeStyleSheet(createStyles);
  const perception = useOptionalAgentPerception();
  const navigation = useContext(NavigationContext) as
    | { navigate?: (screen: string, params?: Record<string, unknown>) => void }
    | undefined;
  const [expanded, setExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asking, setAsking] = useState('');
  /** Items that were new during this viewing keep their mark until the card leaves the screen. */
  const [fresh, setFresh] = useState<string[]>([]);
  /** One line read out politely: what 「不要記這個」 dropped, or why a sentence went nowhere. */
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');

  // The provider reports "not ready" for at least one render whenever the account or campus changes.
  // Whatever the card holds from the previous identity must not be shown to the next one.
  const ready = !!perception?.ready;
  const [wasReady, setWasReady] = useState(ready);
  if (ready !== wasReady) {
    setWasReady(ready);
    if (!ready) {
      setAnswer(null);
      setAsking('');
      setFresh([]);
      setNote('');
      setTyped('');
      setExpanded(false);
      setMoreOpen(false);
    }
  }
  /** Bumped when the identity goes away, so an answer that arrives later is dropped. */
  const generation = useRef(0);
  useEffect(() => {
    if (!ready) generation.current += 1;
  }, [ready]);
  /** A second tap before React re-rendered the disabled buttons must not send a second question. */
  const pending = useRef(false);

  const onScreen = useOnScreen(visible);
  const shownRecords = perception?.ready
    ? expanded
      ? perception.active
      : perception.active.slice(0, SHORT_LIST)
    : [];
  // Only what is on screen counts as seen: items folded behind 「顯示全部」 keep their mark.
  const newKey = shownRecords
    .filter((record) => record.state === 'new')
    .map((record) => record.id)
    .join('\n');
  const markSeen = perception?.markSeen;
  useEffect(() => {
    if (!onScreen || !newKey || !markSeen) return;
    const ids = newKey.split('\n');
    const timer = setTimeout(() => {
      setFresh((current) => [...new Set([...current, ...ids])]);
      markSeen(ids);
    }, AGENT_SEEN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [onScreen, newKey, markSeen]);
  useEffect(() => {
    if (!onScreen) return;
    return () => setFresh([]);
  }, [onScreen]);

  if (!perception?.ready || !perception.state || !perception.brief) return null;
  const { state, brief, active, now, enabled } = perception;
  const paused = state.pausedUntil !== null && state.pausedUntil > now;
  const reminders = upcomingAgentReminders(state.reminders, now);
  const seeing = perception.coverage.filter(
    (line) => line.status === 'ready' || line.status === 'partial',
  );
  const blind = perception.coverage.filter(
    (line) => line.status !== 'ready' && line.status !== 'partial',
  );
  const status = !enabled
    ? '已關閉'
    : paused
      ? `暫停到 ${agentWhen(state.pausedUntil!, now)}`
      : perception.newCount
        ? `${perception.newCount} 件新的事`
        : active.length
          ? `${active.length} 件事`
          : '目前沒有新的事';
  const scheduled = state.settings.systemNotify && perception.notificationPermission === 'granted';

  const navKind: 'school' | 'public' =
    nav ?? (placement === 'today' || isSchoolNavigationReady() ? 'school' : 'public');
  const routeContext = {
    nav: navKind,
    schoolId: perception.identity?.schoolId ?? state.schoolId,
  };
  /**
   * A link worth a button here: it has a page of its own in this navigation, and that page is not
   * the screen the card already sits on.
   */
  const opens = (href: string | null): href is string =>
    agentHrefOpens(href, routeContext) &&
    !(
      placement === 'settings' &&
      agentRouteForHref(href, routeContext).screen === AGENT_SETTINGS_SCREEN
    );
  const openHref = (href: string | null) => {
    if (onOpenHref) {
      onOpenHref(href);
      return;
    }
    const route = agentRouteForHref(href, routeContext);
    if (route.nav === 'school') {
      if (route.nest) rootNavigateNested2(route.tab, route.nest, route.screen, route.params);
      else rootNavigateNested(route.tab, route.screen, route.params);
    }
    else navigation?.navigate?.(route.screen, route.params);
  };

  /** Hand a sentence on to the conversation. False, with a line saying so: nothing took it. */
  const handOn = (question: string): boolean => {
    const taken = onAsk ? onAsk(question) !== false : false;
    setNote(
      taken
        ? ''
        : '這句話我在這支手機上還處理不了。可以問課表、待繳、提醒，或交代我留意、提醒、記住一件事。',
    );
    return taken;
  };

  /** Resolves true when the sentence was taken: answered here, or handed on. */
  const ask = async (question: string): Promise<boolean> => {
    if (asking || pending.current) return false;
    // Whatever is said or tapped next closes a question the phone left open, unless it answers it.
    perception.heard(question);
    if (!perception.canAnswer(question)) return handOn(question);
    pending.current = true;
    setAsking(question);
    setNote('');
    const asked = generation.current;
    try {
      const reply = await perception.ask(question);
      // Someone else's by now: there is nothing left here to keep or to say.
      if (asked !== generation.current) return true;
      if (!reply) return handOn(question);
      setAnswer({ question, reply });
      return true;
    } catch {
      return asked === generation.current ? handOn(question) : true;
    } finally {
      pending.current = false;
      if (asked === generation.current) setAsking('');
    }
  };

  const say = () => {
    const sentence = typed.trim();
    if (!sentence || asking || pending.current) return;
    // The sentence leaves the field only once something has taken it, so it is never lost.
    const sent = (taken: boolean) => {
      if (taken) setTyped((current) => (current.trim() === sentence ? '' : current));
    };
    if (perception.canAnswer(sentence)) void ask(sentence).then(sent);
    else {
      perception.heard(sentence);
      sent(handOn(sentence));
    }
  };

  return (
    <AICard
      title="nuni 注意到"
      badge={status}
      badgeTone={enabled && perception.badgeCount ? 'ai' : 'muted'}
    >
      {!enabled ? (
        <View style={s.block}>
          <Text style={s.body}>{brief.headline}</Text>
          <CardButton
            s={s}
            label="打開持續留意"
            tone="primary"
            onPress={() => perception.updateSettings({ enabled: true })}
          />
        </View>
      ) : (
        <View style={s.block}>
          <Text style={s.headline}>
            {brief.greeting}。{brief.headline}
          </Text>
          {brief.away ? <Text style={s.meta}>{brief.away}</Text> : null}
          {brief.lines.length > 0 ? (
            <View accessibilityLabel="今天的整理" style={s.lines}>
              {brief.lines.map((line) => (
                <Text key={line} style={s.body}>
                  ・{line}
                </Text>
              ))}
            </View>
          ) : null}
          {shownRecords.length > 0 ? (
            <View accessibilityLabel="需要留意的事" testID="agent-noticed-items" style={s.items}>
              {shownRecords.map((record) => {
                const isNew = record.state === 'new' || fresh.includes(record.id);
                return (
                  <View key={record.id} testID={`agent-noticed-item-${record.id}`} style={s.item}>
                    <View style={s.itemTitleRow}>
                      {isNew ? (
                        <Text accessibilityLabel="新" style={s.mark}>
                          新
                        </Text>
                      ) : null}
                      <Text style={s.itemTitle}>{record.title}</Text>
                    </View>
                    {record.body ? <Text style={s.body}>{record.body}</Text> : null}
                    {record.reason ? <Text style={s.meta}>{record.reason}</Text> : null}
                    <View style={s.actions}>
                      {opens(record.href) ? (
                        <CardButton
                          s={s}
                          label="開啟"
                          accessibilityLabel={`開啟：${record.title}`}
                          onPress={() => {
                            perception.open(record.id);
                            openHref(record.href);
                          }}
                        />
                      ) : null}
                      {record.ask ? (
                        <CardButton
                          s={s}
                          label={record.ask}
                          disabled={!!asking}
                          onPress={() => void ask(record.ask!)}
                        />
                      ) : null}
                      <CardButton
                        s={s}
                        label="知道了"
                        accessibilityLabel={`知道了：${record.title}`}
                        onPress={() => perception.act({ type: 'dismiss', id: record.id })}
                      />
                      <CardButton
                        s={s}
                        label="一小時後再說"
                        accessibilityLabel={`一小時後再說：${record.title}`}
                        onPress={() =>
                          perception.act({
                            type: 'snooze',
                            id: record.id,
                            until: Date.now() + HOUR,
                          })
                        }
                      />
                      <CardButton
                        s={s}
                        label="不再提醒這件事"
                        accessibilityLabel={`不再提醒這件事：${record.title}`}
                        onPress={() => perception.act({ type: 'mute', id: record.id })}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
          {active.length > SHORT_LIST ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel={expanded ? '只看最重要的' : `顯示全部 ${active.length} 件`}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded(!expanded)}
              style={s.link}
            >
              <Text style={s.linkText}>
                {expanded ? '只看最重要的' : `顯示全部 ${active.length} 件`}
              </Text>
            </ActionPressable>
          ) : null}
          {brief.suggestions.length > 0 ? (
            <View
              accessibilityLabel="可以直接問"
              testID="agent-noticed-suggestions"
              style={s.chips}
            >
              {brief.suggestions.map((question) => (
                <CardButton
                  s={s}
                  key={question}
                  label={question}
                  tone="chip"
                  disabled={!!asking}
                  onPress={() => void ask(question)}
                />
              ))}
            </View>
          ) : null}
          {withField ? (
            <View style={s.say}>
              <Text style={s.meta}>交代或詢問 nuni</Text>
              <View style={s.sayRow}>
                <TextInput
                  accessibilityLabel="交代或詢問 nuni"
                  value={typed}
                  maxLength={SAY_MAX}
                  autoCorrect={false}
                  returnKeyType="send"
                  placeholder="例如：明天早上八點提醒我帶報告"
                  placeholderTextColor={theme.colors.muted}
                  onChangeText={setTyped}
                  onSubmitEditing={say}
                  style={s.input}
                />
                <CardButton
                  s={s}
                  label="送出"
                  tone="primary"
                  disabled={!typed.trim() || !!asking}
                  onPress={say}
                />
              </View>
            </View>
          ) : null}
          <View accessibilityLiveRegion="polite">
            {note ? <Text style={s.meta}>{note}</Text> : null}
            {answer ? (
              <View testID="agent-noticed-answer" style={s.answer}>
                <Text style={s.meta}>{answer.question}</Text>
                <Text style={s.body}>{answer.reply.text}</Text>
                {answer.reply.links.some((link) => opens(link.href)) ? (
                  <View style={s.actions}>
                    {answer.reply.links.filter((link) => opens(link.href)).map((link) => (
                      <CardButton
                        s={s}
                        key={`${link.href}\n${link.label}`}
                        label={link.label}
                        onPress={() => openHref(link.href)}
                      />
                    ))}
                  </View>
                ) : null}
                {answer.reply.saved.length > 0 ? (
                  <View style={s.actions}>
                    <CardButton
                      s={s}
                      label="不要記這個"
                      accessibilityLabel={`不要記這個：${answer.reply.saved.map((memory) => memory.text).join('、')}`}
                      onPress={() => {
                        perception.forget(answer.reply.saved.map((memory) => memory.id));
                        setNote(
                          `好，不記了：${answer.reply.saved.map((memory) => memory.text).join('、')}。`,
                        );
                        setAnswer(null);
                      }}
                    />
                  </View>
                ) : null}
                {answer.reply.basis ? <Text style={s.meta}>{answer.reply.basis}</Text> : null}
                {answer.reply.suggestions.length > 0 ? (
                  <View
                    accessibilityLabel="接著可以問"
                    testID="agent-noticed-follow-ups"
                    style={s.chips}
                  >
                    {answer.reply.suggestions.map((question) => (
                      <CardButton
                        s={s}
                        key={question}
                        label={question}
                        tone="chip"
                        disabled={!!asking}
                        onPress={() => void ask(question)}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel={`交代給我的事與資料來源，${state.watches.length} 個留意・${reminders.length} 個提醒・記得 ${state.memories.length} 件事`}
            accessibilityState={{ expanded: moreOpen }}
            onPress={() => setMoreOpen(!moreOpen)}
            style={s.summary}
          >
            <Text style={s.summaryTitle}>交代給我的事與資料來源</Text>
            <Text style={s.meta}>
              {state.watches.length} 個留意・{reminders.length} 個提醒・記得 {state.memories.length}{' '}
              件事
            </Text>
          </ActionPressable>
          {moreOpen ? (
            <View testID="agent-noticed-more" style={s.block}>
              {state.watches.length > 0 ? (
                <View style={s.block}>
                  <Text accessibilityRole="header" style={s.subheading}>
                    正在留意
                  </Text>
                  {state.watches.map((watch) => (
                    <View key={watch.id} style={s.row}>
                      <View style={s.rowText}>
                        <Text style={s.rowTitle}>{watch.text}</Text>
                        <Text style={s.meta}>{describeAgentWatch(watch)}</Text>
                      </View>
                      <CardButton
                        s={s}
                        label="不再留意"
                        accessibilityLabel={`不再留意：${watch.text}`}
                        onPress={() => perception.unwatch([watch.id])}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
              {reminders.length > 0 ? (
                <View style={s.block}>
                  <Text accessibilityRole="header" style={s.subheading}>
                    提醒
                  </Text>
                  {reminders.map((reminder) => (
                    <View key={reminder.id} style={s.row}>
                      <View style={s.rowText}>
                        <Text style={s.rowTitle}>{agentReminderTextAt(reminder, now)}</Text>
                        <Text style={s.meta}>
                          {agentWhen(reminder.at, now)}
                          {reminder.repeat
                            ? `・${agentReminderRepeatLabel(reminder.repeat)}重複`
                            : ''}
                        </Text>
                      </View>
                      <CardButton
                        s={s}
                        label="取消"
                        accessibilityLabel={agentReminderCancelLabel(reminder, now)}
                        onPress={() => perception.cancelReminders([reminder.id])}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
              {!state.watches.length && !reminders.length ? (
                <Text style={s.body}>
                  還沒有交代的事。可以直接說「幫我留意獎學金的公告」或「明天早上八點提醒我帶報告」。
                </Text>
              ) : null}
              <Text accessibilityRole="header" style={s.subheading}>
                我看得到的資料
              </Text>
              <Text style={s.body}>
                {seeing.length
                  ? `這支手機上的${seeing.map((line) => `${line.label}${line.status === 'partial' ? '（部分）' : ''}`).join('、')}。`
                  : '目前還沒有讀到任何資料。'}
                {blind.length > 0
                  ? `還看不到：${blind.map((line) => `${line.label}（${agentCoverageStatusText(line)}）`).join('、')}。`
                  : ''}
              </Text>
              <Text style={s.meta}>
                {scheduled
                  ? '只在 nuni 開著時留意新的變化，下次打開才會看到；已經排好的系統通知，App 關著也會照時間送達。內容只存在這支手機。'
                  : '只在 nuni 開著時留意新的變化，下次打開才會看到。內容只存在這支手機。'}
              </Text>
              <Text style={s.meta}>
                暫停只停下 nuni 主動提起的事；你自己設的提醒仍會照時間出現。
              </Text>
              <View style={s.actions}>
                {paused ? (
                  <CardButton s={s} label="恢復主動提醒" onPress={() => perception.pause(null)} />
                ) : (
                  <>
                    <CardButton
                      s={s}
                      label="暫停一小時"
                      onPress={() => perception.pause(Date.now() + HOUR)}
                    />
                    <CardButton
                      s={s}
                      label="暫停到明天早上"
                      onPress={() => perception.pause(agentNextMorning(Date.now()))}
                    />
                  </>
                )}
                <CardButton
                  s={s}
                  label="重新看一次"
                  onPress={() => void perception.refresh().catch(() => undefined)}
                />
                {onOpenSettings ? (
                  <CardButton s={s} label="留意與通知設定" onPress={onOpenSettings} />
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      )}
    </AICard>
  );
}

const createStyles = () =>
  StyleSheet.create({
    block: { gap: 8 },
    headline: { color: theme.colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
    body: { color: theme.colors.text, fontSize: 14, lineHeight: 21 },
    meta: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
    lines: { gap: 2 },
    items: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    item: {
      gap: 4,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    itemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    itemTitle: {
      color: theme.colors.text,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '600',
      flexShrink: 1,
    },
    mark: {
      color: theme.colors.accent,
      backgroundColor: theme.colors.accentSoft,
      fontSize: 11,
      fontWeight: '700',
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 4,
      overflow: 'hidden',
    },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    button: {
      minHeight: 44,
      minWidth: 44,
      maxWidth: '100%',
      paddingHorizontal: 12,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    chip: { borderRadius: theme.radius.md },
    primary: {
      backgroundColor: theme.colors.accent,
      borderColor: theme.colors.accent,
      alignSelf: 'flex-start',
    },
    primaryPressed: { backgroundColor: theme.colors.accentHover },
    pressed: { backgroundColor: theme.colors.surfaceInteractive },
    disabled: { opacity: 0.5 },
    buttonText: {
      color: theme.colors.accent,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      textAlign: 'center',
    },
    primaryText: { color: theme.colors.onAccent },
    link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    linkText: { color: theme.colors.accent, fontSize: 13, lineHeight: 19, fontWeight: '600' },
    say: { gap: 4 },
    sayRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    input: {
      flex: 1,
      minHeight: 44,
      color: theme.colors.text,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
    },
    answer: {
      gap: 6,
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.surface2,
    },
    summary: {
      minHeight: 44,
      justifyContent: 'center',
      paddingVertical: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    summaryTitle: { color: theme.colors.accent, fontSize: 14, lineHeight: 20, fontWeight: '600' },
    subheading: { color: theme.colors.text, fontSize: 14, lineHeight: 20, fontWeight: '700' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { color: theme.colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  });
