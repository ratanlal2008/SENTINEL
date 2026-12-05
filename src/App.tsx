import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  LogIn,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { SentinelProvider, useSentinel } from './context/SentinelContext';
import { NAV_ITEMS, Sidebar } from './components/Sidebar';
import { SentinelLogo } from './components/SentinelLogo';
import { DashboardView } from './views/DashboardView';
import { ApplicationDebuggerView } from './views/ApplicationDebuggerView';
import { LiveMonitoringView } from './views/LiveMonitoringView';
import { ErrorLogsView } from './views/ErrorLogsView';
import { HawkeyeView } from './views/HawkeyeView';
import { LearningAgentView } from './views/LearningAgentView';
import { FixHistoryView } from './views/FixHistoryView';
import { IntegrationsView } from './views/IntegrationsView';
import { SettingsView } from './views/SettingsView';
import { SentinelAssistant } from './components/chat/SentinelAssistant';

const SentinelShell: React.FC = () => {
  const {
    activeNav,
    setActiveNav,
    operatingMode,
    setOperatingMode,
    user,
    userRole,
    signInWithGoogle,
    signOutUser,
    toast,
  } = useSentinel();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantExpanded, setAssistantExpanded] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const currentNavMeta = NAV_ITEMS.find((item) => item.id === activeNav) ?? NAV_ITEMS[0];

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    if (accountMenuOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [accountMenuOpen]);

  return (
    <div className="min-h-screen bg-[#111111] text-[#F5F5F5] flex">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Clean Minimal Graphite Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#1C1C1C]/95 backdrop-blur-md border-b border-[#383838] px-4 sm:px-7 lg:px-8 flex items-center justify-between gap-4">
          {/* Left: Mobile Drawer Toggle + SENTINEL Brand & Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 rounded-[10px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('dashboard')}
              className="lg:hidden inline-flex items-center gap-2 shrink-0"
              aria-label="SENTINEL Dashboard"
            >
              <SentinelLogo variant="mark" size={26} />
              <span className="text-[13.5px] font-bold tracking-[0.09em] text-[#F5F5F5]">
                SENTINEL
              </span>
            </button>

            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-2 text-[14px] min-w-0">
              <span className="hidden lg:inline text-[12px] font-bold tracking-[0.09em] text-[#B3B3B3]">
                SENTINEL
              </span>
              <ChevronRight className="hidden lg:inline w-3.5 h-3.5 text-[#8A8A8A] shrink-0" />
              <span className="text-[#8A8A8A] truncate">{currentNavMeta.breadcrumbGroup}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A] shrink-0" />
              <span className="font-semibold text-[#F5F5F5] truncate">{currentNavMeta.label}</span>
            </nav>
          </div>

          {/* Right: Operating Mode Switch + Account Menu */}
          <div className="flex items-center gap-3 shrink-0">
            <div
              className="control-segment inline-flex items-center p-1 rounded-[10px]"
              role="group"
              aria-label="Operating Mode"
            >
              <button
                type="button"
                onClick={() => void setOperatingMode('DEMO')}
                className={`px-3 h-7 text-[12.5px] font-medium rounded-[7px] transition-colors whitespace-nowrap ${
                  operatingMode === 'DEMO'
                    ? 'bg-[#292929] text-[#F97316] border border-[#383838]'
                    : 'text-[#B3B3B3] hover:text-[#F5F5F5]'
                }`}
              >
                Demo
              </button>
              <button
                type="button"
                onClick={() => void setOperatingMode('LIVE')}
                className={`px-3 h-7 text-[12.5px] font-medium rounded-[7px] transition-colors whitespace-nowrap ${
                  operatingMode === 'LIVE'
                    ? 'bg-[#292929] text-[#22C55E] border border-[#383838]'
                    : 'text-[#B3B3B3] hover:text-[#F5F5F5]'
                }`}
              >
                Live
              </button>
            </div>

            {/* User Profile & Account Popover */}
            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((o) => !o)}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
                className="flex items-center gap-2.5 h-9 pl-2 pr-3 rounded-[10px] bg-[#292929] hover:bg-[#313131] border border-[#383838] transition-colors"
              >
                <span className="w-6 h-6 rounded-full bg-[#F97316]/15 border border-[#F97316]/40 flex items-center justify-center text-[#F97316] text-[12px] font-semibold">
                  {user?.displayName?.[0]?.toUpperCase() ??
                    user?.email?.[0]?.toUpperCase() ?? <UserIcon className="w-3.5 h-3.5" />}
                </span>
                <span className="hidden sm:inline text-[13px] font-medium text-[#F5F5F5] max-w-[128px] truncate">
                  {user ? user.displayName ?? user.email : 'Operator'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#B3B3B3]" />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 surface-elevated p-2 z-50 animate-modal-enter"
                >
                  <div className="px-3 py-2.5 border-b border-[#383838]">
                    <div className="text-[13.5px] font-semibold text-[#F5F5F5] truncate">
                      {user ? user.displayName ?? user.email : 'SENTINEL Demo Operator'}
                    </div>
                    <div className="text-[12px] text-[#B3B3B3] mt-0.5 flex items-center gap-1.5">
                      <span>Role:</span>
                      <span className="font-mono text-[#F97316] capitalize">{userRole}</span>
                      <span>·</span>
                      <span>{operatingMode === 'DEMO' ? 'Demo' : 'Live'}</span>
                    </div>
                  </div>

                  <div className="py-1.5 space-y-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setActiveNav('settings');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-[#F5F5F5] hover:bg-[#313131] rounded-[8px] transition-colors"
                    >
                      <Settings className="w-4 h-4 text-[#B3B3B3]" />
                      <span>Workspace Settings</span>
                    </button>

                    {user ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void signOutUser();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-[#EF4444] hover:bg-[#EF4444]/10 rounded-[8px] transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Sign Out</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void signInWithGoogle();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-[#F97316] hover:bg-[#313131] rounded-[8px] transition-colors"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>Sign in with Google</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main
          className={`flex-1 w-full mx-auto ${
            activeNav === 'sentinel-ai'
              ? 'max-w-[1440px] px-4 py-4 sm:px-6 sm:py-5'
              : 'max-w-[1440px] px-5 pt-6 pb-24 sm:px-7 sm:pt-7 lg:px-8 lg:pt-8'
          }`}
        >
          <div key={activeNav} className="animate-page-enter">
            {activeNav === 'dashboard' && <DashboardView />}
            {activeNav === 'sentinel-ai' && <SentinelAssistant variant="page" />}
            {activeNav === 'application-debugger' && <ApplicationDebuggerView />}
            {activeNav === 'live-monitoring' && <LiveMonitoringView />}
            {activeNav === 'error-logs' && <ErrorLogsView />}
            {activeNav === 'hawkeye' && <HawkeyeView />}
            {activeNav === 'learning-agent' && <LearningAgentView />}
            {activeNav === 'fix-history' && <FixHistoryView />}
            {activeNav === 'integrations' && <IntegrationsView />}
            {activeNav === 'settings' && <SettingsView />}
          </div>
        </main>
      </div>

      {/* Floating Sentinel AI Quick Trigger (Hidden when already on Sentinel AI page) */}
      {activeNav !== 'sentinel-ai' && !assistantOpen && (
        <button
          type="button"
          onClick={() => setAssistantOpen(true)}
          aria-label="Open Sentinel AI assistant"
          className="btn-primary-tactile fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-3.5 h-10 rounded-full text-[13px] font-semibold cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Sentinel AI</span>
        </button>
      )}

      {/* Slide-Over Sentinel AI Assistant Drawer */}
      {activeNav !== 'sentinel-ai' && assistantOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Sentinel AI Assistant"
        >
          <div
            className="flex-1"
            onClick={() => setAssistantOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`h-full p-2.5 sm:p-3.5 transition-all duration-200 animate-drawer-in ${
              assistantExpanded ? 'w-full max-w-4xl' : 'w-full max-w-[460px]'
            }`}
          >
            <SentinelAssistant
              variant="drawer"
              expanded={assistantExpanded}
              onToggleExpand={() => setAssistantExpanded((v) => !v)}
              onOpenFullPage={() => {
                setAssistantOpen(false);
                setActiveNav('sentinel-ai');
              }}
              onCloseDrawer={() => setAssistantOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Clean Semantic Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-5 z-50 max-w-md px-4 py-3 rounded-[12px] border text-[13.5px] shadow-xl flex items-center gap-2.5 animate-modal-enter ${
            toast.type === 'success'
              ? 'bg-[#1C1C1C] border-[#22C55E]/45 text-[#F5F5F5]'
              : toast.type === 'error'
                ? 'bg-[#1C1C1C] border-[#EF4444]/45 text-[#F5F5F5]'
                : 'bg-[#1C1C1C] border-[#3B82F6]/45 text-[#F5F5F5]'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" aria-hidden="true" />
          ) : toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#EF4444] shrink-0" aria-hidden="true" />
          ) : (
            <Info className="w-4 h-4 text-[#3B82F6] shrink-0" aria-hidden="true" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}
    </div>
  );
};

export function App() {
  return (
    <SentinelProvider>
      <SentinelShell />
    </SentinelProvider>
  );
}

export default App;
