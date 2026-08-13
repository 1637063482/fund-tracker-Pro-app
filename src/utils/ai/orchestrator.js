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
import {
  buildFullSystemPrompt,
  buildLatestStateWrapper,
  buildLightStateWrapper,
  buildLightSystemPrompt,
  fullDateTimeStr,
} from './prompts/index';
import { assertAiAnalysisEnabled } from '../../config/featureFlags';
import { createStructuredEvidence } from './evidence/tool-result';

export const buildOvernightMarketEvidence = (text, fetchedAt, sourceUrl) => {
  const lines = [];
  const evidence = [];
  (text || '').split(';').filter(line => line.includes('v_')).forEach(line => {
    const fields = line.substring(line.indexOf('="') + 2).split('~');
    if (fields.length < 5) return;
    const name = fields[1];
    const code = fields[2] || null;
    const price = Number.parseFloat(fields[3]);
    const changePct = Number.parseFloat(fields[32]);
    if (!name || !Number.isFinite(price)) return;
    const safeChangePct = Number.isFinite(changePct) ? changePct : null;
    lines.push(`${name}: ${price.toFixed(2)} (${safeChangePct == null ? 'MISSING' : `${safeChangePct > 0 ? '+' : ''}${safeChangePct.toFixed(2)}%`})`);
    const sourceTimestampRaw = fields[30] || null;
    evidence.push(createStructuredEvidence({
      status: 'DEGRADED', source: 'Tencent US index quote',
      sourceKind: 'EXTERNAL', sourceUrl, provenance: 'EXTERNAL_API_RESPONSE',
      fetchedAt, observedAt: null, rawOrDerived: 'RAW',
      reason: 'MISSING_VERIFIED_TIMESTAMP_SEMANTICS',
      data: {
        code, name, price, changePct: safeChangePct, currency: 'USD',
        instrumentTimeZone: 'America/New_York', tradingCalendar: 'US_EQUITY',
        sourceTimestampRaw, sourceTimestampSemantics: 'UNVERIFIED',
      },
      evidenceType: 'NUMERIC',
      unit: 'USD_INDEX_POINT_AND_PERCENT', grain: 'us_index_quote',
      qualityFlags: ['MISSING_VERIFIED_TIMESTAMP_SEMANTICS'],
    }));
  });
  if (lines.length === 0) {
    return { lines, evidence: [buildMissingOvernightEvidence(fetchedAt, sourceUrl, 'MISSING_SOURCE_PAYLOAD')] };
  }
  return { lines, evidence };
};

export const buildMissingOvernightEvidence = (fetchedAt, sourceUrl, reason = 'SOURCE_FETCH_ERROR') => (
  createStructuredEvidence({
    status: 'MISSING', source: 'Tencent US index quote', sourceKind: 'EXTERNAL', sourceUrl,
    provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, rawOrDerived: 'RAW', reason,
    data: { instruments: ['IXIC', 'INX', 'DJI'] }, evidenceType: 'NUMERIC',
    unit: 'USD_INDEX_POINT_AND_PERCENT', grain: 'us_index_quote', qualityFlags: [reason],
  })
);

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
  const isLight = isLightMessage(newMessage);
  const systemPrompt = isLight
    ? buildLightSystemPrompt()
    : `${buildFullSystemPrompt()}\n\n${toolRegistry.getPromptCapabilityNotice()}`;
  const cache = getDataCache(portfolioStats, settings);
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
      marketStr += '\nmarket_quant_snapshot_persistence: MISSING | DATA_GAP=PERSISTENCE_ERROR_DETAILS_LOCAL_ONLY';
    }
    let overnightStr = '';
    const usUrl = 'https://qt.gtimg.cn/q=us.IXIC,us.INX,us.DJI';
    try {
      const usRes = await fetch(usUrl, { cache: 'no-store', signal: input.signal });
      if (usRes.ok) {
        const fetchedAt = new Date().toISOString();
        const buf = await usRes.arrayBuffer();
        const text = new TextDecoder('gbk').decode(buf);
        const overnight = buildOvernightMarketEvidence(text, fetchedAt, usUrl);
        if (overnight.lines.length > 0) {
          overnightStr = '\n【隔夜外盘参考】\n' + overnight.lines.join('\n')
            + `\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify(overnight.evidence)}\n`;
        } else {
          overnightStr = `\n【隔夜外盘参考：MISSING】\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify(overnight.evidence)}\n`;
        }
      } else {
        const missing = buildMissingOvernightEvidence(new Date().toISOString(), usUrl, 'SOURCE_HTTP_ERROR');
        overnightStr = `\n【隔夜外盘参考：MISSING】\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify([missing])}\n`;
      }
    } catch (e) {
      if (input.signal?.aborted || e?.name === 'AbortError') throw e;
      console.warn('[外盘] 获取失败:', e.message);
      const missing = buildMissingOvernightEvidence(new Date().toISOString(), usUrl);
      overnightStr = `\n【隔夜外盘参考：MISSING】\n【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify([missing])}\n`;
    }
    radarOverride = '雷达已开启：本轮已注入按数据域标注 READY/DEGRADED/MISSING 的市场快照；仅可使用结构化证据中 READY 且时效有效的数据进行市场复核。\n\n';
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

  const stateWrapper = isLight
    ? buildLightStateWrapper(newMessage)
    : buildLatestStateWrapper(
      radarOverride + mktOut, memosText, portfolioStats, settings,
      activeFundsDetail, todosContext, alertsText, newMessage
    );

  const history = isLight ? [] : downsampleHistory(chatHistory, settings);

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
