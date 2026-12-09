import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioCueDefinition } from '../content/visual-schema';
import { attachAudioLifecycle, ProceduralAudioEngine } from './audio-engine';

const audioMocks = vi.hoisted(() => ({
  synths: [] as Array<{
    triggerAttackRelease: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    volume: { value: number };
  }>,
  sequences: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }>,
  transport: {
    bpm: { value: 120 },
    loop: false,
    loopEnd: '',
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
  },
  context: { suspend: vi.fn(async () => undefined), resume: vi.fn(async () => undefined) },
  appListener: vi.fn(async () => ({ remove: vi.fn() })),
  onToneStart: vi.fn(),
  startBarrier: null as Promise<void> | null,
  failStart: false,
  plainContext: false,
  wrappedContext: false,
  callbacks: [] as Array<(time: number, note: unknown) => void>,
}));

vi.mock('tone', () => {
  class TestSynth {
    volume = { value: 0 };
    triggerAttackRelease = vi.fn();
    dispose = vi.fn();
    toDestination() {
      audioMocks.synths.push(this);
      return this;
    }
  }
  class TestSequence {
    start = vi.fn();
    stop = vi.fn();
    dispose = vi.fn();
    constructor(callback: unknown, _events: unknown, _subdivision: string) {
      void _events;
      void _subdivision;
      if (typeof callback === 'function')
        audioMocks.callbacks.push(callback as (time: number, note: unknown) => void);
      audioMocks.sequences.push(this);
    }
  }
  return {
    start: vi.fn(async () => {
      audioMocks.onToneStart();
      if (audioMocks.startBarrier) await audioMocks.startBarrier;
      if (audioMocks.failStart) throw new Error('Audio indisponível');
    }),
    Synth: TestSynth,
    MembraneSynth: TestSynth,
    Sequence: TestSequence,
    Transport: audioMocks.transport,
    getContext: () => ({
      rawContext: audioMocks.plainContext
        ? {}
        : audioMocks.wrappedContext
          ? { suspend: audioMocks.context.suspend, resume: audioMocks.context.resume }
          : globalThis.AudioContext
            ? new globalThis.AudioContext()
            : {},
      suspend: audioMocks.context.suspend,
      resume: audioMocks.context.resume,
    }),
  };
});

vi.mock('@capacitor/app', () => ({ App: { addListener: audioMocks.appListener } }));

function cue(overrides: Partial<AudioCueDefinition> = {}): AudioCueDefinition {
  return {
    id: 'audio:test',
    name: 'Teste',
    kind: 'interaction',
    motif: 'oak-tap',
    scale: 'pentatonic',
    tempo: 88,
    instrument: 'plucked',
    ...overrides,
  };
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  audioMocks.synths.length = 0;
  audioMocks.sequences.length = 0;
  audioMocks.callbacks.length = 0;
  audioMocks.failStart = false;
  audioMocks.plainContext = false;
  audioMocks.wrappedContext = false;
  audioMocks.startBarrier = null;
});

describe('procedural audio service', () => {
  it('stays silent when Web Audio is unavailable', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const engine = new ProceduralAudioEngine();
    expect(await engine.preview(cue())).toBe(false);
    expect(await engine.startMusic(cue({ kind: 'music' }))).toBe(false);
    await engine.suspend();
    await engine.resume();
    expect(audioMocks.context.suspend).not.toHaveBeenCalled();
  });

  it('synthesizes instrument motifs and a drum transient without samples', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    const engine = new ProceduralAudioEngine();
    expect(await engine.preview(cue())).toBe(true);
    expect(await engine.preview(cue({ instrument: 'drum', kind: 'combat' }))).toBe(true);
    expect(await engine.preview(cue({ instrument: 'bell', scale: 'lydian', kind: 'reward' }))).toBe(
      true,
    );
    expect(await engine.preview(cue({ instrument: 'synth', kind: 'combat' }))).toBe(true);
    expect(audioMocks.synths.length).toBeGreaterThanOrEqual(3);
    expect(
      audioMocks.synths.some((synth) => synth.triggerAttackRelease.mock.calls.length > 0),
    ).toBe(true);
    engine.configure({
      musicEnabled: true,
      effectsEnabled: false,
      musicVolume: 0.4,
      effectsVolume: 0.2,
    });
    expect(await engine.preview(cue())).toBe(false);
    engine.dispose();
  });

  it('starts ambient music once and keeps the music and effects gain paths independent', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn(async () => undefined);
        resume = vi.fn(async () => undefined);
      },
    );
    const engine = new ProceduralAudioEngine();
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.18,
      effectsVolume: 0.24,
    });
    const music = cue({ id: 'music:frontier', kind: 'music', instrument: 'flute' });
    const initialStart = engine.startAmbientMusic(music);
    expect(engine.startMusic(music)).toBe(initialStart);
    expect(await initialStart).toBe(true);
    expect(await engine.startAmbientMusic(music)).toBe(false);
    expect(audioMocks.transport.start).toHaveBeenCalledWith('+0.05');
    expect(audioMocks.sequences[0]?.start).toHaveBeenCalledWith(0);

    const musicSynth = audioMocks.synths[0]!;
    const musicGain = musicSynth.volume.value;
    expect(await engine.preview(cue({ instrument: 'bell' }))).toBe(true);
    expect(await engine.preview(cue())).toBe(true);
    expect(await engine.preview(cue())).toBe(true);
    const effectsSynth = audioMocks.synths[2]!;
    expect(effectsSynth).not.toBe(musicSynth);
    expect(musicSynth.volume.value).toBe(musicGain);
    expect(effectsSynth.volume.value).toBeCloseTo(20 * Math.log10(0.24 * 0.55));

    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.1,
      effectsVolume: 0.3,
    });
    expect(musicSynth.volume.value).toBeCloseTo(20 * Math.log10(0.1 * 0.55));
    expect(effectsSynth.volume.value).toBeCloseTo(20 * Math.log10(0.3 * 0.55));
    engine.dispose();
  });

  it('loops musical motifs, applies independent volume settings, and resumes across lifecycle suspension', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn(async () => undefined);
        resume = vi.fn(async () => undefined);
      },
    );
    const engine = new ProceduralAudioEngine();
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.8,
      effectsVolume: 0.2,
    });
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0,
      effectsVolume: 0.6,
    });
    const music = cue({ kind: 'music', scale: 'aeolian', instrument: 'flute', tempo: 62 });
    expect(await engine.startMusic(music)).toBe(true);
    expect(audioMocks.transport.bpm.value).toBe(62);
    expect(audioMocks.transport.loop).toBe(true);
    expect(audioMocks.sequences).toHaveLength(1);
    expect(await engine.preview(music)).toBe(true);
    audioMocks.callbacks[0]?.(0, 'A2');
    expect(audioMocks.synths.at(-1)?.triggerAttackRelease).toHaveBeenCalledWith('A2', '8n', 0);
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.25,
      effectsVolume: 0.4,
    });
    await engine.suspend();
    expect(audioMocks.sequences[0]?.stop).toHaveBeenCalled();
    await engine.resume();
    expect(audioMocks.sequences).toHaveLength(2);
    engine.configure({
      musicEnabled: false,
      effectsEnabled: false,
      musicVolume: 0.3,
      effectsVolume: 0.2,
    });
    expect(await engine.startMusic(music)).toBe(false);
    engine.dispose();
    expect(audioMocks.transport.cancel).toHaveBeenCalled();
  });

  it('resumes the native Web Audio context after returning to the foreground', async () => {
    const contexts: Array<{ suspend: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn> }> =
      [];
    class NativeAudioContextMock {
      suspend = vi.fn(async () => undefined);
      resume = vi.fn(async () => undefined);
      constructor() {
        contexts.push(this);
      }
    }
    vi.stubGlobal('AudioContext', NativeAudioContextMock);
    const engine = new ProceduralAudioEngine();
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.5,
      effectsVolume: 0.5,
    });
    expect(await engine.startMusic(cue({ kind: 'music' }))).toBe(true);
    await engine.suspend();
    expect(contexts.at(-1)?.suspend).toHaveBeenCalledOnce();
    await engine.resume();
    expect(contexts.at(-1)?.resume).toHaveBeenCalledOnce();
    expect(audioMocks.sequences).toHaveLength(2);
    await engine.resume();
    expect(contexts.at(-1)?.resume).toHaveBeenCalledOnce();
    expect(audioMocks.sequences).toHaveLength(2);
    engine.dispose();
  });

  it('lazily restores an existing score when the Tone runtime has not been loaded yet', async () => {
    class NativeAudioContextMock {
      suspend = vi.fn(async () => undefined);
      resume = vi.fn(async () => undefined);
    }
    vi.stubGlobal('AudioContext', NativeAudioContextMock);
    const engine = new ProceduralAudioEngine();
    (engine as unknown as { currentMusicCue: AudioCueDefinition | null }).currentMusicCue = cue({
      kind: 'music',
    });
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.5,
      effectsVolume: 0.5,
    });

    const firstResume = engine.resume();
    await Promise.all([firstResume, engine.resume()]);

    expect(audioMocks.transport.start).toHaveBeenCalled();
    expect(audioMocks.sequences).toHaveLength(1);
    engine.dispose();
  });

  it('keeps a restored score paused when Web Audio is unavailable', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const engine = new ProceduralAudioEngine();
    (engine as unknown as { currentMusicCue: AudioCueDefinition | null }).currentMusicCue = cue({
      kind: 'music',
    });
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.5,
      effectsVolume: 0.5,
    });

    await expect(engine.resume()).resolves.toBeUndefined();

    expect(audioMocks.transport.start).not.toHaveBeenCalled();
    expect(audioMocks.sequences).toHaveLength(0);
    engine.dispose();
  });

  it('keeps audio optional when synthesis fails and avoids resuming a disabled score', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    const engine = new ProceduralAudioEngine();
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.4,
      effectsVolume: 0.4,
    });
    const music = cue({ kind: 'music' });
    audioMocks.failStart = true;
    expect(await engine.preview(cue())).toBe(false);
    expect(await engine.startMusic(music)).toBe(false);
    audioMocks.failStart = false;
    expect(await engine.startMusic(music)).toBe(true);
    await engine.suspend();
    engine.configure({
      musicEnabled: false,
      effectsEnabled: true,
      musicVolume: 0.4,
      effectsVolume: 0.4,
    });
    await engine.resume();
    expect(audioMocks.sequences).toHaveLength(1);
    engine.dispose();
  });

  it('cancels a score while Tone is unlocking the Android audio context', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    let releaseStart: () => void = () => undefined;
    audioMocks.startBarrier = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const engine = new ProceduralAudioEngine();
    const starting = engine.startMusic(cue({ kind: 'music' }));
    await vi.waitFor(() => expect(audioMocks.onToneStart).toHaveBeenCalledOnce());
    engine.stopMusic();
    releaseStart();
    await expect(starting).resolves.toBe(false);
    engine.dispose();
  });

  it('cancels a queued score before Tone starts and when unlocking rejects', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    const engine = new ProceduralAudioEngine();
    const queued = engine.startMusic(cue({ kind: 'music' }));
    engine.configure({
      musicEnabled: false,
      effectsEnabled: true,
      musicVolume: 0.18,
      effectsVolume: 0.24,
    });
    await expect(queued).resolves.toBe(false);

    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.18,
      effectsVolume: 0.24,
    });
    let releaseStart: () => void = () => undefined;
    audioMocks.startBarrier = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const unlocking = engine.startMusic(cue({ id: 'music:rejected', kind: 'music' }));
    await vi.waitFor(() => expect(audioMocks.onToneStart).toHaveBeenCalledOnce());
    engine.stopMusic();
    audioMocks.failStart = true;
    releaseStart();
    await expect(unlocking).resolves.toBe(false);
    engine.dispose();
  });

  it('does not restore a score disabled while Android is resuming audio', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn(async () => undefined);
      },
    );
    let releaseStart: () => void = () => undefined;
    audioMocks.startBarrier = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const engine = new ProceduralAudioEngine();
    (engine as unknown as { currentMusicCue: AudioCueDefinition | null }).currentMusicCue = cue({
      kind: 'music',
    });
    engine.configure({
      musicEnabled: true,
      effectsEnabled: true,
      musicVolume: 0.18,
      effectsVolume: 0.24,
    });
    const restoring = engine.resume();
    await vi.waitFor(() => expect(audioMocks.onToneStart).toHaveBeenCalledOnce());
    engine.configure({
      musicEnabled: false,
      effectsEnabled: true,
      musicVolume: 0.18,
      effectsVolume: 0.24,
    });
    releaseStart();
    await restoring;
    expect(audioMocks.sequences).toHaveLength(0);
    engine.dispose();
  });

  it('suspends and resumes Tone audio-context wrappers without native instanceof checks', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    audioMocks.wrappedContext = true;
    const engine = new ProceduralAudioEngine();
    expect(await engine.startMusic(cue({ kind: 'music' }))).toBe(true);
    await expect(engine.suspend()).resolves.toBeUndefined();
    await expect(engine.resume()).resolves.toBeUndefined();
    expect(audioMocks.context.suspend).toHaveBeenCalledOnce();
    expect(audioMocks.context.resume).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it('tolerates an audio wrapper without lifecycle methods', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    audioMocks.plainContext = true;
    const engine = new ProceduralAudioEngine();
    expect(await engine.startMusic(cue({ kind: 'music' }))).toBe(true);
    await expect(engine.suspend()).resolves.toBeUndefined();
    await expect(engine.resume()).resolves.toBeUndefined();
    engine.dispose();
  });

  it('suspends, resumes and removes browser and native lifecycle listeners', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        suspend = vi.fn();
        resume = vi.fn();
      },
    );
    const engine = new ProceduralAudioEngine();
    const suspend = vi.spyOn(engine, 'suspend');
    const resume = vi.spyOn(engine, 'resume');
    const cleanup = attachAudioLifecycle(engine);
    await vi.waitFor(() => {
      expect(audioMocks.appListener).toHaveBeenCalledWith('pause', expect.any(Function));
      expect(audioMocks.appListener).toHaveBeenCalledWith('resume', expect.any(Function));
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    expect(suspend).toHaveBeenCalledTimes(2);
    expect(resume).toHaveBeenCalledTimes(2);
    cleanup();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(suspend).toHaveBeenCalledTimes(2);
  });

  it('removes a native pause listener that resolves after Atelier cleanup', async () => {
    let release: (handle: { remove: () => void }) => void = () => undefined;
    const remove = vi.fn();
    audioMocks.appListener.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }) as never,
    );
    const cleanup = attachAudioLifecycle(new ProceduralAudioEngine());
    cleanup();
    await vi.waitFor(() => expect(audioMocks.appListener).toHaveBeenCalledOnce());
    release({ remove });
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
  });

  it('silently tolerates unavailable native lifecycle plugins', async () => {
    audioMocks.appListener.mockRejectedValueOnce(new Error('Native listener unavailable'));
    const cleanup = attachAudioLifecycle(new ProceduralAudioEngine());
    await vi.waitFor(() => expect(audioMocks.appListener).toHaveBeenCalledOnce());
    cleanup();
  });

  it('silently tolerates a native lifecycle plugin import failure', async () => {
    const loadNativeApp = vi.fn(async () => {
      throw new Error('Native plugin unavailable');
    });
    const cleanup = attachAudioLifecycle(new ProceduralAudioEngine(), loadNativeApp);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadNativeApp).toHaveBeenCalledOnce();
    cleanup();
  });

  it('removes an installed pause listener if native resume registration fails', async () => {
    const remove = vi.fn(async () => undefined);
    audioMocks.appListener
      .mockResolvedValueOnce({ remove })
      .mockRejectedValueOnce(new Error('Native resume listener unavailable'));
    const cleanup = attachAudioLifecycle(new ProceduralAudioEngine());
    await vi.waitFor(() => expect(audioMocks.appListener).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    cleanup();
  });
});
