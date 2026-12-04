import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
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
  Clock,
  Volume2,
  User,
  Loader2,
  PhoneOutgoing,
  PhoneForwarded,
  History,
  Search,
  Signal,
  ShieldCheck,
  Headphones,
  ArrowUpRight,
  Users,
  UserPlus,
  Trash2,
  Check,
  Briefcase,
  MessageSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { SendWhatsAppDialog } from "@/components/SendWhatsAppDialog";
import { formatDistanceToNow } from "date-fns";

interface DialerConfig {
  credits: number;
  role: string;
  ratePerMinute: number;
  phoneNumbers: Array<{ id: string; phoneNumber: string; label: string }>;
}

interface RecentCall {
  id: string;
  phoneNumber?: string | null;
  toNumber?: string | null;
  fromNumber?: string | null;
  status: string;
  duration: number | null;
  creditsUsed?: number | null;
  recordingUrl?: string | null;
  createdAt: string;
  metadata?: Record<string, any> | null;
}

interface HumanAgent {
  id: string;
  name: string;
  phoneNumber: string;
  role: string;
  notes?: string;
}

type CallState = "idle" | "dialing" | "ringing" | "in-progress" | "transferred" | "ended";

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

const COUNTRY_PREFIXES = [
  { code: "+91", label: "IN +91" },
  { code: "+1", label: "US +1" },
  { code: "+44", label: "UK +44" },
  { code: "+971", label: "AE +971" },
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

export default function DialerPage() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();

  const [phoneInput, setPhoneInput] = useState("+91");
  const [contactName, setContactName] = useState("");
  const [selectedPhoneId, setSelectedPhoneId] = useState<string>("");

  const [rightTab, setRightTab] = useState<"recent" | "agents">("recent");
  const [historyFilter, setHistoryFilter] = useState<"all" | "human">("all");
  const [historySearch, setHistorySearch] = useState("");

  // Add Human Agent modal state
  const [addAgentModalOpen, setAddAgentModalOpen] = useState(false);
  const [newAgentName, setNewAgentName] = useState("");
  const [newAgentPhone, setNewAgentPhone] = useState("+91");
  const [newAgentRole, setNewAgentRole] = useState("");
  const [savingAgent, setSavingAgent] = useState(false);
  const [deletingAgentId, setDeletingAgentId] = useState<string | null>(null);
  const [waTarget, setWaTarget] = useState<{ phone: string; name?: string; callId?: string } | null>(null);

  // Active call state
  const [callState, setCallState] = useState<CallState>("idle");
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [activeTo, setActiveTo] = useState<string>("");
  const [activeFrom, setActiveFrom] = useState<string>("");
  const [transferredTo, setTransferredTo] = useState<string>("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [showInCallKeypad, setShowInCallKeypad] = useState(false);
  const [dtmfEntered, setDtmfEntered] = useState("");

  // Transfer modal state
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState("+91");
  const [selectedTransferAgentId, setSelectedTransferAgentId] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  const [micLevel, setMicLevel] = useState(0);
  const [remoteLevel, setRemoteLevel] = useState(0);
  const [startingCall, setStartingCall] = useState(false);

  // Quick inline recording playback in Recent Calls
  const [playingRecId, setPlayingRecId] = useState<string | null>(null);
  const [loadingRecId, setLoadingRecId] = useState<string | null>(null);
  const recAudioRef = useRef<HTMLAudioElement | null>(null);

  const handleToggleRecPlay = async (callId: string) => {
    if (playingRecId === callId) {
      if (recAudioRef.current) { recAudioRef.current.pause(); recAudioRef.current = null; }
      setPlayingRecId(null);
      return;
    }
    if (recAudioRef.current) { recAudioRef.current.pause(); recAudioRef.current = null; }
    setLoadingRecId(callId);
    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) headers["Authorization"] = authHeader;
      const res = await fetch(`/api/calls/${callId}/recording`, { headers, credentials: "include" });
      if (!res.ok) throw new Error("Recording not ready yet");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      recAudioRef.current = audio;
      setPlayingRecId(callId);
      audio.onended = () => {
        setPlayingRecId(null);
        recAudioRef.current = null;
        URL.revokeObjectURL(url);
      };
      await audio.play();
    } catch (err: any) {
      toast({ title: "Recording Unavailable", description: err?.message || "Try again in a moment.", variant: "destructive" });
      setPlayingRecId(null);
    } finally {
      setLoadingRecId(null);
    }
  };

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const mutedRef = useRef(false);
  const onHoldRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const { data: dialerConfig, isLoading: configLoading, refetch: refetchConfig } = useQuery<DialerConfig>({
    queryKey: ["/api/dialer/config"],
  });

  const { data: humanAgentsRes, refetch: refetchHumanAgents } = useQuery<{ agents: HumanAgent[] }>({
    queryKey: ["/api/dialer/human-agents"],
  });

  const { data: recentCallsRes, refetch: refetchCalls } = useQuery<{ data: RecentCall[] }>({
    queryKey: ["/api/calls", "dialer-recent"],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) headers["Authorization"] = authHeader;
      const res = await fetch("/api/calls?page=1&pageSize=25&tab=all", {
        headers,
        credentials: "include",
      });
      if (!res.ok) return { data: [] };
      return res.json();
    },
  });

  const humanAgents = humanAgentsRes?.agents || [];

  useEffect(() => {
    if (dialerConfig?.phoneNumbers?.length && !selectedPhoneId) {
      setSelectedPhoneId(dialerConfig.phoneNumbers[0].id);
    }
  }, [dialerConfig, selectedPhoneId]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    onHoldRef.current = onHold;
  }, [onHold]);

  const stopAudioAndSocket = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try { processorRef.current.disconnect(); } catch {}
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
      wsRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    setMicLevel(0);
    setRemoteLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioAndSocket();
    };
  }, [stopAudioAndSocket]);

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
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const int16 = new Int16Array(arrayBuf);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    let sumSq = 0;
    for (let i = 0; i < int16.length; i++) {
      const f = int16[i] / 32768;
      float32[i] = f;
      sumSq += f * f;
    }
    const rms = Math.sqrt(sumSq / int16.length);
    setRemoteLevel(Math.min(100, Math.round(rms * 350)));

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

  const startCall = async (overrideNumber?: string, overrideName?: string) => {
    const target = (overrideNumber ?? phoneInput).trim().replace(/[^\d+]/g, "");
    const nameToUse = (overrideName ?? contactName).trim();

    if (!target || target.replace(/\D/g, "").length < 7) {
      toast({
        title: "Invalid Phone Number",
        description: "Enter a valid phone number with country code (e.g. +919876543210).",
        variant: "destructive",
      });
      return;
    }

    if (!dialerConfig?.phoneNumbers?.length) {
      toast({
        title: "No Caller ID Configured",
        description: "Please configure a SIP phone number in Phone Numbers first.",
        variant: "destructive",
      });
      return;
    }

    setStartingCall(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      mediaStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      nextPlayTimeRef.current = 0;

      const res = await apiRequest("POST", "/api/dialer/call", {
        toNumber: target,
        phoneNumberId: selectedPhoneId || dialerConfig.phoneNumbers[0].id,
        contactName: nameToUse || null,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to place call");
      }

      setActiveCallId(data.callId);
      setActiveTo(data.to || target);
      setActiveFrom(data.from || "");
      setTransferredTo("");
      setMuted(false);
      setOnHold(false);
      setShowInCallKeypad(false);
      setDtmfEntered("");
      setElapsedSec(0);
      setCallState("dialing");

      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${wsProto}//${window.location.host}/ws/dialer?token=${encodeURIComponent(data.wsToken)}`;
      const ws = new WebSocket(wsUrl);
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
          const rms = Math.sqrt(sumSq / input.length);
          setMicLevel(Math.min(100, Math.round(rms * 420)));

          const pcm8k = downsampleTo8kInt16(input, audioCtx.sampleRate);
          ws.send(pcm8k.buffer);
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
            } else if (msg.status === "in-progress") {
              setCallState("in-progress");
              startCallTimer();
            } else if (msg.status === "transferred") {
              setTransferredTo(msg.transferredTo || transferTarget);
              setCallState("transferred");
              stopAudioAndSocket();
              toast({
                title: "Call Transferred",
                description: `Customer is now connected to ${msg.transferredTo || transferTarget}.`,
              });
              setTimeout(() => {
                setCallState("idle");
                setActiveCallId(null);
                refetchConfig();
                refetchCalls();
                queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
              }, 3500);
            } else if (msg.status === "ended") {
              stopAudioAndSocket();
              setCallState("idle");
              setActiveCallId(null);
              refetchConfig();
              refetchCalls();
              queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
              if (msg.finalStatus === "busy" || msg.finalStatus === "no-answer" || msg.finalStatus === "failed") {
                toast({
                  title:
                    msg.finalStatus === "busy"
                      ? "Line Busy"
                      : msg.finalStatus === "no-answer"
                      ? "No Answer"
                      : "Call Ended",
                  description: "No credits were deducted for unanswered calls.",
                });
              }
            }
          } else if (msg.type === "error") {
            toast({
              title: "Call Notice",
              description: msg.message || "An error occurred during the call.",
              variant: "destructive",
            });
          }
        } catch {}
      };

      ws.onerror = () => {
        toast({
          title: "Audio Connection Error",
          description: "Lost audio connection to the voice server.",
          variant: "destructive",
        });
      };

      ws.onclose = () => {
        setCallState((prev) => (prev === "transferred" ? prev : "idle"));
        setActiveCallId(null);
        stopAudioAndSocket();
        setTimeout(() => {
          refetchConfig();
          refetchCalls();
          queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
        }, 800);
      };
    } catch (error: any) {
      stopAudioAndSocket();
      setCallState("idle");
      setActiveCallId(null);
      toast({
        title: "Could Not Place Call",
        description:
          error?.name === "NotAllowedError"
            ? "Microphone permission is required to make live browser calls."
            : error?.message || "Failed to initiate call.",
        variant: "destructive",
      });
    } finally {
      setStartingCall(false);
    }
  };

  const handleHangup = async () => {
    const cid = activeCallId;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: "hangup" }));
      } catch {}
    }
    stopAudioAndSocket();
    setCallState("idle");
    setActiveCallId(null);
    if (cid) {
      apiRequest("POST", "/api/dialer/hangup", { callId: cid }).catch(() => {});
    }
    setTimeout(() => {
      refetchConfig();
      refetchCalls();
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    }, 800);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "mute", muted: next }));
    }
  };

  const toggleHold = () => {
    const next = !onHold;
    setOnHold(next);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "hold", onHold: next }));
    }
  };

  const handleKeyPress = (digit: string) => {
    playDtmfTone(digit);
    if (callState === "in-progress") {
      setDtmfEntered((prev) => prev + digit);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "dtmf", digit }));
      }
    } else if (callState === "idle") {
      setPhoneInput((prev) => prev + digit);
    }
  };

  const handleAddHumanAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = newAgentPhone.trim().replace(/[^\d+]/g, "");
    if (!newAgentName.trim() || cleanPhone.replace(/\D/g, "").length < 7) {
      toast({
        title: "Missing Details",
        description: "Please enter both the agent's name and valid mobile number.",
        variant: "destructive",
      });
      return;
    }

    setSavingAgent(true);
    try {
      const res = await apiRequest("POST", "/api/dialer/human-agents", {
        name: newAgentName.trim(),
        phoneNumber: cleanPhone,
        role: newAgentRole.trim() || "Support Agent",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to add human agent");

      toast({
        title: "Human Agent Added",
        description: `${newAgentName.trim()} is now available for quick dialing and call transfers.`,
      });
      setNewAgentName("");
      setNewAgentPhone("+91");
      setNewAgentRole("");
      setAddAgentModalOpen(false);
      setRightTab("agents");
      refetchHumanAgents();
    } catch (error: any) {
      toast({
        title: "Could Not Add Agent",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingAgent(false);
    }
  };

  const handleDeleteHumanAgent = async (id: string) => {
    setDeletingAgentId(id);
    try {
      const res = await apiRequest("DELETE", `/api/dialer/human-agents/${id}`);
      if (!res.ok) throw new Error("Failed to remove agent");
      refetchHumanAgents();
      toast({ title: "Agent Removed" });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error?.message || "Could not remove agent.",
        variant: "destructive",
      });
    } finally {
      setDeletingAgentId(null);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget = transferTarget.trim().replace(/[^\d+]/g, "");
    if (!cleanTarget || cleanTarget.replace(/\D/g, "").length < 7) {
      toast({
        title: "Invalid Transfer Number",
        description: "Select a saved human agent or enter a valid phone number.",
        variant: "destructive",
      });
      return;
    }
    if (!activeCallId) return;

    setTransferring(true);
    try {
      const res = await apiRequest("POST", "/api/dialer/transfer", {
        callId: activeCallId,
        targetNumber: cleanTarget,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Transfer failed");
      }
      setTransferModalOpen(false);
    } catch (error: any) {
      toast({
        title: "Transfer Failed",
        description: error?.message || "Could not transfer call.",
        variant: "destructive",
      });
    } finally {
      setTransferring(false);
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const estimatedCredits =
    callState === "in-progress" && elapsedSec > 0 ? Math.ceil(elapsedSec / 60) * 1 : 0;

  const isCallActive = callState === "dialing" || callState === "ringing" || callState === "in-progress";

  const filteredCalls = useMemo(() => {
    const list = recentCallsRes?.data || [];
    return list.filter((c) => {
      if (historyFilter === "human" && c.metadata?.audioTier !== "human") return false;
      if (historySearch.trim()) {
        const q = historySearch.toLowerCase();
        const num = (c.toNumber || c.phoneNumber || c.fromNumber || "").toLowerCase();
        const name = (c.metadata?.contactName || "").toLowerCase();
        if (!num.includes(q) && !name.includes(q)) return false;
      }
      return true;
    });
  }, [recentCallsRes, historyFilter, historySearch]);

  const activeLevel = Math.max(micLevel, remoteLevel);
  const eqBars = [0.45, 0.75, 1.0, 0.65, 0.9, 0.55, 0.85, 0.7, 0.95, 0.5];

  return (
    <div className="space-y-4 pb-6 max-w-6xl mx-auto">
      {/* Executive Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-card border border-border/80 rounded-2xl px-5 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-md shadow-emerald-500/20 shrink-0">
            <Headphones className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-bold tracking-tight text-foreground">Live Call Dialer</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                SIP Ready • 1 Credit/min
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Direct HD browser calling with live human transfer directory
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setLocation("/app/billing")}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 px-3.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors"
          >
            <Coins className="h-3.5 w-3.5 text-amber-500" />
            <span className="font-mono font-bold">
              {dialerConfig?.role === "admin"
                ? "Unlimited"
                : Number(dialerConfig?.credits ?? 0).toLocaleString()}
            </span>
            <span className="opacity-80">Credits</span>
          </button>

          <div className="w-[185px]">
            <Select
              value={selectedPhoneId}
              onValueChange={setSelectedPhoneId}
              disabled={isCallActive || configLoading}
            >
              <SelectTrigger className="h-9 rounded-full text-xs font-mono bg-muted/40 px-3.5">
                <SelectValue placeholder="Caller ID" />
              </SelectTrigger>
              <SelectContent>
                {(dialerConfig?.phoneNumbers || []).map((p) => (
                  <SelectItem key={p.id} value={p.id} className="font-mono text-xs">
                    {p.phoneNumber}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT: Balanced Executive Softphone Console */}
        <div className="lg:col-span-5 flex justify-center">
          <div className="w-full max-w-[390px] relative rounded-[28px] bg-gradient-to-b from-slate-900 via-[#10182b] to-slate-950 text-white border border-slate-800 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.45)] overflow-hidden flex flex-col justify-between">
            {/* Ambient Top Glow */}
            <div
              className={`pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 h-44 w-64 rounded-full blur-3xl transition-colors duration-700 ${
                callState === "in-progress"
                  ? onHold
                    ? "bg-amber-500/30"
                    : "bg-emerald-500/30"
                  : callState === "dialing" || callState === "ringing"
                  ? "bg-sky-500/30"
                  : callState === "transferred"
                  ? "bg-purple-500/30"
                  : "bg-indigo-500/20"
              }`}
            />

            {/* Status Strip */}
            <div className="relative px-5 pt-4 pb-2.5 flex items-center justify-between text-[11px] text-slate-400 border-b border-white/[0.06]">
              <div className="flex items-center gap-1.5">
                <Signal className="h-3.5 w-3.5 text-emerald-400" />
                <span className="font-semibold text-slate-200">CallingAI Softphone</span>
              </div>
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                <span>HD Audio</span>
              </div>
            </div>

            <div className="relative px-5 py-4 flex-1 flex flex-col justify-between">
              {/* IDLE VIEW */}
              {callState === "idle" && (
                <div className="space-y-3.5">
                  {/* Prefix Pills */}
                  <div className="flex items-center justify-center gap-1.5">
                    {COUNTRY_PREFIXES.map((p) => {
                      const active = phoneInput.startsWith(p.code);
                      return (
                        <button
                          key={p.code}
                          type="button"
                          onClick={() => setPhoneInput(p.code)}
                          className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-all ${
                            active
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                              : "bg-white/[0.05] text-slate-400 border border-white/10 hover:bg-white/[0.1] hover:text-white"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Number + Optional Name */}
                  <div className="space-y-2">
                    <div className="relative flex items-center rounded-2xl bg-white/[0.05] border border-white/15 focus-within:border-emerald-400/60 px-3.5 py-2.5 transition-colors">
                      <input
                        type="tel"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value.replace(/[^\d+\s-]/g, ""))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !startingCall) startCall();
                        }}
                        placeholder="+91 98765 43210"
                        className="w-full bg-transparent text-2xl font-bold font-mono tracking-wider text-center text-white placeholder:text-slate-600 focus:outline-none"
                        data-testid="input-dialer-number"
                      />
                      {phoneInput.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPhoneInput((prev) => prev.slice(0, -1))}
                          onDoubleClick={() => setPhoneInput("")}
                          className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                          title="Backspace (double-click to clear)"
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
                        placeholder="Contact name (optional)"
                        className="w-full rounded-full bg-white/[0.04] border border-white/[0.08] focus:border-indigo-400/50 pl-9 pr-4 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none transition-colors"
                      />
                    </div>
                  </div>

                  {/* Balanced Rounded-2xl Tactile Keypad (h-[54px]) */}
                  <div className="grid grid-cols-3 gap-2.5 py-1">
                    {KEYPAD_KEYS.map(({ digit, letters }) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => handleKeyPress(digit)}
                        className="group h-[54px] w-full rounded-2xl bg-white/[0.07] hover:bg-white/[0.15] border border-white/[0.1] hover:border-emerald-400/40 active:scale-95 transition-all duration-150 flex flex-col items-center justify-center shadow-inner"
                        data-testid={`dialpad-key-${digit}`}
                      >
                        <span className="text-[21px] font-semibold text-white leading-none">
                          {digit}
                        </span>
                        {letters && (
                          <span className="text-[9px] font-semibold tracking-[0.18em] text-slate-400 group-hover:text-slate-200 mt-1">
                            {letters}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>

                  {/* Full-Pill Glowing Call Button */}
                  <button
                    type="button"
                    onClick={() => startCall()}
                    disabled={startingCall || !phoneInput.trim()}
                    className="w-full h-12 rounded-full bg-gradient-to-r from-emerald-500 via-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-[0_8px_28px_rgba(16,185,129,0.45)] active:scale-[0.98] transition-all"
                    data-testid="button-dialer-call"
                  >
                    {startingCall ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Connecting...</span>
                      </>
                    ) : (
                      <>
                        <Phone className="h-4 w-4 fill-current" />
                        <span>Call Now</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* ACTIVE CALL VIEW */}
              {isCallActive && (
                <div className="space-y-5 text-center py-3">
                  {/* Animated Ripple Avatar */}
                  <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
                    <div
                      className={`absolute inset-0 rounded-full animate-ping opacity-20 ${
                        callState === "in-progress"
                          ? onHold
                            ? "bg-amber-400"
                            : "bg-emerald-400"
                          : "bg-sky-400"
                      }`}
                    />
                    <div
                      className={`relative h-20 w-20 rounded-full flex items-center justify-center shadow-2xl text-2xl font-bold ${
                        callState === "in-progress"
                          ? onHold
                            ? "bg-gradient-to-br from-amber-500 to-orange-600"
                            : "bg-gradient-to-br from-emerald-500 to-teal-600"
                          : "bg-gradient-to-br from-sky-500 to-indigo-600"
                      }`}
                    >
                      {contactName ? getInitials(contactName) : <PhoneOutgoing className="h-8 w-8 text-white" />}
                    </div>
                  </div>

                  {/* Caller & Live Timer */}
                  <div className="space-y-1.5">
                    <h2 className="text-2xl font-bold text-white tracking-tight">
                      {contactName || activeTo}
                    </h2>
                    {contactName && (
                      <p className="text-xs font-mono text-slate-400">{activeTo}</p>
                    )}

                    <div className="pt-1 flex items-center justify-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border ${
                          callState === "in-progress"
                            ? onHold
                              ? "bg-amber-500/15 text-amber-300 border-amber-400/30"
                              : "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                            : "bg-sky-500/15 text-sky-300 border-sky-400/30"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            callState === "in-progress"
                              ? onHold
                                ? "bg-amber-400"
                                : "bg-emerald-400 animate-pulse"
                              : "bg-sky-400 animate-pulse"
                          }`}
                        />
                        {callState === "dialing" && "Dialing..."}
                        {callState === "ringing" && "Ringing..."}
                        {callState === "in-progress" && (onHold ? "On Hold" : formatTimer(elapsedSec))}
                      </span>

                      {callState === "in-progress" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] border border-white/10 px-2.5 py-1 text-xs font-mono text-amber-300">
                          <Coins className="h-3 w-3" />~{estimatedCredits} cr
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live Animated Voice Waveform */}
                  {callState === "in-progress" && (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] px-4 py-3 space-y-2">
                      <div className="h-8 flex items-center justify-center gap-1.5">
                        {eqBars.map((mult, idx) => {
                          const hPct = onHold
                            ? 14
                            : Math.max(16, Math.min(100, Math.round(activeLevel * mult + 16)));
                          return (
                            <div
                              key={idx}
                              className={`w-1.5 rounded-full transition-all duration-100 ${
                                onHold
                                  ? "bg-amber-400/50"
                                  : remoteLevel > micLevel
                                  ? "bg-indigo-400"
                                  : "bg-emerald-400"
                              }`}
                              style={{ height: `${hPct}%` }}
                            />
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span className="flex items-center gap-1">
                          <Mic className="h-3 w-3 text-emerald-400" />
                          {muted ? "Mic Muted" : "Mic Live"}
                        </span>
                        <span className="flex items-center gap-1">
                          <Volume2 className="h-3 w-3 text-indigo-400" />
                          {onHold ? "Paused" : "HD Audio"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* In-Call DTMF Pad */}
                  {showInCallKeypad && callState === "in-progress" && (
                    <div className="space-y-1.5">
                      {dtmfEntered && (
                        <div className="text-xs font-mono font-bold tracking-[0.25em] text-emerald-300 bg-white/[0.05] rounded-xl py-1">
                          {dtmfEntered}
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        {KEYPAD_KEYS.map(({ digit }) => (
                          <button
                            key={digit}
                            type="button"
                            onClick={() => handleKeyPress(digit)}
                            className="h-10 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] border border-white/10 font-bold text-sm active:scale-95 transition-all"
                          >
                            {digit}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Rounded-2xl 4-Button In-Call Controls */}
                  <div className="grid grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      onClick={toggleMute}
                      disabled={callState !== "in-progress"}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-2xl border transition-all disabled:opacity-40 ${
                        muted
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-semibold"
                          : "bg-white/[0.08] hover:bg-white/[0.16] text-white border-white/15"
                      }`}
                      data-testid="button-dialer-mute"
                    >
                      {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                      <span className="text-[11px]">{muted ? "Unmute" : "Mute"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={toggleHold}
                      disabled={callState !== "in-progress"}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-2xl border transition-all disabled:opacity-40 ${
                        onHold
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-semibold"
                          : "bg-white/[0.08] hover:bg-white/[0.16] text-white border-white/15"
                      }`}
                      data-testid="button-dialer-hold"
                    >
                      {onHold ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      <span className="text-[11px]">{onHold ? "Resume" : "Hold"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowInCallKeypad((v) => !v)}
                      disabled={callState !== "in-progress"}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-2xl border transition-all disabled:opacity-40 ${
                        showInCallKeypad
                          ? "bg-indigo-500 text-white border-indigo-400"
                          : "bg-white/[0.08] hover:bg-white/[0.16] text-white border-white/15"
                      }`}
                      data-testid="button-dialer-keypad"
                    >
                      <Grid3X3 className="h-4 w-4" />
                      <span className="text-[11px]">Keypad</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTransferAgentId(null);
                        setTransferModalOpen(true);
                      }}
                      disabled={callState !== "in-progress"}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-2xl border bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 border-purple-400/35 transition-all disabled:opacity-40"
                      data-testid="button-dialer-transfer"
                    >
                      <ArrowRightLeft className="h-4 w-4" />
                      <span className="text-[11px]">Transfer</span>
                    </button>
                  </div>

                  {/* Full-Pill Crimson End Call Button */}
                  <button
                    type="button"
                    onClick={handleHangup}
                    className="w-full h-12 rounded-full bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-[0_8px_28px_rgba(225,29,72,0.45)] active:scale-[0.98] transition-all"
                    data-testid="button-dialer-hangup"
                  >
                    <PhoneOff className="h-4 w-4" />
                    <span>End Call</span>
                  </button>

                  {activeTo && (
                    <button
                      type="button"
                      onClick={() => setWaTarget({ phone: activeTo, name: contactName || undefined, callId: activeCallId || undefined })}
                      className="w-full h-10 rounded-full bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/35 font-semibold text-xs flex items-center justify-center gap-2 transition-all"
                      data-testid="button-dialer-active-whatsapp"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Send WhatsApp to {activeTo}</span>
                    </button>
                  )}
                </div>
              )}

              {/* TRANSFERRED VIEW */}
              {callState === "transferred" && (
                <div className="py-14 text-center space-y-3">
                  <div className="mx-auto h-16 w-16 rounded-full bg-purple-500/20 border border-purple-400/30 text-purple-300 flex items-center justify-center">
                    <PhoneForwarded className="h-8 w-8" />
                  </div>
                  <h2 className="text-xl font-bold text-white">Call Transferred</h2>
                  <p className="text-xs text-slate-300 max-w-xs mx-auto">
                    <span className="font-mono font-semibold text-white">{activeTo}</span> is now connected directly to{" "}
                    <span className="font-mono font-semibold text-purple-300">{transferredTo}</span>.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Tabbed Workspace — Recent Calls & Human Transfer Agents */}
        <div className="lg:col-span-7 flex flex-col gap-3.5">
          <Card className="rounded-3xl border border-border/80 bg-card shadow-sm overflow-hidden flex-1 flex flex-col">
            {/* Primary Tabs Header */}
            <div className="px-5 pt-4 pb-3 border-b border-border/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-full bg-muted/70 border border-border/60 self-start">
                <button
                  type="button"
                  onClick={() => setRightTab("recent")}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                    rightTab === "recent"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <History className="h-3.5 w-3.5 text-indigo-500" />
                  Recent Calls
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("agents")}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                    rightTab === "agents"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid="tab-human-agents"
                >
                  <Users className="h-3.5 w-3.5 text-purple-500" />
                  Human Agents
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-400 text-[10px] font-bold">
                    {humanAgents.length}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => setAddAgentModalOpen(true)}
                  className="rounded-full h-8 px-3.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
                  data-testid="button-open-add-human-agent"
                >
                  <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                  Add Human Agent
                </Button>
                {rightTab === "recent" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="rounded-full text-xs h-8 px-2.5 gap-1 text-muted-foreground"
                    onClick={() => setLocation("/app/calls")}
                  >
                    Logs <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>

            {/* TAB 1: RECENT CALLS */}
            {rightTab === "recent" && (
              <>
                <div className="px-5 py-3 border-b border-border/50 flex items-center gap-2.5 flex-wrap">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Search number or contact..."
                      className="pl-9 rounded-full bg-muted/30 border-border/70 h-8 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setHistoryFilter("all")}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                        historyFilter === "all"
                          ? "bg-indigo-600 text-white"
                          : "bg-muted text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryFilter("human")}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                        historyFilter === "human"
                          ? "bg-emerald-600 text-white"
                          : "bg-muted text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Human Only
                    </button>
                  </div>
                </div>

                {filteredCalls.length === 0 ? (
                  <div className="p-10 text-center space-y-2 flex-1 flex flex-col items-center justify-center">
                    <div className="h-11 w-11 rounded-2xl bg-muted flex items-center justify-center text-muted-foreground">
                      <Phone className="h-5 w-5" />
                    </div>
                    <p className="text-sm font-medium text-foreground">No matching calls yet</p>
                    <p className="text-xs text-muted-foreground">
                      Dial a number on the softphone to start a live call.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border/60 max-h-[375px] overflow-y-auto">
                    {filteredCalls.map((c) => {
                      const num = c.toNumber || c.phoneNumber || c.fromNumber || "";
                      const label = c.metadata?.contactName || num || "Unknown";
                      const credits = Number(c.creditsUsed ?? 0);
                      const isHuman = c.metadata?.audioTier === "human";
                      return (
                        <div
                          key={c.id}
                          className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-muted/35 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`h-9 w-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                                isHuman
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                                  : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400"
                              }`}
                            >
                              {getInitials(label)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-sm text-foreground truncate">
                                  {label}
                                </span>
                                {isHuman && (
                                  <Badge className="text-[10px] px-1.5 py-0 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20">
                                    Human 1x
                                  </Badge>
                                )}
                                <span
                                  className={`text-[11px] font-medium capitalize ${
                                    c.status === "completed"
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                  }`}
                                >
                                  • {c.status}
                                </span>
                              </div>
                              <div className="flex items-center gap-2.5 text-xs text-muted-foreground mt-0.5 flex-wrap">
                                {c.metadata?.contactName && num && (
                                  <span className="font-mono text-[11px]">{num}</span>
                                )}
                                <span className="flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {c.duration
                                    ? `${Math.floor(c.duration / 60)}:${String(c.duration % 60).padStart(2, "0")}`
                                    : "0:00"}
                                </span>
                                <span className="flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                                  <Coins className="h-3 w-3" />
                                  {credits > 0 ? `-${credits} cr` : "0 cr"}
                                </span>
                                <span className="text-[11px] opacity-80">
                                  {c.createdAt
                                    ? formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })
                                    : ""}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.recordingUrl && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => handleToggleRecPlay(c.id)}
                                disabled={loadingRecId === c.id}
                                className="h-8 w-8 rounded-full text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10"
                                title={playingRecId === c.id ? "Pause Recording" : "Play Recording"}
                              >
                                {loadingRecId === c.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : playingRecId === c.id ? (
                                  <Pause className="h-3.5 w-3.5" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            )}
                            {num && (
                              <>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => setWaTarget({ phone: num, name: c.metadata?.contactName || undefined, callId: c.id })}
                                  className="h-8 w-8 rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                                  title="Send WhatsApp"
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isCallActive || startingCall}
                                  onClick={() => {
                                    setPhoneInput(num);
                                    setContactName(c.metadata?.contactName || "");
                                    startCall(num, c.metadata?.contactName || "");
                                  }}
                                  className="rounded-full h-8 px-3.5 border-emerald-500/35 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white hover:border-emerald-500 transition-all shrink-0"
                                >
                                  <Phone className="h-3.5 w-3.5 mr-1.5" />
                                  Call
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {/* TAB 2: HUMAN TRANSFER AGENTS DIRECTORY */}
            {rightTab === "agents" && (
              <div className="flex-1 flex flex-col">
                {humanAgents.length === 0 ? (
                  <div className="p-10 text-center space-y-3 flex-1 flex flex-col items-center justify-center">
                    <div className="h-12 w-12 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                      <Users className="h-6 w-6" />
                    </div>
                    <div className="space-y-1 max-w-xs">
                      <p className="text-sm font-semibold text-foreground">No Human Agents Added Yet</p>
                      <p className="text-xs text-muted-foreground">
                        Add your team members with their mobile number and role/rule so you can transfer live calls to them in 1 click.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => setAddAgentModalOpen(true)}
                      className="rounded-full bg-indigo-600 hover:bg-indigo-700 text-white"
                    >
                      <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                      Add First Human Agent
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-border/60 max-h-[420px] overflow-y-auto">
                    {humanAgents.map((agent) => (
                      <div
                        key={agent.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-muted/35 transition-colors"
                        data-testid={`human-agent-row-${agent.id}`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-10 w-10 rounded-full bg-gradient-to-br from-purple-500/20 to-indigo-500/20 text-purple-700 dark:text-purple-300 border border-purple-500/20 flex items-center justify-center text-xs font-bold shrink-0">
                            {getInitials(agent.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm text-foreground truncate">
                                {agent.name}
                              </span>
                              <Badge
                                variant="outline"
                                className="rounded-full text-[10px] px-2 py-0 border-purple-500/30 text-purple-700 dark:text-purple-300 bg-purple-500/5"
                              >
                                <Briefcase className="h-2.5 w-2.5 mr-1" />
                                {agent.role}
                              </Badge>
                            </div>
                            <div className="text-xs font-mono text-muted-foreground mt-0.5">
                              {agent.phoneNumber}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isCallActive || startingCall}
                            onClick={() => {
                              setPhoneInput(agent.phoneNumber);
                              setContactName(agent.name);
                              startCall(agent.phoneNumber, agent.name);
                            }}
                            className="rounded-full h-8 px-3 border-emerald-500/35 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white hover:border-emerald-500 transition-all"
                          >
                            <Phone className="h-3.5 w-3.5 mr-1" />
                            Call
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={deletingAgentId === agent.id}
                            onClick={() => handleDeleteHumanAgent(agent.id)}
                            className="h-8 w-8 rounded-full text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10"
                            title="Remove Agent"
                          >
                            {deletingAgentId === agent.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Compact Bottom Info Pills */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-center">
              <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">1 Credit/min</div>
              <div className="text-[10px] text-muted-foreground mt-0.5">Human Dialer Rate</div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-center">
              <div className="text-xs font-bold text-foreground">0 Credits</div>
              <div className="text-[10px] text-muted-foreground mt-0.5">Unanswered / Busy</div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-card px-3 py-2.5 text-center">
              <div className="text-xs font-bold text-purple-600 dark:text-purple-400">
                {humanAgents.length} Transfer {humanAgents.length === 1 ? "Agent" : "Agents"}
              </div>
              <div className="text-[10px] text-muted-foreground mt-0.5">1-Click Live Bridge</div>
            </div>
          </div>
        </div>
      </div>

      {/* Add Human Agent Modal */}
      <Dialog open={addAgentModalOpen} onOpenChange={setAddAgentModalOpen}>
        <DialogContent className="sm:max-w-[440px] rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-indigo-600" />
              Add Human Agent
            </DialogTitle>
            <DialogDescription>
              Save a team member&apos;s mobile number and role/rule for instant call transfer during active calls.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddHumanAgent} className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="human-agent-name">Agent Name *</Label>
              <Input
                id="human-agent-name"
                required
                value={newAgentName}
                onChange={(e) => setNewAgentName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                className="rounded-xl"
                data-testid="input-human-agent-name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="human-agent-phone">Mobile Number *</Label>
              <Input
                id="human-agent-phone"
                type="tel"
                required
                value={newAgentPhone}
                onChange={(e) => setNewAgentPhone(e.target.value.replace(/[^\d+\s-]/g, ""))}
                placeholder="+91 98765 43210"
                className="rounded-xl font-mono"
                data-testid="input-human-agent-phone"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="human-agent-role">Role / Transfer Rule *</Label>
              <Input
                id="human-agent-role"
                required
                value={newAgentRole}
                onChange={(e) => setNewAgentRole(e.target.value)}
                placeholder="e.g. Sales Manager, Billing Desk, VIP Escalation"
                className="rounded-xl"
                data-testid="input-human-agent-role"
              />
            </div>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddAgentModalOpen(false)}
                disabled={savingAgent}
                className="rounded-full"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingAgent}
                className="rounded-full bg-indigo-600 hover:bg-indigo-700 text-white"
                data-testid="button-save-human-agent"
              >
                {savingAgent ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Human Agent"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Live Call Transfer Modal (Select Saved Human Agent OR Type Any Number) */}
      <Dialog open={transferModalOpen} onOpenChange={setTransferModalOpen}>
        <DialogContent className="sm:max-w-[480px] rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="h-5 w-5 text-purple-600" />
              Transfer Active Call
            </DialogTitle>
            <DialogDescription>
              Select a saved human agent below or type any mobile number to transfer{" "}
              <span className="font-mono font-semibold text-foreground">{activeTo}</span>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleTransferSubmit} className="space-y-4 py-1">
            {/* Saved Human Agents Quick-Select */}
            {humanAgents.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Select Human Agent
                </Label>
                <div className="grid grid-cols-1 gap-2 max-h-[200px] overflow-y-auto pr-1">
                  {humanAgents.map((agent) => {
                    const selected = selectedTransferAgentId === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => {
                          setSelectedTransferAgentId(agent.id);
                          setTransferTarget(agent.phoneNumber);
                        }}
                        className={`w-full text-left px-3.5 py-2.5 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                          selected
                            ? "border-purple-500 bg-purple-500/10 ring-1 ring-purple-500/30"
                            : "border-border hover:border-purple-400/50 hover:bg-muted/40"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-9 w-9 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300 flex items-center justify-center text-xs font-bold shrink-0">
                            {getInitials(agent.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-foreground flex items-center gap-2 flex-wrap">
                              <span className="truncate">{agent.name}</span>
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-300">
                                {agent.role}
                              </span>
                            </div>
                            <div className="text-xs font-mono text-muted-foreground">
                              {agent.phoneNumber}
                            </div>
                          </div>
                        </div>
                        {selected && (
                          <div className="h-6 w-6 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0">
                            <Check className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Manual Number Entry */}
            <div className="space-y-1.5">
              <Label htmlFor="transfer-target-input">
                {humanAgents.length > 0 ? "Or Type Any Number" : "Destination Phone Number"}
              </Label>
              <Input
                id="transfer-target-input"
                type="tel"
                required
                value={transferTarget}
                onChange={(e) => {
                  setSelectedTransferAgentId(null);
                  setTransferTarget(e.target.value.replace(/[^\d+\s-]/g, ""));
                }}
                placeholder="+91 98765 43210"
                className="rounded-xl font-mono text-base"
                data-testid="input-transfer-target"
              />
            </div>

            <DialogFooter className="pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setTransferModalOpen(false)}
                disabled={transferring}
                className="rounded-full"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={transferring}
                className="rounded-full bg-purple-600 hover:bg-purple-700 text-white"
                data-testid="button-confirm-transfer"
              >
                {transferring ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Transferring...
                  </>
                ) : (
                  <>
                    <PhoneForwarded className="h-4 w-4 mr-2" />
                    Transfer Now
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <SendWhatsAppDialog
        open={Boolean(waTarget)}
        onOpenChange={(open) => {
          if (!open) setWaTarget(null);
        }}
        defaultPhone={waTarget?.phone || ""}
        contactName={waTarget?.name || ""}
        callId={waTarget?.callId}
        source="dialer"
      />
    </div>
  );
}
