import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useOptionalNuniSession } from '../state/nuniSession';
import { PlatformAssistantPermissions } from './PlatformAssistantPermissions';
import { nativeAssistantError, type NativeAssistantV2Client } from '../services/nativeAssistantV2';

type Props = {
  client: NativeAssistantV2Client; consent: boolean; disabled: boolean; onConsent(value: boolean): void;
  onOpenPermissions?(): void;
};
export function NativeAssistantControls(props: Props) {
  const binding = useRef({ client: props.client, generation: 0 });
  if (binding.current.client !== props.client) binding.current = { client: props.client, generation: binding.current.generation + 1 };
  if (!props.client.isCurrent()) return null;
  return <ScopedNativeAssistantControls key={binding.current.generation} {...props} />;
}
function ScopedNativeAssistantControls({ client, consent, disabled, onConsent, onOpenPermissions }: Props) {
  useThemeVersion();
  const auth = useOptionalNuniSession();
  const [review, setReview] = useState(false), [settings, setSettings] = useState(false);
  const [checking, setChecking] = useState(false), [error, setError] = useState('');
  const mounted = useRef(true), operation = useRef<AbortController | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; operation.current?.abort(); }; }, []);
  const current = () => mounted.current && client.isCurrent();
  const enable = async () => {
    if (disabled || operation.current || !current()) return;
    const controller = new AbortController(); operation.current = controller;
    setChecking(true); setError('');
    try {
      const capability = await client.capability(controller.signal);
      if (!current() || operation.current !== controller || controller.signal.aborted) return;
      if (!capability.ready) { setError('目前無法使用雲端助理，可繼續使用手機功能。'); return; }
      onConsent(true); setReview(false);
    } catch (failure) { if (current() && operation.current === controller) setError(nativeAssistantError(failure)); }
    finally { if (operation.current === controller) { operation.current = null; if (current()) setChecking(false); } }
  };
  if (!client.isCurrent()) return null;
  return <View style={{ marginHorizontal: 16, marginBottom: 12, gap: 10 }}>
    {review ? <>
      <Text accessibilityRole="header" style={{ color: aiTokens.text, fontWeight: '600', fontSize: 17 }}>先確認資料使用</Text>
      {/* ui-gate: allow-helper-copy — Figma N43 data-transfer consent, only shown while choosing cloud mode. */}
      <Text style={{ color: aiTokens.text, lineHeight: 23 }}>
        使用雲端助理會將這段對話的問題，以及完成要求所需的校園資料傳給雲端 AI。每筆寫入都會先顯示內容，等你確認後才送出。
      </Text>
      <AIButton label={checking ? '正在確認服務…' : '同意並使用雲端助理'} disabled={disabled || checking} onPress={() => void enable()} />
      <AIButton label="繼續使用手機功能" variant="ghost" disabled={checking} onPress={() => { if (current()) setReview(false); }} />
    </> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <AIButton label={consent ? '改用手機功能' : '使用雲端助理'} variant="ghost" disabled={disabled}
        onPress={() => { if (!current()) return; if (consent) onConsent(false); else setReview(true); }} />
      <AIButton label={settings ? '收合助理權限' : '助理權限'} variant="ghost" disabled={disabled}
        onPress={() => { if (current()) { if (auth) setSettings(value => !value); else onOpenPermissions?.(); } }} />
    </View>}
    {settings && auth ? <PlatformAssistantPermissions auth={auth} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
  </View>;
}
