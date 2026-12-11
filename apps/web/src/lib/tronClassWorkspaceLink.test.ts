import { describe, expect, it } from 'vitest';
import { parseTronClassWorkspaceDestination, tronClassWorkspaceHref } from './tronClassWorkspaceLink';

describe('course activity destinations', () => {
  it('round trips the current school and course without an unrelated homework target', () => {
    const href = tronClassWorkspaceHref(10, undefined, 'school');
    expect(href).toBe('/tronclass?campus=pu&courseId=10&view=school');
    const params = Object.fromEntries(new URL(href, 'https://nuni.example').searchParams);
    expect(parseTronClassWorkspaceDestination(params)).toEqual({ courseId: 10, view: 'school' });
    expect(parseTronClassWorkspaceDestination({ ...params, campus: 'ntnu' })).toBe('unsupported-school');
    expect(parseTronClassWorkspaceDestination({ ...params, schoolId: 'ntnu' })).toBe('unsupported-school');
  });

  it('rejects ambiguous or missing course targets for a school activity view', () => {
    expect(parseTronClassWorkspaceDestination({ view: 'school' })).toBe('invalid');
    expect(parseTronClassWorkspaceDestination({ courseId: '10', homeworkId: '20', view: 'school' })).toBe('invalid');
    expect(parseTronClassWorkspaceDestination({ courseId: ['10', '20'], view: 'school' })).toBe('invalid');
    expect(parseTronClassWorkspaceDestination({ courseId: '10', view: ['school', 'exams'] })).toBe('invalid');
    expect(tronClassWorkspaceHref(10, 20, 'school')).toBe('/tronclass?campus=pu');
  });
});
