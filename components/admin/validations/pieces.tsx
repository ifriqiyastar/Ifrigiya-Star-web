import Link from "next/link";
import {
  BadgeCheckIcon,
  ClockIcon,
  IdCardIcon,
  SearchIcon,
  ShieldAlertIcon,
  SmartphoneIcon,
  TimerIcon,
  XCircleIcon,
} from "lucide-react";

import { AutoFilterForm, FilterSearchIcon } from "@/components/admin/auto-filter-form";
import { MetricStrip } from "@/components/admin/metric-strip";
import { NoteCards } from "@/components/admin/note-cards";
import { getAdminI18n } from "@/lib/i18n/admin";
import { createClient } from "@/lib/supabase/server";
// L'etat des files vit dans un module neutre : l'export CSV en a besoin et un
// Route Handler ne peut pas importer ce fichier-ci (il tire `getAdminI18n`,
// donc `next/root-params`, interdit hors du segment `[locale]`).
import { validationStatus, type ValidationScope } from "@/lib/queries/validations-shared";


/**
 * Les pieces communes aux quatre ecrans de validation.
 *
 * Joueurs, professionnels, justificatifs et pieces d'identite vivaient dans
 * une seule page derriere `?vue=` ; ce sont maintenant quatre routes, comme
 * pour la moderation. Ce qui les entoure — les quatre mesures, la barre de
 * recherche, les notes de bas d'ecran — est commun, et le copier quatre fois
 * serait quatre endroits a corriger.
 */

/** Les quatre files, qui sont maintenant quatre routes. */
export const VALIDATION_VUES = ["joueurs", "professionnels", "justificatifs", "identite"] as const;
export type ValidationVue = (typeof VALIDATION_VUES)[number];

/** Le chemin d'une file, sans le prefixe de langue. */
export const validationPath = (vue: ValidationVue) => `/admin/validations/${vue}` as const;

/**
 * Les quatre mesures d'en-tete. Elles portent sur **l'ensemble** des files —
 * « les quatre files reunies », le delai moyen d'examen, le taux
 * d'approbation — donc elles restent identiques d'un ecran a l'autre et sont
 * calculees au meme endroit.
 */
export async function ValidationMetrics() {
  const i18n = await getAdminI18n();
  const supabase = await createClient();

  const window30d = new Date();
  window30d.setDate(window30d.getDate() - 30);
  const since30d = window30d.toISOString();
  // ⚠️ MIGRATIONS MOBILES `0136` puis `0137` — les comptages des COMPTES en
  // attente de validation ont ete retires, joueurs puis professionnels :
  // personne n'atteint plus ce statut, les mesures auraient ajoute zero pour
  // toujours en annoncant « quatre files ». Il reste les deux files de
  // PIECES, qui sont les seules a attendre une decision.
  const [docsCount, kycCount, approved30d, refused30d] =
    await Promise.all([
    supabase
      .from("professional_documents")
      .select("id", { count: "exact", head: true })
      .eq("status", "en_attente"),
    supabase
      .from("identity_verifications")
      .select("id", { count: "exact", head: true })
      .eq("status", "en_attente"),
    // Decisions des 30 derniers jours : `status_updated_at` est ecrit par le
    // trigger de changement de statut, c'est donc la date de la decision, pas
    // celle du dossier.
    //
    // ⚠️ VERIFIE APRES `0136`, et c'etait le vrai risque de cette migration
    // pour cet ecran : un joueur cree depuis `0136` prend `status = 'valide'`
    // par DEFAUT a l'insertion. Si `status_updated_at` avait eu un defaut,
    // chaque inscription aurait compte comme une approbation et le taux
    // ci-dessous serait devenu une fiction. La colonne est
    // `timestamptz` **sans defaut** (schema d'origine) et n'est ecrite que par
    // les RPC d'administration : une inscription la laisse NULL, donc hors du
    // `gte`. Le taux ne compte toujours que des decisions humaines.
    supabase
      .from("player_profiles")
      .select("id", { count: "exact", head: true })
      .eq("status", "valide")
      .gte("status_updated_at", since30d),
    supabase
      .from("player_profiles")
      .select("id", { count: "exact", head: true })
      .eq("status", "refuse")
      .gte("status_updated_at", since30d),
  ]);

  // Delai moyen entre le depot d'une piece d'identite et sa revue, sur les 200
  // dernieres revues. Calcule a partir des deux horodatages reels ; « — » tant
  // qu'aucune piece n'a ete revue, plutot qu'un chiffre invente.
  const { data: reviewed } = await supabase
    .from("identity_verifications")
    .select("created_at, reviewed_at")
    .not("reviewed_at", "is", null)
    .order("reviewed_at", { ascending: false })
    .limit(200);
  const delays = (reviewed ?? [])
    .map((row) => new Date(row.reviewed_at!).getTime() - new Date(row.created_at).getTime())
    .filter((value) => Number.isFinite(value) && value >= 0);
  const reviewDelay = delays.length
    ? i18n.format.formatDuration(delays.reduce((acc, value) => acc + value, 0) / delays.length)
    : null;

  const decisions30d = (approved30d.count ?? 0) + (refused30d.count ?? 0);
  const pending = (docsCount.count ?? 0) + (kycCount.count ?? 0);

  return (
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <MetricStrip
          label={i18n.t("Delai moyen d'examen")}
          value={reviewDelay ?? "—"}
          hint={i18n.t("Entre le depot d'une piece et sa revue")}
          icon={TimerIcon}
        />
        <MetricStrip
          label={i18n.t("Dossiers en attente")}
          value={pending}
          hint={i18n.t("Les deux files de pieces reunies")}
          icon={ClockIcon}
          tone="brand"
        />
        <MetricStrip
          label={i18n.t("Refuses (30 j)")}
          value={refused30d.count ?? 0}
          hint={i18n.t("Profils joueurs renvoyes avec un motif")}
          icon={ShieldAlertIcon}
          tone="danger"
        />
        <MetricStrip
          label={i18n.t("Taux d'approbation")}
          value={
            decisions30d > 0
              ? `${Math.round(((approved30d.count ?? 0) / decisions30d) * 100)} %`
              : "—"
          }
          hint={i18n.t("Sur {0} decision(s) des 30 derniers jours", { "0": decisions30d })}
          icon={BadgeCheckIcon}
          tone="info"
        />
      </section>
  );
}


/**
 * La barre de recherche et le filtre d'etat, UNE pour les quatre ecrans.
 *
 * L'etat vit dans l'URL, la page reste un Server Component, et filtrer remet
 * la pagination a zero puisque `page` n'est pas un champ du formulaire. Plus
 * de champ cache `vue` : chaque file est une route, le formulaire navigue sur
 * son propre chemin. `AutoFilterForm` applique la recherche apres la frappe —
 * il fallait cliquer « Appliquer ».
 *
 * ⚠️⚠️ **LE FILTRE D'ETAT MANQUAIT, ET AVEC LUI TOUT L'HISTORIQUE.** Les quatre
 * ecrans posaient `status = en_attente…` en dur : une fois le dossier tranche,
 * il sortait de l'ecran et **plus rien dans le back-office ne le montrait** —
 * ni pour verifier une decision, ni pour revenir dessus, ni pour repondre a
 * quelqu'un qui conteste. Signale par le client. Meme correction que le filtre
 * « Validee » de la moderation, et meme regle : l'ecran s'ouvre toujours sur
 * ce qui attend, le reste se demande.
 */
export async function ValidationFilter({
  search,
  path,
  scope,
  etat,
}: {
  search?: string;
  /** Le chemin de la file courante, deja prefixe de la langue. */
  path: string;
  /** Quelle famille de statuts proposer — profil ou piece. */
  scope: ValidationScope;
  etat?: string;
}) {
  const i18n = await getAdminI18n();

  const options =
    scope === "profile"
      ? [
          { value: "en_attente_validation", label: i18n.t("En attente de validation") },
          { value: "valide", label: i18n.t("Valides") },
          { value: "refuse", label: i18n.t("Refuses") },
          { value: "incomplet", label: i18n.t("Incomplets") },
          { value: "suspendu", label: i18n.t("Suspendus") },
        ]
      : scope === "contact"
        ? [
            { value: "en_attente", label: i18n.t("En attente de validation") },
            // ⚠️ `accepte`, pas `valide` — voir VALIDATION_PENDING.
            { value: "accepte", label: i18n.t("Acceptees") },
            { value: "refuse", label: i18n.t("Refuses") },
            // ⚠️ « Toutes » n'est pas un statut : voir VALIDATION_PENDING.
            { value: "toutes", label: i18n.t("Toutes") },
          ]
        : [
          { value: "en_attente", label: i18n.t("En attente de validation") },
          { value: "valide", label: i18n.t("Valides") },
          { value: "refuse", label: i18n.t("Refuses") },
        ];
  const current = validationStatus(scope, etat);

  return (
    <AutoFilterForm className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-2.5">
      <div className="flex min-w-60 flex-1 items-center gap-2 rounded-lg bg-background px-3 py-1.5">
        <FilterSearchIcon icon={<SearchIcon className="size-4" />} />
        <input
          type="search"
          name="q"
          defaultValue={search ?? ""}
          placeholder={i18n.t("Filtrer par nom, club ou nationalite…")}
          aria-label={i18n.t("Filtrer par nom, club ou nationalite…")}
          className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {search ? (
          <Link
            href={path}
            aria-label={i18n.t("Effacer le filtre")}
            className="text-muted-foreground hover:text-foreground"
          >
            <XCircleIcon className="size-4" />
          </Link>
        ) : null}
      </div>
      {/* `min-w-0` des deux cotes : sans lui le libelle `whitespace-nowrap` et
          la largeur intrinseque du `<select>` se disputent une piste qui, elle,
          accepte de retrecir — et c'est le `<select>` qui perd, jusqu'a 21 px.
          Defaut deja paye sur le bandeau de la moderation. */}
      <label className="flex min-w-0 items-center gap-2 rounded-lg bg-background px-3 py-1.5">
        <span className="micro-label shrink-0 whitespace-nowrap text-muted-foreground">
          {i18n.t("Etat")} :
        </span>
        <select
          name="etat"
          defaultValue={current}
          className="w-full min-w-0 cursor-pointer bg-transparent text-xs font-semibold outline-none"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <span className="micro-label text-muted-foreground">
        {i18n.t("Trie par : plus recent d'abord")}</span>
    </AutoFilterForm>
  );
}

/** Les trois notes qui ferment chacun des quatre ecrans. */
export async function ValidationNotes() {
  const i18n = await getAdminI18n();
  return (
    <NoteCards
        notes={[
          {
            icon: SmartphoneIcon,
            title: i18n.t("Ce que la validation debloque"),
            body: i18n.t("L'application mobile decide de laisser entrer un utilisateur sur le statut de son profil — joueur ou professionnel — et sur rien d'autre. Tant que ce profil n'est pas valide, elle le renvoie vers l'ecran d'attente, quel que soit l'etat de ses pieces."),
          },
          {
            icon: IdCardIcon,
            title: i18n.t("Piece d'identite ≠ compte valide"),
            body: i18n.t("La revue d'une piece d'identite est un controle distinct de la validation du compte. Accepter la piece ne donne pas l'acces : les deux gestes sont volontairement separes, et refuser une piece demande un motif, transmis a l'interesse."),
          },
          {
            icon: BadgeCheckIcon,
            title: i18n.t("Un refus reste reversible"),
            body: i18n.t("Un dossier refuse retourne a son auteur avec le motif ecrit ici. Il repasse dans cette file des qu'il est corrige : rien n'est efface, et l'historique du statut reste lisible sur la fiche du compte."),
          },
        ]}
      />
  );
}

export async function QueueError({ message }: { message: string }) {
  const i18n = await getAdminI18n();

  return (
    <p className="border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive sm:px-5">
      {i18n.t("Lecture impossible :")} {message}
    </p>
  );
}
