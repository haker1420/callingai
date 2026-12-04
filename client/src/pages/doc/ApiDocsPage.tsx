import { useState, useMemo } from "react";
import { DOC_GROUPS, DOC_SECTIONS, API_BASE_URL, type CodeLang, type EndpointDoc } from "./docs-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Search,
  Copy,
  Check,
  Terminal,
  Zap,
  ShieldCheck,
  Play,
  Loader2,
  ExternalLink,
  BookOpen,
  AlertTriangle,
  Lightbulb,
  Info,
  Menu,
  X,
  ArrowRight,
} from "lucide-react";

const LANG_LABELS: Record<CodeLang, string> = {
  curl: "cURL",
  node: "Node.js",
  python: "Python",
  php: "PHP",
};

function MethodBadge({ method }: { method?: EndpointDoc["method"] }) {
  if (!method) return null;
  const styles: Record<string, string> = {
    GET: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    POST: "bg-sky-500/15 text-sky-400 border-sky-500/30",
    PATCH: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    WEBHOOK: "bg-purple-500/15 text-purple-400 border-purple-500/30",
    GUIDE: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold border ${styles[method] || ""}`}
    >
      {method}
    </span>
  );
}

export default function ApiDocsPage() {
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string>("quickstart");
  const [lang, setLang] = useState<CodeLang>("curl");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Interactive API Tester state (kept in memory only)
  const [playgroundKey, setPlaygroundKey] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { status: number; body: string }>>({});

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return DOC_SECTIONS;
    return DOC_SECTIONS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        (s.path || "").toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [search]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const scrollToSection = (id: string) => {
    setActiveId(id);
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const runLiveTest = async (sec: EndpointDoc) => {
    if (!sec.tryItPath) return;
    setTestingId(sec.id);
    try {
      const url = `/api${sec.tryItPath}`;
      const headers: Record<string, string> = { Accept: "application/json" };
      if (playgroundKey.trim()) {
        headers["Authorization"] = `Bearer ${playgroundKey.trim()}`;
      }
      const res = await fetch(url, { headers });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      setTestResults((prev) => ({
        ...prev,
        [sec.id]: { status: res.status, body: formatted },
      }));
    } catch (err: any) {
      setTestResults((prev) => ({
        ...prev,
        [sec.id]: { status: 0, body: err?.message || "Network error" },
      }));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-40 h-16 border-b border-slate-800/80 bg-[#090d16]/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-slate-800"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <a href="https://callingai.in" className="flex items-center gap-2.5 group">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-indigo-500/25">
              <Zap className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="font-bold text-base tracking-tight text-white flex items-center gap-2">
                CallingAI
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  API v1 Docs
                </span>
              </div>
              <div className="text-[11px] text-slate-400 hidden sm:block">
                AI Voice Calling • Auto-Call • Recordings • Softphone • WhatsApp
              </div>
            </div>
          </a>
        </div>

        {/* Global Language Switcher + CTA */}
        <div className="flex items-center gap-2.5">
          <div className="hidden md:flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            {(Object.keys(LANG_LABELS) as CodeLang[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                  lang === l
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {LANG_LABELS[l]}
              </button>
            ))}
          </div>

          <a
            href="https://callingai.in/app/developers"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
          >
            Get API Key
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        {/* Left Navigation Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? "fixed inset-y-16 left-0 z-30 block w-72 shadow-2xl" : "hidden"
          } lg:block lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] w-72 shrink-0 border-r border-slate-800/80 bg-[#0b101b] overflow-y-auto p-4 space-y-5`}
        >
          {/* Search */}
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search endpoints..."
              className="pl-9 h-9 bg-slate-900/90 border-slate-800 text-slate-100 placeholder:text-slate-500 text-xs"
            />
          </div>

          {/* Live API Key Playground Box */}
          <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/20 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
              <Terminal className="h-3.5 w-3.5" />
              Live API Key (Optional)
            </div>
            <Input
              type="password"
              value={playgroundKey}
              onChange={(e) => setPlaygroundKey(e.target.value)}
              placeholder="cai_live_..."
              className="h-8 bg-slate-950/90 border-slate-800 text-xs font-mono text-slate-100"
            />
            <p className="text-[11px] text-slate-400 leading-snug">
              Paste your key to run live "Try It" requests right from this page. Kept in browser memory only.
            </p>
          </div>

          {/* Navigation Groups */}
          <nav className="space-y-5 pb-10">
            {DOC_GROUPS.map((grp) => {
              const items = filteredSections.filter((s) => s.group === grp.id);
              if (items.length === 0) return null;
              return (
                <div key={grp.id} className="space-y-1">
                  <div className="px-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {grp.label}
                  </div>
                  {items.map((item) => {
                    const isActive = activeId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => scrollToSection(item.id)}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-all ${
                          isActive
                            ? "bg-indigo-500/15 text-white font-semibold border border-indigo-500/30"
                            : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/50"
                        }`}
                      >
                        <span className="truncate">{item.title}</span>
                        {item.method && item.method !== "GUIDE" && (
                          <span
                            className={`text-[10px] font-mono font-bold shrink-0 ${
                              item.method === "GET"
                                ? "text-emerald-400"
                                : item.method === "POST"
                                  ? "text-sky-400"
                                  : "text-purple-400"
                            }`}
                          >
                            {item.method === "WEBHOOK" ? "WH" : item.method}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-12 py-8 lg:py-10 space-y-12">
          {/* Hero Banner */}
          <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-indigo-950/60 via-slate-900/90 to-cyan-950/40 p-6 sm:p-8 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-medium">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              All API Systems Operational • Production v1
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
              CallingAI Developer API Documentation
            </h1>
            <p className="text-slate-300 text-sm sm:text-base max-w-3xl leading-relaxed">
              Everything you need to connect CallingAI to your website, CRM, e-commerce store, or mobile app — check live credit balances, launch automated AI voice calls, stream MP3 call recordings, embed a live browser softphone dialer, and send WhatsApp follow-ups.
            </p>

            {/* Base URL copy bar */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
              <div className="flex items-center justify-between gap-3 bg-slate-950/90 border border-slate-800 rounded-xl px-4 py-2.5 flex-1 max-w-xl">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Base URL</span>
                  <code className="text-xs sm:text-sm font-mono text-cyan-300 truncate">{API_BASE_URL}</code>
                </div>
                <button
                  type="button"
                  onClick={() => copyText("base-url", API_BASE_URL)}
                  className="text-slate-400 hover:text-white p-1"
                  title="Copy Base URL"
                >
                  {copiedKey === "base-url" ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
              <Button
                onClick={() => scrollToSection("trigger-ai-call")}
                className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl h-11 px-5"
              >
                Place Your First AI Call
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </div>

            {/* Quick Capability Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2">
              {[
                { label: "Credit Balance", id: "balance" },
                { label: "AI Agent Call", id: "trigger-ai-call" },
                { label: "Auto-Call Setup", id: "auto-call-setup" },
                { label: "MP3 Recordings", id: "call-recording" },
                { label: "Embed Dialer", id: "embed-dialer" },
                { label: "WhatsApp API", id: "whatsapp-send" },
              ].map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => scrollToSection(card.id)}
                  className="text-left px-3 py-2.5 rounded-xl bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800 hover:border-indigo-500/40 transition-all text-xs font-medium text-slate-200 flex items-center justify-between"
                >
                  <span>{card.label}</span>
                  <ArrowRight className="h-3 w-3 text-indigo-400" />
                </button>
              ))}
            </div>
          </section>

          {/* Documentation Sections */}
          <div className="space-y-16">
            {filteredSections.map((sec) => {
              const liveResult = testResults[sec.id];
              return (
                <section
                  key={sec.id}
                  id={sec.id}
                  onMouseEnter={() => setActiveId(sec.id)}
                  className="scroll-mt-24 border-b border-slate-800/80 pb-14 last:border-b-0"
                >
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
                    {/* Left Column: Prose, Params, Callouts */}
                    <div className="xl:col-span-6 space-y-5">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <MethodBadge method={sec.method} />
                          {sec.path && (
                            <code className="text-xs sm:text-sm font-mono text-slate-200 bg-slate-900 border border-slate-800 px-2.5 py-1 rounded-lg">
                              {sec.path}
                            </code>
                          )}
                        </div>
                        <h2 className="text-2xl font-bold text-white tracking-tight">{sec.title}</h2>
                        <p className="text-sm font-medium text-indigo-300/95">{sec.summary}</p>
                        <p className="text-sm text-slate-300 leading-relaxed">{sec.description}</p>
                      </div>

                      {sec.callout && (
                        <div
                          className={`rounded-xl border p-4 flex gap-3 text-xs leading-relaxed ${
                            sec.callout.type === "warning"
                              ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                              : sec.callout.type === "tip"
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                                : "bg-sky-500/10 border-sky-500/30 text-sky-200"
                          }`}
                        >
                          {sec.callout.type === "warning" ? (
                            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                          ) : sec.callout.type === "tip" ? (
                            <Lightbulb className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
                          ) : (
                            <Info className="h-4 w-4 shrink-0 mt-0.5 text-sky-400" />
                          )}
                          <div>
                            <div className="font-semibold mb-0.5">{sec.callout.title}</div>
                            <div className="opacity-90">{sec.callout.body}</div>
                          </div>
                        </div>
                      )}

                      {sec.params && sec.params.length > 0 && (
                        <div className="space-y-2.5">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                            Request Body Parameters (JSON)
                          </h3>
                          <div className="rounded-xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/80 overflow-hidden">
                            {sec.params.map((p) => (
                              <div key={p.name} className="p-3.5 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <code className="text-xs font-mono font-semibold text-cyan-300">{p.name}</code>
                                  <span className="text-[11px] font-mono text-slate-400">{p.type}</span>
                                  {p.required ? (
                                    <Badge className="text-[10px] px-1.5 py-0 bg-rose-500/15 text-rose-300 border-rose-500/30">
                                      required
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-slate-400 border-slate-700">
                                      optional
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-xs text-slate-400 leading-relaxed">{p.description}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {sec.queryParams && sec.queryParams.length > 0 && (
                        <div className="space-y-2.5">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                            Query Parameters
                          </h3>
                          <div className="rounded-xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/80 overflow-hidden">
                            {sec.queryParams.map((p) => (
                              <div key={p.name} className="p-3.5 space-y-1">
                                <div className="flex items-center gap-2">
                                  <code className="text-xs font-mono font-semibold text-cyan-300">{p.name}</code>
                                  <span className="text-[11px] font-mono text-slate-400">{p.type}</span>
                                </div>
                                <p className="text-xs text-slate-400">{p.description}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right Column: Multi-Language Code + Response + Try It */}
                    <div className="xl:col-span-6 space-y-4">
                      {/* Request Code Card */}
                      <div className="rounded-2xl border border-slate-800 bg-[#0d1322] overflow-hidden shadow-xl">
                        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-slate-900/80">
                          <div className="flex items-center gap-1">
                            {(Object.keys(LANG_LABELS) as CodeLang[]).map((l) => (
                              <button
                                key={l}
                                type="button"
                                onClick={() => setLang(l)}
                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                  lang === l
                                    ? "bg-indigo-600/90 text-white"
                                    : "text-slate-400 hover:text-slate-200"
                                }`}
                              >
                                {LANG_LABELS[l]}
                              </button>
                            ))}
                          </div>

                          <div className="flex items-center gap-2">
                            {sec.tryItPath && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => runLiveTest(sec)}
                                disabled={testingId === sec.id}
                                className="h-7 px-2.5 text-[11px] border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                              >
                                {testingId === sec.id ? (
                                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                                ) : (
                                  <Play className="h-3 w-3 mr-1" />
                                )}
                                Try Live
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyText(`${sec.id}-${lang}`, sec.code[lang])}
                              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white px-2 py-1 rounded hover:bg-slate-800"
                            >
                              {copiedKey === `${sec.id}-${lang}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                        <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
                          <code>{sec.code[lang]}</code>
                        </pre>
                      </div>

                      {/* Live Test Output */}
                      {liveResult && (
                        <div className="rounded-2xl border border-emerald-500/30 bg-[#0b1519] overflow-hidden">
                          <div className="flex items-center justify-between px-4 py-2 border-b border-emerald-500/20 bg-emerald-950/30 text-xs">
                            <span className="font-semibold text-emerald-300">Live Response</span>
                            <Badge
                              className={
                                liveResult.status >= 200 && liveResult.status < 300
                                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                                  : "bg-rose-500/20 text-rose-300 border-rose-500/30"
                              }
                            >
                              HTTP {liveResult.status || "ERR"}
                            </Badge>
                          </div>
                          <pre className="p-4 text-xs font-mono text-emerald-200 overflow-x-auto max-h-72">
                            <code>{liveResult.body}</code>
                          </pre>
                        </div>
                      )}

                      {/* Example Response JSON */}
                      {sec.responseJson && (
                        <div className="rounded-2xl border border-slate-800 bg-[#0b101b] overflow-hidden">
                          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/60">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                              Example Response (200 OK)
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`${sec.id}-res`, sec.responseJson!)}
                              className="text-slate-400 hover:text-white"
                            >
                              {copiedKey === `${sec.id}-res` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                          <pre className="p-4 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
                            <code>{sec.responseJson}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              );
            })}

            {/* HTTP Error Codes Reference */}
            <section className="rounded-2xl border border-slate-800 bg-[#0d1322] p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-indigo-400" />
                <h2 className="text-xl font-bold text-white">HTTP Status & Error Codes</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {[
                  { code: "200 OK", desc: "Request succeeded cleanly." },
                  { code: "400 Bad Request", desc: "Missing or invalid JSON field (e.g. invalid phone number or agentId)." },
                  { code: "401 Unauthorized", desc: "Missing, revoked, or invalid Bearer API key." },
                  { code: "402 Payment Required", desc: "Insufficient credit balance to place a call. Top up in Billing." },
                  { code: "404 Not Found", desc: "Call ID, Agent ID, or Recording does not exist for your account." },
                  { code: "503 Service Unavailable", desc: "Temporary telephony bridge busy — safe to retry with backoff." },
                ].map((e) => (
                  <div key={e.code} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1">
                    <div className="font-mono font-bold text-indigo-300">{e.code}</div>
                    <p className="text-slate-400">{e.desc}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Footer */}
          <footer className="pt-8 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-indigo-400" />
              <span>CallingAI Developer Platform • https://api.callingai.in/doc</span>
            </div>
            <div className="flex items-center gap-4">
              <a href="https://callingai.in/app/developers" className="hover:text-slate-200">
                Manage API Keys
              </a>
              <a href="https://callingai.in/app/billing" className="hover:text-slate-200">
                Top Up Credits
              </a>
              <a href="https://callingai.in" className="hover:text-slate-200">
                CallingAI Home
              </a>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
