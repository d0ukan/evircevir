// Audio → segments → Whisper → translation → subtitles (and, for the speak
// stream, a synthesized voice). One Stream per audio source; one shared
// Whisper queue that always serves final segments before live drafts.
import { Downsampler } from '../core/audio';
import { Segmenter, SegmentEvent } from '../core/segmenter';
import { buildTranslationPrompt, cleanTranscript, cleanTranslation, looksRunaway } from '../core/text';
import { Settings, StreamId, SubtitleLine } from '../shared/types';
import { Llama, Transcript, Whisper } from './servers';

type Job = { stream: StreamId; final: boolean; run: () => Promise<void>; cancel?: () => void };

/** Serializes Whisper calls; finals first, and only the newest draft per stream. */
class WhisperQueue {
  private finals: Job[] = [];
  private drafts = new Map<StreamId, Job>();
  private busy = false;

  push(job: Job): void {
    if (job.final) {
      this.finals.push(job);
      this.drafts.delete(job.stream);
    } else {
      this.drafts.set(job.stream, job);
    }
    void this.pump();
  }

  clear(): void {
    for (const job of this.finals.splice(0)) job.cancel?.();
    this.drafts.clear();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        let job = this.finals.shift();
        if (!job) {
          const first = this.drafts.entries().next();
          if (first.done) break;
          this.drafts.delete(first.value[0]);
          job = first.value[1];
        }
        try {
          await job.run();
        } catch {
          /* reported by the job itself */
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

export interface PipelineHooks {
  subtitle: (line: SubtitleLine) => void;
  speak: (text: string, lang: string) => void;
  log: (message: string) => void;
  level: (stream: StreamId, speaking: boolean) => void;
}

class Stream {
  private segmenter: Segmenter;
  private downsampler: Downsampler | null = null;
  private rate = 0;
  private context: string[] = [];
  private lastDraftId = 0;
  private finalChain: Promise<void> = Promise.resolve();
  private wasSpeaking = false;

  constructor(
    readonly id: StreamId,
    private settings: () => Settings,
    private readonly whisper: Whisper,
    private readonly llama: Llama,
    private readonly queue: WhisperQueue,
    private readonly hooks: PipelineHooks,
  ) {
    this.segmenter = this.newSegmenter();
  }

  private newSegmenter(): Segmenter {
    const v = this.settings().vad;
    return new Segmenter({ silenceMs: v.silenceMs, maxSegmentMs: v.maxSegmentMs, threshold: v.threshold });
  }

  reset(): void {
    this.segmenter = this.newSegmenter();
    this.context = [];
    this.downsampler = null;
    this.rate = 0;
    this.lastDraftId = 0;
    this.wasSpeaking = false;
    this.finalChain = Promise.resolve();
  }

  set muted(value: boolean) {
    this.segmenter.muted = value;
  }

  private get source(): string | null {
    return this.id === 'speak' ? this.settings().speak.source : null;
  }

  private get target(): string {
    const s = this.settings();
    return this.id === 'speak' ? s.speak.target : s.listen.target;
  }

  push(rate: number, data: Float32Array): void {
    if (rate !== this.rate || !this.downsampler) {
      this.downsampler = new Downsampler(rate);
      this.rate = rate;
    }
    for (const event of this.segmenter.push(this.downsampler.push(data))) this.handle(event);
    if (this.segmenter.isSpeaking !== this.wasSpeaking) {
      this.wasSpeaking = this.segmenter.isSpeaking;
      this.hooks.level(this.id, this.wasSpeaking);
    }
  }

  flush(): void {
    for (const event of this.segmenter.flush()) this.handle(event);
  }

  private showsSubtitles(): boolean {
    return this.id === 'listen' || this.settings().speak.showSubtitle;
  }

  private handle(event: SegmentEvent): void {
    if (event.kind === 'draft') {
      if (!this.showsSubtitles()) return;
      this.queue.push({
        stream: this.id,
        final: false,
        run: async () => {
          if (event.id < this.lastDraftId) return;
          this.lastDraftId = event.id;
          const t = await this.whisper.transcribe(event.audio, this.source).catch(() => null);
          const text = t ? cleanTranscript(t.text) : '';
          if (text) this.hooks.subtitle({ stream: this.id, id: event.id, original: text, translation: '', lang: t?.lang ?? null, final: false });
        },
      });
      return;
    }
    // Transcribe in the shared queue, then translate in this stream's own
    // order so lines never overtake each other.
    const transcribed = new Promise<Transcript | null>((resolve) => {
      this.queue.push({
        stream: this.id,
        final: true,
        run: async () => {
          try {
            resolve(await this.whisper.transcribe(event.audio, this.source));
          } catch (err) {
            this.hooks.log(`Tanıma hatası: ${(err as Error).message}`);
            resolve(null);
          }
        },
        cancel: () => resolve(null),
      });
    });
    this.finalChain = this.finalChain.then(() => transcribed.then((t) => this.finish(event.id, t)));
  }

  private async finish(id: number, t: Transcript | null): Promise<void> {
    const original = t ? cleanTranscript(t.text) : '';
    const show = this.showsSubtitles();
    if (!original) {
      if (show) this.hooks.subtitle({ stream: this.id, id, original: '', translation: '', lang: null, final: true });
      return;
    }
    const lang = t?.lang ?? null;
    const target = this.target;
    if (show) this.hooks.subtitle({ stream: this.id, id, original, translation: '', lang, final: false });
    let translation = original;
    if (lang !== target) {
      try {
        const raw = await this.llama.complete(buildTranslationPrompt(original, lang, target, this.context));
        const cleaned = cleanTranslation(raw);
        translation = cleaned && !looksRunaway(original, cleaned) ? cleaned : original;
      } catch (err) {
        this.hooks.log(`Çeviri hatası: ${(err as Error).message}`);
      }
    }
    this.context.push(original);
    if (this.context.length > 3) this.context.shift();
    if (show) this.hooks.subtitle({ stream: this.id, id, original, translation, lang, final: true });
    if (this.id === 'speak') this.hooks.speak(translation, target);
  }
}

export class Pipeline {
  private readonly queue = new WhisperQueue();
  readonly streams: Record<StreamId, Stream>;

  constructor(settings: () => Settings, whisper: Whisper, llama: Llama, hooks: PipelineHooks) {
    this.streams = {
      listen: new Stream('listen', settings, whisper, llama, this.queue, hooks),
      speak: new Stream('speak', settings, whisper, llama, this.queue, hooks),
    };
  }

  push(stream: StreamId, rate: number, data: Float32Array): void {
    this.streams[stream].push(rate, data);
  }

  stop(): void {
    this.queue.clear();
    this.streams.listen.reset();
    this.streams.speak.reset();
  }
}
