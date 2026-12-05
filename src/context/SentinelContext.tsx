import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider, testFirestoreConnection } from '../firebase';
import { syncUserProfileToFirestore } from '../lib/firestoreSync';
import { sentinelApi, setApiClientContext, type SentinelSettingsDto } from '../lib/api';
import {
  ACTIVE_AGENT_NAMES,
  type HawkeyeStatusSnapshot,
  type LearningAgentDashboardSnapshot,
  type OperatingMode,
  type RealTimePredictionSnapshot,
  type SentinelStreamEvent,
} from '../shared/types';

export type NavSection =
  | 'dashboard'
  | 'sentinel-ai'
  | 'application-debugger'
  | 'live-monitoring'
  | 'error-logs'
  | 'hawkeye'
  | 'learning-agent'
  | 'fix-history'
  | 'integrations'
  | 'settings';

export interface CriticalNotification {
  id: string;
  incidentId: string;
  title: string;
  message: string;
  service: string;
  timestamp: string;
  read: boolean;
}

export interface ActiveAgentIndicator {
  incidentId: string;
  agent: string;
  status: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  responsibility?: string;
  outputSummary?: string;
  error?: string;
}

interface SentinelContextValue {
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string | null) => void;
  navigateToIncident: (nav: NavSection, incidentId: string) => void;
  operatingMode: OperatingMode;
  setOperatingMode: (mode: OperatingMode) => Promise<void>;
  settings: SentinelSettingsDto | null;
  refreshSettings: () => Promise<void>;
  sseStatus: 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';
  streamEvents: SentinelStreamEvent[];
  activeAgents: ActiveAgentIndicator[];
  notifications: CriticalNotification[];
  dismissNotification: (id: string) => void;
  clearNotifications: () => void;
  dataRevision: number;
  bumpRevision: () => void;
  // HAWKEYE Unified Agent state
  hawkeyeStatus: HawkeyeStatusSnapshot | null;
  refreshHawkeyeStatus: () => Promise<void>;
  toggleHawkeyeEnabled: (enabled: boolean, cancelActive?: boolean) => Promise<void>;
  // LEARNING AGENT – Adaptive Intelligence Engine state
  learningDashboard: LearningAgentDashboardSnapshot | null;
  refreshLearningDashboard: () => Promise<void>;
  toggleLearningAgentEnabled: (enabled: boolean) => Promise<void>;
  // Real-Time Error Predictions (connected across Web, Android, HAWKEYE & Learning Agent)
  realTimePredictions: RealTimePredictionSnapshot | null;
  refreshRealTimePredictions: () => Promise<void>;
  // Auth & RBAC
  user: User | null;
  authReady: boolean;
  userRole: 'admin' | 'engineer' | 'viewer';
  setDemoRole: (role: 'admin' | 'engineer' | 'viewer') => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  firestoreConnected: boolean;
  geminiConfigured: boolean;
  apiBaseUrl: string;
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  showToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const SentinelContext = createContext<SentinelContextValue | null>(null);

export const SentinelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [operatingMode, setOperatingModeState] = useState<OperatingMode>('DEMO');
  const [settings, setSettings] = useState<SentinelSettingsDto | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState(window.location.origin);
  const [sseStatus, setSseStatus] = useState<'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED'>('RECONNECTING');
  const [streamEvents, setStreamEvents] = useState<SentinelStreamEvent[]>([]);
  const [activeAgents, setActiveAgents] = useState<ActiveAgentIndicator[]>([]);
  const [notifications, setNotifications] = useState<CriticalNotification[]>([]);
  const [dataRevision, setDataRevision] = useState(0);
  const [hawkeyeStatus, setHawkeyeStatus] = useState<HawkeyeStatusSnapshot | null>(null);
  const [learningDashboard, setLearningDashboard] =
    useState<LearningAgentDashboardSnapshot | null>(null);
  const [realTimePredictions, setRealTimePredictions] =
    useState<RealTimePredictionSnapshot | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [demoRole, setDemoRoleState] = useState<'admin' | 'engineer' | 'viewer'>('admin');
  const [firestoreConnected, setFirestoreConnected] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const bumpRevision = useCallback(() => {
    setDataRevision((n) => n + 1);
  }, []);

  const userRole: 'admin' | 'engineer' | 'viewer' = user
    ? user.emailVerified && user.email?.toLowerCase() === 'bluetech494@gmail.com'
      ? 'admin'
      : 'engineer'
    : operatingMode === 'DEMO'
      ? demoRole
      : 'viewer';

  useEffect(() => {
    setApiClientContext({
      demoRole,
      actorLabel: user?.email ?? `demo-${demoRole}@sentinel`,
    });
  }, [demoRole, user]);

  // Firebase Auth & Firestore connectivity startup check
  useEffect(() => {
    testFirestoreConnection().then((res) => setFirestoreConnected(res.connected));
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        syncUserProfileToFirestore().catch(() => undefined);
      }
    });
    return unsub;
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const res = await sentinelApi.getSettings();
      setSettings(res.settings);
      setOperatingModeState(res.settings.operatingMode);
      setGeminiConfigured(res.geminiConfigured);
      setApiBaseUrl(res.apiBaseUrl);
    } catch {
      // Ignore transient startup fetch errors
    }
  }, []);

  const refreshHawkeyeStatus = useCallback(async () => {
    try {
      const res = await sentinelApi.getHawkeyeStatus(operatingMode);
      setHawkeyeStatus(res.status);
    } catch {
      // Ignore transient startup errors
    }
  }, [operatingMode]);

  const toggleHawkeyeEnabled = useCallback(
    async (enabled: boolean, cancelActive = true) => {
      try {
        const res = await sentinelApi.toggleHawkeye(enabled, operatingMode, cancelActive);
        setHawkeyeStatus(res.status);
        bumpRevision();
        showToast(
          enabled ? 'success' : 'info',
          enabled
            ? 'HAWKEYE enabled — automated RCA, AI Debugging & Auto-Repair active.'
            : 'HAWKEYE disabled — automated investigations and repairs paused.'
        );
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Failed to update HAWKEYE status.');
      }
    },
    [operatingMode, bumpRevision, showToast]
  );

  const refreshLearningDashboard = useCallback(async () => {
    try {
      const res = await sentinelApi.getLearningDashboard(operatingMode);
      setLearningDashboard(res.dashboard);
    } catch {
      // Ignore transient startup errors
    }
  }, [operatingMode]);

  const toggleLearningAgentEnabled = useCallback(
    async (enabled: boolean) => {
      try {
        const res = await sentinelApi.toggleLearningAgent(enabled, operatingMode);
        setLearningDashboard(res.dashboard);
        bumpRevision();
        showToast(
          enabled ? 'success' : 'info',
          enabled
            ? 'LEARNING AGENT enabled — adaptive incident memory & historical recommendations active.'
            : 'LEARNING AGENT disabled — historical SQLite records preserved; HAWKEYE operating on live diagnostics.'
        );
      } catch (err) {
        showToast(
          'error',
          err instanceof Error ? err.message : 'Failed to update Learning Agent state.'
        );
      }
    },
    [operatingMode, bumpRevision, showToast]
  );

  const refreshRealTimePredictions = useCallback(async () => {
    try {
      const res = await sentinelApi.getRealTimePredictions(operatingMode);
      setRealTimePredictions(res.predictions);
    } catch {
      // Ignore transient startup errors
    }
  }, [operatingMode]);

  useEffect(() => {
    refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    refreshHawkeyeStatus();
    refreshLearningDashboard();
    refreshRealTimePredictions();
  }, [refreshHawkeyeStatus, refreshLearningDashboard, refreshRealTimePredictions, dataRevision]);

  const setOperatingMode = useCallback(
    async (mode: OperatingMode) => {
      setOperatingModeState(mode);
      try {
        const res = await sentinelApi.updateSettings({ operatingMode: mode });
        setSettings(res.settings);
        setSelectedIncidentId(null);
        bumpRevision();
        showToast('info', mode === 'DEMO' ? 'Switched to DEMO MODE (sample dataset active)' : 'Switched to LIVE MODE (real sources only)');
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Failed to switch operating mode');
      }
    },
    [bumpRevision, showToast]
  );

  // Real-time SSE connection with automatic exponential-backoff reconnect + polling fallback
  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let fallbackPoll: number | null = null;
    let retryAttempt = 0;
    let disposed = false;

    const handleEvent = (rawEvent: MessageEvent) => {
      try {
        const parsed = JSON.parse(rawEvent.data) as SentinelStreamEvent;
        if (!parsed || !parsed.type) return;
        setStreamEvents((prev) => [parsed, ...prev].slice(0, 60));

        if (parsed.type === 'agent_status') {
          const p = parsed.payload as Record<string, unknown>;
          const agentName = String(p.agent ?? '');
          if ((ACTIVE_AGENT_NAMES as readonly string[]).includes(agentName)) {
            const nextEntry: ActiveAgentIndicator = {
              incidentId: String(p.incidentId ?? ''),
              agent: agentName,
              status: String(p.status ?? ''),
              startedAt: String(p.startedAt ?? parsed.timestamp),
              completedAt: p.completedAt ? String(p.completedAt) : undefined,
              durationMs: typeof p.durationMs === 'number' ? p.durationMs : undefined,
              responsibility: p.responsibility ? String(p.responsibility) : undefined,
              outputSummary: p.outputSummary ? String(p.outputSummary) : undefined,
              error: p.error ? String(p.error) : undefined,
            };
            setActiveAgents((prev) => {
              const filtered = prev.filter(
                (a) => !(a.incidentId === nextEntry.incidentId && a.agent === nextEntry.agent)
              );
              return [nextEntry, ...filtered].slice(0, 20);
            });
          }
        }

        if (parsed.type === 'critical_alert') {
          const p = parsed.payload as Record<string, unknown>;
          const alert: CriticalNotification = {
            id: parsed.id,
            incidentId: String(p.incidentId ?? ''),
            title: String(p.title ?? 'Critical Incident Detected'),
            message: String(p.message ?? ''),
            service: String(p.service ?? 'Backend'),
            timestamp: parsed.timestamp,
            read: false,
          };
          setNotifications((prev) => [alert, ...prev].slice(0, 20));
          showToast('error', `CRITICAL: ${alert.title}`);
        }

        if (parsed.type === 'website_health_alert') {
          const p = parsed.payload as Record<string, unknown>;
          const alert: CriticalNotification = {
            id: parsed.id,
            incidentId: String(p.incidentId ?? ''),
            title: String(p.title ?? 'Website Health Alert'),
            message: String(p.message ?? ''),
            service: String(p.hostname ?? 'Website'),
            timestamp: parsed.timestamp,
            read: false,
          };
          setNotifications((prev) => [alert, ...prev].slice(0, 20));
          showToast('error', `WEBSITE ALERT: ${alert.title}`);
        }

        if (
          parsed.type === 'log_ingested' ||
          parsed.type === 'incident_created' ||
          parsed.type === 'incident_updated' ||
          parsed.type === 'repair_updated' ||
          parsed.type === 'integration_updated' ||
          parsed.type === 'monitoring_status' ||
          parsed.type === 'website_scan_completed' ||
          parsed.type === 'website_health_alert' ||
          parsed.type === 'hawkeye_state_updated' ||
          parsed.type === 'hawkeye_execution_progress' ||
          parsed.type === 'learning_agent_updated' ||
          parsed.type === 'debugger_analysis_completed' ||
          parsed.type === 'error_prediction_updated'
        ) {
          bumpRevision();
        }
      } catch {
        // Ignore malformed SSE payload
      }
    };

    const eventTypes = [
      'log_ingested',
      'incident_created',
      'incident_updated',
      'agent_status',
      'repair_updated',
      'integration_updated',
      'critical_alert',
      'monitoring_status',
      'website_scan_started',
      'website_scan_progress',
      'website_scan_completed',
      'website_health_alert',
      'hawkeye_state_updated',
      'hawkeye_execution_progress',
      'learning_agent_updated',
      'debugger_analysis_started',
      'debugger_analysis_progress',
      'debugger_analysis_completed',
      'error_prediction_updated',
    ];

    const connect = () => {
      if (disposed) return;
      setSseStatus(retryAttempt === 0 ? 'RECONNECTING' : 'RECONNECTING');
      es = new EventSource('/api/stream');

      es.addEventListener('connected', () => {
        retryAttempt = 0;
        setSseStatus('CONNECTED');
        if (fallbackPoll) {
          window.clearInterval(fallbackPoll);
          fallbackPoll = null;
        }
      });

      for (const type of eventTypes) {
        es.addEventListener(type, handleEvent as EventListener);
      }

      es.onerror = () => {
        es?.close();
        es = null;
        if (disposed) return;
        setSseStatus('DISCONNECTED');
        // Activate polling fallback while SSE reconnects
        if (!fallbackPoll) {
          fallbackPoll = window.setInterval(() => {
            bumpRevision();
          }, 15_000);
        }
        const delayMs = Math.min(15_000, 1500 * Math.pow(1.6, retryAttempt));
        retryAttempt += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      es?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (fallbackPoll) window.clearInterval(fallbackPoll);
    };
  }, [bumpRevision, showToast]);

  const navigateToIncident = useCallback((nav: NavSection, incidentId: string) => {
    setSelectedIncidentId(incidentId);
    setActiveNav(nav);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      await syncUserProfileToFirestore();
      showToast('success', 'Signed in with Google Firebase Authentication.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }, [showToast]);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      showToast('info', 'Signed out of Firebase Authentication.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }, [showToast]);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  return (
    <SentinelContext.Provider
      value={{
        activeNav,
        setActiveNav,
        selectedIncidentId,
        setSelectedIncidentId,
        navigateToIncident,
        operatingMode,
        setOperatingMode,
        settings,
        refreshSettings,
        sseStatus,
        streamEvents,
        activeAgents,
        notifications,
        dismissNotification,
        clearNotifications,
        dataRevision,
        bumpRevision,
        hawkeyeStatus,
        refreshHawkeyeStatus,
        toggleHawkeyeEnabled,
        learningDashboard,
        refreshLearningDashboard,
        toggleLearningAgentEnabled,
        realTimePredictions,
        refreshRealTimePredictions,
        user,
        authReady,
        userRole,
        setDemoRole: setDemoRoleState,
        signInWithGoogle,
        signOutUser,
        firestoreConnected,
        geminiConfigured,
        apiBaseUrl,
        toast,
        showToast,
      }}
    >
      {children}
    </SentinelContext.Provider>
  );
};

export function useSentinel(): SentinelContextValue {
  const ctx = useContext(SentinelContext);
  if (!ctx) {
    throw new Error('useSentinel must be used within SentinelProvider');
  }
  return ctx;
}
