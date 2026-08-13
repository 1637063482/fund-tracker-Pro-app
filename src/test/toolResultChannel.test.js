import { describe, expect, it } from 'vitest';
import { ToolResultChannel } from '../utils/ai/tools/channel';

describe('ToolResultChannel', () => {
  it('keeps results addressable by unique call id without a lossy name index', () => {
    const channel = new ToolResultChannel();
    channel.record('gc_1', 'northbound result', [], 'get_northbound');

    expect(channel.get('gc_1')).toBe('northbound result');
    expect(channel.has('gc_1')).toBe(true);
  });
});
