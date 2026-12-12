import { postNuniWebFn } from '../services/nuniWebFn';
import { privateFileNonce } from '../services/privateFileNonce';
import { claimPrivateFile } from '../services/privateFiles';
import { safePrivateFileName } from '@campus/shared/src/privateFileAccess';
/* eslint-disable */
import { PRIVATE_FILE_UPLOADS_PER_MINUTE, PRIVATE_FILE_UPLOAD_RATE_MESSAGE } from '@campus/shared/src/privateFileUploads';
import { privateAttachmentPaths } from '@campus/shared/src/privateFileMedia';
import { storage } from '../services/storage';
import * as DocumentPicker from 'expo-document-picker';
import {
  isSupabaseFileStorageEnabled,
  privateGroupPostPath,
  privateGroupCoverPath,
  uploadPrivateFile,
} from '../services/privateFiles';
import { PrivateImage } from '../ui/PrivateImage';
import { PrivateAttachment } from '../ui/PrivateAttachment';
import { ClubProfile } from './ClubProfile';
import { ClubSummary, clubSummaryEnabled } from './ClubSummary';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView, Text, TextInput, View, Pressable, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Screen,
  Card,
  Button,
  Pill,
  SectionTitle,
  LoadingState,
  ErrorState,
  AnimatedCard,
} from '../ui/components';
import { generateJoinCode } from '../utils/joinCode';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme, softShadowStyle, getThemeVersion, subscribeToTheme } from '../ui/theme';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { useAsyncList } from '../hooks/useAsyncList';
import { getDb, isFirebaseMockMode } from '../firebase';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { navigateToCourseScreen } from '../utils/courseNavigation';
import { ASSISTANT_AUTHOR_NAME, isAssistantComment, visibleComments } from './groupAssistant';
import { AssistantReplyPending } from './AssistantReplyPending';

type Group = {
  id: string;
  schoolId: string;
  type: 'course' | 'club' | 'admin';
  name: string;
  joinCode: string;
  coverUrl?: string;
  isPublished?: boolean;
  verification?: { status?: 'unverified' | 'verified_teacher' | 'verified_org' };
};

type PostKind = 'announcement' | 'question' | 'post';

type Topic = '課程討論' | '作業問題' | '考試準備' | '資源分享' | '其他';

type Post = {
  id: string;
  kind: PostKind;
  title: string;
  body: string;
  createdAt?: any;
  authorId: string;
  authorName?: string | null;
  assistantReply?: { status?: string } | null;
  solved?: boolean;
  pinned?: boolean;
  pinnedAt?: any;
  topic?: Topic;
  likes?: number;
  userLiked?: boolean;
  commentCount?: number;
  attachments?: string[];
};

type Comment = {
  id: string;
  postId: string;
  body: string;
  authorId: string;
  authorName?: string | null;
  createdAt?: any;
  isBestAnswer?: boolean;
  isAI?: boolean;
  generatedBy?: string | null;
};

// ─── Demo data ─────────────────────────────────────────────────────────────
const DEMO_GROUPS_META: Record<string, Group> = {
  'grp-db-sys': {
    id: 'grp-db-sys',
    schoolId: 'demo',
    type: 'course',
    name: '資料庫系統',
    joinCode: 'DBSYS001',
    isPublished: true,
    verification: { status: 'verified_teacher' },
  },
  'grp-prog2': {
    id: 'grp-prog2',
    schoolId: 'demo',
    type: 'course',
    name: '程式設計二',
    joinCode: 'PROG0002',
    isPublished: true,
    verification: { status: 'verified_teacher' },
  },
  'grp-algo': {
    id: 'grp-algo',
    schoolId: 'demo',
    type: 'course',
    name: '演算法導論',
    joinCode: 'ALGO0003',
    isPublished: true,
    verification: { status: 'unverified' },
  },
  'grp-web': {
    id: 'grp-web',
    schoolId: 'demo',
    type: 'course',
    name: 'Web 程式設計',
    joinCode: 'WEBP0004',
    isPublished: true,
    verification: { status: 'verified_teacher' },
  },
  'grp-club-im': {
    id: 'grp-club-im',
    schoolId: 'demo',
    type: 'club',
    name: '資管學會',
    joinCode: 'IMCLUB1X',
    isPublished: true,
  },
  'grp-admin-dept': {
    id: 'grp-admin-dept',
    schoolId: 'demo',
    type: 'admin',
    name: '資管系行政群組',
    joinCode: 'ADMIN001',
    isPublished: false,
  },
};

const DEMO_POSTS_FOR_GROUP: Record<string, Post[]> = {
  'grp-db-sys': [
    {
      id: 'post-db-1',
      kind: 'announcement',
      title: '期中考範圍公告',
      body: '期中考範圍為第1章至第5章，重點包含 ER Model、正規化（1NF~3NF）、SQL 基礎。',
      authorId: 'demo_teacher_chen',
      authorName: '陳雅君老師',
      pinned: true,
      likes: 8,
    },
    {
      id: 'post-db-2',
      kind: 'question',
      title: '請問 3NF 和 BCNF 有什麼差異？',
      body: '課本看起來有點模糊，可以請老師或同學解釋一下嗎？',
      authorId: 'demo_student_ku',
      authorName: '顧晉瑋',
      solved: false,
      likes: 3,
      commentCount: 2,
    },
    {
      id: 'post-db-3',
      kind: 'post',
      title: '期末專題分組討論',
      body: '大家好，我想找 2~3 位同學一起做期末專題，有意願的同學請私訊我！',
      authorId: 'demo_student_peer',
      authorName: '林宏志',
      likes: 5,
    },
  ],
  'grp-prog2': [
    {
      id: 'post-p2-1',
      kind: 'announcement',
      title: '作業二繳交期限提醒',
      body: '作業二（遞迴與排序演算法）請於本週五 23:59 前上傳至 Moodle，遲交扣 20%。',
      authorId: 'demo_teacher_chen',
      authorName: '陳雅君老師',
      pinned: true,
      likes: 6,
    },
    {
      id: 'post-p2-2',
      kind: 'question',
      title: 'Quick Sort 為何最壞是 O(n²)？',
      body: '上課說平均是 O(n log n)，但最壞是 O(n²)，這種情況什麼時候會發生？',
      authorId: 'demo_student_ku',
      authorName: '顧晉瑋',
      solved: true,
      likes: 7,
      commentCount: 3,
    },
  ],
  'grp-web': [
    {
      id: 'post-web-1',
      kind: 'announcement',
      title: '本週課程：React Hooks 複習',
      body: '本週將複習 useState / useEffect，請預習教材第 8 章。',
      authorId: 'demo_teacher_chen',
      authorName: '陳雅君老師',
      pinned: true,
      likes: 4,
    },
  ],
  'grp-club-im': [
    {
      id: 'post-club-1',
      kind: 'announcement',
      title: '資管之夜 2026 籌備公告',
      body: '資管之夜預計於 2026/06/20 舉行，目前正在招募工作人員！',
      authorId: 'demo_club_wei',
      authorName: '李威廷（學會長）',
      pinned: true,
      likes: 15,
    },
    {
      id: 'post-club-2',
      kind: 'post',
      title: '學會幹部聚會通知',
      body: '下週二 17:00 請各幹部到系辦集合討論活動細節，請準時出席。',
      authorId: 'demo_club_wei',
      authorName: '李威廷（學會長）',
      likes: 4,
    },
  ],
  'grp-admin-dept': [
    {
      id: 'post-admin-1',
      kind: 'announcement',
      title: '本學期課程審查進度更新',
      body: '請各位老師於本週五前完成課程大綱送審。',
      authorId: 'demo_admin_huang',
      authorName: '黃系主任',
      pinned: true,
      likes: 2,
    },
  ],
};

function getDemoMemberRole(role: string | undefined, groupId: string): string {
  if (groupId === 'grp-club-im') return role === 'club_officer' ? 'owner' : 'member';
  if (groupId === 'grp-admin-dept') return 'owner';
  return role === 'teacher' ? 'instructor' : 'member';
}
// ─────────────────────────────────────────────────────────────────────────────

export function GroupDetailScreen(props: any) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const nav = props?.navigation;
  const groupId: string | undefined = props?.route?.params?.groupId;
  const { school, selectionReady } = useSchool();
  const auth = useAuth();
  const db = getDb();

  const [q, setQ] = useState('');
  const [composeKind, setComposeKind] = useState<PostKind>('question');
  const [postFiles, setPostFiles] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
  const [fileBusy, setFileBusy] = useState(false);
  const [attachmentsLocked, setAttachmentsLocked] = useState(false);
  const uploadDraft = useRef<{ postId: string; completed: Map<DocumentPicker.DocumentPickerAsset, string> } | null>(null);
  const posting = useRef(false);
  useEffect(() => {
    uploadDraft.current = null;
    setAttachmentsLocked(false);
    setPostFiles([]);
  }, [groupId, auth.user?.uid, school.id]);
  const [coverRevision, setCoverRevision] = useState(0);
  const [coverPath, setCoverPath] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [topic, setTopic] = useState<Topic>('課程討論');
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<Topic | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reactionStates, setReactionStates] = useState<Record<string, boolean>>({});

  const {
    items: groupMeta,
    loading: groupLoading,
    error: groupError,
    reload: reloadGroup,
  } = useAsyncList<Group>(async () => {
    if (isFirebaseMockMode()) {
      const demo = groupId ? DEMO_GROUPS_META[groupId] : undefined;
      return demo ? [demo] : [];
    }
    if (!groupId) return [];
    const snap = await getDoc(doc(db, 'groups', groupId));
    if (!snap.exists()) return [];
    const g = { id: snap.id, ...(snap.data() as any) } as Group;
    return [g];
  }, [db, groupId]);

  const group = groupMeta[0];

  const { items: myMemberRows, reload: reloadMember } = useAsyncList<{
    memberUid?: string;
    memberGroupId?: string;
    status?: string;
    role?: string;
  }>(async () => {
    if (isFirebaseMockMode()) {
      return [{ role: getDemoMemberRole(auth.profile?.role, groupId ?? '') }];
    }
    if (!groupId) return [];
    if (!auth.user) return [];
    const snap = await getDoc(doc(db, 'groups', groupId, 'members', auth.user.uid));
    if (!snap.exists()) return [];
    return [{ ...snap.data(), memberUid: auth.user.uid, memberGroupId: groupId }];
  }, [db, groupId, auth.user?.uid]);

  const membership = myMemberRows[0];
  const notesOwner = auth.user?.uid;
  const notesScope = group?.type === 'course' && groupId && group.id === groupId &&
    selectionReady && group.schoolId === school.id && notesOwner && !auth.loading && !auth.tokenExpired &&
    membership?.status === 'active' && membership.memberUid === notesOwner && membership.memberGroupId === groupId
    ? { source: 'school-group', ownerId: notesOwner, schoolId: school.id, courseId: groupId, courseName: group.name }
    : null;
  const myRole = membership?.role as any;
  const canManageCourse =
    group?.type === 'course' &&
    (myRole === 'owner' || myRole === 'instructor' || myRole === 'moderator');
  const canCreateAnnouncement =
    myRole === 'owner' || myRole === 'instructor' || myRole === 'moderator';

  const {
    items: posts,
    loading: postsLoading,
    error: postsError,
    reload: reloadPosts,
  } = useAsyncList<Post>(async () => {
    if (isFirebaseMockMode()) return (groupId ? DEMO_POSTS_FOR_GROUP[groupId] : undefined) ?? [];
    if (!groupId) return [];
    if (!auth.user) return [];
    const page = await postNuniWebFn<{ groupId: string; pageSize: number }, { posts: (Post & { likedBy?: string[] })[] }>(
      'listGroupDiscussionPage', { groupId, pageSize: 50 }, auth.user.uid,
    );
    const rows = page.posts.map((data) => ({
      ...data,
      likes: data.likes || 0,
      userLiked: data.likedBy?.includes(auth.user?.uid ?? '') || false,
    }));
    return rows;
  }, [db, groupId, auth.user?.uid]);

  // Load last comment for each post and comment count using batch queries
  const { items: lastCommentRows, reload: reloadComments } = useAsyncList<{
    postId: string;
    comment: Comment | null;
    commentCount: number;
  }>(async () => {
    if (isFirebaseMockMode())
      return posts.map((p) => ({ postId: p.id, comment: null, commentCount: p.commentCount ?? 0 }));
    if (!groupId || posts.length === 0) return [];

    // Batch fetch: limit concurrent requests to avoid overwhelming Firestore
    const batchSize = 10;
    const out: Array<{ postId: string; comment: Comment | null; commentCount: number }> = [];

    for (let i = 0; i < posts.length; i += batchSize) {
      const batch = posts.slice(i, i + batchSize);
      const promises = batch.map(async (p) => {
        try {
          const cref = collection(db, 'groups', groupId, 'posts', p.id, 'comments');
          const cq = query(cref, orderBy('createdAt', 'desc'), limit(5));
          const cs = await getDocs(cq);
          // 不是伺服器寫的「助理回覆」不顯示
          const recent = visibleComments(
            cs.docs.map((d: any) => ({ id: d.id, postId: p.id, ...(d.data() as any) }) as Comment),
          );
          const c = recent[0] ?? null;

          // Get comment count
          const cqCount = query(collection(db, 'groups', groupId, 'posts', p.id, 'comments'));
          const csCount = await getDocs(cqCount);
          const commentCount = visibleComments(
            csCount.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }) as Comment),
          ).length;

          return { postId: p.id, comment: c, commentCount };
        } catch (e) {
          console.warn(`[GroupDetail] Failed to fetch comments for post ${p.id}:`, e);
          return { postId: p.id, comment: null, commentCount: 0 };
        }
      });

      const results = await Promise.all(promises);
      out.push(...results);
    }

    return out;
  }, [db, groupId, posts.length > 0 ? posts[0].id : '']);

  const lastComments = useMemo(() => {
    const m: Record<string, Comment | null> = {};
    for (const row of lastCommentRows) m[row.postId] = row.comment;
    return m;
  }, [lastCommentRows]);

  const commentCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const row of lastCommentRows) m[row.postId] = row.commentCount;
    return m;
  }, [lastCommentRows]);

  const visiblePosts = useMemo(() => {
    let base = [...posts];

    // Sort: pinned posts first, then by creation time
    base.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      if (a.pinned && b.pinned) {
        const aTime = (a.pinnedAt?.toMillis?.() ?? (a.pinnedAt?.seconds ?? 0) * 1000) as number;
        const bTime = (b.pinnedAt?.toMillis?.() ?? (b.pinnedAt?.seconds ?? 0) * 1000) as number;
        return bTime - aTime;
      }
      return 0;
    });

    // Filter by topic
    if (selectedTopicFilter) {
      base = base.filter((p) => p.topic === selectedTopicFilter);
    }

    // Filter by search query
    if (!q.trim()) return base;
    const needle = q.trim().toLowerCase();
    return base.filter((p) => {
      const hay = `${p.title}\n${p.body}\n${p.authorName ?? ''}\n${p.authorId}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [posts, q, selectedTopicFilter]);

  const setPublished = async (next: boolean) => {
    setErr(null);
    if (!groupId) return;
    if (!auth.user) {
      setErr('請先登入');
      return;
    }
    if (!canManageCourse) {
      setErr('你沒有權限管理此課程');
      return;
    }
    try {
      await setDoc(doc(db, 'groups', groupId), { isPublished: next }, { merge: true });
      reloadGroup();
    } catch (e: any) {
      setErr(e?.message ?? '更新發布狀態失敗');
    }
  };

  const resetJoinCode = async () => {
    setErr(null);
    if (!groupId) return;
    if (!auth.user) {
      setErr('請先登入');
      return;
    }
    if (!canManageCourse) {
      setErr('你沒有權限重設加入碼');
      return;
    }

    try {
      let code = generateJoinCode(8);
      for (let i = 0; i < 8; i++) {
        const qy = query(collection(db, 'groups'), where('joinCode', '==', code), limit(1));
        const snap = await getDocs(qy);
        if (snap.empty) break;
        code = generateJoinCode(8);
      }

      await setDoc(doc(db, 'groups', groupId), { joinCode: code }, { merge: true });
      reloadGroup();

      // Keep denormalized users/{uid}/groups/{groupId}.joinCode in sync for all members (MVP, small classes)
      const mSnap = await getDocs(collection(db, 'groups', groupId, 'members'));
      for (const m of mSnap.docs) {
        const uid = (m.data() as any)?.uid ?? m.id;
        if (!uid) continue;
        await setDoc(doc(db, 'users', uid, 'groups', groupId), { joinCode: code }, { merge: true });
      }

      reloadMember();
    } catch (e: any) {
      setErr(e?.message ?? '重設加入碼失敗');
    }
  };

  const onTogglePin = async (postId: string, currentPinned: boolean) => {
    if (!groupId || !canManageCourse) return;
    try {
      await updateDoc(doc(db, 'groups', groupId, 'posts', postId), {
        pinned: !currentPinned,
        pinnedAt: !currentPinned ? serverTimestamp() : null,
      });
      reloadPosts();
    } catch (e: any) {
      setErr(e?.message ?? '置頂操作失敗');
    }
  };

  const onToggleLike = async (postId: string) => {
    if (!groupId || !auth.user) return;
    try {
      const postRef = doc(db, 'groups', groupId, 'posts', postId);
      const postSnap = await getDoc(postRef);
      const postData = postSnap.data() as any;
      const likedBy = postData?.likedBy ?? [];
      const userHasLiked = likedBy.includes(auth.user.uid);

      let newLikedBy: string[];
      if (userHasLiked) {
        newLikedBy = likedBy.filter((id: string) => id !== auth.user.uid);
      } else {
        newLikedBy = [...likedBy, auth.user.uid];
      }

      await updateDoc(postRef, {
        likes: newLikedBy.length,
        likedBy: newLikedBy,
      });

      setReactionStates((prev) => ({
        ...prev,
        [postId]: !userHasLiked,
      }));

      reloadPosts();
    } catch (e: any) {
      setErr(e?.message ?? '反應操作失敗');
    }
  };

  const onCreatePost = async () => {
    if (posting.current) return;
    setErr(null);
    if (!auth.user) {
      setErr('請先到『我的』登入後再發文');
      return;
    }
    if (!groupId) {
      setErr('缺少 groupId');
      return;
    }
    if (!title.trim() || !body.trim()) {
      setErr('請輸入標題與內容');
      return;
    }
    if (composeKind === 'announcement' && !canCreateAnnouncement) {
      setErr('只有課程管理者可以發布課程公告');
      return;
    }

    try {
      posting.current = true;
      setFileBusy(true);
      const progress = uploadDraft.current ?? {
        postId: doc(collection(db, 'groups', groupId, 'posts')).id,
        completed: new Map<DocumentPicker.DocumentPickerAsset, string>(),
      };
      uploadDraft.current = progress;
      setAttachmentsLocked(true);
      const postRef = doc(db, 'groups', groupId, 'posts', progress.postId);
      const attachments: string[] = [];
      if (isSupabaseFileStorageEnabled()) {
        for (const [index, file] of postFiles.entries()) {
          let completed = progress.completed.get(file);
          if (completed) {
            try { await claimPrivateFile(completed, `groups/${groupId}/posts/${postRef.id}`); }
            catch (error) {
              if ((error as { statusCode?: number }).statusCode !== 410) throw error;
              progress.completed.delete(file);
              completed = undefined;
            }
          }
          if (completed) {
            attachments.push(completed);
            continue;
          }
          const path = privateGroupPostPath(
            groupId,
            postRef.id,
            safePrivateFileName(`${index}-${Date.now().toString(36)}-${privateFileNonce()}`, file.name),
          );
          if (!path) throw new Error('附件路徑無效');
          const blob = await (await fetch(file.uri)).blob();
          await uploadPrivateFile({ path, body: blob, originalFilename: file.name, contentType: file.mimeType || blob.type });
          progress.completed.set(file, path);
          try { await claimPrivateFile(path, `groups/${groupId}/posts/${postRef.id}`); }
          catch (error) { if ((error as { statusCode?: number }).statusCode === 410) progress.completed.delete(file); throw error; }
          attachments.push(path);
        }
      }
      await setDoc(postRef, {
        ...(attachments.length ? { attachments } : {}),
        kind: composeKind,
        title: title.trim(),
        body: body.trim(),
        topic: topic,
        createdAt: serverTimestamp(),
        authorId: auth.user.uid,
        authorName: auth.profile?.displayName ?? null,
        solved: composeKind === 'question' ? false : undefined,
        schoolId: school.id,
        likes: 0,
        likedBy: [],
        published: true,
        status: 'published',
        deleted: false,
        deletedAt: null,
      });

      // 如果是問題，助理回覆由伺服器在提問建立後產生，這邊不用再寫
      uploadDraft.current = null;
      setAttachmentsLocked(false);
      setPostFiles([]);
      setTitle('');
      setBody('');
      setTopic('課程討論');
      reloadPosts();
    } catch (e: any) {
      setErr(e?.statusCode === 429 ? PRIVATE_FILE_UPLOAD_RATE_MESSAGE : e?.message ?? '發文失敗');
    } finally {
      posting.current = false;
      setFileBusy(false);
    }
  };

  const onMarkBestAnswer = async (postId: string, commentId: string) => {
    if (!groupId || !auth.user) return;
    try {
      await updateDoc(doc(db, 'groups', groupId, 'posts', postId, 'comments', commentId), {
        isBestAnswer: true,
      });
      await updateDoc(doc(db, 'groups', groupId, 'posts', postId), {
        solved: true,
        bestAnswerCommentId: commentId,
      });
      reloadPosts();
    } catch {}
  };

  const onArchiveToKnowledgeBase = async (postId: string, postTitle: string, postBody: string) => {
    if (!groupId || !auth.user) return;
    Alert.alert('歸入知識庫', `將「${postTitle}」歸入此課程的知識庫，讓未來的同學更容易找到？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '確認歸入',
        onPress: async () => {
          try {
            await setDoc(
              doc(db, 'groups', groupId, 'knowledgeBase', postId),
              {
                postId,
                title: postTitle,
                summary: postBody.slice(0, 200),
                archivedAt: serverTimestamp(),
                archivedBy: auth.user!.uid,
              },
              { merge: true },
            );
            await updateDoc(doc(db, 'groups', groupId, 'posts', postId), {
              archivedToKnowledge: true,
            });
            Alert.alert('已歸入知識庫！', '其他同學搜尋時將能找到這則問答。');
          } catch {}
        },
      },
    ]);
  };

  const onAddComment = async (postId: string) => {
    setErr(null);
    if (!auth.user) {
      setErr('請先登入後再留言');
      return;
    }
    if (!groupId) return;
    const text = body.trim();
    if (!text) {
      setErr('留言內容不可空白');
      return;
    }
    try {
      await addDoc(collection(db, 'groups', groupId, 'posts', postId, 'comments'), {
        body: text,
        createdAt: serverTimestamp(),
        authorId: auth.user.uid,
        authorName: auth.profile?.displayName ?? null,
      });
      setBody('');
      reloadComments();
    } catch (e: any) {
      setErr(e?.message ?? '留言失敗');
    }
  };

  if (groupLoading) return <LoadingState title="群組" subtitle="載入中..." rows={2} />;
  if (groupError) return <ErrorState title="群組" subtitle="讀取群組失敗" hint={groupError} />;

  return (
    <Screen>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 12, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING }}
      >
        {group?.type === 'club' && group.schoolId === school.id && groupId && auth.user?.uid && (
          <ClubProfile
            key={JSON.stringify([auth.user.uid, school.id, groupId])}
            uid={auth.user.uid}
            schoolId={school.id}
            groupId={groupId}
          />
        )}
        {group?.type === 'club' && group.schoolId === school.id && groupId && auth.user?.uid && clubSummaryEnabled() && (
          <ClubSummary
            key={`${auth.user.uid}:${school.id}:${groupId}`}
            uid={auth.user.uid}
            schoolId={school.id}
            groupId={groupId}
          />
        )}
        <Card
          title="群組資訊"
          subtitle={`${group?.type === 'course' ? '課程' : group?.type === 'club' ? '社團' : '群組'} · ${group?.name ?? ''}`}
        >
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {group?.type === 'course' ? (
              <Pill
                text={
                  (group?.verification?.status ?? 'unverified') === 'verified_teacher'
                    ? '老師認證'
                    : '未驗證'
                }
                kind={
                  (group?.verification?.status ?? 'unverified') === 'verified_teacher'
                    ? 'accent'
                    : 'default'
                }
              />
            ) : null}
            {group?.type === 'course' ? (
              <Pill text={group?.isPublished ? '已發布' : '未發布'} />
            ) : null}
          </View>

          <Text style={{ color: theme.colors.muted, marginTop: 6 }}>
            加入碼：{group?.joinCode ?? '-'}
          </Text>

          <View style={{ marginTop: 10, flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Button
              text={group?.type === 'club' ? '社員名單' : '成員'}
              kind="primary"
              onPress={() => nav?.navigate?.('GroupMembers', { groupId })}
            />
            {notesScope && (
              <Button
                text="課程筆記"
                onPress={() => navigateToCourseScreen(nav, auth.profile?.role, 'CourseNotes', notesScope)}
              />
            )}
            {group?.type === 'course' ? (
              <Button
                text="作業 / 成績"
                onPress={() => {
                  if (!groupId) return;
                  navigateToCourseScreen(nav, auth.profile?.role, 'CourseHub', {
                    groupId,
                    groupName: group?.name,
                  });
                }}
              />
            ) : null}
          </View>

          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pill text="公告、問答與貼文" kind="accent" />
          </View>

          {err ? (
            <View style={{ marginTop: 10 }}>
              <Pill text={err} />
            </View>
          ) : null}
        </Card>

        {(coverPath || group?.coverUrl) && (
          <PrivateImage
            key={coverRevision}
            uri={coverPath || group!.coverUrl!}
            style={{ width: '100%', height: 180 }}
          />
        )}
        {isSupabaseFileStorageEnabled() &&
          ['owner', 'admin', 'instructor', 'moderator'].includes(myRole) && (
            <Button
              text="更換群組封面"
              disabled={fileBusy}
              onPress={async () => {
                if (!groupId || fileBusy) return;
                setFileBusy(true);
                try {
                  const file = await storage.pickImage({ quality: 0.85 });
                  if (!file) return;
                  const extension = file.type?.split('/')[1]?.replace(/[^a-zA-Z0-9]/g, '') || 'jpg';
                  const path = privateGroupCoverPath(groupId, extension);
                  if (!path) throw new Error('封面路徑無效');
                  const blob = await (await fetch(file.uri)).blob();
                  const uploaded = await uploadPrivateFile({
                    path,
                    body: blob,
                    contentType: file.type || blob.type,
                  });
                  await claimPrivateFile(uploaded.path, `groups/${groupId}`);
                  await updateDoc(doc(db, 'groups', groupId), { coverUrl: uploaded.path });
                  setCoverPath(uploaded.path);
                  setCoverRevision((value) => value + 1);
                } catch {
                  Alert.alert('封面更新失敗', '請稍後再試。');
                } finally {
                  setFileBusy(false);
                }
              }}
            />
          )}

        {canManageCourse ? (
          <Card
            title="課程管理（教師）"
            subtitle={
              myRole === 'owner'
                ? '群組建立者'
                : myRole === 'instructor'
                  ? '授課教師'
                  : '群組管理員'
            }
          >
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              <Button
                text={group?.isPublished ? '設為未發布' : '設為已發布'}
                kind="primary"
                onPress={() => setPublished(!group?.isPublished)}
              />
              <Button text="重設加入碼" onPress={resetJoinCode} />
            </View>
            <Text style={{ color: theme.colors.muted, fontSize: 12, lineHeight: 18 }}>
              已發布的課程會出現在「公開課程」列表，但加入仍需要加入碼。
            </Text>
          </Card>
        ) : null}

        <Card title="搜尋">
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="搜尋（標題/內容/作者）"
            placeholderTextColor={theme.colors.muted}
            style={{
              marginTop: 10,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface2,
              color: theme.colors.text,
            }}
          />
        </Card>

        <Card
          title="發布內容"
          subtitle={
            canCreateAnnouncement
              ? '發布課程公告、提出問題，或與群組成員分享資訊。'
              : '提出問題或分享資訊。課程公告由教師與管理員發布。'
          }
        >
          {isSupabaseFileStorageEnabled() && (
            <Button
              text={`附加圖片或文件（${postFiles.length}）`}
              disabled={fileBusy || attachmentsLocked}
              onPress={async () => {
                try {
                  const picked = await DocumentPicker.getDocumentAsync({
                    type: [
                      'image/*',
                      'application/pdf',
                      'text/plain',
                      'application/msword',
                      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    ],
                    multiple: true,
                    copyToCacheDirectory: true,
                  });
                  if (!picked.canceled) {
                    if (picked.assets.length > PRIVATE_FILE_UPLOADS_PER_MINUTE) {
                      setErr(`單次最多選取 ${PRIVATE_FILE_UPLOADS_PER_MINUTE} 個附件`);
                      return;
                    }
                    setPostFiles(picked.assets);
                  }
                } catch {
                  Alert.alert('無法選取附件');
                }
              }}
            />
          )}
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Button
              text={composeKind === 'question' ? '✓ 問題' : '問題'}
              onPress={() => setComposeKind('question')}
            />
            <Button
              text={composeKind === 'post' ? '✓ 貼文' : '貼文'}
              onPress={() => setComposeKind('post')}
            />
            {canCreateAnnouncement ? (
              <Button
                text={composeKind === 'announcement' ? '✓ 公告' : '公告'}
                onPress={() => setComposeKind('announcement')}
              />
            ) : (
              <Pill text="課程公告僅教師 / 管理者可發" kind="default" />
            )}
          </View>

          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="標題"
            placeholderTextColor={theme.colors.muted}
            style={{
              marginTop: 10,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface2,
              color: theme.colors.text,
            }}
          />
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder={composeKind === 'announcement' ? '公告內容' : '內容'}
            placeholderTextColor={theme.colors.muted}
            multiline
            style={{
              marginTop: 10,
              minHeight: 90,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface2,
              color: theme.colors.text,
              textAlignVertical: 'top',
            }}
          />

          <View style={{ marginTop: 12 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '700', marginBottom: 8 }}>
              主題分類
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {(['課程討論', '作業問題', '考試準備', '資源分享', '其他'] as Topic[]).map((t) => (
                <Pressable
                  key={t}
                  accessibilityRole="button"
                  accessibilityState={{ selected: topic === t }}
                  onPress={() => setTopic(t)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 12,
                    minHeight: 44,
                    justifyContent: 'center',
                    paddingVertical: 10,
                    borderRadius: theme.radius.full,
                    backgroundColor: topic === t ? theme.colors.accent : theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: topic === t ? theme.colors.accent : theme.colors.border,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: topic === t ? theme.colors.onAccent : theme.colors.text,
                      fontSize: 12,
                      fontWeight: '600',
                    }}
                  >
                    {t}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View style={{ marginTop: 12, flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Button
              text={auth.user ? '送出' : '請先登入'}
              kind="primary"
              disabled={!auth.user || fileBusy}
              onPress={onCreatePost}
            />
            <Button
              text="放棄草稿"
              disabled={fileBusy}
              onPress={() => {
                uploadDraft.current = null;
                setAttachmentsLocked(false);
                setPostFiles([]);
                setTitle('');
                setBody('');
                setTopic('課程討論');
                setErr(null);
              }}
            />
            <Button
              text="重新整理"
              onPress={() => {
                reloadPosts();
                reloadComments();
              }}
            />
          </View>
        </Card>

        {postsLoading ? (
          <LoadingState title="貼文" subtitle="載入中..." rows={3} />
        ) : postsError ? (
          <ErrorState
            title="貼文"
            subtitle="讀取貼文失敗"
            hint={postsError}
            actionText="重試"
            onAction={reloadPosts}
          />
        ) : (
          <Card title="公告與討論" subtitle="最新 50 則">
            <SectionTitle text="篩選主題" />
            <View style={{ marginTop: 10, flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedTopicFilter === null }}
                onPress={() => setSelectedTopicFilter(null)}
                style={({ pressed }) => ({
                  paddingHorizontal: 12,
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingVertical: 10,
                  borderRadius: theme.radius.full,
                  backgroundColor:
                    selectedTopicFilter === null ? theme.colors.accent : theme.colors.surface2,
                  borderWidth: 1,
                  borderColor:
                    selectedTopicFilter === null ? theme.colors.accent : theme.colors.border,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text
                  style={{
                    color: selectedTopicFilter === null ? theme.colors.onAccent : theme.colors.text,
                    fontSize: 12,
                    fontWeight: '600',
                  }}
                >
                  全部
                </Text>
              </Pressable>
              {(['課程討論', '作業問題', '考試準備', '資源分享', '其他'] as Topic[]).map((t) => (
                <Pressable
                  key={t}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedTopicFilter === t }}
                  onPress={() => setSelectedTopicFilter(selectedTopicFilter === t ? null : t)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 12,
                    minHeight: 44,
                    justifyContent: 'center',
                    paddingVertical: 10,
                    borderRadius: theme.radius.full,
                    backgroundColor:
                      selectedTopicFilter === t ? theme.colors.accent : theme.colors.surface2,
                    borderWidth: 1,
                    borderColor:
                      selectedTopicFilter === t ? theme.colors.accent : theme.colors.border,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: selectedTopicFilter === t ? theme.colors.onAccent : theme.colors.text,
                      fontSize: 12,
                      fontWeight: '600',
                    }}
                  >
                    {t}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={{ marginTop: 12 }}>
              <SectionTitle text={`結果：${visiblePosts.length}`} />
            </View>
            <View style={{ marginTop: 10, gap: 10 }}>
              {visiblePosts.map((p) => {
                const lastComment = lastComments[p.id];
                const isQuestion = p.kind === 'question';
                const isOwnerOrTeacher = canManageCourse || p.authorId === auth.user?.uid;

                return (
                  <View
                    key={p.id}
                    style={{
                      borderRadius: theme.radius.lg,
                      backgroundColor: theme.colors.surface,
                      borderWidth: 1,
                      borderColor: p.pinned
                        ? theme.colors.accent
                        : isQuestion && p.solved
                          ? theme.colors.success
                          : theme.colors.border,
                      padding: 16,
                      gap: 10,
                      ...softShadowStyle(theme.shadows.soft),
                    }}
                  >
                    {/* 標頭 - 含置頂標籤 */}
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                      <View style={{ flex: 1 }}>
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            gap: 6,
                            marginBottom: 6,
                            alignItems: 'center',
                          }}
                        >
                          {p.pinned && (
                            <View
                              style={{
                                backgroundColor: theme.colors.accentSoft,
                                paddingHorizontal: 8,
                                paddingVertical: 4,
                                borderRadius: theme.radius.full,
                              }}
                            >
                              <Text
                                style={{
                                  color: theme.colors.accent,
                                  fontSize: 11,
                                  fontWeight: '700',
                                }}
                              >
                                📌 置頂
                              </Text>
                            </View>
                          )}
                          <Pill
                            text={
                              isQuestion
                                ? p.solved
                                  ? '✓ 已解決'
                                  : '問題'
                                : p.kind === 'announcement'
                                  ? '公告'
                                  : '貼文'
                            }
                            kind={
                              isQuestion && p.solved ? 'success' : isQuestion ? 'accent' : 'default'
                            }
                            size="sm"
                          />
                          {p.topic && <Pill text={p.topic} kind="default" size="sm" />}
                          {(p as any).archivedToKnowledge && (
                            <Pill text="📚 知識庫" kind="accent" size="sm" />
                          )}
                        </View>
                        <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 15 }}>
                          {p.title}
                        </Text>
                        <Text style={{ color: theme.colors.muted, fontSize: 12, marginTop: 2 }}>
                          {p.authorName ?? p.authorId}
                        </Text>
                      </View>
                      {canManageCourse && (
                        <Pressable
                          onPress={() => onTogglePin(p.id, p.pinned || false)}
                          style={({ pressed }) => ({
                            padding: 8,
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <Text style={{ fontSize: 18 }}>{p.pinned ? '📌' : '📍'}</Text>
                        </Pressable>
                      )}
                    </View>

                    <Text style={{ color: theme.colors.text, lineHeight: 20 }} numberOfLines={3}>
                      {p.body}
                    </Text>
                    {privateAttachmentPaths(p.attachments).map((path) => (
                      <PrivateAttachment key={path} path={path} />
                    ))}

                    {/* 助理回覆或最新留言 */}
                    {lastComment ? (
                      <View
                        style={{
                          padding: 10,
                          borderRadius: theme.radius.md,
                          backgroundColor: isAssistantComment(lastComment)
                            ? theme.colors.accentSoft
                            : lastComment.isBestAnswer
                              ? theme.colors.successSoft
                              : theme.colors.surface2,
                          borderWidth: 1,
                          borderColor: lastComment.isBestAnswer
                            ? theme.colors.success
                            : isAssistantComment(lastComment)
                              ? theme.colors.accent
                              : theme.colors.border,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            marginBottom: 4,
                          }}
                        >
                          {isAssistantComment(lastComment) && (
                            <Ionicons
                              name="chatbubble-outline"
                              size={12}
                              color={theme.colors.accent}
                            />
                          )}
                          {lastComment.isBestAnswer && (
                            <Ionicons
                              name="checkmark-circle"
                              size={12}
                              color={theme.colors.success}
                            />
                          )}
                          <Text
                            style={{
                              color: isAssistantComment(lastComment) ? theme.colors.accent : theme.colors.muted,
                              fontSize: 11,
                              fontWeight: '700',
                            }}
                          >
                            {lastComment.isBestAnswer
                              ? '最佳解答'
                              : isAssistantComment(lastComment)
                                ? ASSISTANT_AUTHOR_NAME
                                : `留言：${lastComment.authorName ?? lastComment.authorId ?? ''}`}
                          </Text>
                        </View>
                        <Text
                          style={{ color: theme.colors.text, fontSize: 13, lineHeight: 18 }}
                          numberOfLines={2}
                        >
                          {lastComment.body}
                        </Text>
                      </View>
                    ) : p.kind === 'question' && groupId && !isFirebaseMockMode() ? (
                      <AssistantReplyPending
                        groupId={groupId}
                        postId={p.id}
                        createdAt={p.createdAt}
                        status={p.assistantReply?.status}
                        onArrived={reloadComments}
                      />
                    ) : null}

                    {/* 回覆計數 */}
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Ionicons name="chatbubble-outline" size={14} color={theme.colors.muted} />
                        <Text style={{ color: theme.colors.muted, fontSize: 12 }}>
                          {commentCounts[p.id] || 0} 回覆
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => onToggleLike(p.id)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          opacity: pressed ? 0.7 : 1,
                        })}
                      >
                        <Ionicons
                          name={reactionStates[p.id] || p.userLiked ? 'heart' : 'heart-outline'}
                          size={14}
                          color={
                            reactionStates[p.id] || p.userLiked
                              ? theme.colors.danger
                              : theme.colors.muted
                          }
                        />
                        <Text
                          style={{
                            color:
                              reactionStates[p.id] || p.userLiked
                                ? theme.colors.danger
                                : theme.colors.muted,
                            fontSize: 12,
                            fontWeight: reactionStates[p.id] || p.userLiked ? '600' : '400',
                          }}
                        >
                          {p.likes || 0}
                        </Text>
                      </Pressable>
                    </View>

                    {/* 操作按鈕 */}
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => nav?.navigate?.('GroupPost', { groupId, postId: p.id })}
                        style={({ pressed }) => ({
                          paddingHorizontal: 14,
                          minHeight: 44,
                          justifyContent: 'center',
                          paddingVertical: 10,
                          borderRadius: theme.radius.full,
                          backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
                        })}
                      >
                        <Text
                          style={{ color: theme.colors.onAccent, fontWeight: '700', fontSize: 13 }}
                        >
                          查看 / 留言
                        </Text>
                      </Pressable>

                      {p.authorId !== 'ai-assistant' && (
                        <Pressable
                          onPress={() =>
                            nav?.navigate?.('Chat', {
                              kind: 'dm',
                              peerId: p.authorId,
                              refPostId: p.id,
                            })
                          }
                          style={({ pressed }) => ({
                            paddingHorizontal: 14,
                            minHeight: 44,
                            justifyContent: 'center',
                            paddingVertical: 10,
                            borderRadius: theme.radius.full,
                            backgroundColor: theme.colors.surface2,
                            borderWidth: 1,
                            borderColor: theme.colors.border,
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <Text style={{ color: theme.colors.text, fontSize: 13 }}>私訊</Text>
                        </Pressable>
                      )}

                      {isOwnerOrTeacher && isQuestion && !p.solved && (
                        <Pressable
                          onPress={() =>
                            nav?.navigate?.('GroupPost', {
                              groupId,
                              postId: p.id,
                              markBestMode: true,
                            })
                          }
                          style={({ pressed }) => ({
                            paddingHorizontal: 14,
                            minHeight: 44,
                            justifyContent: 'center',
                            paddingVertical: 10,
                            borderRadius: theme.radius.full,
                            backgroundColor: pressed
                              ? theme.colors.successSoft
                              : theme.colors.successSoft,
                            borderWidth: 1,
                            borderColor: theme.colors.success,
                          })}
                        >
                          <Text
                            style={{ color: theme.colors.success, fontSize: 13, fontWeight: '700' }}
                          >
                            標記最佳解答
                          </Text>
                        </Pressable>
                      )}

                      {isOwnerOrTeacher &&
                        isQuestion &&
                        p.solved &&
                        !(p as any).archivedToKnowledge && (
                          <Pressable
                            onPress={() => onArchiveToKnowledgeBase(p.id, p.title, p.body)}
                            style={({ pressed }) => ({
                              paddingHorizontal: 14,
                              minHeight: 44,
                              justifyContent: 'center',
                              paddingVertical: 10,
                              borderRadius: theme.radius.full,
                              backgroundColor: theme.colors.accentSoft,
                              borderWidth: 1,
                              borderColor: theme.colors.accent,
                              opacity: pressed ? 0.7 : 1,
                            })}
                          >
                            <Text
                              style={{
                                color: theme.colors.accent,
                                fontSize: 13,
                                fontWeight: '700',
                              }}
                            >
                              📚 歸入知識庫
                            </Text>
                          </Pressable>
                        )}
                    </View>
                  </View>
                );
              })}

              {visiblePosts.length === 0 ? (
                <Text style={{ color: theme.colors.muted }}>目前沒有貼文。</Text>
              ) : null}
            </View>
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}
