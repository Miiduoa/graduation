import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { QuickCampusEntry } from '../components/QuickCampusEntry';
import { askCampusAssistant, OnDeviceAssistantError } from '../features/campusAssistant';
import { interpretMobileCampusRequest } from '../services/campusIntentClient';
import { applyTheme } from '../ui/theme';
import { resolveAssistantServiceIntent } from '@campus/shared/src/assistantServices';
import { serviceDirectoryReply } from '../features/nuniWorkContextReply';

jest.mock('../features/campusAssistant', () => ({
  askCampusAssistant: jest.fn(),
  OnDeviceAssistantError: jest.requireActual('../features/campusAssistant').OnDeviceAssistantError,
}));
jest.mock('../services/campusIntentClient', () => ({
  interpretMobileCampusRequest: jest.fn(),
}));
jest.mock('../state/theme', () => ({
  useTheme: () => require('../ui/theme').theme,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-haptics', () => ({
  __esModule: true,
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));
const interpret = interpretMobileCampusRequest as jest.Mock;
const mockHaptics = jest.requireMock('expo-haptics') as Record<string, jest.Mock>;

beforeEach(() => {
  jest.clearAllMocks();
  applyTheme('light');
});

test('the home workspace prepares an editable task and sends only the final question on request', async () => {
  const ask = jest.mocked(askCampusAssistant);
  ask.mockResolvedValueOnce({
    source: 'device',
    hasActions: false,
    content: '下一堂課在主顧樓 301。',
  });
  const open = jest.fn();
  const view = render(
    <QuickCampusEntry uid="alice" schoolId="pu" presentation="workspace" onOpen={open} />,
  );
  const input = view.getByLabelText('說出或輸入想做的事');
  const send = view.getByRole('button', { name: '詢問手機助理' });
  expect(send).toBeDisabled();
  // Three starters sit next to the composer; picking one only fills the input.
  for (const prompt of ['下一堂課在哪裡', '這禮拜有哪些待交作業', '開啟所有服務']) {
    expect(view.getByRole('button', { name: '填入需求：' + prompt })).toBeTruthy();
  }
  fireEvent.press(view.getByRole('button', { name: '填入需求：下一堂課在哪裡' }));
  expect(input.props.value).toBe('下一堂課在哪裡');
  expect(ask).not.toHaveBeenCalled();
  expect(interpret).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: /^填入需求/ })).toBeNull();
  fireEvent.changeText(input, '下一堂課的教室在哪裡？');
  await act(async () => fireEvent.press(send));
  expect(ask).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: 'device',
      scope: { uid: 'alice', schoolId: 'pu' },
      messages: [{ role: 'user', content: '下一堂課的教室在哪裡？' }],
    }),
  );
  expect(view.getByText('下一堂課在主顧樓 301。')).toBeTruthy();
  expect(view.getByRole('header', { name: '對話' })).toBeTruthy();
  expect(input.props.placeholder).toBe('接著問…');
  expect(send).toBeDisabled();
  expect(interpret).not.toHaveBeenCalled();
});

test('the inline service catalog renders the real grouped actions after a question is sent', async () => {
  const intent = resolveAssistantServiceIntent('開啟所有服務');
  if (!intent) throw Error('The catalog prompt must be supported');
  jest.mocked(askCampusAssistant).mockResolvedValueOnce(serviceDirectoryReply(intent));
  const navigation = {
    navigate: jest.fn(),
    getState: () => ({ routeNames: ['MapV2', 'PersonalTimetable'] }),
  };
  const view = render(
    <QuickCampusEntry
      uid="alice"
      schoolId="pu"
      presentation="workspace"
      navigation={navigation}
      onOpen={jest.fn()}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '填入需求：開啟所有服務' }));
  expect(askCampusAssistant).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '詢問手機助理' })));
  expect(view.getByRole('button', { name: '開啟我的課表' })).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '校園' }));
  fireEvent.press(view.getByRole('button', { name: '開啟校園地圖' }));
  expect(navigation.navigate).toHaveBeenCalledWith('MapV2', undefined);
  expect(askCampusAssistant).toHaveBeenCalledTimes(1);
});

test.each([null, 'alice'])(
  'the home workspace offers local service discovery without a selected campus (%s)',
  (uid) => {
    const open = jest.fn();
    const view = render(
      <QuickCampusEntry uid={uid} schoolId={null} presentation="workspace" onOpen={open} />,
    );
    expect(view.queryByRole('button', { name: '填入需求：下一堂課在哪裡' })).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '填入需求：圖書館開放時間' }));
    fireEvent.press(view.getByRole('button', { name: '查看搜尋結果' }));
    expect(view.getByText('找到 1 個服務')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(askCampusAssistant).not.toHaveBeenCalled();
    expect(interpret).not.toHaveBeenCalled();
    fireEvent.press(view.getByRole('button', { name: '前往圖書館，館藏與借閱入口' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'Library' }));
  },
);

test('the home workspace retains a stopped question and a same-scope appearance change does not reset it', async () => {
  const ask = jest.mocked(askCampusAssistant);
  let finish!: (value: Awaited<ReturnType<typeof askCampusAssistant>>) => void;
  ask.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(
    <QuickCampusEntry uid="alice" schoolId="pu" presentation="workspace" onOpen={jest.fn()} />,
  );
  fireEvent.press(view.getByRole('button', { name: '填入需求：下一堂課在哪裡' }));
  fireEvent.press(view.getByRole('button', { name: '詢問手機助理' }));
  const request = ask.mock.lastCall![0];
  expect(view.getByText('手機助理正在回答，可隨時停止並保留問題。')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '停止回答' }));
  expect(request.signal?.aborted).toBe(true);
  act(() => applyTheme('dark'));
  expect(view.getByDisplayValue('下一堂課在哪裡')).toBeTruthy();
  expect(view.queryByText('手機助理正在回答，可隨時停止並保留問題。')).toBeNull();
  await act(async () => finish({ source: 'device', hasActions: false, content: '停止後的舊答案' }));
  expect(view.queryByText('停止後的舊答案')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '清除快速需求' }));
  expect(view.getByRole('button', { name: '詢問手機助理' })).toBeDisabled();
  expect(view.getByRole('button', { name: '填入需求：下一堂課在哪裡' })).toBeTruthy();
});

test('the home composer keeps one footnote; the full explanation stays behind 了解更多', async () => {
  const view = render(
    <QuickCampusEntry
      uid="alice"
      schoolId="pu"
      presentation="workspace"
      onOpen={jest.fn()}
      greeting="早安，想先處理什麼？"
    />,
  );
  expect(view.getByText('早安，想先處理什麼？')).toBeTruthy();
  expect(view.getByText('手機助理在裝置上回答。')).toBeTruthy();
  expect(view.queryByText(/只有在你按下/)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '了解更多：手機助理與雲端搜尋' }));
  expect(
    view.getByText(/只有在你按下「用雲端 AI 找相關服務」時，才會把這次輸入的文字傳送到雲端/),
  ).toBeTruthy();
  // The spoken name follows the visible words once the explanation is open.
  expect(
    view.getByRole('button', { name: '收合說明：手機助理與雲端搜尋' }),
  ).toHaveAccessibilityState({ expanded: true });
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '找圖書館');
  // The cloud disclosure stays visible next to the cloud action; only one line under the composer.
  expect(view.getByText('選擇雲端搜尋會傳送這次輸入的文字。')).toBeTruthy();
  expect(view.getByRole('button', { name: '用雲端 AI 找相關服務' })).toBeTruthy();
  expect(view.queryByText('手機助理在裝置上回答。')).toBeNull();
  expect(view.queryByText('手機助理在裝置上回答。選擇雲端搜尋會傳送這次輸入的文字。')).toBeNull();
});

test('sending from the home composer plays the commit haptic only, never a success haptic', async () => {
  const ask = jest.mocked(askCampusAssistant);
  ask.mockResolvedValueOnce({
    source: 'device',
    hasActions: false,
    content: '下一堂課在主顧樓 301。',
  });
  const view = render(
    <QuickCampusEntry uid="alice" schoolId="pu" presentation="workspace" onOpen={jest.fn()} />,
  );
  fireEvent.press(view.getByRole('button', { name: '填入需求：下一堂課在哪裡' }));
  expect(mockHaptics.impactAsync).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '詢問手機助理' })));
  expect(mockHaptics.impactAsync).toHaveBeenCalledTimes(1);
  expect(mockHaptics.impactAsync).toHaveBeenCalledWith('light');
  expect(view.getByText('下一堂課在主顧樓 301。')).toBeTruthy();
  expect(mockHaptics.notificationAsync).not.toHaveBeenCalled();
  expect(mockHaptics.selectionAsync).not.toHaveBeenCalled();
});

test('asks the model to understand several goals only when the student submits', async () => {
  interpret.mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '要先查空堂，再讀書和吃飯。',
    destinations: ['/timetable', '/library', '/cafeteria'],
    clarifyingQuestion: null,
  });
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '明天好像沒課想讀書再去吃飯');
  expect(interpret).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務')));
  expect(interpret).toHaveBeenCalledWith(
    expect.objectContaining({
      uid: 'alice',
      schoolId: 'pu',
      utterance: '明天好像沒課想讀書再去吃飯',
    }),
  );
  expect(view.getByText('雲端搜尋結果')).toBeTruthy();
  expect(view.getByText('要先查空堂，再讀書和吃飯。')).toBeTruthy();
  fireEvent.press(view.getByLabelText('前往圖書館，館藏與借閱入口'));
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'Library' }));
});

test('includes visible service requirements in the accessible name before opening a result', async () => {
  interpret.mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '尋找失物、教師工作台與點餐',
    destinations: ['/lost-found', '/teacher', '/food', '/library'],
    clarifyingQuestion: null,
  });
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '查詢校園服務');
  await act(async () => fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務')));
  const lostFound = view.getByRole('button', {
    name: '前往失物招領，使用 Google 帳號查看、刊登與管理失物，需登入 Google 帳號',
  });
  expect(
    view.getByRole('button', { name: '前往教師工作台，需授課身分，查看授課與批改功能' }),
  ).toBeTruthy();
  expect(
    view.getByRole('button', {
      name: '前往點餐與取餐，先查看餐廳菜單；正式線上點餐不一定開放，部分餐廳僅提供菜單',
    }),
  ).toBeTruthy();
  expect(view.getByRole('button', { name: '前往圖書館，館藏與借閱入口' })).toBeTruthy();
  expect(view.getByText('需授課身分')).toBeTruthy();
  expect(view.queryByText('館藏與借閱入口')).toBeNull();
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(lostFound);
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'PlatformLostFound' }));
});

test('announces visible access notes for merchant, account deletion and administration without opening them', async () => {
  interpret.mockResolvedValueOnce({
    status: 'understood', source: 'model',
    summary: '查詢服務使用條件',
    destinations: ['/merchant', '/account-deletion', '/admin', '/teacher'],
    clarifyingQuestion: null,
  });
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '查詢服務使用條件');
  await act(async () => fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務')));
  const merchant = view.getByRole('button', { name: '前往商家合作，商家工作區，需具備適當帳號權限，限已授權商家' });
  const deletion = view.getByRole('button', { name: '前往刪除帳號，僅開啟說明頁，不會直接刪除資料，開啟後仍須確認刪除' });
  expect(view.getByRole('button', { name: '前往校園管理，限獲授權的學校管理員與校園內容編輯，需校方管理或編輯權限' })).toBeTruthy();
  // The teacher description already contains the visible note; do not repeat it.
  expect(view.getByRole('button', { name: '前往教師工作台，需授課身分，查看授課與批改功能' })).toBeTruthy();
  expect(view.getByText('限已授權商家')).toBeTruthy();
  expect(view.getByText('開啟後仍須確認刪除')).toBeTruthy();
  expect(view.getByText('需校方管理或編輯權限')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(merchant);
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ route: 'MerchantHub' }));
  fireEvent.press(deletion);
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ route: 'AccountDeletion' }));
  expect(open).toHaveBeenCalledTimes(2);
});

test('exposes scoped cloud preview details in the accessible result before opening a service', async () => {
  interpret.mockResolvedValueOnce({
    status: 'understood', source: 'model',
    summary: '查課務與館藏',
    destinations: ['/classroom', '/library'],
    clarifyingQuestion: null,
    previews: [
      {
        destination: '/classroom', status: 'available', source: 'campus-platform',
        message: '找到一項作業', items: [{ title: '資料庫作業', detail: '週五截止' }],
      },
      {
        destination: '/library', status: 'connection-required', source: 'none',
        message: '請先連線', items: [],
      },
    ],
  });
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '查詢課務與館藏');
  await act(async () => fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務')));
  const coursework = view.getByRole('button', { name: '前往課程與作業，前往本人課程，尋找作業及教材，nuni 資料：找到一項作業，資料庫作業 · 週五截止' });
  const library = view.getByRole('button', { name: '前往圖書館，館藏與借閱入口，接通狀態：請先連線' });
  expect(view.getByText('資料庫作業 · 週五截止')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(coursework);
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'CoursesHome' }));
  expect(library.props.accessibilityLabel).not.toContain('資料庫作業');
  view.rerender(<QuickCampusEntry uid="bob" schoolId="pu" onOpen={open} />);
  expect(view.queryByRole('button', { name: /資料庫作業/ })).toBeNull();
  expect(view.queryByText('資料庫作業 · 週五截止')).toBeNull();
});

test('falls back honestly when AI cannot connect', async () => {
  interpret.mockRejectedValue(new Error('offline'));
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '我要交作業');
  await act(async () => fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務')));
  expect(view.getByText(/雲端搜尋暫時無法使用/)).toBeTruthy();
  expect(view.queryByText('雲端搜尋結果')).toBeNull();
  expect(view.getByLabelText('前往課程與作業，前往本人課程，尋找作業及教材')).toBeTruthy();
});

test('does not ask cloud AI for signed-out users', () => {
  const view = render(<QuickCampusEntry uid={null} onOpen={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '找個地方吃飯');
  expect(view.queryByLabelText('用雲端 AI 找相關服務')).toBeNull();
  expect(interpret).not.toHaveBeenCalled();
});

test('ignores a late result after the user edits the phrase', async () => {
  let finish!: (value: Awaited<ReturnType<typeof interpretMobileCampusRequest>>) => void;
  interpret.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '讀書再吃飯');
  fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務'));
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '公車');
  await act(async () =>
    finish({
      status: 'understood',
      source: 'model',
      summary: '舊結果',
      destinations: ['/cafeteria'],
      clarifyingQuestion: null,
    }),
  );
  expect(view.queryByText('舊結果')).toBeNull();
});

test('asks about a saved class in one tap and carries its source into the room follow-up', async () => {
  const ask = jest.mocked(askCampusAssistant);
  const course = {
    uid: 'alice',
    schoolId: 'pu',
    updatedAt: null,
    classes: [
      {
        courseId: 'stats',
        name: '統計學',
        room: '主顧樓 301',
        term: '115|1',
        date: '2026-11-06',
        startTime: '13:00',
        endTime: '14:00',
      },
    ],
  };
  ask.mockResolvedValueOnce({
    source: 'device',
    content: '現在是統計學。',
    hasActions: false,
    savedClassRead: course,
  });
  ask.mockResolvedValueOnce({ source: 'device', content: '在主顧樓 301。', hasActions: false });
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  const input = view.getByLabelText('說出或輸入想做的事');
  expect(view.queryByLabelText('詢問手機助理，在哪間教室？')).toBeNull();
  await act(async () => fireEvent.press(view.getByLabelText('詢問手機助理，我現在有課嗎？')));
  expect(view.getByText('現在是統計學。')).toBeTruthy();
  expect(input.props.value).toBe('');
  await act(async () => fireEvent.press(view.getByLabelText('詢問手機助理，在哪間教室？')));
  expect(ask).toHaveBeenLastCalledWith(
    expect.objectContaining({
      scope: { uid: 'alice', schoolId: 'pu' },
      mode: 'device',
      messages: [
        { role: 'user', content: '我現在有課嗎？' },
        expect.objectContaining({ role: 'assistant', savedClassRead: course }),
        { role: 'user', content: '在哪間教室？' },
      ],
    }),
  );
  expect(view.getByText('在主顧樓 301。')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  expect(interpret).not.toHaveBeenCalled();
});

test('stops a pending device answer and preserves the question for retry', async () => {
  const ask = jest.mocked(askCampusAssistant);
  let finish!: (value: Awaited<ReturnType<typeof askCampusAssistant>>) => void;
  ask.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
  const input = view.getByLabelText('說出或輸入想做的事');
  fireEvent.changeText(input, '我的課表');
  fireEvent.press(view.getByLabelText('詢問手機助理'));
  fireEvent.press(view.getByLabelText('停止回答'));
  expect(ask.mock.calls[0][0].signal?.aborted).toBe(true);
  await act(async () => finish({ source: 'device', content: '過期回覆', hasActions: false }));
  expect(view.queryByText('過期回覆')).toBeNull();
  expect(input.props.value).toBe('我的課表');
});

test('retains the question if the model is missing and no longer offers model settings', async () => {
  jest
    .mocked(askCampusAssistant)
    .mockRejectedValueOnce(new OnDeviceAssistantError('model-required'));
  const manage = jest.fn();
  const view = render(
    <QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} onOpenAssistantRoute={manage} />,
  );
  const input = view.getByLabelText('說出或輸入想做的事');
  fireEvent.changeText(input, '幫我準備面試');
  await act(async () => fireEvent(input, 'submitEditing'));
  expect(input.props.value).toBe('幫我準備面試');
  expect(manage).not.toHaveBeenCalled();
  expect(interpret).not.toHaveBeenCalled();
  // 裝置模型管理（AIModelManager）已於 2026-12 第二階段下導覽：缺模型時只保留問題，不再提供入口。
  expect(view.queryByText('管理手機 AI 模型')).toBeNull();
});

test.each([
  ['/classroom', '開啟課程與作業'],
  ['/admin', null],
  ['https://example.org', null],
  [undefined, null],
] as const)(
  'only offers a confirmed local service route after an explicit tap (%s)',
  async (route, label) => {
    jest.mocked(askCampusAssistant).mockResolvedValueOnce({
      content: '請核對來源。',
      source: 'device',
      hasActions: false,
      route,
    });
    const open = jest.fn();
    const view = render(
      <QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} onOpenAssistantRoute={open} />,
    );
    const input = view.getByLabelText('說出或輸入想做的事');
    fireEvent.changeText(input, '我交作業了嗎？');
    await act(async () => fireEvent(input, 'submitEditing'));
    expect(view.getByText('請核對來源。')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    if (label) {
      fireEvent.press(view.getByText(label));
      expect(open).toHaveBeenCalledWith('CoursesHome');
    } else {
      expect(view.queryByRole('button', { name: /^開啟/ })).toBeNull();
    }
  },
);

test('reviews earlier questions in order beyond the model context and can collapse them without changing a draft', async () => {
  const ask = jest.mocked(askCampusAssistant);
  ask.mockImplementation(async ({ messages }) => ({
    source: 'device',
    hasActions: false,
    content: messages.at(-1)!.content.replace('問題', '回答'),
  }));
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
  const input = view.getByLabelText('說出或輸入想做的事');
  for (let index = 1; index <= 11; index++) {
    fireEvent.changeText(input, '問題 ' + index);
    await act(async () => fireEvent(input, 'submitEditing'));
  }
  const toggle = view.getByRole('button', { name: '查看前 10 組問答', expanded: false });
  expect(view.queryByText('回答 1')).toBeNull();
  expect(view.getByText('回答 11')).toBeTruthy();
  expect(ask.mock.lastCall![0].messages).toHaveLength(19);
  expect(ask.mock.lastCall![0].messages[0].content).toBe('問題 2');
  fireEvent.changeText(input, '保留草稿');
  fireEvent.press(toggle);
  expect(view.getAllByText(/^回答 [0-9]+$/).map((row) => row.props.children)).toEqual(
    Array.from({ length: 11 }, (_, index) => '回答 ' + (index + 1)),
  );
  expect(view.getByText('問題 1')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '收合先前問答', expanded: true }));
  expect(view.queryByText('回答 1')).toBeNull();
  expect(input.props.value).toBe('保留草稿');
  expect(ask).toHaveBeenCalledTimes(11);
});

test('a one-tap question is still editable after the user stops the answer', async () => {
  const ask = jest.mocked(askCampusAssistant);
  let finish!: (value: Awaited<ReturnType<typeof askCampusAssistant>>) => void;
  ask.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
  fireEvent.press(view.getByLabelText('詢問手機助理，我現在有課嗎？'));
  const stop = view.getByLabelText('停止回答');
  fireEvent.press(stop);
  const input = view.getByLabelText('說出或輸入想做的事');
  expect(input.props.value).toBe('我現在有課嗎？');
  expect(input.props.editable).toBe(true);
  await act(async () => finish({ source: 'device', hasActions: false, content: '遲來的回答' }));
  expect(view.queryByText('遲來的回答')).toBeNull();
});

test.each([
  ['alice', 'pu', true],
  ['bob', 'pu', false],
  ['alice', 'other', false],
] as const)(
  'offers the next class after a verified empty current period only for the same scope (%s/%s)',
  async (uid, schoolId, offerNext) => {
    jest.mocked(askCampusAssistant).mockResolvedValueOnce({
      source: 'device',
      hasActions: false,
      content: '依手機課表，這個時段沒有排課。',
      savedClassRead: {
        uid,
        schoolId,
        updatedAt: null,
        currentAt: '2026-11-06T05:00:00Z',
        classes: [],
      },
    });
    const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={jest.fn()} />);
    await act(async () => fireEvent.press(view.getByLabelText('詢問手機助理，我現在有課嗎？')));
    expect(Boolean(view.queryByLabelText('詢問手機助理，下一堂課是什麼？'))).toBe(offerNext);
    expect(view.queryByLabelText('詢問手機助理，在哪間教室？')).toBeNull();
  },
);

test.each([null, 'alice'])(
  'searches locally when the account has no selected school (%s)',
  (uid) => {
    const open = jest.fn();
    const view = render(<QuickCampusEntry uid={uid} schoolId={null} onOpen={open} />);
    const input = view.getByLabelText('說出或輸入想做的事');
    expect(input.props.returnKeyType).toBe('search');
    fireEvent.changeText(input, 'library catalog');
    fireEvent(input, 'submitEditing');
    expect(view.getByText('找到 1 個服務')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    expect(askCampusAssistant).not.toHaveBeenCalled();
    expect(interpret).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('前往圖書館，館藏與借閱入口'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'Library' }));
    fireEvent.changeText(input, 'business plan');
    expect(view.queryByText('找到 1 個服務')).toBeNull();
    fireEvent.press(view.getByLabelText('查看搜尋結果'));
    expect(view.getByText('沒有相符的服務，試試課表、公車或圖書館。')).toBeTruthy();
  },
);

test.each([
  ['bob', 'pu'],
  ['alice', 'other'],
  [null, null],
] as const)(
  'discards previous-scope conversation and aborts a pending answer (%s/%s)',
  async (uid, schoolId) => {
    const ask = jest.mocked(askCampusAssistant);
    ask.mockResolvedValueOnce({ source: 'device', content: '上一個身分的回答', hasActions: false });
    let finish!: (value: Awaited<ReturnType<typeof askCampusAssistant>>) => void;
    ask.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const open = jest.fn();
    const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
    let input = view.getByLabelText('說出或輸入想做的事');
    fireEvent.changeText(input, '第一個問題');
    await act(async () => fireEvent(input, 'submitEditing'));
    expect(view.getByText('上一個身分的回答')).toBeTruthy();
    fireEvent.changeText(input, '私人草稿');
    fireEvent(input, 'submitEditing');
    const signal = ask.mock.lastCall![0].signal;
    view.rerender(<QuickCampusEntry uid={uid} schoolId={schoolId} onOpen={open} />);
    expect(signal?.aborted).toBe(true);
    input = view.getByLabelText('說出或輸入想做的事');
    expect(input.props.value).toBe('');
    expect(view.queryByText('上一個身分的回答')).toBeNull();
    await act(async () =>
      finish({ source: 'device', content: '遲到的私人回答', hasActions: false }),
    );
    expect(view.queryByText('遲到的私人回答')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  },
);

test('discards a late cloud preview when switching campus with the same account', async () => {
  let finish!: (value: Awaited<ReturnType<typeof interpretMobileCampusRequest>>) => void;
  interpret.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), 'library catalog');
  fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務'));
  const request = interpret.mock.lastCall![0];
  view.rerender(<QuickCampusEntry uid="alice" schoolId="other" onOpen={open} />);
  expect(request.isCurrent()).toBe(false);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), 'library catalog');
  await act(async () =>
    finish({
      status: 'understood',
      source: 'model',
      summary: '舊校園資料',
      destinations: ['/library'],
      clarifyingQuestion: null,
    }),
  );
  expect(view.queryByText('舊校園資料')).toBeNull();
  expect(view.getByLabelText('前往圖書館，館藏與借閱入口')).toBeTruthy();
});

test('can stop waiting for cloud analysis and still use the local service immediately', async () => {
  let finish!: (value: Awaited<ReturnType<typeof interpretMobileCampusRequest>>) => void;
  interpret.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId="pu" onOpen={open} />);
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), 'library catalog');
  fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務'));
  const request = interpret.mock.lastCall![0];
  fireEvent.press(view.getByLabelText('停止雲端搜尋'));
  expect(request.isCurrent()).toBe(false);
  expect(view.getByLabelText('用雲端 AI 找相關服務')).toBeTruthy();
  fireEvent.press(view.getByLabelText('前往圖書館，館藏與借閱入口'));
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ route: 'Library' }));
  await act(async () =>
    finish({
      status: 'understood',
      source: 'model',
      summary: '停止等待後的舊答案',
      destinations: ['/cafeteria'],
      clarifyingQuestion: null,
    }),
  );
  expect(view.queryByText('停止等待後的舊答案')).toBeNull();
  expect(view.queryByLabelText('前往校園餐廳，查餐廳與菜單')).toBeNull();
});

test('switching back to local search ignores a cloud preview for the same query', async () => {
  let finish!: (value: Awaited<ReturnType<typeof interpretMobileCampusRequest>>) => void;
  interpret.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const open = jest.fn();
  const view = render(<QuickCampusEntry uid="alice" schoolId={null} onOpen={open} />);
  const input = view.getByLabelText('說出或輸入想做的事');
  fireEvent.changeText(input, 'library catalog');
  fireEvent.press(view.getByLabelText('用雲端 AI 找相關服務'));
  const request = interpret.mock.lastCall![0];
  fireEvent(input, 'submitEditing');
  expect(request.isCurrent()).toBe(false);
  expect(view.getByText('找到 1 個服務')).toBeTruthy();
  await act(async () =>
    finish({
      status: 'understood',
      source: 'model',
      summary: '過期雲端結果',
      destinations: ['/cafeteria', '/map'],
      clarifyingQuestion: null,
    }),
  );
  expect(view.queryByText('過期雲端結果')).toBeNull();
  expect(view.queryByLabelText('前往校園餐廳，查餐廳與菜單')).toBeNull();
  expect(view.getByLabelText('前往圖書館，館藏與借閱入口')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
});
