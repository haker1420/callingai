import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  PhoneOutgoing,
  PhoneOff,
  Bot,
  Phone,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Volume2,
  Users,
  RefreshCw,
  Clock,
  ArrowRight,
  Plus,
} from "lucide-react";
import { resolveClientAudioTier } from "@/components/AudioQualitySelector";

interface SipPhoneNumber {
  id: string;
  phone_number: string;
  label: string | null;
  gateway_id: string | null;
  gateway_name: string | null;
  gateway_proxy: string | null;
  agent_id: string | null;
  is_active: boolean;
}

interface AgentItem {
  id: string;
  name: string;
  openaiVoice?: string | null;
  elevenLabsVoiceId?: string | null;
  firstMessage?: string | null;
}

interface ActiveCallItem {
  callId: string;
  direction: string;
  from: string;
  to: string;
  agent: string;
  voice: string;
  status: string;
  startedAt: string;
}

interface SipStatusResp {
  ok: boolean;
  publicIp?: string;
  sipPort?: number;
  activeCalls: ActiveCallItem[];
  gateways: Array<{
    id: string;
    name: string;
    username: string;
    proxy: string;
    registered: boolean;
    lastStatus: string;
  }>;
}

export default function OutgoingCalls() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();

  const [selectedPhoneId, setSelectedPhoneId] = useState<string>("");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [toNumber, setToNumber] = useState<string>("");
  const [contactName, setContactName] = useState<string>("");
  const [bulkNumbers, setBulkNumbers] = useState<string>("");
  const [isBulkDialing, setIsBulkDialing] = useState(false);

  const { data: phonesResp, isLoading: phonesLoading } = useQuery<{ success: boolean; data: SipPhoneNumber[] }>({
    queryKey: ["/api/user/sip-phone-numbers"],
  });
  const phoneNumbers = phonesResp?.data || [];

  const { data: agents = [], isLoading: agentsLoading } = useQuery<AgentItem[]>({
    queryKey: ["/api/agents"],
  });

  const { data: sipStatus, refetch: refetchSipStatus } = useQuery<SipStatusResp>({
    queryKey: ["/api/tryvox/sip-status"],
    refetchInterval: 4000,
  });

  const { data: recentCallsResp, refetch: refetchCalls } = useQuery<any>({
    queryKey: ["/api/calls"],
    refetchInterval: 8000,
  });

  const recentOutboundCalls = (Array.isArray(recentCallsResp) ? recentCallsResp : recentCallsResp?.calls || [])
    .filter((c: any) => c.callDirection === "outbound" || c.call_direction === "outbound")
    .slice(0, 10);

  // Auto-select first active TryVox number & its assigned agent
  useEffect(() => {
    if (!selectedPhoneId && phoneNumbers.length > 0) {
      const activePhone = phoneNumbers.find((p) => p.is_active) || phoneNumbers[0];
      setSelectedPhoneId(activePhone.id);
      if (activePhone.agent_id && !selectedAgentId) {
        setSelectedAgentId(activePhone.agent_id);
      }
    }
  }, [phoneNumbers, selectedPhoneId, selectedAgentId]);

  useEffect(() => {
    if (!selectedAgentId && agents.length > 0) {
      setSelectedAgentId(agents[0].id);
    }
  }, [agents, selectedAgentId]);

  const dialMutation = useMutation({
    mutationFn: async (payload: {
      toNumber: string;
      phoneNumberId: string;
      agentId: string;
      contactName?: string;
    }) => {
      const res = await apiRequest("POST", "/api/tryvox/outbound-call", payload);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to place outbound call");
      }
      return data;
    },
    onSuccess: (data) => {
      toast({
        title: "Outbound AI Call Started",
        description: `Dialing ${data.to} from ${data.from} using ${data.agent} (${data.voice}).`,
      });
      setToNumber("");
      setContactName("");
      refetchSipStatus();
      setTimeout(() => refetchCalls(), 3000);
    },
    onError: (err: any) => {
      toast({
        title: "Outbound Call Failed",
        description: err?.message || "Could not place call via TryVox SIP trunk.",
        variant: "destructive",
      });
    },
  });

  const hangupMutation = useMutation({
    mutationFn: async (callId: string) => {
      const res = await apiRequest("POST", "/api/tryvox/hangup", { callId });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to hang up");
      return data;
    },
    onSuccess: () => {
      toast({ title: "Call ended" });
      refetchSipStatus();
      setTimeout(() => refetchCalls(), 1500);
    },
  });

  const handleSingleCall = (e: React.FormEvent) => {
    e.preventDefault();
    if (!toNumber.trim()) {
      toast({ title: "Enter destination phone number", variant: "destructive" });
      return;
    }
    if (!selectedPhoneId) {
      toast({ title: "Add a TryVox SIP phone number first", variant: "destructive" });
      return;
    }
    if (!selectedAgentId) {
      toast({ title: "Select a Gemini AI Voice Agent", variant: "destructive" });
      return;
    }

    dialMutation.mutate({
      toNumber: toNumber.trim(),
      phoneNumberId: selectedPhoneId,
      agentId: selectedAgentId,
      contactName: contactName.trim() || undefined,
    });
  };

  const handleBulkDial = async () => {
    const lines = bulkNumbers
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      toast({ title: "Paste at least one phone number", variant: "destructive" });
      return;
    }
    if (!selectedPhoneId || !selectedAgentId) {
      toast({ title: "Select both TryVox Caller ID and AI Agent", variant: "destructive" });
      return;
    }

    setIsBulkDialing(true);
    let started = 0;
    let failed = 0;

    for (const line of lines) {
      const [numPart, namePart] = line.split(",").map((s) => s.trim());
      if (!numPart) continue;
      try {
        const res = await apiRequest("POST", "/api/tryvox/outbound-call", {
          toNumber: numPart,
          phoneNumberId: selectedPhoneId,
          agentId: selectedAgentId,
          contactName: namePart || undefined,
        });
        if (res.ok) started++;
        else failed++;
      } catch {
        failed++;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }

    setIsBulkDialing(false);
    setBulkNumbers("");
    refetchSipStatus();
    toast({
      title: "Bulk Outbound Calls Dispatched",
      description: `Started ${started} call(s)${failed > 0 ? `, ${failed} failed` : ""}.`,
    });
  };

  const selectedAgent = agents.find((a) => a.id === selectedAgentId);
  const activeCalls = sipStatus?.activeCalls || [];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-50 via-teal-50/40 to-background dark:from-emerald-950/40 dark:via-teal-950/20 dark:to-background border border-emerald-200/60 dark:border-emerald-900/50 p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0">
              <PhoneOutgoing className="h-7 w-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl md:text-3xl font-bold text-foreground">
                  Outgoing AI Call System
                </h1>
                {sipStatus?.ok ? (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                    <CheckCircle2 className="h-3 w-3 mr-1" />
                    TryVox SIP Bridge Online
                  </Badge>
                ) : (
                  <Badge variant="destructive">
                    <AlertCircle className="h-3 w-3 mr-1" />
                    SIP Bridge Offline
                  </Badge>
                )}
              </div>
              <p className="text-muted-foreground mt-1 text-sm">
                Place live outbound AI voice calls through your TryVox SIP trunk powered by Google Gemini Native Audio.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => { refetchSipStatus(); refetchCalls(); }}>
              <RefreshCw className="h-4 w-4 mr-1.5" />
              Refresh
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setLocation("/app/phone-numbers")}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Manage TryVox Numbers
            </Button>
          </div>
        </div>
      </div>

      {/* Live Active Calls Monitor */}
      {activeCalls.length > 0 && (
        <Card className="border-emerald-500/40 bg-emerald-50/30 dark:bg-emerald-950/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
              Active Live Calls ({activeCalls.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {activeCalls.map((c) => (
              <div
                key={c.callId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border bg-background p-3.5"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {c.direction}
                    </Badge>
                    <span className="font-mono font-bold text-sm">
                      {c.from} → {c.to}
                    </span>
                    <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] capitalize">
                      {c.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Agent: <strong>{c.agent}</strong> • Gemini Voice: <strong>{c.voice}</strong>
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => hangupMutation.mutate(c.callId)}
                  disabled={hangupMutation.isPending}
                >
                  <PhoneOff className="h-4 w-4 mr-1.5" />
                  End Call
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Dialer Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Launch Outbound AI Call</CardTitle>
            <CardDescription>
              Select your TryVox Caller ID and Gemini Voice Agent, then dial any phone number worldwide.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {phonesLoading || agentsLoading ? (
              <div className="flex items-center justify-center py-10">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : phoneNumbers.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center space-y-3">
                <Phone className="h-10 w-10 mx-auto text-muted-foreground/60" />
                <div>
                  <h3 className="font-semibold">No TryVox Phone Number Configured</h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Add your TryVox SIP gateway and phone number first under Phone Numbers.
                  </p>
                </div>
                <Button onClick={() => setLocation("/app/phone-numbers")}>
                  Add TryVox Number
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>From (TryVox Caller ID)</Label>
                    <Select value={selectedPhoneId} onValueChange={setSelectedPhoneId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select TryVox Number" />
                      </SelectTrigger>
                      <SelectContent>
                        {phoneNumbers.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-medium">{p.phone_number}</span>
                              <span className="text-xs text-muted-foreground">
                                ({p.gateway_name || "TryVox"})
                              </span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Gemini AI Voice Agent</Label>
                    <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select AI Agent" />
                      </SelectTrigger>
                      <SelectContent>
                        {agents.map((ag) => {
                          const tier = resolveClientAudioTier((ag as any).llmModel);
                          return (
                            <SelectItem key={ag.id} value={ag.id}>
                              <div className="flex items-center gap-2">
                                <Bot className="h-3.5 w-3.5 text-indigo-500" />
                                <span>{ag.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  ({ag.openaiVoice || ag.elevenLabsVoiceId || "Kore"} • {tier.shortLabel} {tier.ratePerMinute}x)
                                </span>
                              </div>
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {selectedAgent && (() => {
                  const tier = resolveClientAudioTier((selectedAgent as any).llmModel);
                  const isLow = tier.id === "low";
                  const isHd = tier.id === "hd";
                  return (
                    <div className="rounded-lg bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/60 dark:border-indigo-900/50 px-3.5 py-2.5 flex items-center justify-between flex-wrap gap-2 text-xs">
                      <span className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-medium">
                        <Volume2 className="h-3.5 w-3.5" />
                        Voice Artist: {selectedAgent.openaiVoice || selectedAgent.elevenLabsVoiceId || "Kore"}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge
                          variant="outline"
                          className={`text-[11px] font-semibold ${
                            isLow
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : isHd
                                ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          <Sparkles className="h-3 w-3 mr-1" />
                          {tier.shortLabel} • {tier.rateBadge}
                        </Badge>
                      </span>
                    </div>
                  );
                })()}

                <Tabs defaultValue="single" className="w-full">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="single" className="gap-1.5">
                      <PhoneOutgoing className="h-3.5 w-3.5" />
                      Single Call
                    </TabsTrigger>
                    <TabsTrigger value="bulk" className="gap-1.5">
                      <Users className="h-3.5 w-3.5" />
                      Bulk Quick-Dial
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="single" className="pt-4">
                    <form onSubmit={handleSingleCall} className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="outbound-to">Destination Phone Number *</Label>
                          <Input
                            id="outbound-to"
                            type="tel"
                            value={toNumber}
                            onChange={(e) => setToNumber(e.target.value)}
                            placeholder="+919876543210"
                            className="font-mono"
                            data-testid="input-outbound-to-number"
                          />
                          <p className="text-[11px] text-muted-foreground">
                            Include country code (E.164 format, e.g. +91... or +1...)
                          </p>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="outbound-name">Recipient Name (Optional)</Label>
                          <Input
                            id="outbound-name"
                            type="text"
                            value={contactName}
                            onChange={(e) => setContactName(e.target.value)}
                            placeholder="e.g. Rahul"
                          />
                          <p className="text-[11px] text-muted-foreground">
                            Passed to your AI agent for personalized greetings
                          </p>
                        </div>
                      </div>

                      <Button
                        type="submit"
                        size="lg"
                        disabled={dialMutation.isPending || !toNumber.trim()}
                        className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-semibold shadow-md"
                        data-testid="button-start-outbound-call"
                      >
                        {dialMutation.isPending ? (
                          <>
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            Dialing via TryVox SIP...
                          </>
                        ) : (
                          <>
                            <PhoneOutgoing className="h-4 w-4 mr-2" />
                            Start Outbound AI Call
                          </>
                        )}
                      </Button>
                    </form>
                  </TabsContent>

                  <TabsContent value="bulk" className="pt-4 space-y-4">
                    <div className="space-y-2">
                      <Label>Phone Numbers (One per line — optional ", Name")</Label>
                      <Textarea
                        rows={5}
                        value={bulkNumbers}
                        onChange={(e) => setBulkNumbers(e.target.value)}
                        placeholder={"+919876543210, Rahul\n+919812345678, Priya"}
                        className="font-mono text-xs"
                      />
                    </div>
                    <Button
                      type="button"
                      size="lg"
                      onClick={handleBulkDial}
                      disabled={isBulkDialing || !bulkNumbers.trim()}
                      className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-semibold"
                    >
                      {isBulkDialing ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Dispatching Outbound Calls...
                        </>
                      ) : (
                        <>
                          <Users className="h-4 w-4 mr-2" />
                          Start Bulk Outbound AI Calls
                        </>
                      )}
                    </Button>
                  </TabsContent>
                </Tabs>
              </>
            )}
          </CardContent>
        </Card>

        {/* SIP Trunk Registration Status */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">TryVox Trunk Status</CardTitle>
            <CardDescription>Live SIP registration from your VPS</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {sipStatus?.gateways && sipStatus.gateways.length > 0 ? (
              sipStatus.gateways.map((gw) => (
                <div key={gw.id} className="rounded-lg border p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm truncate">{gw.name}</span>
                    <Badge
                      variant={gw.registered || gw.lastStatus === "pending" ? "default" : "secondary"}
                      className={
                        gw.registered || gw.lastStatus === "pending"
                          ? "bg-emerald-600 text-white text-[10px]"
                          : "text-[10px]"
                      }
                    >
                      {gw.registered
                        ? "Registered"
                        : gw.lastStatus === "pending"
                        ? "Ready (SIP Digest)"
                        : gw.lastStatus}
                    </Badge>
                  </div>
                  <p className="text-xs font-mono text-muted-foreground truncate">
                    {gw.username}@{gw.proxy}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">
                Outbound SIP calls authenticate directly per call using your TryVox username & password.
              </p>
            )}

            <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
              <p className="font-semibold text-foreground">TryVox Trunk Checklist</p>
              <p>• Origination URI: <code className="font-mono text-foreground">sip:call.esego.in:5060</code></p>
              <p>• Auth method: <strong>Username & Password</strong></p>
              <p>• TryVox wallet has sufficient calling balance</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Recent Outbound Call History */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-lg">Recent Outbound Calls</CardTitle>
              <CardDescription>Live duration, status, and transcripts logged automatically</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setLocation("/app/calls")}>
              All Call Logs
              <ArrowRight className="h-4 w-4 ml-1.5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {recentOutboundCalls.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              No outbound calls placed yet. Use the dialer above to start your first AI outbound call.
            </div>
          ) : (
            <div className="space-y-2.5">
              {recentOutboundCalls.map((call: any) => (
                <div
                  key={call.id}
                  onClick={() => setLocation(`/app/calls/${call.id}`)}
                  className="rounded-lg border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-muted/40 cursor-pointer transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-sm">
                        {call.toNumber || call.phoneNumber || "Unknown"}
                      </span>
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {call.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      From {call.fromNumber || "TryVox"} • {call.createdAt ? new Date(call.createdAt).toLocaleString() : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1 font-mono">
                      <Clock className="h-3.5 w-3.5" />
                      {call.duration || 0}s
                    </span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {call.creditsUsed || 0} min
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
