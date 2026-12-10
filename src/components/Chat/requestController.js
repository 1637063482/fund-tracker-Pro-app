// 聊天请求 controller 生命周期工具：只允许当前 owner 清理 loading 与请求注册

export const isRequestCancelled = (error, signal) => (
  error?.code === 'AI_REQUEST_CANCELLED'
  || error?.name === 'AbortError'
  || signal?.aborted === true
);

export const releaseRequestController = ({
  controllers,
  conversationId,
  controller,
  pendingConversationRef,
  setLoading,
}) => {
  if (controllers.get(conversationId) !== controller) return false;

  controllers.delete(conversationId);
  if (pendingConversationRef.current === conversationId) pendingConversationRef.current = null;
  setLoading(conversationId, false);
  return true;
};
