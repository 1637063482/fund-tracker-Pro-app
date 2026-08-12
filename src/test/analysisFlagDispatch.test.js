// 分析 dispatch 的部署开关边界测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import { orchestratorChat } from '../utils/ai/orchestrator';

describe('analysis dispatch feature flag', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects direct analysis dispatch while the deployment flag is closed', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const error = await orchestratorChat({
      analysisMode: true,
      settings: {
        aiProvider: 'openai',
        openaiApiKey: 'test-key',
        openaiModel: 'gpt-test',
      },
      analysisSystem: 'system',
      analysisPrompt: 'user',
    }).catch(value => value);

    expect(error).toMatchObject({ code: 'AI_ANALYSIS_DISABLED' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
