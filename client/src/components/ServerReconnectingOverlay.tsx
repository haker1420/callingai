import { useEffect, useState, useCallback } from "react";
import { RefreshCw, ShieldCheck, Sparkles, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { queryClient } from "@/lib/queryClient";

export function notifyServerTemporarilyDown() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("callingai:server-down"));
  }
}

export function ServerReconnectingOverlay() {
  const [isDown, setIsDown] = useState(false);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const checkHealth = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch("/api/settings/public", { cache: "no-store" });
      if (res.ok) {
        setIsDown(false);
        setAttempt(0);
        queryClient.invalidateQueries();
      } else {
        setAttempt((a) => a + 1);
      }
    } catch {
      setAttempt((a) => a + 1);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const onDown = () => {
      setIsDown(true);
    };
    window.addEventListener("callingai:server-down", onDown);
    return () => window.removeEventListener("callingai:server-down", onDown);
  }, []);

  useEffect(() => {
    if (!isDown) return;
    const timer = setInterval(() => {
      checkHealth();
    }, 3000);
    return () => clearInterval(timer);
  }, [isDown, checkHealth]);

  if (!isDown) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/95 backdrop-blur-md p-4">
      <div className="w-full max-w-md rounded-2xl border bg-card shadow-2xl p-7 text-center space-y-5">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-indigo-500/15 to-emerald-500/15 border border-indigo-500/30 flex items-center justify-center relative">
          <WifiOff className="h-6 w-6 text-indigo-500" />
          <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-amber-500" />
          </span>
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-[11px] font-semibold">
            <Sparkles className="h-3 w-3" />
            Temporary Maintenance / Server Restart
          </div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            We&apos;ll Be Right Back
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            CallingAI is applying a quick system update or reconnecting. Your account, credits, and active data are completely safe.
          </p>
        </div>

        <div className="rounded-xl bg-muted/40 border px-4 py-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <RefreshCw className={`h-3.5 w-3.5 text-indigo-500 ${checking ? "animate-spin" : ""}`} />
          <span>
            {checking
              ? "Checking server connection..."
              : `Reconnecting automatically every 3 seconds${attempt > 0 ? ` (check #${attempt})` : ""}...`}
          </span>
        </div>

        <div className="flex flex-col gap-2.5">
          <Button
            onClick={checkHealth}
            disabled={checking}
            className="w-full bg-gradient-to-r from-indigo-600 to-emerald-600 hover:opacity-95 text-white font-semibold"
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${checking ? "animate-spin" : ""}`} />
            {checking ? "Reconnecting..." : "Retry Now"}
          </Button>
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span>You will stay signed in once connection resumes</span>
          </div>
        </div>
      </div>
    </div>
  );
}
