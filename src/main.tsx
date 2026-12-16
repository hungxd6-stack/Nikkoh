import { Component, ErrorInfo, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Nikkoh ERP Global ErrorBoundary caught:', error, errorInfo);
    this.setState({ errorInfo });
  }

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      const errorMessage =
        this.state.error?.message || 'Đã xảy ra lỗi giao diện không mong muốn.';
      const componentStack = this.state.errorInfo?.componentStack?.trim();

      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
          <div className="max-w-xl w-full bg-white rounded-2xl border border-rose-200 shadow-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-lg shrink-0">
                !
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-base font-bold text-slate-900">
                  Ứng dụng Nikkoh ERP vừa gặp sự cố hiển thị
                </h1>
                <p className="text-xs text-slate-600 mt-1">
                  Dữ liệu Supabase của bạn vẫn an toàn 100%. Vui lòng tải lại trang để tiếp tục làm việc.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-900 space-y-2">
              <p className="font-semibold break-words">Chi tiết lỗi: {errorMessage}</p>
              {(this.state.error?.stack || componentStack) && (
                <pre className="max-h-48 overflow-auto text-[11px] leading-relaxed text-rose-800 bg-white/80 rounded-lg p-2.5 border border-rose-100 whitespace-pre-wrap break-words">
                  {this.state.error?.stack || componentStack}
                </pre>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReload}
                className="px-4 py-2 rounded-xl bg-[#2C334A] hover:bg-[#1f2537] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
              >
                Tải lại trang
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
