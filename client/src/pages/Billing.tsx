/**
 * ============================================================
 * © 2025 Diploy — a brand of Bisht Technologies Private Limited
 * Original Author: BTPL Engineering Team
 * Website: https://diploy.in
 * Contact: cs@diploy.in
 *
 * Distributed under the Envato / CodeCanyon License Agreement.
 * Licensed to the purchaser for use as defined by the
 * Envato Market (CodeCanyon) Regular or Extended License.
 *
 * You are NOT permitted to redistribute, resell, sublicense,
 * or share this source code, in whole or in part.
 * Respect the author's rights and Envato licensing terms.
 * ============================================================
 */
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreditCard, Download, Plus, Loader2, Check, Crown, Calendar, AlertCircle, Wallet, Coins, Receipt, TrendingUp, Sparkles, ArrowUpRight, Clock, Globe, FileText, ChevronLeft, ChevronRight, Video, Play, Building2, Send } from "lucide-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/components/DemoModeBanner";
import { formatDistanceToNow, format } from "date-fns";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useState, useEffect, useMemo } from "react";
import { useSearch, useLocation } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CreditPurchaseDialog } from "@/components/CreditPurchaseDialog";
import { useTranslation } from 'react-i18next';
import TransactionHistory from "@/pages/TransactionHistory";
import { formatMinutes } from "@/components/AudioQualitySelector";
import { UpgradePlansContent } from "@/pages/Upgrade";
import { usePlatformCurrency } from "@/hooks/usePlatformCurrency";

type GatewayType = 'stripe' | 'razorpay' | 'paypal' | 'paystack' | 'mercadopago';

interface CurrencyOption {
  code: string;
  symbol: string;
  name: string;
  gateways: GatewayType[];
}

interface PaymentGatewayConfig {
  stripeEnabled: boolean;
  razorpayEnabled: boolean;
  paypalEnabled: boolean;
  paystackEnabled: boolean;
  mercadopagoEnabled: boolean;
  stripePublicKey?: string;
  stripeCurrency?: string;
  stripeCurrencySymbol?: string;
  stripeCurrencyLocked?: boolean;
  razorpayKeyId?: string;
  razorpayCurrency?: string;
  razorpayCurrencySymbol?: string;
  paypalClientId?: string;
  paypalCurrency?: string;
  paypalCurrencySymbol?: string;
  paypalMode?: string;
  paystackPublicKey?: string;
  paystackCurrency?: string;
  paystackCurrencySymbol?: string;
  paystackCurrencies?: string[];
  paystackDefaultCurrency?: string;
  mercadopagoPublicKey?: string;
  mercadopagoCurrency?: string;
  mercadopagoCurrencySymbol?: string;
  mercadopagoCurrencies?: string[];
}

interface User {
  credits: number;
  planId: string | null;
  email?: string;
}

interface Plan {
  id: string;
  name: string;
  displayName: string;
  description: string;
  monthlyPrice: string;
  yearlyPrice: string | null;
  razorpayMonthlyPrice: string | null;
  razorpayYearlyPrice: string | null;
  maxAgents: number;
  maxCampaigns: number;
  maxContactsPerCampaign: number;
  includedCredits: number;
}

interface UserSubscription {
  id: string;
  planId: string;
  stripeSubscriptionId: string | null;
  razorpaySubscriptionId: string | null;
  paypalSubscriptionId: string | null;
  paystackSubscriptionCode: string | null;
  paystackEmailToken: string | null;
  mercadopagoSubscriptionId: string | null;
  status: string;
  billingPeriod: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  plan: Plan;
}

interface CreditPackage {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: string;
  razorpayPrice: string | null;
  paypalPrice: string | null;
  paystackPrice: string | null;
  mercadopagoPrice: string | null;
  isActive: boolean;
  stripePriceId: string | null;
}

interface CreditTransaction {
  id: string;
  type: string;
  amount: number;
  description: string;
  createdAt: string;
  stripePaymentId: string | null;
}

export default function Billing() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const { currencySymbol: adminCurrencySymbol, currencyCode: adminCurrencyCode } = usePlatformCurrency();
  const [isVideoOpen, setIsVideoOpen] = useState(false);
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [loadingCheckout, setLoadingCheckout] = useState<string | null>(null);
  const [purchaseDialogOpen, setPurchaseDialogOpen] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string>("");
  const [activeTab, setActiveTab] = useState("packs");
  const [transactionPage, setTransactionPage] = useState(0);
  const transactionPageSize = 10;
  const [enterpriseDialogOpen, setEnterpriseDialogOpen] = useState(false);
  const [enterpriseForm, setEnterpriseForm] = useState({
    name: "",
    company: "",
    email: "",
    phone: "",
    estimatedCredits: "50,000+ Credits / month",
    message: "",
  });
  const [submittingEnterprise, setSubmittingEnterprise] = useState(false);

  const handleEnterpriseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enterpriseForm.name.trim() || !enterpriseForm.email.trim() || !enterpriseForm.phone.trim()) {
      toast({
        title: "Missing Details",
        description: "Please enter your name, email, and phone number.",
        variant: "destructive",
      });
      return;
    }
    setSubmittingEnterprise(true);
    try {
      const res = await apiRequest("POST", "/api/enterprise-inquiry", {
        ...enterpriseForm,
        userId: user?.id || null,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send inquiry");
      toast({
        title: "Enterprise Inquiry Sent!",
        description: "Our sales team will reach out to you shortly with custom volume pricing.",
      });
      setEnterpriseDialogOpen(false);
      setEnterpriseForm({
        name: "",
        company: "",
        email: "",
        phone: "",
        estimatedCredits: "50,000+ Credits / month",
        message: "",
      });
    } catch (err: any) {
      toast({
        title: "Error",
        description: err?.message || "Could not submit enterprise inquiry",
        variant: "destructive",
      });
    } finally {
      setSubmittingEnterprise(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const tab = params.get("tab");
    if (tab === "history" || tab === "credits") {
      setActiveTab("history");
    } else {
      setActiveTab("packs");
    }
  }, [searchString]);

  const handleTabChange = (value: string) => {
    setActiveTab(value);
    if (value === "packs") {
      setLocation("/app/billing");
    } else {
      setLocation(`/app/billing?tab=${value}`);
    }
  };

  const { data: transactions, isLoading: transactionsLoading } = useQuery<CreditTransaction[]>({
    queryKey: ["/api/credit-transactions"],
  });

  const totalTransactionPages = transactions ? Math.ceil(transactions.length / transactionPageSize) : 0;
  
  useEffect(() => {
    if (transactions && transactionPage >= totalTransactionPages && totalTransactionPages > 0) {
      setTransactionPage(totalTransactionPages - 1);
    }
  }, [transactions, transactionPage, totalTransactionPages]);

  const currencySymbols: Record<string, string> = {
    'USD': '$', 'EUR': '€', 'GBP': '£', 'CAD': 'C$', 'AUD': 'A$',
    'JPY': '¥', 'INR': '₹', 'BRL': 'R$', 'MXN': '$', 'CHF': 'CHF',
    'NGN': '₦', 'GHS': '₵', 'ZAR': 'R', 'KES': 'KSh',
    'ARS': '$', 'CLP': '$', 'COP': '$', 'PEN': 'S/', 'UYU': '$'
  };

  const currencyNames: Record<string, string> = {
    'USD': 'US Dollar', 'EUR': 'Euro', 'GBP': 'British Pound', 'CAD': 'Canadian Dollar',
    'AUD': 'Australian Dollar', 'JPY': 'Japanese Yen', 'INR': 'Indian Rupee',
    'BRL': 'Brazilian Real', 'MXN': 'Mexican Peso', 'CHF': 'Swiss Franc',
    'NGN': 'Nigerian Naira', 'GHS': 'Ghanaian Cedi', 'ZAR': 'South African Rand',
    'KES': 'Kenyan Shilling', 'ARS': 'Argentine Peso', 'CLP': 'Chilean Peso',
    'COP': 'Colombian Peso', 'PEN': 'Peruvian Sol', 'UYU': 'Uruguayan Peso'
  };

  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  const { data: paymentGateway, isLoading: gatewayLoading } = useQuery<PaymentGatewayConfig>({
    queryKey: ["/api/settings/payment-gateway"],
  });

  const { data: plans, isLoading: plansLoading } = useQuery<Plan[]>({
    queryKey: ["/api/plans"],
  });

  const { data: subscription, isLoading: subscriptionLoading } = useQuery<UserSubscription | null>({
    queryKey: ["/api/user-subscription"],
  });

  const { data: packages, isLoading: packagesLoading } = useQuery<CreditPackage[]>({
    queryKey: ["/api/credit-packages"],
  });

  const availableCurrencies = useMemo((): CurrencyOption[] => {
    if (!paymentGateway) return [];
    
    const currencyMap = new Map<string, GatewayType[]>();
    
    if (paymentGateway.stripeEnabled && paymentGateway.stripeCurrency) {
      const curr = paymentGateway.stripeCurrency.toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), 'stripe']);
    }
    
    if (paymentGateway.razorpayEnabled) {
      currencyMap.set('INR', [...(currencyMap.get('INR') || []), 'razorpay']);
    }
    
    if (paymentGateway.paypalEnabled) {
      const curr = (paymentGateway.paypalCurrency || 'USD').toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), 'paypal']);
    }
    
    if (paymentGateway.paystackEnabled) {
      const curr = (paymentGateway.paystackCurrency || 'NGN').toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), 'paystack']);
    }
    
    if (paymentGateway.mercadopagoEnabled) {
      const curr = (paymentGateway.mercadopagoCurrency || 'BRL').toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), 'mercadopago']);
    }
    
    return Array.from(currencyMap.entries()).map(([code, gateways]) => ({
      code,
      symbol: currencySymbols[code] || code,
      name: currencyNames[code] || code,
      gateways
    }));
  }, [paymentGateway]);

  const getGatewayForCurrency = (currencyCode: string): GatewayType | null => {
    const currency = availableCurrencies.find(c => c.code === currencyCode);
    if (!currency || currency.gateways.length === 0) return null;
    if (currency.gateways.includes('stripe')) return 'stripe';
    return currency.gateways[0];
  };

  const getPackagePrice = (pkg: CreditPackage, currencyCode: string): { price: string; symbol: string } => {
    const effectiveCurrency = currencyCode || adminCurrencyCode || 'INR';
    const gateway = getGatewayForCurrency(effectiveCurrency);
    const symbol = adminCurrencySymbol || currencySymbols[effectiveCurrency] || '₹';

    if (effectiveCurrency === 'INR' || gateway === 'razorpay') {
      return { price: pkg.razorpayPrice || pkg.price, symbol: adminCurrencySymbol || '₹' };
    }
    switch (gateway) {
      case 'paypal':
        return { price: pkg.paypalPrice || pkg.price, symbol };
      case 'paystack':
        return { price: pkg.paystackPrice || pkg.price, symbol };
      case 'mercadopago':
        return { price: pkg.mercadopagoPrice || pkg.price, symbol };
      default:
        return { price: pkg.razorpayPrice || pkg.price, symbol: adminCurrencySymbol || '₹' };
    }
  };

  useEffect(() => {
    if (paymentGateway && !selectedCurrency) {
      if (paymentGateway.razorpayEnabled) {
        setSelectedCurrency('INR');
      } else if (availableCurrencies.length > 0) {
        setSelectedCurrency(availableCurrencies[0].code);
      } else {
        setSelectedCurrency('INR');
      }
    }
  }, [paymentGateway, availableCurrencies]);

  useEffect(() => {
    const handlePaymentRedirect = async () => {
      const params = new URLSearchParams(window.location.search);
      
      const stripeSessionId = params.get('session_id');
      const stripeSuccess = params.get('success');
      const paypalSubscription = params.get('paypal_subscription');
      const paypalSubscriptionId = params.get('subscription_id');
      const paystackSubscription = params.get('paystack_subscription');
      const paystackCredits = params.get('paystack_credits');
      const mercadopago = params.get('mercadopago');
      const mercadopagoSubscription = params.get('mercadopago_subscription');
      const mercadopagoPreapprovalId = params.get('preapproval_id');
      const reference = params.get('reference');
      const packageId = params.get('package_id');
      const planId = params.get('plan_id');
      const billingPeriod = params.get('billing_period');
      const paymentId = params.get('payment_id');
      
      const clearUrlParams = () => {
        window.history.replaceState({}, '', window.location.pathname);
      };
      
      try {
        if (stripeSuccess === 'true' && stripeSessionId) {
          const response = await apiRequest("POST", "/api/stripe/verify-session", { sessionId: stripeSessionId });
          if (response.ok) {
            toast({
              title: t('billing.toast.paymentSuccess'),
              description: t('billing.toast.paymentSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          }
          clearUrlParams();
        }
        
        else if (paystackSubscription === 'success' && reference) {
          const response = await apiRequest("POST", "/api/paystack/verify-subscription", { reference });
          if (response.ok) {
            toast({
              title: t('billing.toast.subscriptionSuccess'),
              description: t('billing.toast.subscriptionSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          }
          clearUrlParams();
        }
        
        else if (paystackCredits === 'success' && reference && packageId) {
          const response = await apiRequest("POST", "/api/paystack/verify-credits", { reference, packageId });
          if (response.ok) {
            toast({
              title: t('billing.toast.paymentSuccess'),
              description: t('billing.toast.paymentSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          }
          clearUrlParams();
        }
        
        else if (mercadopago === 'success' && paymentId) {
          const response = await apiRequest("POST", "/api/mercadopago/verify-payment", { paymentId });
          if (response.ok) {
            toast({
              title: t('billing.toast.paymentSuccess'),
              description: t('billing.toast.paymentSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          }
          clearUrlParams();
        }
        
        else if (mercadopagoSubscription === 'success' && mercadopagoPreapprovalId && planId) {
          const response = await apiRequest("POST", "/api/mercadopago/confirm-subscription", {
            subscriptionId: mercadopagoPreapprovalId,
            planId,
            billingPeriod: billingPeriod || 'monthly',
          });
          if (response.ok) {
            toast({
              title: t('billing.toast.subscriptionSuccess'),
              description: t('billing.toast.subscriptionSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          } else {
            const error = await response.json();
            throw new Error(error.error || 'Subscription confirmation failed');
          }
          clearUrlParams();
        }
        
        else if (paypalSubscription === 'success' && paypalSubscriptionId && planId) {
          const response = await apiRequest("POST", "/api/paypal/confirm-subscription", {
            subscriptionId: paypalSubscriptionId,
            planId,
            billingPeriod: billingPeriod || 'monthly',
          });
          if (response.ok) {
            toast({
              title: t('billing.toast.subscriptionSuccess'),
              description: t('billing.toast.subscriptionSuccessDesc'),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          } else {
            const error = await response.json();
            throw new Error(error.error || 'Subscription confirmation failed');
          }
          clearUrlParams();
        }
        
        else if (mercadopago === 'failed' || mercadopago === 'pending') {
          toast({
            title: mercadopago === 'pending' ? 'Payment Pending' : 'Payment Failed',
            description: mercadopago === 'pending' ? 'Your payment is being processed.' : 'Your payment could not be completed.',
            variant: mercadopago === 'failed' ? 'destructive' : 'default',
          });
          clearUrlParams();
        }
      } catch (error: any) {
        console.error('Payment verification error:', error);
        toast({
          title: 'Verification Failed',
          description: error.message || 'Could not verify your payment. Please contact support.',
          variant: 'destructive',
        });
        clearUrlParams();
      }
    };
    
    handlePaymentRedirect();
  }, []);

  const cancelMutation = useMutation({
    mutationFn: async () => {
      // Determine which gateway to use based on the subscription
      let endpoint: string;
      if (subscription?.razorpaySubscriptionId) {
        endpoint = "/api/razorpay/cancel-subscription";
      } else if (subscription?.paypalSubscriptionId) {
        endpoint = "/api/paypal/cancel-subscription";
      } else if (subscription?.paystackSubscriptionCode) {
        endpoint = "/api/paystack/cancel-subscription";
      } else if (subscription?.mercadopagoSubscriptionId) {
        endpoint = "/api/mercadopago/cancel-subscription";
      } else {
        endpoint = "/api/stripe/cancel-subscription";
      }
      
      const response = await apiRequest("POST", endpoint);
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to cancel subscription");
      }
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: t('billing.subscriptionCancelled'),
        description: t('billing.subscriptionCancelledMessage'),
      });
      setCancelDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
    },
    onError: (error: any) => {
      toast({
        title: t('billing.cancelFailed'),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handlePurchaseCredits = (packageId: string) => {
    setSelectedPackageId(packageId);
    setPurchaseDialogOpen(true);
  };

  const handlePurchaseSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
  };

  const handleExportTransactions = async () => {
    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers['Authorization'] = authHeader;
      }

      const response = await fetch("/api/credit-transactions/export", {
        headers,
        credentials: 'include',
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: t('billing.exportFailed') }));
        throw new Error(error.message || t('billing.exportFailed'));
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `credit-transactions-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast({
        title: t('billing.exportSuccess', { defaultValue: 'Export Successful' }),
        description: t('billing.exportSuccessDesc', { defaultValue: 'Your transactions have been exported.' }),
      });
    } catch (error: any) {
      toast({
        title: t('billing.exportFailed', { defaultValue: 'Export Failed' }),
        description: error.message || t('billing.exportFailedDesc', { defaultValue: 'Failed to export transactions.' }),
        variant: 'destructive',
      });
    }
  };

  if (userLoading || plansLoading || subscriptionLoading || packagesLoading || transactionsLoading || gatewayLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const currentBalance = user?.credits || 0;
  const hasActiveSubscription = subscription && subscription.status === "active";

  return (
    <div className="space-y-8">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-50 via-slate-100/50 to-indigo-50 dark:from-slate-900/80 dark:via-slate-800/50 dark:to-indigo-950/40 border border-slate-200 dark:border-slate-700/50 p-6 md:p-8">
        <div className="absolute inset-0 bg-grid-slate-200/50 dark:bg-grid-slate-700/20 [mask-image:linear-gradient(0deg,transparent,rgba(255,255,255,0.5))]" />
        <div className="relative flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-slate-700 to-indigo-800 dark:from-slate-600 dark:to-indigo-700 flex items-center justify-center shadow-lg shadow-slate-500/25 dark:shadow-indigo-500/20">
              <Wallet className="h-7 w-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-bold text-foreground">{t('billing.title')}</h1>
              <p className="text-muted-foreground mt-0.5">{t('billing.subtitle')}</p>
            </div>
          </div>
          {isDemoMode && (
            <Button
              variant="outline"
              onClick={() => setIsVideoOpen(true)}
              className="bg-white/80 dark:bg-white/10 hover:bg-white text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-700 font-semibold shadow"
              data-testid="button-watch-demo-billing"
            >
              <Video className="h-4 w-4 mr-2 text-indigo-600 dark:text-indigo-400" />
              <span>Watch Demo Video</span>
            </Button>
          )}
        </div>

        <div className="relative mt-6 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white/80 dark:bg-slate-800/60 backdrop-blur-sm rounded-xl p-4 border border-slate-200/50 dark:border-slate-700/50">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              <div className="text-2xl font-bold text-slate-700 dark:text-slate-200" data-testid="text-header-balance">{formatMinutes(currentBalance)}</div>
            </div>
            <div className="text-slate-600/70 dark:text-slate-400/70 text-sm">{t('billing.currentBalance')}</div>
          </div>
          <div className="bg-white/80 dark:bg-slate-800/60 backdrop-blur-sm rounded-xl p-4 border border-slate-200/50 dark:border-slate-700/50">
            <div className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <div className="text-2xl font-bold text-indigo-700 dark:text-indigo-300">Lifetime Model</div>
            </div>
            <div className="text-indigo-600/70 dark:text-indigo-400/70 text-sm">Credits Never Expire</div>
          </div>
          <div className="bg-white/80 dark:bg-slate-800/60 backdrop-blur-sm rounded-xl p-4 border border-slate-200/50 dark:border-slate-700/50">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              <div className="text-2xl font-bold text-slate-700 dark:text-slate-200">{transactions?.length || 0}</div>
            </div>
            <div className="text-slate-600/70 dark:text-slate-400/70 text-sm">{t('billing.transactions')}</div>
          </div>
          <div className="bg-white/80 dark:bg-slate-800/60 backdrop-blur-sm rounded-xl p-4 border border-slate-200/50 dark:border-slate-700/50">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 capitalize">{subscription?.status || t('common.active')}</div>
            </div>
            <div className="text-emerald-600/70 dark:text-emerald-400/70 text-sm">{t('common.status')}</div>
          </div>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="mb-6">
          <TabsTrigger value="packs" className="gap-2" data-testid="tab-packs">
            <Coins className="h-4 w-4" />
            Lifetime Credit Packages
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-2" data-testid="tab-history">
            <FileText className="h-4 w-4" />
            {t('billing.transactionHistory') || 'Transaction History'}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="packs" className="space-y-8">
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-50 via-white to-indigo-50/50 dark:from-slate-900 dark:via-slate-800/80 dark:to-indigo-950/30 border border-slate-200 dark:border-slate-700/50 p-6 md:p-8">
            <div className="absolute inset-0 bg-grid-slate-200/50 dark:bg-grid-slate-700/20 [mask-image:linear-gradient(0deg,transparent,rgba(255,255,255,0.5))]" />
            <div className="relative">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6 mb-6">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-600 dark:from-emerald-600 dark:to-emerald-700 flex items-center justify-center shadow-lg shadow-emerald-500/25 dark:shadow-emerald-600/20">
                    <Coins className="h-7 w-7 text-white" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">AI Calling Credits & Packages</h2>
                    <p className="text-slate-600 dark:text-slate-400 text-sm">Manage lifetime calling credits to power your live AI voice agents</p>
                  </div>
                </div>
                
                {availableCurrencies.length > 1 && (
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 text-muted-foreground" />
                    <Select value={selectedCurrency} onValueChange={setSelectedCurrency}>
                      <SelectTrigger className="w-[140px] bg-white/80 dark:bg-slate-800/60" data-testid="select-billing-currency">
                        <SelectValue placeholder="Currency" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableCurrencies.map((currency) => (
                          <SelectItem key={currency.code} value={currency.code}>
                            {currency.symbol} {currency.code}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {AuthStorage.getUser()?.role === 'admin' && (
                <div className="mb-6 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Crown className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-semibold text-indigo-900 dark:text-indigo-200">
                        Super Admin / Platform Owner (Unlimited Access)
                      </p>
                      <p className="text-indigo-700 dark:text-indigo-300 mt-0.5">
                        You have unlimited calling credits and bypass billing limitations. Below is what your customers see to top up their credit packages.
                      </p>
                    </div>
                  </div>
                  <Button 
                    size="sm" 
                    onClick={() => setLocation("/admin")}
                    className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                  >
                    Open Admin Dashboard
                  </Button>
                </div>
              )}

              <div className="bg-white/60 dark:bg-slate-800/60 backdrop-blur-sm rounded-xl p-6 border border-slate-200/50 dark:border-slate-700/50 mb-8">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
                  <div className="flex items-center gap-6">
                    <div className="h-20 w-20 rounded-2xl bg-gradient-to-br from-indigo-600 to-purple-700 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                      <Wallet className="h-10 w-10 text-white" />
                    </div>
                    <div>
                      {AuthStorage.getUser()?.role === 'admin' ? (
                        <>
                          <div className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">AI Calling Credits Balance</div>
                          <div className="flex items-baseline gap-3">
                            <div className="text-5xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                              Unlimited
                            </div>
                            <span className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
                              (Super Admin Owner)
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                            <span>Low Cost: 1 cr/min • Standard: 1.5 cr/min • High Audio (HD): 2 cr/min • Mobile Number Rental: 249 cr / 28 days. Clients purchase lifetime credit packs in INR.</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">AI Calling Credits Balance</div>
                          <div className="flex items-baseline gap-3">
                            <div className="text-5xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100" data-testid="text-credit-balance">
                              {formatMinutes(currentBalance)}
                            </div>
                            <span className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
                              Credits Available
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 flex items-center gap-1.5 flex-wrap">
                            <Sparkles className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                            <span>
                              Low Cost: <strong>1 credit/min</strong> • Standard: <strong>1.5 credits/min</strong> • High Audio (HD): <strong>2 credits/min</strong> • Mobile Number Rental: <strong>249 credits / 28 days</strong> (auto-renews every 28 days).
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  {AuthStorage.getUser()?.role === 'admin' ? (
                    <Button 
                      size="lg" 
                      onClick={() => setLocation("/admin")}
                      className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white shadow-lg shadow-indigo-500/25 font-semibold"
                    >
                      <Crown className="h-5 w-5 mr-2" />
                      Admin Control Panel
                    </Button>
                  ) : (
                    <Button 
                      size="lg" 
                      onClick={() => packages && packages[0] && handlePurchaseCredits(packages[0].id)}
                      disabled={!!loadingCheckout}
                      className="bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-emerald-600 dark:to-emerald-700 shadow-lg shadow-emerald-500/25 font-semibold"
                      data-testid="button-recharge-credits"
                    >
                      <Plus className="h-5 w-5 mr-2" />
                      Buy Calling Credits
                    </Button>
                  )}
                </div>
              </div>

              {packages && packages.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                        <TrendingUp className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                        Lifetime AI Calling Credit Packages
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Pay once. No monthly subscriptions. Credits never expire and are only deducted during live AI calls.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
                      <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30 font-semibold">
                        Mobile Number Rental: 249 Credits / 28 Days
                      </Badge>
                      <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30 font-semibold">
                        Lifetime Validity
                      </Badge>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {packages.map((pkg, index) => {
                      const priceInfo = getPackagePrice(pkg, selectedCurrency);
                      const displayPrice = parseFloat(priceInfo.price);
                      const currencySymbol = priceInfo.symbol;
                      const isPopular = index === 1;
                      const lowMins = Math.floor(pkg.credits / 1);
                      const midMins = Math.floor(pkg.credits / 1.5);
                      const hdMins = Math.floor(pkg.credits / 2);

                      const planPerks: string[][] = [
                        [
                          `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                          "Inbound & Outbound AI Voice Calls",
                          "Built-in Appointment Booking & Auto Hangup",
                          "Lifetime validity — credits never expire",
                        ],
                        [
                          `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                          "Bulk Campaigns & Visual Flow Builder",
                          "Live Human Call Transfer + Recordings",
                          "Developer REST API & Signed Webhooks",
                        ],
                        [
                          `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                          "All 3 Audio Tiers (Low 1x / Mid 1.5x / HD 2x)",
                          "Live Mid-Call Custom Database API Tools",
                          "Priority WhatsApp & Technical Support",
                        ],
                        [
                          `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                          "Unlimited AI Agents, Flows & Knowledge Bases",
                          "Multi-Branch & Agency High-Volume Ready",
                          "Dedicated Onboarding & Prompt Tuning Help",
                        ],
                        [
                          `Up to ${lowMins.toLocaleString()} Low / ${midMins.toLocaleString()} Mid / ${hdMins.toLocaleString()} HD mins`,
                          "Lowest Per-Credit Cost (Best Volume Discount)",
                          "Full API, Webhooks & Live Mid-Call Tools",
                          "Priority SLA & Dedicated Engineering Support",
                        ],
                      ];
                      const perks = planPerks[index] || planPerks[0];
                      const saveBadges = [null, "Save 7%", "Save 14%", "Save 19%", "Save 25%"];
                      const saveBadge = saveBadges[index] || null;
                      
                      return (
                        <div 
                          key={pkg.id} 
                          className={`relative bg-white dark:bg-slate-800/80 rounded-xl border overflow-hidden transition-all duration-200 hover:shadow-lg flex flex-col justify-between ${
                            isPopular 
                              ? "ring-2 ring-indigo-500 dark:ring-indigo-400 border-indigo-200 dark:border-indigo-800" 
                              : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600"
                          }`}
                          data-testid={`card-package-${pkg.name.toLowerCase().replace(/\s+/g, "-")}`}
                        >
                          {isPopular && (
                            <div className="absolute top-0 left-0 right-0 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white text-xs font-medium py-1.5 text-center">
                              <Sparkles className="h-3 w-3 inline mr-1" />
                              Most Popular
                            </div>
                          )}
                          <div className={`p-5 flex-1 flex flex-col justify-between ${isPopular ? 'pt-9' : ''}`}>
                            <div>
                              <div className="flex items-start justify-between mb-3">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="text-lg font-bold text-slate-800 dark:text-slate-100">{pkg.name}</h4>
                                    {saveBadge && (
                                      <Badge variant="secondary" className="text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-0">
                                        {saveBadge}
                                      </Badge>
                                    )}
                                  </div>
                                  {pkg.description && (
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{pkg.description}</p>
                                  )}
                                </div>
                                <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                                  isPopular 
                                    ? 'bg-indigo-100 dark:bg-indigo-900/50' 
                                    : 'bg-slate-100 dark:bg-slate-700/50'
                                }`}>
                                  <Coins className={`h-5 w-5 ${
                                    isPopular 
                                      ? 'text-indigo-600 dark:text-indigo-400' 
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`} />
                                </div>
                              </div>
                              
                              <div className="mb-4 pb-3 border-b border-slate-100 dark:border-slate-700/60">
                                <div className="text-3xl font-bold text-slate-900 dark:text-slate-100">
                                  {currencySymbol}{displayPrice.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                </div>
                                <div className="flex items-center gap-2 mt-1.5">
                                  <span className="text-xl font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                    {pkg.credits.toLocaleString()}
                                  </span>
                                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Lifetime Credits</span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                                  {currencySymbol}{(displayPrice / pkg.credits).toFixed(2)} / credit • Never expires
                                </div>
                              </div>

                              <div className="space-y-2 mb-5 text-xs text-slate-600 dark:text-slate-300">
                                {perks.map((perk, pIdx) => (
                                  <div key={pIdx} className="flex items-start gap-2">
                                    <Check className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${pIdx === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-indigo-500'}`} />
                                    <span className={pIdx === 0 ? "font-medium text-slate-800 dark:text-slate-100" : ""}>{perk}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                            
                            <Button 
                              className={`w-full ${
                                isPopular 
                                  ? "bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white" 
                                  : ""
                              }`}
                              variant={isPopular ? "default" : "outline"}
                              onClick={() => handlePurchaseCredits(pkg.id)}
                              disabled={!!loadingCheckout}
                              data-testid={`button-buy-${pkg.name.toLowerCase().replace(/\s+/g, "-")}`}
                            >
                              {loadingCheckout === `package-${pkg.id}` ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <>
                                  Buy {pkg.credits.toLocaleString()} Credits
                                  <ArrowUpRight className="h-4 w-4 ml-1" />
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      );
                    })}

                    {/* 6th Card: Custom Enterprise Inquiry */}
                    <div
                      className="relative bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-xl border border-indigo-500/40 overflow-hidden transition-all duration-200 hover:shadow-xl flex flex-col justify-between"
                      data-testid="card-package-enterprise"
                    >
                      <div className="p-5 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-start justify-between mb-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-lg font-bold text-white">Enterprise</h4>
                                <Badge className="bg-indigo-500/25 text-indigo-200 border-indigo-400/30 text-[10px]">
                                  Custom
                                </Badge>
                              </div>
                              <p className="text-xs text-slate-300 mt-0.5">
                                Tailored high-volume credits, dedicated concurrency &amp; custom integrations
                              </p>
                            </div>
                            <div className="h-10 w-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0">
                              <Building2 className="h-5 w-5 text-indigo-300" />
                            </div>
                          </div>

                          <div className="mb-4 pb-3 border-b border-white/10">
                            <div className="text-3xl font-bold text-white">Custom Pricing</div>
                            <div className="text-sm font-medium text-emerald-300 mt-1.5">
                              50,000+ Credits &amp; Volume Discounts
                            </div>
                            <div className="text-[11px] text-slate-300 mt-1">
                              Custom per-credit rates &amp; invoice billing
                            </div>
                          </div>

                          <div className="space-y-2 mb-5 text-xs text-slate-200">
                            {[
                              "Dedicated SIP Trunks & High Concurrent Channels",
                              "Custom Firebase / CRM / ERP Backend Integration",
                              "Custom Low-Cost STT/LLM/TTS Dedicated Routing",
                              "Dedicated Account Manager & Priority 24/7 SLA",
                            ].map((perk, idx) => (
                              <div key={idx} className="flex items-start gap-2">
                                <Check className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-400" />
                                <span>{perk}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <Button
                          className="w-full bg-white text-slate-900 hover:bg-slate-100 font-semibold"
                          onClick={() => {
                            setEnterpriseForm((prev) => ({
                              ...prev,
                              name: prev.name || user?.name || "",
                              email: prev.email || user?.email || "",
                            }));
                            setEnterpriseDialogOpen(true);
                          }}
                          data-testid="button-enterprise-inquiry"
                        >
                          <Building2 className="h-4 w-4 mr-1.5" />
                          Request Enterprise Quote
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="history" className="space-y-8">
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-50 via-white to-slate-100/50 dark:from-slate-900 dark:via-slate-800/80 dark:to-slate-900/50 border border-slate-200 dark:border-slate-700/50 p-6 md:p-8">
            <div className="absolute inset-0 bg-grid-slate-200/50 dark:bg-grid-slate-700/20 [mask-image:linear-gradient(0deg,transparent,rgba(255,255,255,0.5))]" />
            <div className="relative">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-slate-700 to-slate-800 dark:from-slate-600 dark:to-slate-700 flex items-center justify-center shadow-lg shadow-slate-500/25 dark:shadow-slate-600/20">
                    <Receipt className="h-7 w-7 text-white" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">{t('billing.transactionHistory')}</h2>
                    <p className="text-slate-600 dark:text-slate-400 text-sm">{t('billing.transactionSubtitle') || 'View your credit transactions and payment history'}</p>
                  </div>
                </div>
                <Button 
                  variant="outline" 
                  onClick={handleExportTransactions} 
                  data-testid="button-export-transactions"
                  className="border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  <Download className="h-4 w-4 mr-2" />
                  {t('billing.exportCSV')}
                </Button>
              </div>

              {transactions && transactions.length > 0 ? (
                <>
                  <div className="bg-white dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/50 overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700">
                          <TableHead className="font-semibold uppercase text-xs text-slate-600 dark:text-slate-400 tracking-wider">{t('billing.tableHeaders.type')}</TableHead>
                          <TableHead className="font-semibold uppercase text-xs text-slate-600 dark:text-slate-400 tracking-wider">{t('billing.tableHeaders.description')}</TableHead>
                          <TableHead className="font-semibold uppercase text-xs text-slate-600 dark:text-slate-400 tracking-wider text-right">{t('billing.tableHeaders.amount')}</TableHead>
                          <TableHead className="font-semibold uppercase text-xs text-slate-600 dark:text-slate-400 tracking-wider">{t('billing.tableHeaders.date')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...transactions]
                          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                          .slice(transactionPage * transactionPageSize, (transactionPage + 1) * transactionPageSize)
                          .map((transaction, index, arr) => (
                          <TableRow 
                            key={transaction.id}
                            className={`transition-colors hover:bg-slate-50 dark:hover:bg-slate-700/30 ${
                              index !== arr.length - 1 ? 'border-b border-slate-100 dark:border-slate-700/50' : ''
                            }`}
                          >
                            <TableCell className="py-4">
                              <Badge 
                                variant={transaction.type === "credit" ? "default" : "destructive"}
                                className={`${
                                  transaction.type === "credit" 
                                    ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-900/50 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800" 
                                    : "bg-red-100 text-red-700 hover:bg-red-100 dark:bg-red-900/50 dark:text-red-400 border border-red-200 dark:border-red-800"
                                }`}
                              >
                                {transaction.type === "credit" ? (
                                  <><Plus className="h-3 w-3 mr-1" />{t('billing.credit')}</>
                                ) : (
                                  <>{t('billing.debit')}</>
                                )}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-4">
                              <div className="font-medium text-sm text-slate-800 dark:text-slate-200">{transaction.description}</div>
                              {transaction.stripePaymentId && (
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                                  <CreditCard className="h-3 w-3" />
                                  {transaction.stripePaymentId.substring(0, 20)}...
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="py-4 text-right">
                              <span className={`font-mono text-sm font-bold ${
                                transaction.type === "credit" 
                                  ? "text-emerald-600 dark:text-emerald-400" 
                                  : "text-red-600 dark:text-red-400"
                              }`}>
                                {transaction.type === "credit" ? "+" : "-"}{formatMinutes(Math.abs(transaction.amount))}
                              </span>
                            </TableCell>
                            <TableCell className="py-4">
                              <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                                <Clock className="h-3.5 w-3.5" />
                                {formatDistanceToNow(new Date(transaction.createdAt), { addSuffix: true })}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  
                  {totalTransactionPages > 1 && (
                    <div className="flex items-center justify-between mt-4">
                      <div className="text-sm text-slate-500 dark:text-slate-400">
                        {t('billing.pagination', { 
                          start: transactionPage * transactionPageSize + 1, 
                          end: Math.min((transactionPage + 1) * transactionPageSize, transactions.length),
                          total: transactions.length 
                        })}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setTransactionPage(p => Math.max(0, p - 1))}
                          disabled={transactionPage === 0}
                          data-testid="button-billing-previous-page"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          {t('billing.previous')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setTransactionPage(p => Math.min(p + 1, totalTransactionPages - 1))}
                          disabled={transactionPage >= totalTransactionPages - 1}
                          data-testid="button-billing-next-page"
                        >
                          {t('billing.next')}
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="bg-white/60 dark:bg-slate-800/40 rounded-xl border border-slate-200/50 dark:border-slate-700/50 p-12 text-center">
                  <div className="h-16 w-16 rounded-2xl bg-slate-100 dark:bg-slate-700/50 flex items-center justify-center mx-auto mb-4">
                    <Receipt className="h-8 w-8 text-slate-400 dark:text-slate-500" />
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">{t('billing.noTransactions')}</p>
                </div>
              )}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent data-testid="dialog-cancel-subscription">
          <DialogHeader>
            <DialogTitle>{t('billing.cancelConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('billing.cancelConfirmMessage')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialogOpen(false)}>
              {t('billing.keepSubscription')}
            </Button>
            <Button 
              variant="destructive" 
              onClick={() => cancelMutation.mutate()}
              disabled={cancelMutation.isPending}
              data-testid="button-confirm-cancel"
            >
              {cancelMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t('billing.cancelSubscription')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {selectedPackageId && (
        <CreditPurchaseDialog
          open={purchaseDialogOpen}
          onOpenChange={setPurchaseDialogOpen}
          packageId={selectedPackageId}
          onSuccess={handlePurchaseSuccess}
        />
      )}

      {/* Enterprise Custom Plan Inquiry Modal */}
      <Dialog open={enterpriseDialogOpen} onOpenChange={setEnterpriseDialogOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-indigo-600" />
              Enterprise Custom Credits Inquiry
            </DialogTitle>
            <DialogDescription>
              Tell us your expected call volume or integration needs and our team will prepare a custom high-volume quote.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEnterpriseSubmit} className="space-y-3.5 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Your Name *</Label>
                <Input
                  required
                  value={enterpriseForm.name}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Full name"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Company / Business</Label>
                <Input
                  value={enterpriseForm.company}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, company: e.target.value }))}
                  placeholder="Company name"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Email *</Label>
                <Input
                  type="email"
                  required
                  value={enterpriseForm.email}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="you@company.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Phone / WhatsApp *</Label>
                <Input
                  required
                  value={enterpriseForm.phone}
                  onChange={(e) => setEnterpriseForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="+91 98765 43210"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Estimated Monthly Credits</Label>
              <Input
                value={enterpriseForm.estimatedCredits}
                onChange={(e) => setEnterpriseForm((p) => ({ ...p, estimatedCredits: e.target.value }))}
                placeholder="e.g. 50,000+ Credits / month"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Requirements / Use Case</Label>
              <Textarea
                rows={3}
                value={enterpriseForm.message}
                onChange={(e) => setEnterpriseForm((p) => ({ ...p, message: e.target.value }))}
                placeholder="Tell us about your calling workflow, CRM/Firebase integration, or concurrency requirements..."
              />
            </div>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setEnterpriseDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submittingEnterprise}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {submittingEnterprise ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Send className="h-4 w-4 mr-2" />
                )}
                Submit Enterprise Inquiry
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {isDemoMode && (
        <Dialog open={isVideoOpen} onOpenChange={setIsVideoOpen}>
          <DialogContent className="sm:max-w-[850px] p-2 bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
            <DialogHeader className="p-4 pb-2 text-left">
              <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
                <Play className="h-5 w-5 text-indigo-400 fill-indigo-400" />
                Billing & Subscription Demonstration Video
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-400">
                Watch an overview demonstration on managing credit packages, subscriptions, and transaction history.
              </DialogDescription>
            </DialogHeader>
            <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-black border border-slate-800">
              {isVideoOpen && (
                <iframe
                  src="https://drive.google.com/file/d/1oRczj8IEyXViKjvludZjNhTeMIunhv-Q/preview"
                  className="w-full h-full border-0"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  title="Billing & Subscription Demo Video"
                />
              )}
            </div>
            <div className="p-3 pt-2 text-right">
              <a
                href="https://drive.google.com/file/d/1oRczj8IEyXViKjvludZjNhTeMIunhv-Q/view?usp=drive_link"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-indigo-400 hover:underline inline-flex items-center gap-1 font-medium"
              >
                Open in Google Drive &rarr;
              </a>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
