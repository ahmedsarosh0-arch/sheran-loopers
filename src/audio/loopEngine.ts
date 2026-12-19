import {
  AudioDeviceOption,
  AudioInputConfig,
  EngineStatus,
  LoopMode,
  MeterLevels,
  PatchRecord,
  PhraseIndex,
  PhraseSnapshot,
  PhraseState,
  SerializedPhrase,
} from '../types/looper';
import { getPatternById, RhythmSynth } from './rhythmEngine';
import { decodeStereoWav, encodeStereoWav } from '../storage/patchStore';
import {
  AdaptiveNoiseRemover,
  cleanStereoLoopBuffer,
  DEFAULT_NOISE_CONFIG,
  NoiseRemoverConfig,
} from './noiseRemover';
import {
  autoCorrectLoop,
  AutoCorrectConfig,
  DEFAULT_AUTO_CORRECT_CONFIG,
} from './autoLoopCorrector';
import {
  DeClickConfig,
  deClickStereoLoopBuffer,
  DEFAULT_DECLICK_CONFIG,
  RealTimeDeClicker,
} from './deClick';
import {
  AiRepairExecutionResult,
  AiRepairPlan,
  applyAiRepairPlan,
} from './aiRepair';
import { createRC50WorkletUrl } from './rc50Worklet';

interface BufferPair {
  left: Float32Array;
  right: Float32Array;
  layers: number;
}

class PhraseTrack {
  public index: PhraseIndex;
  public state: PhraseState = 'empty';
  public level = 0.85;
  public pan = 0; // -1..1
  public reverse = false;
  public muted = false;

  public left: Float32Array = new Float32Array(0);
  public right: Float32Array = new Float32Array(0);
  public loopLength = 0; // samples
  public playPos = 0; // integer sample index
  public overdubLayers = 0;

  // Dynamic recording chunks when state === 'recording'
  public recChunksL: Float32Array[] = [];
  public recChunksR: Float32Array[] = [];
  public recSamples = 0;

  // Undo/Redo history (cap at 5 snapshots to stay light on memory)
  private undoStack: BufferPair[] = [];
  private redoStack: BufferPair[] = [];
  private preOverdubSnapshot: BufferPair | null = null;
  private maxUndo = 5;

  public peaks: number[] = new Array(96).fill(0);
  public meterL = 0;
  public meterR = 0;

  constructor(index: PhraseIndex) {
    this.index = index;
  }

  public get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public snapshotForUndo() {
    if (this.loopLength === 0) return;
    this.preOverdubSnapshot = {
      left: new Float32Array(this.left),
      right: new Float32Array(this.right),
      layers: this.overdubLayers,
    };
  }

  public commitPreOverdubUndo() {
    if (!this.preOverdubSnapshot) return;
    this.undoStack.push(this.preOverdubSnapshot);
    if (this.undoStack.length > this.maxUndo) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.preOverdubSnapshot = null;
    this.overdubLayers += 1;
    this.computePeaks();
  }

  public extractRecordedBuffers(): { left: Float32Array; right: Float32Array } | null {
    if (this.recSamples === 0) {
      this.state = 'empty';
      this.recChunksL = [];
      this.recChunksR = [];
      return null;
    }
    const left = new Float32Array(this.recSamples);
    const right = new Float32Array(this.recSamples);
    let offset = 0;
    for (let i = 0; i < this.recChunksL.length && offset < this.recSamples; i++) {
      const cL = this.recChunksL[i];
      const cR = this.recChunksR[i];
      const copyLen = Math.min(cL.length, this.recSamples - offset);
      left.set(cL.subarray(0, copyLen), offset);
      right.set(cR.subarray(0, copyLen), offset);
      offset += copyLen;
    }
    this.recChunksL = [];
    this.recChunksR = [];
    this.recSamples = 0;
    return { left, right };
  }

  public commitBuffers(
    left: Float32Array,
    right: Float32Array,
    rawBackup?: { left: Float32Array; right: Float32Array }
  ) {
    this.left = left;
    this.right = right;
    this.loopLength = Math.min(left.length, right.length);
    this.playPos = 0;
    this.overdubLayers = 1;
    this.redoStack = [];
    this.preOverdubSnapshot = null;
    // Allow user to Undo auto-correction back to raw take if desired
    this.undoStack = rawBackup
      ? [{ left: rawBackup.left, right: rawBackup.right, layers: 1 }]
      : [];
    this.state = this.loopLength > 0 ? 'playing' : 'empty';
    this.computePeaks();
  }

  public undo(): boolean {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push({
      left: new Float32Array(this.left),
      right: new Float32Array(this.right),
      layers: this.overdubLayers,
    });
    const prev = this.undoStack.pop()!;
    this.left = prev.left;
    this.right = prev.right;
    this.loopLength = prev.left.length;
    this.overdubLayers = prev.layers;
    if (this.playPos >= this.loopLength) this.playPos = 0;
    this.computePeaks();
    return true;
  }

  public redo(): boolean {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push({
      left: new Float32Array(this.left),
      right: new Float32Array(this.right),
      layers: this.overdubLayers,
    });
    const next = this.redoStack.pop()!;
    this.left = next.left;
    this.right = next.right;
    this.loopLength = next.left.length;
    this.overdubLayers = next.layers;
    if (this.playPos >= this.loopLength) this.playPos = 0;
    this.computePeaks();
    return true;
  }

  public clear() {
    this.state = 'empty';
    this.left = new Float32Array(0);
    this.right = new Float32Array(0);
    this.loopLength = 0;
    this.playPos = 0;
    this.recChunksL = [];
    this.recChunksR = [];
    this.recSamples = 0;
    this.undoStack = [];
    this.redoStack = [];
    this.preOverdubSnapshot = null;
    this.overdubLayers = 0;
    this.peaks = new Array(96).fill(0);
    this.meterL = 0;
    this.meterR = 0;
  }

  public loadBuffers(left: Float32Array, right: Float32Array) {
    this.left = left;
    this.right = right;
    this.loopLength = Math.min(left.length, right.length);
    this.playPos = 0;
    this.overdubLayers = this.loopLength > 0 ? 1 : 0;
    this.undoStack = [];
    this.redoStack = [];
    this.preOverdubSnapshot = null;
    this.recChunksL = [];
    this.recChunksR = [];
    this.recSamples = 0;
    this.state = this.loopLength > 0 ? 'stopped' : 'empty';
    this.computePeaks();
  }

  public applyProcessedBuffers(left: Float32Array, right: Float32Array) {
    if (this.loopLength === 0) return;
    this.undoStack.push({
      left: new Float32Array(this.left),
      right: new Float32Array(this.right),
      layers: this.overdubLayers,
    });
    if (this.undoStack.length > this.maxUndo) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.left = left;
    this.right = right;
    this.loopLength = Math.min(left.length, right.length);
    if (this.playPos >= this.loopLength) this.playPos = 0;
    this.computePeaks();
  }

  public computePeaks(buckets = 96) {
    if (this.loopLength === 0) {
      this.peaks = new Array(buckets).fill(0);
      return;
    }
    const peaks = new Array<number>(buckets).fill(0);
    const step = Math.max(1, Math.floor(this.loopLength / buckets));
    for (let b = 0; b < buckets; b++) {
      const start = b * step;
      const end = Math.min(this.loopLength, start + step);
      let max = 0;
      const stride = Math.max(1, Math.floor((end - start) / 64));
      for (let i = start; i < end; i += stride) {
        const amp = Math.max(Math.abs(this.left[i]), Math.abs(this.right[i]));
        if (amp > max) max = amp;
      }
      peaks[b] = Math.min(1, max);
    }
    this.peaks = peaks;
  }

  public toSnapshot(sampleRate: number, bpm: number, beatsPerBar: number): PhraseSnapshot {
    const durationSec =
      this.state === 'recording'
        ? this.recSamples / sampleRate
        : this.loopLength / sampleRate;
    const barDuration = (60 / Math.max(40, bpm)) * beatsPerBar;
    const bars = durationSec > 0 ? Math.max(1, Math.round(durationSec / barDuration)) : 0;
    const progress =
      this.state === 'recording'
        ? 0
        : this.loopLength > 0
          ? this.playPos / this.loopLength
          : 0;

    return {
      index: this.index,
      state: this.state,
      level: this.level,
      pan: this.pan,
      reverse: this.reverse,
      muted: this.muted,
      durationSec,
      progress,
      bars,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      peaks: this.peaks,
      overdubLayers: this.overdubLayers,
    };
  }
}

export class RC50LoopEngine {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletUrl: string | null = null;
  private workletNrStats = { reductionDb: 0, noiseFloorDb: -42, isCalibrating: false };
  private pendingRecResolvers: Map<number, (autoNote: string) => void> = new Map();
  private processor: ScriptProcessorNode | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private inputGainNode: GainNode | null = null;
  private inputBus: GainNode | null = null; // sums mic/usb/synth before looper processor
  private synthBus: GainNode | null = null;
  private rhythmBus: GainNode | null = null;
  private rhythmSynth: RhythmSynth | null = null;

  private mediaStream: MediaStream | null = null;
  private mediaSource: MediaStreamAudioSourceNode | null = null;
  private routingSplitter: ChannelSplitterNode | null = null;
  private routingMerger: ChannelMergerNode | null = null;

  private phrases: [PhraseTrack, PhraseTrack, PhraseTrack] = [
    new PhraseTrack(0),
    new PhraseTrack(1),
    new PhraseTrack(2),
  ];

  // State
  private mode: LoopMode = 'multi';
  private bpm = 110;
  private quantize = true;
  private rhythmEnabled = false;
  private rhythmPatternId = 'rock-basic';
  private rhythmLevel = 0.72;
  private masterLevel = 0.88;
  private overdubLevel = 0.92;
  private overdubDecay = 1.0;
  private selectedPhrase: PhraseIndex = 0;

  private inputConfig: AudioInputConfig = {
    source: 'mic',
    deviceId: '',
    routing: 'stereo',
    gain: 1.0,
    monitor: false,
    rawInstrumentMode: false,
  };
  private inputActive = false;
  private inputError: string | null = null;
  private connectingInput: Promise<void> | null = null;

  // Rhythm clock
  private clockTimer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private currentBeat = 0;
  private currentBar = 1;
  private clockRunning = false;

  // Tap tempo timestamps
  private tapTimes: number[] = [];

  // Real-time background noise remover & click/snap suppressor (zero-allocation scratch buffers)
  private deClicker = new RealTimeDeClicker(44100, DEFAULT_DECLICK_CONFIG);
  private noiseRemover = new AdaptiveNoiseRemover(44100, DEFAULT_NOISE_CONFIG);
  private nrBufL = new Float32Array(1024);
  private nrBufR = new Float32Array(1024);

  // Autonomous background loop auto-corrector
  private autoCorrectConfig: AutoCorrectConfig = { ...DEFAULT_AUTO_CORRECT_CONFIG };
  private lastAutoCorrectNote = '';

  // Metering
  private inputPeakL = 0;
  private inputPeakR = 0;
  private outputPeakL = 0;
  private outputPeakR = 0;

  // Listeners
  private onStateChange: (status: EngineStatus) => void;
  private stateEmitTimer: number | null = null;

  constructor(onStateChange: (status: EngineStatus) => void) {
    this.onStateChange = onStateChange;
  }

  public async ensureAudio(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.deClicker.setSampleRate(this.ctx.sampleRate);
      this.noiseRemover.setSampleRate(this.ctx.sampleRate);

      this.inputBus = this.ctx.createGain();
      this.inputBus.channelCount = 2;
      this.inputBus.channelCountMode = 'explicit';
      this.inputBus.channelInterpretation = 'speakers';

      this.inputGainNode = this.ctx.createGain();
      this.inputGainNode.channelCount = 2;
      this.inputGainNode.channelCountMode = 'max';
      this.inputGainNode.channelInterpretation = 'speakers';
      this.inputGainNode.gain.value = this.inputConfig.gain;

      this.synthBus = this.ctx.createGain();
      this.synthBus.gain.value = 0.95;
      this.synthBus.connect(this.inputBus);

      this.inputGainNode.connect(this.inputBus);

      // Run entire stereo loop engine on a dedicated AudioWorklet rendering thread
      // (100% immune to React renders, canvas draws, and GC pauses -> zero clicks/glitches!)
      if (this.ctx.audioWorklet) {
        try {
          this.workletUrl = createRC50WorkletUrl();
          await this.ctx.audioWorklet.addModule(this.workletUrl);
          URL.revokeObjectURL(this.workletUrl);
          this.workletUrl = null;

          this.workletNode = new AudioWorkletNode(this.ctx, 'rc50-audio-processor', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
          this.workletNode.port.onmessage = (e) => this.handleWorkletMessage(e.data);
          this.inputBus.connect(this.workletNode);
          this.syncWorkletConfig();
        } catch {
          this.workletNode = null;
        }
      }

      // Safe fallback for older WebViews without AudioWorklet (4096 = ~85ms glitch-free cushion)
      if (!this.workletNode) {
        const bufferSize = 4096;
        this.processor = this.ctx.createScriptProcessor(bufferSize, 2, 2);
        this.processor.onaudioprocess = (evt) => this.processAudio(evt);
        this.inputBus.connect(this.processor);
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterLevel;

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -2.5;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.1;

      this.rhythmBus = this.ctx.createGain();
      this.rhythmBus.gain.value = 1;
      this.rhythmSynth = new RhythmSynth(this.ctx, this.rhythmBus);
      this.rhythmSynth.setLevel(this.rhythmLevel);

      if (this.workletNode) {
        this.workletNode.connect(this.masterGain);
      } else if (this.processor) {
        this.processor.connect(this.masterGain);
      }
      this.rhythmBus.connect(this.masterGain);
      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.ctx.destination);

      this.startStateLoop();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (this.inputConfig.source === 'synth') {
      this.inputActive = true;
      this.inputError = null;
    }
    return this.ctx;
  }

  private handleWorkletMessage(msg: Record<string, unknown>) {
    if (!msg || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'telemetry': {
        this.inputPeakL = Number(msg.inputL) || 0;
        this.inputPeakR = Number(msg.inputR) || 0;
        this.outputPeakL = Number(msg.outputL) || 0;
        this.outputPeakR = Number(msg.outputR) || 0;
        const pL = msg.phraseL as number[] | undefined;
        const pR = msg.phraseR as number[] | undefined;
        const pp = msg.playPos as number[] | undefined;
        const rs = msg.recSamples as number[] | undefined;
        for (let i = 0; i < 3; i++) {
          if (pL) this.phrases[i].meterL = pL[i] || 0;
          if (pR) this.phrases[i].meterR = pR[i] || 0;
          if (pp && this.phrases[i].state !== 'stopped') {
            this.phrases[i].playPos = pp[i] || 0;
          }
          if (rs && this.phrases[i].state === 'recording') {
            this.phrases[i].recSamples = rs[i] || 0;
          }
        }
        this.workletNrStats = {
          reductionDb: Number(msg.noiseReductionDb) || 0,
          noiseFloorDb: Number(msg.noiseFloorDb) || -42,
          isCalibrating: Boolean(msg.isCalibratingNoise),
        };
        break;
      }
      case 'rec_complete': {
        const idx = msg.index as PhraseIndex;
        const nextState = (msg.nextState === 'stopped' ? 'stopped' : 'playing') as PhraseState;
        const left = msg.left instanceof Float32Array ? msg.left : new Float32Array(0);
        const right = msg.right instanceof Float32Array ? msg.right : new Float32Array(0);
        const sr = this.ctx ? this.ctx.sampleRate : 44100;
        const note = this.finalizeRecordingWithBuffers(idx, left, right, sr, nextState);
        const resolver = this.pendingRecResolvers.get(idx);
        if (resolver) {
          this.pendingRecResolvers.delete(idx);
          resolver(note);
        }
        this.emitState();
        break;
      }
      case 'overdub_complete': {
        const idx = msg.index as PhraseIndex;
        const left = msg.left instanceof Float32Array ? msg.left : new Float32Array(0);
        const right = msg.right instanceof Float32Array ? msg.right : new Float32Array(0);
        const p = this.phrases[idx];
        if (left.length > 0 && right.length > 0) {
          p.left = left;
          p.right = right;
          p.loopLength = Math.min(left.length, right.length);
          p.commitPreOverdubUndo();
        }
        this.emitState();
        break;
      }
    }
  }

  private syncWorkletConfig() {
    if (!this.workletNode) return;
    const nr = this.noiseRemover.getConfig();
    const dc = this.deClicker.getConfig();
    this.workletNode.port.postMessage({
      type: 'config',
      source: this.inputConfig.source,
      monitor: this.inputConfig.monitor,
      nrEnabled: nr.enabled,
      nrStrength: nr.strength,
      humNotch: nr.humNotch,
      deClickEnabled: dc.enabled,
      deClickSensitivity: dc.sensitivity,
      overdubLevel: this.overdubLevel,
      overdubDecay: this.overdubDecay,
    });
  }

  private syncWorkletTrack(index: PhraseIndex) {
    if (!this.workletNode) return;
    const p = this.phrases[index];
    this.workletNode.port.postMessage({
      type: 'set_track',
      index,
      level: p.level,
      pan: p.pan,
      reverse: p.reverse,
      muted: p.muted,
      state: p.state,
      playPos: p.playPos,
    });
  }

  private syncWorkletBuffer(index: PhraseIndex, fadeIn = false) {
    if (!this.workletNode) return;
    const p = this.phrases[index];
    const leftCopy = new Float32Array(p.left);
    const rightCopy = new Float32Array(p.right);
    this.workletNode.port.postMessage(
      {
        type: 'set_buffer',
        index,
        left: leftCopy,
        right: rightCopy,
        playPos: p.playPos,
        state: p.state,
        fadeIn,
      },
      [leftCopy.buffer, rightCopy.buffer]
    );
  }

  private startStateLoop() {
    if (this.stateEmitTimer !== null) return;
    this.stateEmitTimer = window.setInterval(() => {
      this.emitState();
    }, 80);
  }

  private processAudio(evt: AudioProcessingEvent) {
    const rawInL = evt.inputBuffer.getChannelData(0);
    const rawInR = evt.inputBuffer.numberOfChannels > 1 ? evt.inputBuffer.getChannelData(1) : rawInL;
    const outL = evt.outputBuffer.getChannelData(0);
    const outR = evt.outputBuffer.getChannelData(1);
    const len = outL.length;

    // Copy into reusable stereo scratch buffers so we never mutate browser inputBuffer
    if (this.nrBufL.length !== len) {
      this.nrBufL = new Float32Array(len);
      this.nrBufR = new Float32Array(len);
    }
    this.nrBufL.set(rawInL);
    this.nrBufR.set(rawInR);

    // Apply real-time click/snap suppressor BEFORE spectral noise remover on live Mic / USB input
    if (this.inputConfig.source !== 'synth') {
      this.deClicker.processBuffer(this.nrBufL, this.nrBufR, len);
      this.noiseRemover.processBuffer(this.nrBufL, this.nrBufR, len);
    }

    const inL = this.nrBufL;
    const inR = this.nrBufR;

    let maxInL = 0;
    let maxInR = 0;
    let maxOutL = 0;
    let maxOutR = 0;
    const monitorThrough =
      this.inputConfig.source === 'synth' ? true : this.inputConfig.monitor;

    const pMaxL: [number, number, number] = [0, 0, 0];
    const pMaxR: [number, number, number] = [0, 0, 0];

    // Copy cleaned input chunks if any phrase is recording
    for (let p = 0; p < 3; p++) {
      const tr = this.phrases[p];
      if (tr.state === 'recording') {
        tr.recChunksL.push(new Float32Array(inL));
        tr.recChunksR.push(new Float32Array(inR));
        tr.recSamples += len;
      }
    }

    for (let i = 0; i < len; i++) {
      const sInL = inL[i];
      const sInR = inR[i];
      if (Math.abs(sInL) > maxInL) maxInL = Math.abs(sInL);
      if (Math.abs(sInR) > maxInR) maxInR = Math.abs(sInR);

      let mixL = monitorThrough ? sInL : 0;
      let mixR = monitorThrough ? sInR : 0;

      for (let p = 0; p < 3; p++) {
        const tr = this.phrases[p];
        if ((tr.state === 'playing' || tr.state === 'overdubbing') && tr.loopLength > 0) {
          const readIdx = tr.reverse ? tr.loopLength - 1 - tr.playPos : tr.playPos;
          const prevL = tr.left[readIdx];
          const prevR = tr.right[readIdx];

          if (tr.state === 'overdubbing') {
            // Soft-clip saturation guard when layering multiple overdubs
            tr.left[readIdx] = Math.tanh((prevL * this.overdubDecay + sInL * this.overdubLevel) * 0.985);
            tr.right[readIdx] = Math.tanh((prevR * this.overdubDecay + sInR * this.overdubLevel) * 0.985);
          }

          if (!tr.muted) {
            // Equal-power pan law
            const angle = ((tr.pan + 1) * 0.5) * (Math.PI * 0.5);
            const gL = Math.cos(angle) * tr.level;
            const gR = Math.sin(angle) * tr.level;
            const pl = prevL * gL;
            const pr = prevR * gR;
            mixL += pl;
            mixR += pr;
            if (Math.abs(pl) > pMaxL[p]) pMaxL[p] = Math.abs(pl);
            if (Math.abs(pr) > pMaxR[p]) pMaxR[p] = Math.abs(pr);
          }

          tr.playPos = (tr.playPos + 1) % tr.loopLength;
        }
      }

      outL[i] = mixL;
      outR[i] = mixR;
      if (Math.abs(mixL) > maxOutL) maxOutL = Math.abs(mixL);
      if (Math.abs(mixR) > maxOutR) maxOutR = Math.abs(mixR);
    }

    // Smooth meter decay
    this.inputPeakL = Math.max(maxInL, this.inputPeakL * 0.82);
    this.inputPeakR = Math.max(maxInR, this.inputPeakR * 0.82);
    this.outputPeakL = Math.max(maxOutL, this.outputPeakL * 0.82);
    this.outputPeakR = Math.max(maxOutR, this.outputPeakR * 0.82);

    for (let p = 0; p < 3; p++) {
      this.phrases[p].meterL = Math.max(pMaxL[p], this.phrases[p].meterL * 0.8);
      this.phrases[p].meterR = Math.max(pMaxR[p], this.phrases[p].meterR * 0.8);
    }
  }

  // --- Audio Input & Devices ---
  public async listInputDevices(): Promise<AudioDeviceOption[]> {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      const all = await navigator.mediaDevices.enumerateDevices();
      return all
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => {
          const label = d.label || `Audio Input ${i + 1}`;
          const lower = label.toLowerCase();
          const isLikelyUsb =
            lower.includes('usb') ||
            lower.includes('focusrite') ||
            lower.includes('scarlett') ||
            lower.includes('behringer') ||
            lower.includes('steinberg') ||
            lower.includes('presonus') ||
            lower.includes('irig') ||
            lower.includes('zoom') ||
            lower.includes('boss') ||
            lower.includes('line 6') ||
            lower.includes('interface') ||
            lower.includes('codec');
          return { deviceId: d.deviceId, label, isLikelyUsb };
        });
    } catch {
      return [];
    }
  }

  public async configureInput(partial: Partial<AudioInputConfig>): Promise<void> {
    this.inputConfig = { ...this.inputConfig, ...partial };
    await this.ensureAudio();

    if (this.inputGainNode && this.ctx) {
      this.inputGainNode.gain.setTargetAtTime(this.inputConfig.gain, this.ctx.currentTime, 0.015);
    }

    if (partial.source !== undefined || partial.deviceId !== undefined || partial.rawInstrumentMode !== undefined || partial.routing !== undefined) {
      await this.reconnectInputStream();
    }
    this.syncWorkletConfig();
    this.emitState();
  }

  private disconnectMediaStream() {
    if (this.mediaSource) {
      this.mediaSource.disconnect();
      this.mediaSource = null;
    }
    if (this.routingSplitter) {
      this.routingSplitter.disconnect();
      this.routingSplitter = null;
    }
    if (this.routingMerger) {
      this.routingMerger.disconnect();
      this.routingMerger = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
  }

  private async getStreamWithFallback(): Promise<MediaStream> {
    const nrEnabled = this.noiseRemover.getConfig().enabled;
    const isUsbRaw = this.inputConfig.source === 'usb' || this.inputConfig.rawInstrumentMode;
    const useBrowserNoiseSuppression = !isUsbRaw && nrEnabled;

    // Keep echoCancellation OFF on music recordings (prevents Chrome/Android EC pumping & clicks!)
    const primaryConstraints: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: useBrowserNoiseSuppression,
      autoGainControl: false, // keep AGC off so silent background noise is never boosted
    };
    if (this.inputConfig.deviceId) {
      primaryConstraints.deviceId = { ideal: this.inputConfig.deviceId };
    }

    const attempts: (boolean | MediaTrackConstraints)[] = [
      primaryConstraints,
      {
        echoCancellation: false,
        noiseSuppression: useBrowserNoiseSuppression,
        autoGainControl: false,
      },
      true,
    ];

    let lastErr: unknown = null;
    for (const audio of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio });
      } catch (err) {
        lastErr = err;
        // Stop immediately on explicit user permission denial
        if (err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
          throw err;
        }
      }
    }
    throw lastErr;
  }

  private async reconnectInputStream(): Promise<void> {
    if (this.connectingInput) {
      return this.connectingInput;
    }

    const run = async () => {
      this.disconnectMediaStream();

      if (this.inputConfig.source === 'synth') {
        this.inputActive = true;
        this.inputError = null;
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.inputActive = false;
        this.inputError = 'Audio input API is unavailable in this browser. Use Pad input to test.';
        return;
      }

      try {
        const stream = await this.getStreamWithFallback();
        const ctx = await this.ensureAudio();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        this.mediaStream = stream;
        this.mediaSource = ctx.createMediaStreamSource(stream);
        this.noiseRemover.reset();
        this.workletNode?.port.postMessage({ type: 'reset_filters' });
        this.syncWorkletConfig();

        const track = stream.getAudioTracks()[0];
        const actualChannels = track?.getSettings().channelCount ?? 1;

        if (this.inputConfig.routing === 'stereo' || actualChannels < 2) {
          this.mediaSource.connect(this.inputGainNode!);
        } else {
          // Route mono channel 1 or 2 into both stereo channels
          this.routingSplitter = ctx.createChannelSplitter(2);
          this.routingMerger = ctx.createChannelMerger(2);
          const chIdx = this.inputConfig.routing === 'mono2' ? 1 : 0;
          this.mediaSource.connect(this.routingSplitter);
          this.routingSplitter.connect(this.routingMerger, chIdx, 0);
          this.routingSplitter.connect(this.routingMerger, chIdx, 1);
          this.routingMerger.connect(this.inputGainNode!);
        }

        if (track) {
          track.onended = () => {
            this.inputActive = false;
            this.inputError = 'Audio input device disconnected.';
            this.emitState();
          };
        }

        this.inputActive = true;
        this.inputError = null;
      } catch (err) {
        this.inputActive = false;
        if (err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
          this.inputError = 'Mic permission denied. Allow microphone access or switch to PAD input.';
        } else if (err instanceof Error && err.name === 'NotFoundError') {
          this.inputError = 'No microphone or USB audio interface detected. Switch to PAD input to test.';
        } else {
          this.inputError = 'Could not open audio input device. Check connection or switch to PAD.';
        }
      } finally {
        this.connectingInput = null;
        this.emitState();
      }
    };

    this.connectingInput = run();
    return this.connectingInput;
  }

  public async ensureInputReady(): Promise<{ ok: boolean; error: string | null }> {
    await this.ensureAudio();
    if (this.inputConfig.source === 'synth') {
      this.inputActive = true;
      this.inputError = null;
      return { ok: true, error: null };
    }
    const track = this.mediaStream?.getAudioTracks()[0];
    if (!this.mediaStream || !track || track.readyState !== 'live' || !this.inputActive) {
      await this.reconnectInputStream();
    }
    return { ok: this.inputActive, error: this.inputError };
  }

  // Built-in clean guitar/electric piano chord strum routed into looper input
  public async triggerChordStrum(freqs: number[], style: 'clean' | 'warm' = 'clean') {
    const ctx = await this.ensureAudio();
    if (!this.synthBus) return;

    const now = ctx.currentTime;
    freqs.forEach((freq, idx) => {
      const strumDelay = idx * 0.022;
      const start = now + strumDelay;

      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();

      osc.type = style === 'clean' ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);
      sub.type = 'sine';
      sub.frequency.setValueAtTime(freq * 0.5, start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(style === 'clean' ? 2800 : 1450, start);
      filter.frequency.exponentialRampToValueAtTime(620, start + 0.9);
      filter.Q.value = 1.2;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.16;

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 1.15);

      pan.pan.value = -0.35 + (idx / Math.max(1, freqs.length - 1)) * 0.7;

      osc.connect(filter);
      sub.connect(subGain);
      subGain.connect(filter);
      filter.connect(gain);
      gain.connect(pan);
      pan.connect(this.synthBus!);

      osc.start(start);
      sub.start(start);
      osc.stop(start + 1.2);
      sub.stop(start + 1.2);
    });
  }

  // --- RC-50 Phrase Controls ---
  public async pressRecPlay(
    index: PhraseIndex
  ): Promise<{ ok: boolean; error?: string; autoNote?: string }> {
    const ctx = await this.ensureAudio();
    this.selectedPhrase = index;
    const phrase = this.phrases[index];
    let autoNote = '';

    if (phrase.state === 'empty') {
      // Automatically connect mic / USB interface before recording
      const ready = await this.ensureInputReady();
      if (!ready.ok) {
        this.emitState();
        return { ok: false, error: ready.error ?? 'Audio input unavailable' };
      }

      // If Single mode, stop other playing/overdubbing phrases
      if (this.mode === 'single') {
        this.stopOtherPhrases(index);
      }
      // Also stop any other recording phrase cleanly
      for (let i = 0; i < 3; i++) {
        if (i !== index && this.phrases[i].state === 'recording') {
          if (this.workletNode) {
            this.workletNode.port.postMessage({
              type: 'rec_stop',
              index: i,
              nextState: 'stopped',
            });
          } else {
            this.finalizeRecording(i as PhraseIndex, ctx.sampleRate);
          }
        }
      }
      phrase.recChunksL = [];
      phrase.recChunksR = [];
      phrase.recSamples = 0;
      phrase.state = 'recording';
      this.workletNode?.port.postMessage({ type: 'rec_start', index });
      // Auto-start rhythm clock if enabled
      if (this.rhythmEnabled && !this.clockRunning) {
        this.startClock();
      }
    } else if (phrase.state === 'recording') {
      if (this.workletNode) {
        autoNote = await new Promise<string>((resolve) => {
          const timeout = window.setTimeout(() => {
            this.pendingRecResolvers.delete(index);
            resolve('');
          }, 1500);
          this.pendingRecResolvers.set(index, (note) => {
            window.clearTimeout(timeout);
            resolve(note);
          });
          this.workletNode!.port.postMessage({
            type: 'rec_stop',
            index,
            nextState: 'playing',
          });
        });
      } else {
        autoNote = this.finalizeRecording(index, ctx.sampleRate);
      }
      if (phrase.loopLength === 0) {
        this.emitState();
        return { ok: false, error: 'Recording was too short — hold longer while playing.' };
      }
    } else if (phrase.state === 'playing') {
      // Automatically connect mic / USB interface before overdubbing
      const ready = await this.ensureInputReady();
      if (!ready.ok) {
        this.emitState();
        return { ok: false, error: ready.error ?? 'Audio input unavailable' };
      }
      // Transition to Overdub
      phrase.snapshotForUndo();
      phrase.state = 'overdubbing';
      this.syncWorkletTrack(index);
    } else if (phrase.state === 'overdubbing') {
      // Finish Overdub and commit undo snapshot
      phrase.state = 'playing';
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'overdub_stop',
          index,
          nextState: 'playing',
        });
      } else {
        phrase.commitPreOverdubUndo();
      }
    } else if (phrase.state === 'stopped') {
      if (this.mode === 'single') {
        this.stopOtherPhrases(index);
        phrase.playPos = 0;
      } else {
        // Align to Phrase 1 or first active loop if present
        const ref = this.findSyncReference(index);
        if (ref && phrase.loopLength > 0) {
          phrase.playPos = ref.playPos % phrase.loopLength;
        }
      }
      phrase.state = 'playing';
      this.syncWorkletTrack(index);
      if (this.rhythmEnabled && !this.clockRunning) {
        this.startClock();
      }
    }

    this.emitState();
    return { ok: true, autoNote: autoNote || undefined };
  }

  /**
   * Dedicated Overdub punch-in / punch-out button action:
   * - empty: starts recording base loop first
   * - recording: finishes base loop and immediately arms overdubbing
   * - stopped: starts playback (synced to master in Multi mode) directly in overdubbing
   * - playing: punches into overdubbing (snapshots Undo buffer)
   * - overdubbing: commits layer to Undo stack and returns to playing
   */
  public async pressOverdub(
    index: PhraseIndex
  ): Promise<{ ok: boolean; error?: string; state?: PhraseState }> {
    const ctx = await this.ensureAudio();
    this.selectedPhrase = index;
    const phrase = this.phrases[index];

    if (phrase.state === 'empty') {
      const res = await this.pressRecPlay(index);
      return { ok: res.ok, error: res.error, state: this.phrases[index].state };
    }

    if (phrase.state === 'overdubbing') {
      phrase.state = 'playing';
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'overdub_stop',
          index,
          nextState: 'playing',
        });
      } else {
        phrase.commitPreOverdubUndo();
      }
      this.emitState();
      return { ok: true, state: 'playing' };
    }

    // Punching into overdub needs an active audio input
    const ready = await this.ensureInputReady();
    if (!ready.ok) {
      this.emitState();
      return { ok: false, error: ready.error ?? 'Audio input unavailable' };
    }

    if (phrase.state === 'recording') {
      if (this.workletNode) {
        await new Promise<string>((resolve) => {
          const timeout = window.setTimeout(() => {
            this.pendingRecResolvers.delete(index);
            resolve('');
          }, 1500);
          this.pendingRecResolvers.set(index, (note) => {
            window.clearTimeout(timeout);
            resolve(note);
          });
          this.workletNode!.port.postMessage({
            type: 'rec_stop',
            index,
            nextState: 'playing',
          });
        });
      } else {
        this.finalizeRecording(index, ctx.sampleRate);
      }
      if (phrase.loopLength === 0) {
        this.emitState();
        return { ok: false, error: 'Recording was too short — record a base loop first.' };
      }
      phrase.snapshotForUndo();
      phrase.state = 'overdubbing';
      this.syncWorkletTrack(index);
    } else if (phrase.state === 'playing') {
      phrase.snapshotForUndo();
      phrase.state = 'overdubbing';
      this.syncWorkletTrack(index);
    } else if (phrase.state === 'stopped') {
      if (this.mode === 'single') {
        this.stopOtherPhrases(index);
        phrase.playPos = 0;
      } else {
        const ref = this.findSyncReference(index);
        if (ref && phrase.loopLength > 0) {
          phrase.playPos = ref.playPos % phrase.loopLength;
        }
      }
      phrase.snapshotForUndo();
      phrase.state = 'overdubbing';
      this.syncWorkletTrack(index);
      if (this.rhythmEnabled && !this.clockRunning) {
        this.startClock();
      }
    }

    this.emitState();
    return { ok: true, state: phrase.state };
  }

  public setOverdubSettings(partial: { level?: number; decay?: number }) {
    if (partial.level !== undefined) {
      this.overdubLevel = Math.max(0.25, Math.min(1.15, partial.level));
    }
    if (partial.decay !== undefined) {
      this.overdubDecay = Math.max(0.7, Math.min(1.0, partial.decay));
    }
    this.syncWorkletConfig();
    this.emitState();
  }

  private getMasterLoopLength(excludeIndex: PhraseIndex): number {
    // Prefer Phrase 1 if it exists and differs from excludeIndex
    for (let i = 0; i < 3; i++) {
      if (i !== excludeIndex && this.phrases[i].loopLength > 0) {
        return this.phrases[i].loopLength;
      }
    }
    return 0;
  }

  private finalizeRecording(index: PhraseIndex, sampleRate: number): string {
    const phrase = this.phrases[index];
    const raw = phrase.extractRecordedBuffers();
    if (!raw) return '';
    return this.finalizeRecordingWithBuffers(index, raw.left, raw.right, sampleRate, 'playing');
  }

  private finalizeRecordingWithBuffers(
    index: PhraseIndex,
    rawLeft: Float32Array,
    rawRight: Float32Array,
    sampleRate: number,
    nextState: PhraseState
  ): string {
    const phrase = this.phrases[index];
    if (rawLeft.length === 0 || rawRight.length === 0) {
      phrase.state = 'empty';
      phrase.loopLength = 0;
      phrase.recSamples = 0;
      this.workletNode?.port.postMessage({ type: 'clear_track', index });
      return '';
    }

    // Optional offline precision click & snap sweep across the fresh recording
    let workL = rawLeft;
    let workR = rawRight;
    let clicksCleaned = 0;
    const dcCfg = this.deClicker.getConfig();
    if (dcCfg.enabled && this.inputConfig.source !== 'synth') {
      const dcRes = deClickStereoLoopBuffer(rawLeft, rawRight, sampleRate, dcCfg);
      workL = dcRes.left;
      workR = dcRes.right;
      clicksCleaned = dcRes.clicksRemoved;
    }

    const pattern = getPatternById(this.rhythmPatternId);
    const masterLen = this.getMasterLoopLength(index);

    const corrected = autoCorrectLoop(workL, workR, sampleRate, {
      config: this.autoCorrectConfig,
      bpm: this.bpm,
      beatsPerBar: pattern.beatsPerBar,
      quantize: this.quantize,
      rhythmRunning: this.rhythmEnabled && this.clockRunning,
      masterLoopLength: masterLen,
      isMultiMode: this.mode === 'multi',
    });

    if (corrected.detectedBpm && masterLen === 0 && !this.rhythmEnabled) {
      this.bpm = Math.max(40, Math.min(240, corrected.detectedBpm));
    }

    const changed =
      clicksCleaned > 0 ||
      (this.autoCorrectConfig.enabled &&
        (corrected.trimmedStartMs > 0 ||
          corrected.lockedBars !== null ||
          corrected.lockedToMasterRatio !== null ||
          Math.abs(corrected.gainDbApplied) > 0.5));

    phrase.commitBuffers(
      corrected.left,
      corrected.right,
      changed ? { left: rawLeft, right: rawRight } : undefined
    );
    phrase.state = phrase.loopLength > 0 ? nextState : 'empty';

    // Phase-lock immediately to any actively playing master phrase in Multi mode
    if (this.mode === 'multi' && nextState === 'playing') {
      const ref = this.findSyncReference(index);
      if (ref && phrase.loopLength > 0) {
        phrase.playPos = ref.playPos % phrase.loopLength;
      }
    }

    // Push finalized stereo loop straight to the AudioWorklet thread with click-free fade-in
    this.syncWorkletBuffer(index, true);

    const noteParts: string[] = [];
    if (clicksCleaned > 0) {
      noteParts.push(`de-clicked ${clicksCleaned} snap${clicksCleaned > 1 ? 's' : ''}`);
    }
    if (corrected.summary) {
      noteParts.push(corrected.summary.replace(/^Auto-corrected:\s*/i, ''));
    }
    const finalNote = noteParts.length > 0 ? `Auto-cleaned: ${noteParts.join(' · ')}` : '';
    this.lastAutoCorrectNote = finalNote;
    return finalNote;
  }

  private findSyncReference(exclude: PhraseIndex): PhraseTrack | null {
    for (let i = 0; i < 3; i++) {
      if (i !== exclude && (this.phrases[i].state === 'playing' || this.phrases[i].state === 'overdubbing')) {
        return this.phrases[i];
      }
    }
    return null;
  }

  private stopOtherPhrases(keepIndex: PhraseIndex) {
    for (let i = 0; i < 3; i++) {
      if (i !== keepIndex) {
        const p = this.phrases[i];
        if (p.state === 'overdubbing') {
          p.state = 'stopped';
          if (this.workletNode) {
            this.workletNode.port.postMessage({
              type: 'overdub_stop',
              index: i,
              nextState: 'stopped',
            });
          } else {
            p.commitPreOverdubUndo();
          }
        } else if (p.state === 'playing') {
          p.state = 'stopped';
          this.syncWorkletTrack(i as PhraseIndex);
        }
      }
    }
  }

  public stopPhrase(index: PhraseIndex) {
    this.selectedPhrase = index;
    const phrase = this.phrases[index];
    if (phrase.state === 'recording' && this.ctx) {
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'rec_stop',
          index,
          nextState: 'stopped',
        });
      } else {
        this.finalizeRecording(index, this.ctx.sampleRate);
        if (phrase.loopLength > 0) {
          phrase.state = 'stopped';
        }
        phrase.playPos = 0;
      }
    } else if (phrase.state === 'overdubbing') {
      phrase.state = 'stopped';
      phrase.playPos = 0;
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'overdub_stop',
          index,
          nextState: 'stopped',
        });
      } else {
        phrase.commitPreOverdubUndo();
      }
    } else if (phrase.state === 'playing') {
      phrase.state = 'stopped';
      phrase.playPos = 0;
      this.syncWorkletTrack(index);
    }
    if (!this.hasAnyActivePhrase() && !this.rhythmEnabled) {
      this.stopClock();
    }
    this.emitState();
  }

  public async toggleAllStartStop() {
    await this.ensureAudio();
    const anyPlaying = this.phrases.some(
      (p) => p.state === 'playing' || p.state === 'overdubbing' || p.state === 'recording'
    );

    if (anyPlaying) {
      for (let i = 0; i < 3; i++) {
        const p = this.phrases[i];
        if (p.state === 'recording' && this.ctx) {
          if (this.workletNode) {
            this.workletNode.port.postMessage({
              type: 'rec_stop',
              index: i,
              nextState: 'stopped',
            });
          } else {
            this.finalizeRecording(i as PhraseIndex, this.ctx.sampleRate);
            if (p.loopLength > 0) {
              p.state = 'stopped';
            }
            p.playPos = 0;
          }
        } else if (p.state === 'overdubbing') {
          p.state = 'stopped';
          p.playPos = 0;
          if (this.workletNode) {
            this.workletNode.port.postMessage({
              type: 'overdub_stop',
              index: i,
              nextState: 'stopped',
            });
          } else {
            p.commitPreOverdubUndo();
          }
        } else if (p.state === 'playing') {
          p.state = 'stopped';
          p.playPos = 0;
          this.syncWorkletTrack(i as PhraseIndex);
        }
      }
      this.stopClock();
    } else {
      let started = false;
      for (let i = 0; i < 3; i++) {
        const p = this.phrases[i];
        if (p.state === 'stopped' && p.loopLength > 0) {
          if (this.mode === 'single' && started) continue;
          p.playPos = 0;
          p.state = 'playing';
          this.syncWorkletTrack(i as PhraseIndex);
          started = true;
        }
      }
      if (this.rhythmEnabled || started) {
        this.startClock();
      }
    }
    this.emitState();
  }

  public clearPhrase(index: PhraseIndex) {
    this.phrases[index].clear();
    this.workletNode?.port.postMessage({ type: 'clear_track', index });
    this.emitState();
  }

  public undoPhrase(index: PhraseIndex) {
    const p = this.phrases[index];
    if (p.state === 'overdubbing') {
      p.state = 'playing';
      if (!this.workletNode) {
        p.commitPreOverdubUndo();
      }
    }
    p.undo();
    this.syncWorkletBuffer(index, true);
    this.emitState();
  }

  public redoPhrase(index: PhraseIndex) {
    this.phrases[index].redo();
    this.syncWorkletBuffer(index, true);
    this.emitState();
  }

  public undoOrRedoActive() {
    const p = this.phrases[this.selectedPhrase];
    if (p.canUndo) {
      this.undoPhrase(this.selectedPhrase);
    } else if (p.canRedo) {
      this.redoPhrase(this.selectedPhrase);
    }
  }

  public setPhraseLevel(index: PhraseIndex, level: number) {
    this.phrases[index].level = Math.max(0, Math.min(1.25, level));
    this.syncWorkletTrack(index);
    this.emitState();
  }

  public setPhrasePan(index: PhraseIndex, pan: number) {
    this.phrases[index].pan = Math.max(-1, Math.min(1, pan));
    this.syncWorkletTrack(index);
    this.emitState();
  }

  public togglePhraseReverse(index: PhraseIndex) {
    this.phrases[index].reverse = !this.phrases[index].reverse;
    this.syncWorkletTrack(index);
    this.emitState();
  }

  public togglePhraseMute(index: PhraseIndex) {
    this.phrases[index].muted = !this.phrases[index].muted;
    this.syncWorkletTrack(index);
    this.emitState();
  }

  public selectPhrase(index: PhraseIndex) {
    this.selectedPhrase = index;
    this.emitState();
  }

  // --- Global Controls ---
  public setMode(mode: LoopMode) {
    this.mode = mode;
    if (mode === 'single') {
      const playingIdx = this.phrases.findIndex(
        (p) => p.state === 'playing' || p.state === 'overdubbing'
      );
      if (playingIdx >= 0) {
        this.stopOtherPhrases(playingIdx as PhraseIndex);
      }
    }
    this.emitState();
  }

  public toggleMode() {
    this.setMode(this.mode === 'single' ? 'multi' : 'single');
  }

  public setBpm(bpm: number) {
    this.bpm = Math.max(40, Math.min(240, Math.round(bpm)));
    this.emitState();
  }

  public tapTempo(): number {
    const now = performance.now();
    if (this.tapTimes.length > 0 && now - this.tapTimes[this.tapTimes.length - 1] > 2200) {
      this.tapTimes = [];
    }
    this.tapTimes.push(now);
    if (this.tapTimes.length > 5) {
      this.tapTimes.shift();
    }
    if (this.tapTimes.length >= 2) {
      let sum = 0;
      for (let i = 1; i < this.tapTimes.length; i++) {
        sum += this.tapTimes[i] - this.tapTimes[i - 1];
      }
      const avgMs = sum / (this.tapTimes.length - 1);
      const nextBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
      this.bpm = nextBpm;
      this.emitState();
    }
    return this.bpm;
  }

  public setQuantize(q: boolean) {
    this.quantize = q;
    this.emitState();
  }

  public setMasterLevel(level: number) {
    this.masterLevel = Math.max(0, Math.min(1.25, level));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterLevel, this.ctx.currentTime, 0.015);
    }
    this.emitState();
  }

  public async setRhythmEnabled(enabled: boolean) {
    this.rhythmEnabled = enabled;
    if (enabled) {
      await this.ensureAudio();
      this.startClock();
    } else if (!this.hasAnyActivePhrase()) {
      this.stopClock();
    }
    this.emitState();
  }

  public setRhythmPattern(id: string) {
    this.rhythmPatternId = id;
    this.currentStep = 0;
    this.currentBeat = 0;
    this.emitState();
  }

  public setRhythmLevel(level: number) {
    this.rhythmLevel = Math.max(0, Math.min(1.25, level));
    if (this.rhythmSynth) {
      this.rhythmSynth.setLevel(this.rhythmLevel);
    }
    this.emitState();
  }

  private hasAnyActivePhrase(): boolean {
    return this.phrases.some(
      (p) => p.state === 'playing' || p.state === 'overdubbing' || p.state === 'recording'
    );
  }

  // --- Lookahead Rhythm Sequencer ---
  private startClock() {
    if (!this.ctx || this.clockRunning) return;
    this.clockRunning = true;
    this.currentStep = 0;
    this.currentBeat = 0;
    this.currentBar = 1;
    this.nextStepTime = this.ctx.currentTime + 0.03;

    this.clockTimer = window.setInterval(() => this.schedulerTick(), 25);
  }

  private stopClock() {
    this.clockRunning = false;
    if (this.clockTimer !== null) {
      window.clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    this.currentBeat = 0;
    this.currentBar = 1;
  }

  private schedulerTick() {
    if (!this.ctx || !this.clockRunning) return;
    const lookahead = 0.09;
    const pattern = getPatternById(this.rhythmPatternId);
    const stepDur = (60 / Math.max(40, this.bpm)) / pattern.subdivision;

    while (this.nextStepTime < this.ctx.currentTime + lookahead) {
      if (this.rhythmEnabled && this.rhythmSynth) {
        this.rhythmSynth.triggerStep(pattern, this.currentStep, this.nextStepTime);
      }

      if (this.currentStep % pattern.subdivision === 0) {
        this.currentBeat = Math.floor(this.currentStep / pattern.subdivision) % pattern.beatsPerBar;
      }

      this.nextStepTime += stepDur;
      this.currentStep += 1;
      if (this.currentStep >= pattern.steps) {
        this.currentStep = 0;
        this.currentBar += 1;
      }
    }
  }

  // --- Patch Save / Load / Export ---
  public exportPatchRecord(slot: number, name: string): PatchRecord {
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    let totalDurationSec = 0;
    let hasAudio = false;

    const serialized = this.phrases.map((p): SerializedPhrase => {
      if (p.loopLength > 0) {
        hasAudio = true;
        const dur = p.loopLength / sr;
        if (dur > totalDurationSec) totalDurationSec = dur;
        return {
          level: p.level,
          pan: p.pan,
          reverse: p.reverse,
          durationSec: dur,
          sampleRate: sr,
          wavBuffer: encodeStereoWav(p.left, p.right, sr),
        };
      }
      return {
        level: p.level,
        pan: p.pan,
        reverse: p.reverse,
        durationSec: 0,
        sampleRate: sr,
        wavBuffer: null,
      };
    }) as [SerializedPhrase, SerializedPhrase, SerializedPhrase];

    return {
      slot,
      name: name.trim() || `PATCH ${String(slot).padStart(2, '0')}`,
      bpm: this.bpm,
      mode: this.mode,
      rhythmPatternId: this.rhythmPatternId,
      rhythmLevel: this.rhythmLevel,
      rhythmEnabled: this.rhythmEnabled,
      masterLevel: this.masterLevel,
      quantize: this.quantize,
      updatedAt: Date.now(),
      hasAudio,
      totalDurationSec,
      phrases: serialized,
    };
  }

  public loadPatchRecord(patch: PatchRecord) {
    this.stopClock();
    this.bpm = patch.bpm;
    this.mode = patch.mode;
    this.rhythmPatternId = patch.rhythmPatternId;
    this.rhythmLevel = patch.rhythmLevel;
    this.rhythmEnabled = patch.rhythmEnabled;
    this.masterLevel = patch.masterLevel;
    this.quantize = patch.quantize;

    if (this.rhythmSynth) this.rhythmSynth.setLevel(this.rhythmLevel);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterLevel, this.ctx.currentTime, 0.015);
    }

    for (let i = 0; i < 3; i++) {
      const sp = patch.phrases[i];
      const tr = this.phrases[i];
      tr.level = sp.level;
      tr.pan = sp.pan;
      tr.reverse = sp.reverse;
      tr.muted = false;
      if (sp.wavBuffer) {
        const decoded = decodeStereoWav(sp.wavBuffer);
        if (decoded) {
          tr.loadBuffers(decoded.left, decoded.right);
          this.syncWorkletBuffer(i as PhraseIndex, false);
        } else {
          tr.clear();
          this.workletNode?.port.postMessage({ type: 'clear_track', index: i });
        }
      } else {
        tr.clear();
        this.workletNode?.port.postMessage({ type: 'clear_track', index: i });
      }
      this.syncWorkletTrack(i as PhraseIndex);
    }
    this.emitState();
  }

  public createBlankPatch() {
    this.stopClock();
    for (let i = 0; i < 3; i++) {
      this.phrases[i].clear();
      this.phrases[i].level = 0.85;
      this.phrases[i].pan = 0;
      this.phrases[i].reverse = false;
      this.phrases[i].muted = false;
      this.workletNode?.port.postMessage({ type: 'clear_track', index: i });
      this.syncWorkletTrack(i as PhraseIndex);
    }
    this.emitState();
  }

  public exportMixdownWav(): Blob | null {
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const maxLen = Math.max(
      this.phrases[0].loopLength,
      this.phrases[1].loopLength,
      this.phrases[2].loopLength
    );
    if (maxLen === 0) return null;

    const mixL = new Float32Array(maxLen);
    const mixR = new Float32Array(maxLen);

    for (let p = 0; p < 3; p++) {
      const tr = this.phrases[p];
      if (tr.loopLength === 0 || tr.muted) continue;
      const angle = ((tr.pan + 1) * 0.5) * (Math.PI * 0.5);
      const gL = Math.cos(angle) * tr.level;
      const gR = Math.sin(angle) * tr.level;
      for (let i = 0; i < maxLen; i++) {
        const idx = i % tr.loopLength;
        const rIdx = tr.reverse ? tr.loopLength - 1 - idx : idx;
        mixL[i] += tr.left[rIdx] * gL;
        mixR[i] += tr.right[rIdx] * gR;
      }
    }

    // Soft limit master bounce
    for (let i = 0; i < maxLen; i++) {
      mixL[i] = Math.tanh(mixL[i] * this.masterLevel);
      mixR[i] = Math.tanh(mixR[i] * this.masterLevel);
    }

    const wav = encodeStereoWav(mixL, mixR, sr);
    return new Blob([wav], { type: 'audio/wav' });
  }

  public getNoiseConfig(): NoiseRemoverConfig {
    return this.noiseRemover.getConfig();
  }

  public updateNoiseConfig(partial: Partial<NoiseRemoverConfig>) {
    const prevEnabled = this.noiseRemover.getConfig().enabled;
    this.noiseRemover.updateConfig(partial);
    const nextEnabled = this.noiseRemover.getConfig().enabled;

    // Reconnect mic when NR toggles so browser OS-level noiseSuppression switches in sync
    if (
      partial.enabled !== undefined &&
      prevEnabled !== nextEnabled &&
      this.inputConfig.source === 'mic' &&
      !this.inputConfig.rawInstrumentMode &&
      this.mediaStream
    ) {
      void this.reconnectInputStream();
    }
    this.syncWorkletConfig();
    this.emitState();
  }

  public async calibrateRoomNoise(): Promise<{ ok: boolean; error?: string }> {
    const ready = await this.ensureInputReady();
    if (!ready.ok) {
      return { ok: false, error: ready.error ?? 'Connect mic or USB input first' };
    }
    this.noiseRemover.startRoomCalibration(1.1);
    this.workletNode?.port.postMessage({ type: 'calibrate_noise', durationSec: 1.1 });
    return { ok: true };
  }

  public cleanRecordedLoops(): number {
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const cfg = this.noiseRemover.getConfig();
    let cleanedCount = 0;
    for (let i = 0; i < 3; i++) {
      const p = this.phrases[i];
      if (p.loopLength > 0 && p.state !== 'recording') {
        const res = cleanStereoLoopBuffer(p.left, p.right, sr, cfg);
        p.applyProcessedBuffers(res.left, res.right);
        this.syncWorkletBuffer(i as PhraseIndex, true);
        cleanedCount += 1;
      }
    }
    if (cleanedCount > 0) this.emitState();
    return cleanedCount;
  }

  public getDeClickConfig(): DeClickConfig {
    return this.deClicker.getConfig();
  }

  public updateDeClickConfig(partial: Partial<DeClickConfig>) {
    this.deClicker.updateConfig(partial);
    this.syncWorkletConfig();
    this.emitState();
  }

  public deClickPhrase(index: PhraseIndex): { ok: boolean; clicksRemoved: number; error?: string } {
    this.stopWavePreview();
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') {
      return { ok: false, clicksRemoved: 0, error: 'Nothing recorded on this phrase' };
    }
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const cfg: DeClickConfig = { ...this.deClicker.getConfig(), enabled: true };
    const res = deClickStereoLoopBuffer(p.left, p.right, sr, cfg);
    if (res.clicksRemoved > 0) {
      p.applyProcessedBuffers(res.left, res.right);
      this.syncWorkletBuffer(index, true);
      this.emitState();
    }
    return { ok: true, clicksRemoved: res.clicksRemoved };
  }

  public getPhraseStereoSnapshot(index: PhraseIndex): {
    left: Float32Array;
    right: Float32Array;
    sampleRate: number;
    durationSec: number;
  } | null {
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') return null;
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    return {
      left: new Float32Array(p.left.subarray(0, p.loopLength)),
      right: new Float32Array(p.right.subarray(0, p.loopLength)),
      sampleRate: sr,
      durationSec: p.loopLength / sr,
    };
  }

  public applyAiRepair(
    index: PhraseIndex,
    plan: AiRepairPlan
  ): { ok: boolean; result?: AiRepairExecutionResult; error?: string } {
    this.stopWavePreview();
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') {
      return { ok: false, error: 'Nothing recorded on this phrase' };
    }
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const result = applyAiRepairPlan(p.left, p.right, sr, plan);
    p.applyProcessedBuffers(result.left, result.right);
    this.syncWorkletBuffer(index, true);
    this.emitState();
    return { ok: true, result };
  }

  public getAutoCorrectConfig(): AutoCorrectConfig {
    return { ...this.autoCorrectConfig };
  }

  public updateAutoCorrectConfig(partial: Partial<AutoCorrectConfig>) {
    this.autoCorrectConfig = { ...this.autoCorrectConfig, ...partial };
    this.emitState();
  }

  public getLastAutoCorrectNote(): string {
    return this.lastAutoCorrectNote;
  }

  public getPhraseWaveData(index: PhraseIndex): {
    sampleRate: number;
    loopLength: number;
    durationSec: number;
    peaks: number[];
    reverse: boolean;
  } | null {
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') return null;
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const buckets = 240;
    const peaks = new Array<number>(buckets).fill(0);
    const step = Math.max(1, p.loopLength / buckets);
    for (let b = 0; b < buckets; b++) {
      const start = Math.floor(b * step);
      const end = Math.min(p.loopLength, Math.floor((b + 1) * step));
      let max = 0;
      const stride = Math.max(1, Math.floor((end - start) / 48));
      for (let i = start; i < end; i += stride) {
        const amp = Math.max(Math.abs(p.left[i]), Math.abs(p.right[i]));
        if (amp > max) max = amp;
      }
      peaks[b] = Math.min(1, max);
    }
    return {
      sampleRate: sr,
      loopLength: p.loopLength,
      durationSec: p.loopLength / sr,
      peaks,
      reverse: p.reverse,
    };
  }

  private previewNode: AudioBufferSourceNode | null = null;

  public stopWavePreview() {
    if (this.previewNode) {
      try {
        this.previewNode.stop();
        this.previewNode.disconnect();
      } catch {
        // already stopped
      }
      this.previewNode = null;
    }
  }

  public async startWavePreview(
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    onProgress?: (norm: number) => void
  ): Promise<boolean> {
    this.stopWavePreview();
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') return false;
    const ctx = await this.ensureAudio();
    const sr = ctx.sampleRate;

    const sIdx = Math.max(0, Math.min(p.loopLength - 2, Math.floor(startNorm * p.loopLength)));
    const eIdx = Math.max(sIdx + Math.min(p.loopLength, 64), Math.min(p.loopLength, Math.floor(endNorm * p.loopLength)));
    const sliceLen = eIdx - sIdx;
    if (sliceLen < 64) return false;

    const buf = ctx.createBuffer(2, sliceLen, sr);
    buf.getChannelData(0).set(p.left.subarray(sIdx, eIdx));
    buf.getChannelData(1).set(p.right.subarray(sIdx, eIdx));

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.masterGain ?? ctx.destination);
    src.start();
    this.previewNode = src;

    if (onProgress) {
      const startedAt = ctx.currentTime;
      const dur = sliceLen / sr;
      const tick = () => {
        if (this.previewNode !== src) return;
        const frac = ((ctx.currentTime - startedAt) % dur) / dur;
        onProgress(startNorm + frac * (endNorm - startNorm));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    return true;
  }

  public trimPhrase(
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    options: { snapZeroCross: boolean; applyFade: boolean }
  ): { ok: boolean; durationSec: number; error?: string } {
    this.stopWavePreview();
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') {
      return { ok: false, durationSec: 0, error: 'Nothing recorded on this phrase' };
    }
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const minSamples = Math.round(sr * 0.15);

    let sIdx = Math.max(0, Math.min(p.loopLength - minSamples, Math.floor(startNorm * p.loopLength)));
    let eIdx = Math.max(sIdx + minSamples, Math.min(p.loopLength, Math.floor(endNorm * p.loopLength)));

    // Optional zero-crossing snap within 4ms to avoid clicks/pops at the cut point
    if (options.snapZeroCross) {
      const searchWin = Math.round(sr * 0.004);
      const findZero = (target: number) => {
        const lo = Math.max(1, target - searchWin);
        const hi = Math.min(p.loopLength - 1, target + searchWin);
        let best = target;
        let bestDist = Infinity;
        for (let i = lo; i < hi; i++) {
          const a = p.left[i - 1] + p.right[i - 1];
          const b = p.left[i] + p.right[i];
          if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) {
            const dist = Math.abs(i - target);
            if (dist < bestDist) {
              bestDist = dist;
              best = i;
            }
          }
        }
        return best;
      };
      sIdx = findZero(sIdx);
      eIdx = findZero(eIdx);
      if (eIdx - sIdx < minSamples) {
        return { ok: false, durationSec: 0, error: 'Selection too short (min 0.15s)' };
      }
    }

    const newLen = eIdx - sIdx;
    const nextL = new Float32Array(newLen);
    const nextR = new Float32Array(newLen);
    nextL.set(p.left.subarray(sIdx, eIdx));
    nextR.set(p.right.subarray(sIdx, eIdx));

    if (options.applyFade) {
      const fadeSamples = Math.min(Math.round(sr * 0.008), Math.floor(newLen / 8));
      for (let i = 0; i < fadeSamples; i++) {
        const g = Math.sin((i / fadeSamples) * Math.PI * 0.5);
        nextL[i] *= g;
        nextR[i] *= g;
        nextL[newLen - 1 - i] *= g;
        nextR[newLen - 1 - i] *= g;
      }
    }

    p.applyProcessedBuffers(nextL, nextR);
    this.syncWorkletBuffer(index, true);
    this.emitState();
    return { ok: true, durationSec: newLen / sr };
  }

  public silencePhraseRange(
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    options: { snapZeroCross: boolean; applyFade: boolean }
  ): { ok: boolean; silencedSec: number; error?: string } {
    this.stopWavePreview();
    const p = this.phrases[index];
    if (p.loopLength === 0 || p.state === 'recording') {
      return { ok: false, silencedSec: 0, error: 'Nothing recorded on this phrase' };
    }
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const minSamples = Math.round(sr * 0.02);

    let sIdx = Math.max(0, Math.min(p.loopLength - minSamples, Math.floor(startNorm * p.loopLength)));
    let eIdx = Math.max(sIdx + minSamples, Math.min(p.loopLength, Math.floor(endNorm * p.loopLength)));

    if (options.snapZeroCross) {
      const searchWin = Math.round(sr * 0.004);
      const findZero = (target: number) => {
        const lo = Math.max(1, target - searchWin);
        const hi = Math.min(p.loopLength - 1, target + searchWin);
        let best = target;
        let bestDist = Infinity;
        for (let i = lo; i < hi; i++) {
          const a = p.left[i - 1] + p.right[i - 1];
          const b = p.left[i] + p.right[i];
          if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) {
            const dist = Math.abs(i - target);
            if (dist < bestDist) {
              bestDist = dist;
              best = i;
            }
          }
        }
        return best;
      };
      sIdx = findZero(sIdx);
      eIdx = findZero(eIdx);
      if (eIdx - sIdx < minSamples) {
        return { ok: false, silencedSec: 0, error: 'Selection too short to silence' };
      }
    }

    const nextL = new Float32Array(p.left);
    const nextR = new Float32Array(p.right);

    // Silence the selected region while keeping loop length intact
    nextL.fill(0, sIdx, eIdx);
    nextR.fill(0, sIdx, eIdx);

    // Smooth short fade-out entering the silence and fade-in exiting it (prevents pops/clicks)
    if (options.applyFade) {
      const fadeSamples = Math.round(sr * 0.006);
      const fadeOutLen = Math.min(fadeSamples, sIdx);
      for (let i = 0; i < fadeOutLen; i++) {
        const g = Math.cos(((i + 1) / fadeOutLen) * Math.PI * 0.5);
        const idx = sIdx - fadeOutLen + i;
        nextL[idx] *= g;
        nextR[idx] *= g;
      }
      const fadeInLen = Math.min(fadeSamples, p.loopLength - eIdx);
      for (let i = 0; i < fadeInLen; i++) {
        const g = Math.sin(((i + 1) / fadeInLen) * Math.PI * 0.5);
        const idx = eIdx + i;
        nextL[idx] *= g;
        nextR[idx] *= g;
      }
    }

    p.applyProcessedBuffers(nextL, nextR);
    this.syncWorkletBuffer(index, true);
    this.emitState();
    return { ok: true, silencedSec: (eIdx - sIdx) / sr };
  }

  public autoSyncAllLoops(): { count: number; summary: string } {
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const pattern = getPatternById(this.rhythmPatternId);
    let count = 0;
    let firstNote = '';
    const refMaster = this.phrases.find((p) => p.loopLength > 0)?.loopLength ?? 0;

    for (let i = 0; i < 3; i++) {
      const p = this.phrases[i];
      if (p.loopLength === 0 || p.state === 'recording') continue;
      const isMaster = i === 0 || refMaster === p.loopLength;
      const res = autoCorrectLoop(p.left, p.right, sr, {
        config: { ...this.autoCorrectConfig, enabled: true },
        bpm: this.bpm,
        beatsPerBar: pattern.beatsPerBar,
        quantize: this.quantize,
        rhythmRunning: this.rhythmEnabled && this.clockRunning,
        masterLoopLength: isMaster ? 0 : refMaster,
        isMultiMode: this.mode === 'multi',
      });
      p.applyProcessedBuffers(res.left, res.right);
      this.syncWorkletBuffer(i as PhraseIndex, true);
      if (!firstNote && res.summary) firstNote = res.summary;
      count += 1;
    }

    // Re-align phase of playing phrases to Phrase 1 or first active loop
    const ref = this.phrases.find((p) => p.state === 'playing' || p.state === 'overdubbing');
    if (ref && ref.loopLength > 0) {
      for (let i = 0; i < 3; i++) {
        const p = this.phrases[i];
        if (p !== ref && p.loopLength > 0) {
          p.playPos = ref.playPos % p.loopLength;
          this.syncWorkletTrack(i as PhraseIndex);
        }
      }
    }

    if (count > 0) this.emitState();
    return { count, summary: firstNote || `Aligned ${count} phrase${count > 1 ? 's' : ''}` };
  }

  public getMeters(): MeterLevels {
    const nrStats = this.workletNode ? this.workletNrStats : this.noiseRemover.getStats();
    return {
      inputL: Math.min(1, this.inputPeakL),
      inputR: Math.min(1, this.inputPeakR),
      outputL: Math.min(1, this.outputPeakL),
      outputR: Math.min(1, this.outputPeakR),
      phraseL: [
        Math.min(1, this.phrases[0].meterL),
        Math.min(1, this.phrases[1].meterL),
        Math.min(1, this.phrases[2].meterL),
      ],
      phraseR: [
        Math.min(1, this.phrases[0].meterR),
        Math.min(1, this.phrases[1].meterR),
        Math.min(1, this.phrases[2].meterR),
      ],
      noiseReductionDb: this.inputConfig.source === 'synth' ? 0 : nrStats.reductionDb,
      noiseFloorDb: nrStats.noiseFloorDb,
      isCalibratingNoise: nrStats.isCalibrating,
    };
  }

  public getInputConfig(): AudioInputConfig {
    return { ...this.inputConfig };
  }

  public getStatus(): EngineStatus {
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    const pattern = getPatternById(this.rhythmPatternId);
    const allPlaying = this.phrases.some(
      (p) => p.state === 'playing' || p.state === 'overdubbing'
    );
    const anyRecording = this.phrases.some(
      (p) => p.state === 'recording' || p.state === 'overdubbing'
    );

    return {
      isRunning: this.ctx !== null && this.ctx.state === 'running',
      inputActive: this.inputActive,
      inputError: this.inputError,
      sampleRate: sr,
      mode: this.mode,
      bpm: this.bpm,
      quantize: this.quantize,
      currentBeat: this.currentBeat,
      currentBar: this.currentBar,
      rhythmEnabled: this.rhythmEnabled,
      rhythmPatternId: this.rhythmPatternId,
      rhythmLevel: this.rhythmLevel,
      masterLevel: this.masterLevel,
      selectedPhrase: this.selectedPhrase,
      allPlaying,
      anyRecording,
      overdubLevel: this.overdubLevel,
      overdubDecay: this.overdubDecay,
      phrases: [
        this.phrases[0].toSnapshot(sr, this.bpm, pattern.beatsPerBar),
        this.phrases[1].toSnapshot(sr, this.bpm, pattern.beatsPerBar),
        this.phrases[2].toSnapshot(sr, this.bpm, pattern.beatsPerBar),
      ],
    };
  }

  private emitState() {
    this.onStateChange(this.getStatus());
  }

  public dispose() {
    this.stopClock();
    if (this.stateEmitTimer !== null) {
      window.clearInterval(this.stateEmitTimer);
      this.stateEmitTimer = null;
    }
    this.disconnectMediaStream();
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
