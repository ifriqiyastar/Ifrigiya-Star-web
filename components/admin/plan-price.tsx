import { makeFormat } from "@/lib/format";
import { getAdminLocale } from "@/lib/i18n/admin";
import { convertedPrice, type CurrencyConversion } from "@/lib/currency-conversion";

/**
 * Le prix d'une offre, dans la devise de presentation **et** dans la sienne.
 *
 * ⚠️ LES DEUX, TOUJOURS, QUAND ILS DIFFERENT. Le converti permet de comparer
 * deux offres sur un meme ecran — c'est pour cela qu'on convertit. L'original
 * reste parce que c'est lui qui sera preleve : n'afficher que « 298,02 € »
 * pour une offre facturee 990 TND laisserait croire que la plateforme
 * facture en euro.
 */
export async function PlanPrice({
  amount,
  currency,
  conversion,
  className,
}: {
  amount: number;
  currency: string | null;
  conversion: CurrencyConversion;
  className?: string;
}) {
  const locale = await getAdminLocale();
  const { formatAmount } = makeFormat(locale);
  const code = currency ?? "TND";
  const converted = convertedPrice(amount, code, conversion);

  if (!converted) return <span className={className}>{formatAmount(amount, code)}</span>;

  return (
    <span className={className}>
      {formatAmount(converted.value, converted.currency)}
      {converted.original ? (
        <span className="ml-1.5 text-[0.6875rem] text-muted-foreground">
          {formatAmount(converted.original.value, converted.original.currency)}
        </span>
      ) : null}
    </span>
  );
}
