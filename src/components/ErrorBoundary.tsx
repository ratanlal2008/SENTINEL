import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { SentinelLogo } from './SentinelLogo';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('SENTINEL ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#111111] text-[#F5F5F5] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#292929] border border-[#383838] rounded-[12px] p-6 space-y-5">
            <SentinelLogo variant="login" />
            <div className="flex items-center gap-2.5 text-[#EF4444] pt-1">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 className="text-[17px] font-semibold">SENTINEL Runtime Error</h2>
            </div>
            <p className="text-[13.5px] text-[#B3B3B3] font-mono break-words bg-[#1A1A1A] p-3.5 rounded-[10px] border border-[#383838]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
              }}
              className="btn-primary-tactile inline-flex items-center gap-2 px-4 h-10 text-[13.5px] rounded-[10px]"
            >
              <RefreshCw className="w-4 h-4" />
              Recover Interface
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
