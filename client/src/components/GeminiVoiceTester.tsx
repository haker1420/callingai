import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Volume2, Square, Loader2, Sparkles } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { AuthStorage } from "@/lib/auth-storage";

const MAX_TEST_CHARS = 50;

interface GeminiVoiceTesterProps {
  voiceName: string | null | undefined;
  defaultText?: string;
  className?: string;
}

export default function GeminiVoiceTester({
  voiceName,
  defaultText = "Hello! I am your AI calling assistant.",
  className = "",
}: GeminiVoiceTesterProps) {
  const { toast } = useToast();
  const [testText, setTestText] = useState(() => defaultText.slice(0, MAX_TEST_CHARS));
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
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
    setIsPlaying(false);
  };

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  // Stop currently playing preview if selected voice changes
  useEffect(() => {
    stopAudio();
  }, [voiceName]);

  const handleTestVoice = async () => {
    if (isPlaying) {
      stopAudio();
      return;
    }

    const activeVoice = (voiceName || "").trim();
    if (!activeVoice) {
      toast({
        title: "Select a voice first",
        description: "Please choose a Gemini voice character before testing.",
        variant: "destructive",
      });
      return;
    }

    const trimmed = testText.trim();
    if (!trimmed) {
      toast({
        title: "Enter test text",
        description: "Type up to 50 characters to hear this voice.",
        variant: "destructive",
      });
      return;
    }

    if (trimmed.length > MAX_TEST_CHARS) {
      toast({
        title: "Character limit exceeded",
        description: `Voice test is limited to ${MAX_TEST_CHARS} characters maximum.`,
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    stopAudio();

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
          voiceName: activeVoice,
          text: trimmed,
        }),
      });

      if (!response.ok) {
        let errMsg = "Failed to generate voice preview";
        try {
          const errData = await response.json();
          errMsg = errData.error || errData.message || errMsg;
        } catch {
          errMsg = await response.text() || errMsg;
        }
        throw new Error(errMsg);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;

      const audio = new Audio(url);
      audioRef.current = audio;

      audio.onended = () => {
        stopAudio();
      };
      audio.onerror = () => {
        stopAudio();
        toast({
          title: "Playback error",
          description: "Could not play the synthesized Gemini audio.",
          variant: "destructive",
        });
      };

      await audio.play();
      setIsPlaying(true);
    } catch (err: any) {
      toast({
        title: "Gemini Voice Test Failed",
        description: err?.message || "Check that the Admin Gemini API key is configured.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const charCount = testText.length;

  return (
    <div className={`rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-2.5 space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
          <Sparkles className="h-3 w-3" />
          Real Voice Test {voiceName ? `(${voiceName})` : ""}
        </span>
        <span
          className={`font-mono ${
            charCount >= MAX_TEST_CHARS
              ? "text-amber-600 dark:text-amber-400 font-semibold"
              : "text-muted-foreground"
          }`}
          data-testid="voice-test-char-count"
        >
          {charCount}/{MAX_TEST_CHARS} chars
        </span>
      </div>

      <div className="flex items-center gap-2">
        <Input
          type="text"
          value={testText}
          maxLength={MAX_TEST_CHARS}
          onChange={(e) => setTestText(e.target.value.slice(0, MAX_TEST_CHARS))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleTestVoice();
            }
          }}
          placeholder="Type up to 50 characters to test voice..."
          className="h-8 text-xs bg-background flex-1"
          data-testid="input-voice-test-text"
        />
        <Button
          type="button"
          size="icon"
          variant={isPlaying ? "destructive" : "default"}
          onClick={handleTestVoice}
          disabled={isLoading || !voiceName}
          title={isPlaying ? "Stop voice preview" : "Test real Gemini voice"}
          className={`h-8 w-8 shrink-0 ${
            !isPlaying ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""
          }`}
          data-testid="button-test-gemini-voice"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : isPlaying ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </Button>
      </div>
    </div>
  );
}
