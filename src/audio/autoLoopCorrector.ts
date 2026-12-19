export interface AutoCorrectConfig {
  enabled: boolean;
  trimStartLatency: boolean;
  lockToMasterLength: boolean;
  autoDetectBpm: boolean;
  seamCrossfade: boolean;
  autoLevelBalance: boolean;
}

export const DEFAULT_AUTO_CORRECT_CONFIG: AutoCorrectConfig = {
  enabled: true,
  trimStartLatency: true,
  lockToMasterLength: true,
  autoDetectBpm: true,
  seamCrossfade: true,
  autoLevelBalance: true,
};

export interface AutoCorrectResult {
  left: Float32Array;
  right: Float32Array;
  trimmedStartMs: number;
  lockedBars: number | null;
  lockedToMasterRatio: number | null;
  detectedBpm: number | null;
  gainDbApplied: number;
  seamSmoothed: boolean;
  summary: string;
}

function estimateRms(l: Float32Array, r: Float32Array, start: number, end: number): number {
  let sum = 0;
  const count = Math.max(1, end - start);
  for (let i = start; i < end; i++) {
    const m = 0.5 * (l[i] + r[i]);
    sum += m * m;
  }
  return Math.sqrt(sum / count);
}

function removeDcOffset(arr: Float32Array) {
  let sum = 0;
  const step = Math.max(1, Math.floor(arr.length / 4096));
  let count = 0;
  for (let i = 0; i < arr.length; i += step) {
    sum += arr[i];
    count += 1;
  }
  const mean = count > 0 ? sum / count : 0;
  if (Math.abs(mean) > 0.0002) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] -= mean;
    }
  }
}

/**
 * Estimates tempo (BPM) from the recorded loop's rhythmic onset envelope
 * using autocorrelation inside the 65–175 BPM musical sweet spot.
 */
function estimateBpmFromLoop(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  beatsPerBar: number
): number | null {
  const len = Math.min(left.length, right.length);
  const durationSec = len / sampleRate;
  if (durationSec < 1.2) return null;

  // Prefer integer bar fit first if it yields a natural tempo (70..165 BPM)
  const candidates = [1, 2, 4, 8, 16];
  let bestBarBpm: number | null = null;
  let bestDist = Infinity;
  for (const bars of candidates) {
    const bpm = (bars * beatsPerBar * 60) / durationSec;
    if (bpm >= 68 && bpm <= 168) {
      const dist = Math.abs(bpm - 112);
      if (dist < bestDist) {
        bestDist = dist;
        bestBarBpm = Math.round(bpm);
      }
    }
  }

  // Refine with onset energy autocorrelation
  const hop = Math.max(128, Math.round(sampleRate * 0.01)); // 10ms envelope frames
  const numFrames = Math.floor(len / hop);
  if (numFrames < 80) return bestBarBpm;

  const onset = new Float32Array(numFrames);
  let prevRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const rms = estimateRms(left, right, start, Math.min(len, start + hop));
    const diff = rms - prevRms;
    onset[f] = diff > 0 ? diff : 0;
    prevRms = rms;
  }

  const fps = sampleRate / hop;
  const minLag = Math.max(20, Math.floor((60 / 172) * fps));
  const maxLag = Math.min(Math.floor(numFrames * 0.55), Math.ceil((60 / 68) * fps));
  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const lim = numFrames - lag;
    for (let i = 0; i < lim; i++) {
      corr += onset[i] * onset[i + lag];
    }
    const normCorr = corr / Math.max(1, lim);
    if (normCorr > bestCorr) {
      bestCorr = normCorr;
      bestLag = lag;
    }
  }

  if (bestLag > 0 && bestCorr > 0.0001) {
    const autoBpm = Math.round((60 * fps) / bestLag);
    if (autoBpm >= 65 && autoBpm <= 175) {
      return autoBpm;
    }
  }

  return bestBarBpm;
}

/**
 * Autonomous on-device loop doctor that cleans and locks every newly recorded phrase:
 * 1. DC-offset removal
 * 2. Smart start-latency onset trimming (removes silent foot-tap/button lag)
 * 3. Master-loop integer ratio locking (0.5x / 1x / 2x / 4x) OR bar quantization
 * 4. Seamless equal-power loop-seam micro-crossfade with tail wrap (eliminates clicks/pops)
 * 5. Soft auto-level matching so all 3 phrases balance cleanly in the mix
 */
export function autoCorrectLoop(
  rawLeft: Float32Array,
  rawRight: Float32Array,
  sampleRate: number,
  options: {
    config: AutoCorrectConfig;
    bpm: number;
    beatsPerBar: number;
    quantize: boolean;
    rhythmRunning: boolean;
    masterLoopLength: number; // 0 if this is the first phrase
    isMultiMode: boolean;
  }
): AutoCorrectResult {
  const { config, bpm, beatsPerBar, quantize, rhythmRunning, masterLoopLength, isMultiMode } = options;
  const origLen = Math.min(rawLeft.length, rawRight.length);
  const workL = new Float32Array(rawLeft.subarray(0, origLen));
  const workR = new Float32Array(rawRight.subarray(0, origLen));

  const notes: string[] = [];
  let trimmedStartMs = 0;
  let lockedBars: number | null = null;
  let lockedToMasterRatio: number | null = null;
  let detectedBpm: number | null = null;
  let gainDbApplied = 0;
  let seamSmoothed = false;

  if (origLen < Math.round(sampleRate * 0.2)) {
    return {
      left: workL,
      right: workR,
      trimmedStartMs: 0,
      lockedBars: null,
      lockedToMasterRatio: null,
      detectedBpm: null,
      gainDbApplied: 0,
      seamSmoothed: false,
      summary: '',
    };
  }

  // 1. Remove hardware DC offset
  removeDcOffset(workL);
  removeDcOffset(workR);

  // Measure overall peak & noise floor for smart onset detection
  let overallPeak = 0;
  for (let i = 0; i < origLen; i++) {
    const a = Math.max(Math.abs(workL[i]), Math.abs(workR[i]));
    if (a > overallPeak) overallPeak = a;
  }

  // 2. Start-Latency Onset Trim (only trim up to 280ms of dead pre-hit silence!)
  let trimOffset = 0;
  if (config.enabled && config.trimStartLatency && overallPeak > 0.015) {
    const maxSearch = Math.min(Math.round(sampleRate * 0.28), Math.floor(origLen * 0.2));
    const win = Math.max(64, Math.round(sampleRate * 0.005));
    const onsetThresh = Math.max(0.012, overallPeak * 0.09);
    let foundIdx = -1;

    for (let i = 0; i < maxSearch; i += win) {
      const rms = estimateRms(workL, workR, i, Math.min(maxSearch, i + win));
      if (rms >= onsetThresh) {
        foundIdx = i;
        break;
      }
    }

    // Keep 5ms pre-roll so the pick/attack transient is never shaved
    const preRoll = Math.round(sampleRate * 0.005);
    if (foundIdx > Math.round(sampleRate * 0.025)) {
      trimOffset = Math.max(0, foundIdx - preRoll);
      trimmedStartMs = Math.round((trimOffset / sampleRate) * 1000);
      notes.push(`trimmed ${trimmedStartMs}ms`);
    }
  }

  const trimmedLen = origLen - trimOffset;
  const baseL = trimOffset > 0 ? workL.subarray(trimOffset) : workL;
  const baseR = trimOffset > 0 ? workR.subarray(trimOffset) : workR;

  // 3. Determine exact drift-free target loop length
  let targetLen = trimmedLen;

  if (config.enabled && config.lockToMasterLength && isMultiMode && masterLoopLength > sampleRate * 0.3) {
    // Lock Phrase 2/3 to an exact clean musical ratio of Phrase 1 (never drifts!)
    const allowedRatios = [0.25, 0.5, 1, 2, 3, 4, 8];
    const rawRatio = trimmedLen / masterLoopLength;
    let bestRatio = 1;
    let bestDiff = Infinity;
    for (const r of allowedRatios) {
      const candLen = masterLoopLength * r;
      if (candLen < sampleRate * 0.35) continue;
      // Only lock if within reasonable human tap error
      const relDiff = Math.abs(rawRatio - r) / r;
      if (relDiff < bestDiff) {
        bestDiff = relDiff;
        bestRatio = r;
      }
    }
    if (bestDiff <= 0.42) {
      targetLen = Math.round(masterLoopLength * bestRatio);
      lockedToMasterRatio = bestRatio;
      notes.push(`synced ${bestRatio}× master`);
    }
  } else if (config.enabled && (quantize || rhythmRunning)) {
    const barSamples = Math.round(((60 / Math.max(40, bpm)) * beatsPerBar) * sampleRate);
    if (barSamples > 0 && trimmedLen >= barSamples * 0.45) {
      const bars = Math.max(1, Math.round(trimmedLen / barSamples));
      targetLen = bars * barSamples;
      lockedBars = bars;
      notes.push(`locked ${bars} bar${bars > 1 ? 's' : ''}`);
    }
  } else if (config.enabled && config.autoDetectBpm && masterLoopLength === 0) {
    detectedBpm = estimateBpmFromLoop(baseL, baseR, sampleRate, beatsPerBar);
    if (detectedBpm) {
      notes.push(`tempo ${detectedBpm} BPM`);
    }
  }

  // Copy into target-length stereo output buffer
  const outL = new Float32Array(targetLen);
  const outR = new Float32Array(targetLen);
  const copyLen = Math.min(trimmedLen, targetLen);
  outL.set(baseL.subarray(0, copyLen), 0);
  outR.set(baseR.subarray(0, copyLen), 0);

  // 4. Seamless equal-power loop-seam crossfade (fold excess tail or fade boundaries)
  if (config.enabled && config.seamCrossfade) {
    const fadeLen = Math.min(Math.round(sampleRate * 0.022), Math.floor(targetLen / 8));
    if (trimmedLen > targetLen + fadeLen) {
      // Fold the natural trailing chord decay smoothly over the start of the loop!
      for (let i = 0; i < fadeLen; i++) {
        const t = i / fadeLen;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        const tailIdx = targetLen + i;
        outL[i] = outL[i] * fadeIn + baseL[tailIdx] * fadeOut;
        outR[i] = outR[i] * fadeIn + baseR[tailIdx] * fadeOut;
      }
      seamSmoothed = true;
    } else {
      // Smooth micro-declick ramp on start and end boundaries
      const edge = Math.min(Math.round(sampleRate * 0.008), Math.floor(targetLen / 10));
      for (let i = 0; i < edge; i++) {
        const g = Math.sin((i / edge) * Math.PI * 0.5);
        outL[i] *= g;
        outR[i] *= g;
        outL[targetLen - 1 - i] *= g;
        outR[targetLen - 1 - i] *= g;
      }
      seamSmoothed = true;
    }
  } else {
    // Minimal 4ms safety de-click
    const edge = Math.min(Math.round(sampleRate * 0.004), Math.floor(targetLen / 10));
    for (let i = 0; i < edge; i++) {
      const g = i / edge;
      outL[i] *= g;
      outR[i] *= g;
      outL[targetLen - 1 - i] *= g;
      outR[targetLen - 1 - i] *= g;
    }
  }

  // 5. Auto-level balance (gentle boost for quiet mics or soft peak tame if clipping)
  if (config.enabled && config.autoLevelBalance && overallPeak > 0.01) {
    let peak = 0;
    for (let i = 0; i < targetLen; i++) {
      const a = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
      if (a > peak) peak = a;
    }

    const desiredPeak = 0.72; // ~ -2.8 dBFS headroom for clean multi-phrase layering
    let mult = 1;
    if (peak > 0.94) {
      // Tame overly hot recording cleanly
      mult = 0.88 / peak;
    } else if (peak < 0.34 && peak > 0.02) {
      // Gently bring up quiet acoustic/mic recordings (cap boost at +10 dB so noise stays low)
      mult = Math.min(3.15, desiredPeak / peak);
    }

    if (Math.abs(mult - 1) > 0.08) {
      for (let i = 0; i < targetLen; i++) {
        outL[i] = Math.tanh(outL[i] * mult);
        outR[i] = Math.tanh(outR[i] * mult);
      }
      gainDbApplied = Math.round(20 * Math.log10(mult) * 10) / 10;
      notes.push(`level ${gainDbApplied > 0 ? '+' : ''}${gainDbApplied}dB`);
    }
  }

  const summary =
    notes.length > 0
      ? `Auto-corrected: ${notes.join(' · ')}`
      : seamSmoothed
        ? 'Auto-corrected: smoothed loop seam'
        : '';

  return {
    left: outL,
    right: outR,
    trimmedStartMs,
    lockedBars,
    lockedToMasterRatio,
    detectedBpm,
    gainDbApplied,
    seamSmoothed,
    summary,
  };
}
