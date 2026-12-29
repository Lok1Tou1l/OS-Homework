import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#12151b] p-6 text-[#e8ecf2]">
          <div className="w-full max-w-md rounded-lg border border-[#3a2528] bg-[#1a1518] p-6 space-y-3">
            <h1 className="font-display text-lg font-semibold text-[#ff9b9b]">
              Something went wrong
            </h1>
            <p className="text-sm text-[#c7b8ba]">
              Please reload the page to restore your session.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md bg-[#e5a93b] px-4 py-2 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
