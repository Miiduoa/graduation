import { describe, expect, it } from 'vitest';
import { tronClassWorkspaceHref, tronClassWorkspaceHrefForDeadline } from './tronClassWorkspaceLinks';

describe('TronClass workspace links', () => {
  it('opens a course or one homework in the workspace and keeps the campus', () => {
    expect(tronClassWorkspaceHref()).toBe('/tronclass?campus=pu');
    expect(tronClassWorkspaceHref({ courseId: 12 })).toBe('/tronclass?campus=pu&course=12');
    expect(tronClassWorkspaceHref({ courseId: 12, homeworkId: 51 })).toBe('/tronclass?campus=pu&course=12&homework=51');
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('falls back for an invalid course id %s', (courseId) => {
    expect(tronClassWorkspaceHref({ courseId, homeworkId: 51 })).toBe('/tronclass?campus=pu');
    expect(tronClassWorkspaceHref({ courseId: 12, homeworkId: courseId })).toBe('/tronclass?campus=pu&course=12');
  });

  it('derives a homework link only from TronClass calendar deadline ids', () => {
    expect(tronClassWorkspaceHrefForDeadline('tronclass:12:51')).toBe('/tronclass?campus=pu&course=12&homework=51');
    for (const id of ['cw_1:a', 'tronclass:12', 'tronclass:0:51', 'tronclass:12:51:9', 'tronclass:12:5x',
      'tronclass:99999999999999999:1']) {
      expect(tronClassWorkspaceHrefForDeadline(id)).toBeNull();
    }
  });
});
