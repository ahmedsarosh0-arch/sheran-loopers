export type HumNotchMode = 'off' | '50hz' | '60hz';

export interface NoiseRemoverConfig {
  enabled: boolean;
  strength: number; // 0..1 (0 = bypass, 1 = maximum studio noise removal)
  humNotch: HumNotchMode;
  autoCalibrate: boolean;
}

export const DEFAULT_NOISE_CONFIG: NoiseRemoverConfig = {
  enabled: true,
  strength: 0.78,
  humNotch: '60hz',
  autoCalibrate: true,
};

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

class StereoBiquad {
  private x1L = 0;
  private x2L = 0;
  private y1L = 0;
  private y2L = 0;
  private x1R = 0;
  private x2R = 0;
  private y1R = 0;
  private y2R = 0;
  private c: BiquadCoeffs = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };

  public setHighPass(freq: number, q: number, sampleRate: number) {
    const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.42)) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const a0 = 1 + alpha;
    this.c = {
      b0: ((1 + cos) / 2) / a0,
      b1: (-(1 + cos)) / a0,
      b2: ((1 + cos) / 2) / a0,
      a1: (-2 * cos) / a0,
      a2: (1 - alpha) / a0,
    };
  }

  public setNotch(freq: number, q: number, sampleRate: number) {
    const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const a0 = 1 + alpha;
    this.c = {
      b0: 1 / a0,
      b1: (-2 * cos) / a0,
      b2: 1 / a0,
      a1: (-2 * cos) / a0,
      a2: (1 - alpha) / a0,
    };
  }

  public process(inL: number, inR: number): [number, number] {
    const { b0, b1, b2, a1, a2 } = this.c;
    const yL = b0 * inL + b1 * this.x1L + b2 * this.x2L - a1 * this.y1L - a2 * this.y2L;
    this.x2L = this.x1L;
    this.x1L = inL;
    this.y2L = this.y1L;
    this.y1L = yL;

    const yR = b0 * inR + b1 * this.x1R + b2 * this.x2R - a1 * this.y1R - a2 * this.y2R;
    this.x2R = this.x1R;
    this.x1R = inR;
    this.y2R = this.y1R;
    this.y1R = yR;

    return [yL, yR];
  }

  public reset() {
    this.x1L = this.x2L = this.y1L = this.y2L = 0;
    this.x1R = this.x2R = this.y1R = this.y2R = 0;
  }
}

// Fast in-place iterative Radix-2 Cooley-Tukey FFT (power-of-two N)
class Radix2FFT {
  public readonly size: number;
  private readonly bitRev: Uint16Array;
  private readonly cosTable: Float32Array;
  private readonly sinTable: Float32Array;

  constructor(size: number) {
    this.size = size;
    const levels = Math.log2(size) | 0;
    this.bitRev = new Uint16Array(size);
    for (let i = 0; i < size; i++) {
      let x = i;
      let y = 0;
      for (let j = 0; j < levels; j++) {
        y = (y << 1) | (x & 1);
        x >>>= 1;
      }
      this.bitRev[i] = y;
    }
    this.cosTable = new Float32Array(size / 2);
    this.sinTable = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      const ang = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(ang);
      this.sinTable[i] = Math.sin(ang);
    }
  }

  public transform(real: Float32Array, imag: Float32Array, inverse = false) {
    const n = this.size;
    // Bit-reversal permutation
    for (let i = 0; i < n; i++) {
      const j = this.bitRev[i];
      if (j > i) {
        const tr = real[i];
        real[i] = real[j];
        real[j] = tr;
        const ti = imag[i];
        imag[i] = imag[j];
        imag[j] = ti;
      }
    }

    const sign = inverse ? -1 : 1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >>> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const tableIdx = k * step;
          const wr = this.cosTable[tableIdx];
          const wi = sign * this.sinTable[tableIdx];
          const evenIdx = i + k;
          const oddIdx = evenIdx + half;
          const or = real[oddIdx];
          const oi = imag[oddIdx];
          const tr = wr * or - wi * oi;
          const ti = wr * oi + wi * or;
          real[oddIdx] = real[evenIdx] - tr;
          imag[oddIdx] = imag[evenIdx] - ti;
          real[evenIdx] += tr;
          imag[evenIdx] += ti;
        }
      }
    }

    if (inverse) {
      const invN = 1 / n;
      for (let i = 0; i < n; i++) {
        real[i] *= invN;
        imag[i] *= invN;
      }
    }
  }
}

/**
 * Multi-stage real-time STFT Spectral Subtraction + Wiener Noise Remover:
 * 1. Sub-bass HPF (cuts AC rumble, desk bumps, wind)
 * 2. Harmonic mains hum notch bank (50/60 Hz, 2nd & 3rd harmonics)
 * 3. 512-point Overlap-Add Hann-windowed STFT with per-bin minimum-statistics noise estimation
 *    and temporally smoothed Wiener spectral attenuation (removes fan, hiss & AC noise EVEN WHILE PLAYING!)
 * 4. Soft-knee adaptive silence gate with hysteresis (clamps quiet loop pauses down to -48 dB)
 */
export class AdaptiveNoiseRemover {
  private static readonly FFT_SIZE = 512;
  private static readonly HOP = 256; // 50% overlap (sqrt-Hann satisfies COLA cleanly)
  private static readonly BINS = 257; // FFT_SIZE / 2 + 1

  private sampleRate: number;
  private config: NoiseRemoverConfig;

  private hpf = new StereoBiquad();
  private notch1 = new StereoBiquad();
  private notch2 = new StereoBiquad();
  private notch3 = new StereoBiquad();

  private fft = new Radix2FFT(AdaptiveNoiseRemover.FFT_SIZE);
  private win = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);

  // STFT sliding frame buffers
  private inFrameL = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private inFrameR = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private olaOutL = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private olaOutR = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private hopOutL = new Float32Array(AdaptiveNoiseRemover.HOP);
  private hopOutR = new Float32Array(AdaptiveNoiseRemover.HOP);
  private hopPos = 0;

  // Scratch FFT arrays (zero GC allocations during audio callback)
  private realL = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private imagL = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private realR = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);
  private imagR = new Float32Array(AdaptiveNoiseRemover.FFT_SIZE);

  // Per-bin noise spectrum & smoothed Wiener gains
  private noiseMag = new Float32Array(AdaptiveNoiseRemover.BINS);
  private smoothGain = new Float32Array(AdaptiveNoiseRemover.BINS);
  private smoothMag = new Float32Array(AdaptiveNoiseRemover.BINS);
  private binInitialized = false;
  private warmUpFrames = 0;

  // Manual room calibration accumulator
  private calibrateFramesLeft = 0;
  private calibrateSumMag = new Float32Array(AdaptiveNoiseRemover.BINS);
  private calibrateFramesTotal = 0;

  // Post-spectral silence gate state
  private broadbandFloor = 0.015;
  private gateEnv = 0;
  private gateGain = 1;
  private gateHold = 0;
  private currentReductionDb = 0;

  constructor(sampleRate = 44100, initialConfig: NoiseRemoverConfig = DEFAULT_NOISE_CONFIG) {
    this.sampleRate = sampleRate;
    this.config = { ...initialConfig };

    // sqrt-Hann window for perfect 50%-overlap reconstruction (sum of squares = 1.0)
    const n = AdaptiveNoiseRemover.FFT_SIZE;
    for (let i = 0; i < n; i++) {
      this.win[i] = Math.sqrt(0.5 * (1 - Math.cos((2 * Math.PI * i) / n)));
    }
    this.smoothGain.fill(1);
    this.rebuildFilters();
  }

  public setSampleRate(sr: number) {
    if (sr > 0 && sr !== this.sampleRate) {
      this.sampleRate = sr;
      this.rebuildFilters();
    }
  }

  public updateConfig(partial: Partial<NoiseRemoverConfig>) {
    this.config = { ...this.config, ...partial };
    this.rebuildFilters();
  }

  public getConfig(): NoiseRemoverConfig {
    return { ...this.config };
  }

  public getStats(): {
    reductionDb: number;
    noiseFloorDb: number;
    isCalibrating: boolean;
  } {
    const floorDb = 20 * Math.log10(Math.max(0.00001, this.broadbandFloor));
    return {
      reductionDb: this.currentReductionDb,
      noiseFloorDb: Math.max(-96, Math.round(floorDb)),
      isCalibrating: this.calibrateFramesLeft > 0,
    };
  }

  public startRoomCalibration(durationSec = 1.0) {
    const frames = Math.max(8, Math.round((durationSec * this.sampleRate) / AdaptiveNoiseRemover.HOP));
    this.calibrateFramesLeft = frames;
    this.calibrateFramesTotal = frames;
    this.calibrateSumMag.fill(0);
  }

  public seedNoiseSpectrum(magProfile: Float32Array, floorRms: number) {
    for (let k = 0; k < AdaptiveNoiseRemover.BINS; k++) {
      this.noiseMag[k] = Math.max(0.0001, magProfile[k] ?? 0.01);
    }
    this.broadbandFloor = Math.max(0.002, floorRms);
    this.binInitialized = true;
    this.warmUpFrames = 0;
  }

  private rebuildFilters() {
    const hpfFreq = 75 + this.config.strength * 45;
    this.hpf.setHighPass(hpfFreq, 0.707, this.sampleRate);

    if (this.config.humNotch === '50hz') {
      this.notch1.setNotch(50, 9.0, this.sampleRate);
      this.notch2.setNotch(100, 10.0, this.sampleRate);
      this.notch3.setNotch(150, 10.0, this.sampleRate);
    } else if (this.config.humNotch === '60hz') {
      this.notch1.setNotch(60, 9.0, this.sampleRate);
      this.notch2.setNotch(120, 10.0, this.sampleRate);
      this.notch3.setNotch(180, 10.0, this.sampleRate);
    }
  }

  private processStftFrame() {
    const N = AdaptiveNoiseRemover.FFT_SIZE;
    const HOP = AdaptiveNoiseRemover.HOP;
    const BINS = AdaptiveNoiseRemover.BINS;
    const strength = Math.max(0, Math.min(1, this.config.strength));

    // Apply analysis window
    for (let i = 0; i < N; i++) {
      const w = this.win[i];
      this.realL[i] = this.inFrameL[i] * w;
      this.imagL[i] = 0;
      this.realR[i] = this.inFrameR[i] * w;
      this.imagR[i] = 0;
    }

    this.fft.transform(this.realL, this.imagL, false);
    this.fft.transform(this.realR, this.imagR, false);

    // Oversubtraction & spectral floor tuned for natural guitar/voice clarity
    const oversubtract = 1.4 + strength * 3.4; // 1.4..4.8x
    const minBinGain = Math.pow(10, -(10 + strength * 34) / 20); // -10dB to -44dB

    // Compute per-bin magnitude and update noise profile
    let frameNoiseRatio = 0;
    let frameAvgGain = 0;

    for (let k = 0; k < BINS; k++) {
      const mL = Math.hypot(this.realL[k], this.imagL[k]);
      const mR = Math.hypot(this.realR[k], this.imagR[k]);
      const mag = Math.max(mL, mR);

      // Smooth current magnitude to suppress random musical noise spikes
      if (!this.binInitialized) {
        this.smoothMag[k] = mag;
        this.noiseMag[k] = Math.max(0.0002, mag * 1.15);
      } else {
        this.smoothMag[k] = 0.55 * this.smoothMag[k] + 0.45 * mag;
      }

      if (this.calibrateFramesLeft > 0) {
        this.calibrateSumMag[k] += mag;
      } else if (!this.binInitialized || this.warmUpFrames > 0) {
        // Fast initial learning during first ~450ms so even loud fan/room hum locks immediately
        this.noiseMag[k] = 0.85 * this.noiseMag[k] + 0.15 * Math.max(0.0002, mag * 1.25);
      } else if (this.config.autoCalibrate) {
        // Asymmetric adaptive tracking: drops rapidly, climbs gradually on steady noise
        const curN = this.noiseMag[k];
        if (this.smoothMag[k] < curN) {
          this.noiseMag[k] = curN + (this.smoothMag[k] - curN) * 0.08;
        } else if (this.smoothMag[k] < curN * 2.15) {
          this.noiseMag[k] = curN + (this.smoothMag[k] - curN) * 0.012;
        }
      }

      const nFloor = Math.max(0.0001, this.noiseMag[k]);
      // Wiener-inspired spectral subtraction gain
      const magSq = this.smoothMag[k] * this.smoothMag[k];
      const noiseSq = nFloor * nFloor * oversubtract * oversubtract;
      const snrPost = Math.max(0, (magSq - noiseSq) / Math.max(1e-10, magSq));
      // Sharper suppression on upper-band hiss (>2.2 kHz)
      const highBias = k > (BINS * 0.16) ? 1.15 : 0.92;
      let targetBinGain = Math.pow(snrPost, 0.72 * highBias);
      if (targetBinGain < minBinGain) targetBinGain = minBinGain;

      // Temporal smoothing (fast attack to preserve pick transients, smooth release)
      const prevG = this.smoothGain[k];
      const nextG =
        targetBinGain > prevG
          ? prevG * 0.25 + targetBinGain * 0.75
          : prevG * 0.68 + targetBinGain * 0.32;
      this.smoothGain[k] = nextG;

      frameAvgGain += nextG;
      if (mag > nFloor * 2.5) frameNoiseRatio += 1;

      // Apply symmetrical gain to positive and negative frequency mirror bins
      this.realL[k] *= nextG;
      this.imagL[k] *= nextG;
      this.realR[k] *= nextG;
      this.imagR[k] *= nextG;
      if (k > 0 && k < N / 2) {
        const mk = N - k;
        this.realL[mk] *= nextG;
        this.imagL[mk] *= nextG;
        this.realR[mk] *= nextG;
        this.imagR[mk] *= nextG;
      }
    }

    if (!this.binInitialized) {
      this.binInitialized = true;
      this.warmUpFrames = Math.round((0.45 * this.sampleRate) / HOP);
    } else if (this.warmUpFrames > 0) {
      this.warmUpFrames -= 1;
    }

    if (this.calibrateFramesLeft > 0) {
      this.calibrateFramesLeft -= 1;
      if (this.calibrateFramesLeft === 0 && this.calibrateFramesTotal > 0) {
        let avgSum = 0;
        for (let k = 0; k < BINS; k++) {
          this.noiseMag[k] = Math.max(0.0002, (this.calibrateSumMag[k] / this.calibrateFramesTotal) * 1.38);
          avgSum += this.noiseMag[k];
        }
        this.broadbandFloor = Math.max(0.002, (avgSum / BINS) * 0.045);
      }
    }

    const avgG = frameAvgGain / BINS;
    const spectralRedDb = -20 * Math.log10(Math.max(0.004, avgG));
    // Track smooth reduction readout even when mostly quiet
    if (frameNoiseRatio < BINS * 0.4) {
      this.currentReductionDb = this.currentReductionDb * 0.7 + spectralRedDb * 0.3;
    } else {
      this.currentReductionDb = this.currentReductionDb * 0.8 + spectralRedDb * 0.2;
    }

    // Inverse FFT & sqrt-Hann synthesis window + overlap-add
    this.fft.transform(this.realL, this.imagL, true);
    this.fft.transform(this.realR, this.imagR, true);

    for (let i = 0; i < N; i++) {
      const w = this.win[i];
      this.olaOutL[i] += this.realL[i] * w;
      this.olaOutR[i] += this.realR[i] * w;
    }

    // Emit completed hop samples
    for (let i = 0; i < HOP; i++) {
      this.hopOutL[i] = this.olaOutL[i];
      this.hopOutR[i] = this.olaOutR[i];
    }

    // Shift OLA buffer left by HOP
    this.olaOutL.copyWithin(0, HOP);
    this.olaOutR.copyWithin(0, HOP);
    this.olaOutL.fill(0, N - HOP);
    this.olaOutR.fill(0, N - HOP);

    // Shift input sliding buffer left by HOP
    this.inFrameL.copyWithin(0, HOP);
    this.inFrameR.copyWithin(0, HOP);
  }

  /**
   * Process a stereo audio buffer in-place using the ultra-smooth, glitch-free
   * live chain: rumble HPF + optional 50/60Hz harmonic notches + soft-knee
   * hysteresis expander (zero FFT bubbling, zero choppy clicks, zero main-thread stalls).
   * Full 512-pt STFT spectral subtraction runs offline via cleanStereoLoopBuffer().
   */
  public processBuffer(left: Float32Array, right: Float32Array, length: number) {
    if (!this.config.enabled || this.config.strength <= 0.01) {
      this.currentReductionDb *= 0.8;
      this.gateGain = 1;
      return;
    }

    const sr = this.sampleRate;
    const strength = Math.max(0, Math.min(1, this.config.strength));
    const useNotch = this.config.humNotch !== 'off';

    const envAtk = Math.exp(-1 / (sr * 0.003));
    const envRel = Math.exp(-1 / (sr * 0.14));
    const gateAtk = Math.exp(-1 / (sr * 0.004));
    const gateRel = Math.exp(-1 / (sr * 0.16));
    const holdSamples = Math.round(sr * 0.14);
    const minGate = Math.pow(10, -(18 + strength * 26) / 20);
    const floorThresh = Math.max(0.004, this.broadbandFloor * (1.25 + strength * 1.15));

    for (let i = 0; i < length; i++) {
      let [sL, sR] = this.hpf.process(left[i], right[i]);
      if (useNotch) {
        [sL, sR] = this.notch1.process(sL, sR);
        [sL, sR] = this.notch2.process(sL, sR);
        [sL, sR] = this.notch3.process(sL, sR);
      }

      const mono = 0.5 * (Math.abs(sL) + Math.abs(sR));
      if (this.config.autoCalibrate && this.calibrateFramesLeft === 0) {
        if (mono < this.broadbandFloor) {
          this.broadbandFloor += (mono - this.broadbandFloor) * 0.0004;
        } else if (mono < this.broadbandFloor * 1.6) {
          this.broadbandFloor += (mono - this.broadbandFloor) * 0.00003;
        }
        this.broadbandFloor = Math.max(0.002, Math.min(0.12, this.broadbandFloor));
      }

      if (mono > this.gateEnv) {
        this.gateEnv = envAtk * this.gateEnv + (1 - envAtk) * mono;
      } else {
        this.gateEnv = envRel * this.gateEnv + (1 - envRel) * mono;
      }

      let targetGate = 1;
      if (this.gateEnv >= floorThresh) {
        targetGate = 1;
        this.gateHold = holdSamples;
      } else if (this.gateHold > 0) {
        targetGate = 0.95;
        this.gateHold -= 1;
      } else {
        const ratio = Math.max(0, Math.min(1, this.gateEnv / floorThresh));
        targetGate = minGate + (1 - minGate) * ratio * ratio;
      }

      const coeff = targetGate > this.gateGain ? gateAtk : gateRel;
      this.gateGain = coeff * this.gateGain + (1 - coeff) * targetGate;
      const db = -20 * Math.log10(Math.max(0.005, this.gateGain));
      this.currentReductionDb = this.currentReductionDb * 0.995 + db * 0.005;

      left[i] = sL * this.gateGain;
      right[i] = sR * this.gateGain;
    }
  }

  /**
   * Full 512-pt overlap-add STFT spectral subtraction pass for offline loop cleanup.
   */
  public processOfflineStftBuffer(left: Float32Array, right: Float32Array, length: number) {
    if (!this.config.enabled || this.config.strength <= 0.01) return;

    const N = AdaptiveNoiseRemover.FFT_SIZE;
    const HOP = AdaptiveNoiseRemover.HOP;
    const sr = this.sampleRate;
    const strength = Math.max(0, Math.min(1, this.config.strength));
    const useNotch = this.config.humNotch !== 'off';

    const envAtk = Math.exp(-1 / (sr * 0.003));
    const envRel = Math.exp(-1 / (sr * (0.09 + (1 - strength) * 0.08)));
    const gateAtk = Math.exp(-1 / (sr * 0.004));
    const gateRel = Math.exp(-1 / (sr * 0.14));
    const holdSamples = Math.round(sr * (0.08 + (1 - strength) * 0.08));
    const minGate = Math.pow(10, -(20 + strength * 26) / 20);
    const floorThresh = Math.max(0.004, this.broadbandFloor * (1.2 + strength * 1.25));

    for (let i = 0; i < length; i++) {
      let [sL, sR] = this.hpf.process(left[i], right[i]);
      if (useNotch) {
        [sL, sR] = this.notch1.process(sL, sR);
        [sL, sR] = this.notch2.process(sL, sR);
        [sL, sR] = this.notch3.process(sL, sR);
      }

      const writeIdx = N - HOP + this.hopPos;
      this.inFrameL[writeIdx] = sL;
      this.inFrameR[writeIdx] = sR;

      const outL = this.hopOutL[this.hopPos];
      const outR = this.hopOutR[this.hopPos];

      this.hopPos += 1;
      if (this.hopPos >= HOP) {
        this.processStftFrame();
        this.hopPos = 0;
      }

      const mono = 0.5 * (Math.abs(outL) + Math.abs(outR));
      if (mono > this.gateEnv) {
        this.gateEnv = envAtk * this.gateEnv + (1 - envAtk) * mono;
      } else {
        this.gateEnv = envRel * this.gateEnv + (1 - envRel) * mono;
      }

      let targetGate = 1;
      if (this.gateEnv >= floorThresh) {
        targetGate = 1;
        this.gateHold = holdSamples;
      } else if (this.gateHold > 0) {
        targetGate = 0.94;
        this.gateHold -= 1;
      } else {
        const ratio = Math.max(0, Math.min(1, this.gateEnv / floorThresh));
        targetGate = minGate + (1 - minGate) * Math.pow(ratio, 2.0 + strength * 1.5);
      }

      const coeff = targetGate > this.gateGain ? gateAtk : gateRel;
      this.gateGain = coeff * this.gateGain + (1 - coeff) * targetGate;

      left[i] = outL * this.gateGain;
      right[i] = outR * this.gateGain;
    }
  }

  public reset() {
    this.hpf.reset();
    this.notch1.reset();
    this.notch2.reset();
    this.notch3.reset();
    this.inFrameL.fill(0);
    this.inFrameR.fill(0);
    this.olaOutL.fill(0);
    this.olaOutR.fill(0);
    this.hopOutL.fill(0);
    this.hopOutR.fill(0);
    this.hopPos = 0;
    this.smoothGain.fill(1);
    this.binInitialized = false;
    this.warmUpFrames = 0;
    this.gateEnv = 0;
    this.gateGain = 1;
    this.gateHold = 0;
    this.currentReductionDb = 0;
  }
}

/**
 * Offline spectral noise removal pass for cleaning already-recorded stereo loop buffers.
 * Automatically analyzes the quietest 20% of frames to build an exact per-bin noise spectrum.
 */
export function cleanStereoLoopBuffer(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  config: NoiseRemoverConfig
): { left: Float32Array; right: Float32Array } {
  const len = Math.min(left.length, right.length);
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  const N = 512;
  const HOP = 256;
  const BINS = 257;
  if (len < N) return { left: outL, right: outR };

  const fft = new Radix2FFT(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    win[i] = Math.sqrt(0.5 * (1 - Math.cos((2 * Math.PI * i) / N)));
  }

  // Score frame energies so we can pick the quietest 20% as the room noise profile
  const frameMags: { rms: number; mag: Float32Array }[] = [];
  const re = new Float32Array(N);
  const im = new Float32Array(N);

  for (let offset = 0; offset + N <= len; offset += HOP * 2) {
    let sumSq = 0;
    for (let i = 0; i < N; i++) {
      const m = 0.5 * (outL[offset + i] + outR[offset + i]);
      sumSq += m * m;
      re[i] = m * win[i];
      im[i] = 0;
    }
    fft.transform(re, im, false);
    const mag = new Float32Array(BINS);
    for (let k = 0; k < BINS; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
    }
    frameMags.push({ rms: Math.sqrt(sumSq / N), mag });
  }

  frameMags.sort((a, b) => a.rms - b.rms);
  const quietCount = Math.max(1, Math.floor(frameMags.length * 0.2));
  const noiseProfile = new Float32Array(BINS);
  let rmsSum = 0;
  for (let i = 0; i < quietCount; i++) {
    rmsSum += frameMags[i].rms;
    for (let k = 0; k < BINS; k++) {
      noiseProfile[k] += frameMags[i].mag[k];
    }
  }
  for (let k = 0; k < BINS; k++) {
    noiseProfile[k] = (noiseProfile[k] / quietCount) * 1.35;
  }
  const floorRms = (rmsSum / quietCount) * 1.25;

  const processor = new AdaptiveNoiseRemover(sampleRate, {
    ...config,
    enabled: true,
    autoCalibrate: false,
  });
  processor.seedNoiseSpectrum(noiseProfile, floorRms);

  const chunkSize = 1024;
  for (let offset = 0; offset < len; offset += chunkSize) {
    const end = Math.min(len, offset + chunkSize);
    processor.processOfflineStftBuffer(outL.subarray(offset, end), outR.subarray(offset, end), end - offset);
  }

  return { left: outL, right: outR };
}
