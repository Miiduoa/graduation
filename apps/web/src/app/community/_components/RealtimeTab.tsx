'use client';

/**
 * 校園社群 — 即時（Web）
 *
 * 對應 mobile/RealtimeSocialScreen.tsx：
 *  - POI chip 列：來自 lib/community/pois.ts（與 mobile 同步）
 *  - 同點位 peer 卡：頭像、姓名、系所
 *  - Story grid 可點開全螢幕 viewer，含進度條與左右切換
 */

import { isPermissionDeniedError } from '@campus/shared/src/signedInSocialReads';
import { PrivateImage } from '@/components/PrivateImage';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { StoryViewer } from './StoryViewer';
import styles from '../community.module.css';
import { useStoryShelf } from './useStoryShelf';
import { CommunityLoadError, useCommunityLoad } from './useCommunityLoad';
import { useAuth } from '@/components/AuthGuard';
import { useNotice } from '@/components/ui/Toast';
import {
  defaultSocialPoiId,
  verifiedSocialPoisForSchool,
  findSocialPoi,
  SOCIAL_POI_CATEGORY_LABEL,
} from '@/lib/community/pois';
import {
  heartbeatCheckIn,
  clearPresence,
  peersAtPoi,
  fetchSchoolDirectoryProfiles,
  listActiveStoriesForSchool,
  groupStoriesByAuthor,
  type StoryAuthorGroup,
} from '@/lib/community/firestore';

type Peer = { uid: string; name?: string; avatarUrl?: string | null; department?: string | null };

export function RealtimeTab({ schoolId }: { schoolId: string }) {
  const { user, loading } = useAuth();
  // Scope the complete realtime view (peers, stories, and presence) to one identity.
  // A campus may reuse the same POI id: matching the POI alone is not authorization
  // to display rows or a check-in state from the previous campus.
  if (loading) return <p role="status">正在確認登入狀態…</p>;
  return <ScopedRealtimeTab key={JSON.stringify([user?.uid ?? null, schoolId])} schoolId={schoolId} user={user} />;
}

function ScopedRealtimeTab({ schoolId, user }: {
  schoolId: string;
  user: ReturnType<typeof useAuth>['user'];
}) {
  const notice = useNotice();
  const campusPois = verifiedSocialPoisForSchool(schoolId);
  const hasVerifiedPoiDirectory = campusPois.length > 0;
  const [selectedPoi, setSelectedPoi] = useState<string>(defaultSocialPoiId());
  const [storyGroups, setStoryGroups] = useState<StoryAuthorGroup[]>([]);
  const [peerResult, setPeerResult] = useState<{ poiId: string; items: Peer[] } | null>(null);
  const peers = peerResult?.poiId === selectedPoi ? peerResult.items : [];
  const peersGeneration = useRef(0);
  const [heartbeatSession, setHeartbeatSession] = useState<{ id: string; poiId: string } | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const checkInFlight = useRef(false);
  const checkedInHere = heartbeatSession?.poiId === selectedPoi;
  const [nameByUid, setNameByUid] = useState<Record<string, string>>({});
  const [avatarByUid, setAvatarByUid] = useState<Record<string, string>>({});

  const refreshStories = useCallback(async () => {
    if (!schoolId) {
      setStoryGroups([]);
      return;
    }
    try {
      const rows = await listActiveStoriesForSchool(schoolId, 80);
      setStoryGroups(groupStoriesByAuthor(rows, user?.uid));
    } catch (cause) {
      if (isPermissionDeniedError(cause)) setStoryGroups([]);
      throw cause;
    }
  }, [schoolId, user]);

  const refreshPeers = useCallback(async () => {
    const request = ++peersGeneration.current;
    if (!schoolId || !hasVerifiedPoiDirectory) {
      setPeerResult(null);
      return;
    }
    const raw = await peersAtPoi(schoolId, selectedPoi);
    const unique = [...new Set(raw.map((row) => row.uid).filter(Boolean))].filter((uid) => uid !== user?.uid);
    const profiles = unique.length ? await fetchSchoolDirectoryProfiles(schoolId, unique) : [];
    if (request !== peersGeneration.current) return;
    setPeerResult({ poiId: selectedPoi, items: unique.map((uid) => {
      const profile = profiles.find((row) => row.uid === uid);
      return { uid, name: profile?.displayName ?? '同學', avatarUrl: profile?.avatarUrl ?? null, department: profile?.department ?? null };
    }) });
  }, [schoolId, selectedPoi, user, hasVerifiedPoiDirectory]);

  const load = useCallback(async () => {
    await Promise.all([refreshStories(), refreshPeers()]);
  }, [refreshStories, refreshPeers]);
  const {
    loading: storiesLoading,
    error,
    refresh,
  } = useCommunityLoad(load, '暫時無法讀取校園動態，請確認連線後重試。');
  const shelf = useStoryShelf(storyGroups, schoolId, user?.uid);

  useEffect(() => {
    (async () => {
      if (!schoolId) return;
      const uids = [...new Set(storyGroups.map((g) => g.authorUid))];
      if (uids.length === 0) {
        setNameByUid({});
        setAvatarByUid({});
        return;
      }
      const profiles = await fetchSchoolDirectoryProfiles(schoolId, uids);
      const n: Record<string, string> = {};
      const a: Record<string, string> = {};
      profiles.forEach((p) => {
        n[p.uid] = (p.displayName ?? p.uid.slice(0, 6)).trim();
        if (p.avatarUrl) a[p.uid] = p.avatarUrl;
      });
      setNameByUid(n);
      setAvatarByUid(a);
    })().catch(() => {});
  }, [storyGroups, schoolId]);

  const tapHeart = async () => {
    if (!user?.uid || !schoolId || !hasVerifiedPoiDirectory || checkInFlight.current) return;
    checkInFlight.current = true;
    setCheckingIn(true);
    try {
      if (heartbeatSession) {
        await clearPresence(schoolId, heartbeatSession.id);
        setHeartbeatSession(null);
      }
      if (!checkedInHere) {
        const id = await heartbeatCheckIn(user.uid, schoolId, selectedPoi);
        setHeartbeatSession({ id, poiId: selectedPoi });
      }
      await refresh();
    } catch {
      notice('這次未能更新打卡，請稍後再試。', 'error');
    } finally {
      checkInFlight.current = false;
      setCheckingIn(false);
    }
  };

  return (
    <div>
      {error && <CommunityLoadError message={error} retry={refresh} />}
      {!hasVerifiedPoiDirectory ? (
        <p role="status" className={styles.plainState}>
          這所學校尚未接入經核實的校園打卡地點。限時動態仍可使用，但不會套用靜宜大學的位置。
        </p>
      ) : (
        <>
      <h3 className={styles.groupHeading}>我在哪</h3>
      <div className={styles.choices}>
        {campusPois.map((poi) => {
          const active = poi.id === selectedPoi;
          const checked = heartbeatSession?.poiId === poi.id;
          return (
            <button
              key={poi.id}
              type="button"
              disabled={checkingIn}
              aria-pressed={active}
              onClick={() => setSelectedPoi(poi.id)}
              className={styles.choice}
            >
              {poi.name}
              {checked && (
                <>
                  <span className={styles.choiceDot} aria-hidden="true" />
                  <span className={styles.srOnly}>（已打卡）</span>
                </>
              )}
            </button>
          );
        })}
      </div>

      <div className={styles.placeRow}>
        <div className={styles.placeText}>
          <strong>{findSocialPoi(selectedPoi)?.name ?? selectedPoi}</strong>
          <span>
            {SOCIAL_POI_CATEGORY_LABEL[findSocialPoi(selectedPoi)?.category ?? 'social']}
            {findSocialPoi(selectedPoi)?.hint ? ` · ${findSocialPoi(selectedPoi)?.hint}` : ''}
          </span>
        </div>
        <button type="button" className="btn" onClick={tapHeart} disabled={checkingIn}>
          {checkingIn ? '更新中…' : checkedInHere ? '取消打卡' : '我在這裡'}
        </button>
      </div>

      {checkedInHere && (
        <p role="status" className={styles.successNote}>
          已在這個地點打卡。你可以隨時取消。
        </p>
      )}
      <h3 className={styles.groupHeading}>
        附近同學{!storiesLoading && peerResult?.poiId === selectedPoi ? ` · ${peers.length}` : ''}
      </h3>
      {storiesLoading || peerResult?.poiId !== selectedPoi ? (
        <p role="status" className={styles.threadEmpty}>正在讀取附近同學…</p>
      ) : peers.length === 0 ? (
        <p className={styles.threadEmpty}>這個地點目前沒有其他同學打卡。</p>
      ) : (
        <ul className={styles.people}>
          {peers.slice(0, 16).map((p) => (
            <li key={p.uid}>
              <div className={styles.postAvatar} data-has-photo={p.avatarUrl ? 'true' : undefined}>
                {p.avatarUrl ? (
                  <img
                    src={p.avatarUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  (p.name ?? '?').slice(0, 1)
                )}
              </div>
              <div className={styles.placeText}>
                <strong>{p.name}</strong>
                {p.department && <span>{p.department}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
        </>
      )}

      <div className={styles.groupBar}>
        <h3 className={styles.groupHeading}>限時動態</h3>
        <Link
          href={
            hasVerifiedPoiDirectory
              ? `/community/story/new?poiId=${encodeURIComponent(selectedPoi)}&schoolId=${encodeURIComponent(schoolId)}`
              : `/community/story/new?schoolId=${encodeURIComponent(schoolId)}`
          }
          className={styles.textButton}
        >
          發布限時動態
        </Link>
      </div>

      {storiesLoading && shelf.groups.length === 0 ? (
        <p className={styles.threadEmpty}>載入中…</p>
      ) : shelf.groups.length === 0 ? (
        <p className={styles.threadEmpty}>
          目前還沒有限時動態。分享一張照片、一段短片，或寫下校園裡的新鮮事。
        </p>
      ) : (
        <div className={styles.storyGrid}>
          {shelf.groups.map((g) => {
            const latest = g.stories[g.stories.length - 1] ?? g.stories[0];
            const isImage = latest?.kind === 'image' && latest.mediaUrl;
            const isVideo = latest?.kind === 'video' && !!latest.mediaUrl;
            const author = g.isMine ? '我' : nameByUid[g.authorUid] || '同學';
            return (
              <button
                key={g.authorUid}
                type="button"
                onClick={() => shelf.open(g)}
                className={styles.storyTile}
                style={{ background: isImage ? '#000' : latest?.bgColor || '#0f172a' }}
                aria-label={`查看 ${author} 的限時動態${isVideo ? '，最新一則是影片' : ''}`}
              >
                {isImage ? (
                  <PrivateImage
                    width={300} height={480}
                    src={latest!.mediaUrl as string}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : isVideo ? (
                  <span className={styles.storyVideoCover}>
                    <span className={styles.storyVideoBadge}>影片</span>
                    {latest?.text && <span className={styles.storyVideoCaption}>{latest.text}</span>}
                  </span>
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 14,
                      boxSizing: 'border-box',
                    }}
                  >
                    <span
                      style={{
                        color: '#fff',
                        fontSize: 14,
                        fontWeight: 600,
                        textAlign: 'center',
                        lineHeight: 1.5,
                      }}
                    >
                      {latest?.text || '（媒體）'}
                    </span>
                  </div>
                )}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    padding: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'linear-gradient(to top, rgba(0,0,0,0.55), transparent)',
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: avatarByUid[g.authorUid] ? '#fff' : 'var(--brand)',
                      color: 'var(--on-brand)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                      overflow: 'hidden',
                      fontSize: 11,
                    }}
                  >
                    {avatarByUid[g.authorUid] ? (
                      <img
                        src={avatarByUid[g.authorUid]}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      (nameByUid[g.authorUid] ?? '?').slice(0, 1)
                    )}
                  </div>
                  <span
                    style={{
                      flex: 1,
                      color: '#fff',
                      fontSize: 12,
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {g.isMine ? '我的動態' : (nameByUid[g.authorUid] ?? g.authorUid.slice(0, 6))}
                  </span>
                  {g.stories.length > 1 && (
                    <span style={{ color: '#fff', fontSize: 11, opacity: 0.85 }}>
                      · {g.stories.length}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {shelf.viewer && <StoryViewer viewer={shelf.viewer}
        author={shelf.viewer.group.isMine ? '我的動態' : (nameByUid[shelf.viewer.group.authorUid] || '同學')}
        avatar={avatarByUid[shelf.viewer.group.authorUid]} />}
    </div>
  );
}
