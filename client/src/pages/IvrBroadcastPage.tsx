import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import {
  Volume2,
  Upload,
  Play,
  Pause,
  Trash2,
  Plus,
  CheckCircle2,
  Clock,
  XCircle,
  Loader2,
  Megaphone,
  Hash,
  MessageSquare,
  PhoneForwarded,
  Eye,
  FileSpreadsheet,
  Download,
  ShieldAlert,
  RefreshCw,
} from "lucide-react";

interface IvrAudio {
  id: string;
  title: string;
  description?: string;
  file_name?: string;
  file_size?: number;
  status: "pending" | "approved" | "rejected";
  rejection_reason?: string;
  created_at: string;
}

interface IvrMenuRule {
  action: "send_whatsapp" | "play_audio" | "transfer_human" | "confirm" | "opt_out" | "repeat";
  whatsappTemplateId?: string;
  secondaryAudioId?: string;
  transferNumber?: string;
}

interface IvrCampaign {
  id: string;
  name: string;
  mode: "audio_only" | "ivr";
  audio_id: string;
  audio_title?: string;
  status: string;
  total_contacts: number;
  completed_contacts: number;
  answered_count?: number;
  failed_count?: number;
  whatsapp_sent_count?: number;
  total_credits_used?: number;
  dtmf_summary?: Record<string, number>;
  ivr_menu?: Record<string, IvrMenuRule>;
  created_at: string;
}

export default function IvrBroadcastPage() {
  const { toast } = useToast();
  const token = AuthStorage.getToken() || "";

  // Audio Upload state
  const [audioTitle, setAudioTitle] = useState("");
  const [audioDesc, setAudioDesc] = useState("");
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Campaign Builder state
  const [campName, setCampName] = useState("");
  const [campMode, setCampMode] = useState<"ivr" | "audio_only">("ivr");
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [selectedPhoneId, setSelectedPhoneId] = useState("");
  const [repeatOnTimeout, setRepeatOnTimeout] = useState(false);
  const [dtmfTimeoutSec, setDtmfTimeoutSec] = useState(6);
  const [maxRetries, setMaxRetries] = useState(2);
  const [retryDelayMinutes, setRetryDelayMinutes] = useState(15);
  const [callingHoursOnly, setCallingHoursOnly] = useState(true);
  const [amdEnabled, setAmdEnabled] = useState(false);
  const [contactsText, setContactsText] = useState("");
  const [dndInput, setDndInput] = useState("");
  const [ivrMenu, setIvrMenu] = useState<Record<string, IvrMenuRule>>({
    "1": { action: "send_whatsapp" },
    "2": { action: "confirm" },
  });
  const [newDigit, setNewDigit] = useState("3");

  // Campaign Details Modal
  const [inspectCampId, setInspectCampId] = useState<string | null>(null);

  const { data: audioData, isLoading: audiosLoading } = useQuery<{ audios: IvrAudio[] }>({
    queryKey: ["/api/ivr/audios"],
  });
  const { data: campData, isLoading: campsLoading } = useQuery<{ campaigns: IvrCampaign[] }>({
    queryKey: ["/api/ivr/campaigns"],
    refetchInterval: 8000,
  });
  const { data: waTplData } = useQuery<{ templates: Array<{ id: string; name: string; template_type: string }> }>({
    queryKey: ["/api/whatsapp/templates"],
  });
  const { data: dialerCfg } = useQuery<{ phoneNumbers?: Array<{ id: string; phoneNumber: string; label?: string }> }>({
    queryKey: ["/api/dialer/config"],
  });
  const { data: dndData } = useQuery<{ items: Array<{ id: string; phone_number: string; reason: string; created_at: string }> }>({
    queryKey: ["/api/dnd"],
  });
  const { data: campCallsData, isLoading: campCallsLoading } = useQuery<{ calls: any[] }>({
    queryKey: ["/api/ivr/campaigns", inspectCampId, "calls"],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/ivr/campaigns/${inspectCampId}/calls`);
      return res.json();
    },
    enabled: Boolean(inspectCampId),
  });

  const audios = audioData?.audios || [];
  const approvedAudios = audios.filter((a) => a.status === "approved");
  const campaigns = campData?.campaigns || [];
  const waTemplates = waTplData?.templates || [];
  const callerIds = dialerCfg?.phoneNumbers || [];
  const dndItems = dndData?.items || [];

  const handleUploadAudio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!audioFile) {
      toast({ title: "Select an audio file", description: "Please choose an MP3, WAV, OGG, or M4A file.", variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("audio", audioFile);
      fd.append("title", audioTitle.trim() || audioFile.name);
      fd.append("description", audioDesc.trim());
      const res = await fetch("/api/ivr/audios", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Upload failed");
      toast({
        title: "Audio Uploaded!",
        description:
          json.audio?.status === "approved"
            ? "Audio is approved and ready to use in campaigns."
            : "Submitted for Admin verification. You will be emailed once approved.",
      });
      setAudioTitle("");
      setAudioDesc("");
      setAudioFile(null);
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/audios"] });
    } catch (err: any) {
      toast({ title: "Upload Failed", description: err?.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const deleteAudioMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/ivr/audios/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/audios"] });
      toast({ title: "Audio deleted" });
    },
  });

  const createCampaignMutation = useMutation({
    mutationFn: async () => {
      const lines = contactsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const contacts = lines.map((line) => {
        const parts = line.split(/[,\t;]+/).map((p) => p.trim());
        if (parts.length >= 2) {
          return { name: parts[0], phone: parts[1] };
        }
        return { name: "", phone: parts[0] };
      });
      const res = await apiRequest("POST", "/api/ivr/campaigns", {
        name: campName,
        mode: campMode,
        audioId: selectedAudioId,
        phoneNumberId: selectedPhoneId || callerIds[0]?.id || null,
        ivrMenu: campMode === "ivr" ? ivrMenu : {},
        repeatOnTimeout,
        dtmfTimeoutSec,
        maxRetries,
        retryDelayMinutes,
        callingHoursOnly,
        amdEnabled,
        contacts,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create campaign");
      return json;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/campaigns"] });
      toast({
        title: "IVR Campaign Created!",
        description: `${data.totalContacts} contact(s) queued. Click Start to begin dialing.`,
      });
      setCampName("");
      setContactsText("");
    },
    onError: (err: any) => {
      toast({ title: "Campaign Creation Failed", description: err?.message, variant: "destructive" });
    },
  });

  const startCampaignMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/ivr/campaigns/${id}/start`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not start campaign");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/campaigns"] });
      toast({ title: "IVR Campaign Started!" });
    },
    onError: (err: any) => {
      toast({ title: "Start Failed", description: err?.message, variant: "destructive" });
    },
  });

  const stopCampaignMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("POST", `/api/ivr/campaigns/${id}/stop`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/campaigns"] });
      toast({ title: "Campaign Paused" });
    },
  });

  const deleteCampaignMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/ivr/campaigns/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ivr/campaigns"] });
      toast({ title: "Campaign Deleted" });
    },
  });

  const addDndMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/dnd", { phoneNumber: dndInput, reason: "Manual DND" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add DND");
      return json;
    },
    onSuccess: () => {
      setDndInput("");
      queryClient.invalidateQueries({ queryKey: ["/api/dnd"] });
      toast({ title: "Added to DND Opt-Out List" });
    },
    onError: (err: any) => toast({ title: "Error", description: err?.message, variant: "destructive" }),
  });

  const removeDndMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/dnd/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/dnd"] }),
  });

  const updateRule = (digit: string, patch: Partial<IvrMenuRule>) => {
    setIvrMenu((prev) => ({
      ...prev,
      [digit]: { ...(prev[digit] || { action: "confirm" }), ...patch },
    }));
  };

  const removeDigit = (digit: string) => {
    setIvrMenu((prev) => {
      const next = { ...prev };
      delete next[digit];
      return next;
    });
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const parsed: string[] = [];
      for (let i = 0; i < lines.length; i++) {
        const cols = lines[i].split(/[,\t;]+/).map((c) => c.replace(/^"|"$/g, "").trim());
        // Skip header row if first line contains "phone" or "mobile" or "number"
        if (i === 0 && /phone|mobile|number|name/i.test(lines[i]) && !/\d{7,}/.test(lines[i])) continue;
        let name = "";
        let phone = "";
        if (cols.length >= 2) {
          // Detect which column holds the phone number
          if (/\d{7,}/.test(cols[1])) {
            name = cols[0];
            phone = cols[1];
          } else if (/\d{7,}/.test(cols[0])) {
            phone = cols[0];
            name = cols[1];
          }
        } else if (cols.length === 1 && /\d{7,}/.test(cols[0])) {
          phone = cols[0];
        }
        if (phone) {
          const digits = phone.replace(/\D/g, "");
          if (digits.length === 10) phone = `+91${digits}`;
          else if (!phone.startsWith("+") && digits.length >= 11) phone = `+${digits}`;
          parsed.push(name ? `${name}, ${phone}` : phone);
        }
      }
      if (parsed.length === 0) {
        toast({ title: "No valid phone numbers found in CSV", variant: "destructive" });
        return;
      }
      setContactsText((prev) => (prev.trim() ? `${prev.trim()}\n${parsed.join("\n")}` : parsed.join("\n")));
      toast({ title: `Imported ${parsed.length} contacts from CSV` });
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const downloadSampleCsv = () => {
    const csv = "Name,Phone\nRahul Sharma,+919876543210\nPriya Patel,+919812345678\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ivr-contacts-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatDuration = (sec: number) => {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? `${m}m ${r}s` : `${r}s`;
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-gradient-to-br from-indigo-50 via-purple-50/60 to-emerald-50/40 dark:from-indigo-950/40 dark:via-purple-950/30 dark:to-emerald-950/20 border p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-lg">
              <Megaphone className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">IVR &amp; Voice Broadcast</h1>
              <p className="text-sm text-muted-foreground">
                Upload audio for Admin verification, then launch Audio Broadcasts or Interactive IVR campaigns (Press 1 → WhatsApp, Press 2 → Transfer / Confirm).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 px-3 py-1">
              {approvedAudios.length} Approved Audio{approvedAudios.length === 1 ? "" : "s"}
            </Badge>
            <Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border-indigo-500/30 px-3 py-1">
              {waTemplates.length} WhatsApp Template{waTemplates.length === 1 ? "" : "s"}
            </Badge>
          </div>
        </div>
      </div>

      <Tabs defaultValue="campaigns" className="space-y-4">
        <TabsList>
          <TabsTrigger value="campaigns" className="gap-1.5">
            <Hash className="h-4 w-4" />
            IVR &amp; Audio Campaigns ({campaigns.length})
          </TabsTrigger>
          <TabsTrigger value="audios" className="gap-1.5">
            <Volume2 className="h-4 w-4" />
            Audio Library ({audios.length})
          </TabsTrigger>
          <TabsTrigger value="dnd" className="gap-1.5">
            <ShieldAlert className="h-4 w-4 text-rose-500" />
            DND Opt-Out ({dndItems.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: IVR CAMPAIGNS */}
        <TabsContent value="campaigns" className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Create New IVR / Audio Broadcast Campaign</CardTitle>
              <CardDescription>
                Choose an Admin-Approved audio, select Audio-Only or Interactive IVR keypad actions, and add contacts.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <Label>Campaign Name *</Label>
                  <Input
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="e.g. Weekend Offer IVR Blast"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Caller ID (Dial From)</Label>
                  <Select value={selectedPhoneId || callerIds[0]?.id || ""} onValueChange={setSelectedPhoneId}>
                    <SelectTrigger>
                      <SelectValue placeholder={callerIds.length ? "Select Caller ID" : "Auto-select line"} />
                    </SelectTrigger>
                    <SelectContent>
                      {callerIds.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.phoneNumber} {p.label ? `(${p.label})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Broadcast Mode</Label>
                  <Select value={campMode} onValueChange={(v: any) => setCampMode(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ivr">Interactive IVR (Press 1, Press 2...)</SelectItem>
                      <SelectItem value="audio_only">Audio Message Only (Play &amp; Hangup)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Approved Audio File *</Label>
                  <Select value={selectedAudioId} onValueChange={setSelectedAudioId}>
                    <SelectTrigger>
                      <SelectValue placeholder={approvedAudios.length ? "Select approved audio..." : "No approved audios yet"} />
                    </SelectTrigger>
                    <SelectContent>
                      {approvedAudios.map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Smart Auto-Retry + Voicemail/AMD + TRAI Calling Hours */}
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs flex items-center gap-1">
                    <RefreshCw className="h-3 w-3 text-emerald-600" /> Auto-Retry Unanswered
                  </Label>
                  <Select value={String(maxRetries)} onValueChange={(v) => setMaxRetries(Number(v))}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">No Retry (1 Attempt)</SelectItem>
                      <SelectItem value="1">1 Retry (2 Attempts)</SelectItem>
                      <SelectItem value="2">2 Retries (3 Attempts)</SelectItem>
                      <SelectItem value="3">3 Retries (4 Attempts)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs">Retry Delay</Label>
                  <Select value={String(retryDelayMinutes)} onValueChange={(v) => setRetryDelayMinutes(Number(v))}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">After 5 minutes</SelectItem>
                      <SelectItem value="15">After 15 minutes</SelectItem>
                      <SelectItem value="60">After 1 hour</SelectItem>
                      <SelectItem value="120">After 2 hours</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3 flex items-center gap-2 pt-3 md:pt-4">
                  <Switch checked={amdEnabled} onCheckedChange={setAmdEnabled} />
                  <span>Voicemail / Switched-Off Auto-Hangup</span>
                </div>
                <div className="md:col-span-3 flex items-center gap-2 pt-3 md:pt-4">
                  <Switch checked={callingHoursOnly} onCheckedChange={setCallingHoursOnly} />
                  <span>TRAI Hours (9 AM–9 PM IST)</span>
                </div>
              </div>

              {campMode === "ivr" && (
                <div className="rounded-xl border bg-muted/20 p-4 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">Keypad DTMF Actions (Press 0–9, *, #)</h3>
                      <p className="text-xs text-muted-foreground">
                        Assign what happens when the listener presses a key during or after your audio.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Select value={newDigit} onValueChange={setNewDigit}>
                        <SelectTrigger className="w-24 h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "#"].map((d) => (
                            <SelectItem key={d} value={d}>Key {d}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => updateRule(newDigit, { action: "confirm" })}
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" /> Add Key
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {Object.entries(ivrMenu).map(([digit, rule]) => (
                      <div key={digit} className="rounded-lg border bg-card p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                        <div className="md:col-span-2 flex items-center gap-2">
                          <Badge className="bg-indigo-600 text-white font-mono">Press {digit}</Badge>
                        </div>

                        <div className="md:col-span-3">
                          <Select
                            value={rule.action}
                            onValueChange={(v: any) => updateRule(digit, { action: v })}
                          >
                            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="send_whatsapp">Send WhatsApp Template</SelectItem>
                              <SelectItem value="confirm">Confirm / Mark Interested</SelectItem>
                              <SelectItem value="transfer_human">Transfer to Human Number</SelectItem>
                              <SelectItem value="play_audio">Play Secondary Audio</SelectItem>
                              <SelectItem value="repeat">Repeat Main Audio</SelectItem>
                              <SelectItem value="opt_out">Mark Not Interested / DND</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="md:col-span-6">
                          {rule.action === "send_whatsapp" && (
                            <Select
                              value={rule.whatsappTemplateId || ""}
                              onValueChange={(v) => updateRule(digit, { whatsappTemplateId: v })}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder={waTemplates.length ? "Select WhatsApp Template..." : "Create templates in WhatsApp page first"} />
                              </SelectTrigger>
                              <SelectContent>
                                {waTemplates.map((t) => (
                                  <SelectItem key={t.id} value={t.id}>
                                    {t.name} ({t.template_type})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                          {rule.action === "transfer_human" && (
                            <Input
                              className="h-8 text-xs"
                              placeholder="Transfer to phone (e.g. +919876543210)"
                              value={rule.transferNumber || ""}
                              onChange={(e) => updateRule(digit, { transferNumber: e.target.value })}
                            />
                          )}
                          {rule.action === "play_audio" && (
                            <Select
                              value={rule.secondaryAudioId || ""}
                              onValueChange={(v) => updateRule(digit, { secondaryAudioId: v })}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select approved secondary audio..." />
                              </SelectTrigger>
                              <SelectContent>
                                {approvedAudios.map((a) => (
                                  <SelectItem key={a.id} value={a.id}>{a.title}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                          {(rule.action === "confirm" || rule.action === "opt_out" || rule.action === "repeat") && (
                            <span className="text-xs text-muted-foreground">
                              {rule.action === "confirm" && "Logs contact as Confirmed / Interested and hangs up."}
                              {rule.action === "opt_out" && "Logs contact as Opt-Out / DND and hangs up."}
                              {rule.action === "repeat" && "Replays the main IVR audio from the start."}
                            </span>
                          )}
                        </div>

                        <div className="md:col-span-1 flex justify-end">
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-500" onClick={() => removeDigit(digit)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Switch checked={repeatOnTimeout} onCheckedChange={setRepeatOnTimeout} />
                      <span>Repeat audio once if no key is pressed</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">Wait for keypress (sec):</span>
                      <Input
                        type="number"
                        min={3}
                        max={20}
                        className="w-16 h-7 text-xs"
                        value={dtmfTimeoutSec}
                        onChange={(e) => setDtmfTimeoutSec(parseInt(e.target.value, 10) || 6)}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <Label>Contacts (Upload CSV or paste one per line: <code>Name, +919876543210</code>)</Label>
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer">
                      <input
                        type="file"
                        accept=".csv,.txt,text/csv"
                        className="hidden"
                        onChange={handleCsvUpload}
                      />
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-card hover:bg-accent text-xs font-medium">
                        <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                        Upload CSV
                      </span>
                    </label>
                    <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={downloadSampleCsv}>
                      <Download className="h-3.5 w-3.5 mr-1" />
                      Sample CSV
                    </Button>
                  </div>
                </div>
                <Textarea
                  rows={4}
                  value={contactsText}
                  onChange={(e) => setContactsText(e.target.value)}
                  placeholder={"Rahul Sharma, +919876543210\nPriya Patel, +919812345678"}
                />
              </div>

              <Button
                onClick={() => createCampaignMutation.mutate()}
                disabled={createCampaignMutation.isPending || approvedAudios.length === 0}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {createCampaignMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Create IVR Campaign
              </Button>
            </CardContent>
          </Card>

          {/* Campaign List */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Your IVR &amp; Audio Campaigns</CardTitle>
            </CardHeader>
            <CardContent>
              {campsLoading ? (
                <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
              ) : campaigns.length === 0 ? (
                <div className="rounded-xl border border-dashed p-8 text-center text-xs text-muted-foreground">
                  No IVR campaigns created yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {campaigns.map((c) => (
                    <div key={c.id} className="rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold">{c.name}</span>
                          <Badge variant="outline" className="text-[11px] uppercase">
                            {c.mode === "audio_only" ? "Audio Only" : "Interactive IVR"}
                          </Badge>
                          <Badge
                            className={
                              c.status === "running"
                                ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30"
                                : c.status === "completed"
                                ? "bg-indigo-500/15 text-indigo-600 border-indigo-500/30"
                                : "bg-amber-500/15 text-amber-600 border-amber-500/30"
                            }
                          >
                            {c.status}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground flex flex-wrap gap-3">
                          <span>Audio: <strong>{c.audio_title || c.audio_id}</strong></span>
                          <span>Progress: <strong>{c.completed_contacts} / {c.total_contacts}</strong></span>
                          <span>Answered: <strong>{c.answered_count || 0}</strong></span>
                          <span>WhatsApp Sent: <strong>{c.whatsapp_sent_count || 0}</strong></span>
                          <span>Credits: <strong>{Number(c.total_credits_used || 0).toFixed(1)}</strong></span>
                        </div>
                        {c.dtmf_summary && Object.keys(c.dtmf_summary).length > 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap pt-1">
                            {Object.entries(c.dtmf_summary).map(([k, cnt]) => (
                              <Badge key={k} variant="secondary" className="text-[11px] font-mono">
                                Pressed {k}: {cnt}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {c.status === "running" ? (
                          <Button size="sm" variant="outline" onClick={() => stopCampaignMutation.mutate(c.id)}>
                            <Pause className="h-3.5 w-3.5 mr-1" /> Pause
                          </Button>
                        ) : c.status !== "completed" ? (
                          <Button
                            size="sm"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white"
                            onClick={() => startCampaignMutation.mutate(c.id)}
                          >
                            <Play className="h-3.5 w-3.5 mr-1" /> Start
                          </Button>
                        ) : null}
                        <Button size="sm" variant="outline" onClick={() => setInspectCampId(c.id)}>
                          <Eye className="h-3.5 w-3.5 mr-1" /> Results
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-rose-500"
                          onClick={() => deleteCampaignMutation.mutate(c.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: AUDIO LIBRARY */}
        <TabsContent value="audios" className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Upload className="h-4 w-4 text-indigo-500" />
                  Upload Audio for Admin Verification
                </CardTitle>
                <CardDescription>
                  Upload MP3, WAV, OGG, or M4A (up to 15 MB). Once verified by Admin, you can launch campaigns immediately.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleUploadAudio} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label>Audio Title *</Label>
                    <Input
                      value={audioTitle}
                      onChange={(e) => setAudioTitle(e.target.value)}
                      placeholder="e.g. Diwali Offer IVR Greeting"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Notes for Admin (Optional)</Label>
                    <Textarea
                      rows={2}
                      value={audioDesc}
                      onChange={(e) => setAudioDesc(e.target.value)}
                      placeholder="Short summary of what the audio says..."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Audio File (MP3 / WAV / OGG / M4A) *</Label>
                    <Input
                      type="file"
                      accept="audio/*,.mp3,.wav,.ogg,.m4a"
                      onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                      required
                    />
                  </div>
                  <Button type="submit" disabled={uploading} className="w-full bg-indigo-600 hover:bg-indigo-700 text-white">
                    {uploading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />}
                    {uploading ? "Uploading..." : "Upload & Submit for Approval"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle className="text-lg">My Uploaded Audios ({audios.length})</CardTitle>
              </CardHeader>
              <CardContent>
                {audiosLoading ? (
                  <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
                ) : audios.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
                    No audio files uploaded yet. Upload your first IVR audio on the left.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {audios.map((a) => (
                      <div key={a.id} className="rounded-xl border p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm">{a.title}</span>
                              <Badge
                                variant="outline"
                                className={
                                  a.status === "approved"
                                    ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 text-[11px]"
                                    : a.status === "rejected"
                                    ? "border-rose-500/40 text-rose-600 dark:text-rose-400 bg-rose-500/10 text-[11px]"
                                    : "border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10 text-[11px]"
                                }
                              >
                                {a.status === "approved" && <CheckCircle2 className="h-3 w-3 mr-1" />}
                                {a.status === "rejected" && <XCircle className="h-3 w-3 mr-1" />}
                                {a.status === "pending" && <Clock className="h-3 w-3 mr-1" />}
                                {a.status === "approved" ? "Approved" : a.status === "rejected" ? "Rejected" : "Pending Admin Verification"}
                              </Badge>
                            </div>
                            {a.rejection_reason && (
                              <p className="text-xs text-rose-500 mt-1">Reason: {a.rejection_reason}</p>
                            )}
                          </div>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="text-rose-500 h-7 w-7"
                            onClick={() => deleteAudioMutation.mutate(a.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <audio
                          controls
                          preload="none"
                          className="h-9 w-full"
                          src={`/api/ivr/audios/${a.id}/stream?token=${encodeURIComponent(token)}`}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 3: DND OPT-OUT BLOCKLIST */}
        <TabsContent value="dnd" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-rose-500" />
                DND / Opt-Out Blocklist ({dndItems.length})
              </CardTitle>
              <CardDescription>
                Numbers added here (or contacts who press 9 for Opt-Out in IVR) are automatically skipped in all future campaigns.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2 max-w-md">
                <Input
                  value={dndInput}
                  onChange={(e) => setDndInput(e.target.value)}
                  placeholder="+919876543210"
                />
                <Button onClick={() => addDndMutation.mutate()} disabled={addDndMutation.isPending}>
                  Add to DND
                </Button>
              </div>
              {dndItems.length === 0 ? (
                <div className="rounded-xl border border-dashed p-8 text-center text-xs text-muted-foreground">
                  No DND / opt-out numbers yet.
                </div>
              ) : (
                <div className="divide-y border rounded-xl">
                  {dndItems.map((item) => (
                    <div key={item.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono font-semibold">{item.phone_number}</span>
                        <span className="text-muted-foreground ml-2">• {item.reason}</span>
                      </div>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-500" onClick={() => removeDndMutation.mutate(item.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Campaign Call Results Dialog */}
      <Dialog open={Boolean(inspectCampId)} onOpenChange={(o) => !o && setInspectCampId(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[82vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>IVR Campaign Call Results</DialogTitle>
            <DialogDescription>Per-contact keypad press, WhatsApp trigger status, duration &amp; credits used.</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto">
            {campCallsLoading ? (
              <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
            ) : (
              <div className="divide-y border rounded-lg">
                {(campCallsData?.calls || []).map((c: any) => (
                  <div key={c.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold">
                        {c.contact_name ? `${c.contact_name} • ` : ""}
                        <span className="font-mono">{c.phone_number}</span>
                      </div>
                      <div className="text-muted-foreground">
                        Status: <strong>{c.status}</strong>
                        {c.retry_count > 0 ? ` (Attempt #${c.retry_count + 1})` : ""} • Duration:{" "}
                        <strong>{formatDuration(c.duration_sec)}</strong> • Credits:{" "}
                        <strong>{Number(c.credits_used || 0).toFixed(2)}</strong>
                        {c.amd_result ? ` • AMD: ${c.amd_result}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {c.dtmf_pressed && (
                        <Badge className="bg-indigo-500/15 text-indigo-600 border-indigo-500/30 font-mono">
                          Pressed {c.dtmf_pressed}
                        </Badge>
                      )}
                      {c.whatsapp_sent && (
                        <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30">
                          <MessageSquare className="h-3 w-3 mr-1" /> WhatsApp Sent
                        </Badge>
                      )}
                      {c.action_taken && !c.whatsapp_sent && (
                        <Badge variant="outline">{c.action_taken}</Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
