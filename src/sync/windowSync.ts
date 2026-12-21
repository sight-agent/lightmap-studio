import type {
  DisplaySyncSettings,
  DrawingStroke,
  SceneData,
  SyncImagePayload,
  SyncMessage,
} from '../core/types';

export const SYNC_CHANNEL_NAME = 'lightmap-studio-sync-v1';

export class WindowSyncChannel {
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<(msg: SyncMessage) => void>();

  constructor(channelName = SYNC_CHANNEL_NAME) {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(channelName);
      this.channel.onmessage = (event: MessageEvent<SyncMessage>) => {
        if (!event.data || typeof event.data !== 'object') return;
        for (const listener of this.listeners) {
          listener(event.data);
        }
      };
    }
  }

  isSupported(): boolean {
    return this.channel !== null;
  }

  onMessage(listener: (msg: SyncMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  send(msg: SyncMessage): void {
    this.channel?.postMessage(msg);
  }

  sendFullState(
    scene: SceneData,
    imageBlobs: SyncImagePayload[],
    displaySync: DisplaySyncSettings
  ): void {
    this.send({
      type: 'FULL_STATE',
      scene,
      imageBlobs,
      displaySync,
    });
  }

  sendImagesUpdate(scene: SceneData, imageBlobs: SyncImagePayload[]): void {
    this.send({
      type: 'IMAGES_UPDATE',
      scene,
      imageBlobs,
    });
  }

  sendSceneUpdate(scene: SceneData): void {
    this.send({
      type: 'SCENE_UPDATE',
      scene,
    });
  }

  sendViewportUpdate(displaySync: DisplaySyncSettings): void {
    this.send({
      type: 'VIEWPORT_UPDATE',
      displaySync,
    });
  }

  sendActiveDragLights(lightIds: string[]): void {
    this.send({
      type: 'ACTIVE_DRAG_LIGHTS',
      lightIds,
    });
  }

  sendDraftStrokeUpdate(stroke: DrawingStroke | null): void {
    this.send({
      type: 'DRAFT_STROKE_UPDATE',
      stroke,
    });
  }

  sendFitDisplay(): void {
    this.send({ type: 'FIT_DISPLAY' });
  }

  close(): void {
    this.listeners.clear();
    this.channel?.close();
    this.channel = null;
  }
}
