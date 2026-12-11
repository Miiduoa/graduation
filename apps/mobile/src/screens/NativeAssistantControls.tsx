import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useOptionalNuniSession } from '../state/nuniSession';
import { PlatformAssistantPermissions } from './PlatformAssistantPermissions';
import { nativeAssistantError, type NativeAssistantV2Client } from '../services/nativeAssistantV2';

export function NativeAssistantControls({ client, consent, disabled, onConsent }: {
  client: NativeAssistantV2Client; consent: boolean; disabled: boolean; onConsent(value: boolean): void;
}) {
  useThemeVersion();
  const auth = useOptionalNuniSession();
  const [review, setReview] = useState(false), [settings, setSettings] = useState(false);
  const [checking, setChecking] = useState(false), [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const enable = async () => {
    if (disabled || checking || !client.isCurrent()) return;
    setChecking(true); setError('');
    try {
      const capability = await client.capability();
      if (!mounted.current || !client.isCurrent()) return;
      if (!capability.ready) { setError('目前無法使用雲端助理，可繼續使用手機功能。'); return; }
      onConsent(true); setReview(false);
    } catch (failure) { if (mounted.current && client.isCurrent()) setError(nativeAssistantError(failure)); }
    finally { if (mounted.current) setChecking(false); }
  };
  return <View style={{ marginHorizontal: 16, marginBottom: 12, gap: 10 }}>
    {review ? <>
      <Text style={{ color: aiTokens.text, lineHeight: 23 }}>
        使用雲端助理會將這段對話的問題，以及完成要求所需的校園資料傳給雲端 AI。每筆寫入都會先顯示內容，等你確認後才送出。
      </Text>
      <AIButton label={checking ? '正在確認服務…' : '同意並使用雲端助理'} disabled={disabled || checking} onPress={() => void enable()} />
      <AIButton label="繼續使用手機功能" variant="ghost" disabled={checking} onPress={() => setReview(false)} />
    </> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <AIButton label={consent ? '改用手機功能' : '使用雲端助理'} variant="ghost" disabled={disabled}
        onPress={() => { if (consent) onConsent(false); else setReview(true); }} />
      <AIButton label={settings ? '收合助理權限' : '助理權限'} variant="ghost" disabled={disabled}
        onPress={() => setSettings(value => !value)} />
    </View>}
    {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
    {settings && auth ? <PlatformAssistantPermissions auth={auth} /> : null}
  </View>;
}
