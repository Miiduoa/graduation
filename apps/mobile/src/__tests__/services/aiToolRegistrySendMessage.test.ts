/**
 * aiToolRegistry 的 send_message：單一收件人沿用固定的一對一對話。
 *
 * 模擬的資料來源與 firebaseSource.createConversation 相同：
 *  - 有給對話 ID：文件已存在就沿用，不存在才建立
 *  - 沒給對話 ID：每次另建一份新文件
 */

type MockConversation = { id: string; memberIds: string[]; schoolId?: string };

const mockConversations = new Map<string, MockConversation>();
const mockState = { autoId: 0, messageId: 0, refuseNewConversations: false };

const mockCreateConversation = jest.fn(
  async (participantIds: string[], schoolId?: string, conversationId?: string) => {
    const existing = conversationId ? mockConversations.get(conversationId) : undefined;
    if (existing) return existing;
    if (mockState.refuseNewConversations) throw new Error('Missing or insufficient permissions.');
    mockState.autoId += 1;
    const created: MockConversation = {
      id: conversationId ?? `auto-${mockState.autoId}`,
      memberIds: Array.from(new Set(participantIds)).sort(),
      schoolId,
    };
    mockConversations.set(created.id, created);
    return created;
  },
);

const mockSendMessage = jest.fn(async (data: Record<string, unknown>) => {
  mockState.messageId += 1;
  return { id: `msg-${mockState.messageId}`, ...data };
});

jest.mock('firebase/functions', () => ({
  getFunctions: jest.fn(() => ({})),
  httpsCallable: jest.fn(() => jest.fn(async () => ({ data: {} }))),
}));

jest.mock('../../firebase', () => ({
  getFirebaseApp: jest.fn(() => ({})),
  getCloudFunctionRegion: jest.fn(() => 'asia-east1'),
  getFunctionsInstance: jest.fn(() => ({})),
  getDb: jest.fn(() => ({})),
  hasUsableFirebaseConfig: jest.fn(() => false),
}));

jest.mock('../../services/cloudFunctions', () => ({
  getCloudFunctionUrl: jest.fn((name: string) => `https://functions.test/${name}`),
  getFirebaseAuthHeaders: jest.fn(async () => ({})),
  getAIServerBaseUrl: jest.fn(() => 'https://ai.test'),
}));

jest.mock('../../data/source', () => ({
  hasDataSource: () => true,
  getDataSource: () => ({
    createConversation: mockCreateConversation,
    sendMessage: mockSendMessage,
  }),
}));

jest.mock('../../data/puDiningCatalog', () => ({
  getPuDiningCafeterias: () => [],
  getPuDiningMenuItems: () => [],
  isProvidenceDiningSchoolId: () => false,
}));

import {
  executeToolStandard,
  formatStandardToolMessage,
  getResultBadge,
  type StandardToolResult,
  type ToolExecutionContext,
} from '../../services/aiToolRegistry';
import { deriveDmConversationId } from '../../utils/conversationAccess';

const SENDER = 'u1';
// Firebase Auth 自動產生的帳號 uid
const PEER = 'Xk3pQ9vT2mB7aZc1LwEr5yUo8HnD';
const PEER_DM_ID = 'dm_pu_Xk3pQ9vT2mB7aZc1LwEr5yUo8HnD_u1';
// 學號登入建立的帳號 uid（後端 buildPuStudentUid）
const PU_PEER = 'pu-411012345';
const OTHER = 'Qw8eRt2yUi5oPa9sDf3gHj6kLz1x';

const ctx: ToolExecutionContext = {
  userId: SENDER,
  schoolId: 'pu',
  role: 'student',
  isOnline: true,
};

function send(args: Record<string, unknown>, context: ToolExecutionContext = ctx) {
  return executeToolStandard('send_message', args, context);
}

function sentConversationIds(): unknown[] {
  return mockSendMessage.mock.calls.map(([data]) => data.conversationId);
}

function expectReportedAsFailure(result: StandardToolResult) {
  expect(result.success).toBe(false);
  expect(result.errorCode).toBe('execution_failed');
  expect(result.isWrite).toBe(true);
  expect(result.isDraft).toBe(false);
  expect(result.recordId).toBeUndefined();
  expect(result.summary).not.toMatch(/已送出/);
  expect(formatStandardToolMessage(result)).not.toMatch(/✅|已為你完成|已送出/);
  expect(getResultBadge(result).badge).toBe('blocked');
}

beforeEach(() => {
  mockConversations.clear();
  mockState.autoId = 0;
  mockState.messageId = 0;
  mockState.refuseNewConversations = false;
  mockCreateConversation.mockClear();
  mockSendMessage.mockClear();
});

describe('send_message — 單一收件人使用固定的一對一對話 ID', () => {
  it('推導出的 ID 與聊天畫面相同，訊息送進這份對話', async () => {
    const result = await send({ text: '明天見', targets: PEER });

    expect(result.success).toBe(true);
    expect(result.isWrite).toBe(true);
    expect(result.isDraft).toBe(false);
    expect(result.recordId).toBe('msg-1');
    expect(deriveDmConversationId('pu', SENDER, PEER)).toBe(PEER_DM_ID);
    expect(mockCreateConversation.mock.calls).toEqual([[[SENDER, PEER], 'pu', PEER_DM_ID]]);
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: PEER_DM_ID, senderId: SENDER, content: '明天見' }),
    );
  });

  it('學號登入帳號的 uid（pu-學號）也是帳號 uid', async () => {
    const result = await send({ text: '收到', targets: PU_PEER });

    expect(result.success).toBe(true);
    expect(mockCreateConversation.mock.calls).toEqual([
      [[SENDER, PU_PEER], 'pu', 'dm_pu_pu-411012345_u1'],
    ]);
    expect(sentConversationIds()).toEqual(['dm_pu_pu-411012345_u1']);
  });

  it.each([
    ['targets 陣列', { text: '嗨', targets: [PEER] }],
    ['舊欄位 peerId', { text: '嗨', peerId: PEER }],
    ['舊欄位 recipientId', { text: '嗨', recipientId: PEER }],
    ['清單裡有寄件人自己與重複的收件人', { text: '嗨', targets: `${SENDER}, ${PEER}、${PEER}` }],
  ])('%s 也算單一收件人', async (_label, args) => {
    const result = await send(args);

    expect(result.success).toBe(true);
    expect(mockCreateConversation.mock.calls).toEqual([[[SENDER, PEER], 'pu', PEER_DM_ID]]);
    expect(sentConversationIds()).toEqual([PEER_DM_ID]);
  });

  it('學校不同，對話也不同', async () => {
    await send({ text: '嗨', targets: PEER }, { ...ctx, schoolId: 'tw-nchu' });

    expect(sentConversationIds()).toEqual(['dm_tw-nchu_Xk3pQ9vT2mB7aZc1LwEr5yUo8HnD_u1']);
  });
});

describe('send_message — 重複送給同一個人', () => {
  it('第二次沿用第一次的對話，不另建一份', async () => {
    const first = await send({ text: '第一則', targets: PEER });
    const second = await send({ text: '第二則', targets: PEER });

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(sentConversationIds()).toEqual([PEER_DM_ID, PEER_DM_ID]);
    expect([...mockConversations.keys()]).toEqual([PEER_DM_ID]);
  });

  it('對方回傳時也落在同一份對話', async () => {
    await send({ text: '在嗎', targets: PEER });
    await send({ text: '在', targets: SENDER }, { ...ctx, userId: PEER });

    expect(sentConversationIds()).toEqual([PEER_DM_ID, PEER_DM_ID]);
    expect([...mockConversations.keys()]).toEqual([PEER_DM_ID]);
  });

  it('聊天畫面已建立的對話直接沿用', async () => {
    mockConversations.set(PEER_DM_ID, { id: PEER_DM_ID, memberIds: [PEER, SENDER], schoolId: 'pu' });

    const result = await send({ text: '接著聊', targets: PEER });

    expect(result.success).toBe(true);
    expect(sentConversationIds()).toEqual([PEER_DM_ID]);
    expect(mockConversations.size).toBe(1);
  });
});

describe('send_message — 沒有改變的行為', () => {
  it('多位收件人：照原本的方式建立對話，不帶對話 ID', async () => {
    const result = await send({ text: '開會', targets: `${PEER}, ${OTHER}` });

    expect(result.success).toBe(true);
    expect(mockCreateConversation.mock.calls).toEqual([[[SENDER, PEER, OTHER], 'pu']]);
    expect(sentConversationIds()).toEqual(['auto-1']);
  });

  it('已指定 conversationId：直接送，不建立對話', async () => {
    const result = await send({ text: '補充', conversationId: 'conv-existing', targets: PEER });

    expect(result.success).toBe(true);
    expect(mockCreateConversation).not.toHaveBeenCalled();
    expect(sentConversationIds()).toEqual(['conv-existing']);
  });

  it('只填了自己：照原本的方式處理，不推導對話 ID', async () => {
    await send({ text: '備忘', targets: SENDER });

    expect(mockCreateConversation.mock.calls).toEqual([[[SENDER, SENDER], 'pu']]);
  });
});

describe('send_message — 收件人不是帳號 uid', () => {
  it.each([
    ['純數字學號', '411012345'],
    ['數字型別的學號', 411012345],
    ['s 開頭的學號', 's411012345'],
    ['字母開頭的學號', 'B10901234'],
    ['字母結尾的學號', '40747001S'],
    ['教職員編號', '10234'],
    ['學校信箱', 's411012345@pu.edu.tw'],
    ['姓名', '小敏'],
    ['含路徑分隔字元', 'abc/messages/def'],
  ])('%s：不推導對話 ID，也不猜帳號', async (_label, target) => {
    await send({ text: '嗨', targets: target });

    for (const [participants, , conversationId] of mockCreateConversation.mock.calls) {
      expect(conversationId).toBeUndefined();
      expect(participants).toEqual([SENDER, String(target)]);
    }
    expect([...mockConversations.keys()].filter((id) => id.startsWith('dm_'))).toEqual([]);
    expect(sentConversationIds().filter((id) => String(id).startsWith('dm_'))).toEqual([]);
  });
});

describe('send_message — 失敗要回報失敗', () => {
  it('建立對話被拒絕：回報失敗，沒有送出訊息', async () => {
    mockState.refuseNewConversations = true;

    const result = await send({ text: '嗨', targets: PEER });

    expectReportedAsFailure(result);
    expect(result.summary).toContain('送出訊息失敗');
    expect(mockSendMessage).not.toHaveBeenCalled();
    expect(mockConversations.size).toBe(0);
  });

  it('不能建立新對話、但兩人已有對話：沿用既有對話送出', async () => {
    mockConversations.set(PEER_DM_ID, { id: PEER_DM_ID, memberIds: [PEER, SENDER], schoolId: 'pu' });
    mockState.refuseNewConversations = true;

    const result = await send({ text: '嗨', targets: PEER });

    expect(result.success).toBe(true);
    expect(sentConversationIds()).toEqual([PEER_DM_ID]);
    expect(mockConversations.size).toBe(1);
  });

  it('訊息寫入失敗：回報失敗', async () => {
    mockSendMessage.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));

    const result = await send({ text: '嗨', targets: PEER });

    expectReportedAsFailure(result);
    expect(result.summary).toContain('送出訊息失敗');
  });

  it.each([
    ['另一個人', [OTHER, SENDER]],
    ['收件人與別人、沒有寄件人', [OTHER, PEER]],
    ['多了第三個人', [OTHER, PEER, SENDER]],
    ['只有寄件人', [SENDER]],
    ['沒有成員資料', undefined],
  ])('同 ID 的既有文件成員是%s：不送出訊息', async (_label, memberIds) => {
    mockConversations.set(PEER_DM_ID, {
      id: PEER_DM_ID,
      memberIds,
      schoolId: 'pu',
    } as MockConversation);

    const result = await send({ text: '只給你看', targets: PEER });

    expectReportedAsFailure(result);
    expect(result.summary).toContain('無法確認');
    expect(mockSendMessage).not.toHaveBeenCalled();
  });

  it('資料來源沒有回傳對話 ID：不送出訊息', async () => {
    mockCreateConversation.mockResolvedValueOnce({ id: '', memberIds: [PEER, SENDER] });

    const result = await send({ text: '嗨', targets: PEER });

    expectReportedAsFailure(result);
    expect(mockSendMessage).not.toHaveBeenCalled();
  });

  it('多位收件人建立對話失敗：同樣回報失敗', async () => {
    mockState.refuseNewConversations = true;

    const result = await send({ text: '開會', targets: `${PEER}, ${OTHER}` });

    expectReportedAsFailure(result);
    expect(mockSendMessage).not.toHaveBeenCalled();
  });
});
