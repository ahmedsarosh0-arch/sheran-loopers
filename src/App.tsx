import { useCallback, useEffect, useRef, useState } from 'react';
import { RC50LoopEngine } from './audio/loopEngine';
import { DEFAULT_NOISE_CONFIG, NoiseRemoverConfig } from './audio/noiseRemover';
import { AutoCorrectConfig, DEFAULT_AUTO_CORRECT_CONFIG } from './audio/autoLoopCorrector';
import { DeClickConfig, DEFAULT_DECLICK_CONFIG } from './audio/deClick';
import { requestAiRepairPlan } from './audio/aiRepair';
import {
  AudioDeviceOption,
  AudioInputConfig,
  EngineStatus,
  FootswitchActionId,
  FootswitchBinding,
  MeterLevels,
  PatchSummary,
  PhraseIndex,
} from './types/looper';
import {
  DEFAULT_BINDINGS,
  FOOTSWITCH_PRESETS,
  FootswitchManager,
  formatKeyCode,
  formatMidiBinding,
  loadBindings,
  MidiState,
  saveBindings,
} from './input/footswitch';
import {
  deletePatchRecord,
  formatSlot,
  listPatchSummaries,
  loadPatchRecord,
  savePatchRecord,
} from './storage/patchStore';
import { LcdDisplay } from './components/LcdDisplay';
import { PhraseChannel } from './components/PhraseChannel';
import { RotaryKnob } from './components/RotaryKnob';
import { PatchDrawer } from './components/PatchDrawer';
import { AudioIoDrawer } from './components/AudioIoDrawer';
import { FootswitchModal } from './components/FootswitchModal';
import { RhythmModal } from './components/RhythmModal';
import {
  AiRepairReport,
  WaveEditorData,
  WaveEditorModal,
} from './components/WaveEditorModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { getPatternById } from './audio/rhythmEngine';
import {
  Cable,
  Drum,
  FolderOpen,
  Loader2,
  Mic,
  Music,
  Save,
  Sparkles,
  Undo2,
  Usb,
} from 'lucide-react';

const INITIAL_STATUS: EngineStatus = {
  isRunning: false,
  inputActive: false,
  inputError: null,
  sampleRate: 44100,
  mode: 'multi',
  bpm: 110,
  quantize: true,
  currentBeat: 0,
  currentBar: 1,
  rhythmEnabled: false,
  rhythmPatternId: 'rock-basic',
  rhythmLevel: 0.72,
  masterLevel: 0.88,
  selectedPhrase: 0,
  allPlaying: false,
  anyRecording: false,
  overdubLevel: 0.92,
  overdubDecay: 1.0,
  phrases: [0, 1, 2].map((i) => ({
    index: i as PhraseIndex,
    state: 'empty',
    level: 0.85,
    pan: 0,
    reverse: false,
    muted: false,
    durationSec: 0,
    progress: 0,
    bars: 0,
    canUndo: false,
    canRedo: false,
    peaks: new Array(96).fill(0),
    overdubLayers: 0,
  })) as EngineStatus['phrases'],
};

const INITIAL_METERS: MeterLevels = {
  inputL: 0,
  inputR: 0,
  outputL: 0,
  outputR: 0,
  phraseL: [0, 0, 0],
  phraseR: [0, 0, 0],
  noiseReductionDb: 0,
  noiseFloorDb: -42,
  isCalibratingNoise: false,
};

const NOISE_STORAGE_KEY = 'rc50_noise_remover_v2';

function loadNoiseConfig(): NoiseRemoverConfig {
  try {
    const raw = localStorage.getItem(NOISE_STORAGE_KEY);
    if (!raw) return DEFAULT_NOISE_CONFIG;
    return { ...DEFAULT_NOISE_CONFIG, ...(JSON.parse(raw) as Partial<NoiseRemoverConfig>) };
  } catch {
    return DEFAULT_NOISE_CONFIG;
  }
}

const AUTO_CORRECT_STORAGE_KEY = 'rc50_auto_correct_v1';

function loadAutoCorrectConfig(): AutoCorrectConfig {
  try {
    const raw = localStorage.getItem(AUTO_CORRECT_STORAGE_KEY);
    if (!raw) return DEFAULT_AUTO_CORRECT_CONFIG;
    return { ...DEFAULT_AUTO_CORRECT_CONFIG, ...(JSON.parse(raw) as Partial<AutoCorrectConfig>) };
  } catch {
    return DEFAULT_AUTO_CORRECT_CONFIG;
  }
}

const DECLICK_STORAGE_KEY = 'rc50_declick_v1';

function loadDeClickConfig(): DeClickConfig {
  try {
    const raw = localStorage.getItem(DECLICK_STORAGE_KEY);
    if (!raw) return DEFAULT_DECLICK_CONFIG;
    return { ...DEFAULT_DECLICK_CONFIG, ...(JSON.parse(raw) as Partial<DeClickConfig>) };
  } catch {
    return DEFAULT_DECLICK_CONFIG;
  }
}

const QUICK_CHORDS = [
  { label: 'Em7', key: 'A', freqs: [164.81, 246.94, 293.66, 392.0] },
  { label: 'Gmaj7', key: 'S', freqs: [196.0, 246.94, 293.66, 369.99] },
  { label: 'Cmaj7', key: 'D', freqs: [130.81, 196.0, 246.94, 329.63] },
  { label: 'D6', key: 'F', freqs: [146.83, 220.0, 246.94, 369.99] },
];

export default function App() {
  const engineRef = useRef<RC50LoopEngine | null>(null);
  const footswitchRef = useRef<FootswitchManager | null>(null);

  const [status, setStatus] = useState<EngineStatus>(INITIAL_STATUS);
  const [meters, setMeters] = useState<MeterLevels>(INITIAL_METERS);
  const [inputConfig, setInputConfig] = useState<AudioInputConfig>({
    source: 'mic',
    deviceId: '',
    routing: 'stereo',
    gain: 1.0,
    monitor: false,
    rawInstrumentMode: false,
  });
  const [devices, setDevices] = useState<AudioDeviceOption[]>([]);
  const [noiseConfig, setNoiseConfig] = useState<NoiseRemoverConfig>(() => loadNoiseConfig());
  const [deClickConfig, setDeClickConfig] = useState<DeClickConfig>(() => loadDeClickConfig());
  const [autoCorrect, setAutoCorrect] = useState<AutoCorrectConfig>(() => loadAutoCorrectConfig());

  // Patch Memory state
  const [patchSlot, setPatchSlot] = useState(1);
  const [patchName, setPatchName] = useState('Init Loop');
  const [patches, setPatches] = useState<PatchSummary[]>([]);

  // Drawers & Modals
  const [patchDrawerOpen, setPatchDrawerOpen] = useState(false);
  const [audioDrawerOpen, setAudioDrawerOpen] = useState(false);
  const [footswitchModalOpen, setFootswitchModalOpen] = useState(false);
  const [rhythmModalOpen, setRhythmModalOpen] = useState(false);
  const [waveEditorData, setWaveEditorData] = useState<WaveEditorData | null>(null);
  const [aiRepairing, setAiRepairing] = useState(false);
  const [aiReport, setAiReport] = useState<AiRepairReport | null>(null);

  // Footswitch / MIDI
  const [bindings, setBindings] = useState<FootswitchBinding[]>(() => loadBindings());
  const [midiState, setMidiState] = useState<MidiState>({
    supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    enabled: false,
    devices: [],
    error: null,
  });
  const [learningMidiAction, setLearningMidiAction] = useState<FootswitchActionId | null>(null);

  // Feedback toast
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [tapFlash, setTapFlash] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  // Initialize Looper Engine
  useEffect(() => {
    const engine = new RC50LoopEngine((nextStatus) => {
      setStatus(nextStatus);
    });
    engine.updateNoiseConfig(noiseConfig);
    engine.updateDeClickConfig(deClickConfig);
    engine.updateAutoCorrectConfig(autoCorrect);
    engineRef.current = engine;

    // Load saved patch summaries from IndexedDB
    listPatchSummaries().then((list) => {
      setPatches(list);
      const first = list.find((p) => p.slot === 1);
      if (first) {
        setPatchName(first.name);
      }
    });

    // Request device list silently
    engine.listInputDevices().then(setDevices);

    // Smooth throttled meter polling (~18 Hz) so React never stalls live audio recording
    const meterTimer = window.setInterval(() => {
      setMeters(engine.getMeters());
    }, 55);

    return () => {
      window.clearInterval(meterTimer);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleLoadPatch = useCallback(
    async (slot: number) => {
      const clamped = Math.max(1, Math.min(99, slot));
      setPatchSlot(clamped);
      const record = await loadPatchRecord(clamped);
      if (record && engineRef.current) {
        engineRef.current.loadPatchRecord(record);
        setPatchName(record.name);
        showToast(`Loaded Patch ${formatSlot(clamped)} · ${record.name}`);
      } else {
        setPatchName(`Patch ${formatSlot(clamped)}`);
        engineRef.current?.createBlankPatch();
      }
    },
    [showToast]
  );

  const handlePatchStep = useCallback(
    (delta: number) => {
      const next = ((patchSlot - 1 + delta + 99) % 99) + 1;
      handleLoadPatch(next);
    },
    [patchSlot, handleLoadPatch]
  );

  const handleTapTempo = useCallback(() => {
    if (!engineRef.current) return;
    const nextBpm = engineRef.current.tapTempo();
    setTapFlash(true);
    window.setTimeout(() => setTapFlash(false), 110);
    if (nextBpm) {
      // silent visual flash
    }
  }, []);

  const handleSavePatch = useCallback(
    async (slot: number, name: string) => {
      if (!engineRef.current) return;
      const record = engineRef.current.exportPatchRecord(slot, name);
      await savePatchRecord(record);
      const list = await listPatchSummaries();
      setPatches(list);
      setPatchSlot(slot);
      setPatchName(record.name);
      showToast(`Saved Patch ${formatSlot(slot)} · ${record.name}`);
    },
    [showToast]
  );

  const handleDeletePatch = useCallback(
    async (slot: number) => {
      await deletePatchRecord(slot);
      const list = await listPatchSummaries();
      setPatches(list);
      showToast(`Cleared Patch ${formatSlot(slot)}`);
    },
    [showToast]
  );

  const handleExportWav = useCallback(() => {
    if (!engineRef.current) return;
    const blob = engineRef.current.exportMixdownWav();
    if (!blob) {
      showToast('Record at least one phrase before exporting');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sheran-loopers-patch-${formatSlot(patchSlot)}-${patchName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'loop'}.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Exported stereo WAV mixdown');
  }, [patchSlot, patchName, showToast]);

  const handleRecPlay = useCallback(
    async (idx: PhraseIndex) => {
      if (!engineRef.current) return;
      const res = await engineRef.current.pressRecPlay(idx);
      if (!res.ok && res.error) {
        showToast(res.error);
        if (!res.error.includes('too short')) {
          setAudioDrawerOpen(true);
        }
      } else if (res.autoNote) {
        showToast(res.autoNote);
      }
    },
    [showToast]
  );

  const handleOverdub = useCallback(
    async (idx: PhraseIndex) => {
      if (!engineRef.current) return;
      const res = await engineRef.current.pressOverdub(idx);
      if (!res.ok && res.error) {
        showToast(res.error);
        if (!res.error.includes('too short')) {
          setAudioDrawerOpen(true);
        }
      } else if (res.state === 'overdubbing') {
        showToast(`Overdubbing Phrase ${idx + 1} — tap End Dub when done`);
      } else if (res.state === 'playing') {
        showToast(`Added overdub layer on Phrase ${idx + 1} (Undo available)`);
      }
    },
    [showToast]
  );

  const executeAction = useCallback(
    (action: FootswitchActionId, source?: string) => {
      const engine = engineRef.current;
      if (!engine) return;

      switch (action) {
        case 'phrase1_recplay':
          handleRecPlay(0);
          break;
        case 'phrase1_stop':
          engine.stopPhrase(0);
          break;
        case 'phrase2_recplay':
          handleRecPlay(1);
          break;
        case 'phrase2_stop':
          engine.stopPhrase(1);
          break;
        case 'phrase3_recplay':
          handleRecPlay(2);
          break;
        case 'phrase3_stop':
          engine.stopPhrase(2);
          break;
        case 'all_start_stop':
          engine.toggleAllStartStop();
          break;
        case 'tap_tempo':
          handleTapTempo();
          break;
        case 'undo_redo':
          engine.undoOrRedoActive();
          break;
        case 'overdub_active':
          void handleOverdub(engine.getStatus().selectedPhrase);
          break;
        case 'toggle_rhythm':
          engine.setRhythmEnabled(!engine.getStatus().rhythmEnabled);
          break;
        case 'toggle_mode':
          engine.toggleMode();
          showToast(
            engine.getStatus().mode === 'multi' ? 'Multi Phrase Mode' : 'Single Phrase Mode'
          );
          break;
        case 'patch_prev':
          handlePatchStep(-1);
          break;
        case 'patch_next':
          handlePatchStep(1);
          break;
      }

      if (source && source.startsWith('MIDI')) {
        showToast(`${source}`);
      }
    },
    [handleOverdub, handlePatchStep, handleRecPlay, handleTapTempo, showToast]
  );

  const executeActionRef = useRef(executeAction);
  executeActionRef.current = executeAction;
  const footswitchModalOpenRef = useRef(footswitchModalOpen);
  footswitchModalOpenRef.current = footswitchModalOpen;
  const inputSourceRef = useRef(inputConfig.source);
  inputSourceRef.current = inputConfig.source;

  // Initialize FootswitchManager once so active MIDI connections never drop
  useEffect(() => {
    const manager = new FootswitchManager(
      bindings,
      (action, source) => executeActionRef.current(action, source),
      (state) => setMidiState(state)
    );
    footswitchRef.current = manager;

    const onKeyDown = (e: KeyboardEvent) => {
      if (footswitchModalOpenRef.current) return;
      if (inputSourceRef.current === 'synth' && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          const chordIdx = ['KeyA', 'KeyS', 'KeyD', 'KeyF'].indexOf(e.code);
          if (chordIdx >= 0 && QUICK_CHORDS[chordIdx]) {
            e.preventDefault();
            engineRef.current?.triggerChordStrum(QUICK_CHORDS[chordIdx].freqs, 'clean');
            return;
          }
        }
      }
      manager.handleKeyDown(e);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      manager.dispose();
      footswitchRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push updated bindings into the existing manager instance
  useEffect(() => {
    footswitchRef.current?.setBindings(bindings);
  }, [bindings]);

  // MIDI Learn handler
  useEffect(() => {
    if (!footswitchRef.current) return;
    if (!learningMidiAction) {
      footswitchRef.current.setMidiLearnCallback(null);
      return;
    }
    footswitchRef.current.setMidiLearnCallback((msg) => {
      setBindings((prev) => {
        const next = prev.map((b) =>
          b.action === learningMidiAction
            ? { ...b, midiType: msg.type, midiChannel: msg.channel, midiNumber: msg.number }
            : b
        );
        saveBindings(next);
        return next;
      });
      setLearningMidiAction(null);
      showToast(`Mapped ${msg.type.toUpperCase()} ${msg.number} (Ch ${msg.channel})`);
    });
  }, [learningMidiAction, showToast]);

  const handleUpdateBinding = useCallback(
    (action: FootswitchActionId, patch: Partial<FootswitchBinding>) => {
      setBindings((prev) => {
        const next = prev.map((b) => (b.action === action ? { ...b, ...patch } : b));
        saveBindings(next);
        return next;
      });
      showToast('Footswitch mapping updated');
    },
    [showToast]
  );

  const handleApplyPreset = useCallback(
    (presetId: string) => {
      const preset = FOOTSWITCH_PRESETS[presetId];
      if (!preset) return;
      const next = DEFAULT_BINDINGS.map((def) => {
        const override = preset.overrides[def.action];
        return override ? { ...def, ...override } : def;
      });
      setBindings(next);
      saveBindings(next);
      showToast(`Applied ${preset.name} preset`);
    },
    [showToast]
  );

  const handleUpdateInputConfig = useCallback(
    async (partial: Partial<AudioInputConfig>) => {
      const merged = { ...inputConfig, ...partial };
      setInputConfig(merged);
      if (engineRef.current) {
        await engineRef.current.configureInput(partial);
        const list = await engineRef.current.listInputDevices();
        setDevices(list);
      }
    },
    [inputConfig]
  );

  const handleUpdateNoiseConfig = useCallback((partial: Partial<NoiseRemoverConfig>) => {
    setNoiseConfig((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.updateNoiseConfig(partial);
      try {
        localStorage.setItem(NOISE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const handleCalibrateNoise = useCallback(async () => {
    if (!engineRef.current) return;
    const res = await engineRef.current.calibrateRoomNoise();
    if (res.ok) {
      showToast('Sampling room noise for 1s — stay quiet');
    } else if (res.error) {
      showToast(res.error);
    }
  }, [showToast]);

  const handleCleanLoops = useCallback(() => {
    if (!engineRef.current) return;
    const count = engineRef.current.cleanRecordedLoops();
    if (count > 0) {
      showToast(`Cleaned background noise on ${count} phrase${count > 1 ? 's' : ''} (Undo available)`);
    } else {
      showToast('Record a loop first to clean');
    }
  }, [showToast]);

  const handleUpdateAutoCorrect = useCallback((partial: Partial<AutoCorrectConfig>) => {
    setAutoCorrect((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.updateAutoCorrectConfig(partial);
      try {
        localStorage.setItem(AUTO_CORRECT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const handleAutoSyncNow = useCallback(() => {
    if (!engineRef.current) return;
    const res = engineRef.current.autoSyncAllLoops();
    if (res.count > 0) {
      showToast(res.summary);
    } else {
      showToast('Record a loop first to sync');
    }
  }, [showToast]);

  const handleOpenWaveEditor = useCallback(
    (idx: PhraseIndex) => {
      if (!engineRef.current) return;
      const wave = engineRef.current.getPhraseWaveData(idx);
      if (!wave) {
        showToast('Record audio on this phrase first');
        return;
      }
      setWaveEditorData({ index: idx, ...wave });
    },
    [showToast]
  );

  const handleApplyWaveCut = useCallback(
    (
      idx: PhraseIndex,
      startNorm: number,
      endNorm: number,
      options: { snapZeroCross: boolean; applyFade: boolean }
    ) => {
      if (!engineRef.current) return;
      const res = engineRef.current.trimPhrase(idx, startNorm, endNorm, options);
      if (res.ok) {
        showToast(`Trimmed Phrase ${idx + 1} to ${res.durationSec.toFixed(2)}s (Undo available)`);
        setWaveEditorData(null);
      } else if (res.error) {
        showToast(res.error);
      }
    },
    [showToast]
  );

  const handleStopWavePreview = useCallback(() => {
    engineRef.current?.stopWavePreview();
  }, []);

  const handleStartWavePreview = useCallback(
    async (
      idx: PhraseIndex,
      startNorm: number,
      endNorm: number,
      onProgress: (norm: number) => void
    ) => {
      if (!engineRef.current) return false;
      return engineRef.current.startWavePreview(idx, startNorm, endNorm, onProgress);
    },
    []
  );

  const handleCloseWaveEditor = useCallback(() => {
    engineRef.current?.stopWavePreview();
    setWaveEditorData(null);
  }, []);

  const handleSilenceWaveRange = useCallback(
    (
      idx: PhraseIndex,
      startNorm: number,
      endNorm: number,
      options: { snapZeroCross: boolean; applyFade: boolean }
    ) => {
      if (!engineRef.current) return;
      const res = engineRef.current.silencePhraseRange(idx, startNorm, endNorm, options);
      if (res.ok) {
        // Refresh waveform peaks immediately so the silenced flat region appears live
        const updated = engineRef.current.getPhraseWaveData(idx);
        if (updated) {
          setWaveEditorData({ index: idx, ...updated });
        }
        showToast(`Silenced ${res.silencedSec.toFixed(2)}s on Phrase ${idx + 1} (Undo available)`);
      } else if (res.error) {
        showToast(res.error);
      }
    },
    [showToast]
  );

  const handleWaveEditorUndo = useCallback(
    (idx: PhraseIndex) => {
      if (!engineRef.current) return;
      engineRef.current.undoPhrase(idx);
      const updated = engineRef.current.getPhraseWaveData(idx);
      if (updated) {
        setWaveEditorData({ index: idx, ...updated });
      }
      showToast(`Undid last edit on Phrase ${idx + 1}`);
    },
    [showToast]
  );

  const handleUpdateDeClick = useCallback((partial: Partial<DeClickConfig>) => {
    setDeClickConfig((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.updateDeClickConfig(partial);
      try {
        localStorage.setItem(DECLICK_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const handleDeClickWavePhrase = useCallback(
    (idx: PhraseIndex) => {
      if (!engineRef.current) return;
      const res = engineRef.current.deClickPhrase(idx);
      if (res.ok) {
        const updated = engineRef.current.getPhraseWaveData(idx);
        if (updated) {
          setWaveEditorData({ index: idx, ...updated });
        }
        showToast(
          res.clicksRemoved > 0
            ? `Removed ${res.clicksRemoved} click${res.clicksRemoved > 1 ? 's & snaps' : ' / snap'} on Phrase ${idx + 1}`
            : `No sharp clicks or snaps found on Phrase ${idx + 1}`
        );
      } else if (res.error) {
        showToast(res.error);
      }
    },
    [showToast]
  );

  const handleAiRepairPhrase = useCallback(
    async (idx: PhraseIndex) => {
      const engine = engineRef.current;
      if (!engine || aiRepairing) return;

      const snap = engine.getPhraseStereoSnapshot(idx);
      if (!snap) {
        showToast('Record audio on this phrase first to repair');
        return;
      }

      setAiRepairing(true);
      showToast(`AI listening to Phrase ${idx + 1} to diagnose & repair...`);
      try {
        const currentStatus = engine.getStatus();
        const pattern = getPatternById(currentStatus.rhythmPatternId);
        const { plan } = await requestAiRepairPlan({
          left: snap.left,
          right: snap.right,
          sampleRate: snap.sampleRate,
          durationSec: snap.durationSec,
          bpm: currentStatus.bpm,
          beatsPerBar: pattern.beatsPerBar,
          mode: currentStatus.mode,
          phraseNumber: idx + 1,
        });

        const applied = engine.applyAiRepair(idx, plan);
        if (!applied.ok || !applied.result) {
          showToast(applied.error || 'Could not apply AI repair');
          return;
        }

        // Refresh Wave Editor peaks live if currently inspecting this phrase
        const updatedWave = engine.getPhraseWaveData(idx);
        if (updatedWave) {
          setWaveEditorData((prev) =>
            prev && prev.index === idx ? { index: idx, ...updatedWave } : prev
          );
        }

        setAiReport({
          phraseIndex: idx,
          diagnosis: plan.diagnosis,
          issuesDetected: plan.issuesDetected,
          appliedSteps: applied.result.appliedSteps,
          summary: plan.summary,
        });

        showToast(
          applied.result.appliedSteps.length > 0
            ? `AI repaired Phrase ${idx + 1}: ${applied.result.appliedSteps.slice(0, 3).join(' · ')} (Undo available)`
            : `AI repaired Phrase ${idx + 1} (Undo available)`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'AI repair failed. Please try again.';
        showToast(msg);
      } finally {
        setAiRepairing(false);
      }
    },
    [aiRepairing, showToast]
  );

  const getBinding = (id: FootswitchActionId) => bindings.find((b) => b.action === id);
  const hasAnyAudio = status.phrases.some((p) => p.state !== 'empty');

  const inputIcon =
    inputConfig.source === 'usb' ? (
      <Usb className="w-3.5 h-3.5" />
    ) : inputConfig.source === 'mic' ? (
      <Mic className="w-3.5 h-3.5" />
    ) : (
      <Music className="w-3.5 h-3.5" />
    );

  const allPedalActive = status.allPlaying || status.anyRecording;
  const activePhrase = status.phrases[status.selectedPhrase];

  return (
    <div className="min-h-screen w-full bg-[#101113] text-zinc-100 flex flex-col">
      {/* Compact 3-Zone Hardware Utility Top Bar */}
      <header className="w-full max-w-[1440px] mx-auto flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 h-14 border-b border-zinc-800/80 shrink-0">
        <span className="font-display text-lg sm:text-2xl font-bold tracking-[0.06em] sm:tracking-[0.08em] uppercase text-white whitespace-nowrap shrink-0">
          Sheran Loopers
        </span>

        <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setPatchDrawerOpen(true)}
            className="min-h-[38px] px-2.5 sm:px-3 rounded-md text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Patches</span>
          </button>
          <button
            type="button"
            onClick={() => setRhythmModalOpen(true)}
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              status.rhythmEnabled
                ? 'text-amber-300 bg-amber-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-800/80'
            }`}
          >
            <Drum className="w-3.5 h-3.5" />
            <span>Rhythm</span>
          </button>
          <button
            type="button"
            onClick={() => {
              engineRef.current?.listInputDevices().then(setDevices);
              setAudioDrawerOpen(true);
            }}
            className="min-h-[38px] px-2.5 sm:px-3 rounded-md text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            {inputIcon}
            <span>Audio I/O</span>
          </button>
          <button
            type="button"
            onClick={() => setFootswitchModalOpen(true)}
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              midiState.devices.length > 0
                ? 'text-emerald-300 bg-emerald-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-800/80'
            }`}
          >
            <Cable className="w-3.5 h-3.5" />
            <span>Footswitch</span>
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => handleSavePatch(patchSlot, patchName)}
            className="min-h-[38px] px-3.5 sm:px-4 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save Patch</span>
            <span className="sm:hidden">Save</span>
          </button>
        </div>
      </header>

      {/* Main Stage Area hosting the Landscape RC-50 Chassis */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto flex flex-col justify-center px-3 sm:px-6 py-4 sm:py-6 gap-4">
        {/* Physical RC-50 Floorboard Chassis */}
        <section
          aria-label="Sheran Loopers Pedalboard"
          className="rc-chassis rounded-2xl overflow-hidden border border-zinc-700/60 flex items-stretch"
        >
          {/* Left Crimson Anodized Side Panel */}
          <div className="rc-red-side hidden md:flex w-6 lg:w-7 flex-col justify-between items-center py-5 shrink-0 border-r border-black/50">
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
          </div>

          {/* Core Hardware Faceplate */}
          <div className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 flex flex-col gap-5">
            {/* Upper Control Deck: Mode/Rhythm Switches | Dot-Matrix LCD | Master Knobs */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              {/* Left Zone: Mode, Rhythm & Quantize */}
              <div className="lg:col-span-3 flex flex-wrap lg:flex-col gap-2.5 justify-between">
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="font-display text-xl font-bold tracking-wider uppercase text-red-500 leading-none">
                    Sheran Loopers
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">
                    3-PHRASE STEREO
                  </span>
                </div>

                {/* Single / Multi Mode Segmented Switch */}
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0d0e10] border border-zinc-800 w-full">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.setMode('single')}
                    className={`flex-1 min-h-[36px] rounded-md font-display text-xs font-bold tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap ${
                      status.mode === 'single'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Single
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.setMode('multi')}
                    className={`flex-1 min-h-[36px] rounded-md font-display text-xs font-bold tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap ${
                      status.mode === 'multi'
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Multi
                  </button>
                </div>

                <div className="flex items-center gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.setRhythmEnabled(!status.rhythmEnabled)}
                    className={`rc-hw-btn flex-1 min-h-[38px] px-2.5 rounded-md font-display text-xs font-bold tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      status.rhythmEnabled
                        ? 'text-emerald-300 ring-1 ring-emerald-500/60'
                        : 'text-zinc-300'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        status.rhythmEnabled ? 'rc-led-green-on' : 'rc-led-off'
                      }`}
                    />
                    <span>Rhythm</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.setQuantize(!status.quantize)}
                    className={`rc-hw-btn flex-1 min-h-[38px] px-2.5 rounded-md font-display text-xs font-bold tracking-wider uppercase cursor-pointer whitespace-nowrap ${
                      status.quantize ? 'text-amber-300 ring-1 ring-amber-500/50' : 'text-zinc-400'
                    }`}
                  >
                    {status.quantize ? 'Quant: Bar' : 'Quant: Free'}
                  </button>
                </div>
              </div>

              {/* Center Zone: Signature Backlit LCD */}
              <div className="lg:col-span-6">
                <LcdDisplay
                  status={status}
                  meters={meters}
                  patchSlot={patchSlot}
                  patchName={patchName}
                  inputSource={inputConfig.source}
                  midiDeviceCount={midiState.devices.length}
                  onPatchStep={handlePatchStep}
                  onOpenPatches={() => setPatchDrawerOpen(true)}
                  onOpenRhythm={() => setRhythmModalOpen(true)}
                  onOpenAudio={() => setAudioDrawerOpen(true)}
                  onToggleMode={() => engineRef.current?.toggleMode()}
                />
              </div>

              {/* Right Zone: Master Rotary Knobs */}
              <div className="lg:col-span-3 flex items-center justify-around sm:justify-end gap-4 sm:gap-5 px-2">
                <RotaryKnob
                  label="Guide"
                  value={status.rhythmLevel}
                  min={0}
                  max={1.25}
                  defaultValue={0.72}
                  size={48}
                  accent="green"
                  onChange={(v) => engineRef.current?.setRhythmLevel(v)}
                />
                <RotaryKnob
                  label="Input"
                  value={inputConfig.gain}
                  min={0}
                  max={2.2}
                  defaultValue={1.0}
                  size={48}
                  accent="amber"
                  onChange={(v) => handleUpdateInputConfig({ gain: v })}
                  formatValue={(v) => `${Math.round(v * 100)}`}
                />
                <RotaryKnob
                  label="Master"
                  value={status.masterLevel}
                  min={0}
                  max={1.25}
                  defaultValue={0.88}
                  size={52}
                  accent="red"
                  onChange={(v) => engineRef.current?.setMasterLevel(v)}
                />
              </div>
            </div>

            {/* Silkscreen Divider Rule */}
            <div className="h-[1px] bg-gradient-to-r from-red-700/60 via-zinc-700/80 to-red-700/60" />

            {/* Lower Pedal Deck: 3 Phrase Channels + Master Control Pedals */}
            <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-12 gap-3.5 items-stretch">
              {status.phrases.map((phrase) => {
                const recAction = `phrase${phrase.index + 1}_recplay` as FootswitchActionId;
                const stopAction = `phrase${phrase.index + 1}_stop` as FootswitchActionId;
                const recBinding = getBinding(recAction);
                const stopBinding = getBinding(stopAction);
                const pMeter = Math.max(meters.phraseL[phrase.index], meters.phraseR[phrase.index]);
                const activeMeter =
                  phrase.state === 'recording'
                    ? Math.max(meters.inputL, meters.inputR)
                    : pMeter;

                return (
                  <div key={phrase.index} className="xl:col-span-3 flex flex-col">
                    <PhraseChannel
                      phrase={phrase}
                      isSelected={status.selectedPhrase === phrase.index}
                      recKeyHint={recBinding ? formatKeyCode(recBinding.keyCode) : ''}
                      stopKeyHint={stopBinding ? formatKeyCode(stopBinding.keyCode) : ''}
                      midiRecHint={
                        midiState.devices.length > 0 && recBinding
                          ? formatMidiBinding(recBinding).split(' · ')[0]
                          : undefined
                      }
                      meterLevel={activeMeter}
                      onRecPlay={handleRecPlay}
                      onOverdub={handleOverdub}
                      onStop={(idx) => engineRef.current?.stopPhrase(idx)}
                      onUndo={(idx) => engineRef.current?.undoPhrase(idx)}
                      onRedo={(idx) => engineRef.current?.redoPhrase(idx)}
                      onClear={(idx) => engineRef.current?.clearPhrase(idx)}
                      onToggleReverse={(idx) => engineRef.current?.togglePhraseReverse(idx)}
                      onToggleMute={(idx) => engineRef.current?.togglePhraseMute(idx)}
                      onLevelChange={(idx, val) => engineRef.current?.setPhraseLevel(idx, val)}
                      onPanChange={(idx, val) => engineRef.current?.setPhrasePan(idx, val)}
                      onSelect={(idx) => engineRef.current?.selectPhrase(idx)}
                      onOpenWaveEditor={handleOpenWaveEditor}
                    />
                  </div>
                );
              })}

              {/* Right Master Pedal Column (RC-50 Phrase/All Start-Stop, Undo/Redo, Tap Tempo) */}
              <div className="md:col-span-3 xl:col-span-3 grid grid-cols-3 xl:grid-cols-1 gap-3 rounded-xl bg-[#141518] border border-zinc-800/80 p-3 sm:p-3.5">
                {/* ALL START / STOP */}
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleAllStartStop()}
                  className="rc-pedal-surface rounded-lg min-h-[86px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border border-zinc-700/70"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`w-3 h-3 rounded-full ${
                        allPedalActive ? 'rc-led-green-on' : 'rc-led-off'
                      }`}
                    />
                    <span className="font-mono text-[9px] text-zinc-500">
                      [{formatKeyCode(getBinding('all_start_stop')?.keyCode || 'Space')}]
                    </span>
                  </div>
                  <div className="rc-rubber-tread h-5 my-1 rounded-[3px] border border-black/40" />
                  <span className="font-display text-sm font-bold tracking-wider uppercase text-zinc-100 leading-none">
                    All Start / Stop
                  </span>
                </button>

                {/* UNDO / REDO ACTIVE */}
                <button
                  type="button"
                  onClick={() => engineRef.current?.undoOrRedoActive()}
                  className="rc-pedal-surface rounded-lg min-h-[86px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border border-zinc-700/70"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`w-3 h-3 rounded-full ${
                        activePhrase.canUndo
                          ? 'rc-led-amber-on'
                          : activePhrase.canRedo
                            ? 'rc-led-green-on'
                            : 'rc-led-off'
                      }`}
                    />
                    <span className="font-mono text-[9px] text-zinc-500">
                      [{formatKeyCode(getBinding('undo_redo')?.keyCode || 'KeyZ')}]
                    </span>
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-zinc-300 my-1">
                    <Undo2 className="w-3.5 h-3.5" />
                    <span className="font-mono text-[10px]">
                      P{status.selectedPhrase + 1}{' '}
                      {activePhrase.canUndo
                        ? 'UNDO'
                        : activePhrase.canRedo
                          ? 'REDO'
                          : 'EMPTY'}
                    </span>
                  </div>
                  <span className="font-display text-sm font-bold tracking-wider uppercase text-zinc-100 leading-none">
                    Undo / Redo
                  </span>
                </button>

                {/* TAP TEMPO */}
                <button
                  type="button"
                  onClick={handleTapTempo}
                  className="rc-pedal-surface rounded-lg min-h-[86px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border border-zinc-700/70"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`w-3 h-3 rounded-full transition-colors ${
                        tapFlash || ((status.rhythmEnabled || status.allPlaying) && status.currentBeat === 0)
                          ? 'rc-led-red-on'
                          : 'rc-led-off'
                      }`}
                    />
                    <span className="font-mono text-[9px] text-zinc-500">
                      [{formatKeyCode(getBinding('tap_tempo')?.keyCode || 'KeyT')}]
                    </span>
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums text-amber-300 text-center leading-none my-0.5">
                    {status.bpm}
                  </div>
                  <span className="font-display text-sm font-bold tracking-wider uppercase text-zinc-100 leading-none">
                    Tap Tempo
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Crimson Anodized Side Panel */}
          <div className="rc-red-side hidden md:flex w-6 lg:w-7 flex-col justify-between items-center py-5 shrink-0 border-l border-black/50">
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
            <span className="w-2.5 h-2.5 rounded-full rc-screw" />
          </div>
        </section>

        {/* Bottom Dock: Always-visible Input Source switcher, live IN signal bar, and Chord Pad */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex flex-wrap items-center gap-3">
            {/* Quick MIC / USB / PAD Input Switch */}
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#18191d] border border-zinc-800">
              {(
                [
                  { id: 'mic', label: 'Mic' },
                  { id: 'usb', label: 'USB' },
                  { id: 'synth', label: 'Pad' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    handleUpdateInputConfig({
                      source: opt.id,
                      monitor: opt.id !== 'mic',
                    })
                  }
                  className={`px-3 min-h-[32px] rounded-md font-mono text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    inputConfig.source === opt.id
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Live Input Signal Bar */}
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] font-semibold text-zinc-400">
                IN
              </span>
              <div className="w-24 sm:w-28 h-2.5 rounded-sm bg-[#0c0d0f] border border-zinc-800 overflow-hidden">
                <div
                  className="h-full transition-[width] duration-75"
                  style={{
                    width: `${Math.min(100, Math.pow(Math.max(meters.inputL, meters.inputR), 0.72) * 100)}%`,
                    background:
                      Math.max(meters.inputL, meters.inputR) > 0.85
                        ? '#ef4444'
                        : Math.max(meters.inputL, meters.inputR) > 0.55
                          ? '#f59e0b'
                          : '#22c55e',
                  }}
                />
              </div>
              {status.inputError && (
                <button
                  type="button"
                  onClick={() => setAudioDrawerOpen(true)}
                  className="text-xs text-red-400 hover:text-red-300 underline underline-offset-4 cursor-pointer"
                >
                  {status.inputError}
                </button>
              )}
              {!status.inputError && !status.inputActive && inputConfig.source !== 'synth' && (
                <button
                  type="button"
                  onClick={() => engineRef.current?.ensureInputReady()}
                  className="text-xs text-amber-300 hover:text-amber-200 underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  Enable {inputConfig.source === 'usb' ? 'USB Input' : 'Mic'}
                </button>
              )}
            </div>

            {/* Quick Background Noise Remover Toggle */}
            {inputConfig.source !== 'synth' && (
              <button
                type="button"
                onClick={() => handleUpdateNoiseConfig({ enabled: !noiseConfig.enabled })}
                className={`min-h-[32px] px-2.5 rounded-md font-mono text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  noiseConfig.enabled
                    ? 'bg-emerald-950/60 border-emerald-600/70 text-emerald-300 hover:bg-emerald-900/60'
                    : 'bg-[#18191d] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
                title="Toggle real-time background noise remover (configure in Audio I/O)"
              >
                {noiseConfig.enabled
                  ? meters.noiseReductionDb > 1.2
                    ? `NR -${Math.round(meters.noiseReductionDb)}dB`
                    : 'NR ON'
                  : 'NR OFF'}
              </button>
            )}

            {/* Quick Background Auto-Loop Corrector Toggle */}
            <button
              type="button"
              onClick={() => handleUpdateAutoCorrect({ enabled: !autoCorrect.enabled })}
              className={`min-h-[32px] px-2.5 rounded-md font-mono text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                autoCorrect.enabled
                  ? 'bg-amber-950/60 border-amber-500/70 text-amber-300 hover:bg-amber-900/60'
                  : 'bg-[#18191d] border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle background Auto-Loop Corrector (configure in Rhythm menu)"
            >
              {autoCorrect.enabled ? 'SYNC ON' : 'SYNC OFF'}
            </button>

            {/* Quick AI Fix & Repair Button for Selected Recorded Phrase */}
            <button
              type="button"
              disabled={!hasAnyAudio || aiRepairing}
              onClick={() => {
                const target =
                  activePhrase.state !== 'empty' && activePhrase.state !== 'recording'
                    ? status.selectedPhrase
                    : (status.phrases.findIndex(
                        (p) => p.state !== 'empty' && p.state !== 'recording'
                      ) as PhraseIndex);
                if (target >= 0) {
                  void handleAiRepairPhrase(target);
                }
              }}
              className="min-h-[32px] px-2.5 rounded-md font-mono text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 bg-teal-950/60 border-teal-600/70 text-teal-200 hover:bg-teal-900/60 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Listen to the selected recording with AI and repair noise, hum, clicks, clipping, tone & level"
            >
              {aiRepairing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{aiRepairing ? 'Repairing...' : 'AI Fix'}</span>
            </button>

            {inputConfig.source === 'synth' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_CHORDS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => engineRef.current?.triggerChordStrum(c.freqs, 'clean')}
                    className="rc-hw-btn min-h-[34px] px-3 rounded-md font-mono text-xs font-semibold text-zinc-100 hover:text-amber-300 cursor-pointer flex items-center gap-1"
                  >
                    <span>{c.label}</span>
                    <span className="text-[10px] text-zinc-500">[{c.key}]</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span>{hasAnyAudio ? 'Ready to save or export WAV' : 'Rotate phone to landscape for full pedalboard'}</span>
          </div>
        </div>
      </main>

      {/* Subtle Action Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-medium text-zinc-100 shadow-xl"
        >
          {toast}
        </div>
      )}

      <OfflineIndicator />

      {/* Drawers & Modals */}
      <PatchDrawer
        open={patchDrawerOpen}
        currentSlot={patchSlot}
        currentName={patchName}
        patches={patches}
        hasUnsavedAudio={hasAnyAudio}
        onClose={() => setPatchDrawerOpen(false)}
        onSave={handleSavePatch}
        onLoad={handleLoadPatch}
        onDelete={handleDeletePatch}
        onNewBlank={(slot) => {
          setPatchSlot(slot);
          setPatchName(`Patch ${formatSlot(slot)}`);
          engineRef.current?.createBlankPatch();
          showToast(`Started blank Patch ${formatSlot(slot)}`);
        }}
        onExportWav={handleExportWav}
        onChangeName={setPatchName}
      />

      <AudioIoDrawer
        open={audioDrawerOpen}
        config={inputConfig}
        devices={devices}
        inputActive={status.inputActive}
        inputError={status.inputError}
        inputLevel={Math.max(meters.inputL, meters.inputR)}
        noiseConfig={noiseConfig}
        deClickConfig={deClickConfig}
        noiseReductionDb={meters.noiseReductionDb}
        noiseFloorDb={meters.noiseFloorDb}
        isCalibratingNoise={meters.isCalibratingNoise}
        hasRecordedLoops={hasAnyAudio}
        overdubLevel={status.overdubLevel}
        overdubDecay={status.overdubDecay}
        onClose={() => setAudioDrawerOpen(false)}
        onUpdateConfig={handleUpdateInputConfig}
        onUpdateNoiseConfig={handleUpdateNoiseConfig}
        onUpdateDeClick={handleUpdateDeClick}
        onUpdateOverdub={(partial) => engineRef.current?.setOverdubSettings(partial)}
        onCalibrateNoise={handleCalibrateNoise}
        onCleanLoops={handleCleanLoops}
        onRefreshDevices={() => {
          engineRef.current?.listInputDevices().then((list) => {
            setDevices(list);
            showToast(`Found ${list.length} audio input device${list.length === 1 ? '' : 's'}`);
          });
        }}
        onStrumChord={(freqs, style) => {
          engineRef.current?.triggerChordStrum(freqs, style);
        }}
      />

      <FootswitchModal
        open={footswitchModalOpen}
        bindings={bindings}
        midiState={midiState}
        onClose={() => setFootswitchModalOpen(false)}
        onUpdateBinding={handleUpdateBinding}
        onApplyPreset={handleApplyPreset}
        onRequestMidi={() => {
          footswitchRef.current?.initMidi().then((st) => {
            if (st.devices.length > 0) {
              showToast(`Connected ${st.devices[0]}`);
            } else if (st.error) {
              showToast(st.error);
            } else {
              showToast('MIDI listening for USB/Bluetooth footswitch');
            }
          });
        }}
        onStartMidiLearn={setLearningMidiAction}
        learningMidiAction={learningMidiAction}
      />

      <RhythmModal
        open={rhythmModalOpen}
        enabled={status.rhythmEnabled}
        patternId={status.rhythmPatternId}
        bpm={status.bpm}
        level={status.rhythmLevel}
        quantize={status.quantize}
        currentBeat={status.currentBeat}
        autoCorrect={autoCorrect}
        hasRecordedLoops={hasAnyAudio}
        onClose={() => setRhythmModalOpen(false)}
        onToggleEnabled={() => engineRef.current?.setRhythmEnabled(!status.rhythmEnabled)}
        onSelectPattern={(id) => engineRef.current?.setRhythmPattern(id)}
        onBpmChange={(bpm) => engineRef.current?.setBpm(bpm)}
        onTapTempo={handleTapTempo}
        onLevelChange={(lvl) => engineRef.current?.setRhythmLevel(lvl)}
        onQuantizeChange={(q) => engineRef.current?.setQuantize(q)}
        onUpdateAutoCorrect={handleUpdateAutoCorrect}
        onAutoSyncNow={handleAutoSyncNow}
      />

      <WaveEditorModal
        open={waveEditorData !== null}
        data={waveEditorData}
        availablePhrases={[
          status.phrases[0].state !== 'empty' && status.phrases[0].state !== 'recording',
          status.phrases[1].state !== 'empty' && status.phrases[1].state !== 'recording',
          status.phrases[2].state !== 'empty' && status.phrases[2].state !== 'recording',
        ]}
        canUndo={waveEditorData ? status.phrases[waveEditorData.index].canUndo : false}
        bpm={status.bpm}
        beatsPerBar={getPatternById(status.rhythmPatternId).beatsPerBar}
        onClose={handleCloseWaveEditor}
        onSelectPhrase={handleOpenWaveEditor}
        onStartPreview={handleStartWavePreview}
        onStopPreview={handleStopWavePreview}
        onApplyCut={handleApplyWaveCut}
        onSilenceRange={handleSilenceWaveRange}
        onDeClick={handleDeClickWavePhrase}
        onAiRepair={(idx) => {
          void handleAiRepairPhrase(idx);
        }}
        isAiRepairing={aiRepairing}
        aiReport={aiReport}
        onDismissAiReport={() => setAiReport(null)}
        onUndo={handleWaveEditorUndo}
      />
    </div>
  );
}
