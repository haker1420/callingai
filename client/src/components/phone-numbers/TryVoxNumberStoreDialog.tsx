import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Search, Phone, Sparkles, Loader2, CheckCircle2, Coins, Globe, Zap } from "lucide-react";

interface TryVoxNumberStoreDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface InventoryNumber {
  e164: string;
  country: string;
  region: string;
  type: string;
  capabilities?: { voice?: boolean; sms?: boolean };
}

export function TryVoxNumberStoreDialog({ open, onOpenChange }: TryVoxNumberStoreDialogProps) {
  const { toast } = useToast();
  const [country, setCountry] = useState("IN");
  const [contains, setContains] = useState("");
  const [label, setLabel] = useState("");
  const [numbers, setNumbers] = useState<InventoryNumber[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [buyingNumber, setBuyingNumber] = useState<string | null>(null);

  const { data: storeCfg } = useQuery<{
    enabled: boolean;
    priceCredits: number;
    countries: Array<{ code: string; name: string; dialCode: string }>;
  }>({
    queryKey: ["/api/tryvox/store/config"],
    enabled: open,
  });

  const runSearch = async (targetCountry = country, query = contains) => {
    setSearching(true);
    setSearchError(null);
    try {
      const qs = new URLSearchParams({ country: targetCountry });
      if (query.trim()) qs.set("contains", query.trim());
      const res = await apiRequest("GET", `/api/tryvox/store/search?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not load available numbers");
      }
      setNumbers(data.numbers || []);
    } catch (err: any) {
      setNumbers([]);
      setSearchError(err?.message || "Failed to load inventory");
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (open && storeCfg?.enabled) {
      runSearch(country, "");
    }
  }, [open, storeCfg?.enabled]);

  const buyMutation = useMutation({
    mutationFn: async (num: InventoryNumber) => {
      setBuyingNumber(num.e164);
      const res = await apiRequest("POST", "/api/tryvox/store/buy", {
        e164: num.e164,
        country: num.country || country,
        label: label.trim() || `${num.region || "Business"} Line`,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Purchase failed");
      }
      return data;
    },
    onSuccess: (data) => {
      setBuyingNumber(null);
      queryClient.invalidateQueries({ queryKey: ["/api/phone-numbers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dialer/config"] });
      toast({
        title: "Phone Number Activated!",
        description: `${data.phoneNumber?.phoneNumber} is now live and ready for AI & Human Dialer calls.`,
      });
      onOpenChange(false);
    },
    onError: (err: any) => {
      setBuyingNumber(null);
      toast({
        title: "Could not purchase number",
        description: err?.message || "Please check your credit balance and try again.",
        variant: "destructive",
      });
    },
  });

  const priceCredits = storeCfg?.priceCredits ?? 249;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-500 flex items-center justify-center text-white">
              <Zap className="h-4 w-4" />
            </div>
            Instant Phone Number Store
          </DialogTitle>
          <DialogDescription>
            Search live available numbers and activate instantly with CallingAI credits — ready for Inbound AI, Outbound Campaigns &amp; Human Dialer in 5 seconds.
          </DialogDescription>
        </DialogHeader>

        {storeCfg && !storeCfg.enabled ? (
          <div className="rounded-xl border border-dashed p-8 text-center space-y-2 my-4">
            <Phone className="h-9 w-9 mx-auto text-muted-foreground" />
            <p className="font-semibold text-sm">Instant Number Store Not Enabled Yet</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Ask your platform administrator to connect TryVox Master API credentials in Admin → Settings → TryVox Master Telephony.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 overflow-hidden flex-1">
            {/* Search & Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-muted/30 p-3 rounded-xl border">
              <div className="sm:col-span-4">
                <Select
                  value={country}
                  onValueChange={(v) => {
                    setCountry(v);
                    runSearch(v, contains);
                  }}
                >
                  <SelectTrigger>
                    <Globe className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(storeCfg?.countries || [{ code: "IN", name: "India (+91)", dialCode: "+91" }]).map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-5 relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-2.5" />
                <Input
                  value={contains}
                  onChange={(e) => setContains(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runSearch(country, contains)}
                  placeholder="Contains digits (e.g. 80, 99)..."
                  className="pl-9"
                />
              </div>
              <div className="sm:col-span-3">
                <Button
                  type="button"
                  onClick={() => runSearch(country, contains)}
                  disabled={searching}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {searching ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <Search className="h-4 w-4 mr-1.5" />}
                  Search
                </Button>
              </div>
            </div>

            {/* Optional Friendly Label + Price Info */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 flex-1 max-w-sm">
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Optional label (e.g. Sales Hotline)"
                  className="h-8 text-xs"
                />
              </div>
              <div className="flex items-center gap-2 text-xs flex-wrap">
                <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30 px-2.5 py-1">
                  <Coins className="h-3.5 w-3.5 mr-1" />
                  {priceCredits} Credits / 28 Days
                </Badge>
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 px-2.5 py-1">
                  <Sparkles className="h-3 w-3 mr-1" />
                  Auto-renews every 28 days
                </Badge>
              </div>
            </div>

            {/* Results Grid */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-2 min-h-[260px]">
              {searching ? (
                <div className="flex flex-col items-center justify-center py-14 gap-2 text-muted-foreground">
                  <Loader2 className="h-7 w-7 animate-spin text-indigo-500" />
                  <p className="text-xs">Fetching live available numbers...</p>
                </div>
              ) : searchError ? (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center text-xs text-destructive">
                  {searchError}
                </div>
              ) : numbers.length === 0 ? (
                <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
                  No numbers matched your search. Try clearing the digits filter or selecting another country.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {numbers.map((num) => {
                    const isBuying = buyingNumber === num.e164;
                    return (
                      <div
                        key={num.e164}
                        className="rounded-xl border bg-card hover:border-indigo-500/50 transition-all p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="font-mono font-bold text-sm text-foreground truncate">
                            {num.e164}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] text-muted-foreground capitalize">
                              {num.region || num.country} • {num.type}
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" /> Voice &amp; AI
                            </span>
                          </div>
                        </div>

                        <Button
                          size="sm"
                          disabled={Boolean(buyingNumber)}
                          onClick={() => buyMutation.mutate(num)}
                          className="shrink-0 rounded-lg bg-gradient-to-r from-indigo-600 to-emerald-600 hover:opacity-95 text-white text-xs font-semibold"
                        >
                          {isBuying ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                          ) : null}
                          {isBuying ? "Activating..." : `Buy (${priceCredits} cr)`}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
