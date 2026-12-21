import type { SceneData } from './types';

export const DEMO_WIDTH = 960;
export const DEMO_HEIGHT = 640;

/**
 * Palette (16 colors) for the procedural animated dungeon floorplan GIF.
 * Carefully chosen cool stone, dark slate, natural wood, muted crimson, and blue water tones
 * (deliberately avoiding any yellow/orange dots that could be confused with light sources).
 *
 *  0: Outer void               (#0e1118)
 *  1: Masonry wall core        (#1e2430)
 *  2: Masonry wall top bevel   (#343e52)
 *  3: Masonry wall mortar      (#161b24)
 *  4: Flagstone dark           (#2f3542)
 *  5: Flagstone mid            (#3a4150)
 *  6: Flagstone light          (#454d5f)
 *  7: Tile grout / seam        (#232833)
 *  8: Dark walnut wood         (#4c3525)
 *  9: Mid oak wood             (#664832)
 * 10: Wood highlight           (#7b593f)
 * 11: Muted tapestry burgundy  (#5e232c)
 * 12: Tapestry dark border     (#3e161d)
 * 13: Water deep navy          (#14385c)
 * 14: Water mid cerulean       (#1f5f94)
 * 15: Water pale ripple        (#4799c8)
 */
const PALETTE: readonly [number, number, number][] = [
  [14, 17, 24],
  [30, 36, 48],
  [52, 62, 82],
  [22, 27, 36],
  [47, 53, 66],
  [58, 65, 80],
  [69, 77, 95],
  [35, 40, 51],
  [76, 53, 37],
  [102, 72, 50],
  [123, 89, 63],
  [94, 35, 44],
  [62, 22, 29],
  [20, 56, 92],
  [31, 95, 148],
  [71, 153, 200],
];

/**
 * Returns the demo scene aligned precisely to the generated animated dungeon floorplan GIF.
 * Includes:
 * - Outer perimeter walls + interior rooms with chained segments
 * - Two interactive doors (closed by default, click to toggle open/closed)
 * - Two independent light sources (one smooth gradient, one hard crisp edge)
 */
export const DEMO_IMAGE_ID = 'demo-map';

export function createDemoScene(): SceneData {
  return {
    version: 2,
    imageName: 'dungeon-demo.gif',
    imageWidth: DEMO_WIDTH,
    imageHeight: DEMO_HEIGHT,
    images: [
      {
        id: DEMO_IMAGE_ID,
        name: 'dungeon-demo.gif',
        x: 0,
        y: 0,
        width: DEMO_WIDTH,
        height: DEMO_HEIGHT,
        naturalWidth: DEMO_WIDTH,
        naturalHeight: DEMO_HEIGHT,
        opacity: 1,
        locked: false,
      },
    ],
    segments: [
      // Outer perimeter
      { id: 'w-top', x1: 60, y1: 60, x2: 900, y2: 60, kind: 'wall', open: false },
      { id: 'w-right', x1: 900, y1: 60, x2: 900, y2: 580, kind: 'wall', open: false },
      { id: 'w-bottom', x1: 900, y1: 580, x2: 60, y2: 580, kind: 'wall', open: false },
      { id: 'w-left', x1: 60, y1: 580, x2: 60, y2: 60, kind: 'wall', open: false },

      // Left Hall -> East Wing divider (vertical wall at x = 380 with doorway y = 260..360)
      { id: 'w-div1-a', x1: 380, y1: 60, x2: 380, y2: 260, kind: 'wall', open: false },
      { id: 'd-main', x1: 380, y1: 260, x2: 380, y2: 360, kind: 'door', open: false, label: 'Hall Door' },
      { id: 'w-div1-b', x1: 380, y1: 360, x2: 380, y2: 580, kind: 'wall', open: false },

      // Carved stone pillar inside the left hall (casts crisp shadow)
      { id: 'w-pil-1', x1: 180, y1: 160, x2: 240, y2: 160, kind: 'wall', open: false },
      { id: 'w-pil-2', x1: 240, y1: 160, x2: 240, y2: 220, kind: 'wall', open: false },
      { id: 'w-pil-3', x1: 240, y1: 220, x2: 180, y2: 220, kind: 'wall', open: false },
      { id: 'w-pil-4', x1: 180, y1: 220, x2: 180, y2: 160, kind: 'wall', open: false },

      // Upper-right Fountain Room -> Lower-right Crypt divider (y = 340, doorway x = 580..680)
      { id: 'w-div2-a', x1: 380, y1: 340, x2: 580, y2: 340, kind: 'wall', open: false },
      { id: 'd-vault', x1: 580, y1: 340, x2: 680, y2: 340, kind: 'door', open: false, label: 'Crypt Door' },
      { id: 'w-div2-b', x1: 680, y1: 340, x2: 900, y2: 340, kind: 'wall', open: false },

      // Angled stone partition inside lower-right crypt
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
        label: 'Hall Light',
      },
      {
        id: 'light-lantern',
        x: 630,
        y: 200,
        radius: 260,
        gradient: false,
        enabled: true,
        intensity: 1,
        label: 'Pool Light',
      },
    ],
    strokes: [],
  };
}

/**
 * Generates a real, spec-compliant multi-frame animated GIF89a binary (`Uint8Array`)
 * depicting a clean top-down architectural dungeon floorplan with gently rippling underground water.
 */
export function generateDemoAnimatedGifBytes(): Uint8Array {
  const width = DEMO_WIDTH;
  const height = DEMO_HEIGHT;
  const frameCount = 6;
  const frameDelayCs = 20; // 200ms per frame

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

  const basePixels = renderBaseDungeonPixels(width, height);
  const framePixels = new Uint8Array(basePixels.length);

  for (let frame = 0; frame < frameCount; frame++) {
    framePixels.set(basePixels);
    applyWaterAnimation(framePixels, width, frame, frameCount);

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
    chunks.push(0x00);

    // LZW Image Data (minCodeSize = 4 for 16-color palette)
    const minCodeSize = 4;
    chunks.push(minCodeSize);
    const lzwBytes = lzwEncode(framePixels, minCodeSize);
    for (let offset = 0; offset < lzwBytes.length; offset += 255) {
      const size = Math.min(255, lzwBytes.length - offset);
      chunks.push(size);
      for (let i = 0; i < size; i++) {
        chunks.push(lzwBytes[offset + i]);
      }
    }
    chunks.push(0x00);
  }

  chunks.push(0x3b);
  return new Uint8Array(chunks);
}

export function generateDemoAnimatedGifBlob(): Blob {
  const bytes = generateDemoAnimatedGifBytes();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'image/gif' });
}

function hashTile(tx: number, ty: number): number {
  let n = (tx * 374761393 + ty * 668265263) ^ 0x5bf03635;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) % 100;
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

  const drawStrokeRect = (x0: number, y0: number, x1: number, y1: number, thickness: number, color: number) => {
    fillRect(x0, y0, x1, y0 + thickness, color);
    fillRect(x0, y1 - thickness, x1, y1, color);
    fillRect(x0, y0, x0 + thickness, y1, color);
    fillRect(x1 - thickness, y0, x1, y1, color);
  };

  // Outer void
  px.fill(0);

  // Textured flagstone dungeon floor (running-bond stone slabs)
  const tileH = 40;
  const tileW = 40;
  for (let y = 60; y < 580; y++) {
    const row = y * w;
    const ty = Math.floor((y - 60) / tileH);
    const localY = (y - 60) % tileH;
    const xShift = (ty % 2) * 20;

    for (let x = 60; x < 900; x++) {
      const shiftedX = x - 60 + xShift;
      const tx = Math.floor(shiftedX / tileW);
      const localX = shiftedX % tileW;

      if (localX === 0 || localY === 0) {
        px[row + x] = 7; // Grout line
      } else if (localX === 1 || localY === 1) {
        // Subtle top-left bevel highlight on stones
        const rnd = hashTile(tx, ty);
        px[row + x] = rnd > 55 ? 6 : 5;
      } else if (localX === tileW - 1 || localY === tileH - 1) {
        px[row + x] = 4; // Subtle bottom-right bevel shadow
      } else {
        const rnd = hashTile(tx, ty);
        // Subtle per-tile stone variation
        if (rnd < 32) px[row + x] = 4;
        else if (rnd < 78) px[row + x] = 5;
        else px[row + x] = 6;
      }
    }
  }

  // ==================== LEFT HALL: CARPET & BANQUET TABLE ====================
  // Muted burgundy tapestry rug with double dark border (no yellow!)
  fillRect(108, 290, 344, 526, 12);
  fillRect(114, 296, 338, 520, 11);
  drawStrokeRect(122, 304, 330, 512, 3, 12);

  // Wooden chairs around the banquet table
  const chairXs = [174, 214, 254];
  for (const cx of chairXs) {
    fillRect(cx, 352, cx + 22, 366, 8);
    fillRect(cx + 3, 355, cx + 19, 363, 9);
    fillRect(cx, 452, cx + 22, 466, 8);
    fillRect(cx + 3, 455, cx + 19, 463, 9);
  }

  // Banquet table (oak planks with subtle grain lines)
  fillRect(156, 370, 296, 448, 8);
  fillRect(162, 376, 290, 442, 9);
  for (let py = 388; py < 440; py += 14) {
    fillRect(162, py, 290, py + 2, 8);
    fillRect(162, py + 2, 290, py + 4, 10);
  }

  // Wooden bookshelf along top-left wall
  fillRect(76, 70, 170, 96, 8);
  fillRect(80, 74, 166, 92, 9);
  for (let bx = 94; bx < 160; bx += 16) {
    fillRect(bx, 74, bx + 2, 92, 8);
  }

  // ==================== UPPER-RIGHT ROOM: CRYSTAL WATER BASIN ====================
  // Stepped stone coping around basin
  fillRect(528, 108, 836, 280, 3);
  fillRect(534, 114, 830, 274, 2);
  fillRect(544, 124, 820, 264, 1);
  fillRect(550, 130, 814, 258, 13);

  // Decorative stone plinths along north edge of pool room (cool stone, not yellow!)
  fillRect(420, 96, 464, 140, 3);
  fillRect(424, 100, 460, 136, 2);
  fillRect(432, 108, 452, 128, 5);

  // ==================== LOWER-RIGHT ROOM: CRYPT & SARCOPHAGUS ====================
  // Raised stone dais
  fillRect(442, 404, 594, 524, 7);
  fillRect(450, 412, 586, 516, 6);
  fillRect(458, 420, 578, 508, 5);
  // Carved stone sarcophagus
  fillRect(474, 434, 562, 494, 3);
  fillRect(480, 440, 556, 488, 2);
  fillRect(490, 450, 546, 478, 4);
  fillRect(514, 454, 522, 474, 6);
  fillRect(502, 461, 534, 467, 6);

  // Angled partition wall visual in lower-right crypt (740,420 -> 830,490)
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const wx = Math.round(740 + (830 - 740) * t);
    const wy = Math.round(420 + (490 - 420) * t);
    fillRect(wx - 5, wy - 5, wx + 5, wy + 5, 1);
    fillRect(wx - 3, wy - 3, wx + 3, wy + 3, 2);
  }

  // ==================== MASONRY WALLS & DOOR THRESHOLDS ====================
  const drawWallBar = (x0: number, y0: number, x1: number, y1: number) => {
    fillRect(x0, y0, x1, y1, 3);
    fillRect(x0 + 2, y0 + 2, x1 - 2, y1 - 2, 1);
    fillRect(x0 + 3, y0 + 3, x1 - 3, Math.min(y1 - 3, y0 + 7), 2);
    // Subtle masonry joints
    if (x1 - x0 > y1 - y0) {
      for (let bx = x0 + 28; bx < x1 - 12; bx += 32) {
        fillRect(bx, y0 + 2, bx + 2, y1 - 2, 3);
      }
    } else {
      for (let by = y0 + 28; by < y1 - 12; by += 32) {
        fillRect(x0 + 2, by, x1 - 2, by + 2, 3);
      }
    }
  };

  // Outer perimeter stone walls
  drawWallBar(46, 46, 914, 66);
  drawWallBar(46, 574, 914, 594);
  drawWallBar(46, 46, 66, 594);
  drawWallBar(894, 46, 914, 594);

  // Vertical divider at x=380 (doorway at y=260..360)
  drawWallBar(373, 60, 387, 260);
  drawWallBar(373, 360, 387, 580);
  // Wooden door threshold
  fillRect(375, 260, 385, 360, 8);
  fillRect(377, 264, 383, 356, 9);

  // Carved square stone pillar in left hall (180..240, 160..220)
  fillRect(178, 158, 242, 222, 3);
  fillRect(182, 162, 238, 218, 1);
  fillRect(188, 168, 232, 212, 2);
  fillRect(196, 176, 224, 204, 1);

  // Horizontal divider at y=340 (doorway at x=580..680)
  drawWallBar(380, 333, 580, 347);
  drawWallBar(680, 333, 900, 347);
  // Wooden door threshold
  fillRect(580, 335, 680, 345, 8);
  fillRect(584, 337, 676, 343, 9);

  return px;
}

function applyWaterAnimation(
  px: Uint8Array,
  w: number,
  frame: number,
  frameCount: number
): void {
  const phase = (frame / frameCount) * Math.PI * 2;

  // Calm concentric & flowing ripples inside the crystal water basin (x=552..812, y=132..256)
  const cx = 682;
  const cy = 194;
  for (let y = 132; y < 256; y++) {
    const row = y * w;
    for (let x = 552; x < 812; x++) {
      const dist = Math.hypot((x - cx) * 0.7, y - cy);
      const ripple =
        Math.sin(dist * 0.14 - phase) +
        0.55 * Math.sin(x * 0.06 + y * 0.04 + phase);

      if (ripple > 1.05) {
        px[row + x] = 15; // Pale blue ripple crest
      } else if (ripple > 0.05) {
        px[row + x] = 14; // Mid cerulean
      } else {
        px[row + x] = 13; // Deep navy water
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
