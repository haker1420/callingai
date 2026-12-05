/**
 * ============================================================
 * © 2025 Diploy — a brand of Bisht Technologies Private Limited
 * Original Author: BTPL Engineering Team
 * Website: https://diploy.in
 * Contact: cs@diploy.in
 *
 * Distributed under the Envato / CodeCanyon License Agreement.
 * Licensed to the purchaser for use as defined by the
 * Envato Market (CodeCanyon) Regular or Extended License.
 *
 * You are NOT permitted to redistribute, resell, sublicense,
 * or share this source code, in whole or in part.
 * Respect the author's rights and Envato licensing terms.
 * ============================================================
 */
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useState, useEffect, useCallback } from "react";
import { Save, Loader2, AlertCircle, RefreshCw, CheckCircle2, XCircle, Phone, Mic, Pencil, Key, ShieldAlert, Sheet, Copy, ExternalLink, Sparkles, Globe, Cloud } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { useTranslation } from "react-i18next";
import BrandingSettings from "./BrandingSettings";
import SMTPSettings from "./SMTPSettings";

interface Settings {
  default_llm_free: string;
  pro_plan_bonus_credits: number;
  credit_price_per_minute: number;
  min_credit_purchase: number;
  twilio_account_sid: string;
  twilio_auth_token: string;
  twilio_configured: boolean;
  elevenlabs_configured: boolean;
  openai_api_key: string;
  openai_configured: boolean;
  gemini_api_key?: string;
  default_gemini_model?: string;
  gemini_per_minute_rate?: string;
  low_audio_rate?: string | number;
  low_stt_provider?: string;
  low_stt_model?: string;
  low_stt_api_key?: string;
  low_llm_provider?: string;
  low_llm_model?: string;
  low_llm_api_key?: string;
  low_tts_provider?: string;
  low_tts_model?: string;
  low_tts_api_key?: string;
  gemini_standard_model?: string;
  gemini_standard_rate?: string | number;
  gemini_hd_model?: string;
  gemini_hd_rate?: string | number;
  human_dialer_rate?: string | number;
  ivr_broadcast_rate?: string | number;
  tax_enabled?: boolean;
  tax_label?: string;
  razorpay_gst_percent?: string | number;
  company_gstin?: string;
  gemini_configured?: boolean;
  google_oauth_configured: boolean;
  google_client_id_display: string;
  google_client_id_from_env: boolean;
  invoice_prefix: string;
  invoice_start_number: number;
  system_timezone?: string;
  currency_default?: string;
  currency_symbol?: string;
  r2_enabled?: boolean;
  r2_account_id?: string;
  r2_access_key_id?: string;
  r2_secret_access_key?: string | boolean;
  r2_bucket_name?: string;
  r2_public_url?: string;
  r2_configured?: boolean;
  whatsapp_api_base_url?: string;
  whatsapp_api_signup_url?: string;
  tryvox_master_enabled?: boolean;
  tryvox_auth_id?: string;
  tryvox_auth_token?: string | boolean;
  tryvox_default_trunk_id?: string;
  tryvox_number_price_credits?: string | number;
  tryvox_configured?: boolean;
}

const CURRENCY_PRESETS = [
  { code: "INR", symbol: "₹", label: "₹ — INR (Indian Rupee)" },
  { code: "USD", symbol: "$", label: "$ — USD (US Dollar)" },
  { code: "EUR", symbol: "€", label: "€ — EUR (Euro)" },
  { code: "GBP", symbol: "£", label: "£ — GBP (British Pound)" },
  { code: "AED", symbol: "د.إ", label: "د.إ — AED (UAE Dirham)" },
  { code: "AUD", symbol: "A$", label: "A$ — AUD (Australian Dollar)" },
  { code: "CAD", symbol: "C$", label: "C$ — CAD (Canadian Dollar)" },
  { code: "SGD", symbol: "S$", label: "S$ — SGD (Singapore Dollar)" },
  { code: "BRL", symbol: "R$", label: "R$ — BRL (Brazilian Real)" },
  { code: "NGN", symbol: "₦", label: "₦ — NGN (Nigerian Naira)" },
  { code: "JPY", symbol: "¥", label: "¥ — JPY (Japanese Yen)" },
];

const TIMEZONE_OPTIONS = [
  { value: "UTC", label: "UTC (Coordinated Universal Time)", region: "Universal" },
  // Americas
  { value: "America/New_York", label: "Eastern Time (US & Canada)", region: "Americas" },
  { value: "America/Chicago", label: "Central Time (US & Canada)", region: "Americas" },
  { value: "America/Denver", label: "Mountain Time (US & Canada)", region: "Americas" },
  { value: "America/Los_Angeles", label: "Pacific Time (US & Canada)", region: "Americas" },
  { value: "America/Anchorage", label: "Alaska", region: "Americas" },
  { value: "America/Toronto", label: "Toronto", region: "Americas" },
  { value: "America/Vancouver", label: "Vancouver", region: "Americas" },
  { value: "America/Mexico_City", label: "Mexico City", region: "Americas" },
  { value: "America/Sao_Paulo", label: "São Paulo", region: "Americas" },
  { value: "America/Buenos_Aires", label: "Buenos Aires", region: "Americas" },
  { value: "America/Lima", label: "Lima", region: "Americas" },
  { value: "America/Bogota", label: "Bogota", region: "Americas" },
  // Europe
  { value: "Europe/London", label: "London", region: "Europe" },
  { value: "Europe/Paris", label: "Paris", region: "Europe" },
  { value: "Europe/Berlin", label: "Berlin", region: "Europe" },
  { value: "Europe/Madrid", label: "Madrid", region: "Europe" },
  { value: "Europe/Rome", label: "Rome", region: "Europe" },
  { value: "Europe/Amsterdam", label: "Amsterdam", region: "Europe" },
  { value: "Europe/Stockholm", label: "Stockholm", region: "Europe" },
  { value: "Europe/Warsaw", label: "Warsaw", region: "Europe" },
  { value: "Europe/Moscow", label: "Moscow", region: "Europe" },
  { value: "Europe/Istanbul", label: "Istanbul", region: "Europe" },
  // Asia
  { value: "Asia/Dubai", label: "Dubai", region: "Asia" },
  { value: "Asia/Kolkata", label: "India (Mumbai, Delhi, Kolkata)", region: "Asia" },
  { value: "Asia/Bangkok", label: "Bangkok", region: "Asia" },
  { value: "Asia/Singapore", label: "Singapore", region: "Asia" },
  { value: "Asia/Hong_Kong", label: "Hong Kong", region: "Asia" },
  { value: "Asia/Shanghai", label: "Shanghai", region: "Asia" },
  { value: "Asia/Tokyo", label: "Tokyo", region: "Asia" },
  { value: "Asia/Seoul", label: "Seoul", region: "Asia" },
  { value: "Asia/Jakarta", label: "Jakarta", region: "Asia" },
  { value: "Asia/Manila", label: "Manila", region: "Asia" },
  // Africa
  { value: "Africa/Cairo", label: "Cairo", region: "Africa" },
  { value: "Africa/Lagos", label: "Lagos", region: "Africa" },
  { value: "Africa/Johannesburg", label: "Johannesburg", region: "Africa" },
  { value: "Africa/Nairobi", label: "Nairobi", region: "Africa" },
  // Oceania
  { value: "Australia/Sydney", label: "Sydney", region: "Oceania" },
  { value: "Australia/Melbourne", label: "Melbourne", region: "Oceania" },
  { value: "Australia/Perth", label: "Perth", region: "Oceania" },
  { value: "Pacific/Auckland", label: "Auckland", region: "Oceania" },
  { value: "Pacific/Honolulu", label: "Hawaii", region: "Oceania" },
];

const groupedTimezones = TIMEZONE_OPTIONS.reduce((acc, tz) => {
  if (!acc[tz.region]) acc[tz.region] = [];
  acc[tz.region].push(tz);
  return acc;
}, {} as Record<string, typeof TIMEZONE_OPTIONS>);

interface ConnectionStatus {
  connected: boolean;
  error?: string;
  details?: string;
  loading?: boolean;
}

interface GlobalSettingsProps {
  onSwitchTab?: (tab: string) => void;
}

/**
 * Sanitize error messages to prevent displaying raw HTML or overly technical errors
 * Returns a clean, user-friendly error message
 */
function sanitizeErrorMessage(error: string | undefined, fallbackMessage: string): string | undefined {
  if (!error) return undefined;
  
  // Detect HTML content (like 502 Bad Gateway pages)
  if (error.includes('<html') || error.includes('<!DOCTYPE') || error.includes('<head>') || error.includes('<body>')) {
    return 'Service temporarily unavailable. Please check your server configuration.';
  }
  
  // Detect JSON parsing errors (indicates server returned non-JSON)
  if (error.includes('Unexpected token') || error.includes('JSON')) {
    return 'Service temporarily unavailable. Please check your server configuration.';
  }
  
  // Detect network/connection errors
  if (error.includes('Failed to fetch') || error.includes('NetworkError') || error.includes('ECONNREFUSED')) {
    return 'Unable to connect to server. Please check if the service is running.';
  }
  
  // If error is too long (likely contains debug info), truncate it
  if (error.length > 200) {
    return fallbackMessage;
  }
  
  return error;
}

export default function GlobalSettings({ onSwitchTab }: GlobalSettingsProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [formData, setFormData] = useState<Partial<Settings>>({});
  const [hasChanges, setHasChanges] = useState(false);
  
  const [twilioStatus, setTwilioStatus] = useState<ConnectionStatus>({ connected: false, loading: true });
  const [elevenLabsStatus, setElevenLabsStatus] = useState<ConnectionStatus>({ connected: false, loading: true });
  const [openaiStatus, setOpenaiStatus] = useState<ConnectionStatus>({ connected: false, loading: true });
  const [geminiStatus, setGeminiStatus] = useState<ConnectionStatus>({ connected: false, loading: true });
  const [r2Status, setR2Status] = useState<{ connected: boolean | null; error?: string; loading: boolean }>({
    connected: null,
    loading: false,
  });
  const testR2Connection = useCallback(async () => {
    setR2Status({ connected: null, loading: true });
    try {
      const response = await apiRequest("POST", "/api/admin/test-connection/r2");
      const data = await response.json();
      setR2Status({ connected: Boolean(data.connected), error: data.error, loading: false });
    } catch (error: any) {
      setR2Status({ connected: false, error: error?.message || "Connection test failed", loading: false });
    }
  }, []);

  const [tryvoxStatus, setTryvoxStatus] = useState<{
    connected: boolean | null;
    error?: string;
    loading: boolean;
    ownedNumbersCount?: number;
    trunks?: Array<{ id: string; name: string; transport?: string }>;
  }>({ connected: null, loading: false });

  const testTryvoxConnection = useCallback(async () => {
    setTryvoxStatus({ connected: null, loading: true });
    try {
      const response = await apiRequest("POST", "/api/tryvox/admin/test", {
        authId: typeof formData.tryvox_auth_id === "string" ? formData.tryvox_auth_id : undefined,
        authToken: typeof formData.tryvox_auth_token === "string" ? formData.tryvox_auth_token : undefined,
      });
      const data = await response.json();
      setTryvoxStatus({
        connected: Boolean(data.connected),
        error: data.error,
        ownedNumbersCount: data.ownedNumbersCount,
        trunks: data.trunks || [],
        loading: false,
      });
    } catch (error: any) {
      setTryvoxStatus({ connected: false, error: error?.message || "Connection test failed", loading: false });
    }
  }, [formData.tryvox_auth_id, formData.tryvox_auth_token]);

  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [googleSaving, setGoogleSaving] = useState(false);

  const scrollToTwilio = () => {
    document.getElementById('twilio-credentials')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const scrollToOpenai = () => {
    document.getElementById('openai-credentials')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const scrollToGemini = () => {
    document.getElementById('gemini-credentials')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const { data: settings, isLoading, isError: settingsError } = useQuery<Settings>({
    queryKey: ["/api/admin/settings"]
  });

  // KYC Settings Query
  interface VoiceEngineSettings {
    plivo_openai_engine_enabled: boolean;
    twilio_openai_engine_enabled: boolean;
    twilio_kyc_required: boolean;
    plivo_kyc_required: boolean;
  }
  
  const { data: voiceEngineSettings, isLoading: kycSettingsLoading } = useQuery<VoiceEngineSettings>({
    queryKey: ["/api/settings/voice-engine"],
  });

  const isTwilioKycRequired = voiceEngineSettings?.twilio_kyc_required ?? true;
  const isPlivoKycRequired = voiceEngineSettings?.plivo_kyc_required ?? true;

  const updateKycSetting = useMutation({
    mutationFn: async ({ key, enabled }: { key: 'twilio_kyc_required' | 'plivo_kyc_required', enabled: boolean }) => {
      const res = await apiRequest("PATCH", `/api/admin/settings/${key}`, { value: enabled });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to update setting");
      }
      return { key, enabled };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings/voice-engine"] });
      const providerName = data.key === 'twilio_kyc_required' ? 'Twilio' : 'Plivo';
      toast({
        title: t("admin.settings.kyc.updated"),
        description: t("admin.settings.kyc.updatedDesc", {
          status: data.enabled ? t("admin.settings.kyc.required") : t("admin.settings.kyc.notRequired"),
          provider: providerName
        })
      });
    },
    onError: (error: any) => {
      toast({
        title: t("admin.settings.kyc.updateFailed"),
        description: error.message,
        variant: "destructive"
      });
    }
    });

  const testTwilioConnection = useCallback(async () => {
    setTwilioStatus(prev => ({ ...prev, loading: true }));
    try {
      const response = await apiRequest("POST", "/api/admin/test-connection/twilio");
      const data = await response.json();
      const sanitizedError = sanitizeErrorMessage(data.error, 'Twilio credentials not configured');
      setTwilioStatus({ connected: data.connected, error: sanitizedError, loading: false });
    } catch (error: any) {
      const sanitizedError = sanitizeErrorMessage(error.message, 'Connection test failed');
      setTwilioStatus({ connected: false, error: sanitizedError || "Connection test failed", loading: false });
    }
  }, []);

  const testElevenLabsConnection = useCallback(async () => {
    setElevenLabsStatus(prev => ({ ...prev, loading: true }));
    try {
      const response = await apiRequest("POST", "/api/admin/test-connection/elevenlabs");
      const data = await response.json();
      const sanitizedError = sanitizeErrorMessage(data.error, 'ElevenLabs API key not configured');
      setElevenLabsStatus({ connected: data.connected, error: sanitizedError, loading: false });
    } catch (error: any) {
      const sanitizedError = sanitizeErrorMessage(error.message, 'Connection test failed');
      setElevenLabsStatus({ connected: false, error: sanitizedError || "Connection test failed", loading: false });
    }
  }, []);

  const testOpenAIConnection = useCallback(async () => {
    setOpenaiStatus(prev => ({ ...prev, loading: true }));
    try {
      const response = await apiRequest("POST", "/api/admin/test-connection/openai");
      const data = await response.json();
      const sanitizedError = sanitizeErrorMessage(data.error, 'OpenAI API key not configured');
      setOpenaiStatus({ connected: data.connected, error: sanitizedError, loading: false });
    } catch (error: any) {
      const sanitizedError = sanitizeErrorMessage(error.message, 'Connection test failed');
      setOpenaiStatus({ connected: false, error: sanitizedError || "Connection test failed", loading: false });
    }
  }, []);

  const testGeminiConnection = useCallback(async () => {
    setGeminiStatus(prev => ({ ...prev, loading: true }));
    try {
      const response = await apiRequest("POST", "/api/admin/test-connection/gemini");
      const data = await response.json();
      const sanitizedError = sanitizeErrorMessage(data.error, 'Google Gemini API key not configured');
      setGeminiStatus({ connected: data.connected, error: sanitizedError, loading: false });
    } catch (error: any) {
      const sanitizedError = sanitizeErrorMessage(error.message, 'Connection test failed');
      setGeminiStatus({ connected: false, error: sanitizedError || "Connection test failed", loading: false });
    }
  }, []);

  const testAllConnections = useCallback(() => {
    testTwilioConnection();
    testElevenLabsConnection();
    testOpenAIConnection();
    testGeminiConnection();
  }, [testTwilioConnection, testElevenLabsConnection, testOpenAIConnection, testGeminiConnection]);

  useEffect(() => {
    if (settings) {
      setFormData(settings);
      testAllConnections();
    }
  }, [settings, testAllConnections]);

  // Handle settings query failure - reset loading states to prevent infinite spinners
  useEffect(() => {
    if (settingsError) {
      setTwilioStatus({ connected: false, error: 'Unable to load settings', loading: false });
      setElevenLabsStatus({ connected: false, error: 'Unable to load settings', loading: false });
      setOpenaiStatus({ connected: false, error: 'Unable to load settings', loading: false });
      setGeminiStatus({ connected: false, error: 'Unable to load settings', loading: false });
    }
  }, [settingsError]);

  const updateSetting = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: any }) => {
      return apiRequest("PATCH", `/api/admin/settings/${key}`, { value });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/settings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/settings/public"] });
    },
    onError: (error: any) => {
      toast({
        title: t("admin.settings.updateFailed"),
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const handleChange = (key: keyof Settings, value: any) => {
    setFormData({
      ...formData,
      [key]: value
    });
    setHasChanges(true);
  };

  const handleSave = async () => {
    const promises = Object.keys(formData).map((key) => {
      if (key !== 'twilio_configured' && key !== 'elevenlabs_configured' && key !== 'openai_configured' && key !== 'gemini_configured' && key !== 'r2_configured') {
        const typedKey = key as keyof Settings;
        if ((key === 'r2_secret_access_key' || key === 'tryvox_auth_token') && (!formData[typedKey] || formData[typedKey] === true)) {
          return Promise.resolve();
        }
        if (key === 'r2_configured' || key === 'tryvox_configured') {
          return Promise.resolve();
        }
        if (formData[typedKey] !== settings?.[typedKey]) {
          return updateSetting.mutateAsync({
            key,
            value: formData[typedKey]
          });
        }
      }
      return Promise.resolve();
    });

    try {
      await Promise.all(promises);
      queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
      toast({
        title: t("admin.settings.settingsUpdated"),
        description: formData.gemini_api_key !== settings?.gemini_api_key
          ? "Gemini API key saved and all Gemini voices auto-fetched."
          : undefined,
      });
      setHasChanges(false);
    } catch (error) {
    }
  };

  const handleSaveGoogleOAuth = async () => {
    if (!googleClientId && !googleClientSecret) {
      toast({ title: "No changes to save", variant: "destructive" });
      return;
    }
    setGoogleSaving(true);
    try {
      const tasks: Promise<any>[] = [];
      if (googleClientId.trim()) {
        tasks.push(apiRequest("PATCH", "/api/admin/settings/google_client_id", { value: googleClientId.trim() }));
      }
      if (googleClientSecret.trim()) {
        tasks.push(apiRequest("PATCH", "/api/admin/settings/google_client_secret", { value: googleClientSecret.trim() }));
      }
      await Promise.all(tasks);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/settings"] });
      setGoogleClientId("");
      setGoogleClientSecret("");
      toast({ title: t("admin.settings.googleOAuth.saved") || "Google OAuth credentials saved" });
    } catch (err: any) {
      toast({ title: t("admin.settings.googleOAuth.saveFailed") || "Failed to save Google OAuth credentials", description: err?.message, variant: "destructive" });
    } finally {
      setGoogleSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  const isAnyLoading = twilioStatus.loading || elevenLabsStatus.loading || openaiStatus.loading || geminiStatus.loading;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h2 className="text-2xl font-bold">{t("admin.settings.title")}</h2>
          <p className="text-muted-foreground">
            {t("admin.settings.description")}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={testAllConnections}
          disabled={isAnyLoading}
          data-testid="button-refresh-connections"
        >
          {isAnyLoading ? (
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4 mr-2" />
          )}
          {t("admin.settings.connectionStatus.refreshAll") || "Refresh Status"}
        </Button>
      </div>

      {/* Connection Status Tiles */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* TryVox SIP Gateway Status */}
        <Card className="relative overflow-hidden border-2 border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 to-transparent">
          <div className="absolute top-0 right-0 w-24 h-24 rounded-full blur-3xl bg-emerald-500/20" />
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-xl bg-emerald-500/10 ring-1 ring-emerald-500/20">
                  <Phone className="h-6 w-6 text-emerald-500" />
                </div>
                <div>
                  <CardTitle className="text-lg">TryVox SIP Telephony</CardTitle>
                  <CardDescription className="text-sm">
                    Direct Carrier Gateway (sip.tryvox.io)
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full font-medium text-sm bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30">
                <CheckCircle2 className="h-4 w-4" />
                <span>Ready & Active</span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">
                TryVox SIP trunking active. Clients configure their own TryVox numbers with zero carrier markup.
              </p>
              <Badge variant="outline" className="text-emerald-600 border-emerald-500/40">
                sip.tryvox.io:5060
              </Badge>
            </div>
          </CardContent>
        </Card>

        {/* ElevenLabs Connection Status */}
        <Card className={`relative overflow-hidden border-2 ${elevenLabsStatus.loading 
          ? 'border-muted bg-gradient-to-br from-muted/5 to-transparent'
          : elevenLabsStatus.connected 
            ? 'border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 to-transparent' 
            : 'border-red-500/30 bg-gradient-to-br from-red-500/5 to-transparent'}`}>
          <div className={`absolute top-0 right-0 w-24 h-24 rounded-full blur-3xl ${
            elevenLabsStatus.loading ? 'bg-muted/20' : elevenLabsStatus.connected ? 'bg-emerald-500/20' : 'bg-red-500/20'
          }`} />
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <div className={`p-3 rounded-xl ${
                  elevenLabsStatus.loading 
                    ? 'bg-muted/10 ring-1 ring-muted/20'
                    : elevenLabsStatus.connected 
                      ? 'bg-emerald-500/10 ring-1 ring-emerald-500/20' 
                      : 'bg-red-500/10 ring-1 ring-red-500/20'
                }`}>
                  {elevenLabsStatus.loading ? (
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  ) : (
                    <Mic className={`h-6 w-6 ${
                      elevenLabsStatus.connected ? 'text-emerald-500' : 'text-red-500'
                    }`} />
                  )}
                </div>
                <div>
                  <CardTitle className="text-lg">{t("admin.settings.elevenlabs.title") || "ElevenLabs"}</CardTitle>
                  <CardDescription className="text-sm">
                    {t("admin.settings.connectionStatus.aiVoice") || "AI voice synthesis"}
                  </CardDescription>
                </div>
              </div>
              <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full font-medium text-sm ${
                elevenLabsStatus.loading
                  ? 'bg-muted/10 text-muted-foreground ring-1 ring-muted/30'
                  : elevenLabsStatus.connected
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400 ring-1 ring-red-500/30'
              }`}>
                {elevenLabsStatus.loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{t("admin.settings.connectionStatus.checking") || "Checking..."}</span>
                  </>
                ) : elevenLabsStatus.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{t("admin.settings.connectionStatus.connected") || "Connected"}</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    <span>{t("admin.settings.connectionStatus.disconnected") || "Disconnected"}</span>
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">
                {elevenLabsStatus.loading 
                  ? (t("admin.settings.connectionStatus.verifying") || "Verifying API connection...")
                  : elevenLabsStatus.connected 
                    ? (t("admin.settings.connectionStatus.elevenLabsReady") || "ElevenLabs is configured for AI voice agents")
                    : elevenLabsStatus.error || (t("admin.settings.connectionStatus.elevenLabsSetup") || "Add API keys via the key pool to enable AI voices")}
              </p>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => onSwitchTab?.("elevenlabs")}
                className="shrink-0"
                data-testid="button-manage-elevenlabs-keys"
              >
                <Key className="h-4 w-4 mr-2" />
                {t("admin.settings.connectionStatus.manageKeys") || "Manage Keys"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* OpenAI Connection Status */}
        <Card className={`relative overflow-hidden border-2 ${openaiStatus.loading 
          ? 'border-muted bg-gradient-to-br from-muted/5 to-transparent'
          : openaiStatus.connected 
            ? 'border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 to-transparent' 
            : 'border-red-500/30 bg-gradient-to-br from-red-500/5 to-transparent'}`}>
          <div className={`absolute top-0 right-0 w-24 h-24 rounded-full blur-3xl ${
            openaiStatus.loading ? 'bg-muted/20' : openaiStatus.connected ? 'bg-emerald-500/20' : 'bg-red-500/20'
          }`} />
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <div className={`p-3 rounded-xl ${
                  openaiStatus.loading 
                    ? 'bg-muted/10 ring-1 ring-muted/20'
                    : openaiStatus.connected 
                      ? 'bg-emerald-500/10 ring-1 ring-emerald-500/20' 
                      : 'bg-red-500/10 ring-1 ring-red-500/20'
                }`}>
                  {openaiStatus.loading ? (
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  ) : (
                    <svg className={`h-6 w-6 ${openaiStatus.connected ? 'text-emerald-500' : 'text-red-500'}`} viewBox="0 0 24 24" fill="currentColor">
                      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
                    </svg>
                  )}
                </div>
                <div>
                  <CardTitle className="text-lg">{t("admin.settings.openai.title") || "OpenAI API"}</CardTitle>
                  <CardDescription className="text-sm">
                    {t("admin.settings.connectionStatus.embeddings") || "Embeddings & RAG"}
                  </CardDescription>
                </div>
              </div>
              <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full font-medium text-sm ${
                openaiStatus.loading
                  ? 'bg-muted/10 text-muted-foreground ring-1 ring-muted/30'
                  : openaiStatus.connected
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400 ring-1 ring-red-500/30'
              }`}>
                {openaiStatus.loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{t("admin.settings.connectionStatus.checking") || "Checking..."}</span>
                  </>
                ) : openaiStatus.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{t("admin.settings.connectionStatus.connected") || "Connected"}</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    <span>{t("admin.settings.connectionStatus.disconnected") || "Disconnected"}</span>
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">
                {openaiStatus.loading 
                  ? (t("admin.settings.connectionStatus.verifying") || "Verifying API connection...")
                  : openaiStatus.connected 
                    ? (t("admin.settings.connectionStatus.openaiReady") || "OpenAI is configured for RAG embeddings")
                    : openaiStatus.error || (t("admin.settings.connectionStatus.openaiSetup") || "Configure OpenAI API key for embeddings")}
              </p>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={scrollToOpenai}
                className="shrink-0"
                data-testid="button-edit-openai"
              >
                <Pencil className="h-4 w-4 mr-2" />
                {t("admin.settings.connectionStatus.edit") || "Edit"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Google Gemini Connection Status */}
        <Card className={`relative overflow-hidden border-2 ${geminiStatus.loading 
          ? 'border-muted bg-gradient-to-br from-muted/5 to-transparent'
          : geminiStatus.connected 
            ? 'border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 to-transparent' 
            : 'border-red-500/30 bg-gradient-to-br from-red-500/5 to-transparent'
        }`}>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <div className={`p-3 rounded-xl ${
                  geminiStatus.loading 
                    ? 'bg-muted/10 ring-1 ring-muted/20'
                    : geminiStatus.connected 
                      ? 'bg-emerald-500/10 ring-1 ring-emerald-500/20' 
                      : 'bg-red-500/10 ring-1 ring-red-500/20'
                }`}>
                  {geminiStatus.loading ? (
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  ) : (
                    <Sparkles className={`h-6 w-6 ${geminiStatus.connected ? 'text-emerald-500' : 'text-red-500'}`} />
                  )}
                </div>
                <div>
                  <CardTitle className="text-lg">Google Gemini API</CardTitle>
                  <CardDescription className="text-sm">
                    LLM Engine (gemini-2.0-flash)
                  </CardDescription>
                </div>
              </div>
              <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full font-medium text-sm ${
                geminiStatus.loading
                  ? 'bg-muted/10 text-muted-foreground ring-1 ring-muted/30'
                  : geminiStatus.connected
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400 ring-1 ring-red-500/30'
              }`}>
                {geminiStatus.loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Checking...</span>
                  </>
                ) : geminiStatus.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Connected</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4" />
                    <span>Disconnected</span>
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">
                {geminiStatus.loading 
                  ? "Verifying Gemini API key..."
                  : geminiStatus.connected 
                    ? "Gemini is configured and ready as primary AI voice engine"
                    : geminiStatus.error || "Configure Gemini API key below to enable Gemini models"}
              </p>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={scrollToGemini}
                className="shrink-0"
              >
                <Pencil className="h-4 w-4 mr-2" />
                Edit
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 1. Branding Settings */}
      <BrandingSettings />

      {/* 3. OpenAI API Credentials */}
      <Card id="openai-credentials">
        <CardHeader>
          <CardTitle>{t("admin.settings.openai.title")}</CardTitle>
          <CardDescription>
            {t("admin.settings.openai.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <div className="flex items-center">
              <Label>{t("admin.settings.openai.apiKey")}</Label>
              <InfoTooltip content={t("admin.settings.openai.apiKeyTooltip")} />
            </div>
            <Input
              type="password"
              value={formData.openai_api_key || ""}
              onChange={(e) => handleChange("openai_api_key", e.target.value)}
              placeholder={t("admin.settings.openai.apiKeyPlaceholder")}
              data-testid="input-openai-key"
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t("admin.settings.openai.apiKeyFormat")}
            </p>
          </div>
          {settings?.openai_configured && (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-sm text-green-600">
                {formData.openai_api_key ? t("admin.settings.openai.configuredViaDb") : t("admin.settings.openai.configuredViaEnv")}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* 3.5 Google Gemini API Settings */}
      <Card id="gemini-credentials">
        <CardHeader>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-indigo-500" />
                Google Gemini API Configuration
              </CardTitle>
              <CardDescription>
                Configure Google Gemini API key to power conversational AI voice agents and LLM call handling
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const res = await apiRequest("POST", "/api/admin/voice-artists/sync");
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || "Sync failed");
                    queryClient.invalidateQueries({ queryKey: ["/api/voice-artists"] });
                    queryClient.invalidateQueries({ queryKey: ["/api/admin/voice-artists"] });
                    toast({
                      title: "Gemini Voices Fetched",
                      description: `Loaded ${data.total} Gemini voices (${data.addedCount} new).`,
                    });
                  } catch (err: any) {
                    toast({
                      title: "Voice Sync Failed",
                      description: err?.message || "Save a valid Gemini API key first.",
                      variant: "destructive",
                    });
                  }
                }}
                data-testid="button-settings-sync-gemini-voices"
              >
                <Mic className="h-4 w-4 mr-2" />
                Fetch All Voices
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={testGeminiConnection}
                disabled={geminiStatus.loading}
              >
                {geminiStatus.loading ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4 mr-2" />
                )}
                Test Gemini API
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <Label>Gemini API Key</Label>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
              >
                Get API Key from Google AI Studio <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <Input
              type="password"
              value={formData.gemini_api_key || ""}
              onChange={(e) => handleChange("gemini_api_key" as any, e.target.value)}
              placeholder="AIzaSy..."
            />
            <p className="text-xs text-muted-foreground mt-1">
              Used for Gemini 2.0 Flash, Gemini 2.5 Flash, and other Google LLMs.
            </p>
          </div>

          <div>
            <Label className="text-sm font-semibold">Gemini AI Model Identifier (Type Any Model Name)</Label>
            <Input
              type="text"
              value={formData.default_gemini_model || ""}
              onChange={(e) => handleChange("default_gemini_model" as any, e.target.value)}
              placeholder="e.g. gemini-2.0-flash, gemini-2.0-flash-exp, gemini-2.5-flash"
              className="font-mono mt-1"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Type the exact Google Gemini model name for conversational intelligence, STT, and voice TTS. Works with any current or future Gemini model.
            </p>
          </div>

          {/* 3-Tier Voice Engine Setup (Admin-Configured Models & Credit Rates) */}
          <div className="space-y-4 pt-3 border-t">
            <div>
              <Label className="text-sm font-semibold">3-Tier Voice AI Engine Configuration</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Configure the exact models and credits/min for all 3 customer tiers. When a customer picks a tier on their Agent, the SIP bridge runs these exact settings automatically.
              </p>
            </div>

            {/* Tier 1: Low-Cost STT + LLM + TTS Pipeline */}
            <div className="space-y-3 rounded-xl border p-4 bg-amber-50/30 dark:bg-amber-950/15">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <Label className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                    1. Low-Cost Audio Tier (STT + LLM + TTS Pipeline)
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Leave API key blank to automatically reuse your Google Gemini API key above, or plug in Deepgram / Sarvam / Groq / OpenAI keys.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="text-xs text-muted-foreground">Credits/min:</Label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={formData.low_audio_rate ?? "1"}
                    onChange={(e) => handleChange("low_audio_rate" as any, e.target.value)}
                    className="font-mono text-xs w-20 h-8"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* STT */}
                <div className="space-y-2 rounded-lg border bg-background/70 p-3">
                  <Label className="text-xs font-semibold text-foreground">STT (Speech-to-Text)</Label>
                  <select
                    value={formData.low_stt_provider || "gemini"}
                    onChange={(e) => handleChange("low_stt_provider" as any, e.target.value)}
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="gemini">Google Gemini Audio</option>
                    <option value="deepgram">Deepgram (Nova)</option>
                    <option value="sarvam">Sarvam AI (Indian)</option>
                    <option value="groq">Groq Whisper</option>
                    <option value="openai">OpenAI Whisper</option>
                  </select>
                  <Input
                    type="text"
                    value={formData.low_stt_model || "gemini-2.5-flash"}
                    onChange={(e) => handleChange("low_stt_model" as any, e.target.value)}
                    placeholder="gemini-2.5-flash / nova-3 / saarika:v2.5"
                    className="font-mono text-xs h-8"
                  />
                  <Input
                    type="password"
                    value={formData.low_stt_api_key || ""}
                    onChange={(e) => handleChange("low_stt_api_key" as any, e.target.value)}
                    placeholder="STT API Key (blank = Gemini key)"
                    className="font-mono text-xs h-8"
                  />
                </div>

                {/* LLM */}
                <div className="space-y-2 rounded-lg border bg-background/70 p-3">
                  <Label className="text-xs font-semibold text-foreground">LLM (Conversation Brain)</Label>
                  <select
                    value={formData.low_llm_provider || "gemini"}
                    onChange={(e) => handleChange("low_llm_provider" as any, e.target.value)}
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="gemini">Google Gemini</option>
                    <option value="groq">Groq (Llama / Mixtral)</option>
                    <option value="openai">OpenAI (GPT-4o-mini)</option>
                    <option value="openrouter">OpenRouter</option>
                  </select>
                  <Input
                    type="text"
                    value={formData.low_llm_model || "gemini-2.5-flash-lite"}
                    onChange={(e) => handleChange("low_llm_model" as any, e.target.value)}
                    placeholder="gemini-2.5-flash-lite / llama-3.3-70b-versatile"
                    className="font-mono text-xs h-8"
                  />
                  <Input
                    type="password"
                    value={formData.low_llm_api_key || ""}
                    onChange={(e) => handleChange("low_llm_api_key" as any, e.target.value)}
                    placeholder="LLM API Key (blank = Gemini key)"
                    className="font-mono text-xs h-8"
                  />
                </div>

                {/* TTS */}
                <div className="space-y-2 rounded-lg border bg-background/70 p-3">
                  <Label className="text-xs font-semibold text-foreground">TTS (Text-to-Speech)</Label>
                  <select
                    value={formData.low_tts_provider || "gemini"}
                    onChange={(e) => handleChange("low_tts_provider" as any, e.target.value)}
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="gemini">Google Gemini TTS</option>
                    <option value="sarvam">Sarvam AI (Bulbul)</option>
                    <option value="deepgram">Deepgram Aura</option>
                    <option value="openai">OpenAI TTS</option>
                  </select>
                  <Input
                    type="text"
                    value={formData.low_tts_model || "gemini-2.5-flash-preview-tts"}
                    onChange={(e) => handleChange("low_tts_model" as any, e.target.value)}
                    placeholder="gemini-2.5-flash-preview-tts / bulbul:v2 / tts-1"
                    className="font-mono text-xs h-8"
                  />
                  <Input
                    type="password"
                    value={formData.low_tts_api_key || ""}
                    onChange={(e) => handleChange("low_tts_api_key" as any, e.target.value)}
                    placeholder="TTS API Key (blank = Gemini key)"
                    className="font-mono text-xs h-8"
                  />
                </div>
              </div>
            </div>

            {/* Tiers 2 & 3: Standard (1.5x) & High Audio HD (2x) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2 rounded-xl border p-3.5 bg-emerald-50/30 dark:bg-emerald-950/15">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    2. Standard / Mid Audio Tier
                  </Label>
                  <Badge variant="outline" className="text-[11px] border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                    1.5 credits / min
                  </Badge>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Gemini Native Audio Model ID</Label>
                  <Input
                    type="text"
                    value={formData.gemini_standard_model || "gemini-2.5-flash-native-audio-latest"}
                    onChange={(e) => handleChange("gemini_standard_model" as any, e.target.value)}
                    placeholder="gemini-2.5-flash-native-audio-latest"
                    className="font-mono text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Credits Deducted Per Call Minute</Label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={formData.gemini_standard_rate ?? "1.5"}
                    onChange={(e) => handleChange("gemini_standard_rate" as any, e.target.value)}
                    placeholder="1.5"
                    className="font-mono text-xs mt-1"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-xl border p-3.5 bg-indigo-50/30 dark:bg-indigo-950/15">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                    3. High Audio / HD Accuracy Tier
                  </Label>
                  <Badge variant="outline" className="text-[11px] border-indigo-500/40 text-indigo-700 dark:text-indigo-300">
                    2 credits / min
                  </Badge>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Gemini Live HD Model ID</Label>
                  <Input
                    type="text"
                    value={formData.gemini_hd_model || "gemini-3.8-live"}
                    onChange={(e) => handleChange("gemini_hd_model" as any, e.target.value)}
                    placeholder="gemini-3.8-live"
                    className="font-mono text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Credits Deducted Per Call Minute</Label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={formData.gemini_hd_rate ?? "2"}
                    onChange={(e) => handleChange("gemini_hd_rate" as any, e.target.value)}
                    placeholder="2"
                    className="font-mono text-xs mt-1"
                  />
                </div>
              </div>
            </div>

            {/* Tier 4 & 5: Human Dialer & IVR Broadcast Credit Deduction Rates */}
            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Label className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                  Human Dialer &amp; IVR Broadcast Credit Rates (Per Started Minute)
                </Label>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-300">
                  Admin-Controlled Billing
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Human Dialer Rate (Credits / min • 1s–60s = 1x, 61s–120s = 2x)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={formData.human_dialer_rate ?? "1"}
                    onChange={(e) => handleChange("human_dialer_rate" as any, e.target.value)}
                    placeholder="1"
                    className="font-mono text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">IVR / Voice Broadcast Rate (Credits / min • Audio &amp; DTMF)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={formData.ivr_broadcast_rate ?? "1"}
                    onChange={(e) => handleChange("ivr_broadcast_rate" as any, e.target.value)}
                    placeholder="1"
                    className="font-mono text-xs mt-1"
                  />
                </div>
              </div>
            </div>
          </div>

          {settings?.gemini_configured && (
            <Alert>
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              <AlertDescription className="text-sm text-green-600">
                Gemini API is configured and operational.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* 4. Google OAuth Credentials */}
      <Card id="google-oauth-credentials">
        <CardHeader>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <Sheet className="h-5 w-5 text-muted-foreground" />
              <div>
                <CardTitle>{t("admin.settings.googleOAuth.title")}</CardTitle>
                <CardDescription>
                  {t("admin.settings.googleOAuth.description")}
                </CardDescription>
              </div>
            </div>
            {settings?.google_oauth_configured && (
              <div className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/30">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{t("admin.settings.googleOAuth.configured")}</span>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Setup guide — redirect URI that must be added in Google Cloud Console */}
          <div className="rounded-md border bg-muted/40 p-3 space-y-2">
            <p className="text-xs font-medium text-foreground">{t("admin.settings.googleOAuth.setupGuide")}</p>
            <ol className="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
              <li>
                {t("admin.settings.googleOAuth.guideStep1")}{" "}
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {t("admin.settings.googleOAuth.guideStep1Link")} <ExternalLink className="h-3 w-3" />
                </a>
                {" "}{t("admin.settings.googleOAuth.guideStep1End")}
              </li>
              <li>{t("admin.settings.googleOAuth.guideStep2")}</li>
              <li>{t("admin.settings.googleOAuth.guideStep3")}</li>
            </ol>
            <div className="flex items-center gap-2 mt-1">
              <code className="flex-1 text-xs bg-background border rounded px-2 py-1 font-mono text-foreground truncate" data-testid="text-redirect-uri">
                {typeof window !== "undefined" ? `${window.location.origin}/app/google-callback` : "/app/google-callback"}
              </code>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => {
                  const uri = `${window.location.origin}/app/google-callback`;
                  navigator.clipboard.writeText(uri).then(() =>
                    toast({ title: t("admin.settings.googleOAuth.copyRedirectUri") })
                  );
                }}
                data-testid="button-copy-redirect-uri"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div>
            <div className="flex items-center">
              <Label>{t("admin.settings.googleOAuth.clientId")}</Label>
              <InfoTooltip content={t("admin.settings.googleOAuth.clientIdTooltip")} />
            </div>
            <Input
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder={
                settings?.google_oauth_configured
                  ? (settings?.google_client_id_from_env ? t("admin.settings.googleOAuth.clientIdEnv") : t("admin.settings.googleOAuth.clientIdUpdate"))
                  : t("admin.settings.googleOAuth.clientIdPlaceholder")
              }
              data-testid="input-google-client-id"
            />
            {settings?.google_client_id_display && !settings?.google_client_id_from_env && (
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.googleOAuth.currentClientId", { id: settings.google_client_id_display })}
              </p>
            )}
            {settings?.google_client_id_from_env && (
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.googleOAuth.envOverride")}
              </p>
            )}
          </div>
          <div>
            <div className="flex items-center">
              <Label>{t("admin.settings.googleOAuth.clientSecret")}</Label>
              <InfoTooltip content={t("admin.settings.googleOAuth.clientSecretTooltip")} />
            </div>
            <Input
              type="password"
              value={googleClientSecret}
              onChange={(e) => setGoogleClientSecret(e.target.value)}
              placeholder={
                settings?.google_oauth_configured
                  ? (settings?.google_client_id_from_env ? t("admin.settings.googleOAuth.clientIdEnv") : t("admin.settings.googleOAuth.clientIdUpdate"))
                  : t("admin.settings.googleOAuth.clientSecretPlaceholder")
              }
              data-testid="input-google-client-secret"
            />
          </div>
          {!settings?.google_oauth_configured && (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-sm">
                {t("admin.settings.googleOAuth.notConfigured")}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button
              onClick={handleSaveGoogleOAuth}
              disabled={(!googleClientId.trim() && !googleClientSecret.trim()) || googleSaving}
              data-testid="button-save-google-oauth"
            >
              {googleSaving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t("admin.settings.saving")}
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  {t("admin.settings.googleOAuth.saveButton")}
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 5. SMTP Email Settings */}
      <SMTPSettings />

      {/* 5-8. Plan Settings, Pricing, System Resources, System Tools */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* 5. Plan Settings */}
        <Card>
          <CardHeader>
            <CardTitle>{t("admin.settings.planSettings.title")}</CardTitle>
            <CardDescription>
              {t("admin.settings.planSettings.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.planSettings.defaultLlm")}</Label>
                <InfoTooltip content={t("admin.settings.planSettings.defaultLlmTooltip")} />
              </div>
              <Input
                value={formData.default_llm_free || ""}
                onChange={(e) => handleChange("default_llm_free", e.target.value)}
                placeholder={t("admin.settings.planSettings.defaultLlmPlaceholder")}
                data-testid="input-default-llm"
              />
            </div>
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.planSettings.bonusCredits")}</Label>
                <InfoTooltip content={t("admin.settings.planSettings.bonusCreditsTooltip")} />
              </div>
              <Input
                type="number"
                value={formData.pro_plan_bonus_credits || 0}
                onChange={(e) => handleChange("pro_plan_bonus_credits", parseInt(e.target.value) || 0)}
                data-testid="input-bonus-credits"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.planSettings.bonusCreditsHint")}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 6. Pricing Settings - only Credit Price, Phone Monthly Cost, Min Purchase */}
        <Card>
          <CardHeader>
            <CardTitle>{t("admin.settings.pricing.title")}</CardTitle>
            <CardDescription>
              {t("admin.settings.pricing.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.pricing.creditPrice")}</Label>
                <InfoTooltip content={t("admin.settings.pricing.creditPriceTooltip")} />
              </div>
              <Input
                type="number"
                step="0.01"
                value={formData.credit_price_per_minute || 0}
                onChange={(e) => handleChange("credit_price_per_minute", parseFloat(e.target.value) || 0)}
                data-testid="input-credit-price"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.pricing.creditPriceHint")}
              </p>
            </div>
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.pricing.minPurchase")}</Label>
                <InfoTooltip content={t("admin.settings.pricing.minPurchaseTooltip")} />
              </div>
              <Input
                type="number"
                value={formData.min_credit_purchase || 10}
                onChange={(e) => handleChange("min_credit_purchase", parseInt(e.target.value) || 10)}
                data-testid="input-min-purchase"
              />
            </div>
          </CardContent>
        </Card>

        {/* 7. Invoice Settings */}
        <Card>
          <CardHeader>
            <CardTitle>{t("admin.settings.invoice.title")}</CardTitle>
            <CardDescription>
              {t("admin.settings.invoice.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.invoice.prefix")}</Label>
                <InfoTooltip content={t("admin.settings.invoice.prefixTooltip")} />
              </div>
              <Input
                value={formData.invoice_prefix || "INV"}
                onChange={(e) => handleChange("invoice_prefix", e.target.value.toUpperCase())}
                placeholder="INV"
                data-testid="input-invoice-prefix"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.invoice.prefixHint")}
              </p>
            </div>
            <div>
              <div className="flex items-center">
                <Label>{t("admin.settings.invoice.startNumber")}</Label>
                <InfoTooltip content={t("admin.settings.invoice.startNumberTooltip")} />
              </div>
              <Input
                type="number"
                min="1"
                value={formData.invoice_start_number || 1}
                onChange={(e) => handleChange("invoice_start_number", parseInt(e.target.value) || 1)}
                data-testid="input-invoice-start"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {t("admin.settings.invoice.startNumberHint")}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 9. Regional & Currency Settings */}
        <Card>
          <CardHeader>
            <CardTitle>Regional &amp; Currency Settings</CardTitle>
            <CardDescription>
              Configure the display currency / money icon used across the landing page, pricing cards, billing, and checkout, plus platform timezone.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-3 pb-4 border-b border-border/60">
              <Label htmlFor="currency-preset">Quick Currency Preset</Label>
              <Select
                value={
                  CURRENCY_PRESETS.find(
                    (c) =>
                      c.code === (formData.currency_default || "INR") &&
                      c.symbol === (formData.currency_symbol || "₹")
                  )?.code || "CUSTOM"
                }
                onValueChange={(code) => {
                  const preset = CURRENCY_PRESETS.find((c) => c.code === code);
                  if (preset) {
                    setFormData((prev) => ({
                      ...prev,
                      currency_default: preset.code,
                      currency_symbol: preset.symbol,
                    }));
                    setHasChanges(true);
                  }
                }}
              >
                <SelectTrigger id="currency-preset" className="w-full" data-testid="select-currency-preset">
                  <SelectValue placeholder="Choose currency preset" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_PRESETS.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.label}
                    </SelectItem>
                  ))}
                  <SelectItem value="CUSTOM">Custom Symbol / Code</SelectItem>
                </SelectContent>
              </Select>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1.5">
                  <Label htmlFor="currency-symbol">Money Icon / Symbol</Label>
                  <Input
                    id="currency-symbol"
                    value={formData.currency_symbol ?? "₹"}
                    onChange={(e) => handleChange("currency_symbol", e.target.value)}
                    placeholder="₹, $, €, £, AED..."
                    data-testid="input-currency-symbol"
                  />
                  <p className="text-xs text-muted-foreground">
                    Displayed before all plan prices (e.g. {(formData.currency_symbol ?? "₹")}999)
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="currency-default">Currency Code</Label>
                  <Input
                    id="currency-default"
                    value={formData.currency_default ?? "INR"}
                    onChange={(e) => handleChange("currency_default", e.target.value.toUpperCase())}
                    placeholder="INR, USD, EUR..."
                    data-testid="input-currency-code"
                  />
                  <p className="text-xs text-muted-foreground">
                    3-letter ISO currency code shown alongside pricing
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="system-timezone">System Timezone</Label>
              <Select
                value={formData.system_timezone || "UTC"}
                onValueChange={(value) => handleChange("system_timezone", value)}
              >
                <SelectTrigger id="system-timezone" className="w-full" data-testid="select-system-timezone">
                  <SelectValue placeholder="Select platform timezone" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(groupedTimezones).map(([region, timezones]) => (
                    <div key={region}>
                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground bg-muted/50">
                        {region}
                      </div>
                      {timezones.map((tz) => (
                        <SelectItem key={tz.value} value={tz.value} data-testid={`system-timezone-${tz.value}`}>
                          {tz.label}
                        </SelectItem>
                      ))}
                    </div>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                All call dates, summaries, and campaigns will format their timestamps using this timezone.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 10. Cloudflare R2 Call Recording Storage */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <CardTitle>Cloudflare R2 Call Recording Storage</CardTitle>
                <CardDescription>
                  Store compressed 24 kbps MP3 recordings of all AI &amp; Human Dialer calls in Cloudflare R2 (10 GB free/mo, ₹0 egress). Zero VPS disk usage.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {r2Status.connected === true && (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30">
                    Connected
                  </Badge>
                )}
                {r2Status.connected === false && (
                  <Badge variant="destructive">Failed</Badge>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={testR2Connection}
                  disabled={r2Status.loading}
                  data-testid="button-test-r2"
                >
                  {r2Status.loading ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
                  Test R2 Connection
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
              <div>
                <Label htmlFor="r2-enabled" className="font-medium">Enable Cloudflare R2 Auto-Recording</Label>
                <p className="text-xs text-muted-foreground">
                  Automatically encode and upload every answered call to R2 as an MP3.
                </p>
              </div>
              <Switch
                id="r2-enabled"
                checked={Boolean(formData.r2_enabled)}
                onCheckedChange={(checked) => handleChange("r2_enabled", checked)}
                data-testid="switch-r2-enabled"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="r2-account-id">Cloudflare Account ID</Label>
                <Input
                  id="r2-account-id"
                  value={(formData.r2_account_id as string) || ""}
                  onChange={(e) => handleChange("r2_account_id", e.target.value.trim())}
                  placeholder="32-char Cloudflare Account ID"
                  data-testid="input-r2-account-id"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r2-bucket-name">R2 Bucket Name</Label>
                <Input
                  id="r2-bucket-name"
                  value={(formData.r2_bucket_name as string) || ""}
                  onChange={(e) => handleChange("r2_bucket_name", e.target.value.trim())}
                  placeholder="callingai-recordings"
                  data-testid="input-r2-bucket-name"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="r2-access-key-id">R2 Access Key ID</Label>
                <Input
                  id="r2-access-key-id"
                  value={(formData.r2_access_key_id as string) || ""}
                  onChange={(e) => handleChange("r2_access_key_id", e.target.value.trim())}
                  placeholder="R2 API Token Access Key ID"
                  data-testid="input-r2-access-key-id"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r2-secret-access-key">R2 Secret Access Key</Label>
                <Input
                  id="r2-secret-access-key"
                  type="password"
                  value={typeof formData.r2_secret_access_key === "string" ? formData.r2_secret_access_key : ""}
                  onChange={(e) => handleChange("r2_secret_access_key", e.target.value.trim())}
                  placeholder={formData.r2_configured ? "•••••••• (saved — leave blank to keep)" : "R2 API Token Secret Access Key"}
                  data-testid="input-r2-secret-access-key"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="r2-public-url">Optional Public Custom Domain (Leave Blank for Private Secure Streaming)</Label>
              <Input
                id="r2-public-url"
                value={(formData.r2_public_url as string) || ""}
                onChange={(e) => handleChange("r2_public_url", e.target.value.trim())}
                placeholder="https://media.callingai.in (optional)"
                data-testid="input-r2-public-url"
              />
            </div>

            {r2Status.error && (
              <p className="text-xs text-destructive">{r2Status.error}</p>
            )}
          </CardContent>
        </Card>

        {/* WhatsApp API Portal Branding (Sell Your Own WhatsApp API to CallingAI Clients) */}
        <Card className="border-emerald-500/20">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-500">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <CardTitle>WhatsApp API Portal (White-Label)</CardTitle>
                <CardDescription>
                  Pre-fill your WhatsApp API server URL and signup link so every client can connect or purchase WhatsApp API directly from your panel.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="wa-api-base-url">Default WhatsApp API Base URL</Label>
                <Input
                  id="wa-api-base-url"
                  value={(formData.whatsapp_api_base_url as string) || ""}
                  onChange={(e) => handleChange("whatsapp_api_base_url", e.target.value.trim())}
                  placeholder="https://admin.zefood.in"
                  data-testid="input-wa-api-base-url"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-api-signup-url">"Get WhatsApp API" Signup / Pricing Link</Label>
                <Input
                  id="wa-api-signup-url"
                  value={(formData.whatsapp_api_signup_url as string) || ""}
                  onChange={(e) => handleChange("whatsapp_api_signup_url", e.target.value.trim())}
                  placeholder="https://admin.zefood.in/auth/login"
                  data-testid="input-wa-api-signup-url"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* TryVox Master Telephony & Self-Serve Number Store */}
        <Card className="border-indigo-500/20">
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-500">
                  <Phone className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle>TryVox Master Telephony &amp; Instant Number Store</CardTitle>
                  <CardDescription>
                    Connect your TryVox Master API credentials (1 wallet, multi-client) so customers can search and buy +91 numbers instantly with CallingAI credits.
                  </CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {tryvoxStatus.connected === true && (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30">
                    Connected ({tryvoxStatus.ownedNumbersCount ?? 0} nums)
                  </Badge>
                )}
                {tryvoxStatus.connected === false && (
                  <Badge variant="destructive">Failed</Badge>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={testTryvoxConnection}
                  disabled={tryvoxStatus.loading}
                >
                  {tryvoxStatus.loading ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
                  Test TryVox API
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
              <div>
                <Label htmlFor="tryvox-master-enabled" className="font-medium">Enable Self-Serve Number Store</Label>
                <p className="text-xs text-muted-foreground">
                  Allow customers on /app/phone-numbers to search and instantly buy live TryVox numbers using their CallingAI credits.
                </p>
              </div>
              <Switch
                id="tryvox-master-enabled"
                checked={Boolean(formData.tryvox_master_enabled)}
                onCheckedChange={(checked) => handleChange("tryvox_master_enabled", checked)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="tryvox-auth-id">TryVox Auth ID (starts with TJ...)</Label>
                <Input
                  id="tryvox-auth-id"
                  value={(formData.tryvox_auth_id as string) || ""}
                  onChange={(e) => handleChange("tryvox_auth_id", e.target.value.trim())}
                  placeholder="TJxxxxxxxx"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tryvox-auth-token">TryVox Auth Token</Label>
                <Input
                  id="tryvox-auth-token"
                  type="password"
                  value={typeof formData.tryvox_auth_token === "string" ? formData.tryvox_auth_token : ""}
                  onChange={(e) => handleChange("tryvox_auth_token", e.target.value.trim())}
                  placeholder={formData.tryvox_configured ? "•••••••• (saved — leave blank to keep)" : "32-char TryVox Auth Token"}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="tryvox-trunk-id">Default TryVox SIP Trunk ID (Optional Auto-Route)</Label>
                <Input
                  id="tryvox-trunk-id"
                  value={(formData.tryvox_default_trunk_id as string) || ""}
                  onChange={(e) => handleChange("tryvox_default_trunk_id", e.target.value.trim())}
                  placeholder="Auto-assigns purchased numbers to this trunk"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tryvox-num-price">Customer Selling Price (Credits per Number)</Label>
                <Input
                  id="tryvox-num-price"
                  type="number"
                  min="0"
                  step="1"
                  value={String(formData.tryvox_number_price_credits ?? "100")}
                  onChange={(e) => handleChange("tryvox_number_price_credits", e.target.value)}
                  placeholder="100"
                />
              </div>
            </div>

            {tryvoxStatus.trunks && tryvoxStatus.trunks.length > 0 && (
              <div className="rounded-lg border bg-muted/20 p-3 space-y-1.5">
                <p className="text-xs font-semibold">Detected TryVox Trunks (click to fill Default Trunk ID):</p>
                <div className="flex flex-wrap gap-2">
                  {tryvoxStatus.trunks.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => handleChange("tryvox_default_trunk_id", tr.id)}
                      className="text-xs px-2.5 py-1 rounded-md border bg-background hover:border-indigo-500 transition-colors font-mono"
                    >
                      {tr.name} ({tr.id})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tryvoxStatus.error && (
              <p className="text-xs text-destructive">{tryvoxStatus.error}</p>
            )}
          </CardContent>
        </Card>

        {/* Tax & GST Settings (Customer Checkout & Invoices) */}
        <Card id="tax-gst-settings">
          <CardHeader>
            <CardTitle className="text-lg">Tax &amp; GST Settings (Checkout)</CardTitle>
            <CardDescription>
              Configure Tax / GST percentage and label shown to customers during credit &amp; plan checkout.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
              <div>
                <Label htmlFor="tax-enabled" className="font-medium">Enable Tax / GST at Checkout</Label>
                <p className="text-xs text-muted-foreground">
                  Automatically add Tax / GST on top of package price and show the full breakdown to customers.
                </p>
              </div>
              <Switch
                id="tax-enabled"
                checked={formData.tax_enabled !== false}
                onCheckedChange={(checked) => handleChange("tax_enabled" as any, checked)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="tax-label">Tax Label</Label>
                <Input
                  id="tax-label"
                  value={(formData.tax_label as string) ?? "GST"}
                  onChange={(e) => handleChange("tax_label" as any, e.target.value)}
                  placeholder="GST"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tax-percent">Tax / GST Percentage (%)</Label>
                <Input
                  id="tax-percent"
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={formData.razorpay_gst_percent ?? "18"}
                  onChange={(e) => handleChange("razorpay_gst_percent" as any, e.target.value)}
                  placeholder="18"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="company-gstin">Company GSTIN / Tax ID (Optional)</Label>
                <Input
                  id="company-gstin"
                  value={(formData.company_gstin as string) ?? ""}
                  onChange={(e) => handleChange("company_gstin" as any, e.target.value.toUpperCase())}
                  placeholder="e.g. 19ABCDE1234F1Z5"
                />
              </div>
            </div>
          </CardContent>
        </Card>

      </div>

      <div className="flex justify-end">
        <Button
          onClick={handleSave}
          disabled={!hasChanges || updateSetting.isPending}
          data-testid="button-save-settings"
        >
          {updateSetting.isPending ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {t("admin.settings.saving")}
            </>
          ) : (
            <>
              <Save className="mr-2 h-4 w-4" />
              {t("admin.settings.saveSettings")}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

