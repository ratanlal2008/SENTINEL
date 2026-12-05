import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatConversation,
  ChatConversationSummary,
  ChatMessage,
  ResolvedLanguageCode,
  SupportedLanguageCode,
} from '../../shared/chatTypes.ts';
import type { OperatingMode } from '../../shared/types.ts';

interface PersistedChatState {
  conversations: ChatConversation[];
}

const DATA_DIR = path.resolve(process.cwd(), '.sentinel-data');
const CHAT_STORE_PATH = path.resolve(DATA_DIR, 'chats.json');
const MAX_CONVERSATIONS_PER_OWNER = 40;
const MAX_MESSAGES_PER_CONVERSATION = 80;

function toSummary(conv: ChatConversation): ChatConversationSummary {
  const lastMsg = conv.messages[conv.messages.length - 1];
  return {
    id: conv.id,
    mode: conv.mode,
    title: conv.title,
    preferredLanguage: conv.preferredLanguage,
    activeLanguage: conv.activeLanguage,
    activeIncidentId: conv.activeIncidentId,
    activeWebsiteUrl: conv.activeWebsiteUrl ?? null,
    activeScanId: conv.activeScanId ?? null,
    messageCount: conv.messages.length,
    lastMessagePreview: lastMsg ? lastMsg.content.replace(/\s+/g, ' ').slice(0, 90) : 'New conversation',
    updatedAt: conv.updatedAt,
  };
}

class SentinelChatStore {
  private state: PersistedChatState;

  constructor() {
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedChatState {
    try {
      if (fs.existsSync(CHAT_STORE_PATH)) {
        const raw = fs.readFileSync(CHAT_STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedChatState>;
        if (Array.isArray(parsed.conversations)) {
          return { conversations: parsed.conversations };
        }
      }
    } catch {
      // Fall back to empty chat store if file is unreadable
    }
    return { conversations: [] };
  }

  private save(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(CHAT_STORE_PATH, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch {
      // Ignore write failures in read-only runtimes
    }
  }

  public listConversations(ownerId: string, mode: OperatingMode): ChatConversationSummary[] {
    return this.state.conversations
      .filter((c) => c.ownerId === ownerId && c.mode === mode)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map(toSummary);
  }

  public getConversation(conversationId: string, ownerId: string): ChatConversation | null {
    const conv = this.state.conversations.find((c) => c.id === conversationId && c.ownerId === ownerId);
    return conv ?? null;
  }

  public createConversation(params: {
    ownerId: string;
    mode: OperatingMode;
    preferredLanguage?: SupportedLanguageCode;
    title?: string;
    activeIncidentId?: string | null;
  }): ChatConversation {
    const now = new Date().toISOString();
    const pref = params.preferredLanguage ?? 'auto';
    const activeLang: ResolvedLanguageCode = pref === 'auto' ? 'en' : pref;

    const conv: ChatConversation = {
      id: `chat_${crypto.randomBytes(6).toString('hex')}`,
      ownerId: params.ownerId,
      mode: params.mode,
      title: params.title?.trim() || 'New Operations Chat',
      preferredLanguage: pref,
      activeLanguage: activeLang,
      activeIncidentId: params.activeIncidentId ?? null,
      activeWebsiteUrl: null,
      activeScanId: null,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };

    this.state.conversations.unshift(conv);

    // Trim oldest conversations for this owner beyond retention cap
    const ownerConvs = this.state.conversations.filter((c) => c.ownerId === params.ownerId);
    if (ownerConvs.length > MAX_CONVERSATIONS_PER_OWNER) {
      const keepIds = new Set(ownerConvs.slice(0, MAX_CONVERSATIONS_PER_OWNER).map((c) => c.id));
      this.state.conversations = this.state.conversations.filter(
        (c) => c.ownerId !== params.ownerId || keepIds.has(c.id)
      );
    }

    this.save();
    return conv;
  }

  public updateConversationMeta(
    conversationId: string,
    ownerId: string,
    patch: {
      title?: string;
      preferredLanguage?: SupportedLanguageCode;
      activeLanguage?: ResolvedLanguageCode;
      activeIncidentId?: string | null;
      activeWebsiteUrl?: string | null;
      activeScanId?: string | null;
    }
  ): ChatConversation | null {
    const conv = this.getConversation(conversationId, ownerId);
    if (!conv) return null;
    if (patch.title !== undefined) conv.title = patch.title.slice(0, 120);
    if (patch.preferredLanguage !== undefined) {
      conv.preferredLanguage = patch.preferredLanguage;
      if (patch.preferredLanguage !== 'auto') {
        conv.activeLanguage = patch.preferredLanguage;
      }
    }
    if (patch.activeLanguage !== undefined) conv.activeLanguage = patch.activeLanguage;
    if (patch.activeIncidentId !== undefined) conv.activeIncidentId = patch.activeIncidentId;
    if (patch.activeWebsiteUrl !== undefined) conv.activeWebsiteUrl = patch.activeWebsiteUrl;
    if (patch.activeScanId !== undefined) conv.activeScanId = patch.activeScanId;
    conv.updatedAt = new Date().toISOString();
    this.save();
    return conv;
  }

  public appendMessage(conversationId: string, ownerId: string, message: ChatMessage): ChatConversation | null {
    const conv = this.getConversation(conversationId, ownerId);
    if (!conv) return null;
    conv.messages.push(message);
    if (conv.messages.length > MAX_MESSAGES_PER_CONVERSATION) {
      conv.messages = conv.messages.slice(-MAX_MESSAGES_PER_CONVERSATION);
    }
    conv.updatedAt = new Date().toISOString();
    this.save();
    return conv;
  }

  public popLastAssistantMessage(conversationId: string, ownerId: string): ChatConversation | null {
    const conv = this.getConversation(conversationId, ownerId);
    if (!conv) return null;
    if (conv.messages.length > 0 && conv.messages[conv.messages.length - 1].role === 'assistant') {
      conv.messages.pop();
      conv.updatedAt = new Date().toISOString();
      this.save();
    }
    return conv;
  }

  public markPendingActionExecuted(
    conversationId: string,
    ownerId: string,
    messageId: string,
    note: string
  ): ChatConversation | null {
    const conv = this.getConversation(conversationId, ownerId);
    if (!conv) return null;
    const msg = conv.messages.find((m) => m.id === messageId);
    if (msg?.pendingAction) {
      msg.pendingAction.executed = true;
      msg.pendingAction.executionNote = note;
      conv.updatedAt = new Date().toISOString();
      this.save();
    }
    return conv;
  }

  public clearMessages(conversationId: string, ownerId: string): ChatConversation | null {
    const conv = this.getConversation(conversationId, ownerId);
    if (!conv) return null;
    conv.messages = [];
    conv.activeIncidentId = null;
    conv.activeWebsiteUrl = null;
    conv.activeScanId = null;
    conv.title = 'New Operations Chat';
    conv.updatedAt = new Date().toISOString();
    this.save();
    return conv;
  }

  public deleteConversation(conversationId: string, ownerId: string): boolean {
    const before = this.state.conversations.length;
    this.state.conversations = this.state.conversations.filter(
      (c) => !(c.id === conversationId && c.ownerId === ownerId)
    );
    if (this.state.conversations.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  public getSummary(conv: ChatConversation): ChatConversationSummary {
    return toSummary(conv);
  }
}

export const chatStore = new SentinelChatStore();
