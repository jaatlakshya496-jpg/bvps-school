import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, Phone, RotateCcw } from 'lucide-react';

type Props = { children: ReactNode };
type State = { error: Error | null };

/**
 * Last-resort safety net.
 *
 * Pehle kisi bhi page ke render error (jaise form me `err.error` array ko
 * seedha JSX me daalna) par React poora tree unmount kar deta tha aur visitor
 * ko sirf blank white page dikhta tha. Ab error yahan catch hota hai aur ek
 * readable recovery screen dikhti hai — site kabhi "khaali" nahi lagti.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Render logs me asli stack rahe, taaki bug diagnose ho sake.
    console.error('[BVPS] UI error boundary caught:', error, info.componentStack);
  }

  private reload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-border shadow-xl overflow-hidden">
          <div className="bg-primary px-6 py-6 text-center">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-secondary text-primary mb-3">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-serif font-bold text-white">Bal Vikas Public School</h1>
            <p className="text-primary-foreground/70 text-xs mt-1">Kalayat, Kaithal (Haryana)</p>
          </div>

          <div className="p-6 space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Page thoda atak gaya</h2>
              <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                Koi technical dikkat aa gayi. Aapka data safe hai — bas page dobara load karein. Agar
                phir bhi problem rahe toh school office ko call karein.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={this.reload}
                className="inline-flex flex-1 items-center justify-center gap-2 bg-primary text-white font-bold rounded-xl h-11 text-sm hover:bg-primary/90 transition-colors"
              >
                <RotateCcw className="w-4 h-4" /> Reload Page
              </button>
              <a
                href="/"
                className="inline-flex flex-1 items-center justify-center gap-2 border-2 border-primary/20 text-primary font-bold rounded-xl h-11 text-sm hover:bg-primary/5 transition-colors"
              >
                <Home className="w-4 h-4" /> Home
              </a>
            </div>

            <a
              href="tel:+919812550200"
              className="inline-flex items-center justify-center gap-2 w-full text-xs font-semibold text-muted-foreground hover:text-primary transition-colors"
            >
              <Phone className="w-3.5 h-3.5" /> +91 98125 50200
            </a>

            {import.meta.env.DEV && (
              <pre className="text-[11px] leading-relaxed bg-slate-100 text-red-700 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap">
                {error.message}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }
}
