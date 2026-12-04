import { useState, useRef, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Search, Mic, Square, Volume2, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from 'react-i18next';
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { AuthStorage } from "@/lib/auth-storage";

const MAX_TEST_CHARS = 50;

interface GeminiVoiceArtist {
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

export default function Voices() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [testText, setTestText] = useState("Hello! I am your AI calling assistant.");
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const [loadingVoice, setLoadingVoice] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingVoice(null);
  };

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: geminiVoices = [], isLoading } = useQuery<GeminiVoiceArtist[]>({
    queryKey: ["/api/voice-artists"],
    staleTime: 30000,
  });

  const filteredVoices = useMemo(() => {
    if (!debouncedSearch) return geminiVoices;
    const q = debouncedSearch.toLowerCase();
    return geminiVoices.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.geminiVoice.toLowerCase().includes(q) ||
        v.gender?.toLowerCase().includes(q) ||
        v.style?.toLowerCase().includes(q) ||
        v.language?.toLowerCase().includes(q) ||
        v.description?.toLowerCase().includes(q)
    );
  }, [geminiVoices, debouncedSearch]);

  const handleTestVoice = async (voice: GeminiVoiceArtist) => {
    if (playingVoice === voice.geminiVoice) {
      stopAudio();
      return;
    }

    const trimmed = testText.trim();
    if (!trimmed) {
      toast({
        title: "Enter test text",
        description: "Please type up to 50 characters to test this voice.",
        variant: "destructive",
      });
      return;
    }

    stopAudio();
    setLoadingVoice(voice.geminiVoice);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }

      const response = await fetch("/api/voice-artists/preview", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          voiceName: voice.geminiVoice,
          text: trimmed.slice(0, MAX_TEST_CHARS),
        }),
      });

      if (!response.ok) {
        let errMsg = "Failed to test voice";
        try {
          const data = await response.json();
          errMsg = data.error || errMsg;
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
      setPlayingVoice(voice.geminiVoice);
    } catch (err: any) {
      toast({
        title: "Gemini Voice Test Failed",
        description: err?.message || "Please ensure Gemini API key is configured in Admin Settings.",
        variant: "destructive",
      });
    } finally {
      setLoadingVoice(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-50 via-purple-50/40 to-background dark:from-indigo-950/40 dark:via-purple-950/20 dark:to-background border border-indigo-200/60 dark:border-indigo-900/50 p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/25">
              <Mic className="h-7 w-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-bold text-foreground">
                {t('voices.title', 'AI Voice Artists')}
              </h1>
              <p className="text-muted-foreground mt-0.5 text-sm">
                Browse and test real Google Gemini voice characters ({geminiVoices.length} available)
              </p>
            </div>
          </div>
          <Badge variant="outline" className="border-indigo-500/40 text-indigo-700 dark:text-indigo-300 bg-indigo-50/60 dark:bg-indigo-950/40 px-3 py-1 self-start md:self-auto">
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            Powered by Google Gemini
          </Badge>
        </div>
      </div>

      {/* Search + 50-Char Real Voice Test Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search voice name, gender (Male/Female), or style..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
            data-testid="input-search-voices"
          />
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 px-3 py-1.5">
          <Volume2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <Input
            type="text"
            value={testText}
            maxLength={MAX_TEST_CHARS}
            onChange={(e) => setTestText(e.target.value.slice(0, MAX_TEST_CHARS))}
            placeholder="Type up to 50 chars, then click any voice icon to test..."
            className="h-8 border-0 shadow-none focus-visible:ring-0 bg-transparent text-sm px-1"
            data-testid="input-voices-page-test-text"
          />
          <span
            className={`text-xs font-mono shrink-0 ${
              testText.length >= MAX_TEST_CHARS ? "text-amber-600 font-semibold" : "text-muted-foreground"
            }`}
          >
            {testText.length}/{MAX_TEST_CHARS}
          </span>
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Card key={i} className="p-4">
              <Skeleton className="h-5 w-3/4 mb-2" />
              <Skeleton className="h-4 w-1/2 mb-3" />
              <Skeleton className="h-10 w-full" />
            </Card>
          ))}
        </div>
      ) : filteredVoices.length === 0 ? (
        <Card className="p-16 text-center">
          <Mic className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
          <h3 className="text-lg font-semibold mb-2">No voices match your search</h3>
          <p className="text-muted-foreground text-sm">Try searching by name, Male, Female, Bright, Warm, or Firm.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredVoices.map((voice) => {
            const isThisPlaying = playingVoice === voice.geminiVoice;
            const isThisLoading = loadingVoice === voice.geminiVoice;

            return (
              <Card
                key={voice.id}
                className="p-5 hover-elevate relative overflow-visible border-indigo-200/70 dark:border-indigo-800/50 bg-white dark:bg-slate-900 flex flex-col justify-between"
                data-testid={`card-voice-${voice.geminiVoice}`}
              >
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500 rounded-t-lg" />
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h3 className="font-semibold text-slate-800 dark:text-slate-100 text-base">
                        {voice.name}
                      </h3>
                      <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                        Gemini • {voice.geminiVoice}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant={isThisPlaying ? "destructive" : "default"}
                      onClick={() => handleTestVoice(voice)}
                      disabled={isThisLoading}
                      title={isThisPlaying ? "Stop" : `Test ${voice.name} voice`}
                      className={`h-9 w-9 shrink-0 rounded-full ${
                        !isThisPlaying ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""
                      }`}
                      data-testid={`button-test-voice-${voice.geminiVoice}`}
                    >
                      {isThisLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isThisPlaying ? (
                        <Square className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-1.5 mb-3">
                    <Badge variant="outline" className="text-[10px] bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300">
                      {voice.gender}
                    </Badge>
                    <Badge className="bg-purple-500/10 text-purple-700 dark:text-purple-300 text-[10px] hover:bg-purple-500/20">
                      {voice.style}
                    </Badge>
                    {voice.pitch && (
                      <Badge variant="secondary" className="text-[10px]">
                        {voice.pitch}
                      </Badge>
                    )}
                  </div>

                  {voice.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2 mb-3">
                      {voice.description}
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{voice.language}</span>
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">Gemini TTS</span>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
