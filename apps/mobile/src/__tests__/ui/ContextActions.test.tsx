import { fireEvent, render } from '@testing-library/react-native';
import {
  CONTEXT_ACTIONS_LEAD,
  contextActionPrompt,
  contextActions,
  type ContextScreen,
} from '@campus/shared/src/contextActions';
import { aiOverlay } from '../../app/useAIOverlay';
import { ContextActions } from '../../ui/ContextActions';

const mockSelection = jest.fn();

jest.mock('../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => true,
}));

jest.mock('../../ui/haptics', () => {
  const api = { selection: (...args: unknown[]) => mockSelection(...args) };
  return { useHaptics: () => api };
});

const SCREENS: ContextScreen[] = ['timetable', 'assignments', 'credits', 'ordering', 'campusInfo'];

describe('ContextActions (mobile)', () => {
  beforeEach(() => {
    mockSelection.mockClear();
    aiOverlay.close();
  });

  afterEach(() => {
    aiOverlay.close();
    jest.restoreAllMocks();
  });

  it.each(SCREENS)('exposes the lead as the accessible name and a button per action for %s', (screen) => {
    const { queryByText, getByLabelText, getByText } = render(<ContextActions screen={screen} />);

    expect(getByLabelText(CONTEXT_ACTIONS_LEAD)).toBeTruthy();
    expect(queryByText(CONTEXT_ACTIONS_LEAD)).toBeNull();
    for (const action of contextActions(screen)) {
      const button = getByLabelText(action.label);
      expect(button.props.accessibilityRole).toBe('button');
      expect(getByText(action.label)).toBeTruthy();
    }
  });

  it('opens the overlay with the action prompt when pressed', () => {
    const openSpy = jest.spyOn(aiOverlay, 'open');
    const [first] = contextActions('assignments', { assignmentTitle: '期中報告' });
    const { getByLabelText } = render(
      <ContextActions screen="assignments" ctx={{ assignmentTitle: '期中報告' }} />,
    );

    fireEvent.press(getByLabelText(first.label));

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'chat',
        prompt: contextActionPrompt(first),
        source: 'context-actions:assignments',
      }),
    );
    expect(first.prompt).toContain('「期中報告」');

    const state = aiOverlay.getState();
    expect(state.visible).toBe(true);
    expect(state.initialPrompt).toBe(contextActionPrompt(first));
    expect(mockSelection).toHaveBeenCalledTimes(1);
  });

  it('only opens the overlay for write actions; it never executes them itself', () => {
    const write = contextActions('timetable').find((a) => a.kind === 'write');
    expect(write).toBeDefined();
    const { getByLabelText } = render(<ContextActions screen="timetable" />);

    fireEvent.press(getByLabelText(write!.label));

    expect(aiOverlay.getState().initialPrompt).toBe(contextActionPrompt(write!));
    expect(write!.prompt).toContain('確認');
  });

  it('describes write actions in the accessibility hint', () => {
    const write = contextActions('ordering').find((a) => a.kind === 'write');
    const { getByLabelText } = render(<ContextActions screen="ordering" />);
    expect(getByLabelText(write!.label).props.accessibilityHint).toContain('確認');
  });

  it('renders nothing when there are no actions', () => {
    const { toJSON } = render(<ContextActions screen={'unknown' as ContextScreen} />);
    expect(toJSON()).toBeNull();
  });
});
