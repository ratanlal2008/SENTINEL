import { GoogleGenAI, ThinkingLevel, type FunctionDeclaration, type GenerateContentResponse, Type } from '@google/genai';

export const SENTINEL_GEMINI_MODEL = 'gemini-4-hydrogen';
export const SENTINEL_GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';

const MODEL_CHAIN: readonly string[] = [SENTINEL_GEMINI_MODEL, SENTINEL_GEMINI_FALLBACK_MODEL];

const DEFAULT_GEMINI_TIMEOUT_MS = 45_000;
const HEALTH_CHECK_TIMEOUT_MS = 20_000;

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to run Gemini AI agents.'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function getModelThinkingConfig(model: string): { thinkingConfig?: { thinkingLevel: ThinkingLevel } } {
  if (model === 'gemini-4-hydrogen') {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  return {};
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota exceeded');
}

function isDailyQuotaExhausted(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('free_tier_requests') ||
    msg.includes('PerDay') ||
    msg.toLowerCase().includes('exceeded your current quota')
  );
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`GEMINI_TIMEOUT: ${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function formatGeminiError(err: unknown, modelUsed: string = SENTINEL_GEMINI_MODEL): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_TIMEOUT')) {
    return new Error(`${raw} Please retry the operation.`);
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return new Error(
      'Gemini API authentication failed (403/API_KEY_INVALID). Check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return new Error(
      'Gemini API rate limit or quota exceeded (429). Wait briefly and retry, or select a billing-enabled key in Settings > Secrets.'
    );
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return new Error(`Gemini model "${modelUsed}" returned 404 Not Found. Verify model availability.`);
  }
  return err instanceof Error ? err : new Error(raw);
}

async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  label: string,
  maxRetries = 2
): Promise<{ result: T; retriesUsed: number }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await fn(attempt);
      return { result, retriesUsed: attempt };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);

      // Do not burn backoff delays on an exhausted daily quota bucket; let caller fail over immediately.
      if (isDailyQuotaExhausted(err)) {
        console.warn(`[Sentinel:Gemini] ${label} hit daily quota exhaustion: ${msg.slice(0, 180)}`);
        throw err;
      }

      const isRetryable =
        msg.includes('429') ||
        msg.includes('500') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504') ||
        msg.includes('DEADLINE_EXCEEDED') ||
        msg.includes('GEMINI_TIMEOUT') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET') ||
        msg.includes('fetch failed') ||
        msg.includes('empty structured response');

      console.warn(
        `[Sentinel:Gemini] ${label} attempt ${attempt + 1}/${maxRetries + 1} failed: ${msg.slice(0, 220)}`
      );

      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
      const baseMs = isRateLimit ? 1500 : 500;
      const backoffMs = baseMs * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastError;
}

function extractCleanJsonText(raw: string): string {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return cleaned;
}

export interface ToolExecutorMap {
  [toolName: string]: (args: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

/**
 * Runs a Gemini structured JSON request with strict timeout, exponential retry,
 * quota-aware fallback to gemini-3.1-flash-lite, optional server-side function calling,
 * and response validation.
 */
export async function callGeminiStructuredJSON<T>(options: {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  tools?: FunctionDeclaration[];
  toolExecutors?: ToolExecutorMap;
  timeoutMs?: number;
  label?: string;
}): Promise<{ data: T; toolCallsExecuted: string[]; modelUsed: string; retriesUsed: number; latencyMs: number }> {
  const ai = getGeminiClient();
  const toolCallsExecuted: string[] = [];
  const label = options.label ?? 'structured-json';
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const startedAt = Date.now();

  let enrichedContext = options.prompt;

  // Step 1: Optional controlled function-calling pass to invoke real backend diagnostic tools
  if (options.tools && options.tools.length > 0 && options.toolExecutors) {
    try {
      const { result: toolTurn } = await withRetry<GenerateContentResponse>(
        () =>
          withTimeout(
            ai.models.generateContent({
              model: SENTINEL_GEMINI_MODEL,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `${options.prompt}\n\nCall the provided backend diagnostic tools if they help gather verified facts for this incident.`,
                    },
                  ],
                },
              ],
              config: {
                systemInstruction: options.systemInstruction,
                tools: [{ functionDeclarations: options.tools }],
                ...getModelThinkingConfig(SENTINEL_GEMINI_MODEL),
              },
            }),
            Math.min(timeoutMs, 25_000),
            `${label}:tools`
          ),
        `${label}:tools`,
        1
      );

      const calls = toolTurn.functionCalls ?? [];
      if (calls.length > 0) {
        const toolResults: Array<{ tool: string; result: Record<string, unknown> }> = [];
        for (const call of calls) {
          if (!call.name) continue;
          const executor = options.toolExecutors[call.name];
          if (!executor) continue;
          toolCallsExecuted.push(call.name);
          const result = await executor((call.args as Record<string, unknown>) ?? {});
          toolResults.push({ tool: call.name, result });
        }
        if (toolResults.length > 0) {
          enrichedContext += `\n\n--- VERIFIED BACKEND TOOL OBSERVATIONS ---\n${JSON.stringify(toolResults, null, 2)}`;
        }
      }
    } catch (toolErr) {
      console.warn(
        `[Sentinel:Gemini] ${label} tool-calling turn fallback (${toolErr instanceof Error ? toolErr.message : String(toolErr)})`
      );
      const fallbackResults: Array<{ tool: string; result: Record<string, unknown> }> = [];
      for (const [toolName, executor] of Object.entries(options.toolExecutors)) {
        try {
          toolCallsExecuted.push(toolName);
          const res = await executor({});
          fallbackResults.push({ tool: toolName, result: res });
        } catch {
          // Ignore individual diagnostic tool failure
        }
      }
      if (fallbackResults.length > 0) {
        enrichedContext += `\n\n--- VERIFIED BACKEND TOOL OBSERVATIONS ---\n${JSON.stringify(fallbackResults, null, 2)}`;
      }
    }
  }

  // Step 2: Strict structured JSON synthesis with responseSchema + validation + quota failover
  let totalRetries = 0;
  let lastError: unknown = null;
  let lastModelAttempted = SENTINEL_GEMINI_MODEL;

  for (let i = 0; i < MODEL_CHAIN.length; i++) {
    const model = MODEL_CHAIN[i];
    lastModelAttempted = model;
    const isLastModel = i === MODEL_CHAIN.length - 1;

    try {
      const { result: parsed, retriesUsed } = await withRetry<T>(
        async () => {
          const response = await withTimeout(
            ai.models.generateContent({
              model,
              contents: enrichedContext,
              config: {
                systemInstruction: options.systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: options.responseSchema,
                ...getModelThinkingConfig(model),
              },
            }),
            timeoutMs,
            `${label}:${model}`
          );

          const rawText = extractCleanJsonText(response.text ?? '');
          if (!rawText) {
            throw new Error('Gemini returned an empty structured response.');
          }

          let json: unknown;
          try {
            json = JSON.parse(rawText);
          } catch (err) {
            throw new Error(
              `Failed to parse structured JSON from Gemini: ${err instanceof Error ? err.message : String(err)}`
            );
          }

          if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length === 0) {
            throw new Error('Gemini returned an empty or malformed JSON object.');
          }

          return json as T;
        },
        `${label}:${model}`,
        isLastModel ? 2 : 1
      );

      totalRetries += retriesUsed;
      const latencyMs = Date.now() - startedAt;
      console.log(
        `[Sentinel:Gemini] ${label} completed in ${latencyMs}ms (model=${model}, tools=${toolCallsExecuted.length}, retries=${totalRetries})`
      );

      return {
        data: parsed,
        toolCallsExecuted,
        modelUsed: model,
        retriesUsed: totalRetries,
        latencyMs,
      };
    } catch (err) {
      lastError = err;
      if (!isLastModel && isQuotaOrRateLimitError(err)) {
        const nextModel = MODEL_CHAIN[i + 1];
        console.warn(
          `[Sentinel:Gemini] ${label} received 429 quota/rate-limit on ${model}; failing over to ${nextModel}.`
        );
        continue;
      }
      throw formatGeminiError(err, model);
    }
  }

  throw formatGeminiError(lastError, lastModelAttempted);
}

export async function testGeminiHealth(): Promise<{ ok: boolean; model: string; latencyMs: number; error?: string }> {
  const start = Date.now();
  let lastErr: unknown = null;
  let lastModel = SENTINEL_GEMINI_MODEL;

  try {
    const ai = getGeminiClient();
    for (let i = 0; i < MODEL_CHAIN.length; i++) {
      const model = MODEL_CHAIN[i];
      lastModel = model;
      const isLast = i === MODEL_CHAIN.length - 1;
      try {
        const res = await withTimeout(
          ai.models.generateContent({
            model,
            contents: 'Return {"status":"ok"} as JSON.',
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: { status: { type: Type.STRING } },
                required: ['status'],
              },
              ...getModelThinkingConfig(model),
            },
          }),
          HEALTH_CHECK_TIMEOUT_MS,
          `health-check:${model}`
        );
        const cleaned = extractCleanJsonText(res.text ?? '');
        if (!cleaned) {
          throw new Error('Gemini health check returned an empty response.');
        }
        const parsed = JSON.parse(cleaned) as { status?: string };
        return {
          ok: Boolean(parsed?.status),
          model,
          latencyMs: Date.now() - start,
        };
      } catch (err) {
        lastErr = err;
        if (!isLast && isQuotaOrRateLimitError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr ?? new Error('Gemini health check failed.');
  } catch (err) {
    const formatted = formatGeminiError(err, lastModel);
    return {
      ok: false,
      model: lastModel,
      latencyMs: Date.now() - start,
      error: formatted.message,
    };
  }
}

export { Type };

// ---------------------------------------------------------------------------
// Dedicated v1beta client for Gemini Speech (TTS & Audio Transcription)
// SDK 3.x defaults to v1, while speechMetadata/speechConfig & gemini-3.5-transcribe require v1beta.
// ---------------------------------------------------------------------------
export const SENTINEL_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const SENTINEL_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

let cachedBetaClient: GoogleGenAI | null = null;
let cachedBetaApiKey: string | undefined;

export function getGeminiBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to use Gemini Voice.'
    );
  }
  if (!cachedBetaClient || cachedBetaApiKey !== apiKey) {
    cachedBetaClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedBetaApiKey = apiKey;
  }
  return cachedBetaClient;
}

const LANGUAGE_SPEECH_HINTS: Record<string, string> = {
  auto: 'English, Tamil, Hindi, Telugu, Kannada, or Malayalam (including mixed-language Indian English)',
  en: 'English',
  ta: 'Tamil (தமிழ்) or Tamil-English (Tanglish)',
  hi: 'Hindi (हिन्दी) or Hindi-English (Hinglish)',
  te: 'Telugu (తెలుగు) or Telugu-English',
  kn: 'Kannada (ಕನ್ನಡ) or Kannada-English',
  ml: 'Malayalam (മലയാളം) or Malayalam-English',
};

/**
 * Transcribes browser-recorded audio using Gemini Speech Transcription (gemini-3.5-transcribe on v1beta),
 * with automatic failover to gemini-3.1-flash-lite on 429 quota/rate-limit errors.
 */
export async function transcribeAudioWithGemini(options: {
  audioBase64: string;
  mimeType: string;
  preferredLanguage?: string;
}): Promise<{ transcript: string; modelUsed: string; latencyMs: number }> {
  const betaAi = getGeminiBetaClient();
  const startedAt = Date.now();
  const langHint = LANGUAGE_SPEECH_HINTS[options.preferredLanguage ?? 'auto'] ?? LANGUAGE_SPEECH_HINTS.auto;
  const transcribeChain = [SENTINEL_TRANSCRIBE_MODEL, SENTINEL_GEMINI_FALLBACK_MODEL];

  let lastErr: unknown = null;
  let lastModel = SENTINEL_TRANSCRIBE_MODEL;

  for (let i = 0; i < transcribeChain.length; i++) {
    const model = transcribeChain[i];
    lastModel = model;
    const isLast = i === transcribeChain.length - 1;
    try {
      const response = await withTimeout(
        betaAi.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: options.mimeType,
                  data: options.audioBase64,
                },
              },
              {
                text:
                  `Transcribe this spoken user query verbatim in its native writing script (likely ${langHint}). ` +
                  'Keep standard technical terms like API, HTTP 500, CPU, RAM, database, server, and incident IDs intact. ' +
                  'Output ONLY the transcribed text with no commentary, no labels, and no quotes.',
              },
            ],
          },
        }),
        30_000,
        `transcribe:${model}`
      );

      const transcript = (response.text ?? '').trim().replace(/^["']|["']$/g, '').trim();
      if (!transcript) {
        throw new Error('Could not detect any clear speech in the recording. Please speak clearly and try again.');
      }

      const latencyMs = Date.now() - startedAt;
      console.log(`[Sentinel:Voice] STT completed in ${latencyMs}ms (model=${model}, chars=${transcript.length})`);
      return { transcript, modelUsed: model, latencyMs };
    } catch (err) {
      lastErr = err;
      if (!isLast && (isQuotaOrRateLimitError(err) || String(err).includes('404'))) {
        console.warn(`[Sentinel:Voice] STT ${model} unavailable/limited; failing over to ${transcribeChain[i + 1]}`);
        continue;
      }
      throw formatGeminiError(err, model);
    }
  }

  throw formatGeminiError(lastErr, lastModel);
}

/**
 * Synthesizes natural multilingual speech (WAV, 24kHz mono 16-bit) via Gemini TTS (gemini-3.8-flash-lite-tts on v1beta).
 */
export async function synthesizeSpeechWithGemini(options: {
  text: string;
  languageName: string;
}): Promise<{ audioBase64: string; mimeType: string; modelUsed: string; latencyMs: number }> {
  const betaAi = getGeminiBetaClient();
  const startedAt = Date.now();
  const cleanText = options.text.trim();
  if (!cleanText) {
    throw new Error('No text provided for speech synthesis.');
  }

  try {
    const response = await withTimeout(
      betaAi.models.generateContent({
        model: SENTINEL_TTS_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: `Clear, calm, natural ${options.languageName} operations assistant voice; pronounce technical acronyms like API, CPU, RAM, HTTP 500 cleanly`,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      }),
      35_000,
      `tts:${SENTINEL_TTS_MODEL}`
    );

    const inlinePart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inlinePart?.data) {
      throw new Error('Gemini TTS returned no audio data for this response.');
    }

    const latencyMs = Date.now() - startedAt;
    console.log(
      `[Sentinel:Voice] TTS completed in ${latencyMs}ms (model=${SENTINEL_TTS_MODEL}, lang=${options.languageName})`
    );
    return {
      audioBase64: inlinePart.data,
      mimeType: inlinePart.mimeType || 'audio/wav',
      modelUsed: SENTINEL_TTS_MODEL,
      latencyMs,
    };
  } catch (err) {
    throw formatGeminiError(err, SENTINEL_TTS_MODEL);
  }
}

export interface GeminiChatHistoryItem {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

/**
 * Runs a Gemini tool-planning turn so the model selects which real Project Sentinel
 * backend agents to invoke via FunctionDeclaration tool calls.
 */
export async function planGeminiAgentTools(options: {
  systemInstruction: string;
  contents: GeminiChatHistoryItem[];
  tools: FunctionDeclaration[];
  label?: string;
}): Promise<{
  functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
  directText: string;
  modelUsed: string;
}> {
  const ai = getGeminiClient();
  const label = options.label ?? 'chat-tools';

  let lastErr: unknown = null;
  let lastModel = SENTINEL_GEMINI_MODEL;

  for (let i = 0; i < MODEL_CHAIN.length; i++) {
    const model = MODEL_CHAIN[i];
    lastModel = model;
    const isLast = i === MODEL_CHAIN.length - 1;

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: options.contents,
          config: {
            systemInstruction: options.systemInstruction,
            tools: [{ functionDeclarations: options.tools }],
            ...getModelThinkingConfig(model),
          },
        }),
        30_000,
        `${label}:${model}`
      );

      const calls = (response.functionCalls ?? [])
        .filter((c): c is { id?: string; name: string; args?: Record<string, unknown> } => Boolean(c.name))
        .map((c) => ({
          id: c.id,
          name: c.name,
          args: (c.args as Record<string, unknown>) ?? {},
        }));

      return {
        functionCalls: calls,
        directText: (response.text ?? '').trim(),
        modelUsed: model,
      };
    } catch (err) {
      lastErr = err;
      if (!isLast && isQuotaOrRateLimitError(err)) {
        console.warn(`[Sentinel:Chat] ${label} hit 429 on ${model}; failing over to ${MODEL_CHAIN[i + 1]}`);
        continue;
      }
      throw formatGeminiError(err, model);
    }
  }

  throw formatGeminiError(lastErr, lastModel);
}

/**
 * Streams a Gemini conversational response incrementally via generateContentStream,
 * with automatic 429 model failover and cooperative AbortSignal cancellation.
 */
export async function streamGeminiChatResponse(options: {
  systemInstruction: string;
  contents: GeminiChatHistoryItem[];
  onChunk: (delta: string) => void;
  signal?: AbortSignal;
  label?: string;
}): Promise<{ fullText: string; modelUsed: string; latencyMs: number }> {
  const ai = getGeminiClient();
  const label = options.label ?? 'chat-stream';
  const startedAt = Date.now();

  let lastErr: unknown = null;
  let lastModel = SENTINEL_GEMINI_MODEL;

  for (let i = 0; i < MODEL_CHAIN.length; i++) {
    const model = MODEL_CHAIN[i];
    lastModel = model;
    const isLast = i === MODEL_CHAIN.length - 1;
    let emittedAny = false;
    let fullText = '';

    try {
      const stream = await withTimeout(
        ai.models.generateContentStream({
          model,
          contents: options.contents,
          config: {
            systemInstruction: options.systemInstruction,
            ...getModelThinkingConfig(model),
          },
        }),
        35_000,
        `${label}:${model}`
      );

      for await (const chunk of stream) {
        if (options.signal?.aborted) {
          break;
        }
        const delta = chunk.text ?? '';
        if (delta) {
          emittedAny = true;
          fullText += delta;
          options.onChunk(delta);
        }
      }

      if (!fullText.trim() && !options.signal?.aborted) {
        throw new Error('Gemini stream returned an empty response.');
      }

      const latencyMs = Date.now() - startedAt;
      console.log(
        `[Sentinel:Chat] ${label} streamed ${fullText.length} chars in ${latencyMs}ms (model=${model})`
      );
      return { fullText, modelUsed: model, latencyMs };
    } catch (err) {
      lastErr = err;
      if (options.signal?.aborted) {
        return { fullText, modelUsed: model, latencyMs: Date.now() - startedAt };
      }
      if (!emittedAny && !isLast && isQuotaOrRateLimitError(err)) {
        console.warn(`[Sentinel:Chat] ${label} hit 429 on ${model}; failing over to ${MODEL_CHAIN[i + 1]}`);
        continue;
      }
      throw formatGeminiError(err, model);
    }
  }

  throw formatGeminiError(lastErr, lastModel);
}


