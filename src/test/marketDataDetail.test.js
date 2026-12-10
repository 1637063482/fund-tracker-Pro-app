import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  buildMarketDetailData,
  expandMarketArchiveRecords,
  normalizeIntradayPoints,
  normalizeKlineRows,
} from '../components/DataArchive/marketDetail';
import { MarketDataDetail } from '../components/DataArchive/MarketDataDetail';

describe('market data detail model', () => {
  it('将指数行情拆成独立记录并排除行情界面状态', () => {
    const records = expandMarketArchiveRecords([
      {
        recordId: 'market-1',
        kind: 'market',
        data: { assets: [{ code: 'sh000001', name: '上证指数' }, { code: 'sz399001', name: '深证成指' }] },
      },
      { recordId: 'ui-1', kind: 'market-ui-state', data: { assets: [] } },
    ]);

    expect(records.map(record => record.recordId)).toEqual(['market-index-sh000001-current', 'market-index-sz399001-current']);
    expect(records.every(record => record.kind === 'market-index')).toBe(true);
    expect(records[0].data.assets).toHaveLength(1);
  });

  it('按单个指数的实际状态统计可用与缺失，不把整体降级状态复制给每个指数', () => {
    const records = expandMarketArchiveRecords([{
      recordId: 'archive-market-1',
      kind: 'archive-market',
      status: 'DEGRADED',
      data: {
        assets: [
          { marketCode: 'sh000001', name: '上证指数', status: 'READY', price: 3809.66 },
          { marketCode: 'sz399001', name: '深证成指', status: 'MISSING', price: null },
        ],
      },
    }]);

    expect(records.map(record => record.status)).toEqual(['READY', 'MISSING']);
  });

  it('把同一指数的分时和日周月K线合并到一个归档记录', () => {
    const records = expandMarketArchiveRecords([{
      recordId: 'quant-market-1',
      kind: 'quant-market',
      capturedAt: '2026-08-03T08:00:00.000Z',
      data: {
        assets: [{ code: 'sh000001', name: '上证指数', price: 3809.66 }],
        intraday: [{ code: 'sh000001', points: [{ time: '09:30', price: 3809.66 }] }],
        klines: {
          day: [{ code: 'sh000001', rows: [['2026-08-01', '3800', '3810', '3820', '3790', '123']] }],
          week: [{ code: 'sh000001', rows: [['2026-07-27', '3790', '3810', '3820', '3770', '456']] }],
          month: [{ code: 'sh000001', rows: [['2026-07-01', '3700', '3810', '3850', '3650', '789']] }],
        },
      },
    }]);

    expect(records).toHaveLength(1);
    expect(records[0].kind).toBe('market-index');
    expect(records[0].data.intraday).toHaveLength(1);
    expect(records[0].data.klines.day).toHaveLength(1);
    expect(records[0].data.klines.week).toHaveLength(1);
    expect(records[0].data.klines.month).toHaveLength(1);
  });

  it('支持北证50等新增归档指数的交易所代码和中文名称', () => {
    const records = expandMarketArchiveRecords([{
      recordId: 'quant-market-bse',
      kind: 'quant-market',
      data: {
        assets: [{ marketCode: 'bj899050', code: '899050', cur: 1000, pct: 1.2 }],
        intraday: [{ code: 'bj899050', points: [{ time: '09:30', price: 1000 }] }],
      },
    }]);

    expect(records[0]).toMatchObject({
      recordId: 'market-index-bj899050-current',
      meta: { code: 'bj899050' },
    });
    expect(buildMarketDetailData([records[0]]).indices[0]).toMatchObject({ code: 'bj899050', name: '北证50' });
  });

  it('保留完整的一分钟分时点用于绘图和查看', () => {
    expect(normalizeIntradayPoints({
      points: ['0930 3809.66', '0931 3810.12', '0932 3808.90'],
    })).toEqual([
      { time: '09:30', price: 3809.66 },
      { time: '09:31', price: 3810.12 },
      { time: '09:32', price: 3808.9 },
    ]);
  });

  it('将腾讯K线数组转换成中文详情需要的OHLC行', () => {
    expect(normalizeKlineRows({
      rows: [['2026-08-01', '3800', '3810', '3820', '3790', '123456']],
    })).toEqual([{
      date: '2026-08-01', open: 3800, close: 3810, high: 3820, low: 3790, volume: 123456,
    }]);
  });

  it('汇总市场详情所需的数据域且不生成英文展示标题', () => {
    const result = buildMarketDetailData([
      {
        kind: 'quant-market',
        capturedAt: '2026-08-03T07:00:00.000Z',
        asOf: '2026-08-03T07:00:00.000Z',
        data: {
          assets: [{ code: '000001', name: '上证指数', price: 3809.66, change: -22.6, percent: -0.0059 }],
          todayTurnoverYi: 19868.79,
          upCount: 3912,
          downCount: 1299,
        },
      },
      {
        kind: 'worker-intraday',
        capturedAt: '2026-08-03T07:00:00.000Z',
        data: { code: 'sh000001', points: ['0930 3809.66'] },
      },
      {
        kind: 'worker-kline-day',
        capturedAt: '2026-08-03T07:00:00.000Z',
        data: { code: 'sh000001', period: 'day', rows: [['2026-08-01', '3800', '3810', '3820', '3790', '123456']] },
      },
      {
        kind: 'quant-main-fund-flow',
        capturedAt: '2026-08-03T07:00:00.000Z',
        data: { mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW' },
      },
    ]);

    expect(result.indices[0]).toMatchObject({ name: '上证指数', price: 3809.66 });
    expect(result.intraday[0].points).toEqual([{ time: '09:30', price: 3809.66 }]);
    expect(result.kline.day[0].close).toBe(3810);
    expect(result.mainFundFlow.fields).toMatchObject({ mainNetDirection: 'INFLOW' });
    expect(result.breadth).toMatchObject({ upCount: 3912, downCount: 1299 });
    expect(result.sectionTitles).toEqual(['大盘指数', '分时走势', '日K线', '周K线', '月K线', '成交额与VR', '上证指数主力资金流（东方财富口径）', '行业资金流', '宏观数据', '涨跌家数与市场宽度']);
    expect(result.sectionTitles).not.toContain('Market Data');
  });

  it('宏观指标缺失时仍显示固定指标行和占位符', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'worker-macro',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: { cpiYoY: 1, cpiYoYReportDate: '2026-06-01', pmi: 49.2, pmiReportDate: '2026-07-01' },
    }] }));

    expect(screen.getByText('CPI同比（%）')).toBeInTheDocument();
    expect(screen.getByText('制造业PMI')).toBeInTheDocument();
    expect(screen.getByText('M2余额（万亿元）')).toBeInTheDocument();
    expect(screen.getByText('社融存量（万亿元）')).toBeInTheDocument();
    expect(screen.getByText('1年期LPR（%）')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText(/缺失数据：/)).toBeInTheDocument();
  });

  it('将市场宽度从六个涨跌家数卡片中独立出来，避免撑高全部卡片', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-breadth',
      capturedAt: '2026-08-04T07:00:00.000Z',
      data: {
        upCount: 3782,
        downCount: 1748,
        flatCount: 140,
        limitUpCount: 140,
        limitDownCount: 1,
        totalCount: 5670,
        breadthStatus: '上涨占优',
        breadthRatio: 0.3587,
        upRatio: 0.667,
        downRatio: 0.3083,
      },
    }] }));

    expect(screen.getByTestId('breadth-metrics').children).toHaveLength(6);
    expect(screen.getByTestId('breadth-summary')).toHaveTextContent('市场宽度');
    expect(screen.getByTestId('breadth-summary')).toHaveTextContent('上涨占优');
  });

  it('默认折叠每个指数和ETF的分时及日周月K线时间价格表', () => {
    const series = (code, name) => ({
      code,
      name,
      points: [{ time: '09:30', price: 100 }, { time: '09:31', price: 101 }],
    });
    const kline = (code, name) => ({
      code,
      name,
      rows: [['2026-08-03', 100, 101, 102, 99, 1000]],
    });

    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-market',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: {
        assets: [
          { code: 'sh000001', name: '上证指数', price: 101 },
          { code: 'sh511260', name: '10年期国债ETF', price: 101 },
        ],
        intraday: [series('sh000001', '上证指数'), series('sh511260', '10年期国债ETF')],
        klines: {
          day: [kline('sh000001', '上证指数'), kline('sh511260', '10年期国债ETF')],
          week: [kline('sh000001', '上证指数'), kline('sh511260', '10年期国债ETF')],
          month: [kline('sh000001', '上证指数'), kline('sh511260', '10年期国债ETF')],
        },
      },
    }] }));

    expect(screen.getAllByRole('button', { name: /展开.*分时时间价格/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /展开.*日K线数据/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /展开.*周K线数据/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /展开.*月K线数据/ })).toHaveLength(1);
    expect(screen.queryByRole('columnheader', { name: '时间' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开上证指数分时时间价格（2条）' }).parentElement).toHaveClass('items-stretch');

    fireEvent.click(screen.getByRole('button', { name: '展开上证指数分时时间价格（2条）' }));
    expect(screen.getByRole('columnheader', { name: '时间' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起上证指数分时时间价格（2条）' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '上证指数' }));
    fireEvent.mouseDown(screen.getByRole('button', { name: '10年期国债ETF' }));
    expect(screen.getByRole('button', { name: '展开10年期国债ETF分时时间价格（2条）' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /上证指数分时时间价格/ })).not.toBeInTheDocument();
  });

  it('将行情百分数统一为正确单位并按涨跌方向着色', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-market',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: {
        assets: [
          { code: 'sh000001', name: '上证指数', cur: 3809.66, prevClose: 3832.26, change: -22.6, pct: -0.59 },
          { code: 'sz399001', name: '深证成指', cur: 12000, prevClose: 11900, change: 100, pct: 0.84 },
        ],
      },
    }] }));

    expect(screen.queryByRole('columnheader', { name: '代码' })).not.toBeInTheDocument();
    expect(screen.getByText('-0.59%')).toHaveClass('text-green-500', 'font-semibold');
    expect(screen.getByText('-22.6')).toHaveClass('text-green-500', 'font-semibold');
    fireEvent.click(screen.getByRole('button', { name: '上证指数' }));
    fireEvent.mouseDown(screen.getByRole('button', { name: '深证成指' }));
    expect(screen.getByText('+0.84%')).toHaveClass('text-red-500', 'font-semibold');
    expect(screen.getByText('+100')).toHaveClass('text-red-500', 'font-semibold');
  });

  it('将旧版无日期成交额数组按交易时间正序展示', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'archive-turnover',
      capturedAt: '2026-08-05T07:32:27.000Z',
      data: {
        todayTurnoverYi: 26596.35,
        prior5TurnoverYi: [22135.92, 19973.86],
        prior20TurnoverYi: [22135.92, 19973.86],
      },
    }] }));

    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('前2日');
    expect(rows[1]).toHaveTextContent('19,973.86');
    expect(rows[2]).toHaveTextContent('前1日');
    expect(rows[2]).toHaveTextContent('22,135.92');
    expect(rows[3]).toHaveTextContent('当日');
    expect(rows[3]).toHaveTextContent('26,596.35');
  });

  it('为分时图和K线图的左侧坐标数字预留可视空间', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-market',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: {
        assets: [{ code: 'sh000001', name: '上证指数', price: 3810 }],
        intraday: [{ code: 'sh000001', points: [{ time: '09:30', price: 3825.46 }, { time: '15:00', price: 3797.73 }] }],
        klines: {
          day: [{ code: 'sh000001', rows: [['2026-08-03', 3800, 3810, 3825.46, 3797.73, 1000]] }],
        },
      },
    }] }));

    const labels = screen.getAllByText('3,825.46');
    expect(labels.length).toBeGreaterThanOrEqual(2);
    labels.forEach(label => expect(label).toHaveAttribute('x', '70'));
  });

  it('鼠标悬停分时图和K线图时显示对应数据浮层', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-market',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: {
        assets: [{ code: 'sh000001', name: '上证指数', price: 3810 }],
        intraday: [{ code: 'sh000001', points: [{ time: '09:30', price: 3812.61 }, { time: '15:00', price: 3810 }] }],
        klines: {
          day: [{ code: 'sh000001', rows: [['2026-08-03', 3800, 3810, 3825, 3797, 123456]] }],
        },
      },
    }] }));

    const lineChart = screen.getByRole('img', { name: '数据折线图' });
    fireEvent.mouseMove(lineChart, { clientX: 100 });
    expect(screen.getByText('时间：09:30')).toBeInTheDocument();
    expect(screen.getByText('价格：3,812.61')).toBeInTheDocument();
    fireEvent.mouseLeave(lineChart);
    expect(screen.queryByText('时间：09:30')).not.toBeInTheDocument();

    const candleChart = screen.getByRole('img', { name: 'K线图' });
    fireEvent.mouseMove(candleChart, { clientX: 100 });
    expect(screen.getByText('日期：2026-08-03')).toBeInTheDocument();
    expect(screen.getByText('收盘：3,810')).toBeInTheDocument();
    fireEvent.mouseLeave(candleChart);
    expect(screen.queryByText('日期：2026-08-03')).not.toBeInTheDocument();
  });

  it('主力资金流详情展示东方财富原始金额并使用 A 股资金流颜色语义', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'quant-main-fund-flow',
      capturedAt: '2026-08-03T07:00:00.000Z',
      data: {
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        mainInflow: 150,
        mainOutflow: 100,
        mainNetInflow: 3,
        superLargeInflow: 60,
        superLargeOutflow: 40,
        superLargeNetInflow: -2,
        mainNetDirection: 'OUTFLOW',
        superLargeNetDirection: 'INFLOW',
      },
    }] }));

    expect(screen.getByText('主力流入金额').parentElement).toHaveTextContent('150');
    expect(screen.getByText('主力流出金额').parentElement).toHaveTextContent('100');
    expect(screen.getByText('主力净流入金额').parentElement).toHaveTextContent('+3');
    expect(screen.getByText('超大单净流入金额').parentElement).toHaveTextContent('-2');
    expect(screen.getByText('主力流出金额').parentElement.querySelector('.negative-text')).toBeInTheDocument();
    expect(screen.getByText('主力流入金额').parentElement.querySelector('.positive-text')).toBeInTheDocument();
    expect(screen.getByText('主力净流入金额').parentElement.querySelector('.positive-text')).toBeInTheDocument();
    expect(screen.getByText('超大单净流入金额').parentElement.querySelector('.negative-text')).toBeInTheDocument();
    expect(screen.getByText('主力净流向方向').parentElement).toHaveTextContent('OUTFLOW');
    expect(screen.getByText(/东方财富原始金额；单位待核验/)).toBeInTheDocument();
  });

  it('主力资金流记录整体缺失时保留 MISSING 证据状态', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'archive-main-fund-flow',
      status: 'MISSING',
      missingReason: '收盘后接口未返回完整字段',
      data: null,
    }] }));

    expect(screen.getByText('主力流入金额').parentElement).toHaveTextContent('MISSING');
    expect(screen.getByText('超大单净流入金额').parentElement).toHaveTextContent('MISSING');
  });

  it('旧归档缺少 f135 时安全显示 MISSING 而不把缺失当作零', () => {
    render(React.createElement(MarketDataDetail, { records: [{
      kind: 'archive-main-fund-flow',
      status: 'READY',
      data: {
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        mainOutflow: 100,
        mainNetInflow: 3,
        superLargeInflow: 60,
        superLargeOutflow: 40,
        superLargeNetInflow: -2,
      },
    }] }));

    expect(screen.getByText('主力流入金额').parentElement).toHaveTextContent('MISSING');
    expect(screen.getByText('主力流出金额').parentElement).toHaveTextContent('100');
  });
});
