import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  Radio,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  UserCheck,
  Volume2,
  Loader2,
  PhoneIncoming,
  PhoneOutgoing,
  Bot,
  RefreshCw,
  Square,
} from "lucide-react";

interface LiveCall {
  callId: string;
  dbCallId: string | null;
  direction: "inbound" | "outbound";
  from: string;
  to: string;
  contactName: string | null;
  agent: string;
  voice: string | null;
  audioTier: string;
  isHumanDialer: boolean;
  humanTakenOver: boolean;
  monitorCount: number;
  status: string;
  startedAt: string;
  answeredAt: string | null;
  recentTranscript: string[];
}

function downsampleTo8kInt16(float32: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 8000) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return out;
  }
  const ratio = inputSampleRate / 8000;
  const outLength = Math.floor(float32.length / ratio);
  const out = new Int16Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32.length; i++) {
      accum += float32[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] = clamped < 0 ? clamped * 32768 : clamped * 32767;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

function formatElapsed(iso?: string | null) {
  if (!iso) return "0:00";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function LiveMonitorPage() {
  const { toast } = useToast();
  const [tick, setTick] = useState(0);

  // Active monitoring session state
  const [monitoringCallId, setMonitoringCallId] = useState<string | null>(null);
  const [mode, setMode] = useState<"idle" | "listening" | "takeover">("idle");
  const [muted, setMuted] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mutedRef = useRef(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // 1s ticker for live call duration timers
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const { data, isLoading, refetch } = useQuery<{ calls: LiveCall[] }>({
    queryKey: ["/api/live-calls"],
    refetchInterval: 2500,
  });

  const stopSession = useCallback(() => {
    if (processorRef.current) {
      try { processorRef.current.disconnect(); } catch {}
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
      wsRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    setMonitoringCallId(null);
    setMode("idle");
    setMuted(false);
  }, []);

  useEffect(() => {
    return () => stopSession();
  }, [stopSession]);

  const playPcm8k = useCallback((arrayBuf: ArrayBuffer) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const int16 = new Int16Array(arrayBuf);
    if (int16.length === 0) return;
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }
    const audioBuf = ctx.createBuffer(1, float32.length, 8000);
    audioBuf.copyToChannel(float32, 0);
    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    if (nextPlayTimeRef.current < now || nextPlayTimeRef.current > now + 0.35) {
      nextPlayTimeRef.current = now + 0.02;
    }
    src.start(nextPlayTimeRef.current);
    nextPlayTimeRef.current += audioBuf.duration;
  }, []);

  const attachMicForTakeover = useCallback(async (ws: WebSocket, audioCtx: AudioContext) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    mediaStreamRef.current = stream;
    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(2048, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (ev) => {
      if (ws.readyState !== WebSocket.OPEN || mutedRef.current) return;
      const input = ev.inputBuffer.getChannelData(0);
      const pcm8k = downsampleTo8kInt16(input, audioCtx.sampleRate);
      ws.send(pcm8k.buffer);
    };

    source.connect(processor);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }, []);

  const startMonitor = async (call: LiveCall, wantTakeover: boolean) => {
    stopSession();
    setConnectingId(call.callId);
    try {
      const res = await apiRequest("POST", `/api/live-calls/${encodeURIComponent(call.callId)}/token`);
      const data = await res.json();
      if (!res.ok || !data.wsToken) {
        throw new Error(data.error || "Could not connect to live call");
      }

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      nextPlayTimeRef.current = 0;

      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/monitor?token=${encodeURIComponent(data.wsToken)}`);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = async () => {
        setMonitoringCallId(call.callId);
        setConnectingId(null);
        if (wantTakeover) {
          try {
            await attachMicForTakeover(ws, audioCtx);
            ws.send(JSON.stringify({ type: "takeover" }));
            setMode("takeover");
            toast({
              title: "Human Takeover Active",
              description: "AI has been muted. You are now speaking live with the customer.",
            });
          } catch (micErr: any) {
            setMode("listening");
            toast({
              title: "Microphone access required for takeover",
              description: micErr?.message || "Switched to Silent Listen-In mode instead.",
              variant: "destructive",
            });
          }
        } else {
          setMode("listening");
          toast({
            title: "Silent Listen-In Active",
            description: "You are listening live. Neither the AI nor the caller can hear you.",
          });
        }
      };

      ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          playPcm8k(ev.data);
          return;
        }
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "status" && msg.status === "ended") {
            toast({ title: "Call Ended", description: "The live call has disconnected." });
            stopSession();
            refetch();
          }
        } catch {}
      };

      ws.onclose = () => {
        stopSession();
      };
    } catch (err: any) {
      setConnectingId(null);
      stopSession();
      toast({
        title: "Live Monitor failed",
        description: err?.message || "Could not attach to live call.",
        variant: "destructive",
      });
    }
  };

  const upgradeToTakeover = async () => {
    const ws = wsRef.current;
    const audioCtx = audioCtxRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !audioCtx) return;
    try {
      await attachMicForTakeover(ws, audioCtx);
      ws.send(JSON.stringify({ type: "takeover" }));
      setMode("takeover");
      toast({
        title: "Human Takeover Active",
        description: "AI disconnected. You are now speaking directly with the customer.",
      });
    } catch (err: any) {
      toast({
        title: "Microphone permission denied",
        description: err?.message || "Please allow microphone access in your browser.",
        variant: "destructive",
      });
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "mute", muted: next }));
    }
  };

  const handleHangup = async (callId: string) => {
    try {
      await apiRequest("POST", `/api/live-calls/${encodeURIComponent(callId)}/hangup`);
      toast({ title: "Call Ended" });
      if (monitoringCallId === callId) stopSession();
      refetch();
    } catch (err: any) {
      toast({
        title: "Hangup failed",
        description: err?.message || "Could not end call.",
        variant: "destructive",
      });
    }
  };

  const activeCalls = data?.calls || [];
  void tick;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Radio className="h-6 w-6 text-rose-500 animate-pulse" />
            Live Call Monitor &amp; Human Takeover
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Monitor active AI &amp; Human calls in real time, silently listen in, or click Take Over to speak directly with the customer.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 px-3 py-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500 mr-2 animate-pulse" />
            {activeCalls.length} Active {activeCalls.length === 1 ? "Call" : "Calls"}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Active Supervisor Bar when listening or taken over */}
      {monitoringCallId && (
        <Card className={`border-2 ${mode === "takeover" ? "border-amber-500/60 bg-amber-500/5" : "border-indigo-500/60 bg-indigo-500/5"}`}>
          <CardContent className="py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className={`h-10 w-10 rounded-full flex items-center justify-center ${mode === "takeover" ? "bg-amber-500/20 text-amber-500" : "bg-indigo-500/20 text-indigo-500"}`}>
                {mode === "takeover" ? <Mic className="h-5 w-5" /> : <Volume2 className="h-5 w-5 animate-pulse" />}
              </div>
              <div>
                <div className="font-semibold text-sm flex items-center gap-2">
                  {mode === "takeover" ? "Live Human Takeover (Speaking to Customer)" : "Silent Listen-In Active"}
                  <Badge variant="outline" className="text-[11px] font-mono">
                    {monitoringCallId.slice(0, 14)}...
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {mode === "takeover"
                    ? "The AI has been muted. Your browser microphone is streaming directly to the customer."
                    : "You are hearing both sides silently. Click Take Over Call to jump in and speak."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {mode === "listening" && (
                <Button
                  size="sm"
                  onClick={upgradeToTakeover}
                  className="bg-amber-600 hover:bg-amber-700 text-white"
                >
                  <UserCheck className="h-4 w-4 mr-1.5" />
                  Take Over Call
                </Button>
              )}
              {mode === "takeover" && (
                <Button size="sm" variant={muted ? "destructive" : "outline"} onClick={toggleMute}>
                  {muted ? <MicOff className="h-4 w-4 mr-1.5" /> : <Mic className="h-4 w-4 mr-1.5" />}
                  {muted ? "Unmute" : "Mute Mic"}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={stopSession}>
                <Square className="h-3.5 w-3.5 mr-1.5" />
                {mode === "takeover" ? "Disconnect" : "Stop Listening"}
              </Button>
              <Button size="sm" variant="destructive" onClick={() => handleHangup(monitoringCallId)}>
                <PhoneOff className="h-4 w-4 mr-1.5" />
                End Call
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active Calls List */}
      {isLoading ? (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
        </div>
      ) : activeCalls.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-14 text-center space-y-3">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-muted flex items-center justify-center">
              <Headphones className="h-7 w-7 text-muted-foreground" />
            </div>
            <h2 className="text-lg font-semibold">No Active Calls Right Now</h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              As soon as any Inbound AI Call, Outbound AI Campaign, API Auto-Call, or Human Dialer call is active, it appears here automatically every 2 seconds for Silent Listen-In or 1-Click Human Takeover.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {activeCalls.map((call) => {
            const isThisMonitored = monitoringCallId === call.callId;
            const customerNum = call.direction === "outbound" ? call.to : call.from;
            return (
              <Card key={call.callId} className={isThisMonitored ? "ring-2 ring-indigo-500/60" : ""}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                        {call.direction === "inbound" ? (
                          <PhoneIncoming className="h-4 w-4 text-indigo-500" />
                        ) : (
                          <PhoneOutgoing className="h-4 w-4 text-emerald-500" />
                        )}
                        <span className="font-mono">{customerNum}</span>
                        {call.contactName && (
                          <span className="text-sm font-normal text-muted-foreground">({call.contactName})</span>
                        )}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-2 flex-wrap text-xs">
                        <span className="inline-flex items-center gap-1">
                          <Bot className="h-3.5 w-3.5" />
                          {call.agent}
                        </span>
                        <span>•</span>
                        <span className="capitalize">{call.audioTier}</span>
                        <span>•</span>
                        <span className="font-mono font-semibold text-foreground">
                          {formatElapsed(call.answeredAt || call.startedAt)}
                        </span>
                      </CardDescription>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {call.humanTakenOver ? (
                        <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/30">Human Active</Badge>
                      ) : (
                        <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30 capitalize">
                          {call.status}
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {/* Live Transcript Preview */}
                  {call.recentTranscript && call.recentTranscript.length > 0 && (
                    <div className="rounded-lg bg-muted/40 border p-3 space-y-1 max-h-32 overflow-y-auto text-xs">
                      {call.recentTranscript.map((line, idx) => (
                        <div key={idx} className="text-muted-foreground leading-snug">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant={isThisMonitored && mode === "listening" ? "secondary" : "outline"}
                      disabled={connectingId === call.callId || (isThisMonitored && mode === "listening")}
                      onClick={() => startMonitor(call, false)}
                    >
                      {connectingId === call.callId ? (
                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      ) : (
                        <Headphones className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      {isThisMonitored && mode === "listening" ? "Listening..." : "Silent Listen-In"}
                    </Button>

                    {!call.isHumanDialer && !call.humanTakenOver && (
                      <Button
                        size="sm"
                        disabled={connectingId === call.callId}
                        onClick={() => startMonitor(call, true)}
                        className="bg-amber-600 hover:bg-amber-700 text-white"
                      >
                        <UserCheck className="h-3.5 w-3.5 mr-1.5" />
                        Take Over Call
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive/10 ml-auto"
                      onClick={() => handleHangup(call.callId)}
                    >
                      <PhoneOff className="h-3.5 w-3.5 mr-1" />
                      End
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
