import { describe, expect, it } from 'vitest';
import { ToolResultChannel } from '../utils/ai/tools/channel';

describe('ToolResultChannel', () => {
  it('keeps Gemini function results addressable by function name as well as call id', () => {
    const channel = new ToolResultChannel();
    channel.record('gc_1', 'northbound result', [], 'get_northbound');

    expect(channel.get('gc_1')).toBe('northbound result');
    expect(channel.getByName('get_northbound')).toBe('northbound result');
  });
});
