'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { prefersReducedMotion } from '@/components/motion/reducedMotion';
import { isOutsideDialog, openModalSession } from './modalSession';
import {
  SHEET_EXIT_MS,
  releaseVelocity,
  sheetOffset,
  shouldDismissSheet,
  type SheetSample,
} from './sheetGesture';
import styles from './Sheet.module.css';

interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  showCloseButton?: boolean;
  closeOnOverlayClick?: boolean;
  closeOnEsc?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  'aria-label'?: string;
}

type Drag = {
  pointerId: number;
  startY: number;
  startOffset: number;
  offset: number;
  samples: SheetSample[];
};

const subscribeToClient = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/** Where an interrupted spring-back currently is, so a new touch can take over from it. */
function frozenOffset(dialog: HTMLElement): number {
  try {
    const transform = getComputedStyle(dialog).transform;
    if (!transform || transform === 'none') return 0;
    return new DOMMatrixReadOnly(transform).m42;
  } catch {
    return 0;
  }
}

function showProgress(dialog: HTMLElement, offset: number) {
  const height = dialog.offsetHeight || 1;
  const progress = 1 - Math.min(1, Math.max(0, offset / height));
  dialog.style.setProperty('--sheet-progress', String(progress));
}

/** Hand control back to the stylesheet; the transition there is the spring-back. */
function settle(dialog: HTMLElement) {
  dialog.style.transition = '';
  dialog.style.transform = '';
  dialog.style.removeProperty('--sheet-progress');
  delete dialog.dataset.dragging;
}

/**
 * Bottom sheet for phones. Drag the handle or header down to dismiss; Esc, the
 * close button and a backdrop tap close it at once, like Modal.
 */
export function Sheet({
  isOpen,
  onClose,
  title,
  children,
  footer,
  showCloseButton = true,
  closeOnOverlayClick = true,
  closeOnEsc = true,
  initialFocusRef,
  'aria-label': label,
}: SheetProps) {
  const clientReady = useSyncExternalStore(subscribeToClient, clientSnapshot, serverSnapshot);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const drag = useRef<Drag | null>(null);
  const exit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropStart = useRef(false);
  const id = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !clientReady || !dialog) return;
    const release = openModalSession(dialog, initialFocusRef?.current);
    return () => {
      release();
      if (exit.current !== null) clearTimeout(exit.current);
      exit.current = null;
      drag.current = null;
    };
  }, [isOpen, clientReady, initialFocusRef]);

  function settleAfterClose(dialog: HTMLDialogElement) {
    // A parent that keeps the sheet open must not be left with it off screen.
    exit.current = setTimeout(() => {
      exit.current = null;
      if (dialog.isConnected) settle(dialog);
    }, 80);
  }

  /** Close from a direct action; an exit animation in flight is cancelled so onClose fires once. */
  function requestClose() {
    const pending = exit.current !== null;
    if (pending) {
      clearTimeout(exit.current as ReturnType<typeof setTimeout>);
      exit.current = null;
    }
    onClose();
    const dialog = dialogRef.current;
    if (pending && dialog) settleAfterClose(dialog);
  }

  function dismiss(dialog: HTMLDialogElement) {
    if (prefersReducedMotion()) {
      onClose();
      // A parent that keeps the sheet open must not be left at the dragged offset.
      if (dialog.isConnected) settle(dialog);
      return;
    }
    dialog.style.transition = `transform ${SHEET_EXIT_MS}ms var(--ease-exit)`;
    dialog.style.transform = 'translateY(100%)';
    dialog.style.setProperty('--sheet-progress', '0');
    exit.current = setTimeout(() => {
      onClose();
      settleAfterClose(dialog);
    }, SHEET_EXIT_MS);
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const dialog = dialogRef.current;
    if (!dialog || exit.current !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as Element).closest('button, a, input, select, textarea')) return;
    const startOffset = frozenOffset(dialog);
    dialog.dataset.dragging = 'true';
    dialog.style.transition = 'none';
    dialog.style.transform = `translateY(${startOffset}px)`;
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startOffset,
      offset: startOffset,
      samples: [{ t: event.timeStamp, y: event.clientY }],
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const dialog = dialogRef.current;
    if (!current || !dialog || current.pointerId !== event.pointerId) return;
    current.offset = sheetOffset(current.startOffset + event.clientY - current.startY);
    current.samples.push({ t: event.timeStamp, y: event.clientY });
    if (current.samples.length > 6) current.samples.shift();
    dialog.style.transform = `translateY(${current.offset}px)`;
    showProgress(dialog, current.offset);
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const current = drag.current;
    const dialog = dialogRef.current;
    if (!current || !dialog || current.pointerId !== event.pointerId) return;
    drag.current = null;
    delete dialog.dataset.dragging;
    const velocity = cancelled ? 0 : releaseVelocity(current.samples, event.timeStamp);
    if (!cancelled && shouldDismissSheet(current.offset, velocity, dialog.offsetHeight)) {
      dismiss(dialog);
    } else {
      settle(dialog);
    }
  }

  if (!isOpen || !clientReady) return null;
  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-modal="true"
      aria-labelledby={title ? `${id}-title` : undefined}
      aria-label={title ? undefined : label || '對話視窗'}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (closeOnEsc) requestClose();
      }}
      onClose={(event) => {
        event.stopPropagation();
        // Ignore a queued close event from an effect cleanup followed by a reopen.
        if (!event.currentTarget.open) onClose();
      }}
      onPointerDown={(event) => {
        backdropStart.current =
          event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget, event.clientX, event.clientY);
      }}
      onPointerCancel={() => {
        backdropStart.current = false;
      }}
      onClick={(event) => {
        const dismissed =
          backdropStart.current &&
          event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget, event.clientX, event.clientY);
        backdropStart.current = false;
        if (dismissed && closeOnOverlayClick) requestClose();
      }}
    >
      <div
        className={styles.dragZone}
        data-sheet-handle=""
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={(event) => endDrag(event, false)}
        onPointerCancel={(event) => endDrag(event, true)}
      >
        <span className={styles.grabber} aria-hidden="true" />
        {(title || showCloseButton) && (
          <div className={styles.header}>
            {title ? (
              <h2 id={`${id}-title`} className={styles.title}>
                {title}
              </h2>
            ) : (
              <span />
            )}
            {showCloseButton && (
              <button type="button" onClick={requestClose} className={styles.close} aria-label="關閉視窗">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                  <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>
      <div className={styles.body}>{children}</div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </dialog>,
    document.body,
  );
}

export type { SheetProps };
