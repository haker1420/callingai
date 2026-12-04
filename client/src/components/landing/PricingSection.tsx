import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, Loader2, Star, Sparkles, Zap, Volume2, Building2, ArrowRight, Coins, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { usePlatformCurrency } from "@/hooks/usePlatformCurrency";

interface CreditPackage {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: string;
  razorpayPrice: string | null;
  isActive: boolean;
}

const FALLBACK_PACKAGES: CreditPackage[] = [
  {
    id: "starter-500",
    name: "Starter",
    description: "Best for testing AI voice agents & small business calling",
    credits: 500,
    price: "999",
    razorpayPrice: "999",
    isActive: true,
  },
  {
    id: "growth-1500",
    name: "Growth",
    description: "Ideal for daily lead qualification & follow-up campaigns",
    credits: 1500,
    price: "2799",
    razorpayPrice: "2799",
    isActive: true,
  },
  {
    id: "business-3500",
    name: "Business",
    description: "Built for active sales teams & multi-agent workflows",
    credits: 3500,
    price: "5999",
    razorpayPrice: "5999",
    isActive: true,
  },
  {
    id: "scale-8000",
    name: "Scale",
    description: "High-volume outbound campaigns & inbound support desks",
    credits: 8000,
    price: "12999",
    razorpayPrice: "12999",
    isActive: true,
  },
  {
    id: "pro-volume-20000",
    name: "Pro Volume",
    description: "Maximum savings for agencies, BPOs & heavy API callers",
    credits: 20000,
    price: "29999",
    razorpayPrice: "29999",
    isActive: true,
  },
];

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.08,
      delayChildren: 0.05,
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 24 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.5,
      ease: [0.25, 0.4, 0.25, 1],
    },
  },
};

export function PricingSection() {
  const [, setLocation] = useLocation();
  const shouldReduceMotion = useReducedMotion();
  const { toast } = useToast();
  const isAuthenticated = AuthStorage.isAuthenticated();
  const { currencySymbol, formatPrice } = usePlatformCurrency();

  const [enterpriseDialogOpen, setEnterpriseDialogOpen] = useState(false);
  const [submittingEnterprise, setSubmittingEnterprise] = useState(false);
  const [enterpriseForm, setEnterpriseForm] = useState({
    name: "",
    company: "",
    email: "",
    phone: "",
    estimatedCredits: "50,000+ Credits / month",
    message: "",
  });

  const { data: fetchedPackages, isLoading } = useQuery<CreditPackage[]>({
    queryKey: ["/api/credit-packages"],
  });

  const packages =
    fetchedPackages && fetchedPackages.length > 0
      ? [...fetchedPackages]
          .filter((p) => p.isActive !== false)
          .sort((a, b) => a.credits - b.credits)
      : FALLBACK_PACKAGES;

  const handleSelectPlan = () => {
    setLocation(isAuthenticated ? "/app/billing" : "/login");
  };

  const handleEnterpriseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enterpriseForm.name.trim() || !enterpriseForm.email.trim()) {
      toast({
        title: "Missing Details",
        description: "Please enter your name and work email.",
        variant: "destructive",
      });
      return;
    }

    setSubmittingEnterprise(true);
    try {
      const res = await fetch("/api/enterprise-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(enterpriseForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit enterprise inquiry");
      }
      toast({
        title: "Enterprise Inquiry Received",
        description: "Our sales team will reach out shortly with custom pricing and dedicated SIP channels.",
      });
      setEnterpriseDialogOpen(false);
      setEnterpriseForm({
        name: "",
        company: "",
        email: "",
        phone: "",
        estimatedCredits: "50,000+ Credits / month",
        message: "",
      });
    } catch (error: any) {
      toast({
        title: "Submission Failed",
        description: error.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingEnterprise(false);
    }
  };

  return (
    <section
      id="pricing"
      className="py-14 sm:py-20 md:py-24 lg:py-28 bg-background"
      data-testid="pricing-section"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center space-y-3 sm:space-y-4 mb-10 md:mb-12"
        >
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-semibold uppercase tracking-wider">
            <Coins className="h-3.5 w-3.5" />
            Lifetime Credits • Zero Monthly Subscription
          </div>
          <h2
            className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight"
            data-testid="pricing-headline"
          >
            Simple, Lifetime{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-purple-600 dark:from-indigo-400 dark:to-purple-400">
              Credit Pricing
            </span>
          </h2>
          <p
            className="text-sm sm:text-base md:text-lg text-muted-foreground max-w-2xl mx-auto"
            data-testid="pricing-subheadline"
          >
            Start from just {formatPrice(parseFloat(packages[0]?.razorpayPrice || packages[0]?.price || "999"))} for {(packages[0]?.credits || 500).toLocaleString()} lifetime calling credits. Credits never expire and are only deducted during live AI conversations.
          </p>
        </motion.div>

        {/* 3-Tier Audio Credit Rate Strip + Mobile Number Rental */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-10 max-w-6xl mx-auto">
          <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex items-start gap-3">
            <div className="h-10 w-10 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-foreground">Low Cost (Economy)</span>
                <Badge variant="outline" className="text-[11px] border-emerald-500/40 text-emerald-700 dark:text-emerald-400 font-semibold">
                  1 Credit / min
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Cost-optimized modular STT + LLM + TTS voice pipeline for bulk outreach & reminders.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 flex items-start gap-3">
            <div className="h-10 w-10 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-foreground">Standard (Mid)</span>
                <Badge variant="outline" className="text-[11px] border-indigo-500/40 text-indigo-700 dark:text-indigo-400 font-semibold">
                  1.5 Credits / min
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Natural real-time native audio for sales, support, lead qualification & bookings.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-purple-200/80 dark:border-purple-900/60 bg-purple-50/50 dark:bg-purple-950/20 p-4 flex items-start gap-3">
            <div className="h-10 w-10 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
              <Volume2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-foreground">High Audio (HD)</span>
                <Badge variant="outline" className="text-[11px] border-purple-500/40 text-purple-700 dark:text-purple-400 font-semibold">
                  2 Credits / min
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Studio-grade expressive voice with ultra-low latency for VIP & enterprise calls.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 p-4 flex items-start gap-3">
            <div className="h-10 w-10 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Phone className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-foreground">Mobile Number Rental</span>
                <Badge variant="outline" className="text-[11px] border-amber-500/40 text-amber-700 dark:text-amber-400 font-semibold">
                  249 Credits / 28 days
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Instant +91 business number from credits. Auto-renews every 28 days; paused if balance is low.
              </p>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <motion.div
            variants={shouldReduceMotion ? undefined : containerVariants}
            initial={shouldReduceMotion ? { opacity: 1 } : "hidden"}
            whileInView="visible"
            viewport={{ once: true, margin: "-60px" }}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            {packages.map((pkg, index) => {
              const displayPrice = parseFloat(pkg.razorpayPrice || pkg.price || "0");
              const isPopular = index === 1;
              const lowMins = Math.floor(pkg.credits / 1);
              const midMins = Math.floor(pkg.credits / 1.5);
              const hdMins = Math.floor(pkg.credits / 2);

              const planPerks: string[][] = [
                [
                  `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                  "Inbound & Outbound AI Calling",
                  "3 Voice Quality Tiers Included",
                  "Lifetime validity — never expires",
                ],
                [
                  `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                  "Save 7% per credit vs Starter",
                  "Developer REST API & Webhooks",
                  "Real-time Call Logs & Transcripts",
                ],
                [
                  `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                  "Save 14% per credit vs Starter",
                  "Bulk Campaigns & Multi-Agent Routing",
                  "Custom Mid-Call API Tools & CRM Sync",
                ],
                [
                  `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                  "Save 19% per credit vs Starter",
                  "High Concurrency Outbound & Inbound",
                  "Priority Queue & Dedicated Support",
                ],
                [
                  `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                  "Save 25% — Lowest per-credit rate",
                  "Full API, Webhooks & Custom Tools",
                  "Dedicated Account Onboarding",
                ],
              ];
              const perks = planPerks[index] || planPerks[planPerks.length - 1];
              const saveBadges = ["", "Save 7%", "Save 14%", "Save 19%", "Save 25%"];
              const saveBadge = saveBadges[index] || "";

              return (
                <motion.div
                  key={pkg.id}
                  variants={shouldReduceMotion ? undefined : itemVariants}
                  className={`relative rounded-2xl border bg-card transition-all duration-300 hover:shadow-xl flex flex-col justify-between overflow-hidden ${
                    isPopular
                      ? "border-indigo-500 dark:border-indigo-400 ring-2 ring-indigo-500/20 shadow-lg"
                      : "border-border hover:border-indigo-400/50"
                  }`}
                  data-testid={`landing-card-package-${pkg.id}`}
                >
                  {isPopular && (
                    <div className="bg-gradient-to-r from-indigo-600 to-purple-600 text-white text-xs font-semibold text-center py-1.5 flex items-center justify-center gap-1">
                      <Star className="h-3.5 w-3.5 fill-current" />
                      Most Popular
                    </div>
                  )}
                  <div className="p-6 flex flex-col flex-1 justify-between space-y-6">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h3 className="text-xl font-bold text-foreground">{pkg.name}</h3>
                        {saveBadge && (
                          <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold">
                            {saveBadge}
                          </Badge>
                        )}
                      </div>
                      {pkg.description && (
                        <p className="text-xs text-muted-foreground min-h-[32px]">
                          {pkg.description}
                        </p>
                      )}

                      <div className="mt-5 mb-2 flex items-baseline gap-1.5">
                        <span className="text-4xl font-extrabold tracking-tight text-foreground">
                          {formatPrice(displayPrice)}
                        </span>
                        <span className="text-xs text-muted-foreground font-medium">one-time</span>
                      </div>

                      <div className="flex items-baseline justify-between mb-4 pb-4 border-b border-border/60">
                        <span className="text-lg font-bold text-indigo-600 dark:text-indigo-400">
                          {pkg.credits.toLocaleString()} Credits
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {currencySymbol}{(displayPrice / pkg.credits).toFixed(2)} / credit
                        </span>
                      </div>

                      <ul className="space-y-2.5 text-sm text-muted-foreground">
                        {perks.map((perk, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <Check
                              className={`h-4 w-4 shrink-0 mt-0.5 ${
                                idx === 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-indigo-500"
                              }`}
                            />
                            <span
                              className={
                                idx === 0 ? "font-medium text-foreground" : ""
                              }
                            >
                              {perk}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <Button
                      size="lg"
                      onClick={handleSelectPlan}
                      className={`w-full font-semibold ${
                        isPopular
                          ? "bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white shadow-md"
                          : ""
                      }`}
                      variant={isPopular ? "default" : "outline"}
                      data-testid={`button-landing-buy-${pkg.id}`}
                    >
                      Get {pkg.credits.toLocaleString()} Credits
                      <ArrowRight className="h-4 w-4 ml-1.5" />
                    </Button>
                  </div>
                </motion.div>
              );
            })}

            {/* 6th Card: Enterprise Custom Plan */}
            <motion.div
              variants={shouldReduceMotion ? undefined : itemVariants}
              className="relative rounded-2xl border border-slate-700 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white shadow-xl flex flex-col justify-between overflow-hidden"
              data-testid="landing-card-enterprise"
            >
              <div className="bg-white/10 text-indigo-200 text-xs font-semibold text-center py-1.5 flex items-center justify-center gap-1">
                <Building2 className="h-3.5 w-3.5" />
                Enterprise & Call Centers
              </div>
              <div className="p-6 flex flex-col flex-1 justify-between space-y-6">
                <div>
                  <h3 className="text-xl font-bold text-white mb-1.5">Enterprise</h3>
                  <p className="text-xs text-slate-300 min-h-[32px]">
                    Custom high-volume credit bundles, dedicated SIP trunks & SLA for BPOs and enterprises
                  </p>

                  <div className="mt-5 mb-2 flex items-baseline gap-1.5">
                    <span className="text-4xl font-extrabold tracking-tight text-white">
                      Custom
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between mb-4 pb-4 border-b border-white/15">
                    <span className="text-lg font-bold text-indigo-300">
                      50,000+ Credits
                    </span>
                    <span className="text-xs text-slate-300">Volume pricing</span>
                  </div>

                  <ul className="space-y-2.5 text-sm text-slate-200">
                    {[
                      "Lowest custom per-credit rate",
                      "Dedicated SIP Channels & Caller IDs",
                      "Custom STT / LLM / TTS Model Tuning",
                      "24/7 SLA, White-Label & Dedicated Engineer",
                    ].map((perk, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Button
                  size="lg"
                  className="w-full bg-white text-slate-900 hover:bg-slate-100 font-semibold"
                  onClick={() => setEnterpriseDialogOpen(true)}
                  data-testid="button-landing-enterprise"
                >
                  <Building2 className="h-4 w-4 mr-1.5" />
                  Request Enterprise Quote
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </div>

      {/* Enterprise Quote Modal */}
      <Dialog open={enterpriseDialogOpen} onOpenChange={setEnterpriseDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-indigo-600" />
              Enterprise Custom Quote
            </DialogTitle>
            <DialogDescription>
              Tell us about your monthly calling volume. We will design a custom credit package with dedicated SIP channels and SLA.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEnterpriseSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="landing-ent-name">Full Name *</Label>
                <Input
                  id="landing-ent-name"
                  required
                  value={enterpriseForm.name}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Your name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="landing-ent-company">Company</Label>
                <Input
                  id="landing-ent-company"
                  value={enterpriseForm.company}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, company: e.target.value }))}
                  placeholder="Company name"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="landing-ent-email">Work Email *</Label>
                <Input
                  id="landing-ent-email"
                  type="email"
                  required
                  value={enterpriseForm.email}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="you@company.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="landing-ent-phone">Phone / WhatsApp</Label>
                <Input
                  id="landing-ent-phone"
                  value={enterpriseForm.phone}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="+91 98765 43210"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="landing-ent-vol">Estimated Volume</Label>
              <Input
                id="landing-ent-vol"
                value={enterpriseForm.estimatedCredits}
                onChange={(e) => setEnterpriseForm((p) => ({ ...p, estimatedCredits: e.target.value }))}
                placeholder="e.g. 50,000+ Credits / month"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="landing-ent-msg">Requirements / Use Case</Label>
              <Textarea
                id="landing-ent-msg"
                rows={3}
                value={enterpriseForm.message}
                onChange={(e) => setEnterpriseForm((p) => ({ ...p, message: e.target.value }))}
                placeholder="Tell us about your concurrency, SIP trunk, API, or language needs..."
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEnterpriseDialogOpen(false)}
                disabled={submittingEnterprise}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submittingEnterprise}>
                {submittingEnterprise ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  "Submit Inquiry"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export default PricingSection;
