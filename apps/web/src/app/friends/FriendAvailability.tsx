'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { meetupWindowLabel } from '@campus/shared';
import type { FriendRow } from '@/lib/timetable/friends';
import styles from '@/components/academic/academic.module.css';
import layout from './friends.module.css';
import { watchFriendAvailability, type Availability } from './watchFriendAvailability';

const messages = {
  loading: '正在確認共同空堂…',
  private: '朋友尚未分享課表，或你目前無法查看。',
  incomplete: '其中一份課表沒有課程或時間不完整，暫時無法確認共同空堂。',
  differentTerm: '兩份課表的學期不同，請先確認課表。',
  failed: '無法確認共同空堂，請確認連線後重新查詢。',
};

export function FriendAvailability({
  uid,
  schoolId,
  friends,
}: {
  uid: string;
  schoolId: string;
  friends: FriendRow[];
}) {
  const [selected, setSelected] = useState(friends[0]?.uid || '');
  const [request, setRequest] = useState(0);
  const friend = friends.find((row) => row.uid === selected && row.status === 'accepted');
  return (
    <section className={layout.compare} aria-label="找個一起吃飯的時間">
      <h2>找個一起吃飯的時間</h2>
      <div className={layout.choices}>
        <label className={styles.field}>
          選擇朋友
          <select
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value);
              setRequest(0);
            }}
          >
            {friends.map((row) => (
              <option key={row.uid} value={row.uid}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn primary"
          type="button"
          disabled={!friend}
          onClick={() => setRequest((n) => n + 1)}
        >
          {request ? '重新查詢' : '查詢共同空堂'}
        </button>
      </div>
      {friend && request > 0 && (
        <Results key={request} uid={uid} schoolId={schoolId} peer={friend.uid} />
      )}
    </section>
  );
}

function Results({ uid, schoolId, peer }: { uid: string; schoolId: string; peer: string }) {
  const [result, setResult] = useState<Availability>({ status: 'loading' });
  useEffect(() => watchFriendAvailability(uid, schoolId, peer, setResult), [uid, schoolId, peer]);

  if (result.status !== 'ready') {
    return <p role={result.status === 'failed' ? 'alert' : 'status'}>{messages[result.status]}</p>;
  }
  if (!result.windows.length) return <p role="status">週一到週五沒有滿一小時的共同空堂。</p>;
  return (
    <>
      <ul className={layout.slots} aria-label="每週共同空堂">
        {result.windows.map((slot) => (
          <li key={`${slot.day}-${slot.start}`}>{meetupWindowLabel(slot)}</li>
        ))}
      </ul>
      <Link
        className="btn"
        prefetch={false}
        href={`/timetable?friend=${encodeURIComponent(peer)}&schoolId=${encodeURIComponent(schoolId)}`}
      >
        到課表選時間邀約
      </Link>
    </>
  );
}
