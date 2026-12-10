import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Custom hook that confines keyboard Tab focus within the container ref.
 * Restores focus to the previous active element upon dismissal.
 *
 * @param {boolean} active - Whether the focus trap is currently active
 * @returns {React.RefObject<HTMLElement>} The container ref to bind to dialog
 */
export function useFocusTrap(active) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!active || !containerRef.current) return;

    const el = containerRef.current;
    const prevFocused = document.activeElement;

    // Focus the first interactive element inside dialog
    const focusable = el.querySelectorAll(FOCUSABLE);
    if (focusable.length > 0) {
      focusable[0].focus();
    }

    const handleKeyDown = (e) => {
      if (e.key !== 'Tab') return;

      const items = el.querySelectorAll(FOCUSABLE);
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    el.addEventListener('keydown', handleKeyDown);

    return () => {
      el.removeEventListener('keydown', handleKeyDown);
      if (prevFocused && typeof prevFocused.focus === 'function') {
        const sx = window.scrollX;
        const sy = window.scrollY;
        prevFocused.focus({ preventScroll: true });
        // Fallback for Safari < 15.4
        window.scrollTo(sx, sy);
      }
    };
  }, [active]);

  return containerRef;
}
