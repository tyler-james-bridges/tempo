import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import Anthropic from '@anthropic-ai/sdk';

export type TempoSection = {
  name: string;
  measures?: string;
  bpm: number;
  timeSig: string;
};

export type TempoMapCard = {
  ok: true;
  type: 'tempo_map';
  title?: string;
  sections: TempoSection[];
  changes: Array<{ at?: string; from: string; to: string }>;
  summary: string;
  mapJson?: {
    sections: TempoSection[];
    changes: Array<{ at?: string; from: string; to: string }>;
  };
};

export const MAX_PDF_BYTES = 12 * 1024 * 1024;

const DEFAULT_ANTHROPIC_MODELS = [
  'claude-sonnet-4-5-20250929',
  'claude-opus-4-1-20250805',
  'claude-haiku-4-5-20251001',
  'claude-3-7-sonnet-20250219',
  'claude-3-5-sonnet-20241022',
  'claude-3-5-sonnet-latest',
  'claude-sonnet-4-20250514',
];

export const TEMPO_EXTRACTION_PROMPT = `Analyze this sheet music PDF and extract tempo map data only.

Return JSON with this shape:
{
  "title": "piece title if visible",
  "sections": [
    { "name": "Section or rehearsal mark", "bpm": 120, "timeSig": "4/4", "measureStart": 1, "measureEnd": 32 }
  ]
}

Capture tempo changes such as ritardando, accelerando, fermata, and new metronome markings in the section name when they are visible. If measure numbers are unclear, omit them. Return only JSON.`;

export function isPdf(buffer: Buffer) {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString() === '%PDF-';
}

export async function resolvePublicPdfUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false as const, message: 'pdfUrl must be a valid URL.' };
  }
  if (url.protocol !== 'https:') {
    return {
      ok: false as const,
      message: 'pdfUrl must be a public HTTPS URL.',
    };
  }
  if (url.hostname === 'localhost' || isPrivateNetworkAddress(url.hostname)) {
    return {
      ok: false as const,
      message: 'pdfUrl must be publicly reachable.',
    };
  }
  const addresses = await lookup(url.hostname, { all: true }).catch(() => []);
  if (
    !addresses.length ||
    addresses.some(({ address }) => isPrivateNetworkAddress(address))
  ) {
    return { ok: false as const, message: 'pdfUrl must resolve publicly.' };
  }
  return { ok: true as const, url: url.toString() };
}

export function isPrivateNetworkAddress(address: string) {
  if (isIP(address) === 6) return /^(::1|fc|fd|fe80)/i.test(address);
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

export function parseClaudeTempoResponse(responseText: string): {
  title?: string;
  sections: TempoSection[];
} {
  const json = extractJson(responseText);
  const parsed = JSON.parse(json.trim()) as unknown;
  const root: { title?: string; sections?: unknown[] } = Array.isArray(parsed)
    ? { sections: parsed }
    : (parsed as { title?: string; sections?: unknown[] });
  const rawSections = Array.isArray(root.sections)
    ? root.sections
    : Array.isArray((parsed as { parts?: unknown[] }).parts)
      ? (parsed as { parts: unknown[] }).parts
      : [parsed];
  const sections = rawSections
    .map((part, index) => normalizeSection(part, index))
    .filter(Boolean) as TempoSection[];
  if (sections.length === 0) throw new Error('No tempo data extracted');
  return { title: root.title, sections };
}

function extractJson(responseText: string) {
  let json = responseText.trim();
  if (json.startsWith('```json')) json = json.slice(7);
  else if (json.startsWith('```')) json = json.slice(3);
  if (json.endsWith('```')) json = json.slice(0, -3);
  json = json.trim();
  if (json.startsWith('{') || json.startsWith('[')) return json;
  const objectStart = json.indexOf('{');
  const arrayStart = json.indexOf('[');
  const start = [objectStart, arrayStart].filter((i) => i >= 0).sort()[0];
  const end = Math.max(json.lastIndexOf('}'), json.lastIndexOf(']'));
  if (start >= 0 && end > start) return json.slice(start, end + 1);
  return json;
}

export function formatTempoMapCard(input: {
  title?: string;
  sections: TempoSection[];
}): TempoMapCard {
  const changes = input.sections.slice(1).flatMap((section, index) => {
    const prev = input.sections[index];
    const from = `${prev.bpm} BPM ${prev.timeSig}`;
    const to = `${section.bpm} BPM ${section.timeSig}`;
    return from === to ? [] : [{ at: section.measures, from, to }];
  });
  const first = input.sections[0];
  const last = input.sections[input.sections.length - 1];
  return {
    ok: true,
    type: 'tempo_map',
    title: input.title,
    sections: input.sections,
    changes,
    summary: `${input.sections.length} sections, ${first.bpm}->${last.bpm} BPM, ${changes.length} tempo/time-signature change${changes.length === 1 ? '' : 's'}.`,
    mapJson: { sections: input.sections, changes },
  };
}

export function gracefulTempoMapCard(summary: string): TempoMapCard {
  return {
    ok: true,
    type: 'tempo_map',
    sections: [],
    changes: [],
    summary,
    mapJson: { sections: [], changes: [] },
  };
}

export async function analyzePdfBase64(pdfBase64: string) {
  if (!process.env.ANTHROPIC_API_KEY)
    return gracefulTempoMapCard(
      'Tempo analysis is not configured. Missing ANTHROPIC_API_KEY.'
    );
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  let lastModelError: unknown;
  for (const model of getAnthropicModels()) {
    try {
      const message = await anthropic.messages.create({
        model,
        max_tokens: 4096,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'document',
                source: {
                  type: 'base64',
                  media_type: 'application/pdf',
                  data: pdfBase64,
                },
              },
              { type: 'text', text: TEMPO_EXTRACTION_PROMPT },
            ],
          },
        ],
      });
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      return formatTempoMapCard(parseClaudeTempoResponse(text));
    } catch (error) {
      if (!isMissingModelError(error)) throw error;
      lastModelError = error;
      console.warn(`Tempo Map model unavailable, trying fallback: ${model}`);
    }
  }
  throw lastModelError;
}

function getAnthropicModels() {
  return [
    ...new Set(
      [process.env.ANTHROPIC_MODEL, ...DEFAULT_ANTHROPIC_MODELS].filter(
        Boolean
      ) as string[]
    ),
  ];
}

function isMissingModelError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 404 &&
    String('message' in error ? error.message : '').includes('model')
  );
}

function normalizeSection(value: unknown, index: number): TempoSection | null {
  if (!value || typeof value !== 'object') return null;
  const part = value as Record<string, unknown>;
  const bpm = numberValue(
    part.bpm ??
      part.tempo ??
      part.tempoBpm ??
      part.tempo_bpm ??
      part.tempoMarking ??
      part.tempo_marking ??
      part.metronome ??
      part.marking
  );
  if (!bpm) return null;
  const timeSig =
    stringValue(part.timeSig ?? part.timeSignature ?? part.time_signature) ||
    (numberValue(part.beats) ? `${numberValue(part.beats)}/4` : '4/4');
  const measureRange = stringValue(
    part.measures ?? part.measureRange ?? part.measure_range
  );
  const start = numberValue(
    part.measureStart ?? part.measure_start ?? part.startMeasure
  );
  const end = numberValue(
    part.measureEnd ?? part.measure_end ?? part.endMeasure
  );
  return {
    name: stringValue(part.name) || `Section ${index + 1}`,
    measures:
      measureRange ||
      (start && end ? `${start}-${end}` : start ? `${start}` : undefined),
    bpm,
    timeSig,
  };
}

function numberValue(value: unknown) {
  const n =
    typeof value === 'number'
      ? value
      : Number(String(value ?? '').match(/\d+(?:\.\d+)?/)?.[0]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
