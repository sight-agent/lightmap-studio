import { describe, expect, it } from 'vitest';
import { createDemoScene } from '../src/core/demo';
import {
  deserializeScene,
  SceneSerializationError,
  serializeScene,
  suggestedJsonFilename,
} from '../src/core/serialization';

describe('scene serialization', () => {
  it('round-trips a full scene with walls, doors, and independent lights', () => {
    const demo = createDemoScene();
    const json = serializeScene(demo);
    const parsed = deserializeScene(json);

    expect(parsed.version).toBe(1);
    expect(parsed.imageName).toBe('dungeon-demo.gif');
    expect(parsed.imageWidth).toBe(960);
    expect(parsed.imageHeight).toBe(640);
    expect(parsed.segments).toHaveLength(demo.segments.length);
    expect(parsed.lights).toHaveLength(demo.lights.length);

    // Check door and light flags preserved accurately
    const door = parsed.segments.find((s) => s.id === 'd-main');
    expect(door?.kind).toBe('door');
    expect(door?.open).toBe(false);

    const torch = parsed.lights.find((l) => l.id === 'light-torch');
    const lantern = parsed.lights.find((l) => l.id === 'light-lantern');
    expect(torch?.gradient).toBe(true);
    expect(lantern?.gradient).toBe(false);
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
  });

  it('computes clean suggested filenames', () => {
    expect(suggestedJsonFilename('taverna.gif')).toBe('taverna.light.json');
    expect(suggestedJsonFilename('dungeon.v2.png')).toBe('dungeon.v2.light.json');
    expect(suggestedJsonFilename(null)).toBe('mappa.light.json');
  });
});
