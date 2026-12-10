# State Machine: Lifecycle, Interruption & Concurrency

This document specifies the internal finite state machine (FSM), lifecycle transitions, mid-air freeze protocol, and concurrency token management.

---

## 1. Five-Phase State Machine

```
                        ┌──────────────────────────────┐
                        │                              │
                        ▼                              │
┌──────────┐      open(rect)      ┌───────────┐        │
│  closed  │ ───────────────────► │  opening  │        │
└──────────┘                      └───────────┘        │
     ▲                                  │              │
     │                           onOpenComplete()      │
     │                                  │              │
     │                                  ▼              │
┌──────────┐       close()        ┌───────────┐        │
│ closing  │ ◄─────────────────── │   open    │        │
└──────────┘                      └───────────┘        │
     │                                                 │
     └─────────────────────────────────────────────────┘
```

| Phase | `mounted` | `isOpen` | Pointer Events | Transform Target | Opacity Target |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`closed`** | `false` | `false` | `none` | Trigger Rect | `0` |
| **`opening`** | `true` | `true` | `auto` | `translate(0, 0) scale(1)` | `1` |
| **`open`** | `true` | `true` | `auto` | `translate(0, 0) scale(1)` | `1` |
| **`closing`** | `true` | `false` | `none` (Overlay) | Trigger Rect | `0` |

---

## 2. Zero-Flash Initial Mounting (`autoOpen`)

A primary flaw in naive React modal animations is the "First Frame Flash":
1. React mounts the component at its standard CSS position (`translate(0, 0)`).
2. A `useEffect` or layout effect measures and calculates FLIP offset.
3. The browser paints 1 frame of the modal in the center before it snaps to the trigger button.

### The Solution:
`useModalAnimation` accepts an `autoOpen = true` parameter (default in `AnimatedModal`). When mounted:

```javascript
const [phase, setPhase] = useState(autoOpen ? 'opening' : 'closed');
const [mounted, setMounted] = useState(autoOpen);
```

Because `phase` is initialized to `'opening'`, the initial render calculation:
```javascript
const panelStyle = {
  transform: phase === 'open' ? centerDialogTransform : defaultDialogTransform,
  opacity: phase === 'open' ? 1 : (phase === 'opening' ? 1 : 0),
};
```
evaluates directly to `defaultDialogTransform` (the trigger button position) on the **very first DOM commit**. The user never sees the dialog at center before the animation begins.

---

## 3. Mid-Air Interruption & Reversal Protocol

When a user triggers `close()` while `phase === 'opening'`, or calls `open()` while `phase === 'closing'`:

```
User Action (e.g. click backdrop during opening)
    │
    ▼
1. captureFrame()
    ├─► panelComputed = window.getComputedStyle(panel)
    ├─► currentTransform = panelComputed.transform
    └─► currentOpacity = panelComputed.opacity
    │
    ▼
2. commitFrame(capturedFrame)
    ├─► panel.style.transition = 'none'
    ├─► panel.style.transform = currentTransform
    └─► panel.style.opacity = currentOpacity
    │
    ▼
3. sequenceRef.current += 1  (Invalidate old token)
    │
    ▼
4. cancelMotion()
    └─► activeAnimation.cancel()
    │
    ▼
5. Transition Phase (setPhase('closing'))
    │
    ▼
6. startMotion('close', capturedFrame, token)
    └─► Keyframes: [capturedFrame, defaultDialogTransform]
```

### Why this prevents all visual glitches:
- `commitFrame` anchors the element to its physical pixel coordinate on the current GPU frame.
- Canceling the old animation no longer causes the element to jump to its start/end position.
- The new animation smoothly interpolates from the anchored mid-air coordinates back to the origin.

---

## 4. Concurrency Guard: `sequenceRef` & Tokens

Animation promises (`animation.finished`), `requestAnimationFrame`, and `setTimeout` fallbacks are asynchronous. If a user double-clicks rapidly, microtasks from a previous animation can fire after a new animation has already begun.

Every motion cycle is protected by a sequence token:

```javascript
const token = ++sequenceRef.current;

const finishMotion = (kind, token) => {
  // If sequence has advanced, this completion event is stale and discarded
  if (sequenceRef.current !== token) return;
  // Proceed with state finalization
};
```

---

## 5. Modal Switching & Queue Handoff (`openRequest`)

When opening a modal from multiple locations, or switching from Modal A to Modal B:
- `openRequest` is a numerical counter passed to the modal.
- `useEffect` monitors `openRequest`. If an open request arrives while the modal is closing, it queues the new opening sequence once the close lifecycle completes:

```javascript
useEffect(() => {
  if (openRequestRef.current === openRequest) return;
  openRequestRef.current = openRequest;
  if (phaseRef.current !== 'closing' && phaseRef.current !== 'closed') return;

  const timer = setTimeout(() => open(triggerRect), 0);
  return () => clearTimeout(timer);
}, [openRequest, open, triggerRect]);
```
