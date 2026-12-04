import { SEOHead } from "@/components/landing/SEOHead";
import { Navbar } from "@/components/landing/Navbar";
import { HeroSection } from "@/components/landing/HeroSection";
import { PlatformCapabilitiesSection } from "@/components/landing/PlatformCapabilitiesSection";
import { UseCasesSection } from "@/components/landing/UseCasesSection";
import { PricingSection } from "@/components/landing/PricingSection";
import { ContactSection } from "@/components/landing/ContactSection";
import { CTASection } from "@/components/landing/CTASection";
import { Footer } from "@/components/landing/Footer";
import { useBranding } from "@/components/BrandingProvider";
import { useSeoSettings } from "@/hooks/useSeoSettings";

export default function LandingPage() {
  const { branding } = useBranding();
  const { data: seoSettings } = useSeoSettings();

  const defaultKeywords = [
    "CallingAI",
    "AI voice agents",
    "automated calling",
    "human softphone dialer",
    "live call takeover",
    "WhatsApp calling automation",
    "AI calling credits",
    "call recording AI summary",
    "employee call center panel",
    "voice AI India",
    "voice API",
  ];

  const seoTitle = seoSettings?.defaultTitle || "AI Voice Agents, Human Softphone & WhatsApp Calling Platform";
  const seoDescription =
    seoSettings?.defaultDescription ||
    branding.app_tagline ||
    "Automate outbound & inbound phone calls with AI voice agents, browser human dialer, silent listen-in & live takeover, Cloudflare R2 MP3 recordings, employee role management, and WhatsApp API.";
  const seoKeywords =
    seoSettings?.defaultKeywords && seoSettings.defaultKeywords.length > 0
      ? seoSettings.defaultKeywords
      : defaultKeywords;

  return (
    <div className="min-h-screen bg-background" data-testid="landing-page">
      <SEOHead
        title={seoTitle}
        description={seoDescription}
        canonicalUrl={seoSettings?.canonicalBaseUrl || undefined}
        ogImage={seoSettings?.defaultOgImage || undefined}
        ogSiteName={branding.app_name}
        keywords={seoKeywords}
        twitterSite={seoSettings?.twitterHandle || undefined}
        twitterCreator={seoSettings?.twitterHandle || undefined}
        googleVerification={seoSettings?.googleVerification || undefined}
        bingVerification={seoSettings?.bingVerification || undefined}
        facebookAppId={seoSettings?.facebookAppId || undefined}
        structuredDataOrg={seoSettings?.structuredDataOrg}
        structuredDataFaq={seoSettings?.structuredDataFaq}
        structuredDataProduct={seoSettings?.structuredDataProduct}
      />

      <Navbar />

      <main>
        <HeroSection />

        <PlatformCapabilitiesSection />

        <section id="use-cases">
          <UseCasesSection />
        </section>

        <section id="pricing">
          <PricingSection />
        </section>

        <section id="contact">
          <ContactSection />
        </section>

        <CTASection />
      </main>

      <Footer />
    </div>
  );
}
