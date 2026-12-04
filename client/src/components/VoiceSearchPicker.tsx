import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useTranslation } from 'react-i18next';
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Search, ChevronDown, Play, Square, Volume2, Loader2, Check, Sparkles } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { AuthStorage } from "@/lib/auth-storage";

export interface GeminiVoiceArtistItem {
  id: string;
  name: string;
  geminiVoice: string;
  gender: string;
  language: string;
  style: string;
  pitch?: string;
  description?: string;
  isActive?: boolean;
}

interface VoiceSearchPickerProps {
  value: string;
  onChange: (voiceId: string) => void;
  placeholder?: string;
}

function generateAvatarColor(name: string): string {
  const colors = [
    "from-blue-500 to-cyan-500",
    "from-purple-500 to-pink-500",
    "from-emerald-500 to-teal-500",
    "from-orange-500 to-amber-500",
    "from-rose-500 to-pink-500",
    "from-indigo-500 to-purple-500",
    "from-sky-500 to-indigo-500",
    "from-violet-500 to-fuchsia-500",
  ];

  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }

  return colors[Math.abs(hash) % colors.length];
}

function VoiceAvatar({ name }: { name: string }) {
  const colorClass = generateAvatarColor(name);

  return (
    <div className={`w-8 h-8 rounded-full bg-gradient-to-br ${colorClass} flex items-center justify-center flex-shrink-0 shadow-sm`}>
      <Volume2 className="w-4 h-4 text-white" />
    </div>
  );
}

function VoiceItem({
  voice,
  isSelected,
  onSelect,
  onPreview,
  isPlaying,
  isLoadingPreview,
}: {
  voice: GeminiVoiceArtistItem;
  isSelected: boolean;
  onSelect: () => void;
  onPreview: () => void;
  isPlaying: boolean;
  isLoadingPreview: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-colors ${
        isSelected
          ? "bg-indigo-500/10 border border-indigo-500/30"
          : "hover:bg-muted/60"
      }`}
      onClick={onSelect}
      data-testid={`voice-option-${voice.geminiVoice}`}
    >
      <VoiceAvatar name={voice.name} />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-sm truncate">{voice.name}</span>
          {isSelected && <Check className="w-4 h-4 text-indigo-600 flex-shrink-0" />}
        </div>
        <div className="flex items-center gap-1 mt-0.5 flex-wrap">
          {voice.gender && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-normal">
              {voice.gender}
            </Badge>
          )}
          {voice.style && (
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 font-normal">
              {voice.style}
            </Badge>
          )}
          {voice.pitch && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-normal text-muted-foreground">
              {voice.pitch}
            </Badge>
          )}
        </div>
        {voice.description && (
          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
            {voice.description}
          </p>
        )}
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8 flex-shrink-0 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/50"
        title={isPlaying ? "Stop preview" : `Preview ${voice.name}`}
        disabled={isLoadingPreview}
        onClick={(e) => {
          e.stopPropagation();
          onPreview();
        }}
        data-testid={`voice-preview-${voice.geminiVoice}`}
      >
        {isLoadingPreview ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : isPlaying ? (
          <Square className="h-3.5 w-3.5 fill-current text-destructive" />
        ) : (
          <Play className="h-4 w-4" />
        )}
      </Button>
    </div>
  );
}

export default function VoiceSearchPicker({
  value,
  onChange,
  placeholder,
}: VoiceSearchPickerProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [loadingVoiceId, setLoadingVoiceId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingVoiceId(null);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (open && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  }, [open]);

  const { data: geminiVoices = [], isLoading } = useQuery<GeminiVoiceArtistItem[]>({
    queryKey: ["/api/voice-artists"],
    staleTime: 30000,
  });

  const filteredVoices = useMemo(() => {
    if (!geminiVoices) return [];
    if (!debouncedSearch) return geminiVoices;
    const searchLower = debouncedSearch.toLowerCase();
    return geminiVoices.filter(
      (v) =>
        v.name.toLowerCase().includes(searchLower) ||
        v.geminiVoice.toLowerCase().includes(searchLower) ||
        v.gender?.toLowerCase().includes(searchLower) ||
        v.style?.toLowerCase().includes(searchLower) ||
        v.language?.toLowerCase().includes(searchLower) ||
        v.description?.toLowerCase().includes(searchLower)
    );
  }, [geminiVoices, debouncedSearch]);

  const selectedVoice = useMemo(() => {
    if (!value) return undefined;
    const lowerVal = value.toLowerCase();
    return geminiVoices.find(
      (v) =>
        v.geminiVoice.toLowerCase() === lowerVal ||
        v.id.toLowerCase() === lowerVal ||
        v.name.toLowerCase() === lowerVal
    );
  }, [geminiVoices, value]);

  const handlePreview = useCallback(
    async (voice: GeminiVoiceArtistItem) => {
      if (playingVoiceId === voice.geminiVoice) {
        stopAudio();
        return;
      }

      stopAudio();
      setLoadingVoiceId(voice.geminiVoice);

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        const authHeader = AuthStorage.getAuthHeader();
        if (authHeader) {
          headers["Authorization"] = authHeader;
        }

        const sampleText = `Hi, I am ${voice.name}, your AI voice assistant.`.slice(0, 50);
        const response = await fetch("/api/voice-artists/preview", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            voiceName: voice.geminiVoice,
            text: sampleText,
          }),
        });

        if (!response.ok) {
          let errMsg = "Failed to preview voice";
          try {
            const errData = await response.json();
            errMsg = errData.error || errMsg;
          } catch { /* ignore */ }
          throw new Error(errMsg);
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;

        const audio = new Audio(url);
        audioRef.current = audio;

        audio.onended = () => stopAudio();
        audio.onerror = () => stopAudio();

        await audio.play();
        setPlayingVoiceId(voice.geminiVoice);
      } catch (err: any) {
        toast({
          title: "Voice Preview Failed",
          description: err?.message || "Configure Admin Gemini API key in Settings.",
          variant: "destructive",
        });
      } finally {
        setLoadingVoiceId(null);
      }
    },
    [playingVoiceId, stopAudio, toast]
  );

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  const handleSelect = (voice: GeminiVoiceArtistItem) => {
    onChange(voice.geminiVoice);
    setOpen(false);
    setSearch("");
    stopAudio();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal overflow-hidden"
          data-testid="voice-picker-trigger"
        >
          {selectedVoice ? (
            <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1 max-w-[calc(100%-24px)]">
              <VoiceAvatar name={selectedVoice.name} />
              <span className="truncate block max-w-full font-medium">
                {selectedVoice.name}
              </span>
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 shrink-0">
                {selectedVoice.gender}
              </Badge>
            </div>
          ) : value ? (
            <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1">
              <VoiceAvatar name={value} />
              <span className="truncate block">{value}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">
              {placeholder || t('voicePicker.selectVoice', 'Select a Gemini voice character...')}
            </span>
          )}
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        className="w-[400px] p-0 max-h-[420px] overflow-y-auto"
        align="start"
        side="bottom"
        sideOffset={4}
        style={{
          scrollbarWidth: 'thin',
          scrollbarColor: 'hsl(var(--muted-foreground) / 0.3) transparent',
          WebkitOverflowScrolling: 'touch',
        } as React.CSSProperties}
      >
        <div className="p-3 border-b bg-background sticky top-0 z-10">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              placeholder={t('voicePicker.searchPlaceholder', 'Search voice name, gender, or style...')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
              data-testid="voice-search-input"
            />
          </div>
          <div className="flex items-center justify-between mt-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Sparkles className="h-3 w-3 text-indigo-500" />
              {geminiVoices.length} Gemini voices available
            </span>
            {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
          </div>
        </div>

        <div className="p-2 space-y-0.5">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : filteredVoices.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">
              {debouncedSearch
                ? t('voicePicker.noResults', 'No voices found')
                : 'No Gemini voices available'}
            </div>
          ) : (
            filteredVoices.map((voice) => (
              <VoiceItem
                key={voice.id}
                voice={voice}
                isSelected={
                  value?.toLowerCase() === voice.geminiVoice.toLowerCase() ||
                  value?.toLowerCase() === voice.id.toLowerCase()
                }
                onSelect={() => handleSelect(voice)}
                onPreview={() => handlePreview(voice)}
                isPlaying={playingVoiceId === voice.geminiVoice}
                isLoadingPreview={loadingVoiceId === voice.geminiVoice}
              />
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
