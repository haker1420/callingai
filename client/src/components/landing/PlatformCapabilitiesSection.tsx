import { Link } from "wouter";
import {
  Bot,
  Phone,
  Radio,
  MessageSquare,
  Cloud,
  Users,
  Code2,
  Coins,
  Music,
  ArrowRight,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const CAPABILITIES = [
  {
    icon: Bot,
    badge: "3 Audio Tiers",
    color: "text-indigo-500 bg-indigo-500/10 border-indigo-500/20",
    title: "AI Voice Agents (Inbound & Outbound)",
    desc: "Deploy natural Hindi, English & multilingual AI agents with Low-Cost (1x), Standard (1.5x), and High Audio HD (2x) engines — with built-in appointment booking, custom HTTP tools, and instant lead qualification.",
    points: ["Auto-books appointments live", "Injects CRM variables per call", "Zero robotic pauses"],
  },
  {
    icon: Radio,
    badge: "Real-Time QA",
    color: "text-rose-500 bg-rose-500/10 border-rose-500/20",
    title: "Live Call Monitor, Silent Listen-In & Human Takeover",
    desc: "Watch every ongoing AI call with live transcripts, listen silently in your browser without interrupting, and click Take Over to mute the AI and speak directly to the customer with zero call drop.",
    points: ["Silent supervisor listen-in", "1-click mid-call barge-in", "Live transcript feed"],
  },
  {
    icon: MessageSquare,
    badge: "Own WhatsApp API",
    color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
    title: "Mid-Call & Auto Post-Call WhatsApp Messaging",
    desc: "Connect your own WhatsApp Business API in 30 seconds. AI sends brochures, PDFs, or payment links live during the phone call, auto-sends post-call templates, and gives agents 1-click WhatsApp buttons.",
    points: ["AI sends WhatsApp mid-call", "Auto post-call template follow-up", "Template, Text & Media support"],
  },
  {
    icon: Phone,
    badge: "Embeddable Softphone",
    color: "text-cyan-500 bg-cyan-500/10 border-cyan-500/20",
    title: "Browser Human Call Dialer + Branded Hold Music",
    desc: "Let your sales & support staff make crystal-clear outbound calls directly from Chrome — or embed our signed softphone dialer inside your own CRM with warm transfers and custom company hold music.",
    points: ["1 credit/min human calling", "Branded hold & transfer music", "1-line CRM iframe embed"],
  },
  {
    icon: Cloud,
    badge: "Cloud MP3 + AI",
    color: "text-sky-500 bg-sky-500/10 border-sky-500/20",
    title: "Cloudflare R2 Auto-Recording & AI Call Insights",
    desc: "Every answered AI and Human Dialer call is automatically recorded in dual-track 24 kbps MP3, streamed privately in your dashboard, and analyzed by AI for full transcript, summary, sentiment & Hot/Warm/Cold score.",
    points: ["Private secure MP3 streaming", "Auto transcript even on human calls", "Sentiment & lead classification"],
  },
  {
    icon: Users,
    badge: "BPO & Teams",
    color: "text-violet-500 bg-violet-500/10 border-violet-500/20",
    title: "Employee & Role-Based Permission System",
    desc: "Create dedicated logins for Human Calling Agents, Supervisors, and Campaign Managers. Assign 11 granular permissions, set daily credit caps per employee, and track each rep's calls & talk time.",
    points: ["4 one-click role presets", "Daily credit limit per employee", "Live team performance KPIs"],
  },
  {
    icon: Code2,
    badge: "api.callingai.in/doc",
    color: "text-amber-500 bg-amber-500/10 border-amber-500/20",
    title: "Developer REST API, Auto-Call & Signed Webhooks",
    desc: "Integrate CallingAI into any website, Shopify store, or app. Check credit balances, trigger 3-second website-lead auto-calls, stream MP3 recordings, and receive HMAC-SHA256 verified post-call webhooks.",
    points: ["cURL, Node.js, Python & PHP docs", "Live Try-It playground in docs", "Signed HMAC-SHA256 webhooks"],
  },
  {
    icon: Coins,
    badge: "No Expiry",
    color: "text-teal-500 bg-teal-500/10 border-teal-500/20",
    title: "Lifetime Pay-As-You-Go Calling Credits",
    desc: "No forced monthly subscriptions or wasted unused minutes. Top up lifetime calling credits once and spend them flexibly across AI voice agents, bulk campaigns, and human dialer calls.",
    points: ["Zero monthly platform fee", "Transparent per-minute ledger", "Instant credit top-up"],
  },
];

export function PlatformCapabilitiesSection() {
  return (
    <section id="platform" className="py-20 lg:py-28 bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-16">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto space-y-4">
          <Badge className="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/25 px-3.5 py-1 text-xs font-semibold">
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            Complete All-In-One Voice &amp; Messaging Suite
          </Badge>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-foreground">
            Everything Your Sales &amp; Support Team Needs in One Panel
          </h2>
          <p className="text-base sm:text-lg text-muted-foreground">
            Stop stitching together 5 expensive tools. Combine AI Voice Calling, Human Softphone, Live Takeover, Cloud Recordings, Employee Management, and WhatsApp API in one fast dashboard.
          </p>
        </div>

        {/* 8-Card Bento Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="group rounded-2xl border border-border bg-card hover:border-indigo-500/40 hover:shadow-xl hover:shadow-indigo-500/5 transition-all duration-300 p-6 flex flex-col justify-between space-y-5"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className={`h-11 w-11 rounded-xl border flex items-center justify-center ${cap.color}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-muted text-muted-foreground">
                      {cap.badge}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-base font-bold text-foreground leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      {cap.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                      {cap.desc}
                    </p>
                  </div>
                </div>

                <ul className="space-y-1.5 pt-3 border-t border-border/70">
                  {cap.points.map((pt) => (
                    <li key={pt} className="flex items-center gap-2 text-xs text-foreground/85">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        {/* Developer API Spotlight Banner */}
        <div className="rounded-3xl border border-slate-800 bg-[#070c18] text-white p-6 sm:p-10 lg:p-12 overflow-hidden relative">
          <div className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-indigo-600/20 blur-[90px]" />
          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-semibold">
                <Code2 className="h-3.5 w-3.5" />
                Built for Developers &amp; SaaS Integrators
              </div>
              <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                Trigger Auto-Calls, Stream Recordings &amp; Embed Dialer via REST API
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Connect your website lead forms, Shopify store, or custom CRM in under 5 minutes. Our public interactive docs include ready-to-copy cURL, Node.js, Python, and PHP examples plus a live API tester.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Link href="/doc">
                  <Button className="rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-6">
                    Read Full API Docs (api.callingai.in/doc)
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
                <Link href="/register">
                  <Button variant="outline" className="rounded-full border-white/20 text-white hover:bg-white/10">
                    Generate API Key
                  </Button>
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-white/10 bg-[#0b1222] overflow-hidden shadow-2xl">
                <div className="px-4 py-2.5 border-b border-white/10 bg-white/[0.03] flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono text-cyan-300">POST https://api.callingai.in/v1/calls</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Music className="h-3 w-3" /> 200 OK
                  </span>
                </div>
                <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
{`curl -X POST "https://api.callingai.in/v1/calls" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agt_sales_ai",
    "to": "+919876543210",
    "contactName": "Rahul Sharma",
    "variables": { "order_id": "ORD-8821" }
  }'`}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
