import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('overlayApi', {
  on: (channel: 'subtitle' | 'config' | 'clear' | 'level' | 'paused', fn: (data: unknown) => void) => {
    ipcRenderer.on(channel, (_e, data: unknown) => fn(data));
  },
});
