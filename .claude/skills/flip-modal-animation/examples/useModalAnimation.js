import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useScrollLock } from './useScrollLock';

const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const BACKDROP_OPEN_DURATION_RATIO = 0.12;

function readComputedValue(element, computed, property, fallback) {
  const computedValue = computed?.[property];
  if (computedValue && computedValue !== 'none') return computedValue;

  const inlineValue = element?.style?.[property];
  if (inlineValue) return inlineValue;

  return computedValue || fallback;
}

function getAnimationFinished(animation) {
  if (animation?.finished && typeof animation.finished.then === 'function') {
    return Promise.resolve(animation.finished).catch(() => undefined);
  }

  if (typeof animation?.addEventListener === 'function') {
    return new Promise(resolve => {
      animation.addEventListener('finish', resolve, { once: true });
    });
  }

  return Promise.resolve();
}

/**
 * High-performance FLIP modal animation hook with mid-air interruption support.
 *
 * @param {Function} onClose - Callback invoked when close animation finishes
 * @param {DOMRect|null} triggerRect - Bounding client rect of the trigger element
 * @param {number} speed - Speed multiplier (1.0 = standard, <1 = faster)
 * @param {number} closeMultiplier - Multiplier for close animation duration (default 2.0)
 * @param {number} zIndex - Base z-index for the overlay
 * @param {boolean} autoOpen - Whether to start opening immediately upon mounting
 * @param {number} openRequest - Sequence number to handle sequential open requests
 * @param {Function|null} onOpenComplete - Callback when opening animation finishes
 * @param {Object} options - Additional configuration options
 */
export function useModalAnimation(
  onClose,
  triggerRect,
  speed = 1.0,
  closeMultiplier = 2.0,
  zIndex = 50,
  autoOpen = false,
  openRequest = 0,
  onOpenComplete = null,
  options = {},
) {
  const { position = 'fixed', closeOnEscape = true, onCloseStart = null } = options;
  const [phase, setPhase] = useState(autoOpen ? 'opening' : 'closed');
  const [mounted, setMounted] = useState(autoOpen);
  const [activeTriggerRect, setActiveTriggerRect] = useState(triggerRect);
  const [renderFrame, setRenderFrame] = useState(null);
  const [motionRequest, setMotionRequest] = useState(0);

  const phaseRef = useRef(phase);
  const mountedRef = useRef(mounted);
  const activeTriggerRectRef = useRef(triggerRect);
  const openRequestRef = useRef(openRequest);
  const sequenceRef = useRef(0);
  const motionRef = useRef(null);
  const overlayRef = useRef(null);
  const backdropRef = useRef(null);
  const panelRef = useRef(null);
  const triggerElementRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const onCloseStartRef = useRef(onCloseStart);
  const onOpenCompleteRef = useRef(onOpenComplete);

  const openDur = 0.75 * speed;
  const closeDur = 0.75 * speed * closeMultiplier;
  const openDurMs = Math.max(1, Math.round(openDur * 1000));
  const closeDurMs = Math.max(1, Math.round(closeDur * 1000));
  const backdropOpenDurMs = Math.max(1, Math.round(BACKDROP_OPEN_DURATION_RATIO * speed * 1000));

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    mountedRef.current = mounted;
  }, [mounted]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    onCloseStartRef.current = onCloseStart;
  }, [onCloseStart]);

  useEffect(() => {
    onOpenCompleteRef.current = onOpenComplete;
  }, [onOpenComplete]);

  // Calculate FLIP inverted transform vector and adaptive scale
  const flip = useMemo(() => {
    if (!activeTriggerRect) return { tx: 0, ty: 0, scale: 0.45 };

    const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
    const cx = viewportWidth / 2;
    const cy = viewportHeight / 2;
    const bx = activeTriggerRect.left + activeTriggerRect.width / 2;
    const by = activeTriggerRect.top + activeTriggerRect.height / 2;
    const tx = bx - cx;
    const ty = by - cy;
    const btnScale = Math.min(activeTriggerRect.width / 600, 0.5);

    return { tx, ty, scale: Math.max(btnScale, 0.3) };
  }, [activeTriggerRect]);

  const defaultDialogTransform = `translate(${flip.tx}px, ${flip.ty}px) scale(${flip.scale})`;
  const centerDialogTransform = 'translate(0, 0) scale(1)';

  const cancelMotion = useCallback(() => {
    const activeMotion = motionRef.current;
    if (!activeMotion) return;

    activeMotion.cleanup?.();
    activeMotion.animations?.forEach(animation => {
      try {
        animation.cancel?.();
      } catch {
        // Ignore errors from already-recycled animations
      }
    });
    motionRef.current = null;
  }, []);

  // Capture physical rendered state on GPU during flight
  const captureFrame = useCallback(() => {
    if (!mountedRef.current || phaseRef.current === 'closed') return null;

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return null;

    const panelComputed = window.getComputedStyle(panel);
    const backdropComputed = window.getComputedStyle(backdrop);

    return {
      dialog: {
        transform: readComputedValue(panel, panelComputed, 'transform', centerDialogTransform),
        opacity: readComputedValue(panel, panelComputed, 'opacity', '1'),
      },
      backdrop: {
        opacity: readComputedValue(backdrop, backdropComputed, 'opacity', '1'),
      },
    };
  }, [centerDialogTransform]);

  // Freeze in-flight element at the captured coordinates
  const commitFrame = useCallback(frame => {
    if (!frame) return;

    if (panelRef.current) {
      panelRef.current.style.transition = 'none';
      panelRef.current.style.transform = frame.dialog.transform;
      panelRef.current.style.opacity = frame.dialog.opacity;
      panelRef.current.style.visibility = 'visible';
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = 'none';
      backdropRef.current.style.opacity = frame.backdrop.opacity;
    }
  }, []);

  const restoreFocus = useCallback(() => {
    const trigger = triggerElementRef.current;
    triggerElementRef.current = null;
    if (!trigger?.isConnected || typeof trigger.focus !== 'function') return;

    try {
      trigger.focus({ preventScroll: true });
    } catch {
      trigger.focus();
    }
  }, []);

  const finishMotion = useCallback((kind, token) => {
    if (sequenceRef.current !== token) return;

    const activeMotion = motionRef.current;
    activeMotion?.cleanup?.();
    activeMotion?.animations?.forEach(animation => {
      try {
        animation.cancel?.();
      } catch {
        // Ignored
      }
    });
    motionRef.current = null;

    if (kind === 'open') {
      if (panelRef.current) {
        panelRef.current.style.transform = centerDialogTransform;
        panelRef.current.style.opacity = '1';
      }
      if (backdropRef.current) backdropRef.current.style.opacity = '1';

      phaseRef.current = 'open';
      setRenderFrame(null);
      setPhase('open');
      onOpenCompleteRef.current?.();
      return;
    }

    if (panelRef.current) {
      panelRef.current.style.transform = defaultDialogTransform;
      panelRef.current.style.opacity = '0';
    }
    if (backdropRef.current) backdropRef.current.style.opacity = '0';

    phaseRef.current = 'closed';
    mountedRef.current = false;
    setRenderFrame(null);
    setPhase('closed');
    setMounted(false);
    restoreFocus();
    onCloseRef.current?.();
  }, [centerDialogTransform, defaultDialogTransform, restoreFocus]);

  // Fallback engine: CSS Transitions + requestAnimationFrame
  const runCssFallback = useCallback((kind, startFrame, token) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop) return;

    const isOpening = kind === 'open';
    const panelStart = startFrame?.dialog || {
      transform: defaultDialogTransform,
      opacity: '0',
    };
    const backdropStart = startFrame?.backdrop || { opacity: '0' };
    const panelEnd = {
      transform: isOpening ? centerDialogTransform : defaultDialogTransform,
      opacity: isOpening ? '1' : '0',
    };
    const backdropEnd = { opacity: isOpening ? '1' : '0' };
    const duration = isOpening ? openDurMs : closeDurMs;
    const timeout = setTimeout(() => finishMotion(kind, token), duration + 80);
    let panelDone = false;
    let backdropDone = false;
    const onTransitionEnd = event => {
      if (event.target !== panel && event.target !== backdrop) return;
      if (event.propertyName !== 'transform' && event.propertyName !== 'opacity') return;
      if (event.target === panel) panelDone = true;
      if (event.target === backdrop) backdropDone = true;
      if (panelDone && backdropDone) finishMotion(kind, token);
    };

    panel.style.transition = 'none';
    backdrop.style.transition = 'none';
    panel.style.transform = panelStart.transform;
    panel.style.opacity = panelStart.opacity;
    backdrop.style.opacity = backdropStart.opacity;
    panel.addEventListener('transitionend', onTransitionEnd);
    backdrop.addEventListener('transitionend', onTransitionEnd);
    void panel.offsetWidth;

    const frame = () => {
      if (sequenceRef.current !== token) return;

      panel.style.transition = `transform ${duration}ms ${EASING}, opacity ${duration}ms ${EASING}`;
      backdrop.style.transition = `opacity ${isOpening ? backdropOpenDurMs : duration}ms ${EASING}`;
      panel.style.transform = panelEnd.transform;
      panel.style.opacity = panelEnd.opacity;
      backdrop.style.opacity = backdropEnd.opacity;
    };
    const frameId = requestAnimationFrame(frame);

    motionRef.current = {
      animations: [],
      cleanup: () => {
        clearTimeout(timeout);
        cancelAnimationFrame(frameId);
        panel.removeEventListener('transitionend', onTransitionEnd);
        backdrop.removeEventListener('transitionend', onTransitionEnd);
      },
    };
  }, [backdropOpenDurMs, centerDialogTransform, closeDurMs, defaultDialogTransform, finishMotion, openDurMs]);

  // Primary engine: Web Animations API (WAAPI)
  const startMotion = useCallback((kind, capturedFrame, token) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (sequenceRef.current !== token) return;

    if (!panel || !backdrop) {
      const timeout = setTimeout(
        () => finishMotion(kind, token),
        kind === 'open' ? Math.min(openDurMs, 32) : closeDurMs,
      );
      motionRef.current = {
        animations: [],
        cleanup: () => clearTimeout(timeout),
      };
      return;
    }

    const isOpening = kind === 'open';
    const startFrame = capturedFrame || (isOpening ? {
      dialog: { transform: defaultDialogTransform, opacity: '1' },
      backdrop: { opacity: '1' },
    } : {
      dialog: { transform: centerDialogTransform, opacity: '1' },
      backdrop: { opacity: '1' },
    });
    const endFrame = isOpening ? {
      dialog: { transform: centerDialogTransform, opacity: '1' },
      backdrop: { opacity: '1' },
    } : {
      dialog: { transform: defaultDialogTransform, opacity: '0' },
      backdrop: { opacity: '0' },
    };

    panel.style.visibility = 'visible';
    panel.style.transition = 'none';
    panel.style.transform = startFrame.dialog.transform;
    panel.style.opacity = startFrame.dialog.opacity;
    backdrop.style.opacity = startFrame.backdrop.opacity;

    const supportsWaapi = typeof panel.animate === 'function' && typeof backdrop.animate === 'function';
    if (!supportsWaapi) {
      runCssFallback(kind, startFrame, token);
      return;
    }

    const panelKeyframes = [
      { transform: startFrame.dialog.transform, opacity: startFrame.dialog.opacity },
      { transform: endFrame.dialog.transform, opacity: endFrame.dialog.opacity },
    ];
    const backdropKeyframes = [
      { opacity: startFrame.backdrop.opacity },
      { opacity: endFrame.backdrop.opacity },
    ];

    let panelAnimation;
    let backdropAnimation;
    try {
      panelAnimation = panel.animate(panelKeyframes, {
        duration: isOpening ? openDurMs : closeDurMs,
        easing: EASING,
        fill: 'both',
      });
      backdropAnimation = backdrop.animate(backdropKeyframes, {
        duration: isOpening ? backdropOpenDurMs : closeDurMs,
        easing: EASING,
        fill: 'both',
      });
    } catch {
      runCssFallback(kind, startFrame, token);
      return;
    }

    motionRef.current = { animations: [panelAnimation, backdropAnimation] };
    Promise.all([
      getAnimationFinished(panelAnimation),
      getAnimationFinished(backdropAnimation),
    ]).then(() => finishMotion(kind, token));
  }, [backdropOpenDurMs, centerDialogTransform, closeDurMs, defaultDialogTransform, finishMotion, openDurMs, runCssFallback]);

  const open = useCallback((nextTriggerRect = triggerRect) => {
    const capturedFrame = captureFrame();
    commitFrame(capturedFrame);
    sequenceRef.current += 1;
    cancelMotion();

    const activeElement = typeof document === 'undefined' ? null : document.activeElement;
    if (activeElement && activeElement !== document.body && activeElement !== overlayRef.current) {
      triggerElementRef.current = activeElement;
    }

    activeTriggerRectRef.current = nextTriggerRect;
    setActiveTriggerRect(nextTriggerRect);
    setRenderFrame(capturedFrame);
    mountedRef.current = true;
    phaseRef.current = 'opening';
    setMounted(true);
    setPhase('opening');
    setMotionRequest(request => request + 1);
  }, [captureFrame, cancelMotion, commitFrame, triggerRect]);

  const close = useCallback(() => {
    if (!mountedRef.current || phaseRef.current === 'closed' || phaseRef.current === 'closing') return;

    const capturedFrame = captureFrame();
    commitFrame(capturedFrame);
    sequenceRef.current += 1;
    cancelMotion();
    onCloseStartRef.current?.();
    restoreFocus();
    setRenderFrame(capturedFrame);
    phaseRef.current = 'closing';
    setPhase('closing');
    setMotionRequest(request => request + 1);
  }, [captureFrame, cancelMotion, commitFrame, restoreFocus]);

  useEffect(() => {
    if (!mounted || (phase !== 'opening' && phase !== 'closing')) return undefined;

    const token = sequenceRef.current;
    startMotion(phase === 'opening' ? 'open' : 'close', renderFrame, token);
    return undefined;
  }, [motionRequest, mounted, phase, renderFrame, startMotion]);

  useEffect(() => {
    if (autoOpen && !triggerElementRef.current) {
      const activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body) triggerElementRef.current = activeElement;
    }
  }, [autoOpen]);

  useEffect(() => {
    if (openRequestRef.current === openRequest) return undefined;
    openRequestRef.current = openRequest;
    if (phaseRef.current !== 'closing' && phaseRef.current !== 'closed') return undefined;

    const reopenTimer = setTimeout(() => open(triggerRect), 0);
    return () => clearTimeout(reopenTimer);
  }, [openRequest, open, triggerRect]);

  useEffect(() => {
    if (!closeOnEscape || !mounted) return undefined;

    const handleKeyDown = event => {
      if (event.key !== 'Escape' || phaseRef.current === 'closed') return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [close, closeOnEscape, mounted]);

  useEffect(() => {
    return () => {
      sequenceRef.current += 1;
      cancelMotion();
    };
  }, [cancelMotion]);

  useScrollLock(mounted && phase !== 'closed');

  const isOpen = mounted && phase !== 'closed';
  const ariaHidden = phase !== 'open';
  const overlayStyle = {
    pointerEvents: phase === 'closing' ? 'none' : isOpen ? 'auto' : 'none',
    position,
    inset: 0,
    zIndex,
    display: 'grid',
    placeItems: 'center',
    padding: '1rem',
    visibility: isOpen ? 'visible' : 'hidden',
  };

  const backdropStyle = {
    position: 'absolute',
    inset: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    backdropFilter: 'blur(4px)',
    WebkitBackdropFilter: 'blur(4px)',
    opacity: phase === 'open' ? 1 : renderFrame?.backdrop?.opacity ?? (phase === 'opening' ? 1 : 0),
    pointerEvents: 'none',
    transition: `opacity ${phase === 'closing' ? closeDurMs : backdropOpenDurMs}ms ${EASING}`,
  };

  const panelStyle = {
    position: 'relative',
    zIndex: 1,
    transition: 'none',
    transform: phase === 'open'
      ? centerDialogTransform
      : renderFrame?.dialog?.transform ?? defaultDialogTransform,
    opacity: phase === 'open' ? 1 : renderFrame?.dialog?.opacity ?? (phase === 'opening' ? 1 : 0),
    visibility: isOpen ? 'visible' : 'hidden',
  };

  return {
    isOpen,
    phase,
    open,
    close,
    overlayStyle,
    backdropStyle,
    panelStyle,
    overlayRef,
    backdropRef,
    panelRef,
    ariaHidden,
  };
}
