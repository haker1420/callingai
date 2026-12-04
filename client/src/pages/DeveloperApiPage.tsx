import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Key,
  Webhook,
  Wrench,
  BookOpen,
  Plus,
  Trash2,
  Copy,
  Check,
  Send,
  Loader2,
  Code2,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ExternalLink,
  Phone,
} from "lucide-react";

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

interface WebhookRow {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  is_active: boolean;
  last_status_code: number | null;
  last_error: string | null;
  last_triggered_at: string | null;
  created_at: string;
}

interface ToolParam {
  name: string;
  type: "STRING" | "NUMBER" | "BOOLEAN";
  description: string;
  required: boolean;
}

interface CustomToolRow {
  id: string;
  agent_id: string | null;
  agent_name?: string | null;
  name: string;
  description: string;
  method: "POST" | "GET";
  url: string;
  headers: Record<string, string>;
  parameters: ToolParam[];
  is_active: boolean;
  last_status_code: number | null;
  last_called_at: string | null;
  created_at: string;
}

interface AgentItem {
  id: string;
  name: string;
  openaiVoice?: string | null;
}

const ALL_WEBHOOK_EVENTS = [
  { id: "call.started", label: "call.started" },
  { id: "call.answered", label: "call.answered" },
  { id: "call.completed", label: "call.completed" },
  { id: "call.failed", label: "call.failed" },
  { id: "appointment.booked", label: "appointment.booked" },
  { id: "call.transferred", label: "call.transferred" },
];

export default function DeveloperApiPage() {
  const { toast } = useToast();
  const apiBaseUrl =
    typeof window !== "undefined" && !window.location.hostname.includes("callingai.in") && window.location.hostname !== "localhost"
      ? `${window.location.origin}/api/v1`
      : "https://api.callingai.in/v1";

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyText = (text: string, id: string, label = "Copied to clipboard") => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast({ title: label });
    setTimeout(() => setCopiedId(null), 2000);
  };

  // --- API Keys State ---
  const [newKeyName, setNewKeyName] = useState("");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  // --- Embeddable Dialer Test Generator State ---
  const [embedTestTo, setEmbedTestTo] = useState("+91");
  const [embedTestLabel, setEmbedTestLabel] = useState("Company Support Desk");
  const [embedResult, setEmbedResult] = useState<{
    token: string;
    embedUrl: string;
    iframeHtml: string;
    expiresInSeconds: number;
  } | null>(null);
  const [generatingEmbed, setGeneratingEmbed] = useState(false);

  const handleGenerateEmbedToken = async () => {
    setGeneratingEmbed(true);
    try {
      const res = await apiRequest("POST", "/api/dialer/embed-token", {
        to: embedTestTo.trim() && embedTestTo.trim() !== "+91" ? embedTestTo.trim() : undefined,
        agentLabel: embedTestLabel.trim() || undefined,
        ttlMinutes: 60,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate embed token");
      setEmbedResult(data);
      toast({ title: "Embed Dialer Token Generated (Valid 60 mins)" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.message || "Could not generate token", variant: "destructive" });
    } finally {
      setGeneratingEmbed(false);
    }
  };

  const { data: apiKeys = [], isLoading: keysLoading } = useQuery<ApiKeyRow[]>({
    queryKey: ["/api/developer/keys"],
  });

  const createKeyMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await apiRequest("POST", "/api/developer/keys", { name });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create API key");
      return data;
    },
    onSuccess: (data) => {
      setRevealedKey(data.apiKey);
      setNewKeyName("");
      queryClient.invalidateQueries({ queryKey: ["/api/developer/keys"] });
      toast({ title: "API Key Created", description: "Copy and store this secret key now — it won't be shown again." });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteKeyMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/developer/keys/${id}`);
      if (!res.ok) throw new Error("Failed to revoke key");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/developer/keys"] });
      toast({ title: "API Key Revoked" });
    },
  });

  // --- Webhooks State ---
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whEvents, setWhEvents] = useState<string[]>([
    "call.completed",
    "call.failed",
    "appointment.booked",
    "call.transferred",
  ]);
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);

  const { data: webhooks = [], isLoading: webhooksLoading } = useQuery<WebhookRow[]>({
    queryKey: ["/api/developer/webhooks"],
  });

  const createWebhookMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/developer/webhooks", {
        name: whName.trim() || "Primary Webhook",
        url: whUrl.trim(),
        events: whEvents,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create webhook");
      return data;
    },
    onSuccess: () => {
      setWhName("");
      setWhUrl("");
      queryClient.invalidateQueries({ queryKey: ["/api/developer/webhooks"] });
      toast({ title: "Webhook Endpoint Saved" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const toggleWebhookMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const res = await apiRequest("PATCH", `/api/developer/webhooks/${id}`, { is_active });
      if (!res.ok) throw new Error("Failed to update webhook");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/developer/webhooks"] }),
  });

  const deleteWebhookMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/developer/webhooks/${id}`);
      if (!res.ok) throw new Error("Failed to delete webhook");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/developer/webhooks"] });
      toast({ title: "Webhook Deleted" });
    },
  });

  const handleTestWebhook = async (id: string) => {
    setTestingWebhookId(id);
    try {
      const res = await apiRequest("POST", `/api/developer/webhooks/${id}/test`);
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/developer/webhooks"] });
      if (data.ok) {
        toast({
          title: `Webhook Test Succeeded (HTTP ${data.statusCode})`,
          description: `Delivered in ${data.latencyMs}ms`,
        });
      } else {
        toast({
          title: `Webhook Test Failed (${data.error || "Error"})`,
          description: data.responsePreview || "Verify your endpoint accepts POST JSON.",
          variant: "destructive",
        });
      }
    } catch (err: any) {
      toast({ title: "Test Failed", description: err.message, variant: "destructive" });
    } finally {
      setTestingWebhookId(null);
    }
  };

  // --- Custom Live Mid-Call HTTP Tools State ---
  const { data: agents = [] } = useQuery<AgentItem[]>({
    queryKey: ["/api/agents"],
  });

  const { data: customTools = [], isLoading: toolsLoading } = useQuery<CustomToolRow[]>({
    queryKey: ["/api/developer/tools"],
  });

  const [toolName, setToolName] = useState("");
  const [toolAgentId, setToolAgentId] = useState("ALL");
  const [toolMethod, setToolMethod] = useState<"POST" | "GET">("POST");
  const [toolUrl, setToolUrl] = useState("");
  const [toolDesc, setToolDesc] = useState("");
  const [toolHeaderKey, setToolHeaderKey] = useState("x-api-key");
  const [toolHeaderVal, setToolHeaderVal] = useState("");
  const [toolParams, setToolParams] = useState<ToolParam[]>([
    { name: "booking_id", type: "STRING", description: "Booking ID or customer phone number", required: true },
  ]);
  const [testingToolId, setTestingToolId] = useState<string | null>(null);

  const createToolMutation = useMutation({
    mutationFn: async () => {
      const headers: Record<string, string> = {};
      if (toolHeaderKey.trim() && toolHeaderVal.trim()) {
        headers[toolHeaderKey.trim()] = toolHeaderVal.trim();
      }
      const res = await apiRequest("POST", "/api/developer/tools", {
        name: toolName.trim(),
        agent_id: toolAgentId === "ALL" ? null : toolAgentId,
        method: toolMethod,
        url: toolUrl.trim(),
        description: toolDesc.trim(),
        headers,
        parameters: toolParams.filter((p) => p.name.trim()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create live tool");
      return data;
    },
    onSuccess: () => {
      setToolName("");
      setToolUrl("");
      setToolDesc("");
      setToolHeaderVal("");
      queryClient.invalidateQueries({ queryKey: ["/api/developer/tools"] });
      toast({
        title: "Live Mid-Call Tool Created",
        description: "Gemini AI will automatically invoke this API endpoint during live phone calls.",
      });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const toggleToolMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const res = await apiRequest("PATCH", `/api/developer/tools/${id}`, { is_active });
      if (!res.ok) throw new Error("Failed to toggle tool");
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/developer/tools"] }),
  });

  const deleteToolMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/developer/tools/${id}`);
      if (!res.ok) throw new Error("Failed to delete tool");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/developer/tools"] });
      toast({ title: "Custom Tool Deleted" });
    },
  });

  const handleTestTool = async (id: string) => {
    setTestingToolId(id);
    try {
      const res = await apiRequest("POST", `/api/developer/tools/${id}/test`, {});
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/developer/tools"] });
      if (data.ok) {
        toast({
          title: `Tool Endpoint OK (HTTP ${data.statusCode} in ${data.latencyMs}ms)`,
          description:
            typeof data.responseBody === "string"
              ? data.responseBody.slice(0, 140)
              : JSON.stringify(data.responseBody).slice(0, 140),
        });
      } else {
        toast({
          title: `Tool Test Failed (${data.error || `HTTP ${data.statusCode}`})`,
          variant: "destructive",
        });
      }
    } catch (err: any) {
      toast({ title: "Tool Test Error", description: err.message, variant: "destructive" });
    } finally {
      setTestingToolId(null);
    }
  };

  // --- Code Documentation Snippets ---
  const [docLang, setDocLang] = useState("firebase");

  const codeExamples: Record<string, string> = {
    curl: `# 1. Trigger a live outbound AI confirmation call with custom variables
curl -X POST "${apiBaseUrl}/calls" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "toNumber": "+919876543210",
    "agentId": "YOUR_AGENT_ID",
    "contactName": "Rahul Sharma",
    "variables": {
      "booking_id": "BK-4821",
      "service": "Kundli Consultation",
      "slot_time": "Tomorrow at 5:00 PM",
      "astrologer_name": "Pandit Rakesh Ji"
    },
    "webhookUrl": "https://your-backend.com/api/ai-call-webhook"
  }'

# 2. Check call status & transcript
curl "${apiBaseUrl}/calls/CALL_ID" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY"

# 3. Check your AI Voice Minutes balance
curl "${apiBaseUrl}/balance" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY"`,

    firebase: `// Firebase Cloud Function v2 — Auto-call customer on new Firestore booking!
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onRequest } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import crypto from "crypto";

const AI_CALL_API_KEY = process.env.CALLINGAI_API_KEY;
const WEBHOOK_SECRET = process.env.CALLINGAI_WEBHOOK_SECRET;

// A) Trigger AI confirmation call the instant a booking is created in Firestore
export const onNewBookingCall = onDocumentCreated("bookings/{bookingId}", async (event) => {
  const booking = event.data?.data();
  if (!booking?.phone) return;

  const res = await fetch("${apiBaseUrl}/calls", {
    method: "POST",
    headers: {
      "Authorization": \`Bearer \${AI_CALL_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      toNumber: booking.phone, // E.164 format e.g. +919876543210
      contactName: booking.customerName,
      variables: {
        booking_id: event.params.bookingId,
        service: booking.serviceName || "Consultation",
        slot_time: \`\${booking.date} at \${booking.time}\`,
      },
    }),
  });
  const call = await res.json();
  await event.data.ref.update({ aiCallId: call.dbCallId || call.callId });
});

// B) Live Mid-Call Tool Endpoint (Gemini calls this while speaking!)
export const confirmBookingTool = onRequest(async (req, res) => {
  if (req.headers["x-api-key"] !== process.env.MY_TOOL_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const { booking_id, status, new_time } = req.body.arguments || {};
  await getFirestore().collection("bookings").doc(booking_id).update({
    status: status || "confirmed",
    ...(new_time ? { time: new_time } : {}),
    updatedBy: "AI Voice Agent",
  });
  return res.json({ success: true, message: \`Booking \${booking_id} updated to \${status || "confirmed"}.\` });
});`,

    node: `// Node.js / Express — Trigger Call + Verify Post-Call Webhook
import crypto from "crypto";

// 1. Trigger Outbound AI Call
const res = await fetch("${apiBaseUrl}/calls", {
  method: "POST",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    toNumber: "+919876543210",
    contactName: "Rahul Sharma",
    variables: { booking_id: "BK-4821", slot_time: "5:00 PM" },
  }),
});
const data = await res.json();
console.log("Call started:", data.dbCallId);

// 2. Verify Signed Webhook in Express
app.post("/webhooks/ai-call", express.raw({ type: "application/json" }), (req, res) => {
  const ts = req.headers["x-webhook-timestamp"];
  const sig = req.headers["x-webhook-signature"];
  const expected = "sha256=" + crypto
    .createHmac("sha256", process.env.WEBHOOK_SECRET)
    .update(\`\${ts}.\${req.body.toString("utf8")}\`)
    .digest("hex");

  if (sig !== expected) return res.status(401).send("Invalid signature");
  const event = JSON.parse(req.body.toString("utf8"));
  console.log("Event:", event.event, "Transcript:", event.data.transcript);
  res.sendStatus(200);
});`,

    php: `<?php
// PHP / Laravel — Trigger Live AI Call from Your Admin Panel
$payload = [
  "toNumber" => "+919876543210",
  "contactName" => "Rahul Sharma",
  "variables" => [
    "booking_id" => "BK-4821",
    "service" => "Kundli Consultation",
    "slot_time" => "Tomorrow at 5:00 PM",
  ],
];

$ch = curl_init("${apiBaseUrl}/calls");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer sk_live_YOUR_API_KEY",
    "Content-Type: application/json",
  ],
  CURLOPT_POSTFIELDS => json_encode($payload),
]);
$response = curl_exec($ch);
curl_close($ch);
echo $response;`,

    python: `# Python — Trigger Live AI Call & Check Status
import requests

API_KEY = "sk_live_YOUR_API_KEY"
HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}

resp = requests.post(
    "${apiBaseUrl}/calls",
    headers=HEADERS,
    json={
        "toNumber": "+919876543210",
        "contactName": "Rahul Sharma",
        "variables": {
            "booking_id": "BK-4821",
            "slot_time": "Tomorrow at 5:00 PM",
        },
    },
)
call = resp.json()
print("Started call:", call)

# Fetch transcript after call finishes
details = requests.get(f"${apiBaseUrl}/calls/{call['dbCallId']}", headers=HEADERS).json()
print("Transcript:", details.get("transcript"))`,
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-50 via-violet-50/40 to-background dark:from-indigo-950/40 dark:via-violet-950/20 dark:to-background border border-indigo-200/60 dark:border-indigo-900/50 p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 shrink-0">
              <Code2 className="h-7 w-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl md:text-3xl font-bold text-foreground">
                  Developer API &amp; Webhooks
                </h1>
                <Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30">
                  REST API v1
                </Badge>
                <a
                  href="/doc"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 transition-colors"
                >
                  Full API Docs (api.callingai.in/doc) ↗
                </a>
              </div>
              <p className="text-muted-foreground mt-1 text-sm max-w-2xl">
                Connect any website, mobile app, CRM, or Firebase backend to trigger AI calls, receive signed real-time webhooks, and let Gemini call your live database APIs mid-conversation.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 bg-background/80 backdrop-blur-sm border rounded-xl px-3.5 py-2 self-start md:self-auto">
            <span className="text-xs text-muted-foreground">Base URL:</span>
            <code className="text-xs font-mono font-semibold text-indigo-700 dark:text-indigo-300">
              {apiBaseUrl}
            </code>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => copyText(apiBaseUrl, "base-url", "Base URL copied")}
            >
              {copiedId === "base-url" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </div>

      <Tabs defaultValue="keys" className="space-y-6">
        <TabsList className="grid w-full grid-cols-2 md:grid-cols-5 h-auto gap-1 p-1">
          <TabsTrigger value="keys" className="gap-2 py-2.5">
            <Key className="h-4 w-4" />
            API Keys ({apiKeys.length})
          </TabsTrigger>
          <TabsTrigger value="embed-dialer" className="gap-2 py-2.5">
            <Phone className="h-4 w-4" />
            Embed Dialer
          </TabsTrigger>
          <TabsTrigger value="webhooks" className="gap-2 py-2.5">
            <Webhook className="h-4 w-4" />
            Webhooks ({webhooks.length})
          </TabsTrigger>
          <TabsTrigger value="tools" className="gap-2 py-2.5">
            <Wrench className="h-4 w-4" />
            Mid-Call Tools ({customTools.length})
          </TabsTrigger>
          <TabsTrigger value="docs" className="gap-2 py-2.5">
            <BookOpen className="h-4 w-4" />
            API Docs
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: API KEYS */}
        <TabsContent value="keys" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Key className="h-5 w-5 text-indigo-600" />
                Generate Secret API Key
              </CardTitle>
              <CardDescription>
                Use your API key in the <code className="font-mono text-xs bg-muted px-1.5 py-0.5 rounded">Authorization: Bearer sk_live_...</code> header from your server or Firebase Cloud Functions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3">
                <Input
                  placeholder="Key label (e.g. AstroApp Production, Firebase Backend)"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  className="flex-1"
                />
                <Button
                  onClick={() => createKeyMutation.mutate(newKeyName || "Production API Key")}
                  disabled={createKeyMutation.isPending}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {createKeyMutation.isPending ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4 mr-2" />
                  )}
                  Generate API Key
                </Button>
              </div>

              {revealedKey && (
                <div className="rounded-xl border-2 border-emerald-500/50 bg-emerald-500/10 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4" />
                      Save your new secret API key now — it will not be shown again!
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => copyText(revealedKey, "new-api-key", "Secret API Key copied")}
                    >
                      {copiedId === "new-api-key" ? <Check className="h-3.5 w-3.5 mr-1 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
                      Copy Key
                    </Button>
                  </div>
                  <code className="block w-full bg-background border rounded-lg px-3 py-2 text-xs font-mono break-all select-all">
                    {revealedKey}
                  </code>
                </div>
              )}

              <div className="space-y-2 pt-2">
                {keysLoading ? (
                  <div className="text-sm text-muted-foreground py-6 text-center">Loading API keys...</div>
                ) : apiKeys.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                    No API keys yet. Generate your first key above to start calling <code className="font-mono">/api/v1/calls</code>.
                  </div>
                ) : (
                  apiKeys.map((k) => (
                    <div
                      key={k.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3.5 bg-card"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{k.name}</span>
                          <Badge variant="outline" className="text-[11px] font-mono">
                            {k.key_prefix}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Created {new Date(k.created_at).toLocaleDateString()} •{" "}
                          {k.last_used_at
                            ? `Last used ${new Date(k.last_used_at).toLocaleString()}`
                            : "Never used yet"}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive hover:bg-destructive/10 self-end sm:self-auto"
                        onClick={() => deleteKeyMutation.mutate(k.id)}
                        disabled={deleteKeyMutation.isPending}
                      >
                        <Trash2 className="h-4 w-4 mr-1.5" />
                        Revoke
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: POST-CALL WEBHOOKS */}
        <TabsContent value="webhooks" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Webhook className="h-5 w-5 text-indigo-600" />
                Add Post-Call Webhook Endpoint
              </CardTitle>
              <CardDescription>
                Receive real-time signed JSON payloads (with call status, duration, minutes used, transcript, variables, and bookings) directly to your server or Firebase Function URL.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label>Label</Label>
                  <Input
                    placeholder="e.g. Firebase Booking Webhook"
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                  />
                </div>
                <div className="md:col-span-2 space-y-1.5">
                  <Label>Webhook HTTPS URL</Label>
                  <Input
                    placeholder="https://us-central1-yourapp.cloudfunctions.net/aiCallWebhook"
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Subscribed Events</Label>
                <div className="flex flex-wrap gap-2">
                  {ALL_WEBHOOK_EVENTS.map((ev) => {
                    const selected = whEvents.includes(ev.id);
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() =>
                          setWhEvents((prev) =>
                            prev.includes(ev.id) ? prev.filter((x) => x !== ev.id) : [...prev, ev.id]
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-all ${
                          selected
                            ? "border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold"
                            : "border-border text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        {ev.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                onClick={() => createWebhookMutation.mutate()}
                disabled={!whUrl.trim() || createWebhookMutation.isPending}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {createWebhookMutation.isPending ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4 mr-2" />
                )}
                Add Webhook Endpoint
              </Button>

              <div className="space-y-3 pt-2">
                {webhooksLoading ? (
                  <div className="text-sm text-muted-foreground py-6 text-center">Loading webhooks...</div>
                ) : webhooks.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                    No webhook endpoints configured yet. Add your backend URL above to receive real-time call results.
                  </div>
                ) : (
                  webhooks.map((wh) => (
                    <div key={wh.id} className="rounded-xl border p-4 space-y-3 bg-card">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm">{wh.name}</span>
                            {wh.last_status_code ? (
                              <Badge
                                variant="outline"
                                className={
                                  wh.last_status_code >= 200 && wh.last_status_code < 300
                                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs"
                                    : "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 text-xs"
                                }
                              >
                                {wh.last_status_code >= 200 && wh.last_status_code < 300 ? (
                                  <CheckCircle2 className="h-3 w-3 mr-1" />
                                ) : (
                                  <AlertCircle className="h-3 w-3 mr-1" />
                                )}
                                Last: HTTP {wh.last_status_code}
                              </Badge>
                            ) : wh.last_error ? (
                              <Badge variant="destructive" className="text-xs">
                                {wh.last_error}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="text-xs font-mono text-muted-foreground truncate">{wh.url}</div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <Switch
                            checked={wh.is_active}
                            onCheckedChange={(checked) =>
                              toggleWebhookMutation.mutate({ id: wh.id, is_active: checked })
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleTestWebhook(wh.id)}
                            disabled={testingWebhookId === wh.id}
                          >
                            {testingWebhookId === wh.id ? (
                              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5 mr-1.5" />
                            )}
                            Send Test
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => deleteWebhookMutation.mutate(wh.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-muted-foreground">Signing Secret:</span>
                          <code className="font-mono bg-muted px-2 py-0.5 rounded">{wh.secret}</code>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            onClick={() => copyText(wh.secret, `whsec-${wh.id}`, "Signing secret copied")}
                          >
                            {copiedId === `whsec-${wh.id}` ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {(wh.events || []).map((ev) => (
                            <Badge key={ev} variant="secondary" className="text-[10px] font-mono">
                              {ev}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: LIVE MID-CALL CUSTOM HTTP TOOLS */}
        <TabsContent value="tools" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-indigo-600" />
                Live Mid-Call Custom API Tools
              </CardTitle>
              <CardDescription>
                Let your Gemini AI Agent query or update your live database (Firebase, CRM, Booking System, Shopify) <strong>while talking on the phone</strong>. For example: <code className="font-mono text-xs">check_booking</code>, <code className="font-mono text-xs">confirm_booking</code>, or <code className="font-mono text-xs">check_astrologer_slots</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label>Tool Name (snake_case)</Label>
                  <Input
                    placeholder="e.g. confirm_booking"
                    value={toolName}
                    onChange={(e) => setToolName(e.target.value)}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Attach to Agent</Label>
                  <Select value={toolAgentId} onValueChange={setToolAgentId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All My AI Agents</SelectItem>
                      {agents.map((ag) => (
                        <SelectItem key={ag.id} value={ag.id}>
                          {ag.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>HTTP Method</Label>
                  <Select value={toolMethod} onValueChange={(v: any) => setToolMethod(v)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="POST">POST (JSON Body)</SelectItem>
                      <SelectItem value="GET">GET (Query Params)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>External API / Firebase Function Endpoint URL</Label>
                <Input
                  placeholder="https://us-central1-yourapp.cloudfunctions.net/confirmBookingTool"
                  value={toolUrl}
                  onChange={(e) => setToolUrl(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label>When should the AI call this tool? (Instruction for Gemini)</Label>
                <Textarea
                  rows={2}
                  placeholder="Call this tool to confirm, reschedule, or check status of a customer's consultation booking in our database."
                  value={toolDesc}
                  onChange={(e) => setToolDesc(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Auth Header Name (Optional)</Label>
                  <Input
                    placeholder="x-api-key or Authorization"
                    value={toolHeaderKey}
                    onChange={(e) => setToolHeaderKey(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Auth Header Value (Optional)</Label>
                  <Input
                    type="password"
                    placeholder="Bearer your-backend-secret"
                    value={toolHeaderVal}
                    onChange={(e) => setToolHeaderVal(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              {/* Dynamic Parameters Builder */}
              <div className="space-y-2 rounded-xl border p-3.5 bg-muted/30">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold">Parameters Gemini Should Extract &amp; Send</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setToolParams((prev) => [
                        ...prev,
                        { name: "", type: "STRING", description: "", required: false },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Add Parameter
                  </Button>
                </div>

                {toolParams.map((p, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <Input
                      className="sm:col-span-3 font-mono text-xs"
                      placeholder="param_name"
                      value={p.name}
                      onChange={(e) =>
                        setToolParams((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                        )
                      }
                    />
                    <Select
                      value={p.type}
                      onValueChange={(v: any) =>
                        setToolParams((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, type: v } : item))
                        )
                      }
                    >
                      <SelectTrigger className="sm:col-span-2 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="STRING">STRING</SelectItem>
                        <SelectItem value="NUMBER">NUMBER</SelectItem>
                        <SelectItem value="BOOLEAN">BOOLEAN</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      className="sm:col-span-5 text-xs"
                      placeholder="Description for AI (e.g. Confirmed or rescheduled)"
                      value={p.description}
                      onChange={(e) =>
                        setToolParams((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                        )
                      }
                    />
                    <div className="sm:col-span-2 flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={p.required}
                          onChange={(e) =>
                            setToolParams((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, required: e.target.checked } : item
                              )
                            )
                          }
                        />
                        Req
                      </label>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        onClick={() => setToolParams((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <Button
                onClick={() => createToolMutation.mutate()}
                disabled={!toolName.trim() || !toolUrl.trim() || !toolDesc.trim() || createToolMutation.isPending}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {createToolMutation.isPending ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4 mr-2" />
                )}
                Save Live Mid-Call Tool
              </Button>

              {/* Existing Tools List */}
              <div className="space-y-3 pt-2">
                {toolsLoading ? (
                  <div className="text-sm text-muted-foreground py-6 text-center">Loading tools...</div>
                ) : customTools.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                    No custom live tools yet. Add your first tool above so Gemini can read/write your database live during calls.
                  </div>
                ) : (
                  customTools.map((tool) => (
                    <div key={tool.id} className="rounded-xl border p-4 space-y-2.5 bg-card">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <code className="font-mono font-bold text-sm text-indigo-700 dark:text-indigo-300">
                              {tool.name}()
                            </code>
                            <Badge variant="outline" className="text-[11px] font-mono">
                              {tool.method}
                            </Badge>
                            <Badge variant="secondary" className="text-[11px]">
                              {tool.agent_name || "All Agents"}
                            </Badge>
                            {tool.last_status_code && (
                              <Badge
                                variant="outline"
                                className={
                                  tool.last_status_code >= 200 && tool.last_status_code < 300
                                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px]"
                                    : "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 text-[11px]"
                                }
                              >
                                Last: HTTP {tool.last_status_code}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">{tool.description}</p>
                          <div className="text-xs font-mono text-muted-foreground truncate">{tool.url}</div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <Switch
                            checked={tool.is_active}
                            onCheckedChange={(checked) =>
                              toggleToolMutation.mutate({ id: tool.id, is_active: checked })
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleTestTool(tool.id)}
                            disabled={testingToolId === tool.id}
                          >
                            {testingToolId === tool.id ? (
                              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5 mr-1.5" />
                            )}
                            Test Tool
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => deleteToolMutation.mutate(tool.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 5: EMBEDDABLE HUMAN DIALER FOR CLIENT ADMIN PANELS */}
        <TabsContent value="embed-dialer" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Phone className="h-5 w-5 text-emerald-500" />
                    Embeddable Human Dialer (Company Admin Panels &amp; CRMs)
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Let your API clients call customers directly from inside their own company admin panel. Uses short-lived signed tokens (never exposes their master API key) and bills <strong>1 Credit / min</strong>.
                  </CardDescription>
                </div>
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30">
                  1 Credit / min • Zero AI Cost
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Interactive Test Embed Token Generator */}
              <div className="rounded-2xl border bg-muted/30 p-4 space-y-4">
                <div className="text-sm font-semibold">Live Embed Preview &amp; Token Generator</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Pre-fill Customer Number (optional)</Label>
                    <Input
                      value={embedTestTo}
                      onChange={(e) => setEmbedTestTo(e.target.value)}
                      placeholder="+919876543210"
                      className="font-mono text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Dialer Header Title</Label>
                    <Input
                      value={embedTestLabel}
                      onChange={(e) => setEmbedTestLabel(e.target.value)}
                      placeholder="Company Support Desk"
                      className="text-sm"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      onClick={handleGenerateEmbedToken}
                      disabled={generatingEmbed}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                      data-testid="button-generate-embed-token"
                    >
                      {generatingEmbed ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                      Generate Live Embed Link
                    </Button>
                  </div>
                </div>

                {embedResult && (
                  <div className="space-y-3 pt-2 border-t">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs text-muted-foreground">Embed URL (valid 60 min)</Label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => copyText(embedResult.embedUrl, "embed-url", "Embed URL copied")}
                          >
                            {copiedId === "embed-url" ? <Check className="h-3 w-3 mr-1 text-emerald-500" /> : <Copy className="h-3 w-3 mr-1" />}
                            Copy URL
                          </Button>
                          <a href={embedResult.embedUrl} target="_blank" rel="noopener noreferrer">
                            <Button size="sm" variant="outline" className="h-7 text-xs">
                              <ExternalLink className="h-3 w-3 mr-1" />
                              Open Dialer
                            </Button>
                          </a>
                        </div>
                      </div>
                      <pre className="p-2.5 rounded-xl bg-slate-950 text-emerald-300 text-xs overflow-x-auto font-mono">
                        {embedResult.embedUrl}
                      </pre>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs text-muted-foreground">Drop-in HTML Iframe</Label>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => copyText(embedResult.iframeHtml, "embed-iframe", "Iframe code copied")}
                        >
                          {copiedId === "embed-iframe" ? <Check className="h-3 w-3 mr-1 text-emerald-500" /> : <Copy className="h-3 w-3 mr-1" />}
                          Copy Iframe
                        </Button>
                      </div>
                      <pre className="p-2.5 rounded-xl bg-slate-950 text-sky-300 text-xs overflow-x-auto font-mono">
                        {embedResult.iframeHtml}
                      </pre>
                    </div>
                  </div>
                )}
              </div>

              {/* Production API Integration Code */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-sm">1. Generate Token from Your Company Backend</h4>
                  <Badge variant="outline" className="font-mono text-xs">POST {apiBaseUrl}/dialer/token</Badge>
                </div>
                <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs overflow-x-auto font-mono leading-relaxed">
{`// Node.js / Express / Firebase Cloud Function (server-side)
const response = await fetch("${apiBaseUrl}/dialer/token", {
  method: "POST",
  headers: {
    "Authorization": "Bearer cai_live_YOUR_API_KEY",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    to: "+919876543210",          // optional pre-filled customer number
    contactName: "Rahul Sharma",  // optional customer name
    agentLabel: "Acme Support",   // optional title shown in dialer header
    ttlMinutes: 60                // token validity (5–480 mins)
  })
});
const { embedUrl, iframeHtml, token } = await response.json();`}
                </pre>

                <h4 className="font-semibold text-sm pt-2">2. Embed in Your Company Admin Panel &amp; Listen to Live Events</h4>
                <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs overflow-x-auto font-mono leading-relaxed">
{`<!-- Add inside your Admin Panel / CRM -->
<iframe
  id="callingai-dialer"
  src="EMBED_URL_FROM_STEP_1"
  allow="microphone; autoplay"
  style="width:390px; height:590px; border:0; border-radius:24px; overflow:hidden;"
></iframe>

<script>
  // Listen for live call events in your CRM
  window.addEventListener("message", (ev) => {
    if (ev.data?.source !== "callingai-dialer") return;
    console.log("Dialer Event:", ev.data.event, ev.data);
    // Events: ready | call.started | call.ringing | call.connected | call.transferred | call.ended
  });

  // Trigger click-to-dial from any customer row in your CRM:
  function callCustomer(phone, name) {
    document.getElementById("callingai-dialer").contentWindow.postMessage({
      source: "callingai-host",
      action: "dial",
      to: phone,
      name: name
    }, "*");
  }
</script>`}
                </pre>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: INTERACTIVE API DOCUMENTATION */}
        <TabsContent value="docs" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-indigo-600" />
                REST API v1 Reference &amp; Integration Guide
              </CardTitle>
              <CardDescription>
                Share these endpoints and copy-paste snippets with your developers to connect any website, Firebase app, or custom CRM panel.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Endpoint Quick Table */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { method: "POST", path: "/v1/calls", desc: "Trigger a live outbound AI call with dynamic {{variables}} & per-call webhookUrl" },
                  { method: "GET", path: "/v1/calls", desc: "List recent calls (supports ?limit=25&status=completed&direction=outbound)" },
                  { method: "GET", path: "/v1/calls/:id", desc: "Fetch live call status, full transcript, minutes deducted, variables & bookings" },
                  { method: "POST", path: "/v1/calls/:id/hangup", desc: "Disconnect an active call immediately from your backend" },
                  { method: "GET", path: "/v1/agents", desc: "List your AI Voice Agents with their voice & audio tier (1x / 1.5x)" },
                  { method: "GET", path: "/v1/balance", desc: "Check remaining lifetime AI Voice Minutes balance" },
                ].map((ep) => (
                  <div key={ep.path + ep.method} className="rounded-xl border p-3.5 space-y-1 bg-muted/20">
                    <div className="flex items-center gap-2">
                      <Badge
                        className={
                          ep.method === "POST"
                            ? "bg-emerald-600 text-white font-mono text-[11px]"
                            : "bg-indigo-600 text-white font-mono text-[11px]"
                        }
                      >
                        {ep.method}
                      </Badge>
                      <code className="font-mono text-xs font-semibold">{ep.path}</code>
                    </div>
                    <p className="text-xs text-muted-foreground">{ep.desc}</p>
                  </div>
                ))}
              </div>

              {/* Language Code Switcher */}
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { id: "firebase", label: "Firebase Functions" },
                      { id: "curl", label: "cURL" },
                      { id: "node", label: "Node.js / Express" },
                      { id: "php", label: "PHP / Laravel" },
                      { id: "python", label: "Python" },
                    ].map((lang) => (
                      <Button
                        key={lang.id}
                        size="sm"
                        variant={docLang === lang.id ? "default" : "outline"}
                        onClick={() => setDocLang(lang.id)}
                        className={docLang === lang.id ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}
                      >
                        {lang.label}
                      </Button>
                    ))}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(codeExamples[docLang], `code-${docLang}`, "Code snippet copied")}
                  >
                    {copiedId === `code-${docLang}` ? (
                      <Check className="h-3.5 w-3.5 mr-1.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Copy Code
                  </Button>
                </div>

                <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed border border-slate-800">
                  <code>{codeExamples[docLang]}</code>
                </pre>
              </div>

              {/* Webhook & Live Tool Payload Specs */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border p-4 space-y-2">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <Webhook className="h-4 w-4 text-indigo-600" />
                    Post-Call Webhook Payload (POST JSON)
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Verified via <code className="font-mono">X-Webhook-Signature: sha256=HMAC(secret, timestamp + "." + rawBody)</code>
                  </p>
                  <pre className="rounded-lg bg-slate-950 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto">
{`{
  "id": "evt_98af21c0...",
  "event": "call.completed",
  "timestamp": "2026-12-02T10:30:00.000Z",
  "data": {
    "callId": "db-uuid",
    "direction": "outbound",
    "from": "+918071033840",
    "to": "+919876543210",
    "status": "completed",
    "durationSeconds": 54,
    "minutesDeducted": 1.5,
    "audioTier": "hd",
    "variables": { "booking_id": "BK-4821" },
    "bookedAppointments": [],
    "transcript": "AI: Namaste...\\nHuman: Yes confirm..."
  }
}`}
                  </pre>
                </div>

                <div className="rounded-xl border p-4 space-y-2">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <Wrench className="h-4 w-4 text-indigo-600" />
                    Live Mid-Call Tool Request → Response
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Your endpoint receives this JSON during the call and should reply with JSON within 6 seconds:
                  </p>
                  <pre className="rounded-lg bg-slate-950 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto">
{`// Request sent by Gemini AI mid-call:
{
  "toolName": "confirm_booking",
  "arguments": { "booking_id": "BK-4821" },
  "call": {
    "callId": "db-uuid",
    "direction": "inbound",
    "callerNumber": "+919876543210",
    "variables": { ... }
  }
}

// Your backend returns JSON (AI speaks this live!):
{
  "success": true,
  "message": "Booking BK-4821 confirmed for 5 PM."
}`}
                  </pre>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
