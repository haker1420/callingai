import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { AuthStorage } from "@/lib/auth-storage";
import {
  Shield,
  CheckCircle2,
  Clock,
  XCircle,
  Upload,
  FileText,
  Loader2,
  Phone,
  CreditCard,
  User,
  Building2,
  Sparkles,
} from "lucide-react";

interface KycMeResponse {
  kycStatus: "pending" | "submitted" | "approved" | "rejected";
  kycSubmittedAt: string | null;
  kycApprovedAt: string | null;
  kycRejectionReason: string | null;
  submission: {
    id: string;
    fullName: string;
    companyName: string | null;
    mobileNumber: string;
    panNumber: string;
    aadhaarNumber: string;
    status: string;
    rejectionReason: string | null;
    createdAt: string;
    reviewedAt: string | null;
  } | null;
}

function UploadCard({
  id,
  label,
  hint,
  file,
  onSelect,
}: {
  id: string;
  label: string;
  hint: string;
  file: File | null;
  onSelect: (f: File | null) => void;
}) {
  return (
    <label
      htmlFor={id}
      className={`group cursor-pointer rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center text-center gap-2 transition-all ${
        file
          ? "border-emerald-500/60 bg-emerald-500/5"
          : "border-border hover:border-indigo-500/50 hover:bg-muted/30"
      }`}
    >
      <input
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) => onSelect(e.target.files?.[0] || null)}
      />
      <div
        className={`h-10 w-10 rounded-xl flex items-center justify-center ${
          file
            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
            : "bg-indigo-500/10 text-indigo-500 group-hover:scale-105 transition-transform"
        }`}
      >
        {file ? <CheckCircle2 className="h-5 w-5" /> : <Upload className="h-5 w-5" />}
      </div>
      <div className="space-y-0.5">
        <div className="text-xs font-semibold text-foreground">{label}</div>
        <div className="text-[11px] text-muted-foreground truncate max-w-[200px]">
          {file ? file.name : hint}
        </div>
      </div>
    </label>
  );
}

export default function KycVerificationPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<KycMeResponse>({
    queryKey: ["/api/kyc/me"],
  });

  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("+91");
  const [panNumber, setPanNumber] = useState("");
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [panDoc, setPanDoc] = useState<File | null>(null);
  const [aadhaarFront, setAadhaarFront] = useState<File | null>(null);
  const [aadhaarBack, setAadhaarBack] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!panDoc || !aadhaarFront || !aadhaarBack) {
      toast({
        title: "Missing documents",
        description: "Please upload PAN Card, Aadhaar Front, and Aadhaar Back.",
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("fullName", fullName.trim());
      fd.append("companyName", companyName.trim());
      fd.append("mobileNumber", mobileNumber.trim());
      fd.append("panNumber", panNumber.trim().toUpperCase());
      fd.append("aadhaarNumber", aadhaarNumber.replace(/\s+/g, "").trim());
      fd.append("panDoc", panDoc);
      fd.append("aadhaarFront", aadhaarFront);
      fd.append("aadhaarBack", aadhaarBack);

      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) headers["Authorization"] = authHeader;

      const res = await fetch("/api/kyc/submit", {
        method: "POST",
        headers,
        credentials: "include",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "KYC submission failed");
      }

      toast({
        title: "KYC Submitted!",
        description: "Our compliance team has been notified by email. You will receive an email as soon as it is approved.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/kyc/me"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    } catch (err: any) {
      toast({
        title: "Submission failed",
        description: err?.message || "Please check your details and try again.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const status = data?.kycStatus || "pending";
  const sub = data?.submission;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-2xl border bg-gradient-to-br from-indigo-500/10 via-card to-emerald-500/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-emerald-600 flex items-center justify-center text-white shadow-lg">
            <Shield className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">KYC Verification</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Complete quick Indian KYC (PAN + Aadhaar) to unlock instant +91 phone numbers and full calling features.
            </p>
          </div>
        </div>

        <div>
          {status === "approved" && (
            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 px-3.5 py-1.5 text-xs font-semibold">
              <CheckCircle2 className="h-4 w-4 mr-1.5" />
              KYC Approved
            </Badge>
          )}
          {status === "submitted" && (
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30 px-3.5 py-1.5 text-xs font-semibold">
              <Clock className="h-4 w-4 mr-1.5" />
              Under Admin Review
            </Badge>
          )}
          {status === "rejected" && (
            <Badge variant="destructive" className="px-3.5 py-1.5 text-xs font-semibold">
              <XCircle className="h-4 w-4 mr-1.5" />
              Rejected — Re-submit
            </Badge>
          )}
          {status === "pending" && (
            <Badge variant="outline" className="px-3.5 py-1.5 text-xs font-semibold">
              Not Submitted Yet
            </Badge>
          )}
        </div>
      </div>

      {/* Approved State */}
      {status === "approved" && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="py-10 text-center space-y-3">
            <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold">Your Account KYC is Verified!</h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              You have full unrestricted access to purchase instant +91 numbers, run outbound AI voice campaigns, use the Human Softphone Dialer, and connect WhatsApp API.
            </p>
            {sub && (
              <div className="inline-flex flex-wrap justify-center gap-3 pt-2 text-xs text-muted-foreground">
                <span>Name: <strong className="text-foreground">{sub.fullName}</strong></span>
                <span>•</span>
                <span>PAN: <strong className="font-mono text-foreground">{sub.panNumber}</strong></span>
                <span>•</span>
                <span>Mobile: <strong className="font-mono text-foreground">{sub.mobileNumber}</strong></span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Pending Review State */}
      {status === "submitted" && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="py-10 text-center space-y-3">
            <div className="mx-auto h-14 w-14 rounded-full bg-amber-500/15 text-amber-600 flex items-center justify-center">
              <Clock className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold">Documents Submitted — Under Review</h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Our admin team has received your PAN Card and Aadhaar documents. You will receive an email notification as soon as your KYC is approved.
            </p>
            {sub && (
              <div className="inline-flex flex-wrap justify-center gap-3 pt-2 text-xs text-muted-foreground">
                <span>Submitted: <strong className="text-foreground">{new Date(sub.createdAt).toLocaleString()}</strong></span>
                <span>•</span>
                <span>PAN: <strong className="font-mono text-foreground">{sub.panNumber}</strong></span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Rejected Banner */}
      {status === "rejected" && data?.kycRejectionReason && (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" />
          <AlertDescription>
            <strong>Previous KYC Rejected:</strong> {data.kycRejectionReason}. Please upload clear documents below and re-submit.
          </AlertDescription>
        </Alert>
      )}

      {/* Submission Form (shown when pending or rejected) */}
      {(status === "pending" || status === "rejected") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-indigo-500" />
              Submit Identity &amp; Business Documents
            </CardTitle>
            <CardDescription>
              All uploaded documents are stored privately in encrypted cloud storage and used strictly for TRAI telecom verification.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="kyc-fullname" className="flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-muted-foreground" />
                    Full Name (as on PAN Card) *
                  </Label>
                  <Input
                    id="kyc-fullname"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Somnath Das"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="kyc-company" className="flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                    Company / Business Name (Optional)
                  </Label>
                  <Input
                    id="kyc-company"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. CallingAI Technologies"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="kyc-mobile" className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                    Mobile Number *
                  </Label>
                  <Input
                    id="kyc-mobile"
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="+919876543210"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="kyc-pan" className="flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                    PAN Card Number *
                  </Label>
                  <Input
                    id="kyc-pan"
                    required
                    maxLength={10}
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                    placeholder="ABCDE1234F"
                    className="font-mono uppercase"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="kyc-aadhaar" className="flex items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                    Aadhaar Number (12 digits) *
                  </Label>
                  <Input
                    id="kyc-aadhaar"
                    required
                    maxLength={14}
                    value={aadhaarNumber}
                    onChange={(e) => setAadhaarNumber(e.target.value.replace(/[^\d\s]/g, ""))}
                    placeholder="1234 5678 9012"
                    className="font-mono"
                  />
                </div>
              </div>

              {/* 3 Document Upload Boxes */}
              <div className="space-y-2">
                <Label>Upload Clear Photos or PDFs (Max 8 MB each) *</Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <UploadCard
                    id="kyc-pan-file"
                    label="PAN Card *"
                    hint="Click to upload JPG, PNG or PDF"
                    file={panDoc}
                    onSelect={setPanDoc}
                  />
                  <UploadCard
                    id="kyc-aadhaar-front"
                    label="Aadhaar Card — Front *"
                    hint="Front side with photo & number"
                    file={aadhaarFront}
                    onSelect={setAadhaarFront}
                  />
                  <UploadCard
                    id="kyc-aadhaar-back"
                    label="Aadhaar Card — Back *"
                    hint="Back side with address"
                    file={aadhaarBack}
                    onSelect={setAadhaarBack}
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end">
                <Button
                  type="submit"
                  disabled={submitting}
                  className="bg-gradient-to-r from-indigo-600 to-emerald-600 hover:opacity-95 text-white px-6"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 mr-2" />
                  )}
                  {submitting ? "Uploading Documents..." : "Submit KYC for Approval"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
