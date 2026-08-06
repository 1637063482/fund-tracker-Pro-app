import { describe, expect, it } from 'vitest';

import { buildNewsEvidencePacket } from '../utils/ai/news-evidence';

describe('news evidence contract', () => {
  it('allows a timely primary source to support an event on its own', () => {
    const packet = buildNewsEvidencePacket([{
      title: '货币政策公告',
      content: '公开市场操作调整。',
      url: 'https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/0000000/index.html',
      time: '2026-08-02T09:00:00+08:00',
      source: '人民银行',
      eventCluster: 'liquidity-policy-20260802',
    }], 'macro', '2026-08-02T10:00:00+08:00');

    expect(packet.items[0]).toMatchObject({ sourceTier: 'primary', evidenceEligible: true });
    expect(packet.actionableClusters).toEqual(['liquidity-policy-20260802']);
  });

  it('requires two independent professional domains for the same event', () => {
    const packet = buildNewsEvidencePacket([
      {
        title: '政策事件解读A', content: '影响流动性。', url: 'https://www.caixin.com/2026-08-02/a.html',
        time: '2026-08-02T09:00:00+08:00', source: '财新', eventCluster: 'policy-event',
      },
      {
        title: '政策事件解读B', content: '影响流动性。', url: 'https://www.yicai.com/news/000000.html',
        time: '2026-08-02T09:05:00+08:00', source: '第一财经', eventCluster: 'policy-event',
      },
    ], 'macro', '2026-08-02T10:00:00+08:00');

    expect(packet.items.every(item => item.sourceTier === 'professional')).toBe(true);
    expect(packet.items.every(item => item.evidenceEligible)).toBe(true);
    expect(packet.actionableClusters).toEqual(['policy-event']);
  });

  it('keeps aggregation and missing provenance as context only', () => {
    const packet = buildNewsEvidencePacket([{
      title: '市场传闻', content: '没有原始链接。', source: '聚合站', time: '', eventCluster: 'rumor',
    }], 'market', '2026-08-02T10:00:00+08:00');

    expect(packet.items[0]).toMatchObject({ sourceTier: 'context', evidenceEligible: false });
    expect(packet.items[0].dataGaps).toContain('missing_url');
    expect(packet.items[0].dataGaps).toContain('missing_publication_time');
    expect(packet.actionableClusters).toEqual([]);
  });
});
