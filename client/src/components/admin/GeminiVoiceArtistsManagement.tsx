import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";
import { Mic, Plus, Trash2, Edit2, Sparkles, Volume2, Square, Loader2, RefreshCw } from "lucide-react";

const MAX_TEST_CHARS = 50;

const ALL_GEMINI_VOICE_NAMES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];

export interface VoiceArtist {
  id: string;
  name: string;
  geminiVoice: string;
  gender: string;
  language: string;
  style: string;
  pitch?: string;
  description: string;
  isActive: boolean;
}

export default function GeminiVoiceArtistsManagement() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingArtist, setEditingArtist] = useState<VoiceArtist | null>(null);
  const [testText, setTestText] = useState("Hello! I am your AI calling assistant.");
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const [loadingVoice, setLoadingVoice] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const [formData, setFormData] = useState({
    name: "",
    geminiVoice: "Kore",
    gender: "Female",
    language: "Multilingual",
    style: "Firm",
    description: "",
    isActive: true,
  });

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
    return () => stopAudio();
  }, []);

  const { data: artists = [], isLoading } = useQuery<VoiceArtist[]>({
    queryKey: ["/api/admin/voice-artists"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/admin/voice-artists");
      return res.json();
    },
  });

  const syncFromGeminiMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/voice-artists/sync");
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to fetch voices from Gemini API");
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
      queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
      toast({
        title: "Gemini Voices Synced",
        description: `Verified Admin Gemini API key and loaded ${data.total} voice characters (${data.addedCount} newly added).`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Gemini Sync Failed",
        description: err?.message || "Please enter a valid Gemini API key in Admin → Settings first.",
        variant: "destructive",
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (data: typeof formData) => {
      if (editingArtist) {
        const res = await apiRequest("PUT", `/api/admin/voice-artists/${editingArtist.id}`, data);
        return res.json();
      } else {
        const res = await apiRequest("POST", "/api/admin/voice-artists", data);
        return res.json();
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
      queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
      toast({
        title: editingArtist ? "Voice Artist Updated" : "Voice Artist Created",
        description: `Voice artist "${formData.name}" has been saved.`,
      });
      setDialogOpen(false);
      resetForm();
    },
    onError: (err: any) => {
      toast({
        title: "Failed to save voice artist",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await apiRequest("PUT", `/api/admin/voice-artists/${id}`, { isActive });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
      queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
      toast({ title: "Updated voice artist status" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/admin/voice-artists/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
      queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
      toast({ title: "Voice artist deleted" });
    },
  });

  const handleTestVoice = async (artist: VoiceArtist) => {
    if (playingVoice === artist.id) {
      stopAudio();
      return;
    }

    const trimmed = testText.trim();
    if (!trimmed) {
      toast({ title: "Enter test text (max 50 chars)", variant: "destructive" });
      return;
    }

    stopAudio();
    setLoadingVoice(artist.id);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) headers["Authorization"] = authHeader;

      const res = await fetch("/api/voice-artists/preview", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          voiceName: artist.geminiVoice,
          text: trimmed.slice(0, MAX_TEST_CHARS),
        }),
      });

      if (!res.ok) {
        let msg = "Failed to preview voice";
        try {
          const d = await res.json();
          msg = d.error || msg;
        } catch { /* ignore */ }
        throw new Error(msg);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => stopAudio();
      audio.onerror = () => stopAudio();
      await audio.play();
      setPlayingVoice(artist.id);
    } catch (err: any) {
      toast({
        title: "Gemini Voice Test Failed",
        description: err?.message || "Verify your Gemini API key in Settings.",
        variant: "destructive",
      });
    } finally {
      setLoadingVoice(null);
    }
  };

  const resetForm = () => {
    setEditingArtist(null);
    setFormData({
      name: "",
      geminiVoice: "Kore",
      gender: "Female",
      language: "Multilingual",
      style: "Firm",
      description: "",
      isActive: true,
    });
  };

  const handleEdit = (artist: VoiceArtist) => {
    setEditingArtist(artist);
    setFormData({
      name: artist.name,
      geminiVoice: artist.geminiVoice,
      gender: artist.gender,
      language: artist.language,
      style: artist.style,
      description: artist.description || "",
      isActive: artist.isActive,
    });
    setDialogOpen(true);
  };

  return (
    <Card className="shadow-sm border-slate-200 dark:border-slate-800">
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-md">
              <Mic className="h-6 w-6" />
            </div>
            <div>
              <CardTitle className="text-xl">
                Gemini Voice Artists Management ({artists.length})
              </CardTitle>
              <CardDescription>
                Auto-fetch all studio voices using your Admin Gemini API key, test voices live (max 50 chars), and choose which voices clients can use.
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              onClick={() => syncFromGeminiMutation.mutate()}
              disabled={syncFromGeminiMutation.isPending}
              className="border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300"
              data-testid="button-sync-gemini-voices"
            >
              {syncFromGeminiMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4 mr-2" />
              )}
              Auto-Fetch All Gemini Voices
            </Button>
            <Button
              onClick={() => {
                resetForm();
                setDialogOpen(true);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-md"
            >
              <Plus className="h-4 w-4 mr-2" />
              Add Voice Artist
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Real Voice Test Input Bar (Max 50 Characters) */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
            <Volume2 className="h-4 w-4" />
            <span>Voice Test Text:</span>
          </div>
          <Input
            type="text"
            value={testText}
            maxLength={MAX_TEST_CHARS}
            onChange={(e) => setTestText(e.target.value.slice(0, MAX_TEST_CHARS))}
            placeholder="Type up to 50 characters, then click any voice speaker icon..."
            className="h-8 text-xs bg-background flex-1"
            data-testid="input-admin-voice-test-text"
          />
          <span
            className={`text-xs font-mono shrink-0 ${
              testText.length >= MAX_TEST_CHARS ? "text-amber-600 font-semibold" : "text-muted-foreground"
            }`}
          >
            {testText.length}/{MAX_TEST_CHARS} chars
          </span>
        </div>

        {isLoading ? (
          <div className="py-12 text-center text-muted-foreground">Loading voice artists...</div>
        ) : artists.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">No voice artists created yet.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {artists.map((artist) => {
              const isPlaying = playingVoice === artist.id;
              const isTesting = loadingVoice === artist.id;

              return (
                <div
                  key={artist.id}
                  className={`p-4 rounded-xl border transition-all ${
                    artist.isActive
                      ? "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-indigo-400"
                      : "bg-slate-50 dark:bg-slate-950/50 border-slate-200/50 opacity-60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="icon"
                        variant={isPlaying ? "destructive" : "secondary"}
                        disabled={isTesting}
                        onClick={() => handleTestVoice(artist)}
                        title={isPlaying ? "Stop voice preview" : `Test ${artist.name} live via Gemini API`}
                        className="h-9 w-9 rounded-lg shrink-0"
                        data-testid={`admin-test-voice-${artist.geminiVoice}`}
                      >
                        {isTesting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Volume2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        )}
                      </Button>
                      <div>
                        <h4 className="font-semibold text-slate-800 dark:text-slate-100 text-sm">{artist.name}</h4>
                        <span className="text-[11px] font-mono text-muted-foreground">Model Voice: {artist.geminiVoice}</span>
                      </div>
                    </div>
                    <Switch
                      checked={artist.isActive}
                      onCheckedChange={(checked) => toggleActiveMutation.mutate({ id: artist.id, isActive: checked })}
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5 mb-2 mt-3">
                    <Badge variant="outline" className="text-[10px] font-medium">
                      {artist.gender}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px] font-medium">
                      {artist.language}
                    </Badge>
                    <Badge className="bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-medium hover:bg-indigo-500/20">
                      {artist.style}
                    </Badge>
                  </div>

                  {artist.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2 mb-3">
                      {artist.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                      <Sparkles className="h-3 w-3" />
                      Gemini Live Ready
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-500 hover:text-indigo-600"
                        onClick={() => handleEdit(artist)}
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-500 hover:text-red-600"
                        onClick={() => deleteMutation.mutate(artist.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {/* Add / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>{editingArtist ? "Edit Voice Artist" : "Add New Gemini Voice Artist"}</DialogTitle>
            <DialogDescription>
              Create or customize a Gemini voice character that clients can select for their live calling agents.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-3">
            <div>
              <Label className="text-xs font-semibold">Display Name</Label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g. Puck (Sales Specialist) or Sophia (Support)"
                className="mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold">Gemini Voice Persona</Label>
                <Select
                  value={formData.geminiVoice}
                  onValueChange={(val) => setFormData({ ...formData, geminiVoice: val })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Gemini Voice" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {ALL_GEMINI_VOICE_NAMES.map((vName) => (
                      <SelectItem key={vName} value={vName}>
                        {vName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-semibold">Gender</Label>
                <Select
                  value={formData.gender}
                  onValueChange={(val) => setFormData({ ...formData, gender: val })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Gender" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Female">Female</SelectItem>
                    <SelectItem value="Male">Male</SelectItem>
                    <SelectItem value="Neutral">Neutral</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold">Language / Accent</Label>
                <Input
                  value={formData.language}
                  onChange={(e) => setFormData({ ...formData, language: e.target.value })}
                  placeholder="e.g. Multilingual, English (US), Hindi"
                  className="mt-1"
                />
              </div>

              <div>
                <Label className="text-xs font-semibold">Tone / Style</Label>
                <Input
                  value={formData.style}
                  onChange={(e) => setFormData({ ...formData, style: e.target.value })}
                  placeholder="e.g. Bright, Upbeat, Firm, Warm"
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold">Description / Recommended Use Case</Label>
              <Input
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="e.g. Best for outbound appointment booking and follow-ups"
                className="mt-1"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <Label className="text-xs font-semibold">Make Active for Clients</Label>
              <Switch
                checked={formData.isActive}
                onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => saveMutation.mutate(formData)}
              disabled={saveMutation.isPending || !formData.name}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {saveMutation.isPending ? "Saving..." : "Save Voice Artist"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
