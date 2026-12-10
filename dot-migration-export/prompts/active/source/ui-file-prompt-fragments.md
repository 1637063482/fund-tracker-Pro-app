# 精确源代码片段（保持源码原文）

## src/services/fileParser.js:52-69 `extractionPrompt`
```js
    const base64Data = await fileToBase64(file);
    
    // 🌟 核心升级：废弃激进的“清洗、剔除”指令，改为 Schema 强约束的“目标拉取法”，防止模型幻觉删数据
    const extractionPrompt = `
你是一个极其严谨的顶级华尔街金融数据提取器。
我上传的可能是一份长达几十页的基金季报 PDF，或是一张复杂的截图。请直接跳过废话声明，全局扫描并精准定位到【投资组合报告】、【股票投资明细】等核心章节。

【提取要求，绝对不可违背】：
1. 提取以下结构化核心数据：基金名称、前十大重仓股（名称、代码、价格、涨跌幅及准确占比）、股票/债券持仓比例、整体阶段收益率等。
2. 宁可留空，绝不允许自己捏造、估算或修改任何一个数字！
3. 请仔细核对表格的表头，确保金额与股票名称一一对应，严禁张冠李戴。
4. 请将提取出的数据组装成一个极度干净、对齐的 Markdown 文本和表格格式输出。不要输出任何寒暄语。
5. 输出第一行必须是 [SOURCE_PAGES: <你实际使用的页码或页码范围>] ；无法确定时写 [SOURCE_PAGES: UNKNOWN]，不得猜测。
    `;
    
    const targetModel = settings.geminiModel || 'gemini-2.5-flash'; 
    const fetchUrl = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`;

```

## src/components/Chat/PortfolioChat.jsx:402-422 周五巡检触发
```js
  const handleTriggerInspection = useCallback(async () => {
      // 1. 关闭所有提示和弹窗
      setShowInspectionBanner(false);
      closeMemoMotion();
      
      // 2. 记录今天已巡检到 Firestore（跨设备同步），本周五不再弹黄条
      const todayStr = new Date().toISOString().split('T')[0];
      try {
        const settingsRef = doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general');
        await setDoc(settingsRef, { lastInspectionDate: todayStr }, { merge: true });
      } catch (e) {
        console.error('写入巡检日期失败:', e);
      }
      
      // 3. 填入最高级系统指令
      const inspectionPrompt = buildInspectionPrompt();
      setInput(inspectionPrompt);
      
      // 4. 延迟 200ms 等待 React 状态更新后触发发送
      setTimeout(() => {
          sendBtnRef.current?.click();
```

## src/components/Chat/PortfolioChat.jsx:874-931 附件 OCR 与确认前中止 AI 对话
```js
    // 🌟 核心拦截层：如果有附件，先走 OCR/解析，不调用 AI
    if (attachment) {
        try {
            // 🌟 新增：将当前选择的引擎传给底层解析器
            const extractedText = await extractDataFromImage(attachment, settings, ocrEngine);

            if (requestController.signal.aborted) return;

            // 🌟 防串线检查
            if (activeConvIdRef.current !== requestConvId) {
              return;
            }

            const actionCard = {
                cardId: `act_${Date.now()}_ocr`,
                type: 'ACTION_REQUIRED',
                toolType: 'data_confirmation',
                status: 'pending',
                extractedText: extractedText,
                originalMessage: userMessage,
                fileName: attachment.name,
                pageOrImageIndex: resolveOcrPageOrImageIndex(extractedText, attachment.type),
                extractedAt: new Date().toISOString(),
                conversationId: requestConvId,
                // previewUrl: previewUrl
            };

            const finalMessages = [...newMessages, {
                role: 'assistant',
                content: `我已经为您解析了上传文件。请核对 OCR 文本；确认仅表示“用户确认了转录内容”，不会把它升级为实时行情、官方公告或绝对事实：`,
                isAction: true,
                actions: [actionCard],
                timestamp: new Date().toISOString()
            }];

            setMessages(finalMessages);
            removeAttachment(); // 发送后清空附件

            persistConversation(requestConvId, finalMessages).catch(err => console.warn('保存OCR回复失败:', err));
        } catch (e) {
            const wasCancelled = isRequestCancelled(e, requestController.signal);
            if (!wasCancelled) {
              console.error(`❌ 文件解析失败 [${requestConvId}]:`, e);
              if (activeConvIdRef.current === requestConvId) {
                setMessages([...newMessages, { role: 'assistant', content: `❌ 文件解析失败: ${e.message}`, timestamp: new Date().toISOString() }]);
              }
            }
        } finally {
            releaseRequestController({
              controllers: requestControllersRef.current,
              conversationId: requestConvId,
              controller: requestController,
              pendingConversationRef: pendingConvIdRef,
              setLoading: setConvLoading,
            });
        }
        return; // 🚨 阻断！在这里停止执行，等待用户确认卡片
    }
```

## src/components/Chat/PortfolioChat.jsx:936-940 雷达开关上下文片段
```js
      // 当前架构：所有非问候消息全量注入（system prompt 缓存命中 10× 折扣，路由省不了多少 token，不如直接全量保质量）
      const activeMarketData = enableMacroRadar
          ? "FETCH_NOW"
          : "【MARKET_DATA_ON_DEMAND】用户已关闭预取大盘雷达，本轮不注入预取行情；若用户询问市场行情，必须主动调用可用的行情/估值/风险工具并仅依据 READY 证据分析，未取得工具证据不得给出市场结论或精确交易建议。】";
      debugLog('%c[大盘雷达] enableMacroRadar=' + enableMacroRadar + ' | activeMarketData=' + (activeMarketData === 'FETCH_NOW' ? 'FETCH_NOW' : 'PURE_MODE'), 'color: #f59e0b; font-weight: bold;');
```

## src/components/Chat/actionHandlers.js:155-162 OCR 确认后的二次分析拼接
```js
    activeConversationId: activeConvId,
  });
  throwIfAborted(signal);
  const stitchedPrompt = `${ocrEvidence}\n\n【用户的原始指令】：${action.originalMessage || '请分析上述用户证据，并清楚区分可核验事实、推断和缺失数据。'}`;

  const chatHistory = messages.filter(m => !m.isAction && m.role !== 'system');
  const reply = await chatWithPortfolioAI(settings, portfolioStats, chatHistory, stitchedPrompt, activeMarketData, useWebSearch, todos, memos, null, null, { signal });

```

## src/utils/ai/orchestrator.js:534-542 雷达状态覆盖字符串
```js
    radarOverride = prefetchMarketStatus === 'READY'
      ? 'RADAR_PREFETCH_STATUS=READY；RADAR_EVIDENCE_STATUS=READY；RADAR_READY_INJECTION=READY；雷达已开启：本轮已注入按数据域标注 READY/DEGRADED/MISSING 的市场快照；仅可使用结构化证据中 READY 且时效有效的数据进行市场复核。\n\n'
      : `RADAR_PREFETCH_STATUS=${prefetchMarketStatus}；RADAR_EVIDENCE_STATUS=${evidenceMarketStatus}；雷达预取已执行，但本轮没有可用于确定性市场结论的 READY 行情证据；仅可在结构化证据明确 READY 且时效有效时引用。\n\n`;
    marketStr = marketStr + overnightStr;
    onStatus?.({ type: 'thinking', label: '大盘雷达：准备完成，正在进入 AI 分析...' });
  } else {
    const disabledSnapshot = createDisabledQuantitativeSnapshot();
    radarOverride = 'RADAR_PREFETCH_STATUS=DISABLED；RADAR_EVIDENCE_STATUS=MISSING；雷达预取已关闭，本轮没有可用于确定性市场结论的 READY 行情证据；若用户询问市场，必须主动调用工具并仅引用 READY 证据。\n\n';
    marketStr = [marketData, disabledSnapshot.text].filter(Boolean).join('\n');
```
