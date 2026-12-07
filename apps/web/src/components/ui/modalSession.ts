import { keepModalTextareasReadable } from './modalKeyboardFocus';

/** Lifecycle shared by all native dialogs. Each document owns one scroll lock. */
type ScrollState = {
  dialogs: HTMLDialogElement[];
  overflow: string;
  overflowPriority: string;
};

const sessions = new WeakMap<Document, ScrollState>();

export function openModalSession(dialog: HTMLDialogElement, initialFocus?: HTMLElement | null) {
  const doc = dialog.ownerDocument;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  // showModal supplies the top layer, focus containment and an inert background.
  // Do not fall back to an open attribute: it would silently make this non-modal.
  dialog.showModal();
  let state = sessions.get(doc);
  if (!state) {
    state = {
      dialogs: [],
      overflow: doc.body.style.getPropertyValue('overflow'),
      overflowPriority: doc.body.style.getPropertyPriority('overflow'),
    };
    sessions.set(doc, state);
    doc.body.style.setProperty('overflow', 'hidden');
  }
  state.dialogs.push(dialog);
  if (initialFocus && dialog.contains(initialFocus)) initialFocus.focus({ preventScroll: true });
  const releaseKeyboardVisibility = keepModalTextareasReadable(dialog);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseKeyboardVisibility();
    const current = sessions.get(doc);
    const wasTop = current?.dialogs.at(-1) === dialog;
    const active = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    if (current) current.dialogs = current.dialogs.filter((item) => item !== dialog);
    if (dialog.open) dialog.close();
    if (current && current.dialogs.length === 0) {
      doc.body.style.setProperty('overflow', current.overflow, current.overflowPriority);
      sessions.delete(doc);
    }
    // Removing a lower layer must not steal focus from the active dialog.
    const restore = wasTop ? previousFocus : active;
    const top = current?.dialogs.at(-1);
    if (
      restore?.isConnected &&
      !restore.closest('dialog:not([open])') &&
      (!top || top.contains(restore))
    ) {
      restore.focus({ preventScroll: true });
    }
  };
}

/**
 * The dialog's layout box in viewport coordinates, ignoring its entry
 * transform. Dialogs open with `scale(0.96)` around their center, so
 * getBoundingClientRect is up to 4% smaller while the entry runs; the center
 * is unchanged and offsetWidth/offsetHeight are the untransformed size.
 */
export function dialogLayoutRect(dialog: HTMLElement) {
  const visual = dialog.getBoundingClientRect();
  const width = dialog.offsetWidth || visual.width;
  const height = dialog.offsetHeight || visual.height;
  const centerX = visual.left + visual.width / 2;
  const centerY = visual.top + visual.height / 2;
  return {
    left: centerX - width / 2,
    top: centerY - height / 2,
    right: centerX + width / 2,
    bottom: centerY + height / 2,
    /** Visual pixels per layout pixel (1 once the entry has finished). */
    scale: visual.height > 0 && height > 0 ? visual.height / height : 1,
    /** The drawn (scaled) top edge; descendants' rects are measured from here. */
    visualTop: visual.top,
  };
}

/**
 * A descendant's vertical extent in the dialog's own layout pixels, measured
 * from its border-box top, so it can be compared with clientTop/clientHeight
 * while the entry scale still applies.
 */
export function dialogLayoutOffsetY(dialog: HTMLElement, rect: Pick<DOMRect, 'top' | 'bottom'>) {
  const { scale, visualTop } = dialogLayoutRect(dialog);
  return { top: (rect.top - visualTop) / scale, bottom: (rect.bottom - visualTop) / scale };
}

/** A click that starts inside a dialog and ends outside is not a dismissal. */
export function isOutsideDialog(dialog: HTMLDialogElement, clientX: number, clientY: number) {
  const bounds = dialogLayoutRect(dialog);
  return (
    clientX < bounds.left ||
    clientX > bounds.right ||
    clientY < bounds.top ||
    clientY > bounds.bottom
  );
}
