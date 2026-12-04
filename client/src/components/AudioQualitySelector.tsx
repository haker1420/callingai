import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Check, Sparkles, Volume2, Zap } from "lucide-react";

export const LOW_AUDIO_MODEL = "low-cost-pipeline";
export const STANDARD_AUDIO_MODEL = "gemini-2.5-flash-native-audio-latest";
export const HD_AUDIO_MODEL = "gemini-3.8-live";

export interface AudioTierOption {
  id: "low" | "standard" | "hd";
  modelId: string;
  label: string;
  shortLabel: string;
  engineLabel: string;
  ratePerMinute: number;
  rateBadge: string;
  description: string;
  recommended?: boolean;
}

export const DEFAULT_AUDIO_TIERS: AudioTierOption[] = [
  {
    id: "low",
    modelId: LOW_AUDIO_MODEL,
    label: "Economy Audio (Low Cost)",
    shortLabel: "Low Cost",
    engineLabel: "Admin STT + LLM + TTS Pipeline",
    ratePerMinute: 1,
    rateBadge: "1 credit / min",
    description:
      "Most affordable voice pipeline for bulk calls & reminders. Deducts 1 credit per call minute (> 0s charges 1 credit).",
    recommended: false,
  },
  {
    id: "standard",
    modelId: STANDARD_AUDIO_MODEL,
    label: "Standard Audio (Balanced)",
    shortLabel: "Standard Audio",
    engineLabel: "Gemini 2.5 Native Audio",
    ratePerMinute: 1.5,
    rateBadge: "1.5 credits / min",
    description:
      "Fast natural real-time speech with low latency. Deducts 1.5 credits per call minute (> 0s charges 1.5 credits).",
    recommended: true,
  },
  {
    id: "hd",
    modelId: HD_AUDIO_MODEL,
    label: "High Audio (HD Accuracy)",
    shortLabel: "High Audio (HD)",
    engineLabel: "Gemini 3.8 Live Audio",
    ratePerMinute: 2,
    rateBadge: "2 credits / min",
    description:
      "Maximum voice clarity, sharpest accent recognition & highest accuracy. Deducts 2 credits per call minute (> 0s charges 2 credits).",
    recommended: false,
  },
];

export function resolveClientAudioTier(llmModel?: string | null): AudioTierOption {
  const raw = String(llmModel || "").trim().toLowerCase();
  if (raw === "low" || raw === "economy" || raw === "low_cost" || raw.includes("low-cost")) {
    return DEFAULT_AUDIO_TIERS[0];
  }
  if (
    raw === "hd" ||
    raw === "high" ||
    raw === "high_audio" ||
    raw === HD_AUDIO_MODEL ||
    raw.includes("3.8") ||
    raw.includes("3.1-flash-live")
  ) {
    return DEFAULT_AUDIO_TIERS[2];
  }
  return DEFAULT_AUDIO_TIERS[1];
}

export function formatMinutes(value?: number | string | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

interface AudioQualitySelectorProps {
  value?: string | null;
  onChange: (modelId: string) => void;
  compact?: boolean;
}

export default function AudioQualitySelector({
  value,
  onChange,
  compact = false,
}: AudioQualitySelectorProps) {
  const { data: tiers = DEFAULT_AUDIO_TIERS } = useQuery<AudioTierOption[]>({
    queryKey: ["/api/voice-artists/audio-tiers"],
    staleTime: 5 * 60 * 1000,
  });

  const activeTier = resolveClientAudioTier(value);

  return (
    <div className="space-y-2.5" data-testid="audio-quality-selector">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-sm font-medium text-foreground">
          Call Audio Quality &amp; Credit Tier
        </span>
        <span className="text-[11px] text-muted-foreground">
          Billed per started minute (&gt; 0s)
        </span>
      </div>

      <div className={`grid grid-cols-1 ${compact ? "sm:grid-cols-3" : "md:grid-cols-3"} gap-3`}>
        {tiers.map((tier) => {
          const isSelected = activeTier.id === tier.id;
          const isLow = tier.id === "low";
          const isHd = tier.id === "hd";

          const selectedStyles = isLow
            ? "border-amber-500 bg-amber-500/10 dark:bg-amber-500/15 shadow-sm"
            : isHd
              ? "border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/15 shadow-sm"
              : "border-emerald-500 bg-emerald-500/10 dark:bg-emerald-500/15 shadow-sm";

          const iconStyles = isLow
            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
            : isHd
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400"
              : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";

          const checkBg = isLow ? "bg-amber-600" : isHd ? "bg-indigo-600" : "bg-emerald-600";

          const badgeStyles = isLow
            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold text-xs"
            : isHd
              ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-semibold text-xs"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold text-xs";

          return (
            <button
              type="button"
              key={tier.id}
              onClick={() => onChange(tier.modelId)}
              data-testid={`audio-tier-${tier.id}`}
              className={`text-left rounded-xl border-2 p-3.5 transition-all relative flex flex-col justify-between ${
                isSelected
                  ? selectedStyles
                  : "border-border hover:border-muted-foreground/40 bg-card hover:bg-muted/30"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${iconStyles}`}>
                      {isLow ? (
                        <Zap className="h-4 w-4" />
                      ) : isHd ? (
                        <Sparkles className="h-4 w-4" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="font-semibold text-sm text-foreground leading-tight">
                        {tier.label}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {tier.engineLabel}
                      </div>
                    </div>
                  </div>
                  {isSelected && (
                    <span className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 text-white ${checkBg}`}>
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                  <Badge variant="outline" className={badgeStyles}>
                    {tier.rateBadge}
                  </Badge>
                  {isLow && (
                    <Badge variant="secondary" className="text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-0">
                      Best Value
                    </Badge>
                  )}
                  {tier.id === "standard" && (
                    <Badge variant="secondary" className="text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-0">
                      Popular
                    </Badge>
                  )}
                  {isHd && (
                    <Badge variant="secondary" className="text-[10px] bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-0">
                      Highest Accuracy
                    </Badge>
                  )}
                </div>

                <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                  {tier.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
