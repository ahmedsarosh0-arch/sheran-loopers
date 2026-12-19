import { RhythmPattern } from '../types/looper';

export const RHYTHM_PATTERNS: RhythmPattern[] = [
  {
    id: 'rock-basic',
    name: '01 Rock Basic',
    genre: 'Rock',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [1, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0.6, 0, 0, 0, 0, 0],
    snare:   [0, 0, 0, 0, 0.95, 0, 0, 0, 0, 0, 0, 0, 0.95, 0, 0, 0],
    hat:     [0.8, 0, 0.5, 0, 0.75, 0, 0.5, 0, 0.8, 0, 0.5, 0, 0.75, 0, 0.45, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.45],
  },
  {
    id: 'rock-drive',
    name: '02 Rock Drive',
    genre: 'Rock',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [1, 0, 0, 0, 0, 0, 0.7, 0, 0.95, 0, 0.65, 0, 0, 0, 0.4, 0],
    snare:   [0, 0, 0, 0, 1, 0, 0, 0.25, 0, 0, 0, 0, 1, 0, 0, 0.3],
    hat:     [0.85, 0.35, 0.6, 0.35, 0.8, 0.35, 0.6, 0.35, 0.85, 0.35, 0.6, 0.35, 0.8, 0.35, 0.6, 0.4],
  },
  {
    id: 'funk-pocket',
    name: '03 Funk Pocket',
    genre: 'Funk',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [1, 0, 0, 0.55, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0.45, 0, 0],
    snare:   [0, 0, 0, 0, 0.95, 0, 0, 0.35, 0, 0.25, 0, 0, 0.95, 0, 0, 0.4],
    hat:     [0.85, 0.3, 0.65, 0.3, 0.8, 0.3, 0.6, 0.3, 0.85, 0.3, 0.65, 0.3, 0.8, 0.3, 0.65, 0.3],
    openHat: [0, 0, 0, 0, 0, 0, 0.55, 0, 0, 0, 0, 0, 0, 0, 0.55, 0],
  },
  {
    id: 'blues-shuffle',
    name: '04 Blues Shuffle',
    genre: 'Blues',
    beatsPerBar: 4,
    subdivision: 3,
    steps: 12,
    kick:    [1, 0, 0, 0, 0, 0.45, 0.9, 0, 0, 0, 0, 0.45],
    snare:   [0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0.9, 0, 0],
    ride:    [0.8, 0, 0.45, 0.75, 0, 0.45, 0.8, 0, 0.45, 0.75, 0, 0.5],
    hat:     [0, 0, 0, 0.55, 0, 0, 0, 0, 0, 0.55, 0, 0],
  },
  {
    id: 'indie-strum',
    name: '05 Indie Acoustic',
    genre: 'Pop',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [1, 0, 0, 0, 0, 0, 0.65, 0, 0, 0, 0.85, 0, 0, 0, 0, 0],
    snare:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim:     [0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0],
    shaker:  [0.7, 0.3, 0.5, 0.35, 0.75, 0.3, 0.5, 0.35, 0.7, 0.3, 0.5, 0.35, 0.75, 0.3, 0.5, 0.35],
    hat:     [0.5, 0, 0.3, 0, 0.55, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0.55, 0, 0.3, 0],
  },
  {
    id: 'bossa-nova',
    name: '06 Bossa Nova',
    genre: 'Latin',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [0.9, 0, 0, 0.6, 0.85, 0, 0, 0.6, 0.9, 0, 0, 0.6, 0.85, 0, 0, 0.5],
    snare:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim:     [0.85, 0, 0, 0.75, 0, 0, 0.8, 0, 0, 0, 0.8, 0, 0, 0.75, 0, 0],
    shaker:  [0.55, 0.3, 0.5, 0.3, 0.6, 0.3, 0.5, 0.3, 0.55, 0.3, 0.5, 0.3, 0.6, 0.3, 0.5, 0.3],
    hat:     [0.45, 0, 0.3, 0, 0.45, 0, 0.3, 0, 0.45, 0, 0.3, 0, 0.45, 0, 0.3, 0],
  },
  {
    id: 'reggae-drop',
    name: '07 Reggae One Drop',
    genre: 'Reggae',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
    snare:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim:     [0, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0.4, 0],
    hat:     [0.45, 0, 0.75, 0, 0.45, 0, 0.75, 0, 0.45, 0, 0.75, 0, 0.45, 0, 0.7, 0.35],
    openHat: [0, 0, 0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'house-four',
    name: '08 Four On Floor',
    genre: 'Electronic',
    beatsPerBar: 4,
    subdivision: 4,
    steps: 16,
    kick:    [1, 0, 0, 0, 0.95, 0, 0, 0, 1, 0, 0, 0, 0.95, 0, 0, 0],
    snare:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    clap:    [0, 0, 0, 0, 0.85, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0],
    hat:     [0.4, 0, 0.35, 0, 0.4, 0, 0.35, 0, 0.4, 0, 0.35, 0, 0.4, 0, 0.35, 0],
    openHat: [0, 0, 0.75, 0, 0, 0, 0.75, 0, 0, 0, 0.75, 0, 0, 0, 0.75, 0],
  },
  {
    id: 'waltz-34',
    name: '09 Waltz 3/4',
    genre: 'Folk',
    beatsPerBar: 3,
    subdivision: 4,
    steps: 12,
    kick:    [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snare:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim:     [0, 0, 0, 0, 0.75, 0, 0, 0, 0.7, 0, 0, 0],
    hat:     [0.65, 0, 0.35, 0, 0.6, 0, 0.35, 0, 0.6, 0, 0.35, 0],
  },
  {
    id: 'metro-44',
    name: '10 Metro Click',
    genre: 'Guide',
    beatsPerBar: 4,
    subdivision: 1,
    steps: 4,
    kick:    [0, 0, 0, 0],
    snare:   [0, 0, 0, 0],
    hat:     [0, 0, 0, 0],
    rim:     [1, 0.6, 0.6, 0.6],
  },
];

export function getPatternById(id: string): RhythmPattern {
  return RHYTHM_PATTERNS.find((p) => p.id === id) ?? RHYTHM_PATTERNS[0];
}

export class RhythmSynth {
  private ctx: AudioContext;
  private output: GainNode;
  private noiseBuffer: AudioBuffer;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.output = ctx.createGain();
    this.output.gain.value = 0.75;
    this.output.connect(destination);
    this.noiseBuffer = this.createNoiseBuffer();
  }

  public setLevel(level: number) {
    const now = this.ctx.currentTime;
    this.output.gain.setTargetAtTime(Math.max(0, Math.min(1.5, level)), now, 0.015);
  }

  private createNoiseBuffer(): AudioBuffer {
    const length = Math.floor(this.ctx.sampleRate * 0.5);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public triggerStep(pattern: RhythmPattern, stepIndex: number, time: number) {
    const s = stepIndex % pattern.steps;
    const isAccentClick = pattern.id === 'metro-44';

    if (pattern.kick[s] > 0) this.playKick(time, pattern.kick[s]);
    if (pattern.snare[s] > 0) this.playSnare(time, pattern.snare[s]);
    if (pattern.hat[s] > 0) this.playHat(time, pattern.hat[s], false);
    if (pattern.openHat && pattern.openHat[s] > 0) this.playHat(time, pattern.openHat[s], true);
    if (pattern.rim && pattern.rim[s] > 0) {
      if (isAccentClick) {
        this.playClick(time, pattern.rim[s], s === 0);
      } else {
        this.playRim(time, pattern.rim[s]);
      }
    }
    if (pattern.clap && pattern.clap[s] > 0) this.playClap(time, pattern.clap[s]);
    if (pattern.ride && pattern.ride[s] > 0) this.playRide(time, pattern.ride[s]);
    if (pattern.shaker && pattern.shaker[s] > 0) this.playShaker(time, pattern.shaker[s]);
  }

  private playKick(time: number, vel: number) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.75 * vel, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

    osc.connect(gain);
    gain.connect(this.output);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  private playSnare(time: number, vel: number) {
    // Body tone
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.08);
    oscGain.gain.setValueAtTime(0.32 * vel, time);
    oscGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
    osc.connect(oscGain);
    oscGain.connect(this.output);
    osc.start(time);
    osc.stop(time + 0.12);

    // Wire noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 0.8;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45 * vel, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.output);
    noise.start(time);
    noise.stop(time + 0.17);
  }

  private playHat(time: number, vel: number, open: boolean) {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = open ? 6500 : 8200;
    const gain = this.ctx.createGain();
    const decay = open ? 0.22 : 0.055;
    gain.gain.setValueAtTime(0.22 * vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
    noise.connect(hp);
    hp.connect(gain);
    gain.connect(this.output);
    noise.start(time);
    noise.stop(time + decay + 0.01);
  }

  private playRide(time: number, vel: number) {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 5400;
    bp.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18 * vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.output);
    noise.start(time);
    noise.stop(time + 0.3);
  }

  private playShaker(time: number, vel: number) {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 7200;
    bp.Q.value = 2.0;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.14 * vel, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.065);
    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.output);
    noise.start(time);
    noise.stop(time + 0.075);
  }

  private playRim(time: number, vel: number) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(840, time);
    osc.frequency.exponentialRampToValueAtTime(340, time + 0.032);
    gain.gain.setValueAtTime(0.28 * vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
    osc.connect(gain);
    gain.connect(this.output);
    osc.start(time);
    osc.stop(time + 0.05);
  }

  private playClap(time: number, vel: number) {
    const offsets = [0, 0.012, 0.024];
    offsets.forEach((off, idx) => {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1450;
      bp.Q.value = 1.2;
      const gain = this.ctx.createGain();
      const t = time + off;
      const decay = idx === 2 ? 0.14 : 0.03;
      gain.gain.setValueAtTime(0.28 * vel, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + decay);
      noise.connect(bp);
      bp.connect(gain);
      gain.connect(this.output);
      noise.start(t);
      noise.stop(t + decay + 0.01);
    });
  }

  private playClick(time: number, vel: number, accent: boolean) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, time);
    gain.gain.setValueAtTime(0.32 * vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.038);
    osc.connect(gain);
    gain.connect(this.output);
    osc.start(time);
    osc.stop(time + 0.045);
  }
}
