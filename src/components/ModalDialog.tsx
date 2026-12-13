import { useEffect, useId, useRef, type ReactNode } from 'react';
import { isTopKeyScope, useKeyScope } from '../keyScope';
import './ModalDialog.css';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  role?: 'dialog' | 'alertdialog';
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  backdropClassName?: string;
  className?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  scopeId?: string;
  children: ReactNode;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled])',
    ),
  ).filter((element) => {
    if (element.closest('[hidden]')) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

function restorePreviousFocus(ref: React.MutableRefObject<HTMLElement | null>) {
  const prev = ref.current;
  ref.current = null;
  if (prev && prev.isConnected) prev.focus();
}

export default function ModalDialog({
  open,
  onClose,
  role = 'dialog',
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  backdropClassName = '',
  className = '',
  closeOnBackdrop = true,
  closeOnEscape = true,
  scopeId,
  children,
}: ModalDialogProps) {
  const generatedId = useId();
  const instanceScopeId = `${scopeId ?? 'modal'}:${generatedId}`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const mountedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Capture the opener before child commit so a child `autoFocus` prop does not overwrite it.
  if (open && !wasOpenRef.current && previousFocusRef.current === null && typeof document !== 'undefined') {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  useKeyScope(instanceScopeId, open);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      restorePreviousFocus(previousFocusRef);
      return;
    }
    wasOpenRef.current = true;
    const container = dialogRef.current;
    if (container && !container.contains(document.activeElement)) {
      const focusTarget =
        container.querySelector<HTMLElement>('[data-autofocus], [autofocus]')
        ?? getFocusableElements(container)[0]
        ?? container;
      focusTarget.focus();
    }
  }, [open]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) {
          wasOpenRef.current = false;
          restorePreviousFocus(previousFocusRef);
        }
      });
    };
  }, []);

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.shiftKey) return;
      if (document.body.getAttribute('data-capturing-keybind') === 'true') return;
      if (!isTopKeyScope(instanceScopeId)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [closeOnEscape, instanceScopeId, open]);

  if (!open) return null;

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const container = dialogRef.current;
    if (!container) return;
    const focusables = getFocusableElements(container);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === container || !container.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || active === container || !container.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={`modal-dialog-backdrop ${backdropClassName}`.trim()}
      onMouseDown={() => {
        if (closeOnBackdrop) onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        className={`modal-dialog-surface ${className}`.trim()}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleDialogKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
