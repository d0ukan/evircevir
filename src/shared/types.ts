export type StreamId = 'listen' | 'speak';

export interface Settings {
  /** Computer audio (meeting, video) → subtitles in `target`. */
  listen: { enabled: boolean; target: string };
  /** Your microphone → translated voice into the meeting through a virtual cable. */
  speak: {
    enabled: boolean;
    source: string;
    target: string;
    micDeviceId: string;
    /** label fragment of the playback device the voice goes to (VB-Cable's input) */
    outputDevice: string;
    /** also play the voice on your own speakers/headphones */
    monitor: boolean;
    showSubtitle: boolean;
    /** piper: fast, robotic · kokoro: natural preset voice · clone: your own voice */
    engine: 'piper' | 'kokoro' | 'clone';
    kokoroVoice: string;
    /** 0.7 – 1.4 */
    speed: number;
  };
  overlay: { fontSize: number; showOriginal: boolean; lines: number };
  vad: { silenceMs: number; maxSegmentMs: number; threshold: number };
  models: { whisperUrl: string; llmUrl: string };
}

export interface SubtitleLine {
  stream: StreamId;
  id: number;
  original: string;
  translation: string;
  lang: string | null;
  final: boolean;
}

export type AssetId =
  | 'whisperEngine'
  | 'llamaEngine'
  | 'piperEngine'
  | 'whisperModel'
  | 'llmModel'
  | 'voice'
  | 'ttsRuntime'
  | 'kokoroModel'
  | 'cloneRuntime'
  | 'cloneModel';

export interface AssetState {
  id: AssetId;
  label: string;
  size: string;
  ready: boolean;
}

export interface SetupProgress {
  active: boolean;
  label: string;
  fraction: number;
  error: string | null;
}

export type EngineState = 'stopped' | 'starting' | 'running' | 'error';

export interface AppStatus {
  engine: EngineState;
  message: string;
  assets: AssetState[];
  setup: SetupProgress;
  log: string[];
}

export interface CaptureStart {
  listen: boolean;
  speak: boolean;
  micDeviceId: string;
}

export interface PcmChunk {
  stream: StreamId;
  rate: number;
  data: Float32Array;
}

export interface PlayRequest {
  wav: Uint8Array;
  outputDevice: string;
  monitor: boolean;
}

export interface DeviceInfo {
  inputs: { id: string; label: string }[];
  outputs: { id: string; label: string }[];
}
