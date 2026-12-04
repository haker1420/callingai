import { useState, useEffect } from "react";
import { Link } from "wouter";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Code2,
  Headphones,
  MessageSquare,
  Mic,
  PhoneCall,
  Radio,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthStorage } from "@/lib/auth-storage";
import { usePlatformCurrency } from "@/hooks/usePlatformCurrency";

const HERO_WORDS = [
  "AI Voice Agents",
  "Human Softphone",
  "Live Takeover",
  "WhatsApp Automation",
];

export function HeroSection() {
  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();
  const { formatPrice } = usePlatformCurrency();

  const [wordIdx, setWordIdx] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setWordIdx((i) => (i + 1) % HERO_WORDS.length), 2800);
    return () => clearInterval(id);
  }, []);

  const { data: creditPackages } = useQuery<
    Array<{ credits: number; price: string; razorpayPrice?: string | null; isActive?: boolean }>
  >({
    queryKey: ["/api/credit-packages"],
  });

  const starterPack = (creditPackages || [])
    .filter((p) => p.isActive !== false && Number(p.credits) > 0)
    .sort((a, b) => Number(a.razorpayPrice || a.price) - Number(b.razorpayPrice || b.price))[0];

  const starterText = starterPack
    ? `Lifetime credits starting at ${formatPrice(Number(starterPack.razorpayPrice || starterPack.price))}`
    : "Pay-as-you-go lifetime calling credits • No monthly lock-in";

  return (
    <section className="relative overflow-hidden bg-[#060a14] text-white pt-28 pb-20 lg:pt-36 lg:pb-28">
      {/* Ambient Radial Glows */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 h-[540px] w-[900px] rounded-full bg-indigo-600/20 blur-[140px]" />
        <div className="absolute top-40 -right-24 h-[380px] w-[380px] rounded-full bg-emerald-500/15 blur-[120px]" />
        <div className="absolute bottom-0 -left-24 h-[340px] w-[340px] rounded-full bg-cyan-500/15 blur-[120px]" />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
            backgroundSize: "56px 56px",
          }}
        />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left Copy Column */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55 }}
            className="lg:col-span-6 space-y-6 text-center lg:text-left"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.06] border border-white/15 text-xs font-medium text-indigo-200 backdrop-blur-md">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              AI Calling • Human Dialer • Live Takeover • WhatsApp API
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-extrabold tracking-tight leading-[1.08] text-white">
              Scale Every Business Call with{" "}
              <span className="block mt-1 bg-gradient-to-r from-indigo-400 via-cyan-300 to-emerald-400 bg-clip-text text-transparent">
                {HERO_WORDS[wordIdx]}
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-300 max-w-xl mx-auto lg:mx-0 leading-relaxed">
              Launch natural Hindi, English &amp; multilingual AI voice agents, let your team call from our browser softphone, silently monitor live calls with 1-click human takeover, auto-record to cloud MP3, and trigger mid-call WhatsApp messages — all from one unified platform.
            </p>

            {/* Primary & Secondary CTAs */}
            <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3.5 pt-1">
              <Link href={isAuthenticated ? (isAdmin ? "/admin" : "/app") : "/register"}>
                <Button
                  size="lg"
                  className="w-full sm:w-auto rounded-full h-12 px-7 text-sm font-bold bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-500 hover:opacity-95 text-white shadow-[0_10px_35px_rgba(99,102,241,0.4)]"
                  data-testid="hero-cta-primary"
                >
                  {isAuthenticated ? "Open Your Dashboard" : "Start Calling Now"}
                  <ArrowRight className="h-4 w-4 ml-2" />
                </Button>
              </Link>

              <Link href="/doc">
                <Button
                  size="lg"
                  variant="outline"
                  className="w-full sm:w-auto rounded-full h-12 px-6 text-sm font-semibold border-white/20 bg-white/[0.04] hover:bg-white/[0.1] text-white"
                  data-testid="hero-cta-docs"
                >
                  <Code2 className="h-4 w-4 mr-2 text-emerald-400" />
                  Developer API Docs
                </Button>
              </Link>
            </div>

            {/* Trust Strip */}
            <div className="pt-3 flex flex-wrap items-center justify-center lg:justify-start gap-x-5 gap-y-2 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                {starterText}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Auto MP3 Recording &amp; AI Lead Score
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Role-Based Employee Panel
              </span>
            </div>
          </motion.div>

          {/* Right Column: Live Interactive Command Center Mockup */}
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.1 }}
            className="lg:col-span-6"
          >
            <div className="relative rounded-3xl border border-white/15 bg-gradient-to-b from-slate-900/95 to-[#090e1c]/95 p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop-blur-xl">
              {/* Top Window Bar */}
              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
                    <Radio className="h-4 w-4 animate-pulse" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-white flex items-center gap-2">
                      Live AI Call Monitor
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                        IN PROGRESS • 01:24
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 font-mono">
                      +91 98765 43210 • Sales Qualification AI (Standard 1.5x)
                    </div>
                  </div>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 bg-indigo-500/15 border border-indigo-400/30 px-2.5 py-1 rounded-full">
                  <Sparkles className="h-3 w-3" /> Hot Lead
                </span>
              </div>

              {/* Live Waveform + Transcript */}
              <div className="my-4 rounded-2xl bg-black/40 border border-white/10 p-4 space-y-3">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5 text-cyan-300 font-medium">
                    <Volume2 className="h-3.5 w-3.5" />
                    Dual-Track Live Audio + Auto MP3 Recording
                  </span>
                  <span className="font-mono text-emerald-400">24 kbps R2 Cloud</span>
                </div>

                {/* Animated Sound Bars */}
                <div className="flex items-center gap-1 h-9 px-1">
                  {[35, 65, 90, 50, 80, 40, 95, 70, 45, 85, 60, 30, 75, 92, 55, 40, 82, 68, 48, 76, 58, 38, 86, 52].map(
                    (h, i) => (
                      <motion.div
                        key={i}
                        animate={{ scaleY: [0.4, 1, 0.5] }}
                        transition={{ duration: 1.1 + (i % 5) * 0.2, repeat: Infinity, ease: "easeInOut" }}
                        style={{ height: `${h}%` }}
                        className="flex-1 rounded-full bg-gradient-to-t from-indigo-500 via-cyan-400 to-emerald-400 opacity-85"
                      />
                    )
                  )}
                </div>

                {/* Live Transcript Snippet */}
                <div className="space-y-2 text-xs pt-1">
                  <div className="flex gap-2">
                    <span className="font-semibold text-indigo-300 shrink-0">AI:</span>
                    <span className="text-slate-200">
                      "I just sent our pricing brochure and demo link to your WhatsApp! Would you like to speak with our senior manager right now?"
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold text-emerald-300 shrink-0">Customer:</span>
                    <span className="text-slate-300">
                      "Got it on WhatsApp! Yes, please connect me."
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Chips Row */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white/[0.06] border border-white/10 p-2.5 flex items-center gap-2">
                  <Headphones className="h-4 w-4 text-indigo-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-white truncate">Silent Listen</div>
                    <div className="text-[10px] text-slate-400 truncate">Supervisor QA</div>
                  </div>
                </div>
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 p-2.5 flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-amber-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-amber-200 truncate">Take Over</div>
                    <div className="text-[10px] text-amber-300/80 truncate">1-Click Barge-In</div>
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 p-2.5 flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-emerald-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-emerald-200 truncate">WhatsApp ✓</div>
                    <div className="text-[10px] text-emerald-300/80 truncate">Sent Mid-Call</div>
                  </div>
                </div>
              </div>

              {/* Bottom Feature Pills */}
              <div className="mt-4 pt-3.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <PhoneCall className="h-3.5 w-3.5 text-cyan-400" />
                  Custom Hold Music
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-indigo-400" />
                  Employee RBAC &amp; Caps
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  REST API + Webhooks
                </span>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Bottom Stats Bar */}
        <div className="mt-16 pt-8 border-t border-white/10 grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
          {[
            { value: "< 400ms", label: "Ultra-Low Voice Latency" },
            { value: "3 Tiers", label: "Low-Cost 1x • Std 1.5x • HD 2x" },
            { value: "100%", label: "Auto MP3 Recording & AI Summary" },
            { value: "24/7", label: "AI + Human Softphone Hybrid" },
          ].map((stat) => (
            <div key={stat.label} className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold bg-gradient-to-r from-white to-slate-300 bg-clip-text text-transparent">
                {stat.value}
              </div>
              <div className="text-xs text-slate-400">{stat.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
