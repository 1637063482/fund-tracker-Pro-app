# Accessibility, Focus Management & Edge Cases

This document details accessibility (A11y), body scroll locking, mobile viewports, and edge-case handling for the FLIP modal engine.

---

## 1. Body Scroll Lock (`useScrollLock`)

When a modal opens, background page scrolling must be disabled without causing layout shifts:

### Reference Counting for Nested Modals
If Modal A opens Modal B, unlocking Modal B must not unlock the body while Modal A remains open:

```javascript
let lockCount = 0;
let originalHtmlOverflow = '';
let originalBodyOverflow = '';

export function lockBody() {
  if (lockCount === 0) {
    originalHtmlOverflow = document.documentElement.style.overflow;
    originalBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  lockCount++;
}

export function unlockBody() {
  if (lockCount === 0) return;
  lockCount--;
  if (lockCount === 0) {
    document.documentElement.style.overflow = originalHtmlOverflow;
    document.body.style.overflow = originalBodyOverflow;
  }
}
```

### Layout Shift Prevention
Removing the browser scrollbar typically causes a 15px layout shift. Add this once to global CSS:
```css
html {
  scrollbar-gutter: stable;
}
```

---

## 2. Accessible Focus Trap (`useFocusTrap`)

When a dialog opens, keyboard navigation (`Tab` / `Shift+Tab`) must stay strictly within the modal.

```javascript
const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useFocusTrap(active) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!active || !containerRef.current) return;
    const el = containerRef.current;
    const prevFocused = document.activeElement;

    // Focus initial interactive child
    const focusable = el.querySelectorAll(FOCUSABLE);
    if (focusable.length > 0) focusable[0].focus();

    const handleKeyDown = (e) => {
      if (e.key !== 'Tab') return;
      const items = el.querySelectorAll(FOCUSABLE);
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    el.addEventListener('keydown', handleKeyDown);
    return () => {
      el.removeEventListener('keydown', handleKeyDown);
      // Restore focus to trigger button with preventScroll
      if (prevFocused?.focus) {
        const sx = window.scrollX;
        const sy = window.scrollY;
        prevFocused.focus({ preventScroll: true });
        window.scrollTo(sx, sy); // Safari fallback
      }
    };
  }, [active]);

  return containerRef;
}
```

---

## 3. Keyboard Escape & Overlay Click Isolation

1. **Escape Key Handling**:
   - `Escape` key listener registered only when `mounted === true`.
   - Ignored if already in `'closed'` or `'closing'`.
2. **Backdrop vs Dialog Click**:
   - Overlay container has `onClick={close}`.
   - Inner dialog panel has `onClick={e => e.stopPropagation()}` to prevent child clicks from dismissing the modal.
3. **Closing Pointer Events Isolation**:
   - During `phase === 'closing'`, overlay style sets `pointerEvents: 'none'`.
   - This prevents rapid accidental clicks on the underlying page while the modal is flying away.

---

## 4. Mobile Safe-Area & Viewport Edge Cases

### Mobile Safe Areas
On mobile devices (iOS notch / Android gesture bar), modals should respect safe-area insets:

```css
.modal-panel {
  max-height: calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 2rem);
  margin-top: env(safe-area-inset-top);
  margin-bottom: env(safe-area-inset-bottom);
}
```

### Viewport Resize During Flight
If orientation changes or the virtual keyboard opens while the modal is open:
- Center transform is `translate(0, 0) scale(1)`, automatically remaining centered via CSS Grid (`place-items: center`).
- The closing animation recalculates `activeTriggerRect` if updated by the parent, gracefully landing back at the new trigger location.
