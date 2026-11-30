import { contextBridge, ipcRenderer } from 'electron';
import type { PcmChunk, PlayRequest } from '../shared/types';

contextBridge.exposeInMainWorld('captureApi', {
  pcm: (chunk: PcmChunk) => ipcRenderer.send('pcm', chunk),
  log: (line: string) => ipcRenderer.send('capture:log', line),
  playState: (playing: boolean) => ipcRenderer.send('play:state', playing),
  onPlay: (fn: (req: PlayRequest) => void) => ipcRenderer.on('play', (_e, req: PlayRequest) => fn(req)),
});
