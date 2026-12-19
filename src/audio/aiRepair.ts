import { DeClickSensitivity, deClickStereoLoopBuffer } from './deClick';
import { cleanStereoLoopBuffer, HumNotchMode } from './noiseRemover';

export interface AiRepairPlan {
  diagnosis: string;
  issuesDetected: string[];
  deClick: {
    enabled: boolean;
    sensitivity: DeClickSensitivity;
  };
  noiseRemoval: {
    enabled: boolean;
    strength: number;
    humNotch: HumNotchMode;
  };
  trimDeadAir: {
    startMs: number;
    endMs: number;
  };
  deClip: boolean;
  eq: {
    highPassHz: number;
    mudCutDb: number;
    presenceDb: number;
    airDb: number;
  };
  compression: {
    enabled: boolean;
    amount: number;
  };
  targetPeakDb: number;
  seamFade: boolean;
  summary: string;
}

export interface AudioHealthStats {
  peakDb: number;
  rmsDb: number;
  clippedSamples: number;
  leadingSilenceMs: number;
  trailingSilenceMs: number;
  estimatedClicks: number;
  noiseFloorDb: number;
}

export interface AiRepairExecutionResult {
  left: Float32Array;
  right: Float32Array;
  appliedSteps: string[];
  clicksRemoved: number;
  clippedSamplesFixed: number;
  trimmedStartMs: number;
  trimmedEndMs: number;
  gainDbApplied: number;
}

function toDb(linear: number): number {
  return 20 * Math.log10(Math.max(1e-5, linear));
}

function base64FromArrayBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Downsamples a stereo loop buffer into a compact 16 kHz mono 16-bit PCM WAV
 * (capped at maxSec) for fast, crisp server-side AI audio analysis.
 */
export function encodeMonoAnalysisWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  maxSec = 22
): { base64: string; mimeType: string; analyzedSec: number } {
  const srcLen = Math.min(left.length, right.length);
  const maxSrcSamples = Math.min(srcLen, Math.floor(sampleRate * maxSec));
  const targetRate = 16000;
  const ratio = sampleRate / targetRate;
  const dstLen = Math.max(1600, Math.floor(maxSrcSamples / ratio));

  const dataSize = dstLen * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < dstLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(maxSrcSamples, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let s = start; s < end; s++) {
      sum += 0.5 * (left[s] + right[s]);
    }
    const avg = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(offset, avg < 0 ? avg * 0x8000 : avg * 0x7fff, true);
    offset += 2;
  }

  return {
    base64: base64FromArrayBuffer(buffer),
    mimeType: 'audio/wav',
    analyzedSec: maxSrcSamples / sampleRate,
  };
}

/**
 * Computes quick acoustic health telemetry sent alongside the audio clip
 * so Gemini can combine direct listening with exact sample measurements.
 */
export function measureAudioHealth(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): AudioHealthStats {
  const len = Math.min(left.length, right.length);
  if (len < 64) {
    return {
      peakDb: -96,
      rmsDb: -96,
      clippedSamples: 0,
      leadingSilenceMs: 0,
      trailingSilenceMs: 0,
      estimatedClicks: 0,
      noiseFloorDb: -96,
    };
  }

  let peak = 0;
  let sumSq = 0;
  let clippedSamples = 0;
  let estimatedClicks = 0;

  for (let i = 0; i < len; i++) {
    const aL = Math.abs(left[i]);
    const aR = Math.abs(right[i]);
    const a = Math.max(aL, aR);
    if (a > peak) peak = a;
    if (a >= 0.985) clippedSamples += 1;
    const m = 0.5 * (left[i] + right[i]);
    sumSq += m * m;

    if (i >= 2 && i % 2 === 0) {
      const d2 = Math.abs(left[i] - 2 * left[i - 1] + left[i - 2]);
      if (d2 > 0.22) estimatedClicks += 1;
    }
  }

  const rms = Math.sqrt(sumSq / len);

  // Measure frame RMS distribution for noise floor + leading/trailing silence
  const hop = Math.max(128, Math.round(sampleRate * 0.01)); // 10ms frames
  const frameRms: number[] = [];
  for (let i = 0; i < len; i += hop) {
    const end = Math.min(len, i + hop);
    let s = 0;
    for (let k = i; k < end; k++) {
      const m = 0.5 * (left[k] + right[k]);
      s += m * m;
    }
    frameRms.push(Math.sqrt(s / Math.max(1, end - i)));
  }

  const sorted = [...frameRms].sort((a, b) => a - b);
  const floorVal = sorted[Math.floor(sorted.length * 0.12)] ?? 0.001;
  const silenceThresh = Math.max(0.008, Math.min(peak * 0.08, floorVal * 2.4));

  let leadFrames = 0;
  while (leadFrames < frameRms.length && frameRms[leadFrames] < silenceThresh) {
    leadFrames += 1;
  }
  let trailFrames = 0;
  while (
    trailFrames < frameRms.length - leadFrames &&
    frameRms[frameRms.length - 1 - trailFrames] < silenceThresh
  ) {
    trailFrames += 1;
  }

  return {
    peakDb: Math.round(toDb(peak) * 10) / 10,
    rmsDb: Math.round(toDb(rms) * 10) / 10,
    clippedSamples,
    leadingSilenceMs: Math.round(leadFrames * 10),
    trailingSilenceMs: Math.round(trailFrames * 10),
    estimatedClicks: Math.min(999, Math.round(estimatedClicks / 4)),
    noiseFloorDb: Math.round(toDb(floorVal) * 10) / 10,
  };
}

// --- RBJ Biquad Filter Helpers for Studio Corrective EQ ---
interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeHighPass(freq: number, q: number, sr: number): Biquad {
  const w0 = (2 * Math.PI * Math.min(freq, sr * 0.42)) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makePeaking(freq: number, q: number, gainDb: number, sr: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cos) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function makeHighShelf(freq: number, gainDb: number, sr: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt(2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * cos + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + twoSqrtAAlpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - twoSqrtAAlpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - twoSqrtAAlpha) / a0,
  };
}

function runStereoBiquad(left: Float32Array, right: Float32Array, c: Biquad) {
  let x1L = 0, x2L = 0, y1L = 0, y2L = 0;
  let x1R = 0, x2R = 0, y1R = 0, y2R = 0;
  const n = Math.min(left.length, right.length);
  for (let i = 0; i < n; i++) {
    const inL = left[i];
    const outL = c.b0 * inL + c.b1 * x1L + c.b2 * x2L - c.a1 * y1L - c.a2 * y2L;
    x2L = x1L;
    x1L = inL;
    y2L = y1L;
    y1L = outL;
    left[i] = outL;

    const inR = right[i];
    const outR = c.b0 * inR + c.b1 * x1R + c.b2 * x2R - c.a1 * y1R - c.a2 * y2R;
    x2R = x1R;
    x1R = inR;
    y2R = y1R;
    y1R = outR;
    right[i] = outR;
  }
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
    for (let i = 0; i < arr.length; i++) arr[i] -= mean;
  }
}

/**
 * Reconstructs flat-topped digitally clipped waveform peaks using smooth cubic
 * Hermite interpolation anchored to flanking slopes, then attenuates slightly
 * to restore crisp headroom.
 */
function deClipChannel(data: Float32Array, threshold = 0.975): number {
  const n = data.length;
  let fixed = 0;
  let i = 1;
  while (i < n - 2) {
    const sign = data[i] >= 0 ? 1 : -1;
    if (Math.abs(data[i]) >= threshold) {
      const start = i;
      let end = i;
      while (end < n - 2 && Math.abs(data[end]) >= threshold && (data[end] >= 0 ? 1 : -1) === sign) {
        end += 1;
      }
      const width = end - start;
      // Only reconstruct true flat-topped clipped bursts (2..180 samples)
      if (width >= 2 && width <= 180) {
        const p0 = data[Math.max(0, start - 1)];
        const p1 = data[Math.min(n - 1, end)];
        const m0 = (p0 - data[Math.max(0, start - 3)]) * 0.5;
        const m1 = (data[Math.min(n - 1, end + 2)] - p1) * 0.5;
        const span = Math.max(1, width + 1);
        for (let k = 0; k < width; k++) {
          const t = (k + 1) / span;
          const t2 = t * t;
          const t3 = t2 * t;
          const h00 = 2 * t3 - 3 * t2 + 1;
          const h10 = t3 - 2 * t2 + t;
          const h01 = -2 * t3 + 3 * t2;
          const h11 = t3 - t2;
          const val = h00 * p0 + h10 * m0 * span + h01 * p1 + h11 * m1 * span;
          data[start + k] = Math.max(-1.25, Math.min(1.25, val));
        }
        fixed += width;
      }
      i = end + 1;
    } else {
      i += 1;
    }
  }
  return fixed;
}

/**
 * Executes the full AI-directed studio audio repair pipeline directly on
 * a recorded stereo loop buffer. Always non-destructive via caller's Undo stack.
 */
export function applyAiRepairPlan(
  rawLeft: Float32Array,
  rawRight: Float32Array,
  sampleRate: number,
  plan: AiRepairPlan
): AiRepairExecutionResult {
  const origLen = Math.min(rawLeft.length, rawRight.length);
  let workL: Float32Array = new Float32Array(rawLeft.subarray(0, origLen));
  let workR: Float32Array = new Float32Array(rawRight.subarray(0, origLen));
  const appliedSteps: string[] = [];

  if (origLen < 128) {
    return {
      left: workL,
      right: workR,
      appliedSteps,
      clicksRemoved: 0,
      clippedSamplesFixed: 0,
      trimmedStartMs: 0,
      trimmedEndMs: 0,
      gainDbApplied: 0,
    };
  }

  // 1. DC Offset Removal
  removeDcOffset(workL);
  removeDcOffset(workR);

  // 2. De-Clip Peak Reconstruction
  let clippedSamplesFixed = 0;
  if (plan.deClip) {
    clippedSamplesFixed = deClipChannel(workL) + deClipChannel(workR);
    if (clippedSamplesFixed > 0) {
      // Pull back peak ceiling slightly after reconstructing rounded peaks
      for (let i = 0; i < workL.length; i++) {
        workL[i] *= 0.86;
        workR[i] *= 0.86;
      }
      appliedSteps.push(`de-clipped ${clippedSamplesFixed} samples`);
    }
  }

  // 3. Precision Click & Snap Repair
  let clicksRemoved = 0;
  if (plan.deClick.enabled) {
    const dcRes = deClickStereoLoopBuffer(workL, workR, sampleRate, {
      enabled: true,
      sensitivity: plan.deClick.sensitivity,
    });
    workL = dcRes.left;
    workR = dcRes.right;
    clicksRemoved = dcRes.clicksRemoved;
    if (clicksRemoved > 0) {
      appliedSteps.push(`removed ${clicksRemoved} click${clicksRemoved > 1 ? 's' : ''}`);
    }
  }

  // 4. Spectral Noise & Mains Hum Removal
  if (plan.noiseRemoval.enabled && plan.noiseRemoval.strength > 0.05) {
    const nrRes = cleanStereoLoopBuffer(workL, workR, sampleRate, {
      enabled: true,
      strength: Math.max(0.05, Math.min(0.92, plan.noiseRemoval.strength)),
      humNotch: plan.noiseRemoval.humNotch,
      autoCalibrate: false,
    });
    workL = nrRes.left;
    workR = nrRes.right;
    const humNote = plan.noiseRemoval.humNotch !== 'off' ? ` + ${plan.noiseRemoval.humNotch} hum` : '';
    appliedSteps.push(`cleaned noise (${Math.round(plan.noiseRemoval.strength * 100)}%${humNote})`);
  }

  // 5. Dead-Air Start/End Trim (safety-clamped so actual playing is never shaved)
  let trimmedStartMs = 0;
  let trimmedEndMs = 0;
  const maxTrimStart = Math.round((Math.min(600, Math.max(0, plan.trimDeadAir.startMs)) / 1000) * sampleRate);
  const maxTrimEnd = Math.round((Math.min(600, Math.max(0, plan.trimDeadAir.endMs)) / 1000) * sampleRate);
  if (maxTrimStart > 0 || maxTrimEnd > 0) {
    let peak = 0;
    for (let i = 0; i < workL.length; i++) {
      const a = Math.max(Math.abs(workL[i]), Math.abs(workR[i]));
      if (a > peak) peak = a;
    }
    const safeThresh = Math.max(0.012, peak * 0.075);

    let sIdx = 0;
    if (maxTrimStart > 0) {
      const limit = Math.min(maxTrimStart, Math.floor(workL.length * 0.2));
      while (sIdx < limit && Math.max(Math.abs(workL[sIdx]), Math.abs(workR[sIdx])) < safeThresh) {
        sIdx += 1;
      }
      // Keep 5ms pre-roll before first real transient
      sIdx = Math.max(0, sIdx - Math.round(sampleRate * 0.005));
    }

    let eIdx = workL.length;
    if (maxTrimEnd > 0) {
      const limit = Math.max(sIdx + Math.round(sampleRate * 0.25), workL.length - Math.min(maxTrimEnd, Math.floor(workL.length * 0.2)));
      while (eIdx > limit && Math.max(Math.abs(workL[eIdx - 1]), Math.abs(workR[eIdx - 1])) < safeThresh) {
        eIdx -= 1;
      }
      // Keep 12ms natural release tail
      eIdx = Math.min(workL.length, eIdx + Math.round(sampleRate * 0.012));
    }

    if (eIdx - sIdx >= Math.round(sampleRate * 0.2) && (sIdx > Math.round(sampleRate * 0.015) || workL.length - eIdx > Math.round(sampleRate * 0.02))) {
      trimmedStartMs = Math.round((sIdx / sampleRate) * 1000);
      trimmedEndMs = Math.round(((workL.length - eIdx) / sampleRate) * 1000);
      workL = workL.slice(sIdx, eIdx);
      workR = workR.slice(sIdx, eIdx);
      if (trimmedStartMs > 0 || trimmedEndMs > 0) {
        appliedSteps.push(`trimmed dead air (${trimmedStartMs}ms/${trimmedEndMs}ms)`);
      }
    }
  }

  // 6. Studio Corrective EQ (Rumble HPF + Mud Cut + Presence Bell + Air Shelf)
  const hpHz = Math.max(40, Math.min(135, plan.eq.highPassHz));
  runStereoBiquad(workL, workR, makeHighPass(hpHz, 0.707, sampleRate));
  if (Math.abs(plan.eq.mudCutDb) > 0.35) {
    runStereoBiquad(workL, workR, makePeaking(280, 1.15, plan.eq.mudCutDb, sampleRate));
  }
  if (Math.abs(plan.eq.presenceDb) > 0.35) {
    runStereoBiquad(workL, workR, makePeaking(2800, 1.0, plan.eq.presenceDb, sampleRate));
  }
  if (Math.abs(plan.eq.airDb) > 0.35) {
    runStereoBiquad(workL, workR, makeHighShelf(7500, plan.eq.airDb, sampleRate));
  }
  appliedSteps.push('EQ tone polish');

  // 7. Gentle Dynamics Leveling / RMS Compression
  if (plan.compression.enabled && plan.compression.amount > 0.05) {
    const amt = Math.max(0, Math.min(1, plan.compression.amount));
    const thresh = 0.42 - amt * 0.2; // ~ -7.5 dB down to -13 dB
    const ratio = 1 + amt * 2.5; // 1:1 up to 3.5:1
    const atk = Math.exp(-1 / (sampleRate * 0.012));
    const rel = Math.exp(-1 / (sampleRate * 0.12));
    let env = 0;

    for (let i = 0; i < workL.length; i++) {
      const det = Math.max(Math.abs(workL[i]), Math.abs(workR[i]));
      env = det > env ? atk * env + (1 - atk) * det : rel * env + (1 - rel) * det;
      if (env > thresh) {
        const overDb = toDb(env / thresh);
        const gainDb = -overDb * (1 - 1 / ratio);
        const g = Math.pow(10, gainDb / 20);
        workL[i] *= g;
        workR[i] *= g;
      }
    }
    appliedSteps.push('dynamics leveled');
  }

  // 8. Peak Headroom Normalization & Soft Limiter
  let peakAfter = 0;
  for (let i = 0; i < workL.length; i++) {
    const a = Math.max(Math.abs(workL[i]), Math.abs(workR[i]));
    if (a > peakAfter) peakAfter = a;
  }

  let gainDbApplied = 0;
  if (peakAfter > 0.015) {
    const targetLinear = Math.pow(10, Math.max(-6, Math.min(-1.0, plan.targetPeakDb)) / 20);
    // Cap boost at +12 dB so quiet room noise is never aggressively raised
    const mult = Math.min(4.0, targetLinear / peakAfter);
    if (Math.abs(mult - 1) > 0.06) {
      for (let i = 0; i < workL.length; i++) {
        workL[i] = Math.tanh(workL[i] * mult);
        workR[i] = Math.tanh(workR[i] * mult);
      }
      gainDbApplied = Math.round(toDb(mult) * 10) / 10;
      appliedSteps.push(`level ${gainDbApplied > 0 ? '+' : ''}${gainDbApplied}dB`);
    }
  }

  // 9. Seamless Loop-Seam Micro-Fade
  if (plan.seamFade) {
    const edge = Math.min(Math.round(sampleRate * 0.008), Math.floor(workL.length / 10));
    for (let i = 0; i < edge; i++) {
      const g = Math.sin((i / edge) * Math.PI * 0.5);
      workL[i] *= g;
      workR[i] *= g;
      workL[workL.length - 1 - i] *= g;
      workR[workR.length - 1 - i] *= g;
    }
    appliedSteps.push('seam smoothed');
  }

  return {
    left: workL,
    right: workR,
    appliedSteps,
    clicksRemoved,
    clippedSamplesFixed,
    trimmedStartMs,
    trimmedEndMs,
    gainDbApplied,
  };
}

export async function requestAiRepairPlan(payload: {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  durationSec: number;
  bpm: number;
  beatsPerBar: number;
  mode: string;
  phraseNumber: number;
}): Promise<{ plan: AiRepairPlan; stats: AudioHealthStats }> {
  const stats = measureAudioHealth(payload.left, payload.right, payload.sampleRate);
  const encoded = encodeMonoAnalysisWav(payload.left, payload.right, payload.sampleRate, 22);

  const response = await fetch('/api/ai-repair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64: encoded.base64,
      mimeType: encoded.mimeType,
      durationSec: payload.durationSec,
      bpm: payload.bpm,
      beatsPerBar: payload.beatsPerBar,
      mode: payload.mode,
      phraseNumber: payload.phraseNumber,
      stats,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    plan?: AiRepairPlan;
    error?: string;
  };

  if (!response.ok || !data.plan) {
    throw new Error(data.error || `AI repair request failed (${response.status})`);
  }

  return { plan: data.plan, stats };
}
