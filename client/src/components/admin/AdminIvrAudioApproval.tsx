import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { Volume2, CheckCircle2, XCircle, Clock, Loader2, RefreshCw } from "lucide-react";

interface AdminIvrAudio {
  id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  title: string;
  description?: string;
  file_name?: string;
  file_size?: number;
  status: "pending" | "approved" | "rejected";
  rejection_reason?: string;
  created_at: string;
}

export default function AdminIvrAudioApproval() {
  const { toast } = useToast();
  const [filter, setFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [rejectingAudio, setRejectingAudio] = useState<AdminIvrAudio | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const token = AuthStorage.getToken() || "";

  const { data, isLoading, refetch } = useQuery<{ audios: AdminIvrAudio[] }>({
    queryKey: ["/api/admin/ivr/audios", filter],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/admin/ivr/audios?status=${filter}`);
      return res.json();
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, decision, rejectionReason }: { id: string; decision: "approved" | "rejected"; rejectionReason?: string }) => {
      const res = await apiRequest("POST", `/api/admin/ivr/audios/${id}/review`, { decision, rejectionReason });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Review failed");
      return json;
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/ivr/audios"] });
      toast({
        title: vars.decision === "approved" ? "IVR Audio Approved" : "IVR Audio Rejected",
        description: "The client has been notified by email.",
      });
      setRejectingAudio(null);
      setRejectReason("");
    },
    onError: (err: any) => {
      toast({ title: "Action Failed", description: err?.message || "Please try again.", variant: "destructive" });
    },
  });

  const audios = data?.audios || [];
  const pendingCount = audios.filter((a) => a.status === "pending").length;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Volume2 className="h-5 w-5 text-indigo-500" />
              IVR Audio Approvals
              {pendingCount > 0 && (
                <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30">
                  {pendingCount} Pending
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Listen and verify client-uploaded IVR &amp; Voice Broadcast audio files before they can launch campaigns.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {(["all", "pending", "approved", "rejected"] as const).map((s) => (
              <Button
                key={s}
                size="sm"
                variant={filter === s ? "default" : "outline"}
                onClick={() => setFilter(s)}
                className="capitalize text-xs"
              >
                {s}
              </Button>
            ))}
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : audios.length === 0 ? (
            <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
              No IVR audio submissions found for this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {audios.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border bg-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{a.title}</span>
                      <Badge
                        variant="outline"
                        className={
                          a.status === "approved"
                            ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
                            : a.status === "rejected"
                            ? "border-rose-500/40 text-rose-600 dark:text-rose-400 bg-rose-500/10"
                            : "border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10"
                        }
                      >
                        {a.status === "approved" && <CheckCircle2 className="h-3 w-3 mr-1" />}
                        {a.status === "rejected" && <XCircle className="h-3 w-3 mr-1" />}
                        {a.status === "pending" && <Clock className="h-3 w-3 mr-1" />}
                        {a.status}
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Client: <strong>{a.user_name || "User"}</strong> ({a.user_email || a.user_id}) •{" "}
                      {a.file_name || "audio"} ({Math.round((a.file_size || 0) / 1024)} KB) •{" "}
                      {new Date(a.created_at).toLocaleString()}
                    </div>
                    {a.description && <p className="text-xs text-muted-foreground">{a.description}</p>}
                    {a.rejection_reason && (
                      <p className="text-xs text-rose-500">Rejection reason: {a.rejection_reason}</p>
                    )}
                    <div className="pt-1">
                      <audio
                        controls
                        preload="none"
                        className="h-9 w-full max-w-md"
                        src={`/api/ivr/audios/${a.id}/stream?token=${encodeURIComponent(token)}`}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {a.status !== "approved" && (
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        disabled={reviewMutation.isPending}
                        onClick={() => reviewMutation.mutate({ id: a.id, decision: "approved" })}
                      >
                        <CheckCircle2 className="h-4 w-4 mr-1" />
                        Approve
                      </Button>
                    )}
                    {a.status !== "rejected" && (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={reviewMutation.isPending}
                        onClick={() => {
                          setRejectingAudio(a);
                          setRejectReason("");
                        }}
                      >
                        <XCircle className="h-4 w-4 mr-1" />
                        Reject
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!rejectingAudio} onOpenChange={(o) => !o && setRejectingAudio(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject IVR Audio</DialogTitle>
            <DialogDescription>
              Provide a short reason for rejecting "{rejectingAudio?.title}". This will be emailed to the client.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label>Rejection Reason</Label>
            <Input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Audio quality is unclear or violates DND guidelines"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectingAudio(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={reviewMutation.isPending}
              onClick={() =>
                rejectingAudio &&
                reviewMutation.mutate({
                  id: rejectingAudio.id,
                  decision: "rejected",
                  rejectionReason: rejectReason.trim() || "Did not meet compliance guidelines.",
                })
              }
            >
              Confirm Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
