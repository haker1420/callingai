import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Zap,
  Copy,
  Check,
  Trash2,
  PhoneCall,
  FileSpreadsheet,
  Globe,
  ShoppingBag,
  Megaphone,
  History,
  Loader2,
  Clock,
  Code2,
} from "lucide-react";

const SOURCE_OPTIONS = [
  { id: "meta_leads", label: "Meta / Facebook Lead Ads", badge: "Ads", desc: "Auto-call Facebook & Instagram leads in 5s" },
  { id: "shopify_cod", label: "Shopify COD Confirmation", badge: "E-Com", desc: "Auto-call COD buyers to confirm order & cut RTO" },
  { id: "indiamart", label: "IndiaMART / JustDial", badge: "B2B", desc: "Instant AI call on every new buyer inquiry" },
  { id: "google_forms", label: "Google Forms / Zapier / Pabbly", badge: "No-Code", desc: "Connect Sheets, Make, Zapier, or Pabbly" },
  { id: "website_form", label: "Website Form / Universal JSON", badge: "Web", desc: "Elementor, WordPress, Typeform, or custom form" },
];

const GOOGLE_SHEETS_APPS_SCRIPT = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var payload = JSON.parse(e.postData.contents || '{}');
  var d = payload.data || payload;
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Timestamp', 'Call ID', 'Agent', 'Lead Name', 'Phone', 'Status', 'Duration (s)', 'Credits', 'Transcript', 'Variables']);
  }
  sheet.appendRow([
    new Date().toISOString(),
    d.callId || '',
    d.agentName || '',
    d.contactName || '',
    d.to || d.from || '',
    d.status || '',
    d.durationSeconds || 0,
    d.minutesDeducted || 0,
    d.transcript || '',
    JSON.stringify(d.variables || {})
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;

export default function LeadTriggersPage() {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [sourceType, setSourceType] = useState("meta_leads");
  const [agentId, setAgentId] = useState("");
  const [delaySeconds, setDelaySeconds] = useState(5);
  const [callingHoursOnly, setCallingHoursOnly] = useState(true);
  const [whatsappTemplateId, setWhatsappTemplateId] = useState("none");
  const [sheetsWebhookUrl, setSheetsWebhookUrl] = useState("");

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testTriggerId, setTestTriggerId] = useState<string | null>(null);
  const [testName, setTestName] = useState("Test Customer");
  const [testPhone, setTestPhone] = useState("");
  const [logsTriggerId, setLogsTriggerId] = useState<string | null>(null);
  const [sheetsGuideOpen, setSheetsGuideOpen] = useState(false);

  const { data: triggersData, isLoading } = useQuery<{ triggers: any[] }>({
    queryKey: ["/api/lead-triggers"],
  });
  const { data: agentsRaw } = useQuery<any>({
    queryKey: ["/api/agents"],
  });
  const { data: waTplData } = useQuery<{ templates: Array<{ id: string; name: string }> }>({
    queryKey: ["/api/whatsapp/templates"],
  });
  const { data: logsData, isLoading: logsLoading } = useQuery<{ logs: any[] }>({
    queryKey: ["/api/lead-triggers", logsTriggerId, "logs"],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/lead-triggers/${logsTriggerId}/logs`);
      return res.json();
    },
    enabled: Boolean(logsTriggerId),
  });

  const triggers = triggersData?.triggers || [];
  const agents: Array<{ id: string; name: string }> = Array.isArray(agentsRaw)
    ? agentsRaw
    : Array.isArray(agentsRaw?.agents)
    ? agentsRaw.agents
    : [];
  const waTemplates = waTplData?.templates || [];

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/lead-triggers", {
        name,
        sourceType,
        agentId,
        delaySeconds,
        callingHoursOnly,
        whatsappTemplateId: whatsappTemplateId === "none" ? null : whatsappTemplateId,
        sheetsWebhookUrl: sheetsWebhookUrl.trim() || null,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create trigger");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/lead-triggers"] });
      toast({ title: "Lead-to-Call Trigger Created!", description: "Copy the webhook URL and paste it into your lead source." });
      setName("");
      setSheetsWebhookUrl("");
    },
    onError: (err: any) => {
      toast({ title: "Creation Failed", description: err?.message, variant: "destructive" });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/lead-triggers/${id}`, { isActive });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/lead-triggers"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/lead-triggers/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/lead-triggers"] });
      toast({ title: "Trigger Deleted" });
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/lead-triggers/${testTriggerId}/test`, {
        name: testName,
        phone: testPhone,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Test call failed");
      return json;
    },
    onSuccess: () => {
      toast({ title: "Instant Test AI Call Triggered!", description: `Dialing ${testPhone} now.` });
      setTestTriggerId(null);
      queryClient.invalidateQueries({ queryKey: ["/api/lead-triggers"] });
    },
    onError: (err: any) => {
      toast({ title: "Test Call Failed", description: err?.message, variant: "destructive" });
    },
  });

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    toast({ title: "Copied to clipboard!" });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-br from-amber-50 via-indigo-50/60 to-emerald-50/40 dark:from-amber-950/30 dark:via-indigo-950/40 dark:to-emerald-950/20 border p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-amber-500 to-indigo-600 flex items-center justify-center text-white shadow-lg">
              <Zap className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">Instant Lead-to-Call Triggers &amp; Google Sheets Sync</h1>
              <p className="text-sm text-muted-foreground">
                Call every new Facebook Ad, Shopify COD order, IndiaMART, or Website lead automatically in 5 seconds — and log call outcomes directly into Google Sheets.
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={() => setSheetsGuideOpen(true)} className="shrink-0">
            <FileSpreadsheet className="h-4 w-4 mr-2 text-emerald-600" />
            Google Sheets Setup Script
          </Button>
        </div>
      </div>

      {/* Create Trigger Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Create 1-Click Lead Trigger</CardTitle>
          <CardDescription>
            Choose your lead source and AI Agent. CallingAI gives you a ready-to-paste webhook URL with zero coding required.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Source Selector Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {SOURCE_OPTIONS.map((opt) => {
              const active = sourceType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSourceType(opt.id)}
                  className={`text-left rounded-xl border p-3 transition-all ${
                    active
                      ? "border-indigo-500 bg-indigo-500/10 ring-1 ring-indigo-500/30"
                      : "bg-card hover:border-indigo-400/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="font-semibold text-xs">{opt.label}</span>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0">{opt.badge}</Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label>Trigger Name *</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Facebook Real Estate Leads"
              />
            </div>
            <div className="space-y-1.5">
              <Label>AI Voice Agent to Call *</Label>
              <Select value={agentId} onValueChange={setAgentId}>
                <SelectTrigger><SelectValue placeholder="Select AI Agent..." /></SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Optional Instant WhatsApp Template</Label>
              <Select value={whatsappTemplateId} onValueChange={setWhatsappTemplateId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No WhatsApp (Call Only)</SelectItem>
                  {waTemplates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-6 space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Post-Call Google Sheets / CRM Webhook URL (Optional)
              </Label>
              <Input
                value={sheetsWebhookUrl}
                onChange={(e) => setSheetsWebhookUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec (auto-logs every completed call)"
              />
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label>Call Delay (sec)</Label>
              <Input
                type="number"
                min={0}
                max={300}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(parseInt(e.target.value, 10) || 0)}
              />
            </div>
            <div className="md:col-span-4 flex items-center justify-between gap-3 pb-1">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <Switch checked={callingHoursOnly} onCheckedChange={setCallingHoursOnly} />
                <span>TRAI Hours (9 AM – 9 PM IST)</span>
              </label>
              <Button
                onClick={() => createMutation.mutate()}
                disabled={createMutation.isPending}
                className="bg-indigo-600 hover:bg-indigo-700 text-white shrink-0"
              >
                {createMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Create Trigger
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Active Triggers List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Your Active Lead Triggers ({triggers.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : triggers.length === 0 ? (
            <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
              No lead triggers created yet. Create your first trigger above to start calling new leads automatically!
            </div>
          ) : (
            <div className="space-y-3">
              {triggers.map((tr) => (
                <div key={tr.id} className="rounded-xl border p-4 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold">{tr.name}</span>
                        <Badge variant="outline" className="text-[11px] uppercase">{tr.source_type}</Badge>
                        <Badge className={tr.is_active ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" : "bg-slate-500/15 text-slate-500"}>
                          {tr.is_active ? "Active" : "Paused"}
                        </Badge>
                        {tr.sheets_webhook_url && (
                          <Badge className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 text-[10px]">
                            <FileSpreadsheet className="h-3 w-3 mr-1" /> Sheets Sync On
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap gap-3">
                        <span>Agent: <strong>{tr.agent_name || tr.agent_id}</strong></span>
                        <span>Delay: <strong>{tr.delay_seconds}s</strong></span>
                        <span>Triggered: <strong>{tr.total_triggered || 0} leads</strong></span>
                        {tr.calling_hours_only && (
                          <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> 9AM–9PM IST</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Switch
                        checked={Boolean(tr.is_active)}
                        onCheckedChange={(v) => toggleMutation.mutate({ id: tr.id, isActive: v })}
                      />
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                        onClick={() => {
                          setTestTriggerId(tr.id);
                          setTestPhone("");
                        }}
                      >
                        <PhoneCall className="h-3.5 w-3.5 mr-1" /> Test Call
                      </Button>
                      <Button size="sm" variant="outline" className="text-xs" onClick={() => setLogsTriggerId(tr.id)}>
                        <History className="h-3.5 w-3.5 mr-1" /> Logs
                      </Button>
                      <Button size="icon" variant="ghost" className="text-rose-500 h-8 w-8" onClick={() => deleteMutation.mutate(tr.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {/* Webhook URL Copy Strip */}
                  <div className="flex items-center gap-2 bg-muted/40 rounded-lg px-3 py-2 border">
                    <Globe className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                    <code className="text-xs font-mono truncate flex-1">{tr.webhookUrl}</code>
                    <Button size="sm" variant="secondary" className="h-7 text-xs shrink-0" onClick={() => copyText(tr.webhookUrl, tr.id)}>
                      {copiedId === tr.id ? <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
                      Copy URL
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Test Call Dialog */}
      <Dialog open={Boolean(testTriggerId)} onOpenChange={(o) => !o && setTestTriggerId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Test Instant Lead-to-Call Trigger</DialogTitle>
            <DialogDescription>
              Simulate an incoming lead right now — your AI Agent will call this number immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Test Lead Name</Label>
              <Input value={testName} onChange={(e) => setTestName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Phone Number (E.164, e.g. +919876543210)</Label>
              <Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="+919876543210" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestTriggerId(null)}>Cancel</Button>
            <Button
              onClick={() => testMutation.mutate()}
              disabled={testMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {testMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Call Me Now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Trigger Logs Dialog */}
      <Dialog open={Boolean(logsTriggerId)} onOpenChange={(o) => !o && setLogsTriggerId(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Recent Lead Trigger Logs</DialogTitle>
            <DialogDescription>Last 50 incoming leads received on this webhook.</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto">
            {logsLoading ? (
              <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
            ) : (logsData?.logs || []).length === 0 ? (
              <div className="text-center py-8 text-xs text-muted-foreground">No leads received yet.</div>
            ) : (
              <div className="divide-y border rounded-lg">
                {(logsData?.logs || []).map((l: any) => (
                  <div key={l.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold">
                        {l.lead_name || "Lead"} • <span className="font-mono">{l.lead_phone || "—"}</span>
                      </div>
                      <div className="text-muted-foreground">
                        {new Date(l.created_at).toLocaleString()} {l.error_message ? `• ${l.error_message}` : ""}
                      </div>
                    </div>
                    <Badge variant="outline" className="capitalize">{l.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Google Sheets Setup Guide Dialog */}
      <Dialog open={sheetsGuideOpen} onOpenChange={setSheetsGuideOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
              Auto-Sync Every Call to Google Sheets (60-Second Setup)
            </DialogTitle>
            <DialogDescription>
              1. Open your Google Sheet → Extensions → Apps Script. 2. Paste this script → Deploy → New Deployment → Web App (Access: Anyone). 3. Copy the Web App URL and paste it into the "Post-Call Google Sheets Webhook URL" field!
            </DialogDescription>
          </DialogHeader>
          <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs overflow-x-auto font-mono">
            {GOOGLE_SHEETS_APPS_SCRIPT}
          </pre>
          <DialogFooter>
            <Button onClick={() => copyText(GOOGLE_SHEETS_APPS_SCRIPT, "gs-script")}>
              <Code2 className="h-4 w-4 mr-1.5" />
              Copy Apps Script
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
