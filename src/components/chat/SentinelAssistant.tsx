import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  FileText,
  Globe,
  Headphones,
  History,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Mic,
  MicOff,
  Minimize2,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useSentinel } from '../../context/SentinelContext';
import { useSentinelVoice } from '../../hooks/useSentinelVoice';
import { sentinelApi } from '../../lib/api';
import { sentinelChatApi } from '../../lib/chatApi';
import type {
  ChatAgentActivity,
  ChatConversation,
  ChatConversationSummary,
  ChatMessage,
  ChatPendingAction,
  DetectedLanguageResult,
  LanguageMetadata,
  ResolvedLanguageCode,
  SupportedLanguageCode,
} from '../../shared/chatTypes';
import type { WebsiteInvestigationReport, WebsiteScanProgressStep } from '../../shared/types';
import { MarkdownMessage } from './MarkdownMessage';
import { WebsiteReportCard } from './WebsiteReportCard';
import { SentinelLogo } from '../SentinelLogo';

const DEFAULT_LANGUAGES: LanguageMetadata[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    bcp47: 'en-US',
    scriptName: 'Latin',
    samplePrompts: [
      'https://example.com',
      'Hawkeye, find the root cause of the latest critical incident.',
      'What is the current website health and active incident status?',
      'Hawkeye, check the recovery status and explain the previous repair.',
    ],
  },
  {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    bcp47: 'ta-IN',
    scriptName: 'Tamil',
    samplePrompts: [
      'என்னுடைய website-ல் ஏன் error வருகிறது?',
      'தற்போதைய website மற்றும் server status என்ன?',
      'சமீபத்திய critical incident-ன் root cause என்ன?',
      'முந்தைய Auto Repair வெற்றிகரமாக verified ஆனதா?',
    ],
  },
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    bcp47: 'hi-IN',
    scriptName: 'Devanagari',
    samplePrompts: [
      'मेरी वेबसाइट में यह error क्यों आ रहा है?',
      'वर्तमान website और server status क्या है?',
      'नवीनतम critical incident का root cause बताइए।',
      'क्या पिछली repair सफलतापूर्वक verify हुई?',
    ],
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    bcp47: 'te-IN',
    scriptName: 'Telugu',
    samplePrompts: [
      'నా website లో ఈ error ఎందుకు వస్తోంది?',
      'ప్రస్తుత server health మరియు active incidents ఎలా ఉన్నాయి?',
      'తాజా critical incident యొక్క root cause ఏమిటి?',
      'గత repair విజయవంతంగా verify అయిందా?',
    ],
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    bcp47: 'kn-IN',
    scriptName: 'Kannada',
    samplePrompts: [
      'ನನ್ನ website ನಲ್ಲಿ ಈ error ಯಾಕೆ ಬರುತ್ತಿದೆ?',
      'ಪ್ರಸ್ತುತ website ಮತ್ತು active incidents status ಹೇಗಿದೆ?',
      'ಇತ್ತೀಚಿನ critical incident ನ root cause ಏನು?',
      'ಹಿಂದಿನ repair ಯಶಸ್ವಿಯಾಗಿ verify ಆಯಿತೇ?',
    ],
  },
  {
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    bcp47: 'ml-IN',
    scriptName: 'Malayalam',
    samplePrompts: [
      'എന്റെ website-ൽ ഈ error എന്തുകൊണ്ടാണ് വരുന്നത്?',
      'ഇപ്പോഴത്തെ website status-ഉം active incidents-ഉം എങ്ങനെയാണ്?',
      'ഏറ്റവും പുതിയ critical incident-ന്റെ root cause എന്താണ്?',
      'കഴിഞ്ഞ repair വിജയകരമായി verify ആയോ?',
    ],
  },
];

const SUGGESTION_META = [
  {
    title: 'Analyze a Website URL',
    hint: 'Run live DNS, TLS, HTTP, crash & security checks',
    icon: Globe,
  },
  {
    title: 'Investigate Critical Incident',
    hint: 'Identify root cause and recommended recovery',
    icon: ShieldAlert,
  },
  {
    title: 'Check Website Health',
    hint: 'Review availability, latency & open alerts',
    icon: Activity,
  },
  {
    title: 'Review Previous Recovery',
    hint: 'Verify last HAWKEYE repair and audit outcome',
    icon: ShieldCheck,
  },
];

interface SentinelAssistantProps {
  variant: 'page' | 'drawer';
  expanded?: boolean;
  onToggleExpand?: () => void;
  onOpenFullPage?: () => void;
  onCloseDrawer?: () => void;
}

export const SentinelAssistant: React.FC<SentinelAssistantProps> = ({
  variant,
  expanded = false,
  onToggleExpand,
  onOpenFullPage,
  onCloseDrawer,
}) => {
  const {
    operatingMode,
    selectedIncidentId,
    navigateToIncident,
    setActiveNav,
    hawkeyeStatus,
    sseStatus,
    user,
    userRole,
    bumpRevision,
    showToast,
  } = useSentinel();

  const actor = user?.email ?? `demo-${userRole}@sentinel`;

  const [languages, setLanguages] = useState<LanguageMetadata[]>(DEFAULT_LANGUAGES);
  const [conversations, setConversations] = useState<ChatConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<ChatConversation | null>(null);
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguageCode>('auto');
  const [activeLanguage, setActiveLanguage] = useState<ResolvedLanguageCode>('en');
  const [historyOpen, setHistoryOpen] = useState(false);

  const [inputText, setInputText] = useState('');
  const [pendingFile, setPendingFile] = useState<{ filename: string; content: string; sizeBytes: number } | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [streamingActivities, setStreamingActivities] = useState<ChatAgentActivity[]>([]);
  const [streamingUrlProgress, setStreamingUrlProgress] = useState<WebsiteScanProgressStep[]>([]);
  const [streamingWebsiteReport, setStreamingWebsiteReport] = useState<WebsiteInvestigationReport | null>(null);
  const [streamingPendingAction, setStreamingPendingAction] = useState<ChatPendingAction | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [executingActionId, setExecutingActionId] = useState<string | null>(null);
  const [expandedActivityIds, setExpandedActivityIds] = useState<Record<string, boolean>>({});

  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sendMessageRef = useRef<
    ((text: string, inputMode: 'text' | 'voice', overrideLang?: SupportedLanguageCode) => Promise<void>) | null
  >(null);

  const handleVoiceTranscript = useCallback(
    (transcript: string, detected: DetectedLanguageResult) => {
      setActiveLanguage(detected.code);
      if (sendMessageRef.current) {
        void sendMessageRef.current(transcript, 'voice', preferredLanguage === 'auto' ? 'auto' : preferredLanguage);
      }
    },
    [preferredLanguage]
  );

  const voice = useSentinelVoice({
    role: userRole,
    actor,
    preferredLanguage,
    activeLanguage,
    onTranscriptReady: handleVoiceTranscript,
  });

  const loadConversations = useCallback(async () => {
    try {
      const [langRes, listRes] = await Promise.all([
        sentinelChatApi.getLanguages(userRole, actor).catch(() => null),
        sentinelChatApi.listConversations(operatingMode, userRole, actor),
      ]);
      if (langRes?.languages?.length) {
        setLanguages(langRes.languages);
      }
      setConversations(listRes.items);

      if (listRes.items.length > 0) {
        const latestId = listRes.items[0].id;
        const detail = await sentinelChatApi.getConversation(latestId, userRole, actor);
        setActiveConversation(detail.conversation);
        setPreferredLanguage(detail.conversation.preferredLanguage);
        setActiveLanguage(detail.conversation.activeLanguage);
      } else {
        const created = await sentinelChatApi.createConversation(
          {
            mode: operatingMode,
            preferredLanguage: 'auto',
            activeIncidentId: selectedIncidentId,
          },
          userRole,
          actor
        );
        setActiveConversation(created.conversation);
        setConversations([created.summary]);
        setPreferredLanguage(created.conversation.preferredLanguage);
        setActiveLanguage(created.conversation.activeLanguage);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to connect to Sentinel AI backend.');
    }
  }, [actor, operatingMode, selectedIncidentId, userRole]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    activeConversation?.messages.length,
    streamingContent,
    streamingActivities.length,
    streamingUrlProgress.length,
    streamingWebsiteReport,
  ]);

  const handleNewChat = useCallback(async () => {
    voice.stopSpeaking();
    setChatError(null);
    setPendingFile(null);
    try {
      const created = await sentinelChatApi.createConversation(
        {
          mode: operatingMode,
          preferredLanguage,
          activeIncidentId: selectedIncidentId,
        },
        userRole,
        actor
      );
      setActiveConversation(created.conversation);
      setConversations((prev) => [created.summary, ...prev]);
      setActiveLanguage(created.conversation.activeLanguage);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to create new chat.');
    }
  }, [actor, operatingMode, preferredLanguage, selectedIncidentId, userRole, voice]);

  const handleSelectConversation = useCallback(
    async (convId: string) => {
      voice.stopSpeaking();
      setChatError(null);
      try {
        const res = await sentinelChatApi.getConversation(convId, userRole, actor);
        setActiveConversation(res.conversation);
        setPreferredLanguage(res.conversation.preferredLanguage);
        setActiveLanguage(res.conversation.activeLanguage);
        setHistoryOpen(false);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Failed to load conversation.');
      }
    },
    [actor, userRole, voice]
  );

  const handleDeleteConversation = useCallback(
    async (convId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      try {
        await sentinelChatApi.deleteConversation(convId, userRole, actor);
        setConversations((prev) => prev.filter((c) => c.id !== convId));
        if (activeConversation?.id === convId) {
          await handleNewChat();
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Failed to delete conversation.');
      }
    },
    [activeConversation?.id, actor, handleNewChat, userRole]
  );

  const handleClearConversation = useCallback(async () => {
    if (!activeConversation) return;
    voice.stopSpeaking();
    setChatError(null);
    try {
      const res = await sentinelChatApi.clearConversation(activeConversation.id, userRole, actor);
      setActiveConversation(res.conversation);
      setConversations((prev) => prev.map((c) => (c.id === res.summary.id ? res.summary : c)));
      showToast('info', 'Conversation cleared.');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to clear conversation.');
    }
  }, [activeConversation, actor, showToast, userRole, voice]);

  const handleLanguageChange = useCallback(
    async (nextLang: SupportedLanguageCode) => {
      setPreferredLanguage(nextLang);
      if (nextLang !== 'auto') {
        setActiveLanguage(nextLang);
      }
      if (!activeConversation) return;
      try {
        const res = await sentinelChatApi.updateConversation(
          activeConversation.id,
          { preferredLanguage: nextLang },
          userRole,
          actor
        );
        setActiveConversation(res.conversation);
        setConversations((prev) => prev.map((c) => (c.id === res.summary.id ? res.summary : c)));
      } catch {
        // Non-blocking sync
      }
    },
    [activeConversation, actor, userRole]
  );

  const handleStopGenerating = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  const executeStreamTurn = useCallback(
    async (options: {
      text: string;
      inputMode: 'text' | 'voice';
      regenerate?: boolean;
      overrideLanguage?: SupportedLanguageCode;
    }) => {
      if (isStreaming) return;
      voice.stopSpeaking();
      setChatError(null);

      let conv = activeConversation;
      if (!conv) {
        const created = await sentinelChatApi.createConversation(
          { mode: operatingMode, preferredLanguage, activeIncidentId: selectedIncidentId },
          userRole,
          actor
        );
        conv = created.conversation;
        setActiveConversation(conv);
        setConversations((prev) => [created.summary, ...prev]);
      }

      const attachmentToSend = !options.regenerate ? pendingFile : null;
      const trimmedText =
        options.text.trim() ||
        (attachmentToSend ? `Analyze uploaded log file: ${attachmentToSend.filename}` : '');
      if (!options.regenerate && !trimmedText) return;

      if (!options.regenerate) {
        const optimisticUserMsg: ChatMessage = {
          id: `temp_user_${Date.now()}`,
          role: 'user',
          content: trimmedText,
          timestamp: new Date().toISOString(),
          language: activeLanguage,
          inputMode: options.inputMode,
          attachments: attachmentToSend
            ? [
                {
                  id: 'pending',
                  filename: attachmentToSend.filename,
                  sizeBytes: attachmentToSend.sizeBytes,
                  lineCount: attachmentToSend.content.split(/\r?\n/).length,
                  redactedCount: 0,
                  incidentIdsCreated: [],
                },
              ]
            : undefined,
        };
        setActiveConversation((prev) =>
          prev ? { ...prev, messages: [...prev.messages, optimisticUserMsg] } : prev
        );
        setInputText('');
        setPendingFile(null);
      } else {
        setActiveConversation((prev) => {
          if (!prev) return prev;
          const msgs = [...prev.messages];
          if (msgs.length > 0 && msgs[msgs.length - 1].role === 'assistant') {
            msgs.pop();
          }
          return { ...prev, messages: msgs };
        });
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsStreaming(true);
      setStreamingContent('');
      setStreamingActivities([]);
      setStreamingUrlProgress([]);
      setStreamingWebsiteReport(null);
      setStreamingPendingAction(null);

      let finalAssistantMsg: ChatMessage | null = null;
      let resolvedLangForSpeech: ResolvedLanguageCode = activeLanguage;

      try {
        await sentinelChatApi.streamMessage({
          conversationId: conv.id,
          message: trimmedText,
          inputMode: options.inputMode,
          preferredLanguage: options.overrideLanguage ?? preferredLanguage,
          attachment: attachmentToSend
            ? { filename: attachmentToSend.filename, content: attachmentToSend.content }
            : null,
          regenerate: options.regenerate,
          role: userRole,
          actor,
          signal: controller.signal,
          onEvent: (evt) => {
            if (evt.type === 'meta') {
              resolvedLangForSpeech = evt.detectedLanguage.code;
              setActiveLanguage(evt.detectedLanguage.code);
              setActiveConversation((prev) =>
                prev
                  ? {
                      ...prev,
                      title: evt.title,
                      activeLanguage: evt.detectedLanguage.code,
                      activeIncidentId: evt.activeIncidentId,
                      activeWebsiteUrl: evt.activeWebsiteUrl ?? prev.activeWebsiteUrl,
                    }
                  : prev
              );
            } else if (evt.type === 'agent_activity') {
              setStreamingActivities((prev) => {
                const idx = prev.findIndex(
                  (a) => a.id === evt.activity.id || (a.agent === evt.activity.agent && a.status === 'RUNNING')
                );
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = evt.activity;
                  return next;
                }
                return [...prev, evt.activity];
              });
            } else if (evt.type === 'url_scan_progress') {
              setStreamingUrlProgress((prev) => {
                const idx = prev.findIndex((s) => s.step === evt.step.step);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = evt.step;
                  return next;
                }
                return [...prev, evt.step];
              });
            } else if (evt.type === 'website_report') {
              setStreamingWebsiteReport(evt.report);
            } else if (evt.type === 'delta') {
              setStreamingContent((prev) => prev + evt.text);
            } else if (evt.type === 'pending_action') {
              setStreamingPendingAction(evt.action);
            } else if (evt.type === 'done') {
              finalAssistantMsg = evt.message;
              resolvedLangForSpeech = evt.message.language;
              setActiveConversation((prev) => {
                if (!prev) return prev;
                const filtered = prev.messages.filter((m) => m.id !== evt.message.id);
                return {
                  ...prev,
                  title: evt.conversation.title,
                  activeLanguage: evt.conversation.activeLanguage,
                  activeIncidentId: evt.conversation.activeIncidentId,
                  activeWebsiteUrl: evt.conversation.activeWebsiteUrl ?? prev.activeWebsiteUrl,
                  activeScanId: evt.conversation.activeScanId ?? prev.activeScanId,
                  updatedAt: evt.conversation.updatedAt,
                  messages: [...filtered, evt.message],
                };
              });
              setConversations((prev) => {
                const exists = prev.some((c) => c.id === evt.conversation.id);
                if (exists) {
                  return [evt.conversation, ...prev.filter((c) => c.id !== evt.conversation.id)];
                }
                return [evt.conversation, ...prev];
              });
              bumpRevision();
            } else if (evt.type === 'error') {
              setChatError(evt.error);
              if (evt.partialMessage) {
                const pm = evt.partialMessage;
                setActiveConversation((prev) =>
                  prev ? { ...prev, messages: [...prev.messages, pm] } : prev
                );
              }
            }
          },
        });

        if (finalAssistantMsg && !voice.muted && (options.inputMode === 'voice' || voice.voiceModeAutoSpeak)) {
          const msg = finalAssistantMsg as ChatMessage;
          void voice.speakText(msg.content, resolvedLangForSpeech, msg.id);
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setChatError(err instanceof Error ? err.message : 'Assistant request failed.');
        } else {
          try {
            const refreshed = await sentinelChatApi.getConversation(conv.id, userRole, actor);
            setActiveConversation(refreshed.conversation);
          } catch {
            // Keep current view
          }
        }
      } finally {
        abortControllerRef.current = null;
        setIsStreaming(false);
        setStreamingContent('');
        setStreamingActivities([]);
        setStreamingUrlProgress([]);
        setStreamingWebsiteReport(null);
        setStreamingPendingAction(null);
      }
    },
    [
      activeConversation,
      activeLanguage,
      actor,
      bumpRevision,
      isStreaming,
      operatingMode,
      pendingFile,
      preferredLanguage,
      selectedIncidentId,
      userRole,
      voice,
    ]
  );

  sendMessageRef.current = async (text, inputMode, overrideLang) => {
    await executeStreamTurn({ text, inputMode, overrideLanguage: overrideLang });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeStreamTurn({ text: inputText, inputMode: 'text' });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 200_000) {
      setChatError('Uploaded log file must be under 200 KB.');
      return;
    }
    try {
      const content = await file.text();
      setPendingFile({ filename: file.name, content, sizeBytes: file.size });
      setChatError(null);
    } catch {
      setChatError('Unable to read the selected file.');
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId(null), 1800);
    } catch {
      showToast('error', 'Clipboard copy is blocked in this browser.');
    }
  };

  const handleExecuteAuthorizedAction = async (msg: ChatMessage, action: ChatPendingAction) => {
    if (!activeConversation) return;
    setExecutingActionId(msg.id);
    setChatError(null);
    try {
      let note = '';
      if (action.type === 'APPROVE_REPAIR') {
        const res = await sentinelApi.approveFix(action.repairId);
        note = `Approved by ${res.repair.approvedBy ?? actor} (${res.repair.status}).`;
      } else if (action.type === 'APPLY_STAGING') {
        const res = await sentinelApi.applyFix(action.repairId, 'STAGING', true);
        note = res.message || `Applied to Staging (${res.repair.status}).`;
      } else if (action.type === 'APPLY_PRODUCTION') {
        const res = await sentinelApi.applyFix(action.repairId, 'PRODUCTION', true);
        note = res.message || `Applied to Production (${res.repair.status}).`;
      } else if (action.type === 'ROLLBACK_REPAIR') {
        const res = await sentinelApi.rollbackFix(
          action.repairId,
          `Authorized rollback via Sentinel AI by ${actor}`
        );
        note = `Rolled back (${res.repair.backupStatus}).`;
      }

      const updated = await sentinelChatApi.markActionExecuted(
        activeConversation.id,
        msg.id,
        note,
        userRole,
        actor
      );
      setActiveConversation(updated.conversation);
      bumpRevision();
      showToast('success', note);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Authorized operation failed.';
      setChatError(errMsg);
      showToast('error', errMsg);
    } finally {
      setExecutingActionId(null);
    }
  };

  const currentLangMeta = useMemo(() => {
    const code = preferredLanguage === 'auto' ? activeLanguage : preferredLanguage;
    return languages.find((l) => l.code === code) ?? languages[0];
  }, [activeLanguage, languages, preferredLanguage]);

  const messages = activeConversation?.messages ?? [];
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id ?? null;

  const renderAgentActivityCollapsible = (
    acts: ChatAgentActivity[],
    messageId: string,
    defaultOpen = false
  ) => {
    if (!acts || acts.length === 0) return null;
    const isOpen = expandedActivityIds[messageId] ?? defaultOpen;

    return (
      <div className="mb-3 rounded-[10px] border border-[#383838] bg-[#1C1C1C]/90 overflow-hidden">
        <button
          type="button"
          onClick={() =>
            setExpandedActivityIds((prev) => ({ ...prev, [messageId]: !isOpen }))
          }
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#B3B3B3] hover:text-[#F5F5F5] transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>Technical execution details ({acts.length} step{acts.length === 1 ? '' : 's'})</span>
          </span>
          <span className="font-mono text-[11.5px] text-[#8A8A8A]">
            {acts.every((a) => a.status === 'COMPLETED') ? 'Completed' : 'In progress'}
          </span>
        </button>

        {isOpen && (
          <div className="px-3.5 pb-3 pt-1 space-y-2 border-t border-[#383838]">
            {acts.map((act) => (
              <div
                key={act.id}
                className="flex items-start justify-between gap-3 text-[13px] py-1"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {act.status === 'RUNNING' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 mt-1 text-[#F97316]" />
                  ) : act.status === 'COMPLETED' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-1 text-[#22C55E]" />
                  ) : act.status === 'AWAITING_APPROVAL' ? (
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-1 text-[#F97316]" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-1 text-[#EF4444]" />
                  )}
                  <div className="min-w-0">
                    <span className="font-medium text-[#F5F5F5]">{act.label}</span>
                    <span className="text-[#8A8A8A] mx-1.5">·</span>
                    <span className="text-[#B3B3B3]">{act.summary}</span>
                  </div>
                </div>
                {typeof act.durationMs === 'number' && (
                  <span className="font-mono text-[11.5px] text-[#8A8A8A] shrink-0 tabular-nums">
                    {act.durationMs}ms
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderPendingActionCard = (msg: ChatMessage, action: ChatPendingAction) => (
    <div className="mt-4 p-4 rounded-[12px] border border-[#F97316]/35 bg-[#F97316]/12 space-y-3">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F97316]">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Authorization Required</span>
          {action.requiresAdmin && (
            <span className="font-mono text-[11.5px] text-[#EF4444]">· Admin only</span>
          )}
        </div>
        <p className="text-[13.5px] text-[#B3B3B3] leading-relaxed">{action.description}</p>
      </div>

      {action.executed ? (
        <div className="flex items-center gap-2 text-[13px] text-[#22C55E] font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{action.executionNote || 'Authorized action executed.'}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={executingActionId === msg.id}
            onClick={() => void handleExecuteAuthorizedAction(msg, action)}
            className="inline-flex items-center gap-2 px-4 h-9 rounded-[10px] text-[13px] font-semibold bg-[#F97316] hover:bg-[#F97316] text-[#111111] disabled:opacity-45 transition-colors"
          >
            {executingActionId === msg.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            <span>{action.label}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              navigateToIncident('hawkeye', action.incidentId);
              onCloseDrawer?.();
            }}
            className="btn-secondary-tactile px-3.5 h-9 rounded-[10px] text-[13px] font-medium"
          >
            Open in HAWKEYE
          </button>
        </div>
      )}
    </div>
  );

  const containerHeightClass =
    variant === 'page' ? 'h-[calc(100vh-6.25rem)] min-h-[600px]' : 'h-full';

  return (
    <div
      className={`flex flex-col bg-[#161616] border border-[#383838] rounded-[14px] overflow-hidden ${containerHeightClass}`}
      data-testid="sentinel-ai-assistant"
    >
      {/* Subtle Minimal Top Bar */}
      <div className="px-4 sm:px-6 h-14 bg-[#1C1C1C] border-b border-[#383838] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-label="Toggle conversation history"
            title="Conversation History"
            className={`p-2 rounded-[9px] transition-colors ${
              historyOpen
                ? 'bg-[#313131] text-[#F97316]'
                : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929]'
            }`}
          >
            <History className="w-[18px] h-[18px]" />
          </button>

          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelLogo variant="mark" size={26} />
            <div className="min-w-0 flex items-baseline gap-2.5">
              <h2 className="text-[15.5px] font-semibold text-[#F5F5F5] truncate">SENTINEL AI</h2>
              {variant === 'page' && (
                <span className="hidden md:inline text-[13px] text-[#B3B3B3] truncate">
                  Intelligent security &amp; operations assistant
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="chat-hawkeye-status"
            onClick={() => {
              setActiveNav('hawkeye');
              onCloseDrawer?.();
            }}
            className="hidden sm:inline-flex items-center gap-2 px-2.5 h-8 rounded-[8px] text-[12.5px] font-medium text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
            title="Open HAWKEYE recovery workspace"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                hawkeyeStatus?.enabled === false ? 'bg-[#F97316]' : 'bg-[#22C55E]'
              }`}
            />
            <span>HAWKEYE {hawkeyeStatus?.enabled === false ? 'Paused' : 'Ready'}</span>
          </button>

          <button
            type="button"
            onClick={() => voice.setVoiceModeAutoSpeak((v) => !v)}
            title={voice.voiceModeAutoSpeak ? 'Voice Auto-Speak On' : 'Voice Auto-Speak Off'}
            aria-label={voice.voiceModeAutoSpeak ? 'Turn off voice auto-speak' : 'Turn on voice auto-speak'}
            className={`p-2 rounded-[9px] transition-colors ${
              voice.voiceModeAutoSpeak
                ? 'bg-[#313131] text-[#F97316]'
                : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929]'
            }`}
          >
            <Headphones className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={voice.toggleMute}
            aria-label={voice.muted ? 'Unmute voice audio' : 'Mute voice audio'}
            title={voice.muted ? 'Unmute Audio' : 'Mute Audio'}
            className={`p-2 rounded-[9px] transition-colors ${
              voice.muted
                ? 'text-[#EF4444] bg-[#EF4444]/10'
                : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929]'
            }`}
          >
            {voice.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => void handleNewChat()}
            aria-label="New chat"
            title="New Chat"
            className="btn-secondary-tactile inline-flex items-center gap-1.5 px-3 h-8 rounded-[9px] text-[13px] font-medium whitespace-nowrap"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-[#F97316]" />
            <span className="hidden sm:inline">New Chat</span>
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearConversation()}
              aria-label="Clear conversation"
              title="Clear Conversation"
              className="p-2 rounded-[9px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
            >
              <Eraser className="w-4 h-4" />
            </button>
          )}

          {variant === 'drawer' && onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-label={expanded ? 'Compact chat drawer' : 'Expand chat drawer'}
              className="p-2 rounded-[9px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
            >
              {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}

          {variant === 'drawer' && onOpenFullPage && (
            <button
              type="button"
              onClick={onOpenFullPage}
              className="px-2.5 h-8 rounded-[8px] text-[12.5px] font-medium text-[#F97316] hover:bg-[#313131] transition-colors whitespace-nowrap"
            >
              Full View
            </button>
          )}

          {variant === 'drawer' && onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="Close Sentinel AI assistant"
              className="p-2 rounded-[9px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Split Body */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Slide-In Conversation History Drawer */}
        {historyOpen && (
          <aside
            aria-label="Conversation history"
            className="absolute inset-y-0 left-0 z-20 md:static w-72 max-w-[84%] shrink-0 bg-[#1C1C1C] border-r border-[#383838] flex flex-col min-h-0 shadow-2xl md:shadow-none"
          >
            <div className="px-4 py-3 border-b border-[#383838] flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#F5F5F5]">
                Recent Chats ({conversations.length})
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close conversation history"
                className="p-1 text-[#B3B3B3] hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {conversations.map((conv) => {
                const isSelected = conv.id === activeConversation?.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-start justify-between gap-2 px-3 py-2.5 rounded-[10px] transition-colors ${
                      isSelected
                        ? 'bg-[#313131] text-[#F5F5F5]'
                        : 'text-[#B3B3B3] hover:bg-[#292929] hover:text-[#F5F5F5]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectConversation(conv.id)}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="text-[13.5px] font-medium truncate">{conv.title}</div>
                      <div className="text-[12px] text-[#8A8A8A] mt-0.5">
                        {conv.messageCount} messages · {conv.activeLanguage.toUpperCase()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleDeleteConversation(conv.id, e)}
                      aria-label={`Delete conversation ${conv.title}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[#8A8A8A] hover:text-[#EF4444] rounded transition-opacity"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        {/* Chat Canvas + Composer */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Active Voice Pipeline Banner (shown ONLY when voice is actively listening/speaking) */}
          {voice.phase !== 'idle' && (
            <div className="px-5 py-2.5 bg-[#1C1C1C] border-b border-[#383838] flex items-center justify-between gap-3 text-[13px] shrink-0">
              <div className="flex items-center gap-2.5">
                {voice.phase === 'listening' && (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] animate-pulse" />
                    <span className="text-[#EF4444] font-medium">Listening for speech...</span>
                  </>
                )}
                {voice.phase === 'transcribing' && (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#F97316]" />
                    <span className="text-[#F97316] font-medium">Transcribing speech...</span>
                  </>
                )}
                {voice.phase === 'synthesizing' && (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#F97316]" />
                    <span className="text-[#F97316] font-medium">Preparing voice response...</span>
                  </>
                )}
                {voice.phase === 'speaking' && (
                  <>
                    <Volume2 className="w-4 h-4 text-[#22C55E]" />
                    <span className="text-[#22C55E] font-medium">
                      Speaking ({currentLangMeta.nativeName})
                    </span>
                  </>
                )}
              </div>

              {(voice.phase === 'speaking' || voice.phase === 'synthesizing') && (
                <button
                  type="button"
                  onClick={voice.stopSpeaking}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[8px] bg-[#F97316]/15 hover:bg-[#F97316]/25 text-[#F97316] text-[12.5px] font-medium transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop Audio</span>
                </button>
              )}
            </div>
          )}

          {/* Error Banner */}
          {(chatError || voice.voiceError) && (
            <div
              role="alert"
              className="mx-auto w-full max-w-3xl px-4 sm:px-6 pt-4 shrink-0"
            >
              <div className="px-4 py-3 rounded-[12px] bg-[#EF4444]/10 border border-[#EF4444]/35 text-[13.5px] text-[#EF4444] flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
                  <span>{chatError || voice.voiceError}</span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss error"
                  onClick={() => {
                    setChatError(null);
                    voice.clearVoiceError();
                  }}
                  className="text-[#EF4444] hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Conversation Scroll Area */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
            <div className="max-w-3xl mx-auto space-y-6">
              {/* Gemini-Inspired Welcome Screen */}
              {messages.length === 0 && !isStreaming && (
                <div className="py-8 sm:py-14 space-y-10">
                  <div className="space-y-3 text-center">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#F97316]/20 to-[#F97316]/20 border border-[#F97316]/30 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                      <Sparkles className="w-6 h-6 text-[#F97316]" />
                    </div>
                    <h1 className="text-[28px] sm:text-[34px] font-semibold tracking-tight text-[#F5F5F5]">
                      How can I help you today?
                    </h1>
                    <p className="text-[15px] text-[#B3B3B3] max-w-xl mx-auto leading-relaxed">
                      Monitor websites, investigate incidents, analyze errors, and manage recovery operations.
                    </p>
                  </div>

                  {/* 4 Clean Spacious Suggestion Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {SUGGESTION_META.map((meta, idx) => {
                      const Icon = meta.icon;
                      const prompt = currentLangMeta.samplePrompts[idx] ?? DEFAULT_LANGUAGES[0].samplePrompts[idx];
                      return (
                        <button
                          key={meta.title}
                          type="button"
                          onClick={() => void executeStreamTurn({ text: prompt, inputMode: 'text' })}
                          className="group surface-card p-5 text-left hover:bg-[#313131] hover:border-[#383838] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316]"
                        >
                          <div className="flex items-center gap-2.5">
                            <Icon className="w-[18px] h-[18px] text-[#F97316] shrink-0" />
                            <span className="text-[15px] font-semibold text-[#F5F5F5] group-hover:text-white">
                              {meta.title}
                            </span>
                          </div>
                          <p className="mt-2 text-[13.5px] text-[#B3B3B3] leading-relaxed line-clamp-2">
                            {preferredLanguage === 'auto' || preferredLanguage === 'en' ? meta.hint : prompt}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Message Turns */}
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isSpeakingThis =
                  voice.speakingMessageId === msg.id &&
                  (voice.phase === 'speaking' || voice.phase === 'synthesizing');

                if (isUser) {
                  return (
                    <div key={msg.id} className="flex justify-end animate-page-enter">
                      <div className="max-w-[85%] sm:max-w-[78%] rounded-[18px] rounded-tr-[6px] bg-[#313131] border border-[#383838] px-4.5 py-3.5 text-[#F5F5F5] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-2">
                            {msg.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#1C1C1C] border border-[#383838] text-[12px] text-[#B3B3B3]"
                              >
                                <FileText className="w-3.5 h-3.5 text-[#F97316]" />
                                <span>{att.filename}</span>
                                <span className="font-mono text-[#8A8A8A]">({att.lineCount} lines)</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <p className="text-[14.5px] leading-[1.6] whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="flex items-start gap-3.5 animate-page-enter">
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#F97316]/20 to-[#F97316]/20 border border-[#F97316]/30 flex items-center justify-center shrink-0 mt-0.5">
                      <Sparkles className="w-4 h-4 text-[#F97316]" />
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[12.5px] text-[#8A8A8A]">
                        <span className="font-semibold text-[#D4D4D4]">Sentinel AI</span>
                        <span className="font-mono tabular-nums">
                          {new Date(msg.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      {msg.agentActivities &&
                        renderAgentActivityCollapsible(msg.agentActivities, msg.id, false)}

                      {msg.websiteReport && (
                        <WebsiteReportCard
                          report={msg.websiteReport}
                          compact
                          onOpenAutoRepair={() => {
                            setActiveNav('hawkeye');
                            onCloseDrawer?.();
                          }}
                          onOpenFixHistory={() => {
                            setActiveNav('fix-history');
                            onCloseDrawer?.();
                          }}
                          onInspectIncident={(incId) => {
                            navigateToIncident('hawkeye', incId);
                            onCloseDrawer?.();
                          }}
                        />
                      )}

                      <MarkdownMessage
                        content={msg.content}
                        onSelectIncident={(incId) => {
                          navigateToIncident('hawkeye', incId);
                          onCloseDrawer?.();
                        }}
                      />

                      {msg.pendingAction && renderPendingActionCard(msg, msg.pendingAction)}

                      {/* Subtle Assistant Message Actions */}
                      <div className="pt-2 flex flex-wrap items-center gap-1 text-[#B3B3B3]">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg)}
                          aria-label="Copy response"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] text-[12.5px] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void voice.speakText(msg.content, msg.language, msg.id)}
                          aria-label={isSpeakingThis ? 'Stop reading response' : 'Read response aloud'}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] text-[12.5px] transition-colors ${
                            isSpeakingThis
                              ? 'text-[#22C55E] bg-[#22C55E]/10'
                              : 'hover:text-[#F5F5F5] hover:bg-[#292929]'
                          }`}
                        >
                          {isSpeakingThis ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                          <span>{isSpeakingThis ? 'Stop' : 'Listen'}</span>
                        </button>

                        {msg.id === lastAssistantId && !isStreaming && (
                          <button
                            type="button"
                            onClick={() =>
                              void executeStreamTurn({ text: '', inputMode: 'text', regenerate: true })
                            }
                            aria-label="Regenerate response"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] text-[12.5px] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Live Streaming Assistant Response */}
              {isStreaming && (
                <div className="flex items-start gap-3.5">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#F97316]/25 to-[#F97316]/25 border border-[#F97316]/40 flex items-center justify-center shrink-0 mt-0.5">
                    <Loader2 className="w-4 h-4 text-[#F97316] animate-spin" />
                  </div>

                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="text-[12.5px] font-medium text-[#F97316]">
                      Sentinel AI is investigating...
                    </div>

                    {renderAgentActivityCollapsible(streamingActivities, 'streaming', true)}

                    {streamingUrlProgress.length > 0 && (
                      <div className="p-3.5 rounded-[12px] bg-[#1C1C1C] border border-[#383838] space-y-2">
                        <div className="text-[12.5px] font-medium text-[#F97316]">
                          Website Investigation Progress
                        </div>
                        {streamingUrlProgress.map((st, idx) => (
                          <div key={`${st.step}-${idx}`} className="flex items-start gap-2 text-[13px]">
                            {st.status === 'RUNNING' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316] shrink-0 mt-0.5" />
                            ) : st.status === 'COMPLETED' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-[#F97316] shrink-0 mt-0.5" />
                            )}
                            <span className="text-[#F5F5F5]">{st.message}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {streamingWebsiteReport && (
                      <WebsiteReportCard
                        report={streamingWebsiteReport}
                        compact
                        onOpenAutoRepair={() => {
                          setActiveNav('hawkeye');
                          onCloseDrawer?.();
                        }}
                        onOpenFixHistory={() => {
                          setActiveNav('fix-history');
                          onCloseDrawer?.();
                        }}
                        onInspectIncident={(incId) => {
                          navigateToIncident('hawkeye', incId);
                          onCloseDrawer?.();
                        }}
                      />
                    )}

                    {streamingContent ? (
                      <MarkdownMessage
                        content={streamingContent}
                        onSelectIncident={(incId) => {
                          navigateToIncident('hawkeye', incId);
                          onCloseDrawer?.();
                        }}
                      />
                    ) : (
                      <div className="inline-flex items-center gap-1.5 py-2" aria-label="Thinking">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#F97316] typing-dot" />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#F97316] typing-dot"
                          style={{ animationDelay: '150ms' }}
                        />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#F97316] typing-dot"
                          style={{ animationDelay: '300ms' }}
                        />
                      </div>
                    )}

                    {streamingPendingAction && (
                      <div className="text-[13px] text-[#F97316]">
                        Preparing authorization gate: {streamingPendingAction.label}...
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Gemini-Inspired Elevated Composer Bar */}
          <div className="px-4 sm:px-6 pb-4 sm:pb-6 pt-2 shrink-0">
            <div className="max-w-3xl mx-auto space-y-2.5">
              {pendingFile && (
                <div className="px-4 py-2.5 rounded-[12px] bg-[#292929] border border-[#F97316]/35 flex items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-[#F97316] shrink-0" />
                    <span className="text-[#F5F5F5] font-medium truncate">{pendingFile.filename}</span>
                    <span className="font-mono text-[12px] text-[#B3B3B3]">
                      ({Math.max(1, Math.round(pendingFile.sizeBytes / 1024))} KB · secrets redacted)
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove attached log file"
                    onClick={() => setPendingFile(null)}
                    className="text-[#B3B3B3] hover:text-white p-1"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="gemini-composer px-4 pt-3.5 pb-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".log,.txt,.json,.jsonl,.csv"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />

                <textarea
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (!isStreaming) {
                        void executeStreamTurn({ text: inputText, inputMode: 'text' });
                      }
                    }
                  }}
                  placeholder={
                    voice.phase === 'listening'
                      ? 'Listening... click microphone to stop & send.'
                      : 'Ask Sentinel AI or paste a website URL to investigate...'
                  }
                  aria-label="Message Sentinel AI"
                  className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#F5F5F5] placeholder:text-[#8A8A8A] focus:outline-none min-h-[28px] max-h-36 px-1"
                />

                <div className="mt-2.5 pt-2 border-t border-[#383838] flex items-center justify-between gap-2">
                  {/* Left Composer Tools: Attach, Voice, Language */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Upload error log file"
                      title="Attach Log File (.log, .txt, .json, .csv)"
                      className="p-2 rounded-full text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#383838]/70 disabled:opacity-45 transition-colors"
                    >
                      <Paperclip className="w-[18px] h-[18px]" />
                    </button>

                    <button
                      type="button"
                      disabled={isStreaming || voice.phase === 'transcribing'}
                      onClick={() => {
                        if (voice.phase === 'listening') {
                          voice.stopListening();
                        } else {
                          void voice.startListening();
                        }
                      }}
                      aria-label={voice.phase === 'listening' ? 'Stop listening' : 'Start voice input'}
                      title={voice.phase === 'listening' ? 'Stop Listening & Send' : 'Voice Input'}
                      className={`p-2 rounded-full transition-colors ${
                        voice.phase === 'listening'
                          ? 'bg-[#EF4444] text-white'
                          : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#383838]/70 disabled:opacity-45'
                      }`}
                    >
                      {voice.phase === 'listening' ? (
                        <MicOff className="w-[18px] h-[18px]" />
                      ) : (
                        <Mic className="w-[18px] h-[18px]" />
                      )}
                    </button>

                    <div className="relative flex items-center ml-1">
                      <Globe className="w-3.5 h-3.5 text-[#8A8A8A] absolute left-2.5 pointer-events-none" />
                      <select
                        aria-label="Select assistant language"
                        value={preferredLanguage}
                        onChange={(e) =>
                          void handleLanguageChange(e.target.value as SupportedLanguageCode)
                        }
                        className="pl-8 pr-2.5 h-8 text-[12.5px] bg-[#1C1C1C] text-[#D4D4D4] border border-[#383838] hover:border-[#383838] rounded-full focus:outline-none focus:border-[#F97316] transition-colors"
                      >
                        <option value="auto">Auto-Detect</option>
                        {languages.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.name} ({lang.nativeName})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Right: Connection hint + Send / Stop Button */}
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="hidden sm:inline text-[12px] text-[#8A8A8A]">
                      {sseStatus === 'CONNECTED' ? 'Connected' : 'Reconnecting'}
                    </span>

                    {isStreaming ? (
                      <button
                        type="button"
                        onClick={handleStopGenerating}
                        aria-label="Stop generating"
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#EF4444] hover:bg-[#EF4444] text-[#111111] transition-colors"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!inputText.trim() && !pendingFile}
                        aria-label="Send message"
                        className="btn-primary-tactile inline-flex items-center justify-center w-9 h-9 rounded-full disabled:opacity-35"
                      >
                        <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
