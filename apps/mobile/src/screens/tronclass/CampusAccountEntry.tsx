import React, { useEffect, useRef, useState } from 'react';
import { AppState, Text, TextInput } from 'react-native';
import { nuniRecord } from '@campus/shared/src/nuni';
import { useNuniSession } from '../../state/nuniSession';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { parseNuniLoginTransaction } from '../../services/nuniClient';
import { requestGoogleCredential } from '../../services/nuniGoogle';

const field = { color: aiTokens.text, borderBottomWidth: 1, borderColor: aiTokens.border, minHeight: 48 };

export function CampusSignIn() {
  const auth = useNuniSession();
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const busy = useRef(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const clear = () => { request.current?.abort(); request.current = null; setPassword(''); setOpen(false); };
    const subscription = AppState.addEventListener('change', status => { if (status !== 'active') clear(); });
    return () => { request.current?.abort(); request.current = null; subscription.remove(); };
  }, []);
  async function check() {
    if (busy.current) return;
    busy.current = true;
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15_000);
    setMessage('');
    try {
      const response = await fetch('https://nuni.tw/api/nuni/sign-in-options?scope=school&schoolId=pu', {
        redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const available = (await response.json()).campusAccountLogin === true;
      if (!controller.signal.aborted) {
        setOpen(available);
        if (!available) setMessage('靜宜 TronClass 登入尚未開放。');
      }
    } catch { if (request.current === controller) setMessage('目前無法確認登入服務，請再試一次。'); }
    finally { clearTimeout(timeout); busy.current = false; }
  }
  return <AICard title="靜宜 TronClass">
    {open ? <>
      <TextInput accessibilityLabel="校園帳號" placeholder="校園帳號" autoCapitalize="none" autoCorrect={false}
        style={field} value={account} onChangeText={setAccount} />
      <TextInput accessibilityLabel="密碼" placeholder="密碼" secureTextEntry autoComplete="current-password"
        style={field} value={password} onChangeText={setPassword} />
      <AIButton label="同意登入並載入我的課務" disabled={!password || !account.trim()} onPress={async () => {
        if (busy.current) return;
        busy.current = true;
        const secret = password;
        setPassword('');
        try { await auth.signInCampus(account.trim(), secret); }
        catch { setMessage('校園登入沒有完成，請再試一次。'); }
        finally { busy.current = false; }
      }} />
    </> : <AIButton label="使用 TronClass 登入" onPress={() => void check()} />}
    {!!message && <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>{message}</Text>}
  </AICard>;
}

export function CampusGoogleLink({ accountId, context }: { accountId: string; context: string }) {
  const { request, isSessionCurrent } = useNuniSession();
  const [status, setStatus] = useState<'checking' | 'linked' | 'available' | 'error'>('checking');
  const [revision, setRevision] = useState(0);
  const active = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    let current = true;
    active.current = true;
    void request('account-links/google/status', context).then(raw => {
      const value = nuniRecord(raw);
      if (!current || !isSessionCurrent(accountId, context)) return;
      if (value.platformAccountId !== accountId || !Array.isArray(value.methods)) throw new Error();
      setStatus(value.methods.includes('google') ? 'linked' : value.googleLink === 'available' ? 'available' : 'error');
    }).catch(() => { if (current) setStatus('error'); });
    return () => { current = false; active.current = false; };
  }, [request, isSessionCurrent, accountId, context, revision]);
  async function link() {
    if (locked.current || status !== 'available' || !isSessionCurrent(accountId, context)) return;
    locked.current = true;
    setStatus('checking');
    try {
      const tx = parseNuniLoginTransaction(await request('account-links/google/start', context, {}), true);
      if (!active.current || !isSessionCurrent(accountId, context)) return;
      const idToken = await requestGoogleCredential(tx.clientId, tx.nonce);
      if (!active.current || !isSessionCurrent(accountId, context)) return;
      await request('account-links/google/complete', context, { transactionId: tx.transactionId, nonce: tx.nonce, idToken });
      if (active.current) setRevision(value => value + 1);
    } catch { if (active.current) setStatus('error'); }
    finally { locked.current = false; }
  }
  if (status === 'linked') return null;
  return <AICard title="綁定 Google 帳號">
    {status === 'error' ? <>
      <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>目前無法確認 Google 綁定狀態。</Text>
      <AIButton label="重新確認綁定" onPress={() => { setStatus('checking'); setRevision(value => value + 1); }} />
    </> : <AIButton label={status === 'checking' ? '正在確認綁定…' : '選擇 Google 帳號並綁定'}
      disabled={status === 'checking'} onPress={() => void link()} />}
  </AICard>;
}
