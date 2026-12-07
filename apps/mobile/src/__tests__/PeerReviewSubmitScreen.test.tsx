import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import PeerReviewSubmitScreen from '../screens/PeerReviewSubmitScreen';
import { tcFetchPeerReviews, tcSubmitPeerReview } from '../services/tronClassClient';

const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../services/tronClassClient', () => ({
  tcFetchPeerReviews: jest.fn(),
  tcSubmitPeerReview: jest.fn(),
}));
jest.mock('../services/companionHooks', () => ({ onPeerReviewGiven: jest.fn() }));

const rubric = {
  id: 'r-online',
  title: '期中報告互評',
  criteria: [
    {
      id: 'clarity',
      title: '結構',
      weight: 100,
      levels: [
        { id: 'good', label: '清楚', points: 4 },
        { id: 'weak', label: '待加強', points: 1 },
      ],
    },
  ],
};

const onlineReview = {
  id: 501,
  assignment_title: '期中報告',
  target_submission_id: 9,
  target_anonymous_name: '匿名同學 B',
  rubric,
  submitted: false,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(tcFetchPeerReviews).mockResolvedValue([onlineReview]);
});

async function scoreAndSubmit(view: ReturnType<typeof render>) {
  await view.findByText('期中報告');
  fireEvent.press(view.getByLabelText('結構：清楚，4 分'));
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出互評' })));
}

test('a review loaded from the school system is sent even without a rubric in the route', async () => {
  jest.mocked(tcSubmitPeerReview).mockResolvedValue({ success: true });
  const view = render(<PeerReviewSubmitScreen route={{ params: { courseId: 'tc:123' } }} />);
  await scoreAndSubmit(view);
  expect(tcSubmitPeerReview).toHaveBeenCalledWith(
    123,
    501,
    expect.objectContaining({ scores: { clarity: 'good' } }),
  );
  // Success only after the receipt.
  expect(view.getByText(/互評已送出，總分/)).toBeTruthy();
  expect(view.queryByText(/示範互評|無法從 App 送到校方系統/)).toBeNull();
});

test('a rejected send keeps the scores and never shows success', async () => {
  jest.mocked(tcSubmitPeerReview).mockResolvedValue({ success: false, error: 'denied' });
  const view = render(<PeerReviewSubmitScreen route={{ params: { courseId: 'tc:123' } }} />);
  await scoreAndSubmit(view);
  expect(view.getByText('互評沒有送出，評分已保留，請再試一次。')).toBeTruthy();
  expect(view.queryByText(/互評已送出，總分/)).toBeNull();
  expect(view.getByLabelText('結構：清楚，4 分').props.accessibilityState).toMatchObject({
    selected: true,
  });
});

test('a demo course review is never sent, and says so', async () => {
  const view = render(<PeerReviewSubmitScreen route={{ params: { courseId: 'tc:71378' } }} />);
  await view.findByRole('button', { name: /送出互評/ });
  const firstLevel = view
    .getAllByRole('button')
    .find((node) => /：.+，\d+ 分$/.test(String(node.props.accessibilityLabel ?? '')));
  expect(firstLevel).toBeTruthy();
  // Fill every criterion of the demo rubric with its first level.
  const criteria = new Set<string>();
  for (const node of view.getAllByRole('button')) {
    const label = String(node.props.accessibilityLabel ?? '');
    const match = /^(.+)：.+，\d+ 分$/.exec(label);
    if (match && !criteria.has(match[1])) {
      criteria.add(match[1]);
      fireEvent.press(node);
    }
  }
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出互評' })));
  expect(tcSubmitPeerReview).not.toHaveBeenCalled();
  expect(view.getByText('這是示範互評，評分沒有送到校方系統。')).toBeTruthy();
  expect(view.queryByText(/互評已送出，總分/)).toBeNull();
});

test.each([
  ['no rubric', null],
  ['a rubric this screen cannot score', { criteria: [{ id: 'x', title: '結構' }] }],
])(
  'a real review with %s says up front that the sample criteria are not sent, and never sends',
  async (_label, rubricFromSchool) => {
    jest
      .mocked(tcFetchPeerReviews)
      .mockResolvedValue([{ ...onlineReview, rubric: rubricFromSchool }]);
    const view = render(<PeerReviewSubmitScreen route={{ params: { courseId: 'tc:123' } }} />);
    await view.findByText('期中報告');
    // Before any scoring, not only after 送出.
    expect(view.getByText(/以下是示範評分項，評分不會送出/)).toBeTruthy();
    const criteria = new Set<string>();
    for (const node of view.getAllByRole('button')) {
      const match = /^(.+)：.+，\d+ 分$/.exec(String(node.props.accessibilityLabel ?? ''));
      if (match && !criteria.has(match[1])) {
        criteria.add(match[1]);
        fireEvent.press(node);
      }
    }
    await act(async () => fireEvent.press(view.getByRole('button', { name: '送出互評' })));
    expect(tcSubmitPeerReview).not.toHaveBeenCalled();
    expect(view.getByText(/評分沒有送出：校方系統沒有提供這份互評的評分標準/)).toBeTruthy();
    expect(view.queryByText(/互評已送出，總分/)).toBeNull();
  },
);
