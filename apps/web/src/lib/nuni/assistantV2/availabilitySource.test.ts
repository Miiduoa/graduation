// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';
import { createTools } from './tools';

function withoutTimetable() {
  const fixture = fixtureAdapter();
  const ledger = fixture.snapshot();
  fixture.adapter.ledger = async () => ({
    ...ledger,
    records: ledger.records.filter(record => record.kind !== 'timetable'),
  });
  const tools = createTools(fixture.adapter,
    { ...fixtureBinding, conversationId: randomUUID() }, FIXTURE_SECRET, FIXTURE_NOW, true);
  return { fixture, tools };
}

describe('availability requires a timetable source', () => {
  it('does not offer gaps around personal events when the class schedule is missing', async () => {
    const { fixture, tools } = withoutTimetable();
    await expect(tools.call('find_free_time', {
      date: '2026-11-04', from: '12:00', to: '18:00', minMinutes: 60,
    })).rejects.toMatchObject({ code: 'SCHEDULE_INCOMPLETE' });
    expect(tools.cards).toEqual([]);
    expect(fixture.writes).toEqual([]);
  });

  it('keeps verified day-overview data while marking missing availability as incomplete', async () => {
    const { fixture, tools } = withoutTimetable();
    const readWork = fixture.adapter.work;
    fixture.adapter.work = async courseId => (await readWork(courseId)).map(task =>
      task.id === 'task-urgent' ? { ...task, dueAt: '2026-11-04T23:59:00+08:00' } : task);
    const result = await tools.call('get_day_overview', { date: '2026-11-04' });
    expect(result.value).toMatchObject({
      date: '2026-11-04',
      schedule: { classes: [], hasTimetableSource: false },
      events: [{ title: '讀書會', startTime: '16:00', endTime: '17:00' }],
      due: { pending: [{ id: 'task-urgent', title: '樹與圖作業' }] },
      free: { incomplete: true },
      partial: true,
    });
    expect((result.value as { free: object }).free).not.toHaveProperty('slots');
  });

  it('does not produce study confirmations from unknown class availability', async () => {
    const { fixture, tools } = withoutTimetable();
    await tools.call('get_due_work', {});
    await expect(tools.call('propose_study_plan', {
      date: '2026-11-04', from: '17:00', to: '20:00', taskIds: ['task-urgent'],
    })).rejects.toMatchObject({ code: 'SCHEDULE_INCOMPLETE' });
    expect(tools.cards).toEqual([]);
    expect(fixture.writes).toEqual([]);
  });

  it('still prepares an exact user-chosen appointment without inventing a free slot', async () => {
    const { fixture, tools } = withoutTimetable();
    const event = { title: '英文讀書', date: '2026-11-04', startTime: '19:00', endTime: '20:00', allDay: false };
    await tools.call('propose_personal_event', event);
    expect(tools.cards).toHaveLength(1);
    expect(tools.cards[0]).toMatchObject({ tool: 'propose_personal_event', args: event });
    expect(fixture.writes).toEqual([]);
  });

  it('preserves free-time discovery on a class-free day covered by the saved timetable', async () => {
    const fixture = fixtureAdapter();
    const tools = createTools(fixture.adapter,
      { ...fixtureBinding, conversationId: randomUUID() }, FIXTURE_SECRET, FIXTURE_NOW, true);
    const result = await tools.call('find_free_time', {
      date: '2026-11-06', from: '12:00', to: '18:00', minMinutes: 60,
    });
    expect(result.value).toMatchObject({
      slots: [{ date: '2026-11-06', startTime: '12:00', endTime: '18:00', minutes: 360 }],
    });
  });
});
