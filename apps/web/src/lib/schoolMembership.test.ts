import { describe, expect, it } from 'vitest';
import {
  activeSchoolMembershipRole,
  isActiveSchoolMembership,
} from '@campus/shared/src/schoolMembership';

describe('isActiveSchoolMembership（Web、functions、App 共用）', () => {
  it('只有 status 明確為 active 才有效', () => {
    expect(isActiveSchoolMembership({ role: 'admin', status: 'active' })).toBe(true);
    expect(isActiveSchoolMembership({ role: 'admin', status: 'active' }, 'pu')).toBe(true);
  });

  it.each([
    ['沒有 status 的舊資料', { role: 'admin' }],
    ['status 為 undefined', { role: 'admin', status: undefined }],
    ['status 為 null', { role: 'admin', status: null }],
    ['空字串', { role: 'admin', status: '' }],
    ['inactive', { role: 'admin', status: 'inactive' }],
    ['pending', { role: 'admin', status: 'pending' }],
    ['大小寫不同', { role: 'admin', status: 'Active' }],
    ['不存在', null],
    ['不是物件', 'active'],
    ['陣列', ['active']],
  ])('%s視為無效（與 Firestore 規則一致，fail closed）', (_label, membership) => {
    expect(isActiveSchoolMembership(membership)).toBe(false);
    expect(activeSchoolMembershipRole(membership)).toBeNull();
  });

  it('文件上的 schoolId 與路徑上的學校不同時無效', () => {
    expect(isActiveSchoolMembership({ status: 'active', schoolId: 'ntu' }, 'pu')).toBe(false);
    expect(isActiveSchoolMembership({ status: 'active', schoolId: 'pu' }, 'pu')).toBe(true);
    expect(isActiveSchoolMembership({ status: 'active', schoolId: null }, 'pu')).toBe(true);
  });

  it('角色只從有效的 membership 取得', () => {
    expect(activeSchoolMembershipRole({ role: 'editor', status: 'active' }, 'pu')).toBe('editor');
    expect(activeSchoolMembershipRole({ role: 'editor' }, 'pu')).toBeNull();
    expect(activeSchoolMembershipRole({ status: 'active' }, 'pu')).toBeNull();
    expect(activeSchoolMembershipRole({ role: 7, status: 'active' }, 'pu')).toBeNull();
  });
});
