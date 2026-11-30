// Hidden page that owns the audio devices: Windows loopback (computer sound),
// the microphone, and playback of the synthesized voice into the virtual cable.
interface PlayRequest {
  wav: Uint8Array;
  outputDevice: string;
  monitor: boolean;
}

interface CaptureApi {
  pcm: (chunk: { stream: 'listen' | 'speak'; rate: number; data: Float32Array }) => void;
  log: (line: string) => void;
  playState: (playing: boolean) => void;
  onPlay: (fn: (req: PlayRequest) => void) => void;
}

const api = (window as unknown as { captureApi: CaptureApi }).captureApi;

type Tap = { ctx: AudioContext; stream: MediaStream };
const taps: Tap[] = [];

async function tap(stream: MediaStream, id: 'listen' | 'speak'): Promise<void> {
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-tap');
  node.port.onmessage = (e: MessageEvent<Float32Array>) => api.pcm({ stream: id, rate: ctx.sampleRate, data: e.data });
  source.connect(node);
  // The node must reach the destination to keep running; it outputs silence.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  taps.push({ ctx, stream });
}

async function systemAudio(): Promise<MediaStream> {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    for (const t of stream.getVideoTracks()) t.stop();
    if (stream.getAudioTracks().length === 0) throw new Error('ses kanalı gelmedi');
    return stream;
  } catch (err) {
    api.log(`getDisplayMedia başarısız (${(err as Error).message}); eski yöntem deneniyor`);
    const legacy = { mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: legacy, video: legacy });
    for (const t of stream.getVideoTracks()) t.stop();
    return stream;
  }
}

async function microphone(deviceId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

async function start(opts: { listen: boolean; speak: boolean; micDeviceId: string }): Promise<string> {
  await stop();
  try {
    if (opts.listen) await tap(await systemAudio(), 'listen');
    if (opts.speak) await tap(await microphone(opts.micDeviceId), 'speak');
    return 'ok';
  } catch (err) {
    await stop();
    return `Ses yakalanamadı: ${(err as Error).message}`;
  }
}

async function stop(): Promise<void> {
  for (const t of taps.splice(0)) {
    for (const track of t.stream.getTracks()) track.stop();
    await t.ctx.close().catch(() => undefined);
  }
}

async function devices(): Promise<{ inputs: { id: string; label: string }[]; outputs: { id: string; label: string }[] }> {
  // Device labels are empty until the page has used the mic once.
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const t of s.getTracks()) t.stop();
  } catch {
    /* no mic or denied: ids without labels */
  }
  const list = await navigator.mediaDevices.enumerateDevices();
  const pick = (kind: MediaDeviceKind) =>
    list.filter((d) => d.kind === kind && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, label: d.label || d.deviceId }));
  return { inputs: pick('audioinput'), outputs: pick('audiooutput') };
}

// --- playback of the translated voice ---------------------------------------

const queue: PlayRequest[] = [];
let playing = false;

async function outputId(fragment: string): Promise<string | null> {
  const list = await navigator.mediaDevices.enumerateDevices();
  const f = fragment.trim().toLowerCase();
  const match = list.find((d) => d.kind === 'audiooutput' && f && d.label.toLowerCase().includes(f));
  return match ? match.deviceId : null;
}

async function playOn(url: string, sinkId: string | null): Promise<void> {
  const audio = new Audio(url);
  if (sinkId) await (audio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(sinkId);
  await new Promise<void>((resolve) => {
    audio.onended = () => resolve();
    audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
}

async function pump(): Promise<void> {
  if (playing) return;
  playing = true;
  api.playState(true);
  try {
    for (let req = queue.shift(); req; req = queue.shift()) {
      const url = URL.createObjectURL(new Blob([req.wav as BlobPart], { type: 'audio/wav' }));
      try {
        const cable = await outputId(req.outputDevice);
        if (!cable && !req.monitor) api.log(`"${req.outputDevice}" adlı çıkış cihazı bulunamadı; ses varsayılan hoparlöre gidiyor`);
        const plays = [playOn(url, cable)];
        if (req.monitor && cable) plays.push(playOn(url, null));
        await Promise.all(plays);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  } finally {
    playing = false;
    api.playState(false);
  }
}

api.onPlay((req) => {
  queue.push(req);
  void pump();
});

(window as unknown as { __capture: unknown }).__capture = { start, stop, devices };
export {};
