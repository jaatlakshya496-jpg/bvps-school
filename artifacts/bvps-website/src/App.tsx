import { Suspense, lazy, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { LanguageProvider } from '@/lib/language-context';
import { SiteContentProvider } from '@/lib/site-content';
import { HelmetProvider } from 'react-helmet-async';
import { AlertCircle, X } from 'lucide-react';
import NotFound from '@/pages/not-found';
import { githubErrorMessage } from '@/lib/admin-oauth-errors';

import { Route, Switch, Router as WouterRouter } from 'wouter';

// Layout & Pages
import { RootLayout } from '@/components/layout/RootLayout';

// Pehle saare 19 pages statically import the, jiski wajah se ek hi 1MB+ ka
// bundle banta tha aur har visitor ko admission/contact page ka code bhi
// download karna pada. Ab har page apna alag chunk hai, jo sirf tab download
// hota hai jab woh actually visit hota hai.
const Home = lazy(() => import('@/pages/home'));
const About = lazy(() => import('@/pages/about'));
const Facilities = lazy(() => import('@/pages/facilities'));
const Admissions = lazy(() => import('@/pages/admissions'));
const Contact = lazy(() => import('@/pages/contact'));
const Gallery = lazy(() => import('@/pages/gallery'));
const Feedback = lazy(() => import('@/pages/feedback'));
const Results = lazy(() => import('@/pages/results'));

// Admissions sub-pages
const FeeStructure = lazy(() => import('@/pages/fee-structure'));
const Application = lazy(() => import('@/pages/application'));
const Interview = lazy(() => import('@/pages/interview'));
const SchoolTiming = lazy(() => import('@/pages/school-timing'));
const Enrollment = lazy(() => import('@/pages/enrollment'));
const Streams = lazy(() => import('@/pages/streams'));
const PrincipalMessage = lazy(() => import('@/pages/principal-message'));
const Academics = lazy(() => import('@/pages/academics'));
const PrivacyPolicy = lazy(() => import('@/pages/privacy-policy'));

// Blog (public)
const Blog = lazy(() => import('@/pages/blog'));
const BlogPostPage = lazy(() => import('@/pages/blog-post'));

// Admin portal (website ki layout se alag, apna alag page). Sirf valid
// HttpOnly session (GitHub login) ke saath Vercel rewrite se reachable hai;
// warna server edge par 404 milta hai. Isliye ye chunk public visitors ke
// liye preload nahi hota.
const AdminPortal = lazy(() => import('@/pages/admin/AdminPortal'));


// Loading flash fix: lazy loading se har pehle navigation par "Loading…"
// aata tha. App khulne ke baad idle time me ye saare chunks background me
// preload ho jaate hain — navigation instant, koi spinner nahi.
const ROUTE_LOADERS: (() => Promise<unknown>)[] = [
  () => import('@/pages/home'),
  () => import('@/pages/about'),
  () => import('@/pages/facilities'),
  () => import('@/pages/admissions'),
  () => import('@/pages/contact'),
  () => import('@/pages/gallery'),
  () => import('@/pages/feedback'),
  () => import('@/pages/results'),
  () => import('@/pages/fee-structure'),
  () => import('@/pages/application'),
  () => import('@/pages/interview'),
  () => import('@/pages/school-timing'),
  () => import('@/pages/enrollment'),
  () => import('@/pages/streams'),
  () => import('@/pages/principal-message'),
  () => import('@/pages/academics'),
  () => import('@/pages/blog'),
  () => import('@/pages/blog-post'),
];

function preloadRoutes() {
  const idle: (cb: () => void) => void =
    (window as any).requestIdleCallback ?? ((cb) => setTimeout(cb, 1200));
  idle(() => {
    for (const load of ROUTE_LOADERS) load().catch(() => {});
  });
}

const queryClient = new QueryClient();

function RouteFallback() {
  return (
    <div className="min-h-[60vh] animate-pulse space-y-6 p-6 md:p-10" aria-hidden="true">
      <div className="mx-auto h-8 w-2/3 max-w-lg rounded-xl bg-muted" />
      <div className="mx-auto h-4 w-1/2 max-w-md rounded-lg bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-40 rounded-2xl bg-muted" />
        ))}
      </div>
    </div>
  );
}

/**
 * GitHub OAuth fail hone par backend `/?github_error=<code>` par redirect
 * karta hai (kyunki `/admin` bina session ke 404 hai). Owner ko ek clean,
 * dismissible notice dikhate hain aur URL saaf kar dete hain.
 */
function OAuthErrorNotice() {
  const [message, setMessage] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('github_error');
    if (!code) return;
    setMessage(githubErrorMessage(code));
    params.delete('github_error');
    const qs = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
    );
  }, []);

  if (!message) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-2.5 rounded-2xl border border-red-200 bg-white px-4 py-3 text-sm text-red-800 shadow-2xl"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
      <p className="flex-1 leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={() => setMessage('')}
        aria-label="Dismiss notification"
        className="rounded-full p-0.5 text-red-500 transition-colors hover:bg-red-50"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function PublicRouter() {
  return (
    <RootLayout>
      <Suspense fallback={<RouteFallback />}>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/about" component={About} />
          <Route path="/facilities" component={Facilities} />
          <Route path="/admissions" component={Admissions} />
          <Route path="/academics" component={Academics} />
          <Route path="/contact" component={Contact} />
          <Route path="/gallery" component={Gallery} />
          <Route path="/feedback" component={Feedback} />
          <Route path="/blog" component={Blog} />
          <Route path="/blog/:slug" component={BlogPostPage} />
          {/* Admissions sub-pages */}
          <Route path="/fee-structure" component={FeeStructure} />
          <Route path="/application" component={Application} />
          <Route path="/interview" component={Interview} />
          <Route path="/school-timing" component={SchoolTiming} />
          <Route path="/enrollment" component={Enrollment} />
          <Route path="/streams" component={Streams} />
          <Route path="/principal-message" component={PrincipalMessage} />
          <Route path="/results" component={Results} />
          <Route path="/privacy-policy" component={PrivacyPolicy} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </RootLayout>
  );
}

function Router() {
  return (
    <Switch>
      {/* Admin portal website se alag page hai — iska apna layout/login hai.
          NOTE: wouter me wildcard "/admin/*" hota hai (":rest*" nahi) — ":rest*" se
          /admin/blog/new jaise nested pages match hi nahi hote the aur 404 page aa raha tha.
          NOTE 2: Yahan `<RootLayout>` kabhi na lagao — `PublicRouter` already uske
          andar hai, isliye nested RootLayout se Navbar/Footer do baar render hone
          lage the (aur admin portal par bhi public navbar/footer aa jaata tha). */}
      <Route path="/admin" component={AdminPortal} />
      <Route path="/admin/*" component={AdminPortal} />
      {/* Baaki sab public website */}
      <Route component={PublicRouter} />
    </Switch>
  );
}

function App() {
  useEffect(preloadRoutes, []);

  return (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <TooltipProvider>
          <HelmetProvider>
            <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
              <OAuthErrorNotice />
              {/* Site content (admin se editable text) — dono public website aur
                  admin portal iske andar hain, taaki overrides har jagah milen. */}
              <SiteContentProvider>
                <Suspense fallback={<RouteFallback />}>
                  <Router />
                </Suspense>
                <Toaster />
              </SiteContentProvider>
            </WouterRouter>
          </HelmetProvider>
        </TooltipProvider>
      </LanguageProvider>
    </QueryClientProvider>
  );
}

export default App;
