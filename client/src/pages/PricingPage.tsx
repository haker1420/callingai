import { motion } from "framer-motion";
import { Check, ArrowRight, Zap, Sparkles, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import { SEOHead } from "@/components/landing/SEOHead";
import { PricingSection } from "@/components/landing/PricingSection";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useBranding } from "@/components/BrandingProvider";
import { useSeoSettings } from "@/hooks/useSeoSettings";
import { usePlatformCurrency } from "@/hooks/usePlatformCurrency";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const TIER_COMPARISON = [
  {
    feature: "Credit Rate per Minute",
    low: "1 Credit / min",
    mid: "1.5 Credits / min",
    hd: "2 Credits / min",
  },
  {
    feature: "Voice Architecture",
    low: "Modular STT + LLM + TTS",
    mid: "Real-Time Native Audio AI",
    hd: "Studio Expressive Live Audio",
  },
  {
    feature: "Minutes per 500 Credits (₹999)",
    low: "Up to 500 mins",
    mid: "Up to 333 mins",
    hd: "Up to 250 mins",
  },
  {
    feature: "Best For",
    low: "Bulk outreach, reminders, surveys",
    mid: "Sales, lead qualification, support",
    hd: "VIP clients, complex negotiations",
  },
  {
    feature: "Inbound & Outbound Calling",
    low: "Included",
    mid: "Included",
    hd: "Included",
  },
  {
    feature: "Developer REST API & Webhooks",
    low: "Included",
    mid: "Included",
    hd: "Included",
  },
  {
    feature: "Live Mid-Call HTTP Tools",
    low: "Included",
    mid: "Included",
    hd: "Included",
  },
  {
    feature: "Recordings & AI Transcripts",
    low: "Included",
    mid: "Included",
    hd: "Included",
  },
];

const FAQS = [
  {
    q: "Do my calling credits ever expire?",
    a: "No! Every credit pack comes with lifetime validity. There are zero monthly subscription fees — your credits stay in your account until you use them on live AI calls.",
  },
  {
    q: "How are credits deducted during a call?",
    a: "Credits are only deducted when a call connects and live AI conversation happens (> 0 seconds), billed per started minute according to the agent's selected audio quality tier: Low Cost (1 credit/min), Standard (1.5 credits/min), or High Audio HD (2 credits/min). Unanswered or failed calls cost 0 credits.",
  },
  {
    q: "Can I mix Low Cost, Standard, and High Audio agents in the same account?",
    a: "Yes! All your agents share the same lifetime credit wallet. You can assign Low Cost (1 credit/min) to bulk reminder agents and Standard or High Audio HD to sales/support agents.",
  },
  {
    q: "Are REST API, Webhooks, and Mid-Call Tools included?",
    a: "Yes. Every plan includes full access to our Developer API (https://api.callingai.in/v1), HMAC-signed call webhooks, dynamic prompt variables, and custom mid-call HTTP tools.",
  },
  {
    q: "How do Enterprise custom plans work?",
    a: "If you need 50,000+ credits per month, dedicated concurrent SIP channels, custom Caller IDs, or SLA guarantees, click Request Enterprise Quote and our team will prepare custom volume pricing.",
  },
];

export default function PricingPage() {
  const { branding } = useBranding();
  const { data: seoSettings } = useSeoSettings();
  const { formatPrice } = usePlatformCurrency();
  const { data: creditPackages } = useQuery<Array<{ credits: number; price: string; razorpayPrice?: string | null; isActive?: boolean }>>({
    queryKey: ["/api/credit-packages"],
    staleTime: 60_000,
  });
  const starterPkg = creditPackages && creditPackages.length > 0
    ? [...creditPackages].filter((p) => p.isActive !== false).sort((a, b) => a.credits - b.credits)[0]
    : null;
  const starterPrice = parseFloat(starterPkg?.razorpayPrice || starterPkg?.price || "999");
  const starterCredits = starterPkg?.credits || 500;
  const starterPriceFormatted = formatPrice(starterPrice);

  const comparisonRows = TIER_COMPARISON.map((row) =>
    row.feature.startsWith("Minutes per 500 Credits")
      ? {
          ...row,
          feature: `Minutes per ${starterCredits.toLocaleString()} Credits (${starterPriceFormatted})`,
          low: `Up to ${Math.floor(starterCredits / 1).toLocaleString()} mins`,
          mid: `Up to ${Math.floor(starterCredits / 1.5).toLocaleString()} mins`,
          hd: `Up to ${Math.floor(starterCredits / 2).toLocaleString()} mins`,
        }
      : row
  );

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title={`Pricing - Lifetime AI Calling Credits | ${branding.app_name || "CallingAI"}`}
        description={`Simple lifetime credit pricing starting at ${starterPriceFormatted} for ${starterCredits.toLocaleString()} credits. Zero monthly subscriptions. Choose between Low Cost (1 cr/min), Standard (1.5 cr/min), and High Audio HD (2 cr/min).`}
        canonicalUrl={seoSettings?.canonicalBaseUrl ? `${seoSettings.canonicalBaseUrl}/pricing` : undefined}
        ogSiteName={branding.app_name}
      />

      <Navbar />

      <main className="flex-1 pt-20">
        {/* Main Lifetime Credit Plans + 3-Tier Strip + Enterprise Card */}
        <PricingSection />

        {/* 3-Tier Audio Comparison Table */}
        <section className="py-16 bg-muted/30 border-y border-border/60">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="text-center mb-10"
            >
              <h2 className="text-2xl sm:text-3xl font-bold text-foreground">
                Compare AI Voice Quality Tiers
              </h2>
              <p className="text-muted-foreground mt-2 text-sm sm:text-base">
                Pick the right balance of cost and expressiveness for every agent you build
              </p>
            </motion.div>

            <div className="bg-card rounded-2xl border border-border overflow-x-auto shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th className="text-left p-4 font-semibold text-foreground">Capability</th>
                    <th className="text-center p-4 font-semibold text-emerald-700 dark:text-emerald-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Zap className="h-4 w-4" /> Low Cost
                      </span>
                    </th>
                    <th className="text-center p-4 font-semibold text-indigo-700 dark:text-indigo-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4" /> Standard
                      </span>
                    </th>
                    <th className="text-center p-4 font-semibold text-purple-700 dark:text-purple-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Volume2 className="h-4 w-4" /> High Audio HD
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {comparisonRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-muted/20 transition-colors">
                      <td className="p-4 font-medium text-foreground">{row.feature}</td>
                      <td className="p-4 text-center text-muted-foreground">
                        {row.low === "Included" ? (
                          <Check className="h-4 w-4 text-emerald-500 mx-auto" />
                        ) : (
                          row.low
                        )}
                      </td>
                      <td className="p-4 text-center font-medium text-foreground">
                        {row.mid === "Included" ? (
                          <Check className="h-4 w-4 text-indigo-500 mx-auto" />
                        ) : (
                          row.mid
                        )}
                      </td>
                      <td className="p-4 text-center text-muted-foreground">
                        {row.hd === "Included" ? (
                          <Check className="h-4 w-4 text-purple-500 mx-auto" />
                        ) : (
                          row.hd
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section className="py-16 md:py-24">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold text-foreground">
                Frequently Asked Questions
              </h2>
              <p className="text-muted-foreground mt-2 text-sm sm:text-base">
                Everything you need to know about lifetime credits & billing
              </p>
            </div>

            <Accordion type="single" collapsible className="space-y-3">
              {FAQS.map((item, idx) => (
                <AccordionItem
                  key={idx}
                  value={`faq-${idx}`}
                  className="border border-border rounded-xl px-5 bg-card"
                >
                  <AccordionTrigger className="text-left font-semibold text-foreground hover:no-underline">
                    {item.q}
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground leading-relaxed">
                    {item.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>

            <div className="mt-14 text-center rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 p-8 text-white shadow-xl">
              <h3 className="text-2xl font-bold mb-2">Ready to launch your AI Voice Agent?</h3>
              <p className="text-indigo-100 text-sm sm:text-base mb-6 max-w-xl mx-auto">
                Start with {starterCredits.toLocaleString()} lifetime calling credits for {starterPriceFormatted}. Connect inbound &amp; outbound calls in minutes.
              </p>
              <Link href="/login">
                <Button size="lg" className="bg-white text-indigo-700 hover:bg-indigo-50 font-semibold rounded-full px-8">
                  Get Started Now
                  <ArrowRight className="h-4 w-4 ml-2" />
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
