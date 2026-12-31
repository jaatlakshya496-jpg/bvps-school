import { useState, useEffect } from 'react';
import { ScrollReveal } from '@/components/ui/scroll-reveal';
import { Link } from 'wouter';
import { IndianRupee, CheckCircle2, Phone, ArrowLeft, Info, BookOpen, FlaskConical, TrendingUp, Palette, Lock, X, Save, RotateCcw, Loader2, Pencil, RefreshCw } from 'lucide-react';
import { apiAdminStatus, apiGet, apiGetAdmin, apiSend, extractApiError, isAuthError } from '@/lib/api';
import { PageSeo } from '@/lib/seo';
import { useSiteContent } from '@/lib/site-content';
import heroImg from '@assets/bal-vikas-public-school-kalayat-kaithal-schools-3t6w6qk_1784611430223.webp';

// ── Fee Config Types & Defaults ───────────────────────────────────────────────
interface FeeClass  { name: string; group: string; admission: number; monthly: number; annualFund: number; }
interface FeeStream { name: string; hindiName: string; admission: number; monthly: number; annualFund: number; }
interface FeeConfig { classes: FeeClass[]; streams: FeeStream[]; }

const DEFAULT_FEES: FeeConfig = {
  classes: [
    { name: 'Class 1',  group: 'Primary',   admission: 3000, monthly: 900,  annualFund: 1500 },
    { name: 'Class 2',  group: 'Primary',   admission: 3000, monthly: 950,  annualFund: 1500 },
    { name: 'Class 3',  group: 'Primary',   admission: 3500, monthly: 1000, annualFund: 1800 },
    { name: 'Class 4',  group: 'Primary',   admission: 3500, monthly: 1050, annualFund: 1800 },
    { name: 'Class 5',  group: 'Primary',   admission: 3500, monthly: 1100, annualFund: 2000 },
    { name: 'Class 6',  group: 'Middle',    admission: 4500, monthly: 1300, annualFund: 2000 },
    { name: 'Class 7',  group: 'Middle',    admission: 4500, monthly: 1400, annualFund: 2000 },
    { name: 'Class 8',  group: 'Middle',    admission: 4500, monthly: 1500, annualFund: 2500 },
    { name: 'Class 9',  group: 'Secondary', admission: 5500, monthly: 2500, annualFund: 5000 },
    { name: 'Class 10', group: 'Secondary', admission: 5500, monthly: 2500, annualFund: 5000 },
  ],
  streams: [
    { name: 'Arts',        hindiName: 'कला',    admission: 7000, monthly: 2800, annualFund: 6400 },
    { name: 'Commerce',    hindiName: 'वाणिज्य', admission: 7000, monthly: 3200, annualFund: 6600 },
    { name: 'Non-Medical', hindiName: 'विज्ञान', admission: 7000, monthly: 3700, annualFund: 5600 },
  ],
};

// Purane (insecure) localStorage keys — sirf cleanup ke liye.
const LEGACY_ADMIN_KEYS = ['bvps_admin_key', 'bvps_admin_token'];

const classGroupMeta: Record<string, { color: string; badge: string }> = {
  Primary:   { color: 'bg-blue-50',   badge: 'bg-blue-100 text-blue-700' },
  Middle:    { color: 'bg-green-50',  badge: 'bg-green-100 text-green-700' },
  Secondary: { color: 'bg-amber-50',  badge: 'bg-amber-100 text-amber-800' },
};
const defaultGroupMeta = { color: 'bg-gray-50', badge: 'bg-gray-100 text-gray-700' };

const streamMeta: Record<string, {
  icon: typeof Palette;
  color: string;
  lightBg: string;
  border: string;
  textColor: string;
  subjects: string[];
}> = {
  Arts: {
    icon: Palette,
    color: 'from-purple-600 to-purple-800',
    lightBg: 'bg-purple-50',
    border: 'border-purple-200',
    textColor: 'text-purple-700',
    subjects: ['Hindi / English', 'History', 'Political Science', 'Geography', 'Economics / Fine Arts'],
  },
  Commerce: {
    icon: TrendingUp,
    color: 'from-emerald-600 to-emerald-800',
    lightBg: 'bg-emerald-50',
    border: 'border-emerald-200',
    textColor: 'text-emerald-700',
    subjects: ['Accountancy', 'Business Studies', 'Economics', 'English / Hindi', 'Maths (optional)'],
  },
  'Non-Medical': {
    icon: FlaskConical,
    color: 'from-blue-600 to-blue-800',
    lightBg: 'bg-blue-50',
    border: 'border-blue-200',
    textColor: 'text-blue-700',
    subjects: ['Physics', 'Chemistry', 'Mathematics', 'English', 'Computer Science / Biology'],
  },
};
const defaultStreamMeta = {
  icon: BookOpen,
  color: 'from-slate-600 to-slate-800',
  lightBg: 'bg-slate-50',
  border: 'border-slate-200',
  textColor: 'text-slate-700',
  subjects: [] as string[],
};

// ── Helpers ───────────────────────────────────────────────────────────────────
const rupee    = (n: number) => `₹ ${n.toLocaleString('en-IN')}`;
const yearTotal = (f: { monthly: number; annualFund: number }) => f.monthly * 12 + f.annualFund;

export default function FeeStructure() {
  const { get } = useSiteContent();
  const [fees, setFees]                     = useState<FeeConfig>(DEFAULT_FEES);
  const [feesLoadError, setFeesLoadError]   = useState(false);
  const [feesLoading, setFeesLoading]       = useState(true);
  const [feesReloadKey, setFeesReloadKey]   = useState(0);

  // ── Owner-only fee edit state ──
  // Access ka proof sirf server-side HttpOnly session cookie hai (owner GitHub
  // login ke baad). Koi public button/shortcut/passcode gate nahi hai — session
  // na ho toh edit controls render hi nahi hote.
  const [adminOpen, setAdminOpen] = useState(false);
  const [isOwner, setIsOwner]     = useState(false);
  const [draft, setDraft]         = useState<FeeConfig>(DEFAULT_FEES);
  const [saving, setSaving]       = useState(false);
  const [saveMsg, setSaveMsg]     = useState('');

  // Purani insecure keys (plaintext passcode) browser se hata do.
  useEffect(() => {
    try { LEGACY_ADMIN_KEYS.forEach(k => localStorage.removeItem(k)); } catch { /* ignore */ }
  }, []);

  // Owner ka valid session hai? (GitHub login ke baad HttpOnly cookie)
  useEffect(() => {
    let active = true;
    apiAdminStatus()
      .then(info => { if (active && info?.email) setIsOwner(true); })
      .catch(() => { /* logged out — koi edit control nahi */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setFeesLoading(true);
    apiGet<{ success: boolean; data: FeeConfig }>('/fees')
      .then(res => {
        if (active && res?.data) {
          setFees(normalize(res.data));
          setFeesLoadError(false);
        }
      })
      .catch(() => {
        if (active) setFeesLoadError(true);
      })
      .finally(() => { if (active) setFeesLoading(false); });
    return () => { active = false; };
  }, [feesReloadKey]);

  // ── Owner-only handlers ──
  async function openAdmin() {
    if (!isOwner) return;
    setSaveMsg('');
    setDraft(fees);
    setAdminOpen(true);
    try {
      const res = await apiGetAdmin<{ success: boolean; data: FeeConfig }>('/fees/admin');
      if (res?.data) {
        const normalized = normalize(res.data);
        setDraft(normalized);
        setFees(normalized);
      }
    } catch (err) {
      // Session expire ho gayi — edit controls chhupa do.
      if (isAuthError(err)) {
        setIsOwner(false);
        setAdminOpen(false);
      }
    }
  }

  async function saveFees() {
    if (!isOwner) return;
    setSaving(true);
    setSaveMsg('');
    try {
      const res = await apiSend<{ success: boolean; data: FeeConfig; message?: string }>('PUT', '/fees/admin', draft);
      if (res?.data) {
        const normalized = normalize(res.data);
        setFees(normalized);
        setDraft(normalized);
      }
      setSaveMsg('Fees save ho gayi ✅');
    } catch (err) {
      if (isAuthError(err)) {
        setIsOwner(false);
        setAdminOpen(false);
      } else {
        setSaveMsg(extractApiError(err));
      }
    } finally {
      setSaving(false);
    }
  }

  function updateDraft(kind: 'classes' | 'streams', index: number, field: 'admission' | 'monthly' | 'annualFund', value: string) {
    const num = Math.max(0, Math.floor(Number(value) || 0));
    setDraft(d => {
      if (kind === 'classes') {
        return { ...d, classes: d.classes.map((row, i) => (i === index ? { ...row, [field]: num } : row)) };
      }
      return { ...d, streams: d.streams.map((row, i) => (i === index ? { ...row, [field]: num } : row)) };
    });
  }

  return (
    <div className="flex flex-col">
      <PageSeo path="/fee-structure" />

      {/* ── Hero ── */}
      <div className="bg-primary pt-24 pb-16 px-4 relative overflow-hidden">
        <img src={heroImg} alt="Bal Vikas Public School campus building, Railway Road, Kalayat, Haryana" className="absolute inset-0 w-full h-full object-cover object-center opacity-100" />
        <div className="absolute inset-0 bg-gradient-to-b from-primary/70 via-primary/55 to-primary/80" />
        <div className="container mx-auto text-center relative z-10">
          <ScrollReveal>
            <span className="text-secondary font-semibold uppercase tracking-widest text-sm">Admissions</span>
            <h1 className="text-4xl md:text-5xl font-serif font-bold text-white mb-4 mt-2">{get('fee.hero.title', 'Fee Structure')}</h1>
            <div className="w-24 h-1.5 bg-secondary mx-auto rounded-full" />
            <p className="mt-6 text-primary-foreground/80 text-lg max-w-2xl mx-auto">
              {get('fee.hero.subtitle', 'Complete, transparent fee details for Class 1 to 12 — Session 2026–27.')}
            </p>
          </ScrollReveal>
          <ScrollReveal>
            <Link href="/" className="inline-flex items-center gap-2 mt-6 text-primary-foreground/70 hover:text-secondary transition-colors text-sm font-medium">
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </Link>
          </ScrollReveal>
        </div>
      </div>

      {feesLoadError && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-4" role="alert">
          <div className="container mx-auto max-w-5xl flex flex-col sm:flex-row sm:items-center gap-3">
            <Info className="w-5 h-5 text-red-700 shrink-0" />
            <div className="flex-1">
              <p className="text-sm text-red-900 font-semibold">
                Live fee information could not be loaded from the server.
              </p>
              <p className="text-xs text-red-800 mt-1">
                The figures shown below are the last saved/default values and may be outdated. Please confirm the latest fees directly with the school office.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFeesReloadKey(key => key + 1)}
              disabled={feesLoading}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-900 hover:bg-red-100 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${feesLoading ? 'animate-spin' : ''}`} />
              Retry
            </button>
          </div>
        </div>
      )}

      <section className="py-20 bg-background">
        <div className="container mx-auto px-4 md:px-6 max-w-5xl space-y-14">

          {/* ── Class 1–10 Table ── */}
          <ScrollReveal>
            <div className="bg-white rounded-3xl border border-border shadow-md overflow-hidden">
              <div className="bg-primary px-8 py-6 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center shrink-0">
                    <BookOpen className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-serif font-bold text-white">Class 1 – 10 Fee Structure</h2>
                    <p className="text-primary-foreground/70 text-sm">Session 2026–27</p>
                  </div>
                </div>
                {isOwner && (
                  <button
                    onClick={openAdmin}
                    className="hidden sm:inline-flex items-center gap-2 shrink-0 rounded-full border border-white/30 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold px-4 py-2 transition-colors"
                    title="Fees ko manually change karein"
                  >
                    <Lock className="w-3.5 h-3.5" /> Manage Fees
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-primary/5 border-b border-border">
                    <tr>
                      <th className="text-left px-5 py-3 font-bold text-black">Class</th>
                      <th className="text-left px-5 py-3 font-bold text-black">Level</th>
                      <th className="text-left px-5 py-3 font-bold text-black">Admission Fee<br /><span className="text-xs font-normal text-muted-foreground">(one-time)</span></th>
                      <th className="text-left px-5 py-3 font-bold text-black">Monthly Tuition</th>
                      <th className="text-left px-5 py-3 font-bold text-black">Annual Fund</th>
                      <th className="text-left px-5 py-3 font-bold text-black text-green-700">Total / Year</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {fees.classes.map((row) => {
                      const meta = classGroupMeta[row.group] ?? defaultGroupMeta;
                      return (
                        <tr key={row.name} className={`${meta.color} hover:brightness-95 transition-all`}>
                          <td className="px-5 py-3.5 font-bold text-black">{row.name}</td>
                          <td className="px-5 py-3.5">
                            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${meta.badge}`}>{row.group}</span>
                          </td>
                          <td className="px-5 py-3.5 text-muted-foreground">{rupee(row.admission)}</td>
                          <td className="px-5 py-3.5 text-muted-foreground">{rupee(row.monthly)}</td>
                          <td className="px-5 py-3.5 text-muted-foreground">{rupee(row.annualFund)}</td>
                          <td className="px-5 py-3.5 font-bold text-green-700">{rupee(yearTotal(row))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-6 py-4 bg-primary/5 border-t border-border flex items-start gap-2 text-xs text-muted-foreground">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                Annual total excludes the one-time admission fee. Admission fee is charged only once at the time of joining.
              </div>
            </div>
          </ScrollReveal>

          {/* ── Class 11–12 Stream Cards ── */}
          <ScrollReveal>
            <div>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center shrink-0">
                  <IndianRupee className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-2xl font-serif font-bold text-black">Class 11 &amp; 12 — Stream-wise Fees</h2>
                  <p className="text-muted-foreground text-sm">Session 2026–27 · Choose your stream below</p>
                </div>
              </div>

              <div className="grid md:grid-cols-3 gap-6">
                {fees.streams.map((s) => {
                  const meta = streamMeta[s.name] ?? defaultStreamMeta;
                  const Icon = meta.icon;
                  return (
                    <div key={s.name} className={`rounded-3xl border ${meta.border} overflow-hidden shadow-md`}>
                      {/* Stream header */}
                      <div className={`bg-gradient-to-br ${meta.color} px-6 py-5 text-white`}>
                        <div className="flex items-center gap-2 mb-1">
                          <Icon className="w-5 h-5" />
                          <span className="text-xs font-semibold uppercase tracking-widest opacity-80">Stream</span>
                        </div>
                        <h3 className="text-2xl font-serif font-bold">{s.name}</h3>
                        <p className="text-white/70 text-sm">{s.hindiName}</p>
                      </div>

                      {/* Fee breakdown */}
                      <div className={`${meta.lightBg} px-6 py-5 space-y-3`}>
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">Admission Fee <span className="text-xs">(one-time)</span></span>
                          <span className="font-semibold text-black">{rupee(s.admission)}</span>
                        </div>
                        <div className="flex justify-between text-sm border-t border-border pt-3">
                          <span className="text-muted-foreground">Monthly Tuition</span>
                          <span className="font-semibold text-black">{rupee(s.monthly)}</span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">Annual Fund</span>
                          <span className="font-semibold text-black">{rupee(s.annualFund)}</span>
                        </div>
                        <div className={`flex justify-between text-base font-bold border-t border-border pt-3 ${meta.textColor}`}>
                          <span>Total per Year</span>
                          <span>{rupee(yearTotal(s))}</span>
                        </div>
                      </div>

                      {/* Subjects */}
                      <div className="px-6 py-4 bg-white border-t border-border">
                        <p className="text-xs font-bold text-black mb-2 uppercase tracking-wide">Key Subjects</p>
                        <ul className="space-y-1">
                          {meta.subjects.map((sub) => (
                            <li key={sub} className="flex items-center gap-2 text-xs text-muted-foreground">
                              <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${meta.textColor}`} />
                              {sub}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="mt-4 text-xs text-muted-foreground flex items-start gap-1.5">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                Admission fee is charged only once at the time of joining. Annual total = monthly × 12 + annual fund.
              </p>
            </div>
          </ScrollReveal>

          {/* Mobile manage-fees button (owner only) */}
          {isOwner && (
            <div className="sm:hidden -mt-8">
              <button
                onClick={openAdmin}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full border-2 border-primary/30 text-primary hover:bg-primary/5 text-sm font-semibold px-4 py-3 transition-colors"
              >
                <Lock className="w-4 h-4" /> Manage Fees
              </button>
            </div>
          )}

          {/* ── Documents Required ── */}
          <ScrollReveal>
            <div className="bg-white rounded-3xl border border-border shadow-md p-8">
              <h2 className="text-2xl font-serif font-bold text-black mb-2">Documents Required at Admission</h2>
              <p className="text-muted-foreground text-sm mb-6">Please bring originals + 2 photocopies of each document.</p>
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  ['Birth Certificate', 'Municipal / Gram Panchayat issued'],
                  ['Aadhaar Card', "Student's Aadhaar (parent if not available)"],
                  ['Previous School TC', 'Transfer Certificate from last school'],
                  ['Previous Report Card', 'Mark sheet / Progress card'],
                  ['Passport Photos', '4 recent colour photos (white background)'],
                  ['Residence Proof', 'Electricity bill / Ration card / Voter ID'],
                  ['Caste Certificate', 'If applicable (SC / BC / OBC)'],
                ].map(([doc, note]) => (
                  <div key={doc} className="flex items-start gap-3 p-3 rounded-xl bg-muted/30 border border-border">
                    <CheckCircle2 className="w-4 h-4 text-secondary mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-black">{doc}</p>
                      <p className="text-xs text-muted-foreground">{note}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </ScrollReveal>

          {/* ── CTA ── */}
          <ScrollReveal>
            <div className="bg-primary text-white rounded-3xl p-8 text-center">
              <h3 className="text-xl font-serif font-bold mb-2">Questions about fees?</h3>
              <p className="text-primary-foreground/80 text-sm mb-5">Call us or visit the school office Mon–Sat, 9 AM – 2 PM.</p>
              <a href="tel:+919812550200" className="inline-flex items-center gap-2 bg-secondary text-primary hover:bg-secondary/90 font-bold rounded-full px-8 h-11 text-sm transition-colors">
                <Phone className="w-4 h-4" /> +91 98125 50200
              </a>
            </div>
          </ScrollReveal>

        </div>
      </section>

      {/* Owner-only floating edit button */}
      {isOwner && (
        <button
          onClick={openAdmin}
          className="fixed bottom-5 left-4 sm:left-5 z-40 inline-flex items-center gap-2 rounded-full bg-primary text-white shadow-xl px-4 py-3 text-sm font-semibold hover:bg-primary/90 transition-colors"
          title="Fees edit karein"
        >
          <Pencil className="w-4 h-4" /> Edit Fees
        </button>
      )}

      {/* ── Admin Fee Manager Modal (sirf valid owner session par) ── */}
      {isOwner && adminOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setAdminOpen(false)}>
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-primary flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-secondary" />
                </div>
                <div>
                  <h3 className="text-lg font-serif font-bold text-black">Manage Fees</h3>
                  <p className="text-xs text-muted-foreground">Fees ko yahan se manually change karein — save karte hi website par update ho jayegi.</p>
                </div>
              </div>
              <button onClick={() => setAdminOpen(false)} className="p-2 rounded-full hover:bg-muted/50 text-muted-foreground" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* ── Editor ── */}
            <div className="p-6 space-y-8 overflow-y-auto">
                  {/* Classes */}
                  <div>
                    <h4 className="text-sm font-bold text-black mb-1">Class 1 – 10</h4>
                    <p className="text-xs text-muted-foreground mb-3">Total / Year apne aap banta hai (monthly × 12 + annual fund).</p>
                    <div className="overflow-x-auto rounded-xl border border-border">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/40">
                          <tr>
                            <th className="text-left px-3 py-2 font-semibold text-black">Class</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Admission ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Monthly ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Annual Fund ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Total / Year</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {draft.classes.map((row, i) => (
                            <tr key={row.name}>
                              <td className="px-3 py-2 font-semibold text-black whitespace-nowrap">{row.name}</td>
                              {(['admission', 'monthly', 'annualFund'] as const).map(field => (
                                <td key={field} className="px-2 py-2">
                                  <input
                                    type="number"
                                    min={0}
                                    value={row[field]}
                                    onFocus={e => e.currentTarget.select()}
                                    onChange={e => updateDraft('classes', i, field, e.target.value)}
                                    className="w-24 border border-border rounded-lg px-2 py-1.5 text-black bg-white outline-none focus:border-primary"
                                  />
                                </td>
                              ))}
                              <td className="px-3 py-2 font-bold text-green-700 whitespace-nowrap">{rupee(yearTotal(row))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Streams */}
                  <div>
                    <h4 className="text-sm font-bold text-black mb-1">Class 11 &amp; 12 — Streams</h4>
                    <p className="text-xs text-muted-foreground mb-3">Stream ka admission fee Class 11 aur 12 dono ke liye use hota hai.</p>
                    <div className="overflow-x-auto rounded-xl border border-border">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/40">
                          <tr>
                            <th className="text-left px-3 py-2 font-semibold text-black">Stream</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Admission ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Monthly ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Annual Fund ₹</th>
                            <th className="text-left px-3 py-2 font-semibold text-black">Total / Year</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {draft.streams.map((row, i) => (
                            <tr key={row.name}>
                              <td className="px-3 py-2 font-semibold text-black whitespace-nowrap">{row.name}</td>
                              {(['admission', 'monthly', 'annualFund'] as const).map(field => (
                                <td key={field} className="px-2 py-2">
                                  <input
                                    type="number"
                                    min={0}
                                    value={row[field]}
                                    onFocus={e => e.currentTarget.select()}
                                    onChange={e => updateDraft('streams', i, field, e.target.value)}
                                    className="w-24 border border-border rounded-lg px-2 py-1.5 text-black bg-white outline-none focus:border-primary"
                                  />
                                </td>
                              ))}
                              <td className="px-3 py-2 font-bold text-green-700 whitespace-nowrap">{rupee(yearTotal(row))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Footer actions */}
                <div className="px-6 py-4 border-t border-border flex flex-col sm:flex-row items-center gap-3">
                  <button
                    onClick={() => { setDraft(DEFAULT_FEES); setSaveMsg(''); }}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-black transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" /> Reset to original
                  </button>
                  <span className="flex-1 text-sm text-center sm:text-left">
                    {saveMsg && <span className={saveMsg.includes('✅') ? 'text-green-700 font-semibold' : 'text-red-600'}>{saveMsg}</span>}
                  </span>
                  <button
                    onClick={saveFees}
                    disabled={saving}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-primary text-white font-bold rounded-xl px-6 h-11 hover:bg-primary/90 disabled:opacity-60 transition-colors"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    {saving ? 'Saving…' : 'Save Fees'}
                  </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function normalize(config: FeeConfig): FeeConfig {
  const classes = Array.isArray(config?.classes) && config.classes.length ? config.classes : DEFAULT_FEES.classes;
  const streams = Array.isArray(config?.streams) && config.streams.length ? config.streams : DEFAULT_FEES.streams;
  return { classes, streams };
}
