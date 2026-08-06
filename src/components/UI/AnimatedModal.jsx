// 通用动画模态框组件：封装 useModalAnimation Hook，提供带 FLIP 过渡效果的遮罩层 + 面板容器
import React, { useCallback } from 'react';
import { useModalAnimation } from '../../hooks/useModalAnimation';

export const AnimatedModal = ({ onClose, onCloseStart, onOpenComplete, triggerRect, speed = 1.0, closeMultiplier = 2.0, zIndex, openRequest = 0, children, className = '', autoOpen = true }) => {
  // autoOpen=true: 挂载即从 'opening' 状态开始 FLIP，确保首次 DOM commit 就在按钮位置
  const { isOpen, close, overlayStyle, backdropStyle, panelStyle } = useModalAnimation(
    onClose,
    triggerRect,
    speed,
    closeMultiplier,
    zIndex,
    autoOpen,
    openRequest,
    onOpenComplete,
  );
  const handleClose = useCallback(() => {
    onCloseStart?.();
    close();
  }, [close, onCloseStart]);

  if (!isOpen) return null;

  const childrenWithClose = typeof children === 'function' ? children(handleClose) : children;

  return (
    <div style={overlayStyle} onClick={handleClose}>
      <div data-modal-backdrop aria-hidden="true" style={backdropStyle} />
      <div style={panelStyle} className={className} onClick={e => e.stopPropagation()}>
        {childrenWithClose}
      </div>
    </div>
  );
};
