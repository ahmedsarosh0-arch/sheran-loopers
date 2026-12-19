import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const REPAIR_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    diagnosis: {
      type: 'string',
      description:
        'Concise plain-English diagnosis (max 20 words) describing the specific audio issues heard in this recording.',
    },
    issuesDetected: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Short 1-3 word tags of heard issues such as "Room hiss", "60Hz hum", "Pedal click", "Clipping", "Dead start", "Muddy lows", "Low level", "Dull tone".',
    },
    deClick: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        sensitivity: { type: 'string', enum: ['gentle', 'normal', 'strong'] },
      },
      required: ['enabled', 'sensitivity'],
    },
    noiseRemoval: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        strength: {
          type: 'number',
          description: 'Spectral noise removal strength from 0.0 (off) to 0.92 (strong).',
        },
        humNotch: { type: 'string', enum: ['off', '50hz', '60hz'] },
      },
      required: ['enabled', 'strength', 'humNotch'],
    },
    trimDeadAir: {
      type: 'object',
      properties: {
        startMs: {
          type: 'number',
          description: 'Milliseconds of pure dead silence / pre-hit noise to trim from the start (0..600).',
        },
        endMs: {
          type: 'number',
          description: 'Milliseconds of pure dead silence / trailing pedal noise to trim from the end (0..600).',
        },
      },
      required: ['startMs', 'endMs'],
    },
    deClip: {
      type: 'boolean',
      description: 'True if harsh clipping/distortion peaks are heard and should be reconstructed.',
    },
    eq: {
      type: 'object',
      properties: {
        highPassHz: {
          type: 'number',
          description: 'Rumble high-pass cutoff frequency in Hz (40..135).',
        },
        mudCutDb: {
          type: 'number',
          description: 'Low-mid mud cut at 280 Hz in dB (-6.0..0.0).',
        },
        presenceDb: {
          type: 'number',
          description: 'Clarity/presence bell at 2.8 kHz in dB (-2.0..4.0).',
        },
        airDb: {
          type: 'number',
          description: 'High shelf air boost/tame at 7.5 kHz in dB (-2.0..4.0).',
        },
      },
      required: ['highPassHz', 'mudCutDb', 'presenceDb', 'airDb'],
    },
    compression: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        amount: {
          type: 'number',
          description: 'Gentle dynamics leveling amount from 0.0 to 1.0.',
        },
      },
      required: ['enabled', 'amount'],
    },
    targetPeakDb: {
      type: 'number',
      description: 'Normalized output peak headroom target in dBFS (-5.5 to -1.2).',
    },
    seamFade: {
      type: 'boolean',
      description: 'True to smooth loop start/end boundaries to eliminate wrap clicks.',
    },
    summary: {
      type: 'string',
      description: 'One short plain-English sentence summarizing the repair applied.',
    },
  },
  required: [
    'diagnosis',
    'issuesDetected',
    'deClick',
    'noiseRemoval',
    'trimDeadAir',
    'deClip',
    'eq',
    'compression',
    'targetPeakDb',
    'seamFade',
    'summary',
  ],
};

interface RepairRequestBody {
  audioBase64?: unknown;
  mimeType?: unknown;
  durationSec?: unknown;
  bpm?: unknown;
  beatsPerBar?: unknown;
  mode?: unknown;
  phraseNumber?: unknown;
  isMaster?: unknown;
  stats?: {
    peakDb?: number;
    rmsDb?: number;
    clippedSamples?: number;
    leadingSilenceMs?: number;
    trailingSilenceMs?: number;
    estimatedClicks?: number;
    noiseFloorDb?: number;
  };
}

function clamp(v: number, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function sanitizePlan(raw: Record<string, unknown>) {
  const deClickObj = (raw.deClick as Record<string, unknown> | undefined) ?? {};
  const nrObj = (raw.noiseRemoval as Record<string, unknown> | undefined) ?? {};
  const trimObj = (raw.trimDeadAir as Record<string, unknown> | undefined) ?? {};
  const eqObj = (raw.eq as Record<string, unknown> | undefined) ?? {};
  const compObj = (raw.compression as Record<string, unknown> | undefined) ?? {};

  const sensitivity =
    deClickObj.sensitivity === 'gentle' || deClickObj.sensitivity === 'strong'
      ? deClickObj.sensitivity
      : 'normal';

  const humNotch =
    nrObj.humNotch === '50hz' || nrObj.humNotch === '60hz' ? nrObj.humNotch : 'off';

  const issues = Array.isArray(raw.issuesDetected)
    ? raw.issuesDetected
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 6)
    : [];

  return {
    diagnosis:
      typeof raw.diagnosis === 'string' && raw.diagnosis.trim()
        ? raw.diagnosis.trim().slice(0, 180)
        : 'Analyzed recording for noise, clicks, tone, and loop cleanliness.',
    issuesDetected: issues,
    deClick: {
      enabled: typeof deClickObj.enabled === 'boolean' ? deClickObj.enabled : true,
      sensitivity,
    },
    noiseRemoval: {
      enabled: typeof nrObj.enabled === 'boolean' ? nrObj.enabled : true,
      strength: clamp(nrObj.strength as number, 0, 0.92, 0.6),
      humNotch,
    },
    trimDeadAir: {
      startMs: clamp(trimObj.startMs as number, 0, 600, 0),
      endMs: clamp(trimObj.endMs as number, 0, 600, 0),
    },
    deClip: typeof raw.deClip === 'boolean' ? raw.deClip : false,
    eq: {
      highPassHz: clamp(eqObj.highPassHz as number, 40, 135, 80),
      mudCutDb: clamp(eqObj.mudCutDb as number, -6, 0, -1.5),
      presenceDb: clamp(eqObj.presenceDb as number, -2, 4, 1.0),
      airDb: clamp(eqObj.airDb as number, -2, 4, 0.5),
    },
    compression: {
      enabled: typeof compObj.enabled === 'boolean' ? compObj.enabled : true,
      amount: clamp(compObj.amount as number, 0, 1, 0.35),
    },
    targetPeakDb: clamp(raw.targetPeakDb as number, -5.5, -1.2, -2.5),
    seamFade: typeof raw.seamFade === 'boolean' ? raw.seamFade : true,
    summary:
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim().slice(0, 220)
        : 'Repaired clicks, background noise, tone balance, and loop level.',
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.post('/api/ai-repair', async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error: 'AI repair is not configured yet. Please check your GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }

      const body = req.body as RepairRequestBody;
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.startsWith('audio/')
          ? body.mimeType
          : 'audio/wav';

      if (!audioBase64 || audioBase64.length < 100) {
        res.status(400).json({ error: 'Missing recorded audio clip for analysis.' });
        return;
      }
      if (audioBase64.length > 6_000_000) {
        res.status(413).json({ error: 'Audio clip is too large to analyze.' });
        return;
      }

      const durationSec = typeof body.durationSec === 'number' ? body.durationSec.toFixed(2) : 'unknown';
      const bpm = typeof body.bpm === 'number' ? Math.round(body.bpm) : 110;
      const phraseNum = typeof body.phraseNumber === 'number' ? body.phraseNumber : 1;
      const stats = body.stats ?? {};

      const prompt = [
        `Analyze this recorded stereo-summed audio loop (Phrase ${phraseNum}, ${durationSec}s, project tempo ${bpm} BPM).`,
        'Measured waveform telemetry from the looper:',
        `- Peak level: ${typeof stats.peakDb === 'number' ? stats.peakDb.toFixed(1) : '?'} dBFS`,
        `- RMS level: ${typeof stats.rmsDb === 'number' ? stats.rmsDb.toFixed(1) : '?'} dBFS`,
        `- Estimated noise floor: ${typeof stats.noiseFloorDb === 'number' ? stats.noiseFloorDb.toFixed(1) : '?'} dBFS`,
        `- Saturated/clipped samples: ${typeof stats.clippedSamples === 'number' ? stats.clippedSamples : 0}`,
        `- Detected transient click/snap candidates: ${typeof stats.estimatedClicks === 'number' ? stats.estimatedClicks : 0}`,
        `- Leading silence before first transient: ${typeof stats.leadingSilenceMs === 'number' ? Math.round(stats.leadingSilenceMs) : 0} ms`,
        `- Trailing silence after last note: ${typeof stats.trailingSilenceMs === 'number' ? Math.round(stats.trailingSilenceMs) : 0} ms`,
        '',
        'Listen carefully to the actual audio and design the cleanest, most musical repair settings so this loop sounds like a polished studio guitar/vocal take without sounding robotic or over-processed.',
        'Important rules:',
        '- Preserve natural guitar sustain, pick attack, and warmth.',
        '- Only enable strong noise removal if steady hiss, fan, AC, or room hum is actually audible.',
        '- Choose humNotch ("50hz" or "60hz") only if mains hum is audible; otherwise "off".',
        '- Enable deClip if you hear harsh digital clipping or saturated samples > 4.',
        '- Never trim real musical notes; only trim dead silence or pedal clicks at start/end.',
        '- Keep targetPeakDb between -3.5 and -1.8 dBFS so multiple loops mix cleanly.',
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an expert audio restoration and mastering engineer specializing in live guitar and vocal loop recordings. Respond strictly in JSON matching the requested schema.',
        input: [
          {
            type: 'audio',
            mime_type: mimeType,
            data: audioBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: REPAIR_PLAN_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'AI did not return a repair plan. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const plan = sanitizePlan(parsed);

      res.json({ plan });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[/api/ai-repair] error:', msg);
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        res.status(403).json({
          error: 'Invalid or unauthorized Gemini API key. Check your key in Settings > Secrets.',
        });
        return;
      }
      if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        res.status(429).json({
          error: 'AI quota reached. Wait a moment or check your billing settings in Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({ error: `AI repair analysis failed: ${msg}` });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Sheran Loopers server listening on http://localhost:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
