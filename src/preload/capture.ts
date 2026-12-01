import { contextBridge, ipcRenderer } from 'electron';
import type { PcmChunk, PlayRequest } from '../shared/types';

contextBridge.exposeInMainWorld('captureApi', {
  pcm: (chunk: PcmChunk) => ipcRenderer.send('pcm', chunk),
  log: (line: string) => ipcRenderer.send('capture:log', line),
  playState: (playing: boolean) => ipcRenderer.send('play:state', playing),
  sample: (s: { rate: number; data: Float32Array }) => ipcRenderer.send('voice:sample', s),
  onPlay: (fn: (req: PlayRequest) => void) => ipcRenderer.on('play', (_e, req: PlayRequest) => fn(req)),
});
