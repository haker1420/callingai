import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Shield, ArrowRight, CheckCircle2, Clock, AlertTriangle, FileText } from "lucide-react";

interface KycMeData {
  kycStatus: "pending" | "submitted" | "approved" | "rejected";
  kycSubmitted?: boolean;
  kycVerified?: boolean;
  kycRejectionReason?: string | null;
}

export function KycRequiredPopup() {
  const [location, setLocation] = useLocation();
  const [dismissed, setDismissed] = useState(false);

  const { data: user } = useQuery<any>({
    queryKey: ["/api/auth/me"],
  });

  const isEligibleUser = Boolean(user && !user.isEmployee && user.role !== "admin" && user.role !== "super_admin");

  const { data: kyc } = useQuery<KycMeData>({
    queryKey: ["/api/kyc/me"],
    enabled: isEligibleUser,
  });

  // Reset dismissal when navigating to call/phone/dialer pages so user is clearly reminded
  useEffect(() => {
    if (
      location.startsWith("/app/dialer") ||
      location.startsWith("/app/outgoing-calls") ||
      location.startsWith("/app/phone-numbers")
    ) {
      setDismissed(false);
    }
  }, [location]);

  if (!isEligibleUser || !kyc || kyc.kycVerified || kyc.kycStatus === "approved") {
    return null;
  }

  const isOnKycPage = location.startsWith("/app/kyc");
  const isSubmitted = kyc.kycStatus === "submitted";
  const isRejected = kyc.kycStatus === "rejected";
  const showModal = !isOnKycPage && !isSubmitted && !dismissed;

  return (
    <>
      {/* Persistent sleek top bar on non-KYC pages until verified */}
      {!isOnKycPage && (
        <div
          className={`px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 border-b ${
            isSubmitted
              ? "bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200"
              : isRejected
                ? "bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-200"
                : "bg-indigo-500/10 border-indigo-500/25 text-indigo-900 dark:text-indigo-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {isSubmitted ? (
              <Clock className="h-4 w-4 text-amber-500 shrink-0" />
            ) : isRejected ? (
              <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0" />
            ) : (
              <Shield className="h-4 w-4 text-indigo-500 shrink-0" />
            )}
            <span className="font-medium">
              {isSubmitted
                ? "Your KYC documents are under Admin review. You will be notified by email once approved."
                : isRejected
                  ? `KYC Rejected: ${kyc.kycRejectionReason || "Please re-submit clear PAN & Aadhaar photos."}`
                  : "Complete your 2-minute KYC Verification (PAN + Aadhaar) to unlock AI Calling, Human Dialer & +91 Numbers."}
            </span>
          </div>
          {!isSubmitted && (
            <Button
              size="sm"
              onClick={() => setLocation("/app/kyc")}
              className="h-7 px-3 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded-full"
            >
              {isRejected ? "Re-submit KYC" : "Verify KYC Now"}
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
        </div>
      )}

      {/* High-Trust Modal Popup */}
      <Dialog open={showModal} onOpenChange={(open) => !open && setDismissed(true)}>
        <DialogContent className="sm:max-w-md border-indigo-500/25">
          <DialogHeader className="space-y-3">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-emerald-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25">
              <Shield className="h-7 w-7" />
            </div>
            <div className="text-center space-y-1.5">
              <Badge
                className={
                  isRejected
                    ? "bg-rose-500/15 text-rose-600 border-rose-500/30"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30"
                }
              >
                {isRejected ? "KYC Re-submission Required" : "Action Required • KYC Pending"}
              </Badge>
              <DialogTitle className="text-xl font-bold">
                {isRejected ? "Your KYC Needs Correction" : "Verify Your Account KYC"}
              </DialogTitle>
              <DialogDescription className="text-sm">
                {isRejected
                  ? kyc.kycRejectionReason || "Your previous KYC could not be approved. Please upload clear photos and re-submit."
                  : "As per Indian telecom (TRAI) rules, please complete a quick one-time KYC to activate AI Voice Calling, Human Dialer, and Instant +91 Numbers."}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="rounded-xl border bg-muted/30 p-3.5 space-y-2 my-1">
            <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-indigo-500" />
              What you need (takes 60 seconds):
            </div>
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                PAN Card Number &amp; Clear Photo / PDF
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                Aadhaar Card — Both Sides (Front &amp; Back)
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                Active Mobile Number (instant email alert once approved)
              </li>
            </ul>
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2 pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDismissed(true)}
              className="w-full sm:w-auto text-muted-foreground"
            >
              Later
            </Button>
            <Button
              onClick={() => {
                setDismissed(true);
                setLocation("/app/kyc");
              }}
              className="w-full sm:flex-1 bg-gradient-to-r from-indigo-600 to-emerald-600 hover:opacity-95 text-white font-semibold shadow-md"
              data-testid="button-kyc-popup-redirect"
            >
              {isRejected ? "Re-submit KYC Now" : "Complete KYC Now"}
              <ArrowRight className="h-4 w-4 ml-1.5" />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
