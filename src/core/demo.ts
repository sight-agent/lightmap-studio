import type { SceneData } from './types';

export const DEMO_WIDTH = 960;
export const DEMO_HEIGHT = 640;

/**
 * Palette (16 colors) for the procedural animated dungeon GIF map:
 *  0: Deep void/outer stone (#141821)
 *  1: Stone wall block      (#2b3242)
 *  2: Stone wall highlight  (#3d475e)
 *  3: Dungeon floor dark    (#363b47)
 *  4: Dungeon floor light   (#454c5c)
 *  5: Floor grout/grid      (#252932)
 *  6: Wood floor / table    (#6e4b30)
 *  7: Wood highlight        (#8a613f)
 *  8: Carpet deep red       (#7c2630)
 *  9: Carpet gold trim      (#c99d45)
 * 10: Water deep blue       (#194a7a)
 * 11: Water mid cyan        (#2474b5)
 * 12: Water bright shimmer  (#57c4e5)
 * 13: Rune glow dim         (#5b3a99)
 * 14: Rune glow bright      (#b57cff)
 * 15: Torch/ember warm      (#ff9d42)
 */
const PALETTE: readonly [number, number, number][] = [
  [20, 24, 33],
  [43, 50, 66],
  [61, 71, 94],
  [54, 59, 71],
  [69, 76, 92],
  [37, 41, 50],
  [110, 75, 48],
  [138, 97, 63],
  [124, 38, 48],
  [201, 157, 69],
  [25, 74, 122],
  [36, 116, 181],
  [87, 196, 229],
  [91, 58, 153],
  [181, 124, 255],
  [255, 157, 66],
];

/**
 * Returns the demo scene aligned precisely to the generated animated dungeon GIF.
 * Includes:
 * - Outer perimeter walls + interior rooms with chained segments
 * - Two interactive doors (one closed blocking light into the arcane pool room, one closed to the vault)
 * - Two independent light sources (one with smooth gradient, one with hard crisp edge)
 */
export function createDemoScene(): SceneData {
  return {
    version: 1,
    imageName: 'dungeon-demo.gif',
    imageWidth: DEMO_WIDTH,
    imageHeight: DEMO_HEIGHT,
    segments: [
      // Outer perimeter
      { id: 'w-top', x1: 60, y1: 60, x2: 900, y2: 60, kind: 'wall', open: false },
      { id: 'w-right', x1: 900, y1: 60, x2: 900, y2: 580, kind: 'wall', open: false },
      { id: 'w-bottom', x1: 900, y1: 580, x2: 60, y2: 580, kind: 'wall', open: false },
      { id: 'w-left', x1: 60, y1: 580, x2: 60, y2: 60, kind: 'wall', open: false },

      // Left Hall -> Center Corridor divider (vertical wall at x = 380 with doorway y = 260..360)
      { id: 'w-div1-a', x1: 380, y1: 60, x2: 380, y2: 260, kind: 'wall', open: false },
      { id: 'd-main', x1: 380, y1: 260, x2: 380, y2: 360, kind: 'door', open: false, label: 'Porta Sala Centrale' },
      { id: 'w-div1-b', x1: 380, y1: 360, x2: 380, y2: 580, kind: 'wall', open: false },

      // Central pillar inside the left hall (casts dramatic shadow)
      { id: 'w-pil-1', x1: 180, y1: 170, x2: 240, y2: 170, kind: 'wall', open: false },
      { id: 'w-pil-2', x1: 240, y1: 170, x2: 240, y2: 230, kind: 'wall', open: false },
      { id: 'w-pil-3', x1: 240, y1: 230, x2: 180, y2: 230, kind: 'wall', open: false },
      { id: 'w-pil-4', x1: 180, y1: 230, x2: 180, y2: 170, kind: 'wall', open: false },

      // Upper-right Arcane Pool Room divider (horizontal wall at y = 340 from x = 380..900 with door at x = 580..680)
      { id: 'w-div2-a', x1: 380, y1: 340, x2: 580, y2: 340, kind: 'wall', open: false },
      { id: 'd-vault', x1: 580, y1: 340, x2: 680, y2: 340, kind: 'door', open: false, label: 'Porta Cripta Runica' },
      { id: 'w-div2-b', x1: 680, y1: 340, x2: 900, y2: 340, kind: 'wall', open: false },

      // Angled alcove wall inside lower-right crypt
      { id: 'w-alcove-1', x1: 740, y1: 420, x2: 830, y2: 490, kind: 'wall', open: false },
    ],
    lights: [
      {
        id: 'light-torch',
        x: 270,
        y: 330,
        radius: 330,
        gradient: true,
        enabled: true,
        intensity: 1,
        label: 'Torcia Sala (Gradiente)',
      },
      {
        id: 'light-lantern',
        x: 630,
        y: 200,
        radius: 250,
        gradient: false,
        enabled: true,
        intensity: 1,
        label: 'Lanterna Piscina (Netta)',
      },
    ],
  };
}

/**
 * Generates a real, spec-compliant multi-frame animated GIF89a binary (`Uint8Array`)
 * depicting a dungeon map with shimmering animated water and pulsing arcane runes.
 */
export function generateDemoAnimatedGifBytes(): Uint8Array {
  const width = DEMO_WIDTH;
  const height = DEMO_HEIGHT;
  const frameCount = 6;
  const frameDelayCs = 18; // 180ms per frame

  const chunks: number[] = [];

  // Header: GIF89a
  pushAscii(chunks, 'GIF89a');

  // Logical Screen Descriptor
  pushU16(chunks, width);
  pushU16(chunks, height);
  chunks.push(0x83); // Global Color Table=1, 16 colors (2^(3+1))
  chunks.push(0x00); // Background index
  chunks.push(0x00); // Pixel aspect ratio

  // Global Color Table (16 RGB triplets)
  for (const [r, g, b] of PALETTE) {
    chunks.push(r, g, b);
  }

  // NETSCAPE 2.0 Application Extension (infinite loop)
  chunks.push(0x21, 0xff, 0x0b);
  pushAscii(chunks, 'NETSCAPE2.0');
  chunks.push(0x03, 0x01, 0x00, 0x00, 0x00);

  // Build static base pixels once, then animate water & runes per frame
  const basePixels = renderBaseDungeonPixels(width, height);
  const framePixels = new Uint8Array(basePixels.length);

  for (let frame = 0; frame < frameCount; frame++) {
    framePixels.set(basePixels);
    applyFrameAnimation(framePixels, width, height, frame, frameCount);

    // Graphic Control Extension
    chunks.push(0x21, 0xf9, 0x04, 0x04);
    pushU16(chunks, frameDelayCs);
    chunks.push(0x00, 0x00);

    // Image Descriptor
    chunks.push(0x2c);
    pushU16(chunks, 0);
    pushU16(chunks, 0);
    pushU16(chunks, width);
    pushU16(chunks, height);
    chunks.push(0x00); // No local color table

    // LZW Image Data (minCodeSize = 4 for 16-color palette)
    const minCodeSize = 4;
    chunks.push(minCodeSize);
    const lzwBytes = lzwEncode(framePixels, minCodeSize);
    // Write in GIF sub-blocks of max 255 bytes
    for (let offset = 0; offset < lzwBytes.length; offset += 255) {
      const size = Math.min(255, lzwBytes.length - offset);
      chunks.push(size);
      for (let i = 0; i < size; i++) {
        chunks.push(lzwBytes[offset + i]);
      }
    }
    chunks.push(0x00); // Block terminator
  }

  // GIF Trailer
  chunks.push(0x3b);
  return new Uint8Array(chunks);
}

export function generateDemoAnimatedGifBlob(): Blob {
  const bytes = generateDemoAnimatedGifBytes();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'image/gif' });
}

function renderBaseDungeonPixels(w: number, h: number): Uint8Array {
  const px = new Uint8Array(w * h);

  const fillRect = (x0: number, y0: number, x1: number, y1: number, color: number) => {
    const sx = Math.max(0, Math.floor(x0));
    const sy = Math.max(0, Math.floor(y0));
    const ex = Math.min(w, Math.ceil(x1));
    const ey = Math.min(h, Math.ceil(y1));
    for (let y = sy; y < ey; y++) {
      const row = y * w;
      for (let x = sx; x < ex; x++) {
        px[row + x] = color;
      }
    }
  };

  // Outer void
  px.fill(0);

  // Stone dungeon interior with tiled floor
  for (let y = 60; y < 580; y++) {
    const row = y * w;
    for (let x = 60; x < 900; x++) {
      const tx = Math.floor((x - 60) / 40);
      const ty = Math.floor((y - 60) / 40);
      const onGrid = (x - 60) % 40 === 0 || (y - 60) % 40 === 0;
      if (onGrid) {
        px[row + x] = 5;
      } else {
        px[row + x] = (tx + ty) % 2 === 0 ? 3 : 4;
      }
    }
  }

  // Red royal carpet in left hall
  fillRect(110, 290, 350, 530, 8);
  fillRect(118, 298, 342, 304, 9);
  fillRect(118, 516, 342, 522, 9);
  fillRect(118, 298, 124, 522, 9);
  fillRect(336, 298, 342, 522, 9);

  // Wooden banquet table in left hall
  fillRect(160, 370, 290, 445, 6);
  fillRect(168, 378, 282, 437, 7);

  // Stone wall thickness visuals (matching segments)
  const drawWallBar = (x0: number, y0: number, x1: number, y1: number) => {
    fillRect(x0, y0, x1, y1, 1);
    fillRect(x0 + 2, y0 + 2, x1 - 2, Math.min(y1, y0 + 5), 2);
  };

  // Outer stone rim
  drawWallBar(48, 48, 912, 64);
  drawWallBar(48, 576, 912, 592);
  drawWallBar(48, 48, 64, 592);
  drawWallBar(896, 48, 912, 592);

  // Vertical divider at x=380 (gap at 260..360 for door)
  drawWallBar(374, 60, 386, 260);
  drawWallBar(374, 360, 386, 580);
  // Door threshold wood
  fillRect(376, 260, 384, 360, 6);

  // Pillar in left room
  fillRect(180, 170, 240, 230, 1);
  fillRect(186, 176, 234, 224, 2);

  // Horizontal divider at y=340 (gap at 580..680 for door)
  drawWallBar(380, 334, 580, 346);
  drawWallBar(680, 334, 900, 346);
  fillRect(580, 336, 680, 344, 6);

  // Arcane water basin border (upper right room)
  fillRect(540, 110, 820, 270, 2);
  fillRect(552, 122, 808, 258, 10);

  // Crypt altar (lower right room)
  fillRect(460, 420, 560, 510, 1);
  fillRect(470, 430, 550, 500, 13);

  return px;
}

function applyFrameAnimation(
  px: Uint8Array,
  w: number,
  _h: number,
  frame: number,
  frameCount: number
): void {
  const phase = (frame / frameCount) * Math.PI * 2;

  // 1. Shimmering animated water pool (upper-right room: x=554..806, y=124..256)
  for (let y = 124; y < 256; y++) {
    const row = y * w;
    for (let x = 554; x < 806; x++) {
      const wave =
        Math.sin(x * 0.08 + phase) + Math.cos(y * 0.1 - phase) + Math.sin((x + y) * 0.05 + phase);
      if (wave > 1.35) {
        px[row + x] = 12; // Bright shimmer
      } else if (wave > 0.2) {
        px[row + x] = 11; // Mid cyan
      } else {
        px[row + x] = 10; // Deep blue
      }
    }
  }

  // 2. Pulsing arcane rune circle in lower-right crypt (center 510, 465)
  const cx = 510;
  const cy = 465;
  const pulse = frame % 2 === 0;
  for (let y = 434; y < 496; y++) {
    const row = y * w;
    for (let x = 474; x < 546; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - 22) < 2.2 || (d < 9 && pulse)) {
        px[row + x] = frame % 3 === 0 ? 14 : 13;
      }
    }
  }

  // 3. Flickering hearth embers in left room (around 270, 330) and top-left brazier (110, 115)
  const braziers: [number, number][] = [
    [110, 115],
    [330, 115],
    [435, 115],
  ];
  for (const [bx, by] of braziers) {
    const r = 8 + (frame % 3);
    for (let y = by - 12; y <= by + 12; y++) {
      const row = y * w;
      for (let x = bx - 12; x <= bx + 12; x++) {
        const d = Math.hypot(x - bx, y - by);
        if (d <= r * 0.55) {
          px[row + x] = 15;
        } else if (d <= r) {
          px[row + x] = frame % 2 === 0 ? 9 : 15;
        }
      }
    }
  }
}

/**
 * Standard GIF LZW encoder supporting arbitrary `minCodeSize` (4 for 16 colors).
 */
function lzwEncode(indices: Uint8Array, minCodeSize: number): number[] {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const maxTableSize = 4096;

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  // Map key = (prefix << 8) | suffix -> code
  const dict = new Map<number, number>();
  const out: number[] = [];
  let bitBuffer = 0;
  let bitCount = 0;

  const emitCode = (code: number) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuffer & 0xff);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };

  const resetTable = () => {
    dict.clear();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emitCode(clearCode);

  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const suffix = indices[i];
      const key = (prefix << 8) | suffix;
      const existing = dict.get(key);
      if (existing !== undefined) {
        prefix = existing;
      } else {
        emitCode(prefix);
        if (nextCode < maxTableSize) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emitCode(clearCode);
          resetTable();
        }
        prefix = suffix;
      }
    }
    emitCode(prefix);
  }

  emitCode(eoiCode);
  if (bitCount > 0) {
    out.push(bitBuffer & 0xff);
  }

  return out;
}

function pushAscii(target: number[], text: string): void {
  for (let i = 0; i < text.length; i++) {
    target.push(text.charCodeAt(i));
  }
}

function pushU16(target: number[], value: number): void {
  target.push(value & 0xff, (value >> 8) & 0xff);
}
