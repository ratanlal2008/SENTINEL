import React, { useState } from 'react';
import { Bell, LogIn, Menu, Sparkles, User } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar, NAV_ITEMS } from './components/Sidebar';
import { SentinelAssistant } from './components/chat/SentinelAssistant';
import { SentinelProvider, useSentinel } from './context/SentinelContext';
import { DashboardView } from './views/DashboardView';
import { LiveMonitoringView } from './views/LiveMonitoringView';
import { ErrorLogsView } from './views/ErrorLogsView';
import { HawkeyeView } from './views/HawkeyeView';
import { FixHistoryView } from './views/FixHistoryView';
import { IntegrationsView } from './views/IntegrationsView';
import { SettingsView } from './views/SettingsView';

const SentinelShell: React.FC = () => {
  const {
    activeNav,
    setActiveNav,
    operatingMode,
    notifications,
    user,
    userRole,
    signInWithGoogle,
    toast,
  } = useSentinel();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false);
  const [assistantExpanded, setAssistantExpanded] = useState(false);

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label ?? 'Dashboard';

  const renderActiveView = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardView />;
      case 'sentinel-ai':
        return <SentinelAssistant variant="page" />;
      case 'live-monitoring':
        return <LiveMonitoringView />;
      case 'error-logs':
        return <ErrorLogsView />;
      case 'hawkeye':
        return <HawkeyeView />;
      case 'fix-history':
        return <FixHistoryView />;
      case 'integrations':
        return <IntegrationsView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <div className="min-h-screen bg-[#090F1D] text-slate-100 flex">
      <Sidebar mobileOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Contextual Top Bar */}
        <header className="h-16 px-4 sm:px-6 bg-[#0B1222] border-b border-slate-800/80 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-400 hover:text-slate-100 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">Project Sentinel</span>
              <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-100 truncate">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span
              className={`font-mono text-xs font-semibold whitespace-nowrap ${
                operatingMode === 'DEMO' ? 'text-amber-400' : 'text-emerald-400'
              }`}
              data-testid="operating-mode-indicator"
            >
              {operatingMode === 'DEMO' ? 'DEMO MODE' : 'LIVE MODE'}
            </span>

            {notifications.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveNav('live-monitoring')}
                aria-label={`${notifications.length} critical notifications`}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-red-400 hover:text-red-300 whitespace-nowrap"
              >
                <Bell className="w-4 h-4" />
                <span>{notifications.length}</span>
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => setActiveNav('settings')}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-800 border border-slate-700 rounded-md whitespace-nowrap"
              >
                <User className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline max-w-[140px] truncate">{user.email}</span>
                <span className="font-mono text-sky-400 uppercase">{userRole}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-600 hover:bg-sky-500 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">
          {renderActiveView()}
        </main>
      </div>

      {/* Expandable Floating SENTINEL AI Assistant (available across all views) */}
      {activeNav !== 'sentinel-ai' && (
        <>
          {!assistantDrawerOpen && (
            <button
              type="button"
              onClick={() => setAssistantDrawerOpen(true)}
              aria-label="Open SENTINEL AI Assistant"
              className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 px-4 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white shadow-xl shadow-sky-950/60 border border-sky-400/40 transition-all"
            >
              <Sparkles className="w-4 h-4" />
              <span className="text-sm font-semibold">SENTINEL AI</span>
            </button>
          )}

          {assistantDrawerOpen && (
            <div className="fixed inset-0 z-40 pointer-events-none flex justify-end p-3 sm:p-4">
              <div
                className={`pointer-events-auto h-full max-h-[calc(100vh-1.5rem)] w-full transition-all shadow-2xl shadow-black/70 ${
                  assistantExpanded ? 'max-w-4xl' : 'max-w-[500px]'
                }`}
              >
                <SentinelAssistant
                  variant="drawer"
                  expanded={assistantExpanded}
                  onToggleExpand={() => setAssistantExpanded((v) => !v)}
                  onOpenFullPage={() => {
                    setAssistantDrawerOpen(false);
                    setActiveNav('sentinel-ai');
                  }}
                  onCloseDrawer={() => setAssistantDrawerOpen(false)}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* Non-blocking Live Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-5 z-50 max-w-md px-4 py-3 rounded-lg border text-xs font-medium shadow-lg ${
            activeNav !== 'sentinel-ai' && !assistantDrawerOpen ? 'bottom-20' : 'bottom-5'
          } ${
            toast.type === 'error'
              ? 'bg-red-950/95 border-red-500/50 text-red-100'
              : toast.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                : 'bg-slate-900/95 border-sky-500/50 text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <SentinelProvider>
        <SentinelShell />
      </SentinelProvider>
    </ErrorBoundary>
  );
}
