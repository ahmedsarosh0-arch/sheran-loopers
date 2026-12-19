export type DeClickSensitivity = 'gentle' | 'normal' | 'strong';

export interface DeClickConfig {
  enabled: boolean;
  sensitivity: DeClickSensitivity;
}

export const DEFAULT_DECLICK_CONFIG: DeClickConfig = {
  enabled: true,
  sensitivity: 'normal',
};

function sensitivityToParams(sensitivity: DeClickSensitivity): {
  spikeMult: number;
  minAbsSpike: number;
  maxClusterMs: number;
} {
  switch (sensitivity) {
    case 'gentle':
      return { spikeMult: 11.0, minAbsSpike: 0.14, maxClusterMs: 1.2 };
    case 'strong':
      return { spikeMult: 6.5, minAbsSpike: 0.065, maxClusterMs: 2.5 };
    case 'normal':
    default:
      return { spikeMult: 8.5, minAbsSpike: 0.095, maxClusterMs: 1.8 };
  }
}

/**
 * Ultra-safe low-latency live impulse guard.
 * Protects recordings from hard NaN/Inf glitches and extreme single-sample digital
 * discontinuities without ever stair-stepping or distorting real guitar/vocal transients.
 * Full precision impulse removal runs offline via deClickStereoLoopBuffer().
 */
export class RealTimeDeClicker {
  private sampleRate: number;
  private config: DeClickConfig;

  private prevL = 0;
  private prevR = 0;
  private recentClicks = 0;

  constructor(sampleRate = 44100, config: DeClickConfig = DEFAULT_DECLICK_CONFIG) {
    this.sampleRate = sampleRate;
    this.config = { ...config };
  }

  public setSampleRate(sr: number) {
    if (sr > 0) this.sampleRate = sr;
  }

  public updateConfig(partial: Partial<DeClickConfig>) {
    this.config = { ...this.config, ...partial };
  }

  public getConfig(): DeClickConfig {
    return { ...this.config };
  }

  public getRecentClickCount(): number {
    return this.recentClicks;
  }

  public reset() {
    this.prevL = 0;
    this.prevR = 0;
    this.recentClicks = 0;
  }

  public processBuffer(left: Float32Array, right: Float32Array, length: number): number {
    if (!this.config.enabled) return 0;

    // Only repair genuine single-sample digital pops where the middle sample spikes violently
    // above BOTH immediate neighbors (leaving every real pick attack and chord completely intact).
    const jumpThresh =
      this.config.sensitivity === 'strong'
        ? 0.55
        : this.config.sensitivity === 'gentle'
          ? 0.92
          : 0.72;

    let detectedThisBlock = 0;

    for (let i = 0; i < length; i++) {
      let curL = left[i];
      let curR = right[i];

      if (!Number.isFinite(curL)) {
        curL = this.prevL;
        left[i] = curL;
        detectedThisBlock += 1;
      }
      if (!Number.isFinite(curR)) {
        curR = this.prevR;
        right[i] = curR;
        detectedThisBlock += 1;
      }

      // Check isolated 1-sample glitch against both flanking samples (skip final sample)
      if (i + 1 < length) {
        const nextL = Number.isFinite(left[i + 1]) ? left[i + 1] : this.prevL;
        const nextR = Number.isFinite(right[i + 1]) ? right[i + 1] : this.prevR;

        const diffPrevL = Math.abs(curL - this.prevL);
        const diffNextL = Math.abs(curL - nextL);
        const flankL = Math.abs(nextL - this.prevL);
        if (diffPrevL > jumpThresh && diffNextL > jumpThresh && flankL < jumpThresh * 0.4) {
          curL = 0.5 * (this.prevL + nextL);
          left[i] = curL;
          detectedThisBlock += 1;
        }

        const diffPrevR = Math.abs(curR - this.prevR);
        const diffNextR = Math.abs(curR - nextR);
        const flankR = Math.abs(nextR - this.prevR);
        if (diffPrevR > jumpThresh && diffNextR > jumpThresh && flankR < jumpThresh * 0.4) {
          curR = 0.5 * (this.prevR + nextR);
          right[i] = curR;
          detectedThisBlock += 1;
        }
      }

      this.prevL = curL;
      this.prevR = curR;
    }

    if (detectedThisBlock > 0) {
      this.recentClicks += detectedThisBlock;
    }
    return detectedThisBlock;
  }
}

/**
 * High-precision offline bidirectional impulse de-clicker for recorded stereo loops.
 * Detects short impulse clusters (clicks, static crackles, pedal/button snaps, mouth pops)
 * and replaces them with seamless linear boundary interpolation so audio stays completely natural.
 */
export function deClickStereoLoopBuffer(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  config: DeClickConfig = DEFAULT_DECLICK_CONFIG
): { left: Float32Array; right: Float32Array; clicksRemoved: number } {
  const len = Math.min(left.length, right.length);
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  if (!config.enabled || len < 64) {
    return { left: outL, right: outR, clicksRemoved: 0 };
  }

  const { spikeMult, minAbsSpike, maxClusterMs } = sensitivityToParams(config.sensitivity);
  const maxWidth = Math.max(12, Math.round((maxClusterMs / 1000) * sampleRate));
  const padSamples = Math.max(2, Math.round(sampleRate * 0.0003)); // ~0.3ms clean flanking margin

  // Build 2nd-order derivative envelope across entire loop
  const d2 = new Float32Array(len);
  let sum = 0;
  let sumCount = 0;
  for (let i = 2; i < len; i++) {
    const aL = Math.abs(outL[i] - 2 * outL[i - 1] + outL[i - 2]);
    const aR = Math.abs(outR[i] - 2 * outR[i - 1] + outR[i - 2]);
    const v = Math.max(aL, aR);
    d2[i] = v;
    if (i % 4 === 0) {
      sum += v;
      sumCount += 1;
    }
  }

  // Robust local energy threshold using sliding block medians/averages
  const blockSize = Math.max(128, Math.round(sampleRate * 0.025)); // 25ms windows
  const numBlocks = Math.ceil(len / blockSize);
  const blockBaseline = new Float32Array(numBlocks);
  const avgFallback = sumCount > 0 ? sum / sumCount : 0.006;

  for (let b = 0; b < numBlocks; b++) {
    const lo = b * blockSize;
    const hi = Math.min(len, lo + blockSize);
    // Compute trimmed mean (ignores the top 10% largest spikes in the block!)
    const samples: number[] = [];
    const stride = Math.max(1, Math.floor((hi - lo) / 96));
    for (let i = lo; i < hi; i += stride) {
      samples.push(d2[i]);
    }
    samples.sort((a, bVal) => a - bVal);
    const midIdx = Math.floor(samples.length * 0.55);
    blockBaseline[b] = Math.max(0.0025, samples[midIdx] ?? avgFallback);
  }

  let clicksRemoved = 0;
  let i = 2;
  while (i < len - 2) {
    const bIdx = Math.min(numBlocks - 1, Math.floor(i / blockSize));
    const thresh = Math.max(minAbsSpike, blockBaseline[bIdx] * spikeMult);

    if (d2[i] > thresh) {
      const start = i;
      let end = i;
      // Expand across contiguous high-derivative samples (merging tiny gaps <= 6 samples)
      let quietRun = 0;
      while (end < len - 2 && end - start <= maxWidth * 2) {
        if (d2[end] > thresh * 0.6) {
          quietRun = 0;
        } else {
          quietRun += 1;
          if (quietRun > 6) {
            end -= quietRun;
            break;
          }
        }
        end += 1;
      }

      const width = end - start + 1;
      // Only repair true SHORT impulses (clicks/snaps/pops), NEVER real guitar chords or snares!
      if (width <= maxWidth) {
        const fixLo = Math.max(1, start - padSamples);
        const fixHi = Math.min(len - 2, end + padSamples);
        const l0 = outL[fixLo - 1];
        const l1 = outL[fixHi + 1];
        const r0 = outR[fixLo - 1];
        const r1 = outR[fixHi + 1];
        const span = Math.max(1, fixHi - fixLo + 2);

        for (let k = fixLo; k <= fixHi; k++) {
          const t = (k - fixLo + 1) / span;
          // Smooth cosine interpolation between clean flanking samples
          const s = 0.5 - 0.5 * Math.cos(t * Math.PI);
          outL[k] = l0 + (l1 - l0) * s;
          outR[k] = r0 + (r1 - r0) * s;
        }
        clicksRemoved += 1;
        i = fixHi + 1;
        continue;
      } else {
        i = end + 1;
        continue;
      }
    }
    i += 1;
  }

  return { left: outL, right: outR, clicksRemoved };
}
