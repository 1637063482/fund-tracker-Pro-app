// AI 供应商配置解析模块：统一解析各 AI 供应商的 API Key、模型名称与端点地址，消除多处重复代码
const getProviderId = (settings = {}) => settings.aiProvider || 'gemini';

const normalizeCustomApiBase = value => {
  const apiBase = String(value || '').trim();
  if (!apiBase) throw new Error('自定义 provider 必须配置 API 端点');
  let parsed;
  try {
    parsed = new URL(apiBase);
  } catch {
    throw new Error('自定义 provider 的 API 端点格式无效');
  }
  const isLocalHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('自定义 provider 的 API 端点必须使用 HTTPS；仅本机地址允许 HTTP');
  }
  return apiBase.replace(/\/+$/, '');
};

export const getProviderLabel = (settings = {}) => {
  const providerId = getProviderId(settings);
  if (providerId.startsWith('custom_')) {
    const custom = (settings.customAiProviders || []).find(provider => provider.id === providerId);
    return custom?.name || `自定义兼容 provider (${providerId})`;
  }
  return {
    gemini: 'Google Gemini',
    deepseek: 'DeepSeek 官方',
    siliconflow: 'SiliconFlow (DeepSeek)',
    openai: 'OpenAI',
  }[providerId] || providerId;
};

export const hasConfiguredProviderKey = (settings = {}) => {
  const providerId = getProviderId(settings);
  if (providerId.startsWith('custom_')) {
    return Boolean((settings.customAiProviders || []).find(p => p.id === providerId)?.key);
  }
  if (providerId === 'openai') return Boolean(settings.openaiApiKey || settings.aiApiKey);
  return Boolean(settings[`${providerId}ApiKey`]);
};

export const resolveProvider = (settings = {}) => {
  const providerId = getProviderId(settings);

  // 自定义提供商（ID 以 custom_ 开头）
  if (providerId.startsWith('custom_')) {
    const customs = settings.customAiProviders || [];
    const custom = customs.find(p => p.id === providerId);
    if (custom) {
      const apiKey = String(custom.key || '').trim();
      const targetModel = String(custom.model || '').trim();
      if (!apiKey) throw new Error('自定义 provider 必须配置 API Key');
      if (!targetModel) throw new Error('自定义 provider 必须配置模型');
      return {
        provider: 'openai',
        apiKey,
        targetModel,
        apiBase: normalizeCustomApiBase(custom.apiBase)
      };
    }
  }

  let provider = providerId;
  let apiKey = '';
  let targetModel = '';

  if (provider === 'gemini') {
    apiKey = settings.geminiApiKey;
    targetModel = settings.geminiModel || 'gemini-2.5-pro';
  } else if (provider === 'deepseek') {
    apiKey = settings.deepseekApiKey;
    targetModel = settings.deepseekModel || 'deepseek-v4-pro';
  } else if (provider === 'siliconflow') {
    apiKey = settings.siliconflowApiKey;
    targetModel = settings.siliconflowModel || 'deepseek-ai/DeepSeek-V3';
  } else if (provider === 'openai') {
    apiKey = settings.openaiApiKey || settings.aiApiKey;
    targetModel = settings.openaiModel || 'gpt-4o';
  }

  if (!apiKey) {
    throw new Error(`请先在设置中配置 ${provider.toUpperCase()} 的 API Key`);
  }

  return { provider, apiKey, targetModel };
};
