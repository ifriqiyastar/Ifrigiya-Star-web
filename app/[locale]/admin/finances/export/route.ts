import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth";
import { csvCell, csvDocument, csvResponse } from "@/lib/csv";
import { getRequestAdminI18n } from "@/lib/i18n/admin";
import {
  applyPaymentFilters,
  paymentFilterClauses,
  paymentFilters,
} from "@/lib/queries/payments";
import { createClient } from "@/lib/supabase/server";

const COLUMNS = [
  "id",
  "profile_id",
  "payment_type",
  "amount",
  "currency",
  "method",
  "status",
  "provider_reference",
  "paid_at",
  "created_at",
] as const;

/** Dix mille lignes : au-dela, c'est une extraction SQL qu'il faut. */
const EXPORT_LIMIT = 10_000;

/**
 * Le releve des paiements en CSV, **avec les filtres de l'ecran**.
 *
 * ⚠️ CETTE ROUTE NE LISAIT AUCUN PARAMETRE D'URL. Elle sortait la table
 * entiere quel que soit le statut, l'objet, le moyen ou la recherche affiches
 * — et sa derniere ligne invitait pourtant a « affiner les filtres de l'ecran »
 * pour obtenir le reste, un conseil sans effet. Un administrateur qui filtre
 * « en attente », exporte, et lit le fichier comme sa file d'encaissements a
 * sous les yeux des paiements deja reussis.
 *
 * Statut, objet, moyen et recherche passent donc par `paymentFilterClauses()`,
 * la **meme** fonction que la liste : l'ecran et son fichier ne peuvent pas
 * filtrer differemment. Les montants sortent bruts, chacun avec sa devise,
 * jamais convertis ni additionnes — un CSV est une piece comptable, et la
 * devise de presentation est un confort d'affichage.
 */
export async function GET(request: NextRequest) {
  await requirePermission("finance.manage");
  const i18n = await getRequestAdminI18n();
  const supabase = await createClient();

  const params = request.nextUrl.searchParams;
  const clauses = await paymentFilterClauses(paymentFilters((key) => params.get(key)));

  // `count` : sans lui, un fichier arrete au plafond se lit comme le registre
  // complet. Avec lui, la derniere ligne dit ce qui manque.
  const query = supabase
    .from("payments")
    .select(COLUMNS.join(","), { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(EXPORT_LIMIT);

  const { data, error, count } = await applyPaymentFilters(query, clauses);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  const total = count ?? rows.length;
  return csvResponse(
    csvDocument({
      columns: COLUMNS,
      rows: rows.map((row) => COLUMNS.map((column) => csvCell(row[column]))),
      notice:
        total > rows.length
          ? i18n.t(
              "Export limite aux {limite} premieres lignes sur {total}. Affinez les filtres de l'ecran pour obtenir le reste.",
              { limite: i18n.format.formatNumber(rows.length), total: i18n.format.formatNumber(total) },
            )
          : null,
    }),
    "paiements",
  );
}
