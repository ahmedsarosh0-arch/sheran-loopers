/**
 * Dedicated AudioWorkletProcessor script (loaded via Blob URL so it works identically
 * in Vite dev and production builds with zero asset path issues).
 *
 * Runs ALL stereo loop recording, playback, overdubbing, DC-block, hum notch,
 * smooth hysteresis noise gate, click-free state transition fades, and metering
 * on the browser's dedicated high-priority real-time audio rendering thread.
 * Completely immune to React re-renders, canvas redraws, and GC pauses.
 */
const WORKLET_CODE = `
class BiquadStereo {
  constructor() {
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.x1L = 0; this.x2L = 0; this.y1L = 0; this.y2L = 0;
    this.x1R = 0; this.x2R = 0; this.y1R = 0; this.y2R = 0;
  }
  setHighPass(freq, q, sr) {
    const w0 = (2 * Math.PI * Math.min(freq, sr * 0.42)) / sr;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = ((1 + cos) / 2) / a0;
    this.b1 = (-(1 + cos)) / a0;
    this.b2 = ((1 + cos) / 2) / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  setNotch(freq, q, sr) {
    const w0 = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = 1 / a0;
    this.b1 = (-2 * cos) / a0;
    this.b2 = 1 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  reset() {
    this.x1L = this.x2L = this.y1L = this.y2L = 0;
    this.x1R = this.x2R = this.y1R = this.y2R = 0;
  }
}

class RC50AudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sr = sampleRate;
    this.source = 'mic';
    this.monitor = false;

    // Smooth glitch-free live noise cleanup (zero FFT artifacts, zero stair-stepping)
    this.nrEnabled = true;
    this.nrStrength = 0.78;
    this.humNotch = '60hz';
    this.hpf = new BiquadStereo();
    this.notch1 = new BiquadStereo();
    this.notch2 = new BiquadStereo();
    this.notch3 = new BiquadStereo();
    this.rebuildFilters();

    // Soft-knee hysteresis expander state (dead-silent pauses with silky tails)
    this.noiseFloor = 0.008;
    this.gateEnv = 0;
    this.gateGain = 1;
    this.gateHold = 0;
    this.calSamplesLeft = 0;
    this.calSum = 0;
    this.calTotal = 0;
    this.currentReductionDb = 0;

    // 1-sample NaN / extreme digital glitch guard
    this.prevInL = 0;
    this.prevInR = 0;
    this.deClickEnabled = true;
    this.deClickThresh = 0.75;
    this.overdubLevel = 0.92;
    this.overdubDecay = 1.0;

    // 3 independent stereo loop tracks on the audio thread
    this.tracks = [0, 1, 2].map(() => ({
      state: 'empty', // empty | recording | playing | overdubbing | stopped
      left: new Float32Array(0),
      right: new Float32Array(0),
      loopLength: 0,
      playPos: 0,
      level: 0.85,
      smoothLevel: 0.85,
      pan: 0,
      smoothPan: 0,
      reverse: false,
      muted: false,
      muteGain: 1,
      playEnv: 0, // smooth 6ms envelope prevents ANY click on play/stop/loop wrap!
      dubEnv: 0, // smooth 6ms punch-in/out envelope prevents ANY click on overdub toggle!
      recChunksL: [],
      recChunksR: [],
      recSamples: 0,
      meterL: 0,
      meterR: 0,
    }));

    this.inputPeakL = 0;
    this.inputPeakR = 0;
    this.outputPeakL = 0;
    this.outputPeakR = 0;
    this.telemetrySamples = 0;
    this.telemetryInterval = Math.max(1024, Math.round(this.sr * 0.045)); // ~22 Hz
    this.recBlockL = new Float32Array(256);
    this.recBlockR = new Float32Array(256);
    this.notchBank = [this.notch1, this.notch2, this.notch3];

    this.port.onmessage = (e) => this.handleMessage(e.data);
  }

  rebuildFilters() {
    const hpfFreq = 72 + this.nrStrength * 36;
    this.hpf.setHighPass(hpfFreq, 0.707, this.sr);
    if (this.humNotch === '50hz') {
      this.notch1.setNotch(50, 9, this.sr);
      this.notch2.setNotch(100, 10, this.sr);
      this.notch3.setNotch(150, 10, this.sr);
    } else if (this.humNotch === '60hz') {
      this.notch1.setNotch(60, 9, this.sr);
      this.notch2.setNotch(120, 10, this.sr);
      this.notch3.setNotch(180, 10, this.sr);
    }
  }

  concatRec(tr) {
    const total = tr.recSamples;
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    let offset = 0;
    for (let i = 0; i < tr.recChunksL.length && offset < total; i++) {
      const cL = tr.recChunksL[i];
      const cR = tr.recChunksR[i];
      const n = Math.min(cL.length, total - offset);
      left.set(cL.subarray(0, n), offset);
      right.set(cR.subarray(0, n), offset);
      offset += n;
    }
    tr.recChunksL = [];
    tr.recChunksR = [];
    tr.recSamples = 0;
    return { left, right };
  }

  handleMessage(msg) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'config': {
        if (msg.source !== undefined) this.source = msg.source;
        if (msg.monitor !== undefined) this.monitor = !!msg.monitor;
        if (msg.nrEnabled !== undefined) this.nrEnabled = !!msg.nrEnabled;
        if (msg.nrStrength !== undefined) this.nrStrength = msg.nrStrength;
        if (msg.humNotch !== undefined) this.humNotch = msg.humNotch;
        if (msg.deClickEnabled !== undefined) this.deClickEnabled = !!msg.deClickEnabled;
        if (msg.deClickSensitivity !== undefined) {
          this.deClickThresh =
            msg.deClickSensitivity === 'strong' ? 0.58 : msg.deClickSensitivity === 'gentle' ? 0.92 : 0.74;
        }
        if (msg.overdubLevel !== undefined) this.overdubLevel = msg.overdubLevel;
        if (msg.overdubDecay !== undefined) this.overdubDecay = msg.overdubDecay;
        this.rebuildFilters();
        break;
      }
      case 'reset_filters': {
        this.hpf.reset();
        this.notch1.reset();
        this.notch2.reset();
        this.notch3.reset();
        this.gateEnv = 0;
        this.gateGain = 1;
        this.gateHold = 0;
        this.prevInL = 0;
        this.prevInR = 0;
        break;
      }
      case 'calibrate_noise': {
        const samples = Math.max(2048, Math.round((msg.durationSec || 1.0) * this.sr));
        this.calSamplesLeft = samples;
        this.calTotal = samples;
        this.calSum = 0;
        break;
      }
      case 'rec_start': {
        const tr = this.tracks[msg.index];
        tr.recChunksL = [];
        tr.recChunksR = [];
        tr.recSamples = 0;
        tr.state = 'recording';
        break;
      }
      case 'rec_stop': {
        const tr = this.tracks[msg.index];
        const nextState = msg.nextState || 'playing';
        const data = this.concatRec(tr);
        tr.state = data.left.length > 0 ? 'stopped' : 'empty';
        this.port.postMessage(
          {
            type: 'rec_complete',
            index: msg.index,
            nextState,
            left: data.left,
            right: data.right,
          },
          [data.left.buffer, data.right.buffer]
        );
        break;
      }
      case 'set_buffer': {
        const tr = this.tracks[msg.index];
        tr.left = msg.left instanceof Float32Array ? msg.left : new Float32Array(0);
        tr.right = msg.right instanceof Float32Array ? msg.right : new Float32Array(0);
        tr.loopLength = Math.min(tr.left.length, tr.right.length);
        if (typeof msg.playPos === 'number') {
          tr.playPos = tr.loopLength > 0 ? msg.playPos % tr.loopLength : 0;
        } else if (tr.playPos >= tr.loopLength) {
          tr.playPos = 0;
        }
        if (msg.state) {
          tr.state = tr.loopLength > 0 ? msg.state : 'empty';
        }
        // Reset envelope gently so new buffer fades in with zero click
        if (msg.fadeIn) tr.playEnv = 0;
        break;
      }
      case 'overdub_stop': {
        const tr = this.tracks[msg.index];
        tr.state = msg.nextState || 'playing';
        const copyL = new Float32Array(tr.left);
        const copyR = new Float32Array(tr.right);
        this.port.postMessage(
          {
            type: 'overdub_complete',
            index: msg.index,
            left: copyL,
            right: copyR,
          },
          [copyL.buffer, copyR.buffer]
        );
        break;
      }
      case 'set_track': {
        const tr = this.tracks[msg.index];
        if (msg.level !== undefined) tr.level = msg.level;
        if (msg.pan !== undefined) tr.pan = msg.pan;
        if (msg.reverse !== undefined) tr.reverse = !!msg.reverse;
        if (msg.muted !== undefined) tr.muted = !!msg.muted;
        if (msg.state !== undefined) tr.state = msg.state;
        if (typeof msg.playPos === 'number') {
          tr.playPos = tr.loopLength > 0 ? Math.max(0, msg.playPos % tr.loopLength) : 0;
        }
        break;
      }
      case 'clear_track': {
        const tr = this.tracks[msg.index];
        tr.state = 'empty';
        tr.left = new Float32Array(0);
        tr.right = new Float32Array(0);
        tr.loopLength = 0;
        tr.playPos = 0;
        tr.playEnv = 0;
        tr.recChunksL = [];
        tr.recChunksR = [];
        tr.recSamples = 0;
        tr.meterL = 0;
        tr.meterR = 0;
        break;
      }
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : out[0];
    const len = outL.length;

    const inp = inputs[0];
    const inL = inp && inp[0] ? inp[0] : null;
    const inR = inp && inp[1] ? inp[1] : inL;

    const isSynth = this.source === 'synth';
    const useNr = !isSynth && this.nrEnabled && this.nrStrength > 0.02;
    const useNotch = useNr && this.humNotch !== 'off';
    const monitorThrough = isSynth ? true : this.monitor;

    // Smooth expander parameters (silky tails, zero choppy clicks!)
    const envAtk = Math.exp(-1 / (this.sr * 0.003));
    const envRel = Math.exp(-1 / (this.sr * 0.14));
    const gateAtk = Math.exp(-1 / (this.sr * 0.004));
    const gateRel = Math.exp(-1 / (this.sr * 0.16));
    const holdSamples = Math.round(this.sr * 0.14);
    const minGate = Math.pow(10, -(18 + this.nrStrength * 26) / 20); // -18dB to -44dB
    const floorThresh = Math.max(0.004, this.noiseFloor * (1.25 + this.nrStrength * 1.15));

    // Smooth 6ms state/mute/knob interpolation coeff prevents all pedal clicks
    const smoothCoeff = 1 - Math.exp(-1 / (this.sr * 0.006));

    // Reuse pre-allocated scratch buffers (zero GC allocations during audio callbacks!)
    if (this.recBlockL.length < len) {
      this.recBlockL = new Float32Array(len);
      this.recBlockR = new Float32Array(len);
    }
    const recBlockL = this.recBlockL;
    const recBlockR = this.recBlockR;
    let anyRecording = false;
    for (let p = 0; p < 3; p++) {
      if (this.tracks[p].state === 'recording') anyRecording = true;
    }

    let maxInL = 0, maxInR = 0, maxOutL = 0, maxOutR = 0;
    const pMaxL = [0, 0, 0];
    const pMaxR = [0, 0, 0];
    const notchBank = this.notchBank;

    for (let i = 0; i < len; i++) {
      let sL = inL ? inL[i] : 0;
      let sR = inR ? inR[i] : 0;

      // Safe 1-sample NaN / extreme digital discontinuity guard (zero transient distortion)
      if (!isSynth && this.deClickEnabled) {
        if (!Number.isFinite(sL)) sL = this.prevInL;
        if (!Number.isFinite(sR)) sR = this.prevInR;
        if (i + 1 < len && inL && inR) {
          const nL = Number.isFinite(inL[i + 1]) ? inL[i + 1] : this.prevInL;
          const nR = Number.isFinite(inR[i + 1]) ? inR[i + 1] : this.prevInR;
          const t = this.deClickThresh;
          if (Math.abs(sL - this.prevInL) > t && Math.abs(sL - nL) > t && Math.abs(nL - this.prevInL) < t * 0.35) {
            sL = 0.5 * (this.prevInL + nL);
          }
          if (Math.abs(sR - this.prevInR) > t && Math.abs(sR - nR) > t && Math.abs(nR - this.prevInR) < t * 0.35) {
            sR = 0.5 * (this.prevInR + nR);
          }
        }
      }
      this.prevInL = sL;
      this.prevInR = sR;

      // Smooth zero-artifact rumble HPF + optional 50/60Hz harmonic notch bank
      if (useNr) {
        const h = this.hpf;
        let yL = h.b0 * sL + h.b1 * h.x1L + h.b2 * h.x2L - h.a1 * h.y1L - h.a2 * h.y2L;
        h.x2L = h.x1L; h.x1L = sL; h.y2L = h.y1L; h.y1L = yL;
        let yR = h.b0 * sR + h.b1 * h.x1R + h.b2 * h.x2R - h.a1 * h.y1R - h.a2 * h.y2R;
        h.x2R = h.x1R; h.x1R = sR; h.y2R = h.y1R; h.y1R = yR;
        sL = yL; sR = yR;

        if (useNotch) {
          for (let k = 0; k < 3; k++) {
            const b = notchBank[k];
            const nl = b.b0 * sL + b.b1 * b.x1L + b.b2 * b.x2L - b.a1 * b.y1L - b.a2 * b.y2L;
            b.x2L = b.x1L; b.x1L = sL; b.y2L = b.y1L; b.y1L = nl;
            const nr = b.b0 * sR + b.b1 * b.x1R + b.b2 * b.x2R - b.a1 * b.y1R - b.a2 * b.y2R;
            b.x2R = b.x1R; b.x1R = sR; b.y2R = b.y1R; b.y1R = nr;
            sL = nl; sR = nr;
          }
        }

        // Gentle soft-knee hysteresis expander (no FFT bubbling, no hard gate clicks!)
        const mono = 0.5 * (Math.abs(sL) + Math.abs(sR));
        if (this.calSamplesLeft > 0) {
          this.calSum += mono;
          this.calSamplesLeft -= 1;
          if (this.calSamplesLeft === 0 && this.calTotal > 0) {
            this.noiseFloor = Math.max(0.002, Math.min(0.12, (this.calSum / this.calTotal) * 1.45));
          }
        } else {
          if (mono < this.noiseFloor) {
            this.noiseFloor += (mono - this.noiseFloor) * 0.0004;
          } else if (mono < this.noiseFloor * 1.6) {
            this.noiseFloor += (mono - this.noiseFloor) * 0.00003;
          }
          this.noiseFloor = Math.max(0.002, Math.min(0.12, this.noiseFloor));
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
          const r = Math.max(0, Math.min(1, this.gateEnv / floorThresh));
          targetGate = minGate + (1 - minGate) * r * r;
        }

        const coeff = targetGate > this.gateGain ? gateAtk : gateRel;
        this.gateGain = coeff * this.gateGain + (1 - coeff) * targetGate;
        sL *= this.gateGain;
        sR *= this.gateGain;
        const db = -20 * Math.log10(Math.max(0.005, this.gateGain));
        this.currentReductionDb = this.currentReductionDb * 0.995 + db * 0.005;
      } else {
        this.gateGain = 1;
        this.currentReductionDb *= 0.98;
      }

      if (anyRecording) {
        recBlockL[i] = sL;
        recBlockR[i] = sR;
      }

      const absInL = Math.abs(sL);
      const absInR = Math.abs(sR);
      if (absInL > maxInL) maxInL = absInL;
      if (absInR > maxInR) maxInR = absInR;

      let mixL = monitorThrough ? sL : 0;
      let mixR = monitorThrough ? sR : 0;

      for (let p = 0; p < 3; p++) {
        const tr = this.tracks[p];
        const wantActive = (tr.state === 'playing' || tr.state === 'overdubbing') && tr.loopLength > 0;
        const targetEnv = wantActive ? 1 : 0;
        tr.playEnv += (targetEnv - tr.playEnv) * smoothCoeff;
        tr.smoothLevel += (tr.level - tr.smoothLevel) * smoothCoeff;
        tr.smoothPan += (tr.pan - tr.smoothPan) * smoothCoeff;
        tr.muteGain += ((tr.muted ? 0 : 1) - tr.muteGain) * smoothCoeff;

        if ((wantActive || tr.playEnv > 0.0005) && tr.loopLength > 0) {
          const readIdx = tr.reverse ? tr.loopLength - 1 - tr.playPos : tr.playPos;
          const prevL = tr.left[readIdx];
          const prevR = tr.right[readIdx];

          const targetDub = tr.state === 'overdubbing' ? 1 : 0;
          tr.dubEnv += (targetDub - tr.dubEnv) * smoothCoeff;
          if (tr.dubEnv > 0.001) {
            const decay = 1 - (1 - this.overdubDecay) * tr.dubEnv;
            const inGain = this.overdubLevel * tr.dubEnv;
            tr.left[readIdx] = Math.tanh((prevL * decay + sL * inGain) * 0.985);
            tr.right[readIdx] = Math.tanh((prevR * decay + sR * inGain) * 0.985);
          }

          const gEnv = tr.playEnv * tr.muteGain * tr.smoothLevel;
          if (gEnv > 0.0005) {
            const angle = ((tr.smoothPan + 1) * 0.5) * (Math.PI * 0.5);
            const pl = prevL * Math.cos(angle) * gEnv;
            const pr = prevR * Math.sin(angle) * gEnv;
            mixL += pl;
            mixR += pr;
            const apl = Math.abs(pl);
            const apr = Math.abs(pr);
            if (apl > pMaxL[p]) pMaxL[p] = apl;
            if (apr > pMaxR[p]) pMaxR[p] = apr;
          }

          if (wantActive) {
            tr.playPos = (tr.playPos + 1) % tr.loopLength;
          }
        }
      }

      outL[i] = mixL;
      outR[i] = mixR;
      const aoL = Math.abs(mixL);
      const aoR = Math.abs(mixR);
      if (aoL > maxOutL) maxOutL = aoL;
      if (aoR > maxOutR) maxOutR = aoR;
    }

    if (anyRecording) {
      for (let p = 0; p < 3; p++) {
        const tr = this.tracks[p];
        if (tr.state === 'recording') {
          tr.recChunksL.push(recBlockL.slice(0, len));
          tr.recChunksR.push(recBlockR.slice(0, len));
          tr.recSamples += len;
        }
      }
    }

    this.inputPeakL = Math.max(maxInL, this.inputPeakL * 0.85);
    this.inputPeakR = Math.max(maxInR, this.inputPeakR * 0.85);
    this.outputPeakL = Math.max(maxOutL, this.outputPeakL * 0.85);
    this.outputPeakR = Math.max(maxOutR, this.outputPeakR * 0.85);
    for (let p = 0; p < 3; p++) {
      this.tracks[p].meterL = Math.max(pMaxL[p], this.tracks[p].meterL * 0.82);
      this.tracks[p].meterR = Math.max(pMaxR[p], this.tracks[p].meterR * 0.82);
    }

    this.telemetrySamples += len;
    if (this.telemetrySamples >= this.telemetryInterval) {
      this.telemetrySamples = 0;
      this.port.postMessage({
        type: 'telemetry',
        inputL: this.inputPeakL,
        inputR: this.inputPeakR,
        outputL: this.outputPeakL,
        outputR: this.outputPeakR,
        phraseL: [this.tracks[0].meterL, this.tracks[1].meterL, this.tracks[2].meterL],
        phraseR: [this.tracks[0].meterR, this.tracks[1].meterR, this.tracks[2].meterR],
        playPos: [this.tracks[0].playPos, this.tracks[1].playPos, this.tracks[2].playPos],
        recSamples: [this.tracks[0].recSamples, this.tracks[1].recSamples, this.tracks[2].recSamples],
        noiseReductionDb: isSynth ? 0 : this.currentReductionDb,
        noiseFloorDb: Math.max(-96, Math.round(20 * Math.log10(Math.max(0.00001, this.noiseFloor)))),
        isCalibratingNoise: this.calSamplesLeft > 0,
      });
    }

    return true;
  }
}

registerProcessor('rc50-audio-processor', RC50AudioProcessor);
`;

export function createRC50WorkletUrl(): string {
  const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}
