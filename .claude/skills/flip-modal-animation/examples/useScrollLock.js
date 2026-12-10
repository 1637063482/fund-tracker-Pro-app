import { useEffect, useRef } from 'react';

let lockCount = 0;
let originalHtmlOverflow = '';
let originalBodyOverflow = '';

/**
 * Custom hook to lock body scrolling when a modal is open.
 * Uses reference counting to support nested modals correctly.
 *
 * @param {boolean} active - Whether the scroll lock is active
 */
export function useScrollLock(active) {
  const locked = useRef(false);

  useEffect(() => {
    if (!active) {
      if (locked.current) {
        unlockBody();
        locked.current = false;
      }
      return;
    }

    lockBody();
    locked.current = true;

    return () => {
      if (locked.current) {
        unlockBody();
        locked.current = false;
      }
    };
  }, [active]);
}

function lockBody() {
  if (lockCount === 0) {
    originalHtmlOverflow = document.documentElement.style.overflow;
    originalBodyOverflow = document.body.style.overflow;

    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  lockCount++;
}

function unlockBody() {
  if (lockCount === 0) return;
  lockCount--;
  if (lockCount === 0) {
    document.documentElement.style.overflow = originalHtmlOverflow;
    document.body.style.overflow = originalBodyOverflow;
  }
}
