import { contextBridge, ipcRenderer } from 'electron';
import type { AppStatus } from '../shared/types';

contextBridge.exposeInMainWorld('api', {
  meta: () => ipcRenderer.invoke('meta:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  getStatus: () => ipcRenderer.invoke('status:get'),
  runSetup: () => ipcRenderer.invoke('setup:run'),
  start: () => ipcRenderer.invoke('engine:start'),
  stop: () => ipcRenderer.invoke('engine:stop'),
  devices: () => ipcRenderer.invoke('devices:get'),
  testVoice: () => ipcRenderer.invoke('speak:test'),
  recordVoice: (seconds: number) => ipcRenderer.invoke('voice:record', seconds),
  voiceInfo: () => ipcRenderer.invoke('voice:info'),
  playMyVoice: () => ipcRenderer.invoke('voice:play'),
  onStatus: (fn: (s: AppStatus) => void) => ipcRenderer.on('status', (_e, s: AppStatus) => fn(s)),
});
