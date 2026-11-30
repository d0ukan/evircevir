// AudioWorklet: mixes the input to mono and posts ~100 ms Float32 chunks.
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class PcmTap extends AudioWorkletProcessor {
  // Fixed size: after postMessage transfers the buffer, buf.length reads 0.
  private readonly size = Math.round(sampleRate / 10);
  private buf = new Float32Array(this.size);
  private fill = 0;

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const n = channels[0].length;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (const ch of channels) s += ch[i];
      this.buf[this.fill++] = s / channels.length;
      if (this.fill === this.size) {
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(this.size);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-tap', PcmTap);
export {};
