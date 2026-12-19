export type PhraseIndex = 0 | 1 | 2;

export type PhraseState =
  | 'empty'
  | 'recording'
  | 'playing'
  | 'overdubbing'
  | 'stopped';

export type LoopMode = 'single' | 'multi';

export type AudioInputSource = 'mic' | 'usb' | 'synth';

export type ChannelRouting = 'stereo' | 'mono1' | 'mono2';

export interface PhraseSnapshot {
  index: PhraseIndex;
  state: PhraseState;
  level: number; // 0..1.25 (unity = 1)
  pan: number; // -1..1
  reverse: boolean;
  muted: boolean;
  durationSec: number;
  progress: number; // 0..1 playhead
  bars: number;
  canUndo: boolean;
  canRedo: boolean;
  peaks: number[]; // normalized 0..1 display waveform
  overdubLayers: number;
}

export interface RhythmPattern {
  id: string;
  name: string;
  genre: string;
  beatsPerBar: number; // 3, 4, or 6
  subdivision: number; // steps per beat (typically 4 for 16th, 3 for triplets)
  steps: number; // total steps in 1-bar loop
  swing?: number; // 0..0.35
  // arrays of velocities 0..1 matching `steps` length
  kick: number[];
  snare: number[];
  hat: number[];
  openHat?: number[];
  rim?: number[];
  clap?: number[];
  ride?: number[];
  shaker?: number[];
}

export interface AudioInputConfig {
  source: AudioInputSource;
  deviceId: string;
  routing: ChannelRouting;
  gain: number; // 0..2.5
  monitor: boolean;
  rawInstrumentMode: boolean; // disables echoCancellation/noiseSuppression/AGC for guitar interfaces
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
  isLikelyUsb: boolean;
}

export interface MeterLevels {
  inputL: number;
  inputR: number;
  outputL: number;
  outputR: number;
  phraseL: [number, number, number];
  phraseR: [number, number, number];
  noiseReductionDb: number;
  noiseFloorDb: number;
  isCalibratingNoise: boolean;
}

export interface SerializedPhrase {
  level: number;
  pan: number;
  reverse: boolean;
  durationSec: number;
  sampleRate: number;
  // WAV-encoded stereo ArrayBuffer
  wavBuffer: ArrayBuffer | null;
}

export interface PatchRecord {
  slot: number; // 1..99
  name: string;
  bpm: number;
  mode: LoopMode;
  rhythmPatternId: string;
  rhythmLevel: number;
  rhythmEnabled: boolean;
  masterLevel: number;
  quantize: boolean;
  updatedAt: number;
  hasAudio: boolean;
  totalDurationSec: number;
  phrases: [SerializedPhrase, SerializedPhrase, SerializedPhrase];
}

export interface PatchSummary {
  slot: number;
  name: string;
  bpm: number;
  mode: LoopMode;
  rhythmPatternId: string;
  hasAudio: boolean;
  totalDurationSec: number;
  updatedAt: number;
  phraseCount: number;
}

export type FootswitchActionId =
  | 'phrase1_recplay'
  | 'phrase1_stop'
  | 'phrase2_recplay'
  | 'phrase2_stop'
  | 'phrase3_recplay'
  | 'phrase3_stop'
  | 'all_start_stop'
  | 'tap_tempo'
  | 'undo_redo'
  | 'toggle_rhythm'
  | 'toggle_mode'
  | 'overdub_active'
  | 'patch_prev'
  | 'patch_next';

export interface FootswitchBinding {
  action: FootswitchActionId;
  label: string;
  description: string;
  keyCode: string; // KeyboardEvent.code (also supports Bluetooth HID pedals)
  midiType?: 'cc' | 'note';
  midiChannel?: number; // 1..16 (0 = omni)
  midiNumber?: number; // CC or note number
}

export interface EngineStatus {
  isRunning: boolean;
  inputActive: boolean;
  inputError: string | null;
  sampleRate: number;
  mode: LoopMode;
  bpm: number;
  quantize: boolean;
  currentBeat: number; // 0..beatsPerBar-1
  currentBar: number;
  rhythmEnabled: boolean;
  rhythmPatternId: string;
  rhythmLevel: number;
  masterLevel: number;
  selectedPhrase: PhraseIndex;
  allPlaying: boolean;
  anyRecording: boolean;
  overdubLevel: number;
  overdubDecay: number;
  phrases: [PhraseSnapshot, PhraseSnapshot, PhraseSnapshot];
}
