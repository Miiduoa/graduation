import { ClubPortal } from './ClubPortal';
import React, { useState } from 'react';
import { View } from 'react-native';
import {
  EntryGroup,
  EntryRow,
  FieldInput,
  SegmentedTabs,
  StatePanel,
  StatusPill,
} from '../ui/kit';

/** Read by screen readers on each joined club (AGENTS.md: no standing disclaimer on screen). */
const JOINED_HINT = '已加入的群組；正式社團資格由課外組確認';

export function ClubDirectory({
  clubs,
  uid,
  schoolId,
  onOpen,
  onBrowseClub,
  onSignIn,
  initialSegment = 'mine',
}: {
  uid?: string;
  schoolId?: string;
  clubs: { groupId: string; name: string }[];
  onOpen: (groupId: string) => void;
  onBrowseClub?: (groupId: string) => void;
  /** Opens sign-in / school selection when the school directory needs it. */
  onSignIn?: () => void;
  initialSegment?: 'mine' | 'discover';
}) {
  const [segment, setSegment] = useState(initialSegment);
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase('zh-TW');
  const visible = clubs.filter((club) => club.name.toLocaleLowerCase('zh-TW').includes(query));
  const switchTo = (next: 'mine' | 'discover') => {
    setSegment(next);
    setSearch('');
  };
  const signedIn = Boolean(uid && schoolId);
  return (
    <View style={{ gap: 16 }}>
      <SegmentedTabs
        accessibilityLabel="社團範圍"
        tabs={[
          { id: 'mine', label: '我的社團' },
          { id: 'discover', label: '找社團' },
        ]}
        selected={segment}
        onSelect={switchTo}
        testID="club-segment"
      />
      {segment === 'discover' && !signedIn ? null : (
        <FieldInput
          label={segment === 'mine' ? '搜尋我的社團' : '搜尋學校社團'}
          value={search}
          onChangeText={setSearch}
          placeholder={segment === 'mine' ? '輸入社團名稱' : '搜尋名稱或類別'}
          returnKeyType="search"
        />
      )}
      {segment === 'discover' ? (
        signedIn ? (
          <ClubPortal
            key={`${uid}:${schoolId}`}
            uid={uid!}
            schoolId={schoolId!}
            searchQuery={search}
            onClearSearch={() => setSearch('')}
            onOpen={onBrowseClub}
          />
        ) : (
          <StatePanel
            kind="unavailable"
            title="登入後查看學校社團"
            primaryAction={
              onSignIn ? { label: '登入與確認學校', onPress: onSignIn } : undefined
            }
          />
        )
      ) : !clubs.length ? (
        <StatePanel
          kind="empty"
          title="還沒有加入社團"
          primaryAction={{ label: '找社團', onPress: () => switchTo('discover') }}
        />
      ) : !visible.length ? (
        <StatePanel
          kind="empty"
          title="沒有符合的已加入社團"
          primaryAction={{ label: '清除搜尋', onPress: () => setSearch('') }}
        />
      ) : (
        <EntryGroup>
          {visible.map((club) => (
            <EntryRow
              key={club.groupId}
              icon="people-outline"
              name={club.name}
              trailing={<StatusPill status="done" label="已加入" icon={null} />}
              accessibilityLabel={`查看社團：${club.name}`}
              accessibilityHint={JOINED_HINT}
              onPress={() => onOpen(club.groupId)}
            />
          ))}
        </EntryGroup>
      )}
    </View>
  );
}
