import type { AudioCueDefinition } from '../content/visual-schema';

type ToneApi = typeof import('tone');
type NativeAppModule = typeof import('@capacitor/app');
type ToneSynth = InstanceType<ToneApi['Synth']>;
type ToneMembraneSynth = InstanceType<ToneApi['MembraneSynth']>;
type ToneSequence = InstanceType<ToneApi['Sequence']>;

async function operateOnAudioContext(
  context: unknown,
  operation: 'suspend' | 'resume',
): Promise<void> {
  const audioContext = context as
    { suspend?: () => Promise<void>; resume?: () => Promise<void> } | null | undefined;
  const action = audioContext?.[operation];
  if (typeof action === 'function') await action.call(context);
}

const SCALES: Record<AudioCueDefinition['scale'], string[]> = {
  dorian: ['D3', 'F3', 'G3', 'A3', 'C4', 'D4', 'A3', 'G3'],
  lydian: ['C3', 'E3', 'F#3', 'G3', 'B3', 'C4', 'G3', 'E3'],
  aeolian: ['A2', 'C3', 'D3', 'E3', 'G3', 'A3', 'E3', 'D3'],
  pentatonic: ['G3', 'A3', 'B3', 'D4', 'E4', 'D4', 'B3', 'A3'],
  major: ['D3', 'E3', 'F#3', 'A3', 'B3', 'A3', 'F#3', 'E3'],
};

export class ProceduralAudioEngine {
  private musicSynth: ToneSynth | null = null;
  private effectsSynth: ToneSynth | null = null;
  private bass: ToneMembraneSynth | null = null;
  private sequence: ToneSequence | null = null;
  private tone: ToneApi | null = null;
  private musicInstrument: AudioCueDefinition['instrument'] | null = null;
  private effectsInstrument: AudioCueDefinition['instrument'] | null = null;
  private currentMusicCue: AudioCueDefinition | null = null;
  private activeMusic = false;
  private musicCommand: Promise<boolean> = Promise.resolve(false);
  private musicRequest = 0;
  private pendingMusicCueId: string | null = null;
  private resumeTask: Promise<void> | null = null;
  private suspended = false;
  private effectsVolume = 0.24;
  private musicVolume = 0.18;
  private musicEnabled = true;
  private effectsEnabled = true;

  configure(options: {
    musicVolume: number;
    effectsVolume: number;
    musicEnabled: boolean;
    effectsEnabled: boolean;
  }): void {
    this.musicVolume = Math.max(0, Math.min(1, options.musicVolume));
    this.effectsVolume = Math.max(0, Math.min(1, options.effectsVolume));
    this.musicEnabled = options.musicEnabled;
    this.effectsEnabled = options.effectsEnabled;
    if (
      !this.musicEnabled &&
      (this.activeMusic || this.currentMusicCue || this.pendingMusicCueId)
    ) {
      this.stopMusic();
    }
    if (this.musicSynth) this.musicSynth.volume.value = this.toDecibels(this.musicVolume);
    if (this.effectsSynth) this.effectsSynth.volume.value = this.toDecibels(this.effectsVolume);
    if (this.bass) this.bass.volume.value = this.toDecibels(this.effectsVolume * 0.7);
  }

  async preview(cue: AudioCueDefinition): Promise<boolean> {
    if (cue.kind === 'music') return this.startMusic(cue);
    if (!this.effectsEnabled || typeof AudioContext === 'undefined') return false;
    try {
      const Tone = await this.getTone();
      await Tone.start();
      const volume = this.effectsVolume;
      const synth = this.getEffectsSynth(Tone, cue.instrument);
      synth.volume.value = this.toDecibels(volume);
      const notes = SCALES[cue.scale];
      const note = notes[Math.abs(cue.motif.length * 3 + cue.tempo) % notes.length]!;
      synth.triggerAttackRelease(note, cue.instrument === 'drum' ? '16n' : '8n');
      if (cue.instrument === 'drum') {
        const bass = this.getEffectsBass(Tone);
        bass.volume.value = this.toDecibels(volume * 0.7);
        bass.triggerAttackRelease('C2', '16n');
      }
      return true;
    } catch {
      return false;
    }
  }

  startAmbientMusic(cue: AudioCueDefinition): Promise<boolean> {
    if (
      !this.musicEnabled ||
      this.activeMusic ||
      this.currentMusicCue !== null ||
      this.pendingMusicCueId !== null
    ) {
      return Promise.resolve(false);
    }
    return this.startMusic(cue);
  }

  startMusic(cue: AudioCueDefinition): Promise<boolean> {
    if (!this.musicEnabled || typeof AudioContext === 'undefined') return Promise.resolve(false);
    if (this.activeMusic && this.currentMusicCue?.id === cue.id) return Promise.resolve(true);
    if (this.pendingMusicCueId === cue.id) return this.musicCommand;

    const request = ++this.musicRequest;
    this.pendingMusicCueId = cue.id;
    const command = this.musicCommand.then(async () => {
      if (request !== this.musicRequest || !this.musicEnabled) return false;
      try {
        const Tone = await this.getTone();
        await Tone.start();
        if (request !== this.musicRequest || !this.musicEnabled) return false;

        this.stopMusicState(true);
        Tone.Transport.bpm.value = cue.tempo;
        Tone.Transport.loop = true;
        Tone.Transport.loopEnd = '4m';
        const synth = this.getMusicSynth(Tone, cue.instrument);
        synth.volume.value = this.toDecibels(this.musicVolume);
        const notes = SCALES[cue.scale];
        const sequence = new Tone.Sequence(
          (time, note) => synth.triggerAttackRelease(String(note), '8n', time),
          notes,
          '8n',
        );
        this.sequence = sequence as ToneSequence;
        sequence.start(0);
        Tone.Transport.start('+0.05');
        this.currentMusicCue = cue;
        this.activeMusic = true;
        this.suspended = false;
        return true;
      } catch {
        if (request === this.musicRequest) this.stopMusicState(true);
        return false;
      }
    });
    this.musicCommand = command.finally(() => {
      if (request === this.musicRequest && this.pendingMusicCueId === cue.id)
        this.pendingMusicCueId = null;
    });
    return this.musicCommand;
  }

  stopMusic(preserveCue = false): void {
    this.musicRequest += 1;
    this.pendingMusicCueId = null;
    this.stopMusicState(preserveCue);
  }

  private stopMusicState(preserveCue = false): void {
    this.sequence?.stop();
    this.sequence?.dispose();
    this.sequence = null;
    this.tone?.Transport.stop();
    this.tone?.Transport.cancel(0);
    this.activeMusic = false;
    if (!preserveCue) this.currentMusicCue = null;
  }

  async suspend(): Promise<void> {
    if (this.suspended) return;
    this.suspended = true;
    this.stopMusic(true);
    if (!this.tone) return;
    try {
      await operateOnAudioContext(this.tone.getContext().rawContext, 'suspend');
    } catch {
      // The browser may have already closed or suspended the audio context.
    }
  }

  async resume(): Promise<void> {
    if (this.resumeTask) return this.resumeTask;
    if (!this.suspended && this.activeMusic) return;
    const cue = this.currentMusicCue;
    if (!cue || !this.musicEnabled) {
      this.suspended = false;
      return;
    }
    const task = (async () => {
      try {
        const Tone = this.tone ?? (await this.getTone());
        await operateOnAudioContext(Tone.getContext().rawContext, 'resume');
        await Tone.start();
        if (this.currentMusicCue?.id === cue.id && this.musicEnabled) await this.startMusic(cue);
      } catch {
        // Playback remains available to the next player gesture if Android suspended audio.
      } finally {
        this.suspended = false;
      }
    })();
    this.resumeTask = task.finally(() => {
      this.resumeTask = null;
    });
    return this.resumeTask;
  }

  dispose(): void {
    this.stopMusic();
    this.musicSynth?.dispose();
    this.effectsSynth?.dispose();
    this.bass?.dispose();
    this.musicSynth = null;
    this.effectsSynth = null;
    this.bass = null;
    this.musicInstrument = null;
    this.effectsInstrument = null;
  }

  private async getTone(): Promise<ToneApi> {
    this.tone ??= await import('tone');
    return this.tone;
  }

  private createSynth(Tone: ToneApi, instrument: AudioCueDefinition['instrument']): ToneSynth {
    const oscillator =
      instrument === 'bell'
        ? 'sine'
        : instrument === 'flute'
          ? 'triangle'
          : instrument === 'synth'
            ? 'sawtooth'
            : 'square';
    return new Tone.Synth({
      oscillator: { type: oscillator },
      envelope: {
        attack: instrument === 'bell' ? 0.005 : 0.015,
        decay: 0.18,
        sustain: 0.12,
        release: 0.42,
      },
    }).toDestination();
  }

  private getMusicSynth(Tone: ToneApi, instrument: AudioCueDefinition['instrument']): ToneSynth {
    if (this.musicSynth && this.musicInstrument === instrument) return this.musicSynth;
    this.musicSynth?.dispose();
    this.musicSynth = this.createSynth(Tone, instrument);
    this.musicInstrument = instrument;
    return this.musicSynth;
  }

  private getEffectsSynth(Tone: ToneApi, instrument: AudioCueDefinition['instrument']): ToneSynth {
    if (this.effectsSynth && this.effectsInstrument === instrument) return this.effectsSynth;
    this.effectsSynth?.dispose();
    this.effectsSynth = this.createSynth(Tone, instrument);
    this.effectsInstrument = instrument;
    return this.effectsSynth;
  }

  private getEffectsBass(Tone: ToneApi): ToneMembraneSynth {
    this.bass ??= new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 3 }).toDestination();
    return this.bass;
  }

  private toDecibels(volume: number): number {
    return volume <= 0 ? -Infinity : 20 * Math.log10(volume * 0.55);
  }
}

export const proceduralAudio = new ProceduralAudioEngine();

export function attachAudioLifecycle(
  engine: ProceduralAudioEngine,
  loadNativeApp: () => Promise<NativeAppModule> = () => import('@capacitor/app'),
): () => void {
  const pause = () => void engine.suspend();
  const resume = () => void engine.resume();
  const visibilityChange = () => {
    if (document.visibilityState === 'hidden') pause();
    else resume();
  };
  document.addEventListener('visibilitychange', visibilityChange);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', resume);
  let removeNativeListeners: (() => void) | undefined;
  let disposed = false;
  void loadNativeApp()
    .then(async ({ App }) => {
      const handles: Array<{ remove: () => Promise<void> }> = [];
      try {
        handles.push(await App.addListener('pause', pause));
        handles.push(await App.addListener('resume', resume));
      } catch {
        await Promise.all(handles.map((handle) => handle.remove()));
        return;
      }
      const remove = () => void Promise.all(handles.map((handle) => handle.remove()));
      if (disposed) remove();
      else removeNativeListeners = remove;
    })
    .catch(() => undefined);
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', visibilityChange);
    window.removeEventListener('pagehide', pause);
    window.removeEventListener('pageshow', resume);
    removeNativeListeners?.();
    engine.dispose();
  };
}
