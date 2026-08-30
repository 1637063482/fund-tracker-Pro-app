// AI 工具定义注册表 — JSON Schema 定义
// 设计原则：description 仅描述功能，使用规则/限制/警告统一在 System Prompt 中说明
// 参数 description 精简到最小必要信息，减少 token 开销
export const defineTools = (settings) => {
  const tools = [];

  // ── A. 净值行情 ──
  tools.push({
    type: "function",
    function: {
      name: "get_realtime_fund_data",
      description: "获取单只公募基金的最新确认日净值、同类排名、阶段涨跌幅；不是盘中实时估值。≤3只，≥4只用get_batch_fund_data。",
      parameters: { type: "object", properties: { fundCode: { type: "string", description: "6位数基金代码" } }, required: ["fundCode"] }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_batch_fund_data",
      description: "批量查询多只基金(≤15只)的最新确认日净值和阶段表现；非盘中实时估值。4只及以上优先用此。",
      parameters: {
        type: "object",
        properties: { fundCodes: { type: "array", items: { type: "string" }, description: "基金代码数组，最多15只", maxItems: 15 } },
        required: ["fundCodes"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_fund_comparison",
      description: "横向对比2-5只基金的基础资料、最新确认日净值、阶段表现和费率；日期对齐收益率相关性仅在至少20个同日区间收益率样本可用时返回。Beta/Alpha/Sharpe 等风险派生指标请使用独立的显式基准工具。",
      parameters: {
        type: "object",
        properties: {
          fundCodes: { type: "array", items: { type: "string" }, description: "2-5个基金代码", minItems: 2, maxItems: 5 },
          aspect: { type: "string", enum: ["full", "returns", "risk", "cost"], description: "full=全面/returns=收益/risk=风控/cost=费率" }
        },
        required: ["fundCodes"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_fund_history_data",
      description: "获取单只基金近30个交易日的原始确认日净值序列，并以最新确认日标识时效；用于走势展示，不是盘中实时估值，不得用于重建当前已禁用的基金关系或风险派生指标。",
      parameters: { type: "object", properties: { fundCode: { type: "string", description: "6位数基金代码" } }, required: ["fundCode"] }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_market_historical_intraday",
      description: "获取指数/ETF多周期原始 OHLCV、MA、ATR、RSI，以及完成暖机时的 MACD(12,26,9)和严格20窗口布林带。【POC/VA：DISABLED】日线 OHLCV 不能解释为真实 volume-at-price。日K上线250根(1年)。",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "sh000001(上证)/sh511260(国债ETF)/sz399006(创业板)等" },
          period: { type: "string", enum: ["day", "week", "month"], description: "day默认20根/week=20根/month=12根；日K指标计算至少保留60根，周K至少保留34根暖机样本，展示仍按请求根数" },
          count: { type: "number", description: "展示返回根数，日K/周K会额外抓取指标暖机样本，最大250" }
        },
        required: ["code"]
      }
    }
  });

  // ── B. 资讯搜索 ──
  tools.push({
    type: "function",
    function: {
      name: "get_financial_news",
      description: "⭐首选资讯工具。新浪快讯+Tavily时效检索+Exa语义检索(已配置时)+Serper补缺，保留URL/时间/来源等级；仅用于新闻，禁查数字数据。",
      parameters: {
        type: "object",
        properties: { topic: { type: "string", enum: ["macro", "market", "bond", "fund"], description: "macro=宏观/market=A股/bond=债券/fund=基金" } },
        required: ["topic"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "search_fund_products",
      description: "按策略/类型检索最多5个候选公募基金，只返回待核验的基金代码、名称与来源 URL；返回后必须调用基金数据工具核验，不能直接推荐或记账。",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "基金策略或类型，例如科技主题、红利低波" } },
        required: ["query"]
      }
    }
  });

  if (settings.serperApiKey) {
    tools.push({
      type: "function",
      function: {
        name: "google_macro_search",
        description: "搜索引擎，查宏观经济政策、央行操作、突发事件等定性信息。禁查数字数据。",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词" },
            timeRange: { type: "string", enum: ["qdr:d", "qdr:w", "qdr:m", "all"], description: "d=24h/w=1周/m=1月" }
          },
          required: ["query"]
        }
      }
    });
  }

  if (settings.tavilyApiKey) {
    tools.push({
      type: "function",
      function: {
        name: "tavily_news_search",
        description: "突发事件定向搜索、大盘异动原因、政策解读等定性信息。禁查数字数据。",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词" },
            recency: { type: "string", enum: ["d1", "d3", "w1"], description: "d1=24h/d3=3天/w1=1周" }
          },
          required: ["query"]
        }
      }
    });
  }

  if (settings.exaApiKey) {
    tools.push({
      type: "function",
      function: {
        name: "exa_research",
        description: "深度研报搜索：机构策略分析、中长期宏观展望等长文内容。禁查净值/价格。",
        parameters: { type: "object", properties: { query: { type: "string", description: "搜索关键词" } }, required: ["query"] }
      }
    });
  }

  // ── 市场机会池：独立研究记录，不是用户待办 ──
  tools.push({
    type: "function",
    function: {
      name: "get_market_opportunities",
      description: "读取用户独立市场机会池中的全部活跃研究记录及上次复核条件；用于每日市场复核的连续跟踪，不读取或创建待办。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "upsert_market_opportunities",
      description: "写入本次市场复核得到的独立市场机会记录，可新增或更新，不创建待办、不记账、不下单。每条必须有可观察的入场和失效条件。",
      parameters: {
        type: "object",
        properties: {
          opportunities: {
            type: "array",
            description: "本次需要新增或更新的机会；不设置固定数量上限，但每条必须独立、可验证。",
            items: {
              type: "object",
              properties: {
                opportunityKey: { type: "string", description: "稳定唯一键；同一主题或同一基金后续复核必须复用。" },
                title: { type: "string", description: "面向用户的机会名称。" },
                targetType: { type: "string", enum: ["THEME", "FUND"] },
                fundCode: { type: "string", description: "targetType=FUND 时必填且必须已由数据工具核验。" },
                fundName: { type: "string", description: "targetType=FUND 时必填且必须已由数据工具核验。" },
                strategy: { type: "string", description: "策略、行业或风格方向。" },
                status: { type: "string", enum: ["WATCHING", "ARMED", "ENTERABLE", "INVALIDATED", "DISMISSED"] },
                rationale: { type: "string", description: "本次机会判断。" },
                evidenceSummary: { type: "string", description: "本次支持证据及时间。" },
                counterEvidence: { type: "string", description: "反证或不确定性。" },
                entryWindow: { type: "string", description: "观察或介入区间。" },
                entryTrigger: { type: "string", description: "可观察确认条件。" },
                invalidation: { type: "string", description: "机会失效条件。" },
                dataAsOf: { type: "string", description: "本次判断的数据截至时间。" },
                permissionAtDecision: { type: "string", enum: ["BLOCK", "DEFENSIVE", "NEUTRAL", "OPPORTUNISTIC", "TREND_ALLOWED"] },
                priority: { type: "string", enum: ["high", "medium", "low"] }
              },
              required: ["opportunityKey", "title", "targetType", "status", "entryTrigger", "invalidation", "dataAsOf", "permissionAtDecision"]
            }
          }
        },
        required: ["opportunities"]
      }
    }
  });

  // ── C. 实体操作 ──
  tools.push({
    type: "function",
    function: {
      name: "update_ledger",
      description: "记录买入/卖出/删除/补录交易，支持批量；仅在用户确认卡片后写入真实账本，必须引用本轮读取证据。撤销交易必须传入原交易的 transactionId，按精确 ID 定位，不按金额猜测。",
      parameters: {
        type: "object",
        properties: {
          actions: {
            type: "array",
            description: "记账指令数组",
            items: {
              type: "object",
              properties: {
                fundCode: { type: "string", description: "6位数基金代码" },
                fundName: { type: "string", description: "基金名称" },
                amount: { type: "number", description: "交易金额(元)" },
                actionType: { type: "string", enum: ["buy", "sell", "delete"] },
                transactionId: { type: "string", description: "撤销交易必填：原账本交易的稳定 transactionId，必须精确匹配" },
                date: { type: "string", description: "交易日期 YYYY-MM-DD" },
                evidenceMode: { type: "string", enum: ["READY_BACKED", "DATA_GAP"], description: "本轮读取证据状态；DATA_GAP 不得直接写入真实账本" },
                evidenceRefs: { type: "array", minItems: 1, items: { type: "string" }, description: "本轮实际依赖的读取类工具 call.id；不得填写写入工具自身 ID" }
              },
              required: ["fundCode", "amount", "actionType", "evidenceMode", "evidenceRefs"]
            }
          }
        },
        required: ["actions"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "manage_plan_todo",
      description: "增删改具体基金的交易计划。日期必须绝对格式(如5/28)，禁用相对时间词；指数只能作为市场复核/备忘录中的观察条件，不得创建指数交易计划。更新/删除需传入待办ID。",
      parameters: {
        type: "object",
        properties: {
          plans: {
            type: "array",
            description: "待办指令数组",
            items: {
              type: "object",
              properties: {
                manageType: { type: "string", enum: ["add", "update", "delete"] },
                id: { type: "string", description: "update/delete时必填" },
                fundCode: { type: "string" },
                fundName: { type: "string" },
                tradeDirection: { type: "string", enum: ["buy", "sell", "observe"] },
                amount: { type: "number" },
                condition: { type: "string", description: "触发条件。绝对日期(5/28)或价格锚点(跌破1.5)。禁相对词。" },
                priority: { type: "string", enum: ["high", "medium", "low"] },
                marketOpportunity: { type: "boolean" },
                evidenceMode: { type: "string", enum: ["READY_BACKED", "DATA_GAP"], description: "READY_BACKED=由完整证据支持；DATA_GAP=可生成带条件/金额的候选待办卡，但必须人工确认，仅创建待办，不代表交易授权、不得自动记账或执行" },
                evidenceRefs: { type: "array", minItems: 1, items: { type: "string" }, description: "本轮实际依赖的读取类工具 call.id 列表；不得填写写入工具自身ID或臆造ID" }
              },
              required: ["manageType", "evidenceMode", "evidenceRefs"]
            }
          }
        },
        required: ["plans"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "update_decision_memo",
      description: "写入/覆写战略备忘录。三层隔离:GLOBAL_CONSTITUTION(财富目标)/GLOBAL_MARKET(宏观锚点)/基金代码(个基纪律)。支持Markdown。",
      parameters: {
        type: "object",
        properties: {
          target: { type: "string", description: "GLOBAL_CONSTITUTION/GLOBAL_MARKET/基金代码" },
          targetName: { type: "string" },
          decisionType: { type: "string", enum: ["BUY_STRATEGY", "HOLD_STRATEGY", "BLACK_LIST", "WATCH_GRID", "GLOBAL_MACRO"] },
          coreLogic: { type: "string", description: "核心逻辑。日期用绝对格式(5/28),价格锚点用数字。支持Markdown。" },
          evidenceMode: { type: "string", enum: ["READY_BACKED", "DATA_GAP"], description: "DATA_GAP 记录盲区、条件和复核路径，可生成备忘录候选卡供人工确认，但不代表证据已验证或交易许可" },
          evidenceRefs: { type: "array", minItems: 1, items: { type: "string" }, description: "本轮实际依赖的读取类工具 call.id 列表" }
        },
        required: ["target", "targetName", "decisionType", "coreLogic", "evidenceMode", "evidenceRefs"]
      }
    }
  });

  // [FOF字典/穿透工具已删除 — 资产配置随持仓表格直接注入AI]

  // ── D. 可视化与计算 ──
  tools.push({
    type: "function",
    function: {
      name: "generate_trend_chart",
      description: "绘制金融图表：多基金净值对比、击球区色带、支撑阻力线。支持line/bar/area/scatter，14种预定义色，双Y轴。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "图表标题" },
          chartType: { type: "string", enum: ["line", "bar", "area", "scatter"] },
          labels: { type: "array", items: { type: "string" }, description: "X轴标签(日期)" },
          enableDualAxis: { type: "boolean", description: "启用双Y轴" },
          datasets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                data: { type: "array", items: { type: "number" } },
                color: { type: "string", description: "red/green/blue/orange/purple/yellow/cyan/pink/teal/indigo/amber/lime/rose/slate 或 #rrggbb" },
                fill: { type: "boolean" },
                dashed: { type: "boolean" },
                showPoints: { type: "boolean" },
                yAxisIndex: { type: "integer", description: "0=左轴/1=右轴" },
                chartType: { type: "string", enum: ["line", "bar", "area", "scatter"] }
              },
              required: ["label", "data"]
            }
          },
          horizontalLines: { type: "array", items: { type: "object", properties: { value: { type: "number" }, color: { type: "string" }, label: { type: "string" }, dashed: { type: "boolean" } }, required: ["value"] } },
          horizontalBands: { type: "array", items: { type: "object", properties: { yMin: { type: "number" }, yMax: { type: "number" }, color: { type: "string" }, label: { type: "string" } }, required: ["yMin", "yMax"] } },
          verticalLines: { type: "array", items: { type: "object", properties: { value: { type: "string" }, color: { type: "string" }, label: { type: "string" }, dashed: { type: "boolean" } }, required: ["value"] } },
          trendLines: { type: "array", items: { type: "object", properties: { x1: { type: "string" }, y1: { type: "number" }, x2: { type: "string" }, y2: { type: "number" }, color: { type: "string" }, label: { type: "string" }, dashed: { type: "boolean" } }, required: ["x1", "y1", "x2", "y2"] } },
          pointMarkers: { type: "array", items: { type: "object", properties: { x: { type: "string" }, y: { type: "number" }, color: { type: "string" }, label: { type: "string" } }, required: ["x", "y"] } }
        },
        required: ["title", "chartType", "labels", "datasets"]
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "execute_javascript",
      description: "JS数学引擎：执行任意JavaScript代码；需要返回计算结果时使用return。支持复利、XIRR、蒙特卡洛、情景模拟、组合优化及其他探索性计算。不得重建任何已禁用的金融派生指标。结果来源标记为LLM计算。",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "任意JS代码；需要返回计算结果时使用return" },
          reasoning: { type: "string", description: "代码目的说明" }
        },
        required: ["code", "reasoning"]
      }
    }
  });

  // ── E. 交易流水 ──
  tools.push({
    type: "function",
    function: {
      name: "get_fund_transaction_history",
      description: "查看某只基金的完整历史交易流水(买入/卖出/分红)。持仓摘要不含此明细，需主动调用。",
      parameters: {
        type: "object",
        properties: { fundCode: { type: "string", description: "6位数基金代码" } },
        required: ["fundCode"]
      }
    }
  });

  // ── F. 宏观与估值 ──
  tools.push({
    type: "function",
    function: {
      name: "get_index_valuation",
      description: "获取指数PE(TTM)/PB/ROE/股息率当前值及历史分位，含蛋卷评估标签。最多8个指数。PE为负→改用PB。",
      parameters: {
        type: "object",
        properties: { codes: { type: "string", description: "指数代码逗号分隔:000300(沪深300)/000016(上证50)/000905(中证500)/399006(创业板指)/000688(科创50)/000922(中证红利)/000852(中证1000)" } },
        required: []
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_cross_asset_data",
      description: "获取国内跨资产(汇率/铜/油/黄金/期货)。隔夜外盘已在上下文中注入,直接读取。F4打分前必须调用。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_bond_market_data",
      description: "读取中债（中央国债登记结算有限责任公司）公开收益率曲线，按同日同期限计算 AAA 中短期票据/商业银行普通债相对国债的到期收益率信用利差；单位 bp，返回评级、期限、原始收益率、观测时点和来源；仅在同时取得前一有效交易日同期限记录时返回 deltaBps/收窄或走阔方向。缺行、陈旧、方向前日缺失或来源不可用时必须报告 DATA_GAP，不得使用债券指数涨跌幅替代。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "get_macro_data",
    description: "获取宏观数据采集状态与CPI/PMI补充。M2、社融、LPR优先读取系统注入的预计算量化快照；缺失时必须报告DATA_GAP，不得改用搜索数字或自行计算。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  });

  // ── G. 风险指标 ──
  tools.push({
    type: "function",
    function: {
      name: "get_fund_risk_metrics",
      description: "使用显式兼容基准计算日期对齐收益率上的 Beta/Alpha/下行风险/跟踪误差/Sharpe，并计算峰谷回撤与恢复日。当前来源只支持 CN 价格指数或 ETF 价格基准；缺合同、样本不足或来源不支持时返回 MISSING。",
      parameters: {
        type: "object",
          properties: {
            fundCode: { type: "string", description: "基金6位数代码" },
            benchmark: {
              type: "object",
              description: "显式基准合同；四个字段缺一不可，且市场/币种必须与应用保存的可信基金元数据兼容。模型不得自行提供或猜测基金元数据。",
              properties: {
                code: { type: "string", description: "基准代码，例如 sh000300" },
                market: { type: "string", description: "基准市场，例如 CN/US/GLOBAL" },
                currency: { type: "string", description: "基准计价币种，例如 CNY/USD/HKD" },
                priceType: { type: "string", enum: ["PRICE_INDEX", "TOTAL_RETURN_INDEX", "NAV", "ETF_PRICE"], description: "基准价格口径" }
              },
              required: ["code", "market", "currency", "priceType"]
            }
          },
        required: ["fundCode"]
      }
    }
  });

  // ── H. 打分存储 ──
  tools.push({
    type: "function",
    function: {
      name: "get_recent_scores",
      description: "查询最近N个交易日的市场复核决策摘要（风险许可、7/20日情景、入场计划、变化原因、关键反证与缺口），用于人工复盘与检查历史假设；完整来源与账户审计信息不默认注入，不用于动量修正或滞回锁定。跨对话共享。",
      parameters: {
        type: "object",
        properties: { days: { type: "number", description: "查询最近几天，默认10天" } },
        required: []
      }
    }
  });

  tools.push({
    type: "function",
    function: {
      name: "store_scoring_snapshot",
      description: "生成市场复核快照待持久化记录。必须标明盘中预警或收盘正式复核、与上次正式许可的比较、7/20交易日情景、数据时间、反证、缺口与操作触发条件；系统会自动保存并生成精简决策摘要供历史注入，完整审计信息仅供追溯；不使用F1-F4总分。",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "市场复核日期 ISO，如 2026-08-02" },
          reviewType: { type: "string", enum: ["INTRADAY_ALERT", "CLOSE_OFFICIAL"], description: "盘中预警不得提高上次正式许可；仅收盘正式复核可提高风险预算" },
          evidenceMode: { type: "string", enum: ["READY_BACKED", "DATA_GAP"], description: "READY_BACKED=所有关键依赖可用；DATA_GAP=保留真实盲区并保存为降级复核尝试，不得伪称正式许可" },
          previousPermission: { type: "string", enum: ["NONE", "BLOCK", "DEFENSIVE", "NEUTRAL", "OPPORTUNISTIC", "TREND_ALLOWED"], description: "最近一次收盘正式许可；首条记录传 NONE" },
          permissionChanged: { type: "boolean", description: "本次许可是否不同于最近一次收盘正式许可" },
          changeReason: { type: "string", description: "许可变化或维持的关键事实；不得填写空泛情绪" },
          evidenceRefs: { type: "array", minItems: 1, items: { type: "string" }, description: "本轮实际依赖的读取类工具 call.id 列表；若存在数据边界，保留真实状态并在快照中记录 DATA_GAP，不得伪造 READY" },
          marketAssessment: {
            type: "object",
            description: "市场风险许可快照。保存可追溯证据与操作边界，不使用F1-F4总分。",
            properties: {
              permission: { type: "string", enum: ["BLOCK", "DEFENSIVE", "NEUTRAL", "OPPORTUNISTIC", "TREND_ALLOWED"] },
              equityCeilingPct: { type: "number", minimum: 0, maximum: 12, description: "权益/含权风险资产合计上限，最大12" },
              currentEquityPct: { type: "number", description: "当前权益/含权风险资产占比；无法确认时省略" },
              allowNewRisk: { type: "boolean" },
              dataAsOf: { type: "string", description: "证据所覆盖的最新日期/时间" },
              outlook7d: {
                type: "object",
                description: "未来7个交易日的可证伪情景，不是收益保证",
                properties: {
                  scenario: { type: "string", enum: ["RISK_ON", "RANGE", "RISK_OFF"] },
                  confidence: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
                  rationale: { type: "string", description: "当日证据支持的判断" },
                  invalidation: { type: "string", description: "该情景失效的可观察条件" }
                },
                required: ["scenario", "confidence", "rationale", "invalidation"]
              },
              outlook20d: {
                type: "object",
                description: "未来20个交易日的可证伪情景，不是收益保证",
                properties: {
                  scenario: { type: "string", enum: ["RISK_ON", "RANGE", "RISK_OFF"] },
                  confidence: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
                  rationale: { type: "string", description: "当日证据支持的判断" },
                  invalidation: { type: "string", description: "该情景失效的可观察条件" }
                },
                required: ["scenario", "confidence", "rationale", "invalidation"]
              },
              evidence: { type: "string", description: "支持该许可的关键可追溯证据" },
              counterEvidence: { type: "string", description: "反证或不确定性" },
              dataGaps: { type: "string", description: "缺失、滞后或质量限制" },
              recommendedPace: { type: "string", description: "总量与分批节奏；不操作时写新增风险=0" },
              changeTriggers: { type: "string", description: "改变许可或操作的可观察触发条件" },
              entryPlaybook: {
                type: "object",
                description: "未来入场剧本。即使当前不买或减仓，也必须给出重新介入/等待条件，不能只写观望。",
                properties: {
                  posture: { type: "string", enum: ["ACT_NOW", "WAIT_FOR_TRIGGER", "NO_CHASE", "RISK_REDUCE"] },
                  rationale: { type: "string", description: "当前立刻行动或等待的理由" },
                  noChaseRule: { type: "string", description: "行情强但高位时的禁止追高规则；非高位也写明不追涨约束" },
                  nextReviewTrigger: { type: "string", description: "下次必须复核的可观察市场条件" },
                  plans: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "object",
                      properties: {
                        target: { type: "string", description: "市场、行业或风格方向；具体基金必须另写待办/备忘录" },
                        targetType: { type: "string", enum: ["MARKET"] },
                        action: { type: "string", enum: ["BUY", "ADD", "REENTER", "WAIT", "REDUCE", "SELL", "NO_CHASE"] },
                        entryWindow: { type: "string", description: "明确净值/价格/估值/回撤窗口；无当前买点时写未来窗口" },
                        trigger: { type: "string", description: "进入窗口后仍须满足的可观察确认条件" },
                        amountPlan: { type: "string", description: "金额与分批节奏；等待时明确新增风险为0及未来分批方案" },
                        invalidation: { type: "string", description: "该入场计划失效或暂停的条件" },
                        expiry: { type: "string", description: "该计划何时过期或必须重新评估" }
                      },
                      required: ["target", "targetType", "action", "entryWindow", "trigger", "amountPlan", "invalidation", "expiry"]
                    }
                  }
                },
                required: ["posture", "rationale", "noChaseRule", "nextReviewTrigger", "plans"]
              },
              evidenceSources: {
                type: "array",
                description: "每条被引用证据的来源清单；行情工具、估值、新闻和人工数据都要记录来源与数据时点",
                items: {
                  type: "object",
                  properties: {
                    source: { type: "string", description: "数据或新闻来源名称" },
                    asOf: { type: "string", description: "该来源的数据时间或发布时间" },
                    url: { type: "string", description: "原始链接；行情工具无URL时传空字符串" },
                    role: { type: "string", enum: ["SUPPORT", "COUNTER", "CONTEXT"] }
                  },
                  required: ["source", "asOf", "url", "role"]
                }
              }
            },
            required: ["permission", "equityCeilingPct", "allowNewRisk", "dataAsOf", "outlook7d", "outlook20d", "evidence", "counterEvidence", "dataGaps", "recommendedPace", "changeTriggers", "entryPlaybook", "evidenceSources"]
          },
          totalValue: { type: "number", description: "当日全盘总市值(元),从状态注入中取" },
          totalProfit: { type: "number", description: "当日累计盈亏(元)" },
          overallXirr: { type: "number", description: "当日年化XIRR(小数,如0.08=8%)" },
          verdict: { type: "string", description: "可选的当轮人工复盘备注；不用于滞回或自动交易。" }
        },
        required: ["date", "reviewType", "previousPermission", "permissionChanged", "changeReason", "evidenceRefs", "marketAssessment"]
      }
    }
  });

  // ── I. 深度微观结构探测器 ──
  tools.push({
    type: "function",
    function: {
      name: "get_market_microstructure",
      description: "按需获取A股盘中微观结构线索（GC001/GC007交易所回购代理、期指基差）。交易所回购代理不得等同银行间DR利率；数据来源、合约或时间不完整时只能报告缺口，不能单独触发熔断、自动减仓或改变市场风险许可。",
      parameters: {
        type: "object",
        properties: {},
        required: []
      }
    }
  });

  // ── J. Archive V2 历史只读查询 ──
  tools.push({
    type: "function",
    function: {
      name: "get_archive_market_history",
      description: "按需读取当前用户的 Archive V2 官方历史记录。仅返回 OFFICIAL_READY、POST_CLOSE、COMPLETE 且在 asOf 前已发布并可用的活动版本；DEGRADED、SUPERSEDED、VOIDED、LEGACY 记录只计入排除摘要，不进入数值结果。MAIN_FUND_FLOW 可提供 f135、f136、f137、f138、f139、f140 六个东方财富原始金额与两个净流向方向作为上下文；原始单位待核验，仅作带盲区的上下文，不用于 VR、评分、交易动作、单因子许可或精确交易金额。",
      parameters: {
        type: "object",
        properties: {
          domain: {
            type: "string",
            enum: ["TURNOVER", "INDEX_DAILY", "MARKET_BREADTH", "MAIN_FUND_FLOW"],
            description: "归档历史域。"
          },
          startDay: { type: "string", description: "开始日期，格式 YYYY-MM-DD。" },
          endDay: { type: "string", description: "结束日期，格式 YYYY-MM-DD。" },
          asOf: { type: "string", description: "证据可见时间上限，必须是 ISO timestamp。" },
          limit: { type: "integer", minimum: 1, maximum: 60, description: "最多返回的可用记录数，范围 1-60。" }
        },
        required: ["domain", "startDay", "endDay", "asOf", "limit"]
      }
    }
  });

  return tools;
};
