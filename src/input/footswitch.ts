import { FootswitchActionId, FootswitchBinding } from '../types/looper';

const STORAGE_KEY = 'rc50_footswitch_bindings_v1';

export const DEFAULT_BINDINGS: FootswitchBinding[] = [
  {
    action: 'phrase1_recplay',
    label: 'Phrase 1 Rec / Play',
    description: 'Record, play, or overdub Phrase 1',
    keyCode: 'Digit1',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 20,
  },
  {
    action: 'phrase1_stop',
    label: 'Phrase 1 Stop',
    description: 'Stop Phrase 1 playback',
    keyCode: 'KeyQ',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 21,
  },
  {
    action: 'phrase2_recplay',
    label: 'Phrase 2 Rec / Play',
    description: 'Record, play, or overdub Phrase 2',
    keyCode: 'Digit2',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 22,
  },
  {
    action: 'phrase2_stop',
    label: 'Phrase 2 Stop',
    description: 'Stop Phrase 2 playback',
    keyCode: 'KeyW',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 23,
  },
  {
    action: 'phrase3_recplay',
    label: 'Phrase 3 Rec / Play',
    description: 'Record, play, or overdub Phrase 3',
    keyCode: 'Digit3',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 24,
  },
  {
    action: 'phrase3_stop',
    label: 'Phrase 3 Stop',
    description: 'Stop Phrase 3 playback',
    keyCode: 'KeyE',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 25,
  },
  {
    action: 'all_start_stop',
    label: 'All Start / Stop',
    description: 'Start or stop all active phrases',
    keyCode: 'Space',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 26,
  },
  {
    action: 'tap_tempo',
    label: 'Tap Tempo',
    description: 'Tap repeatedly to set master BPM',
    keyCode: 'KeyT',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 27,
  },
  {
    action: 'undo_redo',
    label: 'Undo / Redo',
    description: 'Undo or restore latest overdub on active phrase',
    keyCode: 'KeyZ',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 28,
  },
  {
    action: 'overdub_active',
    label: 'Overdub Active Phrase',
    description: 'Start or finish overdubbing on the selected phrase',
    keyCode: 'KeyO',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 32,
  },
  {
    action: 'toggle_rhythm',
    label: 'Rhythm On / Off',
    description: 'Toggle the built-in drum rhythm guide',
    keyCode: 'KeyR',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 29,
  },
  {
    action: 'toggle_mode',
    label: 'Single / Multi Mode',
    description: 'Switch between Single and Multi phrase mode',
    keyCode: 'KeyM',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 30,
  },
  {
    action: 'patch_prev',
    label: 'Patch Down',
    description: 'Select previous patch memory slot',
    keyCode: 'ArrowLeft',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 31,
  },
  {
    action: 'patch_next',
    label: 'Patch Up',
    description: 'Select next patch memory slot',
    keyCode: 'ArrowRight',
    midiType: 'cc',
    midiChannel: 0,
    midiNumber: 32,
  },
];

export const FOOTSWITCH_PRESETS: Record<string, { name: string; note: string; overrides: Partial<Record<FootswitchActionId, Partial<FootswitchBinding>>> }> = {
  rc50_default: {
    name: 'Desktop / USB Keyboard',
    note: 'Keys 1/2/3 record, Q/W/E stop, Space all start/stop, T tap tempo',
    overrides: {},
  },
  airturn_bt: {
    name: 'AirTurn / BT Page Pedal',
    note: 'Maps Arrow/Page/Enter HID pedal clicks to Phrase 1–3 & Stop',
    overrides: {
      phrase1_recplay: { keyCode: 'ArrowUp' },
      phrase1_stop: { keyCode: 'ArrowDown' },
      phrase2_recplay: { keyCode: 'PageUp' },
      phrase2_stop: { keyCode: 'PageDown' },
      all_start_stop: { keyCode: 'Enter' },
      tap_tempo: { keyCode: 'KeyB' },
    },
  },
  chocolate_midi: {
    name: 'M-VAVE Chocolate (MIDI)',
    note: 'Standard 4-button Bluetooth/USB MIDI controller (CC 20–23)',
    overrides: {
      phrase1_recplay: { midiType: 'cc', midiChannel: 0, midiNumber: 20 },
      phrase2_recplay: { midiType: 'cc', midiChannel: 0, midiNumber: 21 },
      phrase3_recplay: { midiType: 'cc', midiChannel: 0, midiNumber: 22 },
      all_start_stop: { midiType: 'cc', midiChannel: 0, midiNumber: 23 },
    },
  },
};

export function loadBindings(): FootswitchBinding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_BINDINGS;
    const saved = JSON.parse(raw) as Partial<FootswitchBinding>[];
    return DEFAULT_BINDINGS.map((def) => {
      const match = saved.find((s) => s.action === def.action);
      return match ? { ...def, ...match } : def;
    });
  } catch {
    return DEFAULT_BINDINGS;
  }
}

export function saveBindings(bindings: FootswitchBinding[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // ignore storage quota
  }
}

export function formatKeyCode(code: string): string {
  if (!code) return 'Unset';
  if (code.startsWith('Digit')) return code.replace('Digit', '');
  if (code.startsWith('Key')) return code.replace('Key', '');
  if (code === 'Space') return 'Space';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowRight') return 'Right';
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  return code;
}

export function formatMidiBinding(b: FootswitchBinding): string {
  if (b.midiNumber === undefined || !b.midiType) return 'None';
  const ch = b.midiChannel && b.midiChannel > 0 ? `Ch${b.midiChannel}` : 'Omni';
  return `${b.midiType.toUpperCase()} ${b.midiNumber} · ${ch}`;
}

export interface MidiState {
  supported: boolean;
  enabled: boolean;
  devices: string[];
  error: string | null;
}

export class FootswitchManager {
  private midiAccess: MIDIAccess | null = null;
  private onAction: (action: FootswitchActionId, source: string) => void;
  private onMidiLearn: ((msg: { type: 'cc' | 'note'; channel: number; number: number }) => void) | null = null;
  private onStatusChange: (state: MidiState) => void;
  private bindings: FootswitchBinding[];
  private lastMidiDevices: string[] = [];

  constructor(
    bindings: FootswitchBinding[],
    onAction: (action: FootswitchActionId, source: string) => void,
    onStatusChange: (state: MidiState) => void
  ) {
    this.bindings = bindings;
    this.onAction = onAction;
    this.onStatusChange = onStatusChange;
  }

  public setBindings(bindings: FootswitchBinding[]) {
    this.bindings = bindings;
  }

  public setMidiLearnCallback(
    cb: ((msg: { type: 'cc' | 'note'; channel: number; number: number }) => void) | null
  ) {
    this.onMidiLearn = cb;
  }

  public async initMidi(): Promise<MidiState> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      const state: MidiState = {
        supported: false,
        enabled: false,
        devices: [],
        error: 'Web MIDI is unavailable in this browser. USB/Bluetooth HID keyboard pedals still work.',
      };
      this.onStatusChange(state);
      return state;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess = access;
      this.attachMidiListeners();
      access.onstatechange = () => this.attachMidiListeners();
      return {
        supported: true,
        enabled: true,
        devices: this.lastMidiDevices,
        error: null,
      };
    } catch {
      const state: MidiState = {
        supported: true,
        enabled: false,
        devices: [],
        error: 'MIDI access was blocked. Allow MIDI permission to use USB/Bluetooth MIDI pedals.',
      };
      this.onStatusChange(state);
      return state;
    }
  }

  private attachMidiListeners() {
    if (!this.midiAccess) return;
    const names: string[] = [];
    this.midiAccess.inputs.forEach((input) => {
      names.push(input.name || 'MIDI Controller');
      input.onmidimessage = (evt) => this.handleMidiMessage(evt);
    });
    this.lastMidiDevices = names;
    this.onStatusChange({
      supported: true,
      enabled: true,
      devices: names,
      error: null,
    });
  }

  private handleMidiMessage(evt: MIDIMessageEvent) {
    const data = evt.data;
    if (!data || data.length < 3) return;
    const status = data[0];
    const typeNibble = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    const number = data[1];
    const value = data[2];

    let msgType: 'cc' | 'note' | null = null;
    if (typeNibble === 0xb0 && value >= 64) {
      msgType = 'cc';
    } else if (typeNibble === 0x90 && value > 0) {
      msgType = 'note';
    }

    if (!msgType) return;

    if (this.onMidiLearn) {
      this.onMidiLearn({ type: msgType, channel, number });
      return;
    }

    const match = this.bindings.find(
      (b) =>
        b.midiType === msgType &&
        b.midiNumber === number &&
        (!b.midiChannel || b.midiChannel === 0 || b.midiChannel === channel)
    );
    if (match) {
      this.onAction(match.action, `MIDI ${msgType.toUpperCase()} ${number}`);
    }
  }

  public handleKeyDown(evt: KeyboardEvent): boolean {
    if (evt.repeat) return false;
    const target = evt.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return false;
    }

    const match = this.bindings.find((b) => b.keyCode === evt.code);
    if (match) {
      evt.preventDefault();
      this.onAction(match.action, formatKeyCode(evt.code));
      return true;
    }
    return false;
  }

  public dispose() {
    if (this.midiAccess) {
      this.midiAccess.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
      this.midiAccess.onstatechange = null;
    }
  }
}
