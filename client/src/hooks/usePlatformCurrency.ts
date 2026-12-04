import { useQuery } from "@tanstack/react-query";

interface PublicSettings {
  currency_default?: string;
  currency_symbol?: string;
  system_timezone?: string;
}

export function usePlatformCurrency() {
  const { data } = useQuery<PublicSettings>({
    queryKey: ["/api/settings/public"],
    staleTime: 60_000,
  });

  const currencySymbol = data?.currency_symbol?.trim() || "₹";
  const currencyCode = data?.currency_default?.trim() || "INR";

  const formatPrice = (amount: number | string, decimals?: number) => {
    const num = typeof amount === "string" ? parseFloat(amount) : amount;
    if (!Number.isFinite(num)) return `${currencySymbol}0`;
    const locale = currencyCode === "INR" ? "en-IN" : "en-US";
    const formatted =
      decimals !== undefined
        ? num.toLocaleString(locale, {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          })
        : num.toLocaleString(locale);
    return `${currencySymbol}${formatted}`;
  };

  return {
    currencySymbol,
    currencyCode,
    formatPrice,
  };
}
