import { describe, expect, it } from 'vitest';
import {
  DEMO_HEIGHT,
  DEMO_WIDTH,
  generateDemoAnimatedGifBytes,
} from '../src/core/demo';

describe('demo animated GIF generator', () => {
  it('generates a valid multi-frame GIF89a binary with NETSCAPE2.0 looping', () => {
    const bytes = generateDemoAnimatedGifBytes();

    // Header must be "GIF89a"
    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe('GIF89a');

    // Logical screen dimensions match DEMO_WIDTH x DEMO_HEIGHT (little-endian)
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    expect(width).toBe(DEMO_WIDTH);
    expect(height).toBe(DEMO_HEIGHT);

    // Contains NETSCAPE2.0 loop extension
    const ascii = String.fromCharCode(...bytes.slice(0, 100));
    expect(ascii).toContain('NETSCAPE2.0');

    // Count Graphic Control Extensions (0x21 0xF9 0x04) -> must have multiple frames
    let gceCount = 0;
    for (let i = 0; i < bytes.length - 2; i++) {
      if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) {
        gceCount++;
      }
    }
    expect(gceCount).toBe(6);

    // Must end with GIF trailer byte 0x3B
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });
});
