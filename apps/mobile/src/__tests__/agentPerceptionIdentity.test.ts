import {
  AGENT_ACCOUNT_DOMAINS,
  agentDormOwnerFor,
  agentIdentityReader,
  agentMindIdentityFromScope,
  agentMindScopeKey,
  sameAgentIdentity,
  type AgentMindIdentity,
} from '../services/agentPerception/identity';

function id(owner: string, schoolId = 'pu'): AgentMindIdentity {
  const made = agentMindIdentityFromScope({ owner, schoolId });
  if (!made) throw new Error('fixture identity rejected');
  return made;
}

describe('agentMindIdentityFromScope', () => {
  it('reads the three owners usePersonalImportScope produces', () => {
    expect(id('nuni:acct-1')).toEqual({ owner: 'nuni:acct-1', schoolId: 'pu', kind: 'nuni', firebaseUid: null, platformAccountId: 'acct-1' });
    expect(id('firebase:uid-1')).toEqual({ owner: 'firebase:uid-1', schoolId: 'pu', kind: 'firebase', firebaseUid: 'uid-1', platformAccountId: null });
    expect(id('guest:device')).toEqual({ owner: 'guest:device', schoolId: 'pu', kind: 'guest', firebaseUid: null, platformAccountId: null });
  });

  it.each([
    ['an unresolved scope', null],
    ['no campus', { owner: 'nuni:a', schoolId: '' }],
    ['an empty account id', { owner: 'nuni:', schoolId: 'pu' }],
    ['an empty uid', { owner: 'firebase: ', schoolId: 'pu' }],
    ['an owner of another shape', { owner: 'platform:a', schoolId: 'pu' }],
    ['the dormitory guest owner', { owner: 'guest', schoolId: 'pu' }],
  ])('gives no identity for %s', (_label, scope) => {
    expect(agentMindIdentityFromScope(scope as never)).toBeNull();
  });
});

describe('agentMindScopeKey', () => {
  it('is the same string the class-reminder opt-in uses', () => {
    expect(agentMindScopeKey(id('nuni:a'))).toBe(JSON.stringify({ owner: 'nuni:a', schoolId: 'pu' }));
    expect(agentMindScopeKey(id('nuni:a'))).toBe('{"owner":"nuni:a","schoolId":"pu"}');
  });
});

describe('agentDormOwnerFor', () => {
  it('maps the mind owner to the dormitory owner', () => {
    expect(agentDormOwnerFor(id('firebase:U'))).toBe('firebase:U');
    expect(agentDormOwnerFor(id('nuni:A'))).toBe('platform:A');
    expect(agentDormOwnerFor(id('guest:device'))).toBe('guest');
  });

  it('prefers a signed-in Firebase uid, as the dormitory screen does', () => {
    expect(agentDormOwnerFor(id('nuni:A'), 'U')).toBe('firebase:U');
    expect(agentDormOwnerFor(id('nuni:A'), null)).toBe('platform:A');
  });
});

describe('sameAgentIdentity', () => {
  it('compares owner and campus', () => {
    expect(sameAgentIdentity(id('nuni:a'), id('nuni:a'))).toBe(true);
    expect(sameAgentIdentity(id('nuni:a'), id('nuni:a', 'nchu'))).toBe(false);
    expect(sameAgentIdentity(id('nuni:a'), id('firebase:a'))).toBe(false);
    expect(sameAgentIdentity(null, null)).toBe(true);
    expect(sameAgentIdentity(id('nuni:a'), null)).toBe(false);
  });
});

describe('agentIdentityReader', () => {
  it('names the platform account and the Firebase uid whose sources are read, like the web', () => {
    expect(agentIdentityReader(id('nuni:A'), null)).toBe('["A",null]');
    expect(agentIdentityReader(id('firebase:U'), 'U')).toBe('[null,"U"]');
    expect(agentIdentityReader(id('guest:device'), null)).toBe('[null,null]');
    expect(agentIdentityReader(id('nuni:A'), 'U')).toBe('["A","U"]');
  });

  it('differs when another school login reads under the same mind', () => {
    expect(agentIdentityReader(id('firebase:U'), 'U')).not.toBe(agentIdentityReader(id('firebase:U'), null));
    expect(agentIdentityReader(id('nuni:A'), 'U1')).not.toBe(agentIdentityReader(id('nuni:A'), 'U2'));
  });

  it('claims the same domains as the web host', () => {
    expect(AGENT_ACCOUNT_DOMAINS).toEqual(['coursework', 'feedback', 'notification']);
  });
});
