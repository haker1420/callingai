import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Headphones, Mic, PhoneForwarded, PhoneOff, Radio, RefreshCw, ShieldAlert, Volume2 } from "lucide-react";

interface ActiveCallItem {
  callId: string;
  dbCallId?: string;
  direction: string;
  from: string;
  to: string;
  agent?: string;
  audioTier?: string;
  status?: string;
  startedAt?: string;
}

export default function EmbedLiveMonitorPage() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";

  const [calls, setCalls] = useState<ActiveCallItem[]>([]);
  const [supervisorLabel, setSupervisorLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [monitoringId, setMonitoringId] = useState<string | null>(null);
  const [isTakeover, setIsTakeover] = useState(false);
  const [transferInputs, setTransferInputs] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micProcRef = useRef<ScriptProcessorNode | null>(null);

  const stopMonitor = useCallback(() => {
    try { wsRef.current?.close(); } catch {}
    wsRef.current = null;
    try { micProcRef.current?.disconnect(); } catch {}
    micProcRef.current = null;
    try { micStreamRef.current?.getTracks().forEach((t) => t.stop()); } catch {}
    micStreamRef.current = null;
    try { audioCtxRef.current?.close(); } catch {}
    audioCtxRef.current = null;
    setMonitoringId(null);
    setIsTakeover(false);
  }, []);

  const fetchActive = useCallback(async () => {
    if (!token) {
      setError("Missing embed token. Generate one via POST /v1/live-monitor/embed-token.");
      return;
    }
    try {
      const res = await fetch(`/api/embed/live-calls?token=${encodeURIComponent(token)}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Invalid or expired embed token.");
        return;
      }
      setError(null);
      setCalls(json.calls || []);
      if (json.supervisorLabel) setSupervisorLabel(json.supervisorLabel);
    } catch {
      setError("Unable to reach CallingAI live monitor.");
    }
  }, [token]);

  useEffect(() => {
    fetchActive();
    const id = setInterval(fetchActive, 3000);
    return () => {
      clearInterval(id);
      stopMonitor();
    };
  }, [fetchActive, stopMonitor]);

  const startListen = async (callId: string) => {
    stopMonitor();
    try {
      const res = await fetch(`/api/embed/live-calls/${encodeURIComponent(callId)}/token?token=${encodeURIComponent(token)}`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not start listen-in");

      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 8000 });
      audioCtxRef.current = ctx;
      nextPlayTimeRef.current = ctx.currentTime;

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/monitor?token=${encodeURIComponent(json.wsToken)}`);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        setMonitoringId(callId);
        setStatusMsg("Silent Listen-In active — audio streaming live.");
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") return;
        if (!audioCtxRef.current) return;
        const int16 = new Int16Array(ev.data);
        const f32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) f32[i] = int16[i] / 32768;
        const buf = audioCtxRef.current.createBuffer(1, f32.length, 8000);
        buf.getChannelData(0).set(f32);
        const src = audioCtxRef.current.createBufferSource();
        src.buffer = buf;
        src.connect(audioCtxRef.current.destination);
        const now = audioCtxRef.current.currentTime;
        const startAt = Math.max(now, nextPlayTimeRef.current);
        src.start(startAt);
        nextPlayTimeRef.current = startAt + buf.duration;
      };
      ws.onclose = () => {
        setMonitoringId(null);
        setIsTakeover(false);
      };
    } catch (err: any) {
      setStatusMsg(err?.message || "Listen-in failed");
    }
  };

  const triggerTakeover = async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const ctx = audioCtxRef.current || new AudioContext({ sampleRate: 8000 });
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(1024, 1, 1);
      micProcRef.current = proc;
      proc.onaudioprocess = (e) => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        const input = e.inputBuffer.getChannelData(0);
        const pcm = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
          const s = Math.max(-1, Math.min(1, input[i]));
          pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        wsRef.current.send(pcm.buffer);
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      wsRef.current.send(JSON.stringify({ type: "takeover" }));
      setIsTakeover(true);
      setStatusMsg("Human Takeover LIVE — AI muted, your microphone is connected to caller.");
    } catch (err: any) {
      setStatusMsg(err?.message || "Microphone permission required for Takeover.");
    }
  };

  const handleTransfer = async (callId: string) => {
    const num = (transferInputs[callId] || "").trim();
    if (!num) return;
    try {
      const res = await fetch(`/api/embed/live-calls/${encodeURIComponent(callId)}/transfer?token=${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transferNumber: num }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Transfer failed");
      setStatusMsg(`Transferred call to ${num}`);
    } catch (err: any) {
      setStatusMsg(err?.message || "Transfer failed");
    }
  };

  const handleHangup = async (callId: string) => {
    try {
      await fetch(`/api/embed/live-calls/${encodeURIComponent(callId)}/hangup?token=${encodeURIComponent(token)}`, {
        method: "POST",
      });
      if (monitoringId === callId) stopMonitor();
      fetchActive();
    } catch {}
  };

  return (
    <div className="min-h-screen bg-background text-foreground p-4 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap border-b pb-3">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-600 to-emerald-600 flex items-center justify-center text-white">
            <Radio className="h-4 w-4 animate-pulse" />
          </div>
          <div>
            <h1 className="text-base font-bold leading-tight">Live Call Monitor &amp; Human Takeover</h1>
            <p className="text-xs text-muted-foreground">
              {supervisorLabel ? `Supervisor: ${supervisorLabel} • ` : ""}
              {calls.length} active call{calls.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={fetchActive}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
        </Button>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
          {statusMsg}
        </div>
      )}

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="p-6 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-destructive mx-auto" />
            <p className="text-sm font-semibold">{error}</p>
          </CardContent>
        </Card>
      ) : calls.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            No active live calls right now. Active AI &amp; Human calls appear here automatically.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {calls.map((c) => {
            const isMon = monitoringId === c.callId;
            return (
              <Card key={c.callId} className={isMon ? "border-emerald-500 ring-1 ring-emerald-500/30" : ""}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <CardTitle className="text-sm font-mono">
                        {c.from} → {c.to}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Agent: <strong>{c.agent || "AI Agent"}</strong> • {c.direction.toUpperCase()} • {c.audioTier || "standard"}
                      </CardDescription>
                    </div>
                    <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30">
                      {c.status || "in-progress"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    {!isMon ? (
                      <Button size="sm" variant="outline" onClick={() => startListen(c.callId)}>
                        <Headphones className="h-3.5 w-3.5 mr-1.5" /> Silent Listen-In
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={stopMonitor}>
                          <Volume2 className="h-3.5 w-3.5 mr-1.5 text-emerald-500" /> Stop Listening
                        </Button>
                        {!isTakeover && (
                          <Button size="sm" className="bg-amber-600 hover:bg-amber-700 text-white" onClick={triggerTakeover}>
                            <Mic className="h-3.5 w-3.5 mr-1.5" /> Take Over Call (Human)
                          </Button>
                        )}
                      </>
                    )}
                    <Button size="sm" variant="destructive" onClick={() => handleHangup(c.callId)}>
                      <PhoneOff className="h-3.5 w-3.5 mr-1.5" /> Hangup
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      className="h-8 text-xs max-w-xs"
                      placeholder="Transfer to human (+919876543210)"
                      value={transferInputs[c.callId] || ""}
                      onChange={(e) => setTransferInputs((p) => ({ ...p, [c.callId]: e.target.value }))}
                    />
                    <Button size="sm" variant="secondary" className="h-8 text-xs" onClick={() => handleTransfer(c.callId)}>
                      <PhoneForwarded className="h-3.5 w-3.5 mr-1" /> Warm Transfer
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
