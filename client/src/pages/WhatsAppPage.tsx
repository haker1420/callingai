import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import WhatsAppTemplatesPanel from "@/components/whatsapp/WhatsAppTemplatesPanel";
import { apiRequest } from "@/lib/queryClient";
import {
  MessageSquare,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Send,
  Loader2,
  Settings,
  Sparkles,
  History,
  KeyRound,
  RefreshCw,
  FileText,
} from "lucide-react";

interface WhatsAppConfigResponse {
  enabled: boolean;
  configured: boolean;
  vendorUid: string;
  fromPhoneNumberId: string;
  hasToken: boolean;
  maskedToken: string;
  baseUrl: string;
  effectiveBaseUrl: string;
  defaultBaseUrl: string;
  signupUrl: string;
  brandName: string;
  autoFollowupEnabled: boolean;
  followupTemplateName: string;
  followupTemplateLanguage: string;
  followupField1: string;
  followupField2: string;
  lastVerifiedAt: string | null;
}

interface WhatsAppLog {
  id: string;
  call_id: string | null;
  phone_number: string;
  message_type: string;
  template_name: string | null;
  message_preview: string | null;
  status: string;
  external_wamid: string | null;
  error_message: string | null;
  source: string;
  created_at: string;
}

export default function WhatsAppPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: config, isLoading } = useQuery<WhatsAppConfigResponse>({
    queryKey: ["/api/whatsapp/config"],
  });

  const { data: logsData, refetch: refetchLogs } = useQuery<{ logs: WhatsAppLog[] }>({
    queryKey: ["/api/whatsapp/logs"],
  });

  // Setup state
  const [enabled, setEnabled] = useState(true);
  const [vendorUid, setVendorUid] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [fromPhoneNumberId, setFromPhoneNumberId] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);

  // Auto Follow-up state
  const [autoFollowupEnabled, setAutoFollowupEnabled] = useState(false);
  const [followupTemplateName, setFollowupTemplateName] = useState("");
  const [followupTemplateLanguage, setFollowupTemplateLanguage] = useState("en");
  const [followupField1, setFollowupField1] = useState("{name}");
  const [followupField2, setFollowupField2] = useState("");

  // Composer state
  const [sendPhone, setSendPhone] = useState("");
  const [sendType, setSendType] = useState<"template" | "text" | "media">("template");
  const [sendBody, setSendBody] = useState("");
  const [sendTemplateName, setSendTemplateName] = useState("");
  const [sendTemplateLang, setSendTemplateLang] = useState("en");
  const [sendField1, setSendField1] = useState("");
  const [sendField2, setSendField2] = useState("");
  const [sendField3, setSendField3] = useState("");
  const [sendField4, setSendField4] = useState("");
  const [sendHeaderImage, setSendHeaderImage] = useState("");
  const [sendHeaderDocument, setSendHeaderDocument] = useState("");
  const [sendHeaderField1, setSendHeaderField1] = useState("");
  const [sendButton0, setSendButton0] = useState("");
  const [sendCopyCode, setSendCopyCode] = useState("");
  const [showExtraTemplateFields, setShowExtraTemplateFields] = useState(false);
  const [sendMediaType, setSendMediaType] = useState<"image" | "video" | "document" | "audio">("document");
  const [sendMediaUrl, setSendMediaUrl] = useState("");
  const [sendCaption, setSendCaption] = useState("");

  const [activeTab, setActiveTab] = useState("setup");

  useEffect(() => {
    if (!config) return;
    setEnabled(config.enabled);
    setVendorUid(config.vendorUid || "");
    setFromPhoneNumberId(config.fromPhoneNumberId || "");
    setCustomBaseUrl(config.baseUrl || "");
    setShowAdvancedUrl(Boolean(config.baseUrl));
    setAutoFollowupEnabled(config.autoFollowupEnabled);
    setFollowupTemplateName(config.followupTemplateName || "");
    setFollowupTemplateLanguage(config.followupTemplateLanguage || "en");
    setFollowupField1(config.followupField1 || "{name}");
    setFollowupField2(config.followupField2 || "");
    if (config.followupTemplateName && !sendTemplateName) {
      setSendTemplateName(config.followupTemplateName);
    }
    if (config.configured) {
      setActiveTab((prev) => (prev === "setup" ? "send" : prev));
    }
  }, [config]);

  const saveConfigMutation = useMutation({
    mutationFn: async (overrides?: Record<string, any>) => {
      const res = await apiRequest("PUT", "/api/whatsapp/config", {
        enabled,
        vendorUid,
        apiToken: apiToken || undefined,
        fromPhoneNumberId,
        baseUrl: showAdvancedUrl ? customBaseUrl : "",
        autoFollowupEnabled,
        followupTemplateName,
        followupTemplateLanguage,
        followupField1,
        followupField2,
        ...overrides,
      });
      return res.json();
    },
    onSuccess: () => {
      setApiToken("");
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/config"] });
      toast({
        title: "WhatsApp settings saved",
        description: "Your WhatsApp API configuration has been updated.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Save failed",
        description: err?.message || "Could not save WhatsApp settings.",
        variant: "destructive",
      });
    },
  });

  const testConnectionMutation = useMutation({
    mutationFn: async () => {
      // Save first if user typed new values
      if (vendorUid.trim() && (apiToken.trim() || config?.hasToken)) {
        await apiRequest("PUT", "/api/whatsapp/config", {
          enabled,
          vendorUid,
          apiToken: apiToken || undefined,
          baseUrl: showAdvancedUrl ? customBaseUrl : "",
          autoFollowupEnabled,
          followupTemplateName,
          followupTemplateLanguage,
          followupField1,
          followupField2,
        });
        setApiToken("");
      }
      const res = await apiRequest("POST", "/api/whatsapp/test", {
        vendorUid,
        apiToken: apiToken || undefined,
        baseUrl: showAdvancedUrl ? customBaseUrl : undefined,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/config"] });
      if (data?.connected) {
        toast({
          title: "Connected!",
          description: data.message || "Your WhatsApp API is connected and ready.",
        });
      } else {
        toast({
          title: "Connection failed",
          description: data?.message || "Please verify your Vendor UID and API Access Token.",
          variant: "destructive",
        });
      }
    },
    onError: (err: any) => {
      toast({
        title: "Connection test failed",
        description: err?.message || "Could not reach WhatsApp API server.",
        variant: "destructive",
      });
    },
  });

  const sendMessageMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/whatsapp/send", {
        phoneNumber: sendPhone,
        messageType: sendType,
        messageBody: sendType === "text" ? sendBody : undefined,
        templateName: sendType === "template" ? sendTemplateName : undefined,
        templateLanguage: sendType === "template" ? sendTemplateLang : undefined,
        field1: sendType === "template" ? sendField1 : undefined,
        field2: sendType === "template" ? sendField2 : undefined,
        field3: sendType === "template" ? sendField3 : undefined,
        field4: sendType === "template" ? sendField4 : undefined,
        headerImage: sendType === "template" ? sendHeaderImage : undefined,
        headerDocument: sendType === "template" ? sendHeaderDocument : undefined,
        headerField1: sendType === "template" ? sendHeaderField1 : undefined,
        button0: sendType === "template" ? sendButton0 : undefined,
        copyCode: sendType === "template" ? sendCopyCode : undefined,
        mediaType: sendType === "media" ? sendMediaType : undefined,
        mediaUrl: sendType === "media" ? sendMediaUrl : undefined,
        caption: sendType === "media" ? sendCaption : undefined,
        source: "manual",
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "WhatsApp Message Sent",
        description: data?.message || `Sent to ${sendPhone}`,
      });
      setSendBody("");
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/logs"] });
    },
    onError: (err: any) => {
      toast({
        title: "Send failed",
        description: err?.message || "Could not send WhatsApp message.",
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/logs"] });
    },
  });

  const logs = logsData?.logs || [];

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <MessageSquare className="h-6 w-6 text-emerald-500" />
            WhatsApp API Integration
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Connect your WhatsApp Business API to send manual messages, quick dialer follow-ups, and automated post-call templates.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {config?.configured && config?.enabled ? (
            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 px-3 py-1">
              <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
              {config.lastVerifiedAt ? "Connected & Verified" : "Configured"}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-amber-600 border-amber-500/40 px-3 py-1">
              <XCircle className="h-3.5 w-3.5 mr-1.5" />
              Not Connected
            </Badge>
          )}

          {config?.signupUrl && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open(config.signupUrl, "_blank", "noopener,noreferrer")}
              className="border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10"
            >
              Get WhatsApp API
              <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          )}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="send" className="gap-1.5">
            <Send className="h-4 w-4" />
            Send Message
          </TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5">
            <FileText className="h-4 w-4" />
            Saved Templates
          </TabsTrigger>
          <TabsTrigger value="setup" className="gap-1.5">
            <Settings className="h-4 w-4" />
            API Setup
          </TabsTrigger>
          <TabsTrigger value="followup" className="gap-1.5">
            <Sparkles className="h-4 w-4" />
            Auto Post-Call Follow-Up
          </TabsTrigger>
          <TabsTrigger value="logs" className="gap-1.5">
            <History className="h-4 w-4" />
            Message Logs ({logs.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: SEND MESSAGE */}
        <TabsContent value="send">
          <Card>
            <CardHeader>
              <CardTitle>Send WhatsApp Message</CardTitle>
              <CardDescription>
                Send an approved WhatsApp Template (works anytime) or a Text/Media message (within 24-hour customer chat window).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!config?.configured ? (
                <div className="rounded-lg border border-dashed p-6 text-center space-y-3">
                  <KeyRound className="h-8 w-8 mx-auto text-muted-foreground" />
                  <p className="text-sm font-medium">Connect your WhatsApp API first</p>
                  <p className="text-xs text-muted-foreground max-w-md mx-auto">
                    Enter your Vendor UID and API Access Token in the API Setup tab to start sending WhatsApp messages from your panel.
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <Button size="sm" onClick={() => setActiveTab("setup")}>
                      Go to API Setup
                    </Button>
                    {config?.signupUrl && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => window.open(config.signupUrl, "_blank", "noopener,noreferrer")}
                      >
                        Get WhatsApp API <ExternalLink className="h-3.5 w-3.5 ml-1" />
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4 max-w-2xl">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Recipient Phone Number (with country code)</Label>
                      <Input
                        value={sendPhone}
                        onChange={(e) => setSendPhone(e.target.value)}
                        placeholder="919876543210"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Message Type</Label>
                      <Select value={sendType} onValueChange={(v: any) => setSendType(v)}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="template">Approved Template (Anytime)</SelectItem>
                          <SelectItem value="text">Text Message (24h Window)</SelectItem>
                          <SelectItem value="media">Media / Document / Brochure</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {sendType === "template" && (
                    <div className="space-y-3 rounded-lg border p-4 bg-muted/20">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2 space-y-1.5">
                          <Label>Template Name</Label>
                          <Input
                            value={sendTemplateName}
                            onChange={(e) => setSendTemplateName(e.target.value)}
                            placeholder="e.g. hello_world or call_followup"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Language Code</Label>
                          <Input
                            value={sendTemplateLang}
                            onChange={(e) => setSendTemplateLang(e.target.value)}
                            placeholder="en"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label>Template Variable 1 (field_1)</Label>
                          <Input
                            value={sendField1}
                            onChange={(e) => setSendField1(e.target.value)}
                            placeholder="Optional (e.g. Customer Name)"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Template Variable 2 (field_2)</Label>
                          <Input
                            value={sendField2}
                            onChange={(e) => setSendField2(e.target.value)}
                            placeholder="Optional"
                          />
                        </div>
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => setShowExtraTemplateFields((v) => !v)}
                          className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          {showExtraTemplateFields ? "Hide optional header / field_3 / field_4 / button fields" : "+ Add optional header media, field_3, field_4, button_0, or copy_code"}
                        </button>
                        {showExtraTemplateFields && (
                          <div className="mt-3 space-y-3 border-t pt-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <Label className="text-xs">Variable 3 (field_3)</Label>
                                <Input value={sendField3} onChange={(e) => setSendField3(e.target.value)} placeholder="Optional" />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Variable 4 (field_4)</Label>
                                <Input value={sendField4} onChange={(e) => setSendField4(e.target.value)} placeholder="Optional" />
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <Label className="text-xs">Header Image URL (header_image)</Label>
                                <Input value={sendHeaderImage} onChange={(e) => setSendHeaderImage(e.target.value)} placeholder="https://..." />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Header Document URL (header_document)</Label>
                                <Input value={sendHeaderDocument} onChange={(e) => setSendHeaderDocument(e.target.value)} placeholder="https://.../file.pdf" />
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div className="space-y-1">
                                <Label className="text-xs">Header Text (header_field_1)</Label>
                                <Input value={sendHeaderField1} onChange={(e) => setSendHeaderField1(e.target.value)} placeholder="Optional" />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Button 0 Param (button_0)</Label>
                                <Input value={sendButton0} onChange={(e) => setSendButton0(e.target.value)} placeholder="Optional" />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Coupon / Copy Code</Label>
                                <Input value={sendCopyCode} onChange={(e) => setSendCopyCode(e.target.value)} placeholder="Optional" />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {sendType === "text" && (
                    <div className="space-y-1.5">
                      <Label>Message Body</Label>
                      <Textarea
                        rows={4}
                        value={sendBody}
                        onChange={(e) => setSendBody(e.target.value)}
                        placeholder="Type your WhatsApp message..."
                      />
                    </div>
                  )}

                  {sendType === "media" && (
                    <div className="space-y-3 rounded-lg border p-4 bg-muted/20">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1.5">
                          <Label>Media Type</Label>
                          <Select value={sendMediaType} onValueChange={(v: any) => setSendMediaType(v)}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="document">Document (PDF)</SelectItem>
                              <SelectItem value="image">Image</SelectItem>
                              <SelectItem value="video">Video</SelectItem>
                              <SelectItem value="audio">Audio</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="sm:col-span-2 space-y-1.5">
                          <Label>Public Media URL</Label>
                          <Input
                            value={sendMediaUrl}
                            onChange={(e) => setSendMediaUrl(e.target.value)}
                            placeholder="https://example.com/brochure.pdf"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Caption (optional)</Label>
                        <Input
                          value={sendCaption}
                          onChange={(e) => setSendCaption(e.target.value)}
                          placeholder="Here are the details we discussed on the call."
                        />
                      </div>
                    </div>
                  )}

                  <Button
                    onClick={() => sendMessageMutation.mutate()}
                    disabled={sendMessageMutation.isPending || !sendPhone.trim()}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {sendMessageMutation.isPending ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4 mr-2" />
                    )}
                    Send WhatsApp Message
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: SAVED WHATSAPP TEMPLATES */}
        <TabsContent value="templates">
          <WhatsAppTemplatesPanel />
        </TabsContent>

        {/* TAB 2: API SETUP */}
        <TabsContent value="setup">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Connect Your WhatsApp API</CardTitle>
                <CardDescription>
                  Paste your Vendor UID and API Access Token from your WhatsApp API dashboard.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
                  <div>
                    <Label className="font-medium">Enable WhatsApp Integration</Label>
                    <p className="text-xs text-muted-foreground">
                      Allow sending WhatsApp messages from this panel, Dialer, and Call History.
                    </p>
                  </div>
                  <Switch checked={enabled} onCheckedChange={setEnabled} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="wa-vendor-uid">Vendor UID (or paste full API endpoint URL)</Label>
                  <Input
                    id="wa-vendor-uid"
                    value={vendorUid}
                    onChange={(e) => setVendorUid(e.target.value.trim())}
                    placeholder="e.g. ab36be4b-aa21-4aab-9190-bc3593d53087"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="wa-api-token">API Access Token (Bearer Token)</Label>
                  <Input
                    id="wa-api-token"
                    type="password"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value.trim())}
                    placeholder={
                      config?.hasToken
                        ? `${config.maskedToken} (saved — leave blank to keep)`
                        : "Paste your WhatsApp API Bearer Token"
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="wa-from-phone-id">From Phone Number ID (Optional)</Label>
                  <Input
                    id="wa-from-phone-id"
                    value={fromPhoneNumberId}
                    onChange={(e) => setFromPhoneNumberId(e.target.value.trim())}
                    placeholder="Leave blank to use your default WhatsApp Phone Number ID"
                  />
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedUrl((v) => !v)}
                    className="text-xs text-muted-foreground hover:text-foreground underline"
                  >
                    {showAdvancedUrl ? "Hide custom API server URL" : "Use a custom WhatsApp API server URL (optional)"}
                  </button>
                  {showAdvancedUrl && (
                    <div className="mt-2 space-y-1.5">
                      <Label htmlFor="wa-custom-url" className="text-xs">
                        Custom API Base URL (default: {config?.defaultBaseUrl})
                      </Label>
                      <Input
                        id="wa-custom-url"
                        value={customBaseUrl}
                        onChange={(e) => setCustomBaseUrl(e.target.value.trim())}
                        placeholder={config?.defaultBaseUrl || "https://admin.zefood.in"}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <Button
                    onClick={() => testConnectionMutation.mutate()}
                    disabled={testConnectionMutation.isPending || !vendorUid.trim()}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {testConnectionMutation.isPending ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 mr-2" />
                    )}
                    Save & Test Connection
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => saveConfigMutation.mutate(undefined)}
                    disabled={saveConfigMutation.isPending}
                  >
                    {saveConfigMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Save Only
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Quick 3-Step Setup</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-muted-foreground">
                <div className="flex gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 text-xs font-bold">
                    1
                  </span>
                  <p>
                    Open your WhatsApp API account (or click <strong>Get WhatsApp API</strong> to create one).
                  </p>
                </div>
                <div className="flex gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 text-xs font-bold">
                    2
                  </span>
                  <p>
                    Go to <strong>Configuration → API Integration</strong> and copy your <strong>Vendor UID</strong> and <strong>Bearer Token</strong>.
                  </p>
                </div>
                <div className="flex gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 text-xs font-bold">
                    3
                  </span>
                  <p>
                    Paste them here and click <strong>Save & Test Connection</strong>. You can now send WhatsApp messages from anywhere in your panel!
                  </p>
                </div>
                {config?.signupUrl && (
                  <Button
                    variant="outline"
                    className="w-full mt-2"
                    onClick={() => window.open(config.signupUrl, "_blank", "noopener,noreferrer")}
                  >
                    Open WhatsApp API Portal
                    <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 3: AUTO POST-CALL FOLLOW-UP */}
        <TabsContent value="followup">
          <Card>
            <CardHeader>
              <CardTitle>Automatic Post-Call WhatsApp Follow-Up</CardTitle>
              <CardDescription>
                Automatically send an approved WhatsApp Template to every caller after a completed AI or Human Dialer call.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 max-w-2xl">
              <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
                <div>
                  <Label className="font-medium">Enable Auto Post-Call WhatsApp</Label>
                  <p className="text-xs text-muted-foreground">
                    Triggers automatically after any answered call finishes (requires connected WhatsApp API).
                  </p>
                </div>
                <Switch
                  checked={autoFollowupEnabled}
                  onCheckedChange={setAutoFollowupEnabled}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <Label>Approved Template Name</Label>
                  <Input
                    value={followupTemplateName}
                    onChange={(e) => setFollowupTemplateName(e.target.value)}
                    placeholder="e.g. post_call_thank_you"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Template Language</Label>
                  <Input
                    value={followupTemplateLanguage}
                    onChange={(e) => setFollowupTemplateLanguage(e.target.value)}
                    placeholder="en"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Variable 1 (field_1)</Label>
                  <Input
                    value={followupField1}
                    onChange={(e) => setFollowupField1(e.target.value)}
                    placeholder="{name}"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Variable 2 (field_2)</Label>
                  <Input
                    value={followupField2}
                    onChange={(e) => setFollowupField2(e.target.value)}
                    placeholder="{summary} or optional"
                  />
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Available dynamic placeholders: <code>{"{name}"}</code>, <code>{"{phone}"}</code>, <code>{"{duration}"}</code>, <code>{"{summary}"}</code>
              </p>

              <Button
                onClick={() => saveConfigMutation.mutate(undefined)}
                disabled={saveConfigMutation.isPending}
              >
                {saveConfigMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Save Auto Follow-Up Settings
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: MESSAGE LOGS */}
        <TabsContent value="logs">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Recent WhatsApp Messages</CardTitle>
                <CardDescription>History of manual, dialer, and automatic post-call WhatsApp messages.</CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={() => refetchLogs()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                Refresh
              </Button>
            </CardHeader>
            <CardContent>
              {logs.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  No WhatsApp messages sent yet.
                </p>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Time</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Preview</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logs.map((log) => (
                        <TableRow key={log.id}>
                          <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                            {new Date(log.created_at).toLocaleString()}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{log.phone_number}</TableCell>
                          <TableCell className="text-xs capitalize">{log.message_type}</TableCell>
                          <TableCell className="text-xs max-w-xs truncate">
                            {log.message_preview || log.template_name || "—"}
                            {log.error_message && (
                              <span className="block text-destructive text-[11px]">{log.error_message}</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs capitalize">{log.source.replace("_", " ")}</TableCell>
                          <TableCell>
                            {log.status === "sent" ? (
                              <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30">Sent</Badge>
                            ) : (
                              <Badge variant="destructive">Failed</Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
