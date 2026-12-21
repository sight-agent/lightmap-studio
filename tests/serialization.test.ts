import { describe, expect, it } from 'vitest';
import { createDemoScene } from '../src/core/demo';
import {
  deserializeScene,
  SceneSerializationError,
  serializeScene,
  suggestedJsonFilename,
} from '../src/core/serialization';

describe('scene serialization', () => {
  it('round-trips a full v2 scene with multi-image collage, walls, doors, and independent lights', () => {
    const demo = createDemoScene();
    demo.images.push({
      id: 'img-2',
      name: 'wing.png',
      x: 960,
      y: 20,
      width: 480,
      height: 360,
      naturalWidth: 960,
      naturalHeight: 720,
      opacity: 0.85,
      locked: true,
    });

    demo.strokes.push({
      id: 'st-1',
      color: '#ef4444',
      width: 6,
      points: [
        { x: 120.456, y: 200.123 },
        { x: 240, y: 250 },
      ],
    });

    const json = serializeScene(demo);
    const parsed = deserializeScene(json);

    expect(parsed.version).toBe(2);
    expect(parsed.images).toHaveLength(2);
    expect(parsed.strokes).toHaveLength(1);
    expect(parsed.strokes[0]).toEqual({
      id: 'st-1',
      color: '#ef4444',
      width: 6,
      points: [
        { x: 120.46, y: 200.12 },
        { x: 240, y: 250 },
      ],
    });
    expect(parsed.images[1]).toMatchObject({
      id: 'img-2',
      name: 'wing.png',
      x: 960,
      y: 20,
      width: 480,
      height: 360,
      opacity: 0.85,
      locked: true,
    });
    expect(parsed.segments).toHaveLength(demo.segments.length);
    expect(parsed.lights).toHaveLength(demo.lights.length);

    const door = parsed.segments.find((s) => s.id === 'd-main');
    expect(door?.kind).toBe('door');
    expect(door?.open).toBe(false);

    const torch = parsed.lights.find((l) => l.id === 'light-torch');
    const lantern = parsed.lights.find((l) => l.id === 'light-lantern');
    expect(torch?.gradient).toBe(true);
    expect(lantern?.gradient).toBe(false);
  });

  it('remains backwards-compatible with v1 JSON files that omit images[]', () => {
    const v1Json = JSON.stringify({
      version: 1,
      imageName: 'legacy.png',
      imageWidth: 800,
      imageHeight: 600,
      segments: [{ id: 'w1', x1: 0, y1: 0, x2: 100, y2: 0, kind: 'wall', open: false }],
      lights: [{ id: 'l1', x: 50, y: 50, radius: 120, gradient: true, enabled: true }],
    });

    const parsed = deserializeScene(v1Json);
    expect(parsed.version).toBe(2);
    expect(parsed.images).toEqual([]);
    expect(parsed.strokes).toEqual([]);
    expect(parsed.segments).toHaveLength(1);
    expect(parsed.lights).toHaveLength(1);
  });

  it('rejects malformed JSON and invalid schemas with descriptive errors', () => {
    expect(() => deserializeScene('{bad json')).toThrow(SceneSerializationError);
    expect(() => deserializeScene('[]')).toThrow(SceneSerializationError);
    expect(() => deserializeScene(JSON.stringify({ version: 99, segments: [], lights: [] }))).toThrow(
      SceneSerializationError
    );
    expect(() => deserializeScene(JSON.stringify({ segments: 'nope', lights: [] }))).toThrow(
      SceneSerializationError
    );
    expect(() =>
      deserializeScene(
        JSON.stringify({
          images: [{ id: 'i1', name: 'bad', x: 0, y: 0, width: -10, height: 100 }],
          segments: [],
          lights: [],
        })
      )
    ).toThrow(SceneSerializationError);
    expect(() =>
      deserializeScene(
        JSON.stringify({
          segments: [{ id: 's1', x1: 0, y1: 0, x2: 10, y2: 10, kind: 'laser' }],
          lights: [],
        })
      )
    ).toThrow(SceneSerializationError);
    expect(() =>
      deserializeScene(
        JSON.stringify({
          segments: [],
          lights: [{ id: 'l1', x: 10, y: 10, radius: -50 }],
        })
      )
    ).toThrow(SceneSerializationError);
    expect(() =>
      deserializeScene(
        JSON.stringify({
          segments: [],
          lights: [],
          strokes: [{ id: 'st1', color: '#ef4444', width: 4, points: [] }],
        })
      )
    ).toThrow(SceneSerializationError);
  });

  it('computes clean suggested filenames including multi-image labels', () => {
    expect(suggestedJsonFilename('tavern.gif')).toBe('tavern.light.json');
    expect(suggestedJsonFilename('dungeon.v2.png')).toBe('dungeon.v2.light.json');
    expect(suggestedJsonFilename('base.png (+3)')).toBe('base.light.json');
    expect(suggestedJsonFilename(null)).toBe('map.light.json');
  });
});
