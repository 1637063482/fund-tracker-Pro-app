// 通用动画模态框组件：封装 useModalAnimation Hook，提供 body 级 FLIP 遮罩层与面板容器
import React, { useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useModalAnimation } from '../../hooks/useModalAnimation';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export const AnimatedModal = ({ onClose, onCloseStart, onOpenComplete, triggerRect, speed = 1.0, closeMultiplier = 2.0, zIndex, openRequest = 0, children, className = '', autoOpen = true }) => {
  // autoOpen=true: 挂载即从 'opening' 状态开始 FLIP，确保首次 DOM commit 就在按钮位置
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
      <div ref={backdropRef} data-modal-backdrop aria-hidden="true" style={backdropStyle} />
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
