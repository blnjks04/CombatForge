import { create } from 'zustand';
import type { FeedbackCue, FeelOptions } from '../../types/combat';

/*
 * Procedural hit-feel SFX on Web Audio (Phase 3, Worker B). No audio files.
 *
 * Contract (kept from the 3-0 stub):
 * - playSfx(kind, opts): procedural sound. Silent no-op when Web Audio is unavailable (jsdom /
 *   tests), when muted / volume 0, or while the AudioContext is not running (autoplay policy:
 *   the sound is skipped, never queued). Never throws, never logs.
 * - playCueSound(cue, opts?): sfx_swing -> 'swing', sfx_impact -> 'impact', rumble -> 'rumble' (a low
 *   sub-bass thrum so the vibration is audible without a pad; × FeelOptions.rumbleScale, length =
 *   durationFrames), slow_mo -> 'slowmo' (tape-stop sweep; depth = 1 − effective time scale incl.
 *   FeelOptions.slowMoScale, silent when slow-mo is off). camera_shake / vfx_spark / hit_flash /
 *   screen_flash / fov_kick are deliberately silent (purely visual; pair them with an sfx_impact).
 *   intensity -> loudness/brightness, pitch -> frequency multiplier.
 * - resumeAudio(): call from a user gesture (creates / resumes the shared AudioContext).
 * - useAudioSettings: muted / volume (0..1) runtime settings, persisted in localStorage under
 *   AUDIO_STORAGE_KEY (not part of the project file).
 *
 * Engine: one lazily created AudioContext -> master GainNode (muted ? 0 : volume) ->
 * DynamicsCompressor -> destination. The context is only created after the page had a user
 * activation (navigator.userActivation), so no autoplay warning is ever logged.
 * Voice limiting: at most MAX_SFX_VOICES voices live at once (the oldest is stolen), and the same
 * kind cannot retrigger within SFX_RETRIGGER_SEC, so scrubbing / fast playback cannot pile up nodes.
 * Every node of a voice is disconnected once all of its sources ended (or it was stolen).
 *
 * Recipes
 * - swing : white noise -> band-pass (Q 1.4) sweeping 350 -> 2600 -> 700 Hz (·pitch) + a narrow
 *           whistle band at 1.7×, swell-and-decay envelope (~0.26 s).
 * - impact: low punch (sine 150 -> 42 Hz exponential pitch drop) + low-passed noise burst +
 *           inharmonic metallic overtones (520 Hz × 1, 2.32, 3.87, 5.13) with short decays.
 * - parry : sharp metallic clang: six inharmonic partials (1150 Hz × 1, 1.506, 2.217, 2.94, 3.86,
 *           5.03), 2 ms attack, long ringing decays (1.1 s low -> 0.3 s high), a bright high-passed
 *           noise click and a short low body thunk.
 * - dodge : wind: low-passed noise whose cutoff swells 250 -> 1400 -> 300 Hz with a soft swell.
 * - rumble: 46 Hz + 69 Hz sines with a 22 Hz tremolo and low-passed noise grit, flat hold then release
 *           (duration from the cue, default 0.2 s).
 * - slowmo: tape-stop: sine 520 -> 70 Hz and band-passed noise 2400 -> 180 Hz, both sliding down
 *           over ~0.55 s (pitch scales the start).
 */

export type SfxKind = 'swing' | 'impact' | 'parry' | 'dodge' | 'rumble' | 'slowmo';

export interface SfxOptions {
  /** 0..1 loudness / brightness scaler. Default 0.7. */
  intensity?: number;
  /** Playback-rate / pitch multiplier. Default 1. */
  pitch?: number;
  /** Length in seconds for sustained kinds (rumble). Default 0.2. */
  durationSec?: number;
}

// ----------------------------------------------------------------------------- settings

export const AUDIO_STORAGE_KEY = 'combatforge3d.audio';
const DEFAULT_VOLUME = 0.6;

interface AudioSettingsState {
  muted: boolean;
  /** Master volume 0..1. */
  volume: number;
  setMuted: (muted: boolean) => void;
  toggleMuted: () => void;
  setVolume: (volume: number) => void;
}

const clampVolume = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : DEFAULT_VOLUME);

function loadAudioSettings(): { muted: boolean; volume: number } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return { muted: false, volume: DEFAULT_VOLUME };
    const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return { muted: false, volume: DEFAULT_VOLUME };
    const v = JSON.parse(raw) as { muted?: unknown; volume?: unknown };
    return {
      muted: v.muted === true,
      volume: typeof v.volume === 'number' ? clampVolume(v.volume) : DEFAULT_VOLUME,
    };
  } catch {
    return { muted: false, volume: DEFAULT_VOLUME };
  }
}

export const useAudioSettings = create<AudioSettingsState>()((set, get) => ({
  ...loadAudioSettings(),
  setMuted: (muted) => set({ muted }),
  toggleMuted: () => set({ muted: !get().muted }),
  setVolume: (volume) => set({ volume: clampVolume(volume) }),
}));

useAudioSettings.subscribe((s, prev) => {
  if (s.muted === prev.muted && s.volume === prev.volume) return;
  try {
    window.localStorage?.setItem(AUDIO_STORAGE_KEY, JSON.stringify({ muted: s.muted, volume: s.volume }));
  } catch {
    /* storage full / disabled: settings stay runtime-only */
  }
  applyMasterGain();
});

// ----------------------------------------------------------------------------- engine

type AudioCtor = new () => AudioContext;

interface Engine {
  ctx: AudioContext;
  master: GainNode;
  noise: AudioBuffer;
}

interface Voice {
  kind: SfxKind;
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  pending: number;
  done: boolean;
}

/** Max simultaneously sounding SFX voices. */
export const MAX_SFX_VOICES = 10;
/** Minimum time between two voices of the same kind (seconds). */
export const SFX_RETRIGGER_SEC = 0.03;

let engine: Engine | null = null;
let engineFailed = false;
const voices: Voice[] = [];
const lastStart: Partial<Record<SfxKind, number>> = {};

function getAudioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** False before the first user gesture (creating a context then would log an autoplay warning). */
function hadUserActivation(): boolean {
  if (typeof navigator === 'undefined') return true;
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return ua ? ua.hasBeenActive : true;
}

function masterTarget(): number {
  const s = useAudioSettings.getState();
  return s.muted ? 0 : s.volume;
}

function applyMasterGain(): void {
  if (!engine) return;
  try {
    const g = engine.master.gain;
    const t = engine.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(masterTarget(), t, 0.015);
  } catch {
    /* ignore */
  }
}

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate || 44100));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
  const data = buf.getChannelData(0);
  // deterministic white noise (xorshift32)
  let x = 0x9e3779b9;
  for (let i = 0; i < len; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    data[i] = ((x >>> 0) / 0xffffffff) * 2 - 1;
  }
  return buf;
}

function ensureEngine(): Engine | null {
  if (engine) return engine.ctx.state === 'closed' ? null : engine;
  if (engineFailed) return null;
  const Ctor = getAudioCtor();
  if (!Ctor || !hadUserActivation()) return null;
  try {
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = masterTarget();
    const comp = ctx.createDynamicsCompressor();
    try {
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 6;
      comp.attack.value = 0.002;
      comp.release.value = 0.15;
    } catch {
      /* optional tuning */
    }
    master.connect(comp);
    comp.connect(ctx.destination);
    engine = { ctx, master, noise: makeNoiseBuffer(ctx) };
    return engine;
  } catch {
    engineFailed = true;
    return null;
  }
}

/** Creates / resumes the shared AudioContext. Call from a user gesture (click / key). Never rejects. */
export async function resumeAudio(): Promise<void> {
  try {
    const e = ensureEngine();
    if (e && e.ctx.state === 'suspended') await e.ctx.resume();
  } catch {
    /* autoplay policy: stays suspended until the next gesture */
  }
}

// ----------------------------------------------------------------------------- voices

function disposeVoice(v: Voice): void {
  if (v.done) return;
  v.done = true;
  for (const s of v.sources) {
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* already stopped */
    }
  }
  for (const n of v.nodes) {
    try {
      n.disconnect();
    } catch {
      /* ignore */
    }
  }
  const i = voices.indexOf(v);
  if (i >= 0) voices.splice(i, 1);
}

interface VoiceKit {
  ctx: AudioContext;
  t0: number;
  out: GainNode;
  noise: AudioBuffer;
  node: <T extends AudioNode>(n: T) => T;
  source: <T extends AudioScheduledSourceNode>(n: T, start: number, stop: number) => T;
}

function beginVoice(e: Engine, kind: SfxKind, recipe: (k: VoiceKit) => void): void {
  const ctx = e.ctx;
  while (voices.length >= MAX_SFX_VOICES) disposeVoice(voices[0]);
  const v: Voice = { kind, nodes: [], sources: [], pending: 0, done: false };
  const out = ctx.createGain();
  out.gain.value = 1;
  out.connect(e.master);
  v.nodes.push(out);
  const kit: VoiceKit = {
    ctx,
    t0: ctx.currentTime + 0.005,
    out,
    noise: e.noise,
    node: (n) => {
      v.nodes.push(n);
      return n;
    },
    source: (n, start, stop) => {
      v.nodes.push(n);
      v.sources.push(n);
      v.pending++;
      n.onended = () => {
        v.pending--;
        if (v.pending <= 0) disposeVoice(v);
      };
      n.start(start);
      n.stop(stop);
      return n;
    },
  };
  voices.push(v);
  try {
    recipe(kit);
  } catch {
    disposeVoice(v);
    return;
  }
  if (v.sources.length === 0) disposeVoice(v);
}

// ----------------------------------------------------------------------------- building blocks

const EPS = 0.0001;

/** Gain envelope: silence -> peak (linear attack) -> exponential decay to silence. */
function envelope(param: AudioParam, t0: number, peak: number, attack: number, decay: number): number {
  const p = Math.max(EPS * 2, peak);
  param.setValueAtTime(EPS, t0);
  param.linearRampToValueAtTime(p, t0 + attack);
  param.exponentialRampToValueAtTime(EPS, t0 + attack + decay);
  return t0 + attack + decay;
}

function noiseSource(k: VoiceKit, start: number, stop: number): AudioBufferSourceNode {
  const src = k.node(k.ctx.createBufferSource());
  src.buffer = k.noise;
  src.loop = true;
  k.source(src, start, stop);
  return src;
}

function filter(k: VoiceKit, type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
  const f = k.node(k.ctx.createBiquadFilter());
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function gainNode(k: VoiceKit): GainNode {
  const g = k.node(k.ctx.createGain());
  g.gain.value = 0;
  return g;
}

/** One decaying oscillator partial into the voice output. */
function partial(k: VoiceKit, type: OscillatorType, freq: number, peak: number, attack: number, decay: number, start = k.t0): void {
  const o = k.ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = gainNode(k);
  const end = envelope(g.gain, start, peak, attack, decay);
  o.connect(g);
  g.connect(k.out);
  k.source(o, start, end + 0.02);
}

// ----------------------------------------------------------------------------- recipes

function swing(k: VoiceKit, amp: number, p: number): void {
  const t0 = k.t0;
  const dur = 0.26 / Math.sqrt(p);
  const src = noiseSource(k, t0, t0 + dur + 0.03);
  const bp = filter(k, 'bandpass', 350 * p, 1.4);
  bp.frequency.setValueAtTime(350 * p, t0);
  bp.frequency.exponentialRampToValueAtTime(2600 * p, t0 + dur * 0.45);
  bp.frequency.exponentialRampToValueAtTime(700 * p, t0 + dur);
  const g = gainNode(k);
  g.gain.setValueAtTime(EPS, t0);
  g.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.6 * amp), t0 + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(EPS, t0 + dur);
  src.connect(bp);
  bp.connect(g);
  g.connect(k.out);
  // narrow whistle band riding the sweep
  const wh = filter(k, 'bandpass', 600 * p, 7);
  wh.frequency.setValueAtTime(600 * p, t0);
  wh.frequency.exponentialRampToValueAtTime(4400 * p, t0 + dur * 0.45);
  wh.frequency.exponentialRampToValueAtTime(1200 * p, t0 + dur);
  const wg = gainNode(k);
  wg.gain.setValueAtTime(EPS, t0);
  wg.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.22 * amp), t0 + dur * 0.42);
  wg.gain.exponentialRampToValueAtTime(EPS, t0 + dur * 0.9);
  src.connect(wh);
  wh.connect(wg);
  wg.connect(k.out);
}

function impact(k: VoiceKit, amp: number, p: number): void {
  const t0 = k.t0;
  // low punch with a fast pitch drop
  const o = k.ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(150 * p, t0);
  o.frequency.exponentialRampToValueAtTime(42 * p, t0 + 0.14);
  const og = gainNode(k);
  const end = envelope(og.gain, t0, 0.95 * amp, 0.004, 0.3);
  o.connect(og);
  og.connect(k.out);
  k.source(o, t0, end + 0.02);
  // noise burst
  const src = noiseSource(k, t0, t0 + 0.16);
  const lp = filter(k, 'lowpass', 4200 * p, 0.7);
  lp.frequency.setValueAtTime(4200 * p, t0);
  lp.frequency.exponentialRampToValueAtTime(500 * p, t0 + 0.12);
  const ng = gainNode(k);
  envelope(ng.gain, t0, 0.7 * amp, 0.002, 0.12);
  src.connect(lp);
  lp.connect(ng);
  ng.connect(k.out);
  // inharmonic metallic overtones
  const ratios = [1, 2.32, 3.87, 5.13];
  const gains = [0.12, 0.08, 0.055, 0.035];
  const decays = [0.28, 0.2, 0.15, 0.11];
  ratios.forEach((r, i) => partial(k, i === 0 ? 'triangle' : 'sine', 520 * p * r, gains[i] * amp, 0.002, decays[i]));
}

function parry(k: VoiceKit, amp: number, p: number): void {
  const t0 = k.t0;
  const ratios = [1, 1.506, 2.217, 2.94, 3.86, 5.03];
  const gains = [0.26, 0.19, 0.14, 0.1, 0.075, 0.055];
  const decays = [1.1, 0.9, 0.7, 0.55, 0.4, 0.3];
  ratios.forEach((r, i) => partial(k, 'sine', 1150 * p * r, gains[i] * amp, 0.002, decays[i]));
  // bright click
  const src = noiseSource(k, t0, t0 + 0.05);
  const hp = filter(k, 'highpass', 5000 * Math.min(p, 3), 0.8);
  const cg = gainNode(k);
  envelope(cg.gain, t0, 0.55 * amp, 0.001, 0.025);
  src.connect(hp);
  hp.connect(cg);
  cg.connect(k.out);
  // short low body thunk
  partial(k, 'sine', 220 * p, 0.22 * amp, 0.002, 0.08);
}

function dodge(k: VoiceKit, amp: number, p: number): void {
  const t0 = k.t0;
  const dur = 0.42 / Math.sqrt(p);
  const src = noiseSource(k, t0, t0 + dur + 0.03);
  const lp = filter(k, 'lowpass', 250 * p, 0.8);
  lp.frequency.setValueAtTime(250 * p, t0);
  lp.frequency.exponentialRampToValueAtTime(1400 * p, t0 + dur * 0.4);
  lp.frequency.exponentialRampToValueAtTime(300 * p, t0 + dur);
  const g = gainNode(k);
  g.gain.setValueAtTime(EPS, t0);
  g.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.45 * amp), t0 + dur * 0.35);
  g.gain.exponentialRampToValueAtTime(EPS, t0 + dur);
  src.connect(lp);
  lp.connect(g);
  g.connect(k.out);
}

function rumble(k: VoiceKit, amp: number, p: number, durationSec = 0.2): void {
  const t0 = k.t0;
  const dur = Math.max(0.05, Math.min(3, durationSec));
  const body = gainNode(k);
  body.gain.setValueAtTime(EPS, t0);
  body.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.5 * amp), t0 + 0.012);
  body.gain.setValueAtTime(Math.max(EPS * 2, 0.5 * amp), t0 + dur);
  body.gain.exponentialRampToValueAtTime(EPS, t0 + dur + 0.08);
  // tremolo: an LFO wobbling a gain stage
  const trem = k.node(k.ctx.createGain());
  trem.gain.value = 0.65;
  const lfo = k.ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 22;
  const depth = k.node(k.ctx.createGain());
  depth.gain.value = 0.35;
  lfo.connect(depth);
  depth.connect(trem.gain);
  k.source(lfo, t0, t0 + dur + 0.1);
  trem.connect(body);
  body.connect(k.out);
  for (const [f, g] of [
    [46, 1],
    [69, 0.45],
  ] as const) {
    const o = k.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = f * p;
    const og = k.node(k.ctx.createGain());
    og.gain.value = g;
    o.connect(og);
    og.connect(trem);
    k.source(o, t0, t0 + dur + 0.1);
  }
  const src = noiseSource(k, t0, t0 + dur + 0.1);
  const lp = filter(k, 'lowpass', 140 * p, 0.7);
  const ng = k.node(k.ctx.createGain());
  ng.gain.value = 0.25;
  src.connect(lp);
  lp.connect(ng);
  ng.connect(trem);
}

function slowmo(k: VoiceKit, amp: number, p: number): void {
  const t0 = k.t0;
  const dur = 0.55;
  const o = k.ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(520 * p, t0);
  o.frequency.exponentialRampToValueAtTime(70 * p, t0 + dur);
  const og = gainNode(k);
  og.gain.setValueAtTime(EPS, t0);
  og.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.32 * amp), t0 + 0.03);
  og.gain.exponentialRampToValueAtTime(EPS, t0 + dur);
  o.connect(og);
  og.connect(k.out);
  k.source(o, t0, t0 + dur + 0.02);
  const src = noiseSource(k, t0, t0 + dur + 0.02);
  const bp = filter(k, 'bandpass', 2400 * p, 1.1);
  bp.frequency.setValueAtTime(2400 * p, t0);
  bp.frequency.exponentialRampToValueAtTime(180 * p, t0 + dur);
  const ng = gainNode(k);
  ng.gain.setValueAtTime(EPS, t0);
  ng.gain.linearRampToValueAtTime(Math.max(EPS * 2, 0.3 * amp), t0 + 0.05);
  ng.gain.exponentialRampToValueAtTime(EPS, t0 + dur);
  src.connect(bp);
  bp.connect(ng);
  ng.connect(k.out);
}

const RECIPES: Record<SfxKind, (k: VoiceKit, amp: number, pitch: number, durationSec?: number) => void> = {
  swing,
  impact,
  parry,
  dodge,
  rumble,
  slowmo,
};

// ----------------------------------------------------------------------------- public API

export function playSfx(kind: SfxKind, opts: SfxOptions = {}): void {
  try {
    const recipe = RECIPES[kind];
    if (!recipe || masterTarget() <= 0) return;
    const e = ensureEngine();
    if (!e || e.ctx.state !== 'running') return;
    const now = e.ctx.currentTime;
    const prev = lastStart[kind];
    if (prev !== undefined && now - prev >= 0 && now - prev < SFX_RETRIGGER_SEC) return;
    lastStart[kind] = now;
    const intensity = opts.intensity ?? 0.7;
    const pitch = opts.pitch ?? 1;
    const amp = Math.max(0, Math.min(2, Number.isFinite(intensity) ? intensity : 0.7));
    if (amp <= 0) return;
    const p = Math.max(0.25, Math.min(4, Number.isFinite(pitch) && pitch > 0 ? pitch : 1));
    const dur = opts.durationSec;
    beginVoice(e, kind, (k) => recipe(k, amp, p, dur !== undefined && Number.isFinite(dur) ? dur : undefined));
  } catch {
    /* never throw from audio */
  }
}

/** Cue fields playCueSound reads (the v3 extras are optional, so older callers keep working). */
export type SoundCue = Pick<FeedbackCue, 'type' | 'intensity' | 'pitch'> & Partial<Pick<FeedbackCue, 'durationFrames' | 'timeScale'>>;

/** Default rumble length (frames at 60 Hz) when a cue has no durationFrames (= CUE_DEFAULT_TICKS.rumble). */
export const RUMBLE_DEFAULT_FRAMES = 12;

const feelScale = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? 1 : Math.max(0, Math.min(2, v)));

/**
 * Plays the sound of a feedback cue (see the header for the mapping). `opts.feel` scales rumble
 * (rumbleScale) and slow-mo (slowMoScale); silent kinds do nothing.
 */
export function playCueSound(cue: SoundCue, opts: { feel?: Partial<FeelOptions> | null } = {}): void {
  const feel = opts.feel ?? null;
  switch (cue.type) {
    case 'sfx_swing':
      playSfx('swing', { intensity: cue.intensity, pitch: cue.pitch });
      return;
    case 'sfx_impact':
      playSfx('impact', { intensity: cue.intensity, pitch: cue.pitch });
      return;
    case 'rumble': {
      const k = feelScale(feel?.rumbleScale);
      const frames = cue.durationFrames !== undefined && cue.durationFrames > 0 ? cue.durationFrames : RUMBLE_DEFAULT_FRAMES;
      playSfx('rumble', { intensity: (Number.isFinite(cue.intensity) ? cue.intensity : 0) * k, pitch: cue.pitch, durationSec: frames / 60 });
      return;
    }
    case 'slow_mo': {
      const ts = cue.timeScale !== undefined && Number.isFinite(cue.timeScale) ? Math.max(0.05, Math.min(1, cue.timeScale)) : 0.3;
      const depth = (1 - ts) * feelScale(feel?.slowMoScale);
      if (depth <= 0.001) return;
      playSfx('slowmo', { intensity: Math.min(1, 0.35 + 0.65 * depth), pitch: cue.pitch });
      return;
    }
    default:
      return; // camera_shake / vfx_spark / hit_flash / screen_flash / fov_kick: visual only
  }
}

/** True for cue types that produce a sound. */
export function isSoundCue(type: FeedbackCue['type']): boolean {
  return type === 'sfx_swing' || type === 'sfx_impact' || type === 'rumble' || type === 'slow_mo';
}

/** Number of currently sounding voices (diagnostics / tests). */
export function getActiveVoiceCount(): number {
  return voices.length;
}

/** Test helper: drops the engine and all voices so a fresh (mock) AudioContext is used next time. */
export function __resetAudioForTests(): void {
  for (const v of [...voices]) disposeVoice(v);
  voices.length = 0;
  engine = null;
  engineFailed = false;
  for (const k of Object.keys(lastStart) as SfxKind[]) delete lastStart[k];
}
