import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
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
  Send,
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

const DEFAULT_LANGUAGES: LanguageMetadata[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    bcp47: 'en-US',
    scriptName: 'Latin',
    samplePrompts: [
      'https://example.com',
      'Hawkeye, check the recovery status and explain the previous repair.',
      'Hawkeye, find the root cause of the latest critical error.',
      'What is the current website status?',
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
  const [historyOpen, setHistoryOpen] = useState(
    variant === 'page' && (typeof window === 'undefined' || window.innerWidth >= 768)
  );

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

  // Load supported language list + conversation history for current operating mode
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

  // Auto-scroll to latest streamed token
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
        if (variant === 'drawer') setHistoryOpen(false);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Failed to load conversation.');
      }
    },
    [actor, userRole, variant, voice]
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
        // Non-blocking preference sync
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
      const trimmedText = options.text.trim() || (attachmentToSend ? `Analyze uploaded log file: ${attachmentToSend.filename}` : '');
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
        // Optimistically remove last assistant turn for Regenerate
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
          attachment: attachmentToSend ? { filename: attachmentToSend.filename, content: attachmentToSend.content } : null,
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
                const idx = prev.findIndex((a) => a.id === evt.activity.id || (a.agent === evt.activity.agent && a.status === 'RUNNING'));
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

        // Auto-speak reply if user spoke via microphone or enabled Voice Mode
        if (finalAssistantMsg && !voice.muted && (options.inputMode === 'voice' || voice.voiceModeAutoSpeak)) {
          const msg = finalAssistantMsg as ChatMessage;
          void voice.speakText(msg.content, resolvedLangForSpeech, msg.id);
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setChatError(err instanceof Error ? err.message : 'Assistant request failed.');
        } else {
          // Reload canonical conversation state after manual Stop Generating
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
        const res = await sentinelApi.rollbackFix(action.repairId, `Authorized rollback via Sentinel AI by ${actor}`);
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

  const renderAgentActivityBar = (acts: ChatAgentActivity[]) => {
    if (!acts || acts.length === 0) return null;
    return (
      <div className="mb-2.5 space-y-1.5" aria-label="Backend agent activity">
        <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
          Agent Execution Activity
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {acts.map((act) => (
            <div
              key={act.id}
              className={`flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs ${
                act.status === 'COMPLETED'
                  ? 'bg-emerald-950/30 border-emerald-500/25 text-emerald-200'
                  : act.status === 'AWAITING_APPROVAL'
                    ? 'bg-amber-950/35 border-amber-500/35 text-amber-200'
                    : act.status === 'FAILED'
                      ? 'bg-red-950/35 border-red-500/35 text-red-200'
                      : 'bg-sky-950/35 border-sky-500/30 text-sky-200'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {act.status === 'RUNNING' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 mt-0.5 text-sky-400" />
                ) : act.status === 'COMPLETED' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                ) : act.status === 'AWAITING_APPROVAL' ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                )}
                <div className="min-w-0">
                  <span className="font-semibold">{act.label}</span>
                  <span className="text-slate-400 mx-1.5">–</span>
                  <span className="text-slate-200">{act.summary}</span>
                </div>
              </div>
              {typeof act.durationMs === 'number' && (
                <span className="font-mono text-[10px] text-slate-400 shrink-0">{act.durationMs}ms</span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderPendingActionCard = (msg: ChatMessage, action: ChatPendingAction) => (
    <div className="mt-3 p-3 rounded-lg border border-amber-500/40 bg-amber-950/25">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <ShieldCheck className="w-4 h-4" />
            <span>Human Authorization Required</span>
            {action.requiresAdmin && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                ADMIN ONLY
              </span>
            )}
          </div>
          <p className="text-xs text-slate-300">{action.description}</p>
        </div>
      </div>

      {action.executed ? (
        <div className="mt-2.5 flex items-center gap-2 text-xs text-emerald-300 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{action.executionNote || 'Authorized action executed.'}</span>
        </div>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={executingActionId === msg.id}
            onClick={() => void handleExecuteAuthorizedAction(msg, action)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-50 transition-colors"
          >
            {executingActionId === msg.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            {action.label}
          </button>
          <button
            type="button"
            onClick={() => {
              navigateToIncident('hawkeye', action.incidentId);
              onCloseDrawer?.();
            }}
            className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 transition-colors"
          >
            Open in HAWKEYE
          </button>
        </div>
      )}
    </div>
  );

  const containerHeightClass =
    variant === 'page'
      ? 'h-[calc(100vh-7.5rem)] min-h-[600px]'
      : 'h-full';

  return (
    <div
      className={`flex flex-col bg-[#0B1222] border border-slate-800/90 rounded-xl overflow-hidden ${containerHeightClass}`}
      data-testid="sentinel-ai-assistant"
    >
      {/* Top Header Bar */}
      <div className="px-3.5 py-2.5 bg-[#0D1628] border-b border-slate-800 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {variant === 'drawer' ? 'SENTINEL AI' : 'SENTINEL AI – Intelligent Operations Assistant'}
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                <span className="font-mono text-sky-400">{currentLangMeta.nativeName}</span>
                <span aria-hidden="true">·</span>
                <span>7 Agents</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  data-testid="chat-hawkeye-status"
                  onClick={() => {
                    setActiveNav('hawkeye');
                    onCloseDrawer?.();
                  }}
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                    hawkeyeStatus?.enabled === false
                      ? 'bg-amber-950/50 border-amber-500/40 text-amber-300 hover:bg-amber-950'
                      : 'bg-emerald-950/40 border-emerald-500/35 text-emerald-300 hover:bg-emerald-950'
                  }`}
                >
                  HAWKEYE {hawkeyeStatus?.enabled === false ? 'OFF' : 'ON'}
                </button>
                {activeConversation?.activeWebsiteUrl && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-emerald-300 truncate max-w-[160px]" title={activeConversation.activeWebsiteUrl}>
                      {activeConversation.activeWebsiteUrl}
                    </span>
                  </>
                )}
                {activeConversation?.activeIncidentId && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-amber-300 truncate">{activeConversation.activeIncidentId}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {variant === 'drawer' && onToggleExpand && (
              <button
                type="button"
                onClick={onToggleExpand}
                aria-label={expanded ? 'Compact chat drawer' : 'Expand chat drawer'}
                title={expanded ? 'Compact Width' : 'Expand Width'}
                className="p-1.5 rounded-md bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white transition-colors"
              >
                {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}

            {variant === 'drawer' && onOpenFullPage && (
              <button
                type="button"
                onClick={onOpenFullPage}
                className="inline-flex items-center px-2 py-1.5 rounded-md text-xs font-medium text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 transition-colors whitespace-nowrap"
              >
                Full View
              </button>
            )}

            {variant === 'drawer' && onCloseDrawer && (
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Close Sentinel AI assistant"
                className="p-1.5 rounded-md bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Toolbar Row: Language Selector, History, New Chat, Clear */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex items-center">
            <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2 pointer-events-none" />
            <select
              aria-label="Select assistant language"
              value={preferredLanguage}
              onChange={(e) => void handleLanguageChange(e.target.value as SupportedLanguageCode)}
              className="pl-7 pr-2 py-1 text-xs bg-[#090F1D] text-slate-200 border border-slate-700 rounded-md focus:outline-none focus:border-sky-500"
            >
              <option value="auto">Auto-Detect</option>
              {languages.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-label="Toggle conversation history"
              title="Conversation History"
              className={`p-1.5 rounded-md border transition-colors ${
                historyOpen
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                  : 'bg-slate-800/60 border-slate-700/80 text-slate-300 hover:text-white'
              }`}
            >
              <History className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => void handleNewChat()}
              aria-label="New chat"
              title="New Chat"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>

            <button
              type="button"
              onClick={() => void handleClearConversation()}
              aria-label="Clear conversation"
              title="Clear Conversation"
              className="p-1.5 rounded-md bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white transition-colors"
            >
              <Eraser className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Split Body (Responsive History Sidebar + Chat Stream) */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {historyOpen && (
          <aside
            aria-label="Conversation history"
            className="absolute inset-y-0 left-0 z-20 md:static w-64 max-w-[82%] shrink-0 bg-[#080E1C] border-r border-slate-800 flex flex-col min-h-0 shadow-2xl md:shadow-none"
          >
            <div className="px-3 py-2.5 border-b border-slate-800/80 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Conversations ({conversations.length})</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-slate-500">{operatingMode}</span>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Close conversation history"
                  className="md:hidden p-0.5 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {conversations.map((conv) => {
                const isSelected = conv.id === activeConversation?.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-start justify-between gap-1.5 p-2 rounded-lg border transition-colors ${
                      isSelected
                        ? 'bg-sky-500/15 border-sky-500/35 text-slate-100'
                        : 'bg-transparent border-transparent hover:bg-slate-800/50 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectConversation(conv.id)}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="text-xs font-medium truncate">{conv.title}</div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {conv.messageCount} msg · {conv.activeLanguage.toUpperCase()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleDeleteConversation(conv.id, e)}
                      aria-label={`Delete conversation ${conv.title}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-500 hover:text-red-400 rounded transition-opacity"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        {/* Messages & Controls Column */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Voice Status & Mode Bar */}
          <div className="px-4 py-2 bg-[#090F1D]/90 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => voice.setVoiceModeAutoSpeak((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                  voice.voiceModeAutoSpeak
                    ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                    : 'bg-slate-900 border-slate-700/80 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Headphones className="w-3.5 h-3.5" />
                <span>Voice Mode: {voice.voiceModeAutoSpeak ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={voice.toggleMute}
                aria-label={voice.muted ? 'Unmute voice audio' : 'Mute voice audio'}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border transition-colors ${
                  voice.muted
                    ? 'bg-red-950/40 border-red-500/40 text-red-300'
                    : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:text-white'
                }`}
              >
                {voice.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{voice.muted ? 'Muted' : 'Audio On'}</span>
              </button>

              {(voice.phase === 'speaking' || voice.phase === 'synthesizing') && (
                <button
                  type="button"
                  onClick={voice.stopSpeaking}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-medium transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Interrupt Speech</span>
                </button>
              )}
            </div>

            {/* Live Voice Pipeline Indicator */}
            <div className="flex items-center gap-2 font-mono text-[11px]">
              {voice.phase === 'listening' && (
                <span className="inline-flex items-center gap-2 text-red-400">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  <span>LISTENING</span>
                  <span className="inline-flex items-end gap-0.5 h-3">
                    {[0.4, 0.7, 1, 0.6].map((mult, idx) => (
                      <span
                        key={idx}
                        className="w-1 bg-red-400 rounded-full transition-all"
                        style={{ height: `${Math.max(3, Math.round((voice.audioLevel || 25) * mult * 0.12))}px` }}
                      />
                    ))}
                  </span>
                </span>
              )}
              {voice.phase === 'transcribing' && (
                <span className="inline-flex items-center gap-1.5 text-sky-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>TRANSCRIBING SPEECH...</span>
                </span>
              )}
              {voice.phase === 'synthesizing' && (
                <span className="inline-flex items-center gap-1.5 text-sky-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>GENERATING VOICE...</span>
                </span>
              )}
              {voice.phase === 'speaking' && (
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                  <span>SPEAKING ({activeLanguage.toUpperCase()})</span>
                </span>
              )}
              {voice.phase === 'idle' && (
                <span className="text-slate-500">EN · தமிழ் · हिन्दी · తెలుగు · ಕನ್ನಡ · മലയാളം</span>
              )}
            </div>
          </div>

          {/* Real Error Notification Banner (Chat or Voice) */}
          {(chatError || voice.voiceError) && (
            <div
              role="alert"
              className="mx-4 mt-3 px-3.5 py-2.5 rounded-lg bg-red-950/60 border border-red-500/40 text-xs text-red-200 flex items-start justify-between gap-2 shrink-0"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{chatError || voice.voiceError}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => {
                  setChatError(null);
                  voice.clearVoiceError();
                }}
                className="text-red-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Conversation Messages Scroll Area */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {messages.length === 0 && !isStreaming && (
              <div className="max-w-2xl mx-auto py-6 space-y-5">
                <div className="space-y-2 text-center">
                  <div className="w-11 h-11 mx-auto rounded-xl bg-sky-500/15 border border-sky-500/35 flex items-center justify-center">
                    <Bot className="w-6 h-6 text-sky-400" />
                  </div>
                  <h3 className="text-lg font-semibold text-white">
                    SENTINEL AI – Intelligent Operations Assistant
                  </h3>
                  <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
                    Paste any website URL (e.g. <span className="font-mono text-sky-300">https://example.com</span>) for live DNS, SSL/TLS, HTTP, crash, malware, and spam analysis — or ask in English, தமிழ், हिन्दी, తెలుగు, ಕನ್ನಡ, or മലയാളം by text or voice.
                    Connected live to all 7 Project Sentinel AI agents, including unified HAWKEYE.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {currentLangMeta.samplePrompts.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => void executeStreamTurn({ text: prompt, inputMode: 'text' })}
                      className="p-3 rounded-lg bg-[#0F172A] hover:bg-slate-800/80 border border-slate-800 hover:border-sky-500/40 text-left text-xs text-slate-200 transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isSpeakingThis =
                voice.speakingMessageId === msg.id && (voice.phase === 'speaking' || voice.phase === 'synthesizing');

              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 border ${
                      isUser
                        ? 'bg-sky-600/20 border-sky-500/35 text-slate-100'
                        : 'bg-[#0F172A] border-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-1.5 text-[11px] text-slate-400">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-300">
                          {isUser ? 'You' : 'SENTINEL AI'}
                        </span>
                        <span className="font-mono uppercase text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-sky-300">
                          {msg.language}
                          {msg.isMixedLanguage ? '+MIX' : ''}
                        </span>
                        {msg.inputMode === 'voice' && (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-mono text-[10px]">
                            <Mic className="w-3 h-3" /> VOICE
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px]">
                        {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    {/* Uploaded Log Attachment Chips */}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {msg.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-300"
                          >
                            <FileText className="w-3.5 h-3.5 text-sky-400" />
                            <span>{att.filename}</span>
                            <span className="font-mono text-slate-500">({att.lineCount} lines)</span>
                            {att.redactedCount > 0 && (
                              <span className="font-mono text-emerald-400">{att.redactedCount} redacted</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Real Backend Agent Activity */}
                    {!isUser && msg.agentActivities && renderAgentActivityBar(msg.agentActivities)}

                    {/* Structured Real-Time Website Investigation Report Card */}
                    {!isUser && msg.websiteReport && (
                      <WebsiteReportCard
                        report={msg.websiteReport}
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

                    {/* Message Body */}
                    {isUser ? (
                      <p className="text-sm text-slate-100 whitespace-pre-wrap break-words">{msg.content}</p>
                    ) : (
                      <MarkdownMessage
                        content={msg.content}
                        onSelectIncident={(incId) => {
                          navigateToIncident('hawkeye', incId);
                          onCloseDrawer?.();
                        }}
                      />
                    )}

                    {/* Inline Human-Authorized Infrastructure Action Card */}
                    {!isUser && msg.pendingAction && renderPendingActionCard(msg, msg.pendingAction)}

                    {/* Assistant Action Bar: Copy, TTS Speak, Regenerate */}
                    {!isUser && (
                      <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            aria-label="Copy response"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                          >
                            {copiedMsgId === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void voice.speakText(msg.content, msg.language, msg.id)}
                            aria-label={isSpeakingThis ? 'Stop reading response' : 'Read response aloud'}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
                              isSpeakingThis
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'text-slate-400 hover:text-white hover:bg-slate-800'
                            }`}
                          >
                            {isSpeakingThis ? (
                              <Square className="w-3 h-3 fill-current" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                            <span>{isSpeakingThis ? 'Stop Audio' : 'Listen'}</span>
                          </button>

                          {msg.id === lastAssistantId && !isStreaming && (
                            <button
                              type="button"
                              onClick={() =>
                                void executeStreamTurn({ text: '', inputMode: 'text', regenerate: true })
                              }
                              aria-label="Regenerate response"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Regenerate</span>
                            </button>
                          )}
                        </div>

                        {msg.modelUsed && (
                          <span className="font-mono text-[10px] text-slate-500">{msg.modelUsed}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Live Streaming Assistant Turn */}
            {isStreaming && (
              <div className="flex justify-start">
                <div className="max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 border bg-[#0F172A] border-sky-500/40 text-slate-200">
                  <div className="flex items-center gap-2 mb-2 text-[11px] text-sky-400 font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>SENTINEL AI is coordinating backend agents...</span>
                  </div>

                  {renderAgentActivityBar(streamingActivities)}

                  {streamingUrlProgress.length > 0 && (
                    <div className="mb-2.5 p-2.5 rounded-lg bg-[#090F1D] border border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-mono uppercase tracking-wider text-sky-400">
                        Live Website Investigation Progress
                      </div>
                      {streamingUrlProgress.map((st, idx) => (
                        <div key={`${st.step}-${idx}`} className="flex items-start gap-2 text-xs">
                          {st.status === 'RUNNING' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0 mt-0.5" />
                          ) : st.status === 'COMPLETED' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          ) : st.status === 'WARNING' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                          )}
                          <span className="text-slate-200">{st.message}</span>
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
                    <div className="relative">
                      <MarkdownMessage
                        content={streamingContent}
                        onSelectIncident={(incId) => {
                          navigateToIncident('hawkeye', incId);
                          onCloseDrawer?.();
                        }}
                      />
                      <span className="inline-block w-2 h-4 bg-sky-400 animate-pulse ml-1 align-middle" />
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400">
                      Gathering verified monitoring, incident, and telemetry evidence...
                    </div>
                  )}

                  {streamingPendingAction && (
                    <div className="mt-2 text-xs text-amber-300 font-mono">
                      Preparing human authorization gate: {streamingPendingAction.label}...
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Pending Log Attachment Preview */}
          {pendingFile && (
            <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-[#0D1628] border border-sky-500/35 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-slate-200 font-medium truncate">{pendingFile.filename}</span>
                <span className="font-mono text-[11px] text-slate-400">
                  ({Math.max(1, Math.round(pendingFile.sizeBytes / 1024))} KB · secrets auto-redacted)
                </span>
              </div>
              <button
                type="button"
                aria-label="Remove attached log file"
                onClick={() => setPendingFile(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Composer Form */}
          <form
            onSubmit={handleSubmit}
            className="p-3 bg-[#0D1628] border-t border-slate-800 shrink-0"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".log,.txt,.json,.jsonl,.csv"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <div className="flex items-end gap-2">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload error log file"
                title="Upload Error Log (.log, .txt, .json, .csv)"
                className="p-2.5 rounded-lg bg-[#090F1D] hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-sky-300 disabled:opacity-50 transition-colors shrink-0"
              >
                <Paperclip className="w-4 h-4" />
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
                title={voice.phase === 'listening' ? 'Stop Listening & Send' : 'Speak in any supported language'}
                className={`p-2.5 rounded-lg border transition-colors shrink-0 ${
                  voice.phase === 'listening'
                    ? 'bg-red-600 hover:bg-red-500 border-red-400 text-white animate-pulse'
                    : 'bg-[#090F1D] hover:bg-slate-800 border-slate-700 text-slate-300 hover:text-sky-300 disabled:opacity-50'
                }`}
              >
                {voice.phase === 'listening' ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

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
                    : `Paste a website URL to inspect or ask SENTINEL AI (${currentLangMeta.nativeName})...`
                }
                aria-label="Message SENTINEL AI"
                className="flex-1 resize-none bg-[#090F1D] border border-slate-700 focus:border-sky-500 rounded-lg px-3.5 py-2.5 text-sm leading-snug text-slate-100 placeholder:text-slate-500 focus:outline-none min-h-[42px] max-h-32"
              />

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopGenerating}
                  aria-label="Stop generating"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputText.trim() && !pendingFile}
                  aria-label="Send message"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-semibold transition-colors shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
