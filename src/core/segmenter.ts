// Splits a continuous 16 kHz stream into utterances with a simple energy VAD.
// While someone speaks it emits periodic 'draft' snapshots (for the grey
// live line) and one 'final' segment when they pause or the segment gets long.
import { concat, rms, SAMPLE_RATE } from './audio';

export interface SegmenterOptions {
  frameMs: number;
  minSpeechMs: number;
  silenceMs: number;
  maxSegmentMs: number;
  preRollMs: number;
  tailMs: number;
  draftEveryMs: number;
  minDraftMs: number;
  /** absolute RMS a frame must exceed to count as speech */
  threshold: number;
  /** ...and it must also be this many times above the running noise floor */
  floorRatio: number;
}

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  frameMs: 30,
  minSpeechMs: 150,
  silenceMs: 600,
  maxSegmentMs: 9000,
  preRollMs: 300,
  tailMs: 200,
  draftEveryMs: 900,
  minDraftMs: 1000,
  threshold: 0.008,
  floorRatio: 2.5,
};

export interface SegmentEvent {
  kind: 'draft' | 'final';
  id: number;
  audio: Float32Array;
}

export class Segmenter {
  private readonly o: SegmenterOptions;
  private readonly frameLen: number;
  private frame: Float32Array;
  private fill = 0;
  private preRoll: Float32Array[] = [];
  private seg: Float32Array[] = [];
  private speaking = false;
  private voicedRun = 0;
  private silentRun = 0;
  private sinceDraft = 0;
  private floor = 0.001;
  private nextId = 1;
  private id = 0;
  muted = false;

  constructor(options: Partial<SegmenterOptions> = {}) {
    this.o = { ...DEFAULT_SEGMENTER, ...options };
    this.frameLen = Math.round((SAMPLE_RATE * this.o.frameMs) / 1000);
    this.frame = new Float32Array(this.frameLen);
  }

  private frames(ms: number): number {
    return Math.max(1, Math.round(ms / this.o.frameMs));
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  push(samples: Float32Array): SegmentEvent[] {
    const events: SegmentEvent[] = [];
    let i = 0;
    while (i < samples.length) {
      const take = Math.min(this.frameLen - this.fill, samples.length - i);
      this.frame.set(samples.subarray(i, i + take), this.fill);
      this.fill += take;
      i += take;
      if (this.fill === this.frameLen) {
        const frame = this.frame;
        this.frame = new Float32Array(this.frameLen);
        this.fill = 0;
        this.process(this.muted ? new Float32Array(this.frameLen) : frame, events);
      }
    }
    return events;
  }

  /** Ends the current utterance, if any (e.g. on stop). */
  flush(): SegmentEvent[] {
    if (!this.speaking) return [];
    const events: SegmentEvent[] = [];
    this.finish(events, this.seg.length);
    return events;
  }

  private process(frame: Float32Array, events: SegmentEvent[]): void {
    const level = rms(frame);
    const voiced = level > Math.max(this.o.threshold, this.floor * this.o.floorRatio);
    if (!voiced) this.floor = Math.max(1e-4, this.floor * 0.95 + level * 0.05);

    if (!this.speaking) {
      this.preRoll.push(frame);
      if (this.preRoll.length > this.frames(this.o.preRollMs)) this.preRoll.shift();
      this.voicedRun = voiced ? this.voicedRun + 1 : 0;
      if (this.voicedRun >= this.frames(this.o.minSpeechMs)) this.start(this.preRoll);
      return;
    }

    this.seg.push(frame);
    this.silentRun = voiced ? 0 : this.silentRun + 1;
    this.sinceDraft++;

    if (this.silentRun >= this.frames(this.o.silenceMs)) {
      const keep = this.seg.length - this.silentRun + this.frames(this.o.tailMs);
      this.finish(events, keep);
    } else if (this.seg.length >= this.frames(this.o.maxSegmentMs)) {
      this.finish(events, this.seg.length);
      this.start([]);
    } else if (this.silentRun === 0 && this.sinceDraft >= this.frames(this.o.draftEveryMs) && this.seg.length >= this.frames(this.o.minDraftMs)) {
      this.sinceDraft = 0;
      events.push({ kind: 'draft', id: this.id, audio: concat(this.seg) });
    }
  }

  private start(initial: Float32Array[]): void {
    this.speaking = true;
    this.seg = [...initial];
    this.preRoll = [];
    this.voicedRun = 0;
    this.silentRun = 0;
    this.sinceDraft = 0;
    this.id = this.nextId++;
  }

  private finish(events: SegmentEvent[], keepFrames: number): void {
    const frames = this.seg.slice(0, Math.max(0, Math.min(this.seg.length, keepFrames)));
    if (frames.length > 0) events.push({ kind: 'final', id: this.id, audio: concat(frames) });
    this.speaking = false;
    this.seg = [];
    this.voicedRun = 0;
    this.silentRun = 0;
  }
}
