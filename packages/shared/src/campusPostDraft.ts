/** Only text and the author's byline choice may be retained after an explicit save. */
export type CampusPostDraft = {
  boardId: string;
  title: string;
  content: string;
  tagsRaw: string;
  anonymous: boolean;
};

type Store = {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
};

export function postDraftScope(uid: string, school: string, fromProfile: boolean) {
  return 'nuni.post-draft.v1.' + JSON.stringify([uid, school, fromProfile]);
}

function draftKey(scope: string, boardId: string) {
  return scope + '.board.' + JSON.stringify(boardId);
}

export async function readPostDraft(
  store: Store,
  scope: string,
  selected?: string,
): Promise<CampusPostDraft | null> {
  const boardId = selected ?? (await store.getItem(scope + '.recent')) ?? '';
  const raw = await store.getItem(draftKey(scope, boardId));
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    if (
      !draft ||
      draft.boardId !== boardId ||
      typeof draft.title !== 'string' ||
      typeof draft.content !== 'string' ||
      typeof draft.tagsRaw !== 'string' ||
      typeof draft.anonymous !== 'boolean'
    )
      return null;
    return {
      boardId,
      title: draft.title.slice(0, 60),
      content: draft.content.slice(0, 1500),
      tagsRaw: draft.tagsRaw,
      anonymous: draft.anonymous,
    };
  } catch {
    return null;
  }
}

export async function keepPostDraft(store: Store, scope: string, draft: CampusPostDraft) {
  const { boardId, title, content, tagsRaw, anonymous } = draft;
  await store.setItem(
    draftKey(scope, boardId),
    JSON.stringify({ boardId, title, content, tagsRaw, anonymous }),
  );
  await store.setItem(scope + '.recent', boardId);
}

export async function removePostDraft(
  store: Store,
  scope: string,
  expected: CampusPostDraft | null,
) {
  if (!expected) return;
  const boardId = expected.boardId;
  const latest = await readPostDraft(store, scope, boardId);
  if (!latest || JSON.stringify(latest) !== JSON.stringify(expected)) return;
  await store.removeItem(draftKey(scope, boardId));
  // The recent pointer may reference an empty slot after removal. Leave it alone:
  // another editor may have selected a different board while this request was pending.
}
