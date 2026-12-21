import { afterEach, describe, expect, it } from 'vitest';
import { createDemoScene } from '../src/core/demo';
import type { SyncMessage } from '../src/core/types';
import { WindowSyncChannel } from '../src/sync/windowSync';

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  name: string;
  onmessage: ((ev: MessageEvent<SyncMessage>) => void) | null = null;

  constructor(name: string) {
    this.name = name;
    let set = FakeBroadcastChannel.channels.get(name);
    if (!set) {
      set = new Set();
      FakeBroadcastChannel.channels.set(name, set);
    }
    set.add(this);
  }

  postMessage(data: SyncMessage): void {
    const peers = FakeBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && peer.onmessage) {
        peer.onmessage({ data } as MessageEvent<SyncMessage>);
      }
    }
  }

  close(): void {
    FakeBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

describe('WindowSyncChannel protocol (crosshair & live draft strokes)', () => {
  const origBC = globalThis.BroadcastChannel;

  afterEach(() => {
    FakeBroadcastChannel.channels.clear();
    globalThis.BroadcastChannel = origBC;
  });

  it('delivers ACTIVE_DRAG_LIGHTS, DRAFT_STROKE_UPDATE, and FULL_STATE between Editor and Display', () => {
    globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel;

    const editorChan = new WindowSyncChannel('test-channel');
    const displayChan = new WindowSyncChannel('test-channel');
    const received: SyncMessage[] = [];
    displayChan.onMessage((msg) => received.push(msg));

    const scene = createDemoScene();
    editorChan.sendFullState(scene, [], {
      syncViewport: false,
      viewport: null,
      showDragCrosshair: true,
    });
    editorChan.sendActiveDragLights(['light-torch']);
    editorChan.sendActiveDragLights([]);
    editorChan.sendDraftStrokeUpdate({
      id: 'draft',
      color: '#ef4444',
      width: 6,
      points: [
        { x: 250, y: 310 },
        { x: 290, y: 340 },
      ],
    });
    editorChan.sendDraftStrokeUpdate(null);

    expect(received.map((m) => m.type)).toEqual([
      'FULL_STATE',
      'ACTIVE_DRAG_LIGHTS',
      'ACTIVE_DRAG_LIGHTS',
      'DRAFT_STROKE_UPDATE',
      'DRAFT_STROKE_UPDATE',
    ]);

    expect(received[1]).toEqual({ type: 'ACTIVE_DRAG_LIGHTS', lightIds: ['light-torch'] });
    expect(received[2]).toEqual({ type: 'ACTIVE_DRAG_LIGHTS', lightIds: [] });
    expect(received[3]).toMatchObject({
      type: 'DRAFT_STROKE_UPDATE',
      stroke: { color: '#ef4444', width: 6 },
    });
    expect(received[4]).toEqual({ type: 'DRAFT_STROKE_UPDATE', stroke: null });

    editorChan.close();
    displayChan.close();
  });
});
