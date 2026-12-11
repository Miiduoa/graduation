import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { TronClassCourseGrades } from './TronClassCourseGrades';
import { TronClassCourseActivities } from './TronClassCourseActivities';

afterEach(() => vi.unstubAllGlobals());

const revision = 'a'.repeat(32);
const grades: TronClassCourseGradesResult = {
  source: 'tronclass', schoolId: 'pu', courseId: 10, revision,
  fetchedAt: '2026-12-06T02:00:00.000Z',
  totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null },
};

function fixture() {
  const courseGrades = vi.fn().mockResolvedValue(grades);
  return { client: { courseGrades }, courseGrades, onConnectionChanged: vi.fn() };
}

describe('native Web course grades', () => {
  it('preserves a published zero independently of the hidden original grade', async () => {
    const f = fixture();
    render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    expect(screen.getByRole('status').textContent).toBe('正在讀取本人成績…');
    await screen.findByText('0 分');
    expect(screen.getByText('尚未公布')).toBeTruthy();
    expect(f.courseGrades).toHaveBeenCalledExactlyOnceWith({ courseId: 10, revision }, expect.any(AbortSignal));
    expect(screen.queryByText('目前無法確認')).toBeNull();
  });

  it.each(['teacher', 'unknown', undefined] as const)('does not request or display private grades for role %s', courseRole => {
    const f = fixture();
    const view = render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole={courseRole} />);
    expect(f.courseGrades).not.toHaveBeenCalled();
    expect(view.container.textContent).toBe('');
  });

  it('clears the last number while refreshing and preserves a failure without inventing a zero', async () => {
    const f = fixture();
    render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('0 分');
    f.courseGrades.mockRejectedValueOnce(new TronClassRequestError('SCHOOL_TIMEOUT', '校方讀取逾時。'));
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程成績' }));
    expect(screen.queryByText('0 分')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toBe('校方讀取逾時。');
    expect(screen.queryByText('尚未公布')).toBeNull();
    expect(screen.getByRole('button', { name: '重新讀取課程成績' }).hasAttribute('disabled')).toBe(false);
  });

  it('retires the coursework view when the school confirms course access was revoked', async () => {
    const f = fixture();
    render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('0 分');
    const error = new TronClassRequestError('TRONCLASS_COURSE_NOT_FOUND', '課程存取資格已變更。', 403);
    f.courseGrades.mockRejectedValueOnce(error);
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程成績' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('0 分')).toBeNull();
    expect(f.onConnectionChanged).toHaveBeenCalledExactlyOnceWith(error);
    expect(f.courseGrades).toHaveBeenCalledTimes(2);
  });

  it('does not retire the binding for a temporary course directory failure', async () => {
    const f = fixture();
    const error = new TronClassRequestError('SCHOOL_TIMEOUT', '校方讀取逾時。', 503);
    f.courseGrades.mockRejectedValueOnce(error);
    render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByRole('alert');
    expect(f.onConnectionChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '重新讀取課程成績' }).hasAttribute('disabled')).toBe(false);
  });

  it('distinguishes unavailable from an explicit publication hold', async () => {
    const f = fixture();
    f.courseGrades.mockResolvedValue({ ...grades, totalScore: { state: 'unavailable', score: null } });
    render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('目前無法確認');
    expect(screen.getByText('尚未公布')).toBeTruthy();
    expect(screen.queryByText('0 分')).toBeNull();
  });

  it('discards a previous course result even when its transport ignores cancellation', async () => {
    const f = fixture();
    let finish!: (value: TronClassCourseGradesResult) => void;
    f.courseGrades.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    const signal = f.courseGrades.mock.calls[0][1] as AbortSignal;
    f.courseGrades.mockResolvedValue({ ...grades, courseId: 11, totalScore: { state: 'published', score: 74 } });
    view.rerender(<TronClassCourseGrades {...f} courseId={11} revision={revision} courseRole="student" />);
    await screen.findByText('74 分');
    expect(signal.aborted).toBe(true);
    await act(async () => { finish(grades); });
    expect(screen.queryByText('0 分')).toBeNull();
    expect(screen.getByText('74 分')).toBeTruthy();
  });

  it('does not reuse a result or an in-flight read after its client identity changes', async () => {
    const f = fixture();
    const view = render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('0 分');
    const other = fixture();
    let finish!: (value: TronClassCourseGradesResult) => void;
    other.courseGrades.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    view.rerender(<TronClassCourseGrades {...other} courseId={10} revision={revision} courseRole="student" />);
    expect(screen.queryByText('0 分')).toBeNull();
    const signal = other.courseGrades.mock.calls[0][1] as AbortSignal;
    view.rerender(<TronClassCourseGrades {...other} courseId={10} revision={revision} courseRole="unknown" />);
    expect(signal.aborted).toBe(true);
    await act(async () => { finish(grades); });
    expect(screen.queryByText('0 分')).toBeNull();
    expect(other.courseGrades).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: 'another binding', change: { revision: 'b'.repeat(32) }, bindingChanged: true },
    { label: 'another binding and course', change: { revision: 'b'.repeat(32), courseId: 11 }, bindingChanged: true },
    { label: 'another course only', change: { courseId: 11 }, bindingChanged: false },
    { label: 'missing binding', change: { revision: undefined }, bindingChanged: false },
    { label: 'invalid binding', change: { revision: 'invalid' }, bindingChanged: false },
  ])('rejects an actual client grade response from $label without replaying credentials', async ({ change, bindingChanged }) => {
    const read = vi.fn()
      .mockResolvedValueOnce(Response.json(grades))
      .mockResolvedValueOnce(Response.json({
        ...grades, ...change, totalScore: { state: 'published', score: 98.5 },
      }))
      .mockResolvedValueOnce(Response.json({
        ...grades, totalScore: { state: 'published', score: 72 },
      }));
    vi.stubGlobal('fetch', read);
    const client = createTronClassClient({ kind: 'platform', context: 'synthetic-context' });
    const onConnectionChanged = vi.fn();
    render(<TronClassCourseGrades client={client} onConnectionChanged={onConnectionChanged}
      courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('0 分');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課程成績' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('0 分')).toBeNull();
    expect(screen.queryByText('98.5 分')).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    for (const [, init] of read.mock.calls) {
      expect(JSON.parse(init.body)).toEqual({ action: 'course-grades', courseId: 10, revision });
    }
    if (bindingChanged) {
      expect(onConnectionChanged).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        code: 'TRONCLASS_BINDING_CHANGED', status: 409, sourceRevision: revision,
      }));
    } else {
      expect(onConnectionChanged).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '重新讀取課程成績' }));
      await screen.findByText('72 分');
      expect(read).toHaveBeenCalledTimes(3);
      expect(onConnectionChanged).not.toHaveBeenCalled();
    }
  });

  it('reports a binding change through the latest account boundary callback', async () => {
    const f = fixture();
    let reject!: (reason: unknown) => void;
    f.courseGrades.mockImplementation(() => new Promise((_resolve, failure) => { reject = failure; }));
    const view = render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    const latest = vi.fn();
    view.rerender(<TronClassCourseGrades {...f} onConnectionChanged={latest} courseId={10} revision={revision} courseRole="student" />);
    const error = new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連線已更新。', 409);
    await act(async () => { reject(error); });
    expect(latest).toHaveBeenCalledExactlyOnceWith(error);
    expect(f.onConnectionChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('0 分')).toBeNull();
  });

  it.each(['role', 'client'] as const)('requires a fresh read when the previous %s is restored', async changed => {
    const f = fixture();
    const view = render(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    await screen.findByText('0 分');
    const other = fixture();
    other.courseGrades.mockImplementation(() => new Promise(() => {}));
    view.rerender(<TronClassCourseGrades {...(changed === 'client' ? other : f)}
      courseId={10} revision={revision} courseRole={changed === 'role' ? 'unknown' : 'student'} />);
    expect(screen.queryByText('0 分')).toBeNull();
    let finish!: (value: TronClassCourseGradesResult) => void;
    f.courseGrades.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    view.rerender(<TronClassCourseGrades {...f} courseId={10} revision={revision} courseRole="student" />);
    expect(screen.queryByText('0 分')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('正在讀取本人成績…');
    await act(async () => { finish({ ...grades, totalScore: { state: 'published', score: 82 } }); });
    expect(screen.getByText('82 分')).toBeTruthy();
    expect(f.courseGrades).toHaveBeenCalledTimes(2);
  });

  it('refreshes the original grade once after a deliberate school visit returns', async () => {
    const f = fixture();
    const onReturn = vi.fn();
    render(<TronClassCourseActivities {...f} courseId={10} courseName="資料庫" revision={revision}
      courseRole="student" onReturn={onReturn} snapshot={null} loading={false}
      readError="" onRefresh={vi.fn()} />);
    await screen.findByText('0 分');
    f.courseGrades.mockResolvedValue({ ...grades, totalScore: { state: 'published', score: 81.5 } });
    fireEvent.focus(window);
    expect(f.courseGrades).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('link', { name: '查看 資料庫 的課程成績（校方頁面，另開分頁）' }));
    fireEvent.blur(window);
    fireEvent.focus(window);
    fireEvent.focus(window);
    await screen.findByText('81.5 分');
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(f.courseGrades).toHaveBeenCalledTimes(2);
  });

  it('cancels grade reads and school-return listeners on leaving the course', async () => {
    const f = fixture();
    let finish!: (value: TronClassCourseGradesResult) => void;
    f.courseGrades.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const onReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...f} courseId={10} courseName="資料庫" revision={revision}
      courseRole="student" onReturn={onReturn} snapshot={null} loading={false}
      readError="" onRefresh={vi.fn()} />);
    const signal = f.courseGrades.mock.calls[0][1] as AbortSignal;
    fireEvent.click(screen.getByRole('link', { name: '查看 資料庫 的課程成績（校方頁面，另開分頁）' }));
    fireEvent.blur(window);
    view.unmount();
    await act(async () => { finish(grades); fireEvent.focus(window); });
    expect(signal.aborted).toBe(true);
    expect(onReturn).not.toHaveBeenCalled();
    expect(f.courseGrades).toHaveBeenCalledTimes(1);
  });
});
