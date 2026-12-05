import type { OperatingMode, WebsiteInvestigationReport, WebsiteScanProgressStep } from './types.ts';

export type ResolvedLanguageCode = 'en' | 'ta' | 'hi' | 'te' | 'kn' | 'ml';
export type SupportedLanguageCode = 'auto' | ResolvedLanguageCode;

export interface LanguageMetadata {
  code: ResolvedLanguageCode;
  name: string;
  nativeName: string;
  bcp47: string;
  scriptName: string;
  samplePrompts: string[];
}

export interface DetectedLanguageResult {
  code: ResolvedLanguageCode;
  name: string;
  nativeName: string;
  bcp47: string;
  isMixed: boolean;
  source: 'manual' | 'script' | 'transliteration' | 'session_memory' | 'default';
}

export type ChatAgentId =
  | 'MONITORING_AGENT'
  | 'ERROR_DETECTION_AGENT'
  | 'WEBSITE_CRASH_DETECTION_AGENT'
  | 'MALWARE_DETECTION_AGENT'
  | 'SPAM_DETECTION_AGENT'
  | 'HAWKEYE_AGENT'
  | 'RECOVERY_VERIFICATION_AGENT';

export interface ChatAgentActivity {
  id: string;
  agent: ChatAgentId;
  label: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'AWAITING_APPROVAL';
  summary: string;
  incidentId?: string | null;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
}

export interface ChatAttachment {
  id: string;
  filename: string;
  sizeBytes: number;
  lineCount: number;
  redactedCount: number;
  incidentIdsCreated: string[];
}

export interface ChatPendingAction {
  type: 'APPROVE_REPAIR' | 'APPLY_STAGING' | 'APPLY_PRODUCTION' | 'ROLLBACK_REPAIR';
  repairId: string;
  incidentId: string;
  label: string;
  description: string;
  requiresAdmin: boolean;
  executed?: boolean;
  executionNote?: string | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  language: ResolvedLanguageCode;
  isMixedLanguage?: boolean;
  inputMode: 'text' | 'voice';
  agentActivities?: ChatAgentActivity[];
  attachments?: ChatAttachment[];
  relatedIncidentIds?: string[];
  pendingAction?: ChatPendingAction | null;
  websiteReport?: WebsiteInvestigationReport | null;
  modelUsed?: string | null;
  error?: string | null;
}

export interface ChatConversation {
  id: string;
  ownerId: string;
  mode: OperatingMode;
  title: string;
  preferredLanguage: SupportedLanguageCode;
  activeLanguage: ResolvedLanguageCode;
  activeIncidentId: string | null;
  activeWebsiteUrl?: string | null;
  activeScanId?: string | null;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatConversationSummary {
  id: string;
  mode: OperatingMode;
  title: string;
  preferredLanguage: SupportedLanguageCode;
  activeLanguage: ResolvedLanguageCode;
  activeIncidentId: string | null;
  activeWebsiteUrl?: string | null;
  activeScanId?: string | null;
  messageCount: number;
  lastMessagePreview: string;
  updatedAt: string;
}

export type ChatStreamEvent =
  | {
      type: 'meta';
      conversationId: string;
      userMessageId: string;
      assistantMessageId: string;
      detectedLanguage: DetectedLanguageResult;
      activeIncidentId: string | null;
      activeWebsiteUrl?: string | null;
      title: string;
      attachments?: ChatAttachment[];
    }
  | {
      type: 'agent_activity';
      activity: ChatAgentActivity;
    }
  | {
      type: 'url_scan_progress';
      websiteUrl: string;
      step: WebsiteScanProgressStep;
    }
  | {
      type: 'website_report';
      report: WebsiteInvestigationReport;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'pending_action';
      action: ChatPendingAction;
    }
  | {
      type: 'done';
      message: ChatMessage;
      conversation: ChatConversationSummary;
    }
  | {
      type: 'error';
      error: string;
      partialMessage?: ChatMessage;
    };
