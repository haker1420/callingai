import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  PhoneIncoming,
  Phone,
  Bot,
  Copy,
  Check,
  Sparkles,
  Server,
  Plus,
  Loader2,
  Volume2,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";

interface SipPhoneNumber {
  id: string;
  phone_number: string;
  label: string | null;
  gateway_id: string | null;
  gateway_name: string | null;
  gateway_proxy: string | null;
  agent_id: string | null;
  is_active: boolean;
  created_at: string;
}

interface AgentItem {
  id: string;
  name: string;
  type: string;
  openaiVoice?: string | null;
  elevenLabsVoiceId?: string | null;
  llmModel?: string | null;
  language?: string | null;
  firstMessage?: string | null;
}

export default function IncomingConnections() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [copiedUri, setCopiedUri] = useState(false);

  const sipHost =
    typeof window !== "undefined" && window.location.hostname !== "localhost"
      ? window.location.hostname
      : "call.esego.in";
  const inboundSipUri = `sip:${sipHost}:5060`;

  const {
    data: phonesResp,
    isLoading: phonesLoading,
    refetch: refetchPhones,
  } = useQuery<{ success: boolean; data: SipPhoneNumber[] }>({
    queryKey: ["/api/user/sip-phone-numbers"],
  });
  const phoneNumbers = phonesResp?.data || [];

  const { data: agents = [], isLoading: agentsLoading } = useQuery<AgentItem[]>({
    queryKey: ["/api/agents"],
  });

  const updateRouteMutation = useMutation({
    mutationFn: async ({
      id,
      agentId,
      isActive,
    }: {
      id: string;
      agentId?: string | null;
      isActive?: boolean;
    }) => {
      const payload: Record<string, any> = {};
      if (agentId !== undefined) payload.agentId = agentId;
      if (isActive !== undefined) payload.isActive = isActive;
      const res = await apiRequest("PUT", `/api/user/sip-phone-numbers/${id}`, payload);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to update incoming route");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user/sip-phone-numbers"] });
      toast({
        title: "Incoming call route updated",
        description: "Changes apply immediately to all incoming TryVox SIP calls.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Update failed",
        description: err?.message || "Could not update incoming routing",
        variant: "destructive",
      });
    },
  });

  const handleCopyUri = () => {
    navigator.clipboard.writeText(inboundSipUri);
    setCopiedUri(true);
    toast({
      title: "Copied Inbound SIP URI",
      description: `Paste "${inboundSipUri}" into TryVox → Trunk → Send incoming calls to.`,
    });
    setTimeout(() => setCopiedUri(false), 2000);
  };

  const activeCount = phoneNumbers.filter((p) => p.is_active && p.agent_id).length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-50 via-purple-50/40 to-background dark:from-indigo-950/40 dark:via-purple-950/20 dark:to-background border border-indigo-200/60 dark:border-indigo-900/50 p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 shrink-0">
              <PhoneIncoming className="h-7 w-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl md:text-3xl font-bold text-foreground">
                  Incoming AI Call System
                </h1>
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  SIP Bridge Live (Port 5060)
                </Badge>
              </div>
              <p className="text-muted-foreground mt-1 text-sm">
                Route incoming calls from your TryVox SIP phone numbers directly to your Google Gemini AI Voice Agents.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetchPhones()}>
              <RefreshCw className="h-4 w-4 mr-1.5" />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => setLocation("/app/phone-numbers")}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add TryVox Number
            </Button>
          </div>
        </div>
      </div>

      {/* Inbound SIP URI & Setup Card */}
      <Card className="border-indigo-200/70 dark:border-indigo-900/50">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <Server className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              <div>
                <CardTitle className="text-lg">TryVox Inbound SIP Destination</CardTitle>
                <CardDescription>
                  Paste this SIP URI into your TryVox Trunk under <strong>"Send incoming calls to"</strong>
                </CardDescription>
              </div>
            </div>
            <Badge variant="outline" className="font-mono text-xs">
              UDP / TCP 5060 • G.711 PCMU/PCMA
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex-1 rounded-lg border bg-muted/40 px-4 py-2.5 font-mono text-sm font-semibold text-foreground select-all">
              {inboundSipUri}
            </div>
            <Button onClick={handleCopyUri} variant="outline" className="shrink-0">
              {copiedUri ? (
                <>
                  <Check className="h-4 w-4 mr-2 text-emerald-600" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 mr-2" />
                  Copy SIP URI
                </>
              )}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-muted-foreground">
            <div className="rounded-lg bg-muted/30 p-3 border">
              <span className="font-semibold text-foreground block mb-1">1. Configure TryVox Trunk</span>
              Set Direction to <strong>Both</strong> (or Inbound) and paste <code>{inboundSipUri}</code> into <strong>Send incoming calls to</strong>.
            </div>
            <div className="rounded-lg bg-muted/30 p-3 border">
              <span className="font-semibold text-foreground block mb-1">2. Link Your Number</span>
              Assign your TryVox phone number to that trunk, then add the number under <strong>Phone Numbers</strong>.
            </div>
            <div className="rounded-lg bg-muted/30 p-3 border">
              <span className="font-semibold text-foreground block mb-1">3. Assign Gemini AI Agent</span>
              Choose which AI Voice Agent answers each number below — calls connect immediately and log transcripts under <strong>Calls</strong>.
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Active Incoming Routes */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="text-lg">
                Incoming Number → AI Agent Routing ({activeCount} Active)
              </CardTitle>
              <CardDescription>
                Select the Gemini AI Voice Agent that answers incoming calls on each of your TryVox phone numbers.
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setLocation("/app/calls")}>
              View Call Logs
              <ArrowRight className="h-4 w-4 ml-1.5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {phonesLoading || agentsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : phoneNumbers.length === 0 ? (
            <div className="text-center py-12 space-y-3">
              <Phone className="h-10 w-10 mx-auto text-muted-foreground/60" />
              <div>
                <h3 className="font-semibold text-base">No TryVox phone numbers added yet</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Add your TryVox SIP gateway and phone number first to receive live incoming AI calls.
                </p>
              </div>
              <Button onClick={() => setLocation("/app/phone-numbers")}>
                <Plus className="h-4 w-4 mr-1.5" />
                Go to Phone Numbers
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {phoneNumbers.map((num) => {
                const assignedAgent = agents.find((a) => a.id === num.agent_id);
                const voiceName = assignedAgent?.openaiVoice || assignedAgent?.elevenLabsVoiceId || "Kore";

                return (
                  <div
                    key={num.id}
                    className={`rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                      num.is_active && assignedAgent
                        ? "bg-card border-emerald-500/30"
                        : "bg-muted/20 border-border"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                          num.is_active && assignedAgent
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        <PhoneIncoming className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-base">{num.phone_number}</span>
                          {num.is_active && assignedAgent ? (
                            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px]">
                              Answering Calls
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-[10px]">
                              {num.is_active ? "No Agent Assigned" : "Paused"}
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                          <span>Gateway: <strong>{num.gateway_name || "TryVox SIP"}</strong></span>
                          {assignedAgent && (
                            <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-medium">
                              <Volume2 className="h-3.5 w-3.5" />
                              Gemini Voice: {voiceName}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                      <div className="min-w-[230px]">
                        <Select
                          value={num.agent_id || "none"}
                          onValueChange={(val) =>
                            updateRouteMutation.mutate({
                              id: num.id,
                              agentId: val === "none" ? null : val,
                            })
                          }
                          disabled={updateRouteMutation.isPending}
                        >
                          <SelectTrigger className="h-9">
                            <div className="flex items-center gap-2 truncate">
                              <Bot className="h-4 w-4 text-indigo-500 shrink-0" />
                              <SelectValue placeholder="Select AI Agent" />
                            </div>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned (Do Not Answer)</SelectItem>
                            {agents.map((ag) => (
                              <SelectItem key={ag.id} value={ag.id}>
                                <div className="flex items-center gap-2">
                                  <span>{ag.name}</span>
                                  <span className="text-xs text-muted-foreground">
                                    ({ag.openaiVoice || ag.elevenLabsVoiceId || "Kore"})
                                  </span>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2 pl-1">
                        <span className="text-xs text-muted-foreground">
                          {num.is_active ? "Active" : "Paused"}
                        </span>
                        <Switch
                          checked={num.is_active}
                          onCheckedChange={(checked) =>
                            updateRouteMutation.mutate({
                              id: num.id,
                              isActive: checked,
                            })
                          }
                          disabled={updateRouteMutation.isPending}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Engine Info Footer */}
      <div className="rounded-xl border border-indigo-200/50 dark:border-indigo-900/40 bg-indigo-50/30 dark:bg-indigo-950/15 p-4 flex items-center gap-3 text-xs text-muted-foreground">
        <Sparkles className="h-4 w-4 text-indigo-500 shrink-0" />
        <span>
          Incoming calls are answered live by Google Gemini Native Audio using your selected Gemini Voice Artist.
          Minutes are automatically calculated from real call duration and deducted from your lifetime balance.
        </span>
      </div>
    </div>
  );
}
