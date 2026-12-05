import { auth } from '../firebase';
import type {
  ChatConversation,
  ChatConversationSummary,
  ChatStreamEvent,
  DetectedLanguageResult,
  LanguageMetadata,
  ResolvedLanguageCode,
  SupportedLanguageCode,
} from '../shared/chatTypes';
import type { OperatingMode } from '../shared/types';

const SESSION_STORAGE_KEY = 'sentinel_chat_session_id';

function getOrCreateChatSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated = `ses_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    window.localStorage.setItem(SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'ses_fallback_local';
  }
}

async function buildChatHeaders(role: 'admin' | 'engineer' | 'viewer', actor: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Sentinel-Role': role,
    'X-Sentinel-Actor': actor,
    'X-Sentinel-Chat-Session': getOrCreateChatSessionId(),
  };
  try {
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Proceed with session isolation header when signed out
  }
  return headers;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const msg =
      typeof data === 'object' && data !== null && 'error' in data && String((data as { error: unknown }).error).trim()
        ? String((data as { error: unknown }).error)
        : `Request failed (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const sentinelChatApi = {
  async getLanguages(role: 'admin' | 'engineer' | 'viewer', actor: string): Promise<{
    languages: LanguageMetadata[];
    voice: { sttSupported: boolean; ttsSupported: boolean; sttModel: string; ttsModel: string };
  }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch('/api/chat/languages', { headers });
    return parseJsonResponse(res);
  },

  async listConversations(
    mode: OperatingMode,
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ items: ChatConversationSummary[]; total: number }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations?mode=${mode}`, { headers });
    return parseJsonResponse(res);
  },

  async createConversation(
    params: {
      mode: OperatingMode;
      preferredLanguage?: SupportedLanguageCode;
      activeIncidentId?: string | null;
    },
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ conversation: ChatConversation; summary: ChatConversationSummary }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch('/api/chat/conversations', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    return parseJsonResponse(res);
  },

  async getConversation(
    conversationId: string,
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ conversation: ChatConversation }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, { headers });
    return parseJsonResponse(res);
  },

  async updateConversation(
    conversationId: string,
    patch: { title?: string; preferredLanguage?: SupportedLanguageCode },
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ conversation: ChatConversation; summary: ChatConversationSummary }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    return parseJsonResponse(res);
  },

  async clearConversation(
    conversationId: string,
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ conversation: ChatConversation; summary: ChatConversationSummary }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}/clear`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    return parseJsonResponse(res);
  },

  async markActionExecuted(
    conversationId: string,
    messageId: string,
    note: string,
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ conversation: ChatConversation }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}/action-executed`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messageId, note }),
    });
    return parseJsonResponse(res);
  },

  async deleteConversation(
    conversationId: string,
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{ deleted: boolean }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
      headers,
    });
    return parseJsonResponse(res);
  },

  async streamMessage(options: {
    conversationId: string;
    message: string;
    inputMode: 'text' | 'voice';
    preferredLanguage?: SupportedLanguageCode;
    attachment?: { filename: string; content: string } | null;
    regenerate?: boolean;
    role: 'admin' | 'engineer' | 'viewer';
    actor: string;
    signal?: AbortSignal;
    onEvent: (event: ChatStreamEvent) => void;
  }): Promise<void> {
    const headers = await buildChatHeaders(options.role, options.actor);
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(options.conversationId)}/stream`, {
      method: 'POST',
      headers,
      signal: options.signal,
      body: JSON.stringify({
        message: options.message,
        inputMode: options.inputMode,
        preferredLanguage: options.preferredLanguage,
        attachment: options.attachment ?? null,
        regenerate: Boolean(options.regenerate),
      }),
    });

    if (!res.ok) {
      await parseJsonResponse(res);
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new Error('Streaming response body is unavailable in this browser.');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText) continue;
            try {
              const parsed = JSON.parse(jsonText) as ChatStreamEvent;
              options.onEvent(parsed);
            } catch {
              // Ignore malformed partial SSE frame
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  },

  async transcribeAudio(
    params: {
      audioBase64: string;
      mimeType: string;
      preferredLanguage: SupportedLanguageCode;
      sessionLanguage: ResolvedLanguageCode;
    },
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{
    transcript: string;
    detectedLanguage: DetectedLanguageResult;
    modelUsed: string;
    latencyMs: number;
  }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch('/api/voice/transcribe', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    return parseJsonResponse(res);
  },

  async synthesizeSpeech(
    params: { text: string; language: ResolvedLanguageCode },
    role: 'admin' | 'engineer' | 'viewer',
    actor: string
  ): Promise<{
    audioBase64: string;
    mimeType: string;
    spokenText: string;
    language: ResolvedLanguageCode;
    modelUsed: string;
    latencyMs: number;
  }> {
    const headers = await buildChatHeaders(role, actor);
    const res = await fetch('/api/voice/synthesize', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    return parseJsonResponse(res);
  },
};
