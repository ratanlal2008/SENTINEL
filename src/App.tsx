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
import { DashboardView } from './views/DashboardView';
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
    <div className="min-h-screen bg-[#080D18] text-[#F1F5FA] flex">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Clean Minimal Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#080D18]/90 backdrop-blur-md border-b border-slate-800/70 px-4 sm:px-7 lg:px-8 flex items-center justify-between gap-4">
          {/* Left: Mobile Drawer Toggle + Breadcrumb & Page Name */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 rounded-[10px] text-slate-300 hover:text-white hover:bg-[#121D30] transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[14px] min-w-0">
              <span className="hidden sm:inline text-[#64748B] truncate">
                {currentNavMeta.breadcrumbGroup}
              </span>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-600 shrink-0" />
              <span className="font-semibold text-[#F1F5FA] truncate">{currentNavMeta.label}</span>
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
                    ? 'bg-[#17243A] text-amber-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-[#94A3B8] hover:text-[#F1F5FA]'
                }`}
              >
                Demo
              </button>
              <button
                type="button"
                onClick={() => void setOperatingMode('LIVE')}
                className={`px-3 h-7 text-[12.5px] font-medium rounded-[7px] transition-colors whitespace-nowrap ${
                  operatingMode === 'LIVE'
                    ? 'bg-[#17243A] text-emerald-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-[#94A3B8] hover:text-[#F1F5FA]'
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
                className="flex items-center gap-2.5 h-9 pl-2 pr-3 rounded-[10px] bg-[#121D30] hover:bg-[#17243A] border border-slate-800/80 transition-colors"
              >
                <span className="w-6 h-6 rounded-full bg-[#16B9F4]/15 border border-[#16B9F4]/30 flex items-center justify-center text-[#16B9F4] text-[12px] font-semibold">
                  {user?.displayName?.[0]?.toUpperCase() ??
                    user?.email?.[0]?.toUpperCase() ?? <UserIcon className="w-3.5 h-3.5" />}
                </span>
                <span className="hidden sm:inline text-[13px] font-medium text-[#F1F5FA] max-w-[128px] truncate">
                  {user ? user.displayName ?? user.email : 'Operator'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
              </button>

              {accountMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 surface-elevated p-2 z-50 animate-modal-enter"
                >
                  <div className="px-3 py-2.5 border-b border-slate-800/80">
                    <div className="text-[13.5px] font-semibold text-[#F1F5FA] truncate">
                      {user ? user.displayName ?? user.email : 'Demo Workspace Operator'}
                    </div>
                    <div className="text-[12px] text-[#94A3B8] mt-0.5 flex items-center gap-1.5">
                      <span>Role:</span>
                      <span className="font-mono text-[#16B9F4] capitalize">{userRole}</span>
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
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-slate-200 hover:bg-[#17243A] rounded-[8px] transition-colors"
                    >
                      <Settings className="w-4 h-4 text-[#94A3B8]" />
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
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-red-300 hover:bg-red-950/40 rounded-[8px] transition-colors"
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
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[13.5px] text-[#16B9F4] hover:bg-[#17243A] rounded-[8px] transition-colors"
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
          className="fixed inset-0 z-50 flex justify-end bg-[#040710]/60 backdrop-blur-xs"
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

      {/* Clean Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-5 z-50 max-w-md px-4 py-3 rounded-[12px] border text-[13.5px] shadow-xl flex items-center gap-2.5 animate-modal-enter ${
            toast.type === 'success'
              ? 'bg-[#0F2421] border-emerald-500/40 text-emerald-100'
              : toast.type === 'error'
                ? 'bg-[#261219] border-red-500/40 text-red-100'
                : 'bg-[#121D30] border-[#16B9F4]/40 text-[#F1F5FA]'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-[#16B9F4] shrink-0" />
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
