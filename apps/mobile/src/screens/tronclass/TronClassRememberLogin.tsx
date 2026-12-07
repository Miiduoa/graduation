import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { AIButton, aiTokens } from '../../ui/aiFirst';
import {
  forgetTronClassLogin,
  hasRememberedTronClassLogin,
  isTronClassLoginMemoryAvailable,
  setTronClassRememberChoice,
  tronClassRememberChoice,
} from '../../services/tronClassRememberedLogin';

const copy = { color: aiTokens.text, lineHeight: 21, flex: 1 };

/**
 * `form`: the opt-in switch shown with the password field (off unless chosen).
 * `status`: what this device keeps for a live connection, with a way to forget it.
 * Renders nothing where the platform keychain/keystore is unavailable.
 */
export function TronClassRememberLogin({ owner, mode, disabled }: {
  owner: string;
  mode: 'form' | 'status';
  disabled?: boolean;
}) {
  const [available, setAvailable] = useState(false);
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(() => tronClassRememberChoice(owner) ?? false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const usable = await isTronClassLoginMemoryAvailable().catch(() => false);
      const stored = usable && await hasRememberedTronClassLogin(owner).catch(() => false);
      if (!active) return;
      setAvailable(usable);
      setSaved(stored);
      // Reconnecting with a remembered login keeps remembering unless switched off.
      if (stored && tronClassRememberChoice(owner) === undefined) {
        setTronClassRememberChoice(owner, true);
        setRemember(true);
      }
    })();
    return () => { active = false; };
  }, [owner, mode]);

  if (!available) return null;
  if (mode === 'status') {
    if (!saved) return null;
    return (
      <View style={{ marginBottom: 12 }}>
        <Text style={[copy, { marginBottom: 8 }]}>
          這台裝置已記住校方密碼（存在系統鑰匙圈），連接到期時會自動重新連接。
        </Text>
        <AIButton
          label="不再記住密碼"
          variant="ghost"
          disabled={disabled}
          onPress={() => {
            setTronClassRememberChoice(owner, false);
            setRemember(false);
            void forgetTronClassLogin(owner).then(() => setSaved(false), () => undefined);
          }}
        />
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
      <Text style={copy}>
        在這台裝置記住密碼，到期時自動重新連接。開啟後，密碼會存在本機的系統鑰匙圈，只在重新連接時送到 nuni 代為登入學校；登出或解除連接時刪除。
      </Text>
      <Switch
        accessibilityLabel="在這台裝置記住校方密碼"
        value={remember}
        disabled={disabled}
        onValueChange={(value) => {
          setTronClassRememberChoice(owner, value);
          setRemember(value);
        }}
      />
    </View>
  );
}
