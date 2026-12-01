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
  sample: (s: { rate: number; data: Float32Array }) => void;
  onPlay: (fn: (req: PlayRequest) => void) => void;
}

const api = (window as unknown as { captureApi: CaptureApi }).captureApi;

// The nodes are kept here on purpose: Chromium may garbage-collect an
// unreferenced MediaStreamAudioSourceNode, which silently stops the audio.
type Tap = { ctx: AudioContext; stream: MediaStream; nodes: AudioNode[] };
const taps: Tap[] = [];

async function tap(stream: MediaStream, id: 'listen' | 'speak'): Promise<void> {
  const ctx = new AudioContext();
  ctx.onstatechange = () => {
    if (ctx.state !== 'running' && ctx.state !== 'closed') api.log(`${id === 'listen' ? 'Sistem sesi' : 'Mikrofon'} durdu (${ctx.state})`);
  };
  if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-tap');
  node.port.onmessage = (e: MessageEvent<Float32Array>) => api.pcm({ stream: id, rate: ctx.sampleRate, data: e.data });
  source.connect(node);
  // The node must reach the destination to keep running; it outputs silence.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  taps.push({ ctx, stream, nodes: [source, node, mute] });
}

function watch(stream: MediaStream, name: string): MediaStream {
  for (const t of stream.getTracks()) t.addEventListener('ended', () => api.log(`${name}: ${t.kind} kanalı kapandı`));
  return stream;
}

async function systemAudio(): Promise<MediaStream> {
  try {
    // Stopping the video track would end the whole capture (and the loopback
    // audio with it), so keep it tiny and disabled instead.
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: 320, height: 180, frameRate: 1 }, audio: true });
    for (const t of stream.getVideoTracks()) t.enabled = false;
    if (stream.getAudioTracks().length === 0) throw new Error('ses kanalı gelmedi');
    return watch(stream, 'Sistem sesi');
  } catch (err) {
    api.log(`getDisplayMedia başarısız (${(err as Error).message}); eski yöntem deneniyor`);
    const legacy = { mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: legacy, video: legacy });
    for (const t of stream.getVideoTracks()) t.enabled = false;
    return watch(stream, 'Sistem sesi');
  }
}

// Virtual mics carry the app's own translated voice back in (VB-Cable, or
// Voicemod when its input is the cable): translating them makes an endless loop.
const VIRTUAL_MIC = /voicemod|vb-audio|cable output|virtual/i;

/** natural: no echo cancelling or gain riding (for a voice sample to clone). */
function openMic(deviceId: string | undefined, natural = false): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: !natural,
      noiseSuppression: true,
      autoGainControl: !natural,
    },
  });
}

async function microphone(deviceId: string, natural = false): Promise<MediaStream> {
  const useDefault = !deviceId || deviceId === 'default';
  let stream = await openMic(useDefault ? undefined : deviceId, natural);
  let label = stream.getAudioTracks()[0]?.label ?? '';
  if (VIRTUAL_MIC.test(label)) {
    // A virtual mic (e.g. Voicemod) would hear the translated voice again: use the first real mic instead.
    const real = (await navigator.mediaDevices.enumerateDevices()).find(
      (d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications' && !VIRTUAL_MIC.test(d.label),
    );
    if (real) {
      for (const t of stream.getTracks()) t.stop();
      stream = await openMic(real.deviceId, natural);
      label = stream.getAudioTracks()[0]?.label ?? '';
      api.log(`${useDefault ? 'Windows varsayılan mikrofonu' : 'Seçili mikrofon'} sanal; bunun yerine "${label}" kullanılıyor`);
    }
  }
  if (VIRTUAL_MIC.test(label)) {
    for (const t of stream.getTracks()) t.stop();
    throw new Error(`mikrofon olarak sanal bir cihaz seçili (${label}). "Mikrofonum" ayarında gerçek mikrofonunu seç`);
  }
  return stream;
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

/** Records `seconds` of the microphone and hands the samples to the main process. */
async function record(opts: { micDeviceId: string; seconds: number }): Promise<string> {
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  try {
    stream = await microphone(opts.micDeviceId, true);
    ctx = new AudioContext();
    if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'pcm-tap');
    const chunks: Float32Array[] = [];
    node.port.onmessage = (e: MessageEvent<Float32Array>) => chunks.push(e.data);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute).connect(ctx.destination);
    await new Promise((r) => setTimeout(r, opts.seconds * 1000));
    const data = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      data.set(c, at);
      at += c.length;
    }
    api.sample({ rate: ctx.sampleRate, data });
    return 'ok';
  } catch (err) {
    return `Kayıt yapılamadı: ${(err as Error).message}`;
  } finally {
    for (const t of stream?.getTracks() ?? []) t.stop();
    await ctx?.close().catch(() => undefined);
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
  try {
    if (sinkId) await (audio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(sinkId);
  } catch (err) {
    api.log(`Ses cihazı seçilemedi: ${(err as Error).message}`);
    return;
  }
  await new Promise<void>((resolve) => {
    audio.onended = () => resolve();
    audio.onerror = () => {
      api.log('Çevrilmiş ses çalınamadı (dosya okunamadı)');
      resolve();
    };
    audio.play().catch((err: Error) => {
      api.log(`Çevrilmiş ses çalınamadı: ${err.message}`);
      resolve();
    });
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
        if (!cable && !req.monitor) {
          // Playing on the speakers instead would be heard by the mic and the
          // loopback capture again: an endless echo. Skip it.
          api.log(`"${req.outputDevice}" adlı çıkış cihazı yok (VB-Cable kurulu mu?); çevrilmiş ses çalınmadı`);
          continue;
        }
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

(window as unknown as { __capture: unknown }).__capture = { start, stop, devices, record };
export {};
