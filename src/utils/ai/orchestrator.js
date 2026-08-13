// Orchestrator - unified AI entry point
// Supports: chat mode (full pipeline) and analysis mode (single-shot)
import { resolveProvider } from './providers';
import { createDisabledQuantitativeSnapshot, fetchQuantitativeSnapshot, persistQuantitativeSnapshot } from './market-snapshot';
import { getDataCache } from './precompute';
import { getAdapter } from './adapters/index';
import { isLightMessage } from './context-router';
import { ContextManager } from './context-manager';
import { downsampleHistory } from './context/history';
import { ToolRegistry } from './tools/registry';
import { runChatPipeline } from './pipelines/chat-pipeline';
import { runAnalysisPipeline } from './pipelines/analysis-pipeline';
import { normalizeAIError } from './adapters/base';
import { buildFullSystemPrompt, buildLatestStateWrapper, fullDateTimeStr } from './prompts/index';
import { assertAiAnalysisEnabled } from '../../config/featureFlags';

export async function orchestratorChat(input) {
  const { settings, portfolioStats, chatHistory, newMessage, marketData, todos, memos, onStatus, firestoreContext, useWebSearch = true } = input;

  // === Analysis Mode (single-shot, no tool loops) ===
  if (input.analysisMode) {
    assertAiAnalysisEnabled();
    const providerId = settings?.aiProvider || 'gemini';
    let provider;
    try {
      provider = resolveProvider(settings);
    } catch (error) {
      throw normalizeAIError(error, {
        provider: providerId.startsWith('custom_') ? 'openai' : providerId,
        stage: 'config',
        code: 'AI_CONFIGURATION_ERROR',
      });
    }
    const analysisPrompt = input.analysisPrompt || newMessage;
    const analysisSystem = input.analysisSystem || buildFullSystemPrompt();
    const adapter = getAdapter(provider.provider);
    return runAnalysisPipeline(adapter, {
      provider,
      settings,
      systemPrompt: analysisSystem,
      stateWrapper: analysisPrompt,
      history: [],
      toolRegistry: null,
      // single-shot 分析只消费前置固定快照，联网能力仅属于普通聊天管道。
      useWebSearch: false,
      portfolioStats: portfolioStats || {},
      firestoreContext,
      fullDateTimeStr: fullDateTimeStr(),
      signal: input.signal,
    });
  }

  // === Normal Chat Mode ===
  const provider = resolveProvider(settings);
  const toolRegistry = new ToolRegistry(settings, {
    provider: provider.provider,
    targetModel: provider.targetModel,
    useWebSearch,
  });
  const systemPrompt = `${buildFullSystemPrompt()}\n\n${toolRegistry.getPromptCapabilityNotice()}`;
  const cache = getDataCache(portfolioStats, settings);
  const isLight = isLightMessage(newMessage);
  const radarEnabled = marketData === 'FETCH_NOW';
  let marketStr = '';
  let radarOverride = '';

  if (radarEnabled) {
    onStatus && onStatus({ type: 'thinking', label: '大盘雷达全量扫描中...' });
    const quantitativeSnapshot = await fetchQuantitativeSnapshot(settings, {
      depth: 'full',
      marketEnabled: true,
      firestoreContext,
      signal: input.signal,
    });
    marketStr = [quantitativeSnapshot.marketText, quantitativeSnapshot.text]
      .filter(Boolean)
      .join('\n');
    try {
      await persistQuantitativeSnapshot(quantitativeSnapshot, firestoreContext, input.signal);
    } catch (error) {
      console.warn('[量化快照] 历史持久化失败，已保留本轮注入:', error.message);
      marketStr += `\nmarket_quant_snapshot_persistence: MISSING | DATA_GAP=${error.message}`;
    }
    let overnightStr = '';
    try {
      const usUrl = 'https://qt.gtimg.cn/q=us.IXIC,us.INX,us.DJI';
      const usRes = await fetch(usUrl, { cache: 'no-store', signal: input.signal });
      if (usRes.ok) {
        const buf = await usRes.arrayBuffer();
        const text = new TextDecoder('gbk').decode(buf);
        const usParts = [];
        (text || '').split(';').filter(l => l.includes('v_')).forEach(line => {
          const arr = line.substring(line.indexOf('="') + 2).split('~');
          if (arr.length < 5) return;
          const name = arr[1], price = parseFloat(arr[3]);
          const pct = parseFloat(arr[32]) || 0;
          if (name && !isNaN(price)) {
            usParts.push(name + ': ' + price.toFixed(2) + ' (' + (pct > 0 ? '+' : '') + pct.toFixed(2) + '%)');
          }
        });
        if (usParts.length > 0) overnightStr = '\n【隔夜外盘参考】\n' + usParts.join('\n') + '\n';
      }
    } catch (e) { console.warn('[外盘] 获取失败:', e.message); }
    radarOverride = '雷达全量开启：本轮已注入完整大盘盘口，你必须基于此实时数据进行市场复核，给出风险许可、可证伪情景与组合建议。\n\n';
    marketStr = marketStr + overnightStr;
  } else {
    const disabledSnapshot = createDisabledQuantitativeSnapshot();
    marketStr = [marketData, disabledSnapshot.text].filter(Boolean).join('\n');
  }

  const ctxManager = new ContextManager({
    memos, todos, portfolioStats, settings, marketStr,
    cache, radarEnabled, isLight
  });
  const { marketStr: mktOut, memosText, todosContext, activeFundsDetail, alertsText } = ctxManager.build();

  const stateWrapper = buildLatestStateWrapper(
    radarOverride + mktOut, memosText, portfolioStats, settings,
    activeFundsDetail, todosContext, alertsText, newMessage
  );

  const history = downsampleHistory(chatHistory, settings);

  const ctx = {
    provider, settings, systemPrompt, history, stateWrapper,
    toolRegistry,
    portfolioStats, firestoreContext, useWebSearch,
    fullDateTimeStr: fullDateTimeStr(),
    signal: input.signal,
  };

  const adapter = getAdapter(provider.provider);
  const result = await runChatPipeline(adapter, ctx, onStatus);
  return result;
}
