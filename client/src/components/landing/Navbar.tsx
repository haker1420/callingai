import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X, ArrowRight, Code2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/components/BrandingProvider";
import { AuthStorage } from "@/lib/auth-storage";
import { LandingLanguageSelector } from "@/components/LandingLanguageSelector";

export function Navbar() {
  const [location, setLocation] = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const previousOverflow = useRef<string>("");
  const { branding } = useBranding();

  const isDarkHeroRoute = location === "/" || location === "/features";
  const currentLogo =
    branding.logo_url_dark || branding.logo_url || branding.logo_url_light;

  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();

  const navLinks = [
    { href: "/#platform", label: "Features", isAnchor: true },
    { href: "/use-cases", label: "Use Cases" },
    { href: "/pricing", label: "Pricing" },
    { href: "/doc", label: "API Docs", icon: Code2, external: false },
    { href: "/contact", label: "Contact" },
  ];

  const restoreBodyOverflow = useCallback(() => {
    document.body.style.overflow = previousOverflow.current || "unset";
  }, []);

  const lockBodyOverflow = useCallback(() => {
    previousOverflow.current = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }, []);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 18);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location]);

  useEffect(() => {
    if (isMobileMenuOpen) {
      lockBodyOverflow();
    } else {
      restoreBodyOverflow();
    }
    return () => restoreBodyOverflow();
  }, [isMobileMenuOpen, lockBodyOverflow, restoreBodyOverflow]);

  const handleNavClick = (href: string, isAnchor?: boolean) => {
    setIsMobileMenuOpen(false);
    if (isAnchor && href.startsWith("/#")) {
      const targetId = href.slice(2);
      if (location === "/") {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
      }
      setLocation("/");
      setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
      return;
    }
    setLocation(href);
  };

  const useDarkHeader = isDarkHeroRoute || isScrolled;

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
          isScrolled
            ? "bg-[#070b14]/90 backdrop-blur-xl border-b border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.35)]"
            : isDarkHeroRoute
              ? "bg-transparent border-b border-white/5"
              : "bg-background/90 backdrop-blur-xl border-b border-border"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 md:h-[72px] flex items-center justify-between gap-4">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => setLocation("/")}
            className="flex items-center gap-2.5 group focus:outline-none"
            data-testid="navbar-logo"
          >
            {currentLogo ? (
              <img
                src={currentLogo}
                alt={branding.app_name || "CallingAI"}
                className="h-8 md:h-9 w-auto max-w-[160px] object-contain"
              />
            ) : (
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-emerald-400 flex items-center justify-center shadow-lg shadow-indigo-500/30">
                  <Sparkles className="h-5 w-5 text-white" />
                </div>
                <span
                  className={`font-extrabold text-xl tracking-tight ${
                    useDarkHeader ? "text-white" : "text-foreground"
                  }`}
                >
                  {branding.app_name || "CallingAI"}
                </span>
              </div>
            )}
          </button>

          {/* Desktop Navigation Pill */}
          <nav
            className={`hidden lg:flex items-center gap-1 px-2 py-1.5 rounded-full border ${
              useDarkHeader
                ? "bg-white/[0.04] border-white/10"
                : "bg-muted/60 border-border"
            }`}
          >
            {navLinks.map((link) => {
              const active = location === link.href;
              const Icon = link.icon;
              return (
                <button
                  key={link.href}
                  type="button"
                  onClick={() => handleNavClick(link.href, link.isAnchor)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-medium transition-all ${
                    active
                      ? useDarkHeader
                        ? "bg-white/15 text-white"
                        : "bg-background text-foreground shadow-sm"
                      : useDarkHeader
                        ? "text-slate-300 hover:text-white hover:bg-white/[0.08]"
                        : "text-muted-foreground hover:text-foreground hover:bg-background/70"
                  }`}
                >
                  {Icon && <Icon className="h-3.5 w-3.5 text-emerald-400" />}
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Right Actions */}
          <div className="hidden md:flex items-center gap-2.5">
            <LandingLanguageSelector />
            {isAuthenticated ? (
              <Button
                onClick={() => setLocation(isAdmin ? "/admin" : "/app")}
                className="rounded-full px-5 h-10 bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-600 hover:from-indigo-400 hover:to-violet-500 text-white font-semibold shadow-lg shadow-indigo-500/25"
                data-testid="navbar-dashboard-btn"
              >
                Dashboard
                <ArrowRight className="h-4 w-4 ml-1.5" />
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  onClick={() => setLocation("/login")}
                  className={`rounded-full px-4 h-10 font-medium ${
                    useDarkHeader
                      ? "text-slate-200 hover:text-white hover:bg-white/10"
                      : "text-foreground hover:bg-muted"
                  }`}
                  data-testid="navbar-login-btn"
                >
                  Sign In
                </Button>
                <Button
                  onClick={() => setLocation("/register")}
                  className="rounded-full px-5 h-10 bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-500 hover:opacity-95 text-white font-semibold shadow-lg shadow-indigo-500/30"
                  data-testid="navbar-register-btn"
                >
                  Get Started
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              </>
            )}
          </div>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen((v) => !v)}
            className={`lg:hidden p-2 rounded-xl transition-colors ${
              useDarkHeader
                ? "text-white hover:bg-white/10"
                : "text-foreground hover:bg-muted"
            }`}
            aria-label="Toggle Menu"
            data-testid="navbar-mobile-toggle"
          >
            {isMobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <motion.div
              ref={mobileMenuRef}
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 280 }}
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-0 bottom-0 w-72 bg-[#0a0f1d] border-l border-white/10 p-6 pt-20 flex flex-col justify-between text-white"
            >
              <div className="space-y-1.5">
                {navLinks.map((link) => (
                  <button
                    key={link.href}
                    type="button"
                    onClick={() => handleNavClick(link.href, link.isAnchor)}
                    className="w-full text-left px-4 py-3 rounded-xl text-sm font-medium text-slate-200 hover:text-white hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>{link.label}</span>
                    <ArrowRight className="h-4 w-4 opacity-50" />
                  </button>
                ))}
              </div>

              <div className="space-y-2.5 pt-6 border-t border-white/10">
                {isAuthenticated ? (
                  <Button
                    onClick={() => setLocation(isAdmin ? "/admin" : "/app")}
                    className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white"
                  >
                    Open Dashboard
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => setLocation("/login")}
                      className="w-full rounded-xl border-white/20 text-white hover:bg-white/10"
                    >
                      Sign In
                    </Button>
                    <Button
                      onClick={() => setLocation("/register")}
                      className="w-full rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 text-white font-semibold"
                    >
                      Get Started
                    </Button>
                  </>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
