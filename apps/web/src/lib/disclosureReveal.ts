import { motion } from '@/components/motion/reducedMotion';

const DISCLOSURE_INSTANT_ATTR = 'data-disclosure-instant';
const POPOVER_NAME = 'campus-navigation-popover';
const LAYOUT_STABLE_MS = 48;

let revealGeneration = 0;
let installCount = 0;

function isAnimatedDisclosure(details: HTMLDetailsElement): boolean {
  return details.getAttribute('name') !== POPOVER_NAME;
}

function enclosingAnimatedDisclosure(node: Element): HTMLDetailsElement | null {
  let parent = node.parentElement;
  while (parent) {
    if (parent instanceof HTMLDetailsElement && isAnimatedDisclosure(parent)) return parent;
    parent = parent.parentElement;
  }
  return null;
}

function openAnimatedDisclosures(): HTMLDetailsElement[] {
  if (typeof document === 'undefined') return [];
  return [...document.querySelectorAll('details[open]')].filter(
    (node): node is HTMLDetailsElement =>
      node instanceof HTMLDetailsElement && isAnimatedDisclosure(node),
  );
}

function disclosureLayoutSignature(): string {
  return openAnimatedDisclosures()
    .map((details) => details.getBoundingClientRect().height.toFixed(1))
    .join('|');
}

function waitForDisclosureLayout(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  const timeoutMs = motion.duration.move + LAYOUT_STABLE_MS;
  return new Promise((resolve) => {
    const started = performance.now();
    let previous = disclosureLayoutSignature();
    let stableSince = started;
    const check = (now: number) => {
      const current = disclosureLayoutSignature();
      if (current !== previous) {
        previous = current;
        stableSince = now;
      }
      if (now - stableSince >= LAYOUT_STABLE_MS || now - started >= timeoutMs) {
        resolve();
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

function verticalScrollParent(node: Element): HTMLElement | null {
  let parent = node.parentElement;
  while (parent) {
    const overflowY = getComputedStyle(parent).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      parent.scrollHeight > parent.clientHeight + 1
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

function extraScrollDelta(overflow: number): number {
  return overflow > 0 ? Math.ceil(overflow) : 0;
}

function revealFully(target: HTMLElement) {
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const rect = target.getBoundingClientRect();
  const scroller = verticalScrollParent(target);
  if (scroller) {
    const box = scroller.getBoundingClientRect();
    const clientTop = box.top + scroller.clientTop;
    const clientBottom = clientTop + scroller.clientHeight;
    const delta =
      extraScrollDelta(rect.bottom - clientBottom) || -extraScrollDelta(clientTop - rect.top);
    if (delta !== 0) scroller.scrollTop += delta;
    return;
  }
  const delta = extraScrollDelta(rect.bottom - window.innerHeight) || -extraScrollDelta(-rect.top);
  if (delta !== 0) window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
}

function revealAfterDisclosureLayout(target: HTMLElement) {
  const token = ++revealGeneration;
  void waitForDisclosureLayout().then(() => {
    if (token !== revealGeneration) return;
    if (document.activeElement !== target || !target.isConnected) return;
    revealFully(target);
  });
}

function onDisclosureFocusIn(event: FocusEvent) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  // Native dialogs already keep focus and scroll their own fields. A delayed
  // scrollIntoView here can send Tab out of the modal.
  if (target.closest('dialog')) return;
  const details = enclosingAnimatedDisclosure(target);
  if (!details) return;
  revealAfterDisclosureLayout(target);
}

/** Open without the height clip so a following focus/scroll can see the content. */
export function openDetailsInstantly(details: HTMLDetailsElement) {
  details.setAttribute(DISCLOSURE_INSTANT_ATTR, '');
  if (!details.open) details.setAttribute('open', '');
  details.getBoundingClientRect();
  details.removeAttribute(DISCLOSURE_INSTANT_ATTR);
}

/** After a user unfold, wait for height to settle before scrolling a focused descendant. */
export function installDisclosureFocusReveal() {
  if (typeof document === 'undefined') return () => {};
  if (installCount === 0) {
    document.addEventListener('focusin', onDisclosureFocusIn, true);
  }
  installCount += 1;
  return () => {
    installCount -= 1;
    if (installCount > 0) return;
    document.removeEventListener('focusin', onDisclosureFocusIn, true);
    revealGeneration += 1;
  };
}
