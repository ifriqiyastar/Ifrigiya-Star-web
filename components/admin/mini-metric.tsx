import { cn } from "@/lib/utils";

/** Une mesure compacte dans l'en-tete d'un panneau (maquette « flux financiers »). */
export function MiniMetric({
  label: name,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "default" | "brand";
}) {
  return (
    <div className="min-w-0">
      <p className="micro-label text-muted-foreground">{name}</p>
      <p
        className={cn(
          // Trois colonnes des le telephone : a ~100 px de case, un montant
          // formate (« 1 234,56 TND ») depassait en 16 px.
          "mt-1 font-heading text-sm leading-tight font-bold tabular-nums sm:text-base",
          tone === "brand" ? "text-brand" : "text-foreground",
        )}
      >
        {value}
      </p>
      <p className="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">{hint}</p>
    </div>
  );
}
