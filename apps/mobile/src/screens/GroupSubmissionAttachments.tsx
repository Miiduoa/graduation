import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { listGroupSubmissionFiles } from '../services/groupSubmissionFiles';
import { PrivateAttachment } from '../ui/PrivateAttachment';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { useAnimateNextLayout } from '../ui/motion';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { StatusLine, type StatusTone } from './detailParts';

type Notice = { text: string; tone: StatusTone };

export function GroupSubmissionAttachments({
  groupId,
  assignmentId,
}: {
  groupId: string;
  assignmentId: string;
}) {
  useThemeVersion();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const [rows, setRows] = useState<{ uid: string; paths: string[] }[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function load() {
    setBusy(true);
    setNotice(null);
    try {
      const next = await listGroupSubmissionFiles(groupId, assignmentId);
      if (!active.current) return;
      animateNext();
      setRows(next);
      if (!next.some((row) => row.paths.length)) {
        setNotice({ text: '還沒有學生繳交附件。', tone: 'muted' });
      }
    } catch {
      if (!active.current) return;
      // A failed read is not "no attachments"; it keeps the button for another try.
      haptics.warning();
      setNotice({ text: '附件沒有載入，請再試一次。', tone: 'danger' });
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const failed = notice?.tone === 'danger';
  const label = busy ? '讀取中…' : failed ? '重新讀取附件' : '查看學生繳交附件';
  return (
    <View style={{ gap: theme.space.sm }}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => void load()}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: theme.space.md,
          borderRadius: theme.radius.sm,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: busy
            ? theme.colors.disabledBg
            : pressed
              ? theme.colors.surfaceInteractive
              : theme.colors.surface,
        })}
      >
        <Text
          style={{
            ...theme.typography.footnote,
            fontWeight: '600',
            color: busy ? theme.colors.disabledText : theme.colors.text,
          }}
        >
          {label}
        </Text>
      </ActionPressable>
      {notice ? <StatusLine tone={notice.tone}>{notice.text}</StatusLine> : null}
      {rows
        .filter((row) => row.paths.length)
        .map((row) => (
          <View key={row.uid} style={{ gap: theme.space.xs }}>
            <Text style={{ ...theme.typography.caption, color: theme.colors.textSecondary }}>
              {row.uid}
            </Text>
            {row.paths.map((path) => (
              <PrivateAttachment key={path} path={path} />
            ))}
          </View>
        ))}
    </View>
  );
}
