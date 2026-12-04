import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { Shield, CheckCircle2, XCircle, Clock, Eye, Loader2, RefreshCw } from "lucide-react";

interface KycSubmissionRow {
  id: string;
  user_id: string;
  user_email: string;
  full_name: string;
  company_name: string | null;
  mobile_number: string;
  pan_number: string;
  aadhaar_number: string;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export default function AdminKycManagement() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"pending" | "all" | "approved" | "rejected">("pending");
  const [selected, setSelected] = useState<KycSubmissionRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [docPreviews, setDocPreviews] = useState<{ pan?: string; front?: string; back?: string; loading?: boolean }>({});

  const { data, isLoading, refetch } = useQuery<{ submissions: KycSubmissionRow[] }>({
    queryKey: ["/api/kyc/admin/list"],
  });

  useEffect(() => {
    if (!selected) {
      setDocPreviews({});
      return;
    }
    let cancelled = false;
    const createdUrls: string[] = [];
    const loadDocs = async () => {
      setDocPreviews({ loading: true });
      const headers: Record<string, string> = {};
      const auth = AuthStorage.getAuthHeader();
      if (auth) headers["Authorization"] = auth;

      const fetchBlobUrl = async (docType: string) => {
        try {
          const res = await fetch(`/api/kyc/document/${selected.id}/${docType}`, { headers, credentials: "include" });
          if (!res.ok) return undefined;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          return url;
        } catch {
          return undefined;
        }
      };

      const [pan, front, back] = await Promise.all([
        fetchBlobUrl("pan"),
        fetchBlobUrl("aadhaar_front"),
        fetchBlobUrl("aadhaar_back"),
      ]);
      if (!cancelled) {
        setDocPreviews({ pan, front, back, loading: false });
      }
    };
    loadDocs();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [selected]);

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/kyc/admin/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/kyc/admin/list"] });
      setSelected(null);
      toast({ title: "KYC Approved", description: "Customer has been notified by email and unlocked." });
    },
    onError: (err: any) => {
      toast({ title: "Approve failed", description: err?.message, variant: "destructive" });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await apiRequest("POST", `/api/kyc/admin/${id}/reject`, { reason });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/kyc/admin/list"] });
      setSelected(null);
      setRejectReason("");
      toast({ title: "KYC Rejected", description: "Customer has been notified by email with your reason." });
    },
    onError: (err: any) => {
      toast({ title: "Reject failed", description: err?.message, variant: "destructive" });
    },
  });

  const submissions = data?.submissions || [];
  const pendingCount = submissions.filter((s) => s.status === "pending").length;
  const approvedCount = submissions.filter((s) => s.status === "approved").length;
  const rejectedCount = submissions.filter((s) => s.status === "rejected").length;
  const filtered = filter === "all" ? submissions : submissions.filter((s) => s.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Shield className="h-6 w-6 text-indigo-500" />
            Customer KYC Approvals
          </h2>
          <p className="text-sm text-muted-foreground">
            Review customer PAN &amp; Aadhaar documents, approve or reject requests (also works via 1-click links in your Admin email).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-3 gap-4">
        <Card className="cursor-pointer hover:border-amber-500/40" onClick={() => setFilter("pending")}>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Pending Review</p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{pendingCount}</p>
            </div>
            <Clock className="h-7 w-7 text-amber-500/70" />
          </CardContent>
        </Card>
        <Card className="cursor-pointer hover:border-emerald-500/40" onClick={() => setFilter("approved")}>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Approved</p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">{approvedCount}</p>
            </div>
            <CheckCircle2 className="h-7 w-7 text-emerald-500/70" />
          </CardContent>
        </Card>
        <Card className="cursor-pointer hover:border-rose-500/40" onClick={() => setFilter("rejected")}>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Rejected</p>
              <p className="text-2xl font-bold text-rose-600 mt-1">{rejectedCount}</p>
            </div>
            <XCircle className="h-7 w-7 text-rose-500/70" />
          </CardContent>
        </Card>
      </div>

      {/* Filter Pills */}
      <div className="flex items-center gap-2 flex-wrap">
        {(["pending", "all", "approved", "rejected"] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? "default" : "outline"}
            onClick={() => setFilter(f)}
            className="capitalize"
          >
            {f}
          </Button>
        ))}
      </div>

      {/* Table */}
      <Card>
        <CardHeader>
          <CardTitle>KYC Requests ({filtered.length})</CardTitle>
          <CardDescription>Click Review to inspect PAN Card, Aadhaar Front, and Aadhaar Back photos.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No KYC submissions in this filter.</p>
          ) : (
            <div className="rounded-md border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead>Mobile</TableHead>
                    <TableHead>PAN / Aadhaar</TableHead>
                    <TableHead>Submitted</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <div className="font-semibold text-sm">{row.full_name}</div>
                        <div className="text-xs text-muted-foreground">{row.user_email}</div>
                        {row.company_name && <div className="text-[11px] text-muted-foreground">{row.company_name}</div>}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{row.mobile_number}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <div>PAN: <strong>{row.pan_number}</strong></div>
                        <div className="text-muted-foreground">UID: {row.aadhaar_number}</div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(row.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        {row.status === "approved" && (
                          <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30">Approved</Badge>
                        )}
                        {row.status === "pending" && (
                          <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/30">Pending</Badge>
                        )}
                        {row.status === "rejected" && <Badge variant="destructive">Rejected</Badge>}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setSelected(row)}>
                          <Eye className="h-3.5 w-3.5 mr-1.5" />
                          Review
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Document Review Modal */}
      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review KYC — {selected?.full_name}</DialogTitle>
            <DialogDescription>
              {selected?.user_email} • {selected?.mobile_number} • PAN: {selected?.pan_number} • Aadhaar: {selected?.aadhaar_number}
            </DialogDescription>
          </DialogHeader>

          {docPreviews.loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-2">
              {[
                { label: "PAN Card", url: docPreviews.pan },
                { label: "Aadhaar Front", url: docPreviews.front },
                { label: "Aadhaar Back", url: docPreviews.back },
              ].map((doc) => (
                <div key={doc.label} className="rounded-xl border p-2.5 space-y-2 bg-muted/20">
                  <div className="text-xs font-semibold text-center">{doc.label}</div>
                  {doc.url ? (
                    <a href={doc.url} target="_blank" rel="noopener noreferrer" className="block">
                      <img
                        src={doc.url}
                        alt={doc.label}
                        className="w-full h-44 object-contain rounded-lg bg-black/5"
                      />
                      <span className="block text-[11px] text-center text-indigo-500 mt-1 hover:underline">
                        Open Full Size ↗
                      </span>
                    </a>
                  ) : (
                    <div className="h-44 flex items-center justify-center text-xs text-muted-foreground">
                      Preview unavailable
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {selected?.status !== "approved" && (
            <div className="space-y-1.5 pt-2">
              <Label className="text-xs">Rejection Reason (only if rejecting)</Label>
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Aadhaar back photo is blurry, please re-upload"
              />
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSelected(null)}>
              Close
            </Button>
            {selected && selected.status !== "rejected" && (
              <Button
                variant="destructive"
                disabled={rejectMutation.isPending}
                onClick={() => rejectMutation.mutate({ id: selected.id, reason: rejectReason })}
              >
                {rejectMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Reject &amp; Notify
              </Button>
            )}
            {selected && selected.status !== "approved" && (
              <Button
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={approveMutation.isPending}
                onClick={() => approveMutation.mutate(selected.id)}
              >
                {approveMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Approve &amp; Unlock Account
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
