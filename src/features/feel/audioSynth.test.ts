import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetAudioForTests,
  AUDIO_STORAGE_KEY,
  getActiveVoiceCount,
  MAX_SFX_VOICES,
  playCueSound,
  playSfx,
  resumeAudio,
  SFX_RETRIGGER_SEC,
  useAudioSettings,
} from './audioSynth';

// ----------------------------------------------------------------------------- Web Audio mock

class MockParam {
  value: number;
  calls: string[] = [];
  constructor(v = 0) {
    this.value = v;
  }
  setValueAtTime(v: number) {
    this.calls.push('set');
    this.value = v;
  }
  linearRampToValueAtTime(v: number) {
    this.calls.push('lin');
    this.value = v;
  }
  exponentialRampToValueAtTime(v: number) {
    if (!(v > 0)) throw new RangeError('exponential ramp to non-positive value');
    this.calls.push('exp');
    this.value = v;
  }
  setTargetAtTime(v: number) {
    this.calls.push('target');
    this.value = v;
  }
  cancelScheduledValues() {}
}

class MockNode {
  kind: string;
  connections: unknown[] = [];
  disconnected = false;
  constructor(kind: string) {
    this.kind = kind;
  }
  connect(n: unknown) {
    this.connections.push(n);
    return n;
  }
  disconnect() {
    this.disconnected = true;
  }
}

class MockSource extends MockNode {
  onended: (() => void) | null = null;
  started = false;
  stopped = false;
  frequency = new MockParam(440);
  type = 'sine';
  buffer: unknown = null;
  loop = false;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
}

let created: MockNode[] = [];
let ctxCount = 0;

class MockAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = new MockNode('destination');
  constructor() {
    ctxCount++;
    instances.push(this);
  }
  private track<T extends MockNode>(n: T) {
    created.push(n);
    return n;
  }
  createGain() {
    return this.track(Object.assign(new MockNode('gain'), { gain: new MockParam(1) }));
  }
  createDynamicsCompressor() {
    return this.track(
      Object.assign(new MockNode('compressor'), {
        threshold: new MockParam(),
        knee: new MockParam(),
        ratio: new MockParam(),
        attack: new MockParam(),
        release: new MockParam(),
      }),
    );
  }
  createBiquadFilter() {
    return this.track(Object.assign(new MockNode('filter'), { type: 'lowpass', frequency: new MockParam(350), Q: new MockParam(1) }));
  }
  createOscillator() {
    return this.track(Object.assign(new MockSource('osc')));
  }
  createBufferSource() {
    return this.track(new MockSource('buffer'));
  }
  createBuffer(_ch: number, len: number) {
    const data = new Float32Array(len);
    return { getChannelData: () => data };
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
}
let instances: MockAudioContext[] = [];

const w = window as unknown as { AudioContext?: unknown };
const sources = () => created.filter((n): n is MockSource => n instanceof MockSource);
const master = () => created.find((n) => n.kind === 'gain') as MockNode & { gain: MockParam };

describe('audioSynth without Web Audio (jsdom)', () => {
  beforeEach(() => __resetAudioForTests());

  it('is a silent no-op and never throws', async () => {
    expect(w.AudioContext).toBeUndefined();
    const err = vi.spyOn(console, 'error');
    expect(() => playSfx('swing')).not.toThrow();
    expect(() => playSfx('impact', { intensity: 5, pitch: -1 })).not.toThrow();
    expect(() => playCueSound({ type: 'sfx_impact', intensity: 1 })).not.toThrow();
    await expect(resumeAudio()).resolves.toBeUndefined();
    expect(getActiveVoiceCount()).toBe(0);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('audioSynth with a mocked AudioContext', () => {
  beforeEach(() => {
    __resetAudioForTests();
    created = [];
    instances = [];
    ctxCount = 0;
    w.AudioContext = MockAudioContext;
    useAudioSettings.setState({ muted: false, volume: 0.6 });
  });
  afterEach(() => {
    __resetAudioForTests();
    delete w.AudioContext;
  });

  it('lazily creates one context and builds a graph per kind', () => {
    expect(ctxCount).toBe(0);
    playSfx('swing');
    expect(ctxCount).toBe(1);
    const swingSources = sources();
    expect(swingSources.length).toBeGreaterThan(0);
    expect(swingSources.every((s) => s.started && s.stopped)).toBe(true);
    expect(created.some((n) => n.kind === 'filter')).toBe(true);

    for (const kind of ['impact', 'parry', 'dodge'] as const) {
      const before = created.length;
      playSfx(kind, { intensity: 0.9, pitch: 1.2 });
      expect(created.length).toBeGreaterThan(before);
    }
    expect(ctxCount).toBe(1);
    // impact and parry use several oscillators (punch + overtones / partials)
    expect(created.filter((n) => n.kind === 'osc').length).toBeGreaterThanOrEqual(1 + 4 + 6 + 1);
    expect(getActiveVoiceCount()).toBe(4);
  });

  it('master gain follows volume and mute; muted playback creates no voices', () => {
    playSfx('impact');
    const m = master();
    expect(m.gain.value).toBeCloseTo(0.6);
    useAudioSettings.getState().setVolume(0.25);
    expect(m.gain.value).toBeCloseTo(0.25);
    useAudioSettings.getState().toggleMuted();
    expect(useAudioSettings.getState().muted).toBe(true);
    expect(m.gain.value).toBe(0);
    const n = created.length;
    playSfx('swing');
    expect(created.length).toBe(n);
    useAudioSettings.getState().setMuted(false);
    expect(m.gain.value).toBeCloseTo(0.25);
    useAudioSettings.getState().setVolume(4);
    expect(useAudioSettings.getState().volume).toBe(1);
    expect(JSON.parse(window.localStorage.getItem(AUDIO_STORAGE_KEY)!)).toEqual({ muted: false, volume: 1 });
  });

  it('limits voices, throttles retriggers and disconnects nodes when sources end', () => {
    const ctx = () => instances[0];
    playSfx('swing');
    // same kind at the same time: throttled
    for (let i = 0; i < 50; i++) playSfx('swing');
    expect(getActiveVoiceCount()).toBe(1);
    // many voices over time: capped
    for (let i = 0; i < 100; i++) {
      ctx().currentTime += SFX_RETRIGGER_SEC + 0.001;
      playSfx(i % 2 ? 'impact' : 'parry');
    }
    expect(getActiveVoiceCount()).toBe(MAX_SFX_VOICES);
    // stolen voices were stopped and disconnected
    const stolen = sources().filter((s) => s.disconnected);
    expect(stolen.length).toBeGreaterThan(0);
    expect(stolen.every((s) => s.stopped)).toBe(true);

    // ending every live source releases the voices and their nodes
    for (const s of sources()) s.onended?.();
    expect(getActiveVoiceCount()).toBe(0);
    expect(sources().every((s) => s.disconnected)).toBe(true);
  });

  it('skips while the context is suspended and resumeAudio resumes it', async () => {
    playSfx('swing');
    const ctx = instances[0];
    ctx.state = 'suspended';
    ctx.currentTime += 1;
    const n = created.length;
    playSfx('impact');
    expect(created.length).toBe(n);
    await resumeAudio();
    expect(ctx.state).toBe('running');
    playSfx('impact');
    expect(created.length).toBeGreaterThan(n);
  });

  it('playCueSound maps SFX cues and ignores camera shake / vfx', () => {
    playCueSound({ type: 'camera_shake', intensity: 1 });
    playCueSound({ type: 'vfx_spark', intensity: 1 });
    expect(ctxCount).toBe(0);
    playCueSound({ type: 'sfx_swing', intensity: 0.5, pitch: 1.5 });
    expect(getActiveVoiceCount()).toBe(1);
    instances[0].currentTime += 1;
    playCueSound({ type: 'sfx_impact', intensity: 0.5 });
    expect(getActiveVoiceCount()).toBe(2);
  });
});
