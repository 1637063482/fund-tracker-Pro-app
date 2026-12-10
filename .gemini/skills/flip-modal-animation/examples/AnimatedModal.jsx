import React, { useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useModalAnimation } from './useModalAnimation';
import { useFocusTrap } from './useFocusTrap';

/**
 * Universal Portal-based Animated Modal Component.
 * Implements full FLIP morphing, backdrop glassmorphism, and accessibility trap.
 *
 * @param {Object} props
 * @param {Function} props.onClose - Triggered when modal closes
 * @param {Function} [props.onCloseStart] - Triggered when close animation starts
 * @param {Function} [props.onOpenComplete] - Triggered when open animation completes
 * @param {DOMRect|null} props.triggerRect - Bounding rect of trigger button
 * @param {number} [props.speed=1.0] - Animation speed multiplier
 * @param {number} [props.closeMultiplier=2.0] - Ratio of close duration relative to open
 * @param {number} [props.zIndex=50] - Modal z-index
 * @param {number} [props.openRequest=0] - Request counter to handle sequential reopens
 * @param {string} [props.className=''] - Custom Tailwind/CSS classes for panel
 * @param {boolean} [props.autoOpen=true] - Mount directly in opening state for zero-flash
 * @param {React.ReactNode|Function} props.children - Child nodes or render prop `(close) => ...`
 */
export const AnimatedModal = ({
  onClose,
  onCloseStart,
  onOpenComplete,
  triggerRect,
  speed = 1.0,
  closeMultiplier = 2.0,
  zIndex = 50,
  openRequest = 0,
  children,
  className = '',
  autoOpen = true,
}) => {
  const {
    isOpen,
    close,
    overlayStyle,
    backdropStyle,
    panelStyle,
    overlayRef,
    backdropRef,
    panelRef,
    ariaHidden,
  } = useModalAnimation(
    onClose,
    triggerRect,
    speed,
    closeMultiplier,
    zIndex,
    autoOpen,
    openRequest,
    onOpenComplete,
    { onCloseStart },
  );

  const focusTrapRef = useFocusTrap(isOpen);

  const setPanelRef = useCallback(node => {
    panelRef.current = node;
    focusTrapRef.current = node;
  }, [focusTrapRef, panelRef]);

  if (!isOpen) return null;

  const childrenWithClose = typeof children === 'function' ? children(close) : children;

  return createPortal(
    <div
      ref={overlayRef}
      data-modal-root
      style={overlayStyle}
      aria-hidden={ariaHidden}
      onClick={close}
    >
      <div
        ref={backdropRef}
        data-modal-backdrop
        aria-hidden="true"
        style={backdropStyle}
      />
      <div
        ref={setPanelRef}
        role="dialog"
        aria-modal="true"
        data-modal-panel
        style={panelStyle}
        className={className}
        onClick={event => event.stopPropagation()}
      >
        {childrenWithClose}
      </div>
    </div>,
    document.body,
  );
};
