import { useState, useRef, useEffect, useCallback } from "react";
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Pause,
  Play,
  ArrowRightLeft,
  Grid3X3,
  Delete,
  Coins,
  Volume2,
  User,
  Loader2,
  PhoneOutgoing,
  PhoneForwarded,
  Signal,
  ShieldCheck,
  Check,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface HumanAgent {
  id: string;
  name: string;
  phoneNumber: string;
  role: string;
}

interface EmbedConfig {
  credits: number;
  role: string;
  ratePerMinute: number;
  phoneNumbers: Array<{ id: string; phoneNumber: string; label: string }>;
  humanAgents: HumanAgent[];
  defaultPhoneNumberId?: string;
  defaultTo?: string | null;
  contactName?: string | null;
  agentLabel?: string | null;
  expiresAt?: string;
}

type CallState = "idle" | "dialing" | "ringing" | "in-progress" | "transferred";

const KEYPAD_KEYS = [
  { digit: "1", letters: "" },
  { digit: "2", letters: "ABC" },
  { digit: "3", letters: "DEF" },
  { digit: "4", letters: "GHI" },
  { digit: "5", letters: "JKL" },
  { digit: "6", letters: "MNO" },
  { digit: "7", letters: "PQRS" },
  { digit: "8", letters: "TUV" },
  { digit: "9", letters: "WXYZ" },
  { digit: "*", letters: "" },
  { digit: "0", letters: "+" },
  { digit: "#", letters: "" },
];

const DTMF_FREQS: Record<string, [number, number]> = {
  "1": [697, 1209],
  "2": [697, 1336],
  "3": [697, 1477],
  "4": [770, 1209],
  "5": [770, 1336],
  "6": [770, 1477],
  "7": [852, 1209],
  "8": [852, 1336],
  "9": [852, 1477],
  "*": [941, 1209],
  "0": [941, 1336],
  "#": [941, 1477],
};

function playDtmfTone(digit: string) {
  try {
    const pair = DTMF_FREQS[digit];
    if (!pair) return;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc1.frequency.value = pair[0];
    osc2.frequency.value = pair[1];
    gain.gain.value = 0.05;
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);
    osc1.start();
    osc2.start();
    setTimeout(() => {
      try {
        osc1.stop();
        osc2.stop();
        ctx.close();
      } catch {}
    }, 100);
  } catch {}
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

function getInitials(label: string) {
  const clean = label.trim();
  if (!clean) return "#";
  if (/^[+\d\s-]+$/.test(clean)) return clean.slice(-2);
  const parts = clean.split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || clean[0].toUpperCase();
}

function notifyParent(event: string, payload: Record<string, any> = {}) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ source: "callingai-dialer", event, ...payload }, "*");
    }
  } catch {}
}

export default function EmbedDialerPage() {
  const urlParams = new URLSearchParams(window.location.search);
  const embedToken = urlParams.get("token") || "";
  const initialTo = urlParams.get("to") || "";
  const initialName = urlParams.get("name") || "";

  const [config, setConfig] = useState<EmbedConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);

  const [phoneInput, setPhoneInput] = useState(initialTo || "+91");
  const [contactName, setContactName] = useState(initialName || "");
  const [selectedPhoneId, setSelectedPhoneId] = useState<string>("");

  const [callState, setCallState] = useState<CallState>("idle");
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [activeTo, setActiveTo] = useState("");
  const [transferredTo, setTransferredTo] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [showInCallKeypad, setShowInCallKeypad] = useState(false);
  const [dtmfEntered, setDtmfEntered] = useState("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState("+91");
  const [selectedTransferAgentId, setSelectedTransferAgentId] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  const [micLevel, setMicLevel] = useState(0);
  const [remoteLevel, setRemoteLevel] = useState(0);
  const [startingCall, setStartingCall] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const mutedRef = useRef(false);
  const onHoldRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadConfig = useCallback(async () => {
    if (!embedToken) {
      setConfigError("Missing dialer session token. Generate one via POST /api/v1/dialer/token.");
      setLoadingConfig(false);
      return;
    }
    try {
      const res = await fetch(`/api/embed/dialer/config?token=${encodeURIComponent(embedToken)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Invalid or expired dialer token");
      }
      setConfig(data);
      setConfigError(null);
      if (data.defaultPhoneNumberId) {
        setSelectedPhoneId(data.defaultPhoneNumberId);
      } else if (data.phoneNumbers?.[0]?.id) {
        setSelectedPhoneId(data.phoneNumbers[0].id);
      }
      if (!initialTo && data.defaultTo) setPhoneInput(data.defaultTo);
      if (!initialName && data.contactName) setContactName(data.contactName);
      notifyParent("ready", { credits: data.credits, ratePerMinute: data.ratePerMinute });
    } catch (err: any) {
      setConfigError(err?.message || "Failed to load dialer configuration");
    } finally {
      setLoadingConfig(false);
    }
  }, [embedToken, initialTo, initialName]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { onHoldRef.current = onHold; }, [onHold]);

  const stopAudioAndSocket = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (processorRef.current) { try { processorRef.current.disconnect(); } catch {} processorRef.current = null; }
    if (mediaStreamRef.current) { mediaStreamRef.current.getTracks().forEach((t) => { try { t.stop(); } catch {} }); mediaStreamRef.current = null; }
    if (audioCtxRef.current) { try { audioCtxRef.current.close(); } catch {} audioCtxRef.current = null; }
    if (wsRef.current) { try { wsRef.current.close(); } catch {} wsRef.current = null; }
    nextPlayTimeRef.current = 0;
    setMicLevel(0);
    setRemoteLevel(0);
  }, []);

  useEffect(() => () => stopAudioAndSocket(), [stopAudioAndSocket]);

  const startCallTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    const startTs = Date.now();
    setElapsedSec(0);
    timerRef.current = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTs) / 1000));
    }, 1000);
  }, []);

  const playRemotePcm8k = useCallback((arrayBuf: ArrayBuffer) => {
    const ctx = audioCtxRef.current;
    if (!ctx || onHoldRef.current) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const int16 = new Int16Array(arrayBuf);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    let sumSq = 0;
    for (let i = 0; i < int16.length; i++) {
      const f = int16[i] / 32768;
      float32[i] = f;
      sumSq += f * f;
    }
    setRemoteLevel(Math.min(100, Math.round(Math.sqrt(sumSq / int16.length) * 350)));

    const audioBuffer = ctx.createBuffer(1, float32.length, 8000);
    audioBuffer.copyToChannel(float32, 0);
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    if (nextPlayTimeRef.current < now || nextPlayTimeRef.current > now + 0.35) {
      nextPlayTimeRef.current = now + 0.04;
    }
    src.start(nextPlayTimeRef.current);
    nextPlayTimeRef.current += audioBuffer.duration;
  }, []);

  const startCall = useCallback(async (overrideTo?: string, overrideName?: string) => {
    const target = (overrideTo ?? phoneInput).trim().replace(/[^\d+]/g, "");
    const nameToUse = (overrideName ?? contactName).trim();
    if (!target || target.replace(/\D/g, "").length < 7) {
      setStatusNotice("Enter a valid phone number (e.g. +919876543210).");
      return;
    }
    setStatusNotice(null);
    setStartingCall(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      mediaStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      nextPlayTimeRef.current = 0;

      const res = await fetch("/api/embed/dialer/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: embedToken,
          toNumber: target,
          phoneNumberId: selectedPhoneId || config?.phoneNumbers?.[0]?.id || null,
          contactName: nameToUse || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to place call");

      setActiveCallId(data.callId);
      setActiveTo(data.to || target);
      setTransferredTo("");
      setMuted(false);
      setOnHold(false);
      setShowInCallKeypad(false);
      setDtmfEntered("");
      setElapsedSec(0);
      setCallState("dialing");
      notifyParent("call.started", { callId: data.callId, dbCallId: data.dbCallId, to: data.to, from: data.from });

      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/dialer?token=${encodeURIComponent(data.wsToken)}`);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const input = ev.inputBuffer.getChannelData(0);
          if (mutedRef.current || onHoldRef.current) {
            setMicLevel(0);
            return;
          }
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
          setMicLevel(Math.min(100, Math.round(Math.sqrt(sumSq / input.length) * 420)));
          ws.send(downsampleTo8kInt16(input, audioCtx.sampleRate).buffer);
        };

        source.connect(processor);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      };

      ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          playRemotePcm8k(ev.data);
          return;
        }
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "status") {
            if (msg.status === "ringing") {
              setCallState("ringing");
              notifyParent("call.ringing", { callId: data.callId, to: data.to });
            } else if (msg.status === "in-progress") {
              setCallState("in-progress");
              startCallTimer();
              notifyParent("call.connected", { callId: data.callId, to: data.to });
            } else if (msg.status === "transferred") {
              setTransferredTo(msg.transferredTo || transferTarget);
              setCallState("transferred");
              stopAudioAndSocket();
              notifyParent("call.transferred", { callId: data.callId, transferredTo: msg.transferredTo });
              setTimeout(() => {
                setCallState("idle");
                setActiveCallId(null);
                loadConfig();
              }, 3000);
            } else if (msg.status === "ended") {
              stopAudioAndSocket();
              setCallState("idle");
              setActiveCallId(null);
              notifyParent("call.ended", { callId: data.callId, reason: msg.reason, finalStatus: msg.finalStatus });
              loadConfig();
            }
          } else if (msg.type === "error") {
            setStatusNotice(msg.message || "Call error");
          }
        } catch {}
      };

      ws.onclose = () => {
        setCallState((prev) => (prev === "transferred" ? prev : "idle"));
        setActiveCallId(null);
        stopAudioAndSocket();
        setTimeout(() => loadConfig(), 800);
      };
    } catch (err: any) {
      stopAudioAndSocket();
      setCallState("idle");
      setActiveCallId(null);
      setStatusNotice(
        err?.name === "NotAllowedError"
          ? "Allow microphone access in your browser / iframe (allow='microphone')."
          : err?.message || "Could not place call"
      );
    } finally {
      setStartingCall(false);
    }
  }, [phoneInput, contactName, embedToken, selectedPhoneId, config, playRemotePcm8k, startCallTimer, stopAudioAndSocket, loadConfig, transferTarget]);

  // Listen for host admin panel postMessage commands (e.g. click-to-dial from parent CRM!)
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || msg.source !== "callingai-host") return;
      if (msg.action === "dial" && msg.to && callState === "idle") {
        setPhoneInput(String(msg.to));
        if (msg.name) setContactName(String(msg.name));
        startCall(String(msg.to), msg.name ? String(msg.name) : undefined);
      } else if (msg.action === "prefill" && msg.to && callState === "idle") {
        setPhoneInput(String(msg.to));
        if (msg.name) setContactName(String(msg.name));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [callState, startCall]);

  const handleHangup = async () => {
    const cid = activeCallId;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try { wsRef.current.send(JSON.stringify({ type: "hangup" })); } catch {}
    }
    stopAudioAndSocket();
    setCallState("idle");
    setActiveCallId(null);
    if (cid) {
      fetch("/api/embed/dialer/hangup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: embedToken, callId: cid }),
      }).catch(() => {});
    }
    setTimeout(() => loadConfig(), 800);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "mute", muted: next }));
    }
  };

  const toggleHold = () => {
    const next = !onHold;
    setOnHold(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "hold", onHold: next }));
    }
  };

  const handleKeyPress = (digit: string) => {
    playDtmfTone(digit);
    if (callState === "in-progress") {
      setDtmfEntered((prev) => prev + digit);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "dtmf", digit }));
      }
    } else if (callState === "idle") {
      setPhoneInput((prev) => prev + digit);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget = transferTarget.trim().replace(/[^\d+]/g, "");
    if (!cleanTarget || cleanTarget.replace(/\D/g, "").length < 7 || !activeCallId) return;
    setTransferring(true);
    try {
      const res = await fetch("/api/embed/dialer/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: embedToken, callId: activeCallId, targetNumber: cleanTarget }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Transfer failed");
      setTransferModalOpen(false);
    } catch (err: any) {
      setStatusNotice(err?.message || "Transfer failed");
    } finally {
      setTransferring(false);
    }
  };

  const formatTimer = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  const isCallActive = callState === "dialing" || callState === "ringing" || callState === "in-progress";
  const activeLevel = Math.max(micLevel, remoteLevel);
  const eqBars = [0.45, 0.75, 1.0, 0.65, 0.9, 0.55, 0.85, 0.7, 0.95, 0.5];
  const humanAgents = config?.humanAgents || [];

  if (loadingConfig) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
          <span className="text-xs text-slate-400">Initializing CallingAI Dialer...</span>
        </div>
      </div>
    );
  }

  if (configError) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-5">
        <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-rose-500/30 p-6 text-center space-y-3">
          <div className="mx-auto h-12 w-12 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h2 className="font-bold text-base">Dialer Session Unavailable</h2>
          <p className="text-xs text-slate-400 leading-relaxed">{configError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-2">
      <div className="w-full max-w-[380px] relative rounded-[26px] bg-gradient-to-b from-slate-900 via-[#10182b] to-slate-950 border border-slate-800 shadow-2xl overflow-hidden">
        {/* Top Bar */}
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between text-[11px] border-b border-white/[0.07]">
          <div className="flex items-center gap-1.5">
            <Signal className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-semibold text-slate-200">
              {config?.agentLabel || "CallingAI Dialer"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 text-amber-300 px-2 py-0.5 font-mono font-bold">
              <Coins className="h-3 w-3" />
              {config?.role === "admin" ? "∞" : Number(config?.credits ?? 0).toLocaleString()} cr
            </span>
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
          </div>
        </div>

        <div className="px-4 py-3.5">
          {statusNotice && (
            <div className="mb-3 rounded-xl bg-rose-500/15 border border-rose-500/30 px-3 py-2 text-xs text-rose-200 text-center">
              {statusNotice}
            </div>
          )}

          {callState === "idle" && (
            <div className="space-y-3">
              {/* Caller ID Picker */}
              {(config?.phoneNumbers?.length || 0) > 1 && (
                <Select value={selectedPhoneId} onValueChange={setSelectedPhoneId}>
                  <SelectTrigger className="h-8 rounded-full bg-white/[0.05] border-white/10 text-xs font-mono text-slate-200">
                    <SelectValue placeholder="Caller ID" />
                  </SelectTrigger>
                  <SelectContent>
                    {config!.phoneNumbers.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="font-mono text-xs">
                        {p.phoneNumber}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              {/* Number Display */}
              <div className="space-y-2">
                <div className="flex items-center rounded-2xl bg-white/[0.05] border border-white/15 focus-within:border-emerald-400/60 px-3 py-2">
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value.replace(/[^\d+\s-]/g, ""))}
                    onKeyDown={(e) => { if (e.key === "Enter" && !startingCall) startCall(); }}
                    placeholder="+91 98765 43210"
                    className="w-full bg-transparent text-2xl font-bold font-mono tracking-wider text-center text-white placeholder:text-slate-600 focus:outline-none"
                  />
                  {phoneInput.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPhoneInput((prev) => prev.slice(0, -1))}
                      onDoubleClick={() => setPhoneInput("")}
                      className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10"
                    >
                      <Delete className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="relative">
                  <User className="h-3.5 w-3.5 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Customer name (optional)"
                    className="w-full rounded-full bg-white/[0.04] border border-white/[0.08] pl-9 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Keypad */}
              <div className="grid grid-cols-3 gap-2">
                {KEYPAD_KEYS.map(({ digit, letters }) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => handleKeyPress(digit)}
                    className="h-[52px] w-full rounded-2xl bg-white/[0.07] hover:bg-white/[0.15] border border-white/[0.1] active:scale-95 transition-all flex flex-col items-center justify-center"
                  >
                    <span className="text-xl font-semibold text-white leading-none">{digit}</span>
                    {letters && (
                      <span className="text-[9px] font-semibold tracking-[0.16em] text-slate-400 mt-0.5">
                        {letters}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Call Button */}
              <button
                type="button"
                onClick={() => startCall()}
                disabled={startingCall || !phoneInput.trim()}
                className="w-full h-12 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(16,185,129,0.4)] active:scale-[0.98] transition-all"
              >
                {startingCall ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4 fill-current" />}
                <span>{startingCall ? "Connecting..." : "Call Now (1 cr/min)"}</span>
              </button>
            </div>
          )}

          {isCallActive && (
            <div className="space-y-4 text-center py-3">
              <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
                <div className={`absolute inset-0 rounded-full animate-ping opacity-20 ${callState === "in-progress" ? (onHold ? "bg-amber-400" : "bg-emerald-400") : "bg-sky-400"}`} />
                <div className={`relative h-16 w-16 rounded-full flex items-center justify-center text-xl font-bold shadow-xl ${callState === "in-progress" ? (onHold ? "bg-amber-500" : "bg-emerald-500") : "bg-sky-500"}`}>
                  {contactName ? getInitials(contactName) : <PhoneOutgoing className="h-7 w-7 text-white" />}
                </div>
              </div>

              <div>
                <h2 className="text-xl font-bold text-white">{contactName || activeTo}</h2>
                {contactName && <p className="text-xs font-mono text-slate-400">{activeTo}</p>}
                <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-xs font-semibold text-emerald-300">
                  {callState === "dialing" && "Dialing..."}
                  {callState === "ringing" && "Ringing..."}
                  {callState === "in-progress" && (onHold ? "On Hold" : formatTimer(elapsedSec))}
                </div>
              </div>

              {callState === "in-progress" && (
                <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] px-4 py-2.5">
                  <div className="h-7 flex items-center justify-center gap-1.5">
                    {eqBars.map((mult, idx) => (
                      <div
                        key={idx}
                        className={`w-1.5 rounded-full transition-all duration-100 ${onHold ? "bg-amber-400/50" : remoteLevel > micLevel ? "bg-indigo-400" : "bg-emerald-400"}`}
                        style={{ height: `${onHold ? 14 : Math.max(16, Math.min(100, Math.round(activeLevel * mult + 16)))}%` }}
                      />
                    ))}
                  </div>
                </div>
              )}

              {showInCallKeypad && callState === "in-progress" && (
                <div className="space-y-1.5">
                  {dtmfEntered && <div className="text-xs font-mono text-emerald-300">{dtmfEntered}</div>}
                  <div className="grid grid-cols-3 gap-1.5">
                    {KEYPAD_KEYS.map(({ digit }) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => handleKeyPress(digit)}
                        className="h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] font-bold text-sm"
                      >
                        {digit}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  disabled={callState !== "in-progress"}
                  className={`flex flex-col items-center gap-1 py-2.5 rounded-2xl border text-[11px] disabled:opacity-40 ${muted ? "bg-amber-500 text-slate-950 border-amber-400 font-semibold" : "bg-white/[0.08] border-white/15"}`}
                >
                  {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {muted ? "Unmute" : "Mute"}
                </button>
                <button
                  type="button"
                  onClick={toggleHold}
                  disabled={callState !== "in-progress"}
                  className={`flex flex-col items-center gap-1 py-2.5 rounded-2xl border text-[11px] disabled:opacity-40 ${onHold ? "bg-amber-500 text-slate-950 border-amber-400 font-semibold" : "bg-white/[0.08] border-white/15"}`}
                >
                  {onHold ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  {onHold ? "Resume" : "Hold"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowInCallKeypad((v) => !v)}
                  disabled={callState !== "in-progress"}
                  className={`flex flex-col items-center gap-1 py-2.5 rounded-2xl border text-[11px] disabled:opacity-40 ${showInCallKeypad ? "bg-indigo-500 border-indigo-400" : "bg-white/[0.08] border-white/15"}`}
                >
                  <Grid3X3 className="h-4 w-4" />
                  Keypad
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedTransferAgentId(null); setTransferModalOpen(true); }}
                  disabled={callState !== "in-progress"}
                  className="flex flex-col items-center gap-1 py-2.5 rounded-2xl border bg-purple-500/20 border-purple-400/35 text-purple-200 text-[11px] disabled:opacity-40"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  Transfer
                </button>
              </div>

              <button
                type="button"
                onClick={handleHangup}
                className="w-full h-12 rounded-full bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(225,29,72,0.4)]"
              >
                <PhoneOff className="h-4 w-4" />
                <span>End Call</span>
              </button>
            </div>
          )}

          {callState === "transferred" && (
            <div className="py-12 text-center space-y-3">
              <div className="mx-auto h-14 w-14 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center">
                <PhoneForwarded className="h-7 w-7" />
              </div>
              <h2 className="text-lg font-bold">Call Transferred</h2>
              <p className="text-xs text-slate-300">
                Bridged to <span className="font-mono font-semibold text-purple-300">{transferredTo}</span>
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Transfer Modal */}
      <Dialog open={transferModalOpen} onOpenChange={setTransferModalOpen}>
        <DialogContent className="sm:max-w-[420px] rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="h-5 w-5 text-purple-600" />
              Transfer Call
            </DialogTitle>
            <DialogDescription>Select a saved human agent or enter any phone number.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleTransferSubmit} className="space-y-3">
            {humanAgents.length > 0 && (
              <div className="space-y-1.5 max-h-[160px] overflow-y-auto">
                {humanAgents.map((agent) => {
                  const selected = selectedTransferAgentId === agent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => { setSelectedTransferAgentId(agent.id); setTransferTarget(agent.phoneNumber); }}
                      className={`w-full text-left px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 ${selected ? "border-purple-500 bg-purple-500/10" : "border-border hover:bg-muted/40"}`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{agent.name} <span className="text-[10px] text-purple-600">({agent.role})</span></div>
                        <div className="text-xs font-mono text-muted-foreground">{agent.phoneNumber}</div>
                      </div>
                      {selected && <Check className="h-4 w-4 text-purple-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="embed-transfer-no">Phone Number</Label>
              <Input
                id="embed-transfer-no"
                type="tel"
                required
                value={transferTarget}
                onChange={(e) => { setSelectedTransferAgentId(null); setTransferTarget(e.target.value.replace(/[^\d+\s-]/g, "")); }}
                placeholder="+91 98765 43210"
                className="rounded-xl font-mono"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTransferModalOpen(false)} className="rounded-full">Cancel</Button>
              <Button type="submit" disabled={transferring} className="rounded-full bg-purple-600 hover:bg-purple-700 text-white">
                {transferring ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                Transfer Now
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
