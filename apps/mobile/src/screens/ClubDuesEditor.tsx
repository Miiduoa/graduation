/**
 * 更新社費紀錄（Figma R539–R541）：開關 → 儲存 → 伺服器回覆後才顯示「已更新」；
 * 未完成時保留這次填寫的值，可查詢目前狀態或返回修改。
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import { ToggleSwitch } from '../ui/interactive/ToggleSwitch';
import { ActionButton, ButtonPair, StatePanel, SummaryCard } from '../ui/kit';

export type ClubDuesSaveResult = 'done' | 'failed';

export function ClubDuesEditor({
  clubName,
  member,
  onSave,
  onRefresh,
  onClose,
}: {
  clubName: string;
  member: { id: string; name: string; duesPaid: boolean };
  onSave: (duesPaid: boolean) => Promise<ClubDuesSaveResult>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(member.duesPaid);
  const [status, setStatus] = useState<'edit' | 'saving' | ClubDuesSaveResult>('edit');
  const identity = [
    { label: '社團', value: clubName },
    { label: '社員', value: member.name },
  ];

  if (status === 'done') {
    return (
      <StatePanel
        kind="done"
        title="社費紀錄已更新"
        rows={[
          ...identity,
          { label: '社費已繳', value: value ? '開啟' : '關閉' },
          { label: '處理狀態', value: '社費紀錄已更新' },
        ]}
        primaryAction={{ label: '返回社員名單', onPress: onClose }}
        testID="club-dues-done"
      />
    );
  }

  const failed = status === 'failed';
  return (
    <View style={{ gap: 16 }} testID="club-dues-editor">
      <SummaryCard
        title={failed ? '更新社費紀錄未完成' : '更新社費紀錄'}
        rows={[
          ...identity,
          {
            label: '社費已繳',
            value: (
              <ToggleSwitch
                accessibilityLabel="社費已繳"
                value={value}
                disabled={status === 'saving'}
                onChange={(next) => {
                  setValue(next);
                  if (failed) setStatus('edit');
                }}
                testID="club-dues-switch"
              />
            ),
          },
        ]}
      />
      {failed ? (
        <StatePanel
          kind="error"
          title="這次變更未完成"
          message="請核對內容與目前狀態。"
          rows={[{ label: '處理狀態', value: '資料未確認儲存，已保留本次填寫內容。', tone: 'warning' }]}
        />
      ) : null}
      <ButtonPair>
        {failed ? (
          <>
            <ActionButton variant="secondary" label="查詢目前狀態" onPress={onRefresh} />
            <ActionButton label="返回修改" onPress={() => setStatus('edit')} />
          </>
        ) : (
          <>
            <ActionButton variant="secondary" label="取消" disabled={status === 'saving'} onPress={onClose} />
            <ActionButton
              label="儲存社費狀態"
              loading={status === 'saving'}
              disabled={status === 'saving' || value === member.duesPaid}
              onPress={async () => {
                setStatus('saving');
                setStatus(await onSave(value));
              }}
            />
          </>
        )}
      </ButtonPair>
    </View>
  );
}
