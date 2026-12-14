import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import {
  DownloadIcon,
  CheckIcon,
  MessageSquareWarningIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { DocumentPreviewDialog } from "@/components/admin/document-preview-dialog";
import { ComplianceList, DossierRail } from "@/components/admin/dossier-rail";
import { EmptyState } from "@/components/admin/empty-state";
import {
  TableSkeleton,
  ValidationMetricsSkeleton,
  ValidationNotesSkeleton,
} from "@/components/admin/skeletons";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { StatusPill } from "@/components/admin/status-pill";
import { UserCell } from "@/components/admin/user-cell";
import { ProfessionalDossier } from "@/components/admin/validation-dossier";
import { QueueError, ValidationFilter, ValidationMetrics, ValidationNotes } from "@/components/admin/validations/pieces";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { setProfessionalStatus } from "@/lib/actions/users";
import { requirePermission } from "@/lib/auth";
import { getAdminI18n } from "@/lib/i18n/admin";
import { PROFESSIONAL_TYPE } from "@/lib/labels";
import { displayName, fetchProfilesByIds } from "@/lib/queries/profiles";
import { orSearchClause } from "@/lib/queries/search-term";
import {
  EMPTY_ID,
  PAGE_SIZE,
  PRO_DEFAULT_STATUS,
  PRO_SEARCH_COLUMNS,
  validationStatus,
} from "@/lib/queries/validations-shared";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import type { ProDocumentRow } from "@/components/admin/validation-dossier";

/**
 * Une ligne de la file, telle que l'ecran la lit.
 *
 * ⚠️ Declaree a la main parce que la liste de colonnes est devenue une
 * VARIABLE (degradation `documents_verified`) : supabase-js n'infere le type
 * d'une ligne que depuis un littéral de `select()`.
 */
type ProQueueRow = {
  id: string;
  professional_type: string | null;
  organization_name: string | null;
  contact_full_name: string | null;
  position_title: string | null;
  country: string | null;
  city: string | null;
  status: string;
  status_reason: string | null;
  created_at: string;
  updated_at: string;
  /** `0137`, absente tant que la migration mobile n'est pas appliquee. */
  documents_verified?: boolean | null;
};

/** Les colonnes du compte professionnel, moins celle que `0137` ajoute. */
const PRO_COLUMNS =
  "id, professional_type, organization_name, contact_full_name, position_title, country, city, status, status_reason, created_at, updated_at";

export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Comptes professionnels") };
}

export default async function ValidationsProsPage({
  searchParams,
}: PageProps<"/[locale]/admin/validations/professionnels">) {
  const i18n = await getAdminI18n();
  await requirePermission("verifications.review");

  const resolved = await searchParams;
  const page = Math.max(1, Number(resolved.page ?? 1) || 1);
  const selected = typeof resolved.dossier === "string" ? resolved.dossier : undefined;
  const search =
    typeof resolved.q === "string" && resolved.q.trim() ? resolved.q.trim() : undefined;
  // L'etat demande, ramene a une valeur que la table connait — « en attente »
  // par defaut : c'est une file de travail, elle s'ouvre sur ce qui attend.
  // ⚠️ MIGRATION MOBILE `0137` — plus aucun professionnel n'atteint
  // `en_attente_validation` : s'ouvrir dessus donnerait un ecran vide pour
  // toujours. Cet ecran est devenu l'annuaire des comptes professionnels, et
  // il s'ouvre sur les comptes actifs. Ce qui attend une decision, ce sont les
  // JUSTIFICATIFS, file `/admin/validations/justificatifs`.
  const etat = validationStatus(
    "profile",
    typeof resolved.etat === "string" ? resolved.etat : undefined,
    PRO_DEFAULT_STATUS,
  );
  const exportQuery = new URLSearchParams({ file: "professionnels", etat });
  if (search) exportQuery.set("q", search);
  const path = i18n.path("/admin/validations/professionnels");

  return (
    <>
      <PageHeader
        breadcrumb={[
          { label: i18n.t("Validations"), href: i18n.path("/admin/validations/joueurs") },
          { label: i18n.t("Comptes professionnels") },
        ]}
        title={i18n.t("Comptes professionnels")}
        description={i18n.t("Les clubs, academies, agents et recruteurs — actifs par defaut, les autres etats se demandent dans le bandeau. Un professionnel n'attend plus de validation pour acceder a la base joueurs : ce qui se decide ici, c'est de refuser ou de suspendre un compte. Les justificatifs s'examinent dans leur propre file.")}
        actions={
          /* L'export reprend l'etat affiche et, quand la file en a une, la
             recherche : exporter autre chose que ce qui est a l'ecran serait un
             piege. La pagination, elle, ne s'exporte pas. */
          <Link
            href={i18n.path(`/admin/validations/export?${exportQuery}`)}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <DownloadIcon />
            {i18n.t("Exporter CSV")}</Link>
        }
      />

      {/* STREAMING. Les trois blocs ci-dessous interrogent chacun la base. Sans
          frontiere, la page entiere attendait le plus lent d'entre eux : le
          `loading.tsx` de la section couvrait tout l'ecran jusqu'au dernier
          aller-retour, puis tout apparaissait d'un coup. Sous `<Suspense>`, la
          tete de page et la barre de filtres partent immediatement et chaque
          bloc se remplace quand sa requete rentre. Les replis sont ceux du
          `loading.tsx`, nommes dans `components/admin/skeletons.tsx` pour que
          les deux ne puissent pas diverger. */}
      <Suspense fallback={<ValidationMetricsSkeleton />}>
        <ValidationMetrics />
      </Suspense>

      <ValidationFilter search={search} path={path} scope="profile" etat={etat} />

      <Suspense fallback={<TableSkeleton rows={PAGE_SIZE} />}>
        <ProfessionalsQueue page={page} selected={selected} search={search} etat={etat} />
      </Suspense>

      <Suspense fallback={<ValidationNotesSkeleton />}>
        <ValidationNotes />
      </Suspense>
    </>
  );
}

async function ProfessionalsQueue({
  page,
  selected,
  search,
  etat,
}: {
  page: number;
  selected?: string;
  search?: string;
  /** Statut demande, deja valide par `validationStatus()`. */
  etat: string;
}) {
  const i18n = await getAdminI18n();

  const supabase = await createClient();
  // ⚠️ `documents_verified` arrive avec la migration mobile `0137`, qui n'est
  // pas forcement appliquee. La demander sans filet ferait repondre `42703` a
  // toute la requete : l'ecran perdrait la LISTE ENTIERE pour une coche. Meme
  // degradation que la file des joueurs.
  const buildQuery = (columns: string) => {
    let q = supabase
      .from("professional_profiles")
      .select(columns, { count: "exact" })
      .eq("status", etat)
      .order("updated_at", { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (search) q = q.or(orSearchClause(PRO_SEARCH_COLUMNS, search));
    return q;
  };

  const withVerified = await buildQuery(`${PRO_COLUMNS}, documents_verified`);
  const { data, error, count } =
    withVerified.error?.code === "42703" ? await buildQuery(PRO_COLUMNS) : withVerified;
  const rows = (data ?? []) as unknown as ProQueueRow[];
  const profiles = await fetchProfilesByIds(rows.map((row) => row.id));

  // Toutes les pieces du compte, pas seulement celles en attente : une piece
  // deja refusee est justement ce qui doit retenir la main.
  const { data: documents } = await supabase
    .from("professional_documents")
    .select("id, professional_id, document_label, storage_path, status, created_at")
    .in("professional_id", rows.length ? rows.map((row) => row.id) : [EMPTY_ID]);

  const docsByPro = new Map<string, NonNullable<typeof documents>>();
  for (const document of documents ?? []) {
    const list = docsByPro.get(document.professional_id) ?? [];
    list.push(document);
    docsByPro.set(document.professional_id, list);
  }

  const active = rows.find((row) => row.id === selected) ?? rows[0];
  const activeProfile = active ? profiles.get(active.id) : undefined;
  const activeDocs = active ? (docsByPro.get(active.id) ?? []) : [];
  const dossierHref = (id: string) =>
    i18n.path(`/admin/validations/professionnels?page=${page}${search ? `&q=${encodeURIComponent(search)}` : ""}&dossier=${id}`);

  return (
    // Meme traitement que la file des joueurs : la liste occupe toute la
    // largeur, le dossier se lit dessous.
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader
          icon={ShieldCheckIcon}
          title={i18n.t("Comptes professionnels")}
          description={i18n.t("Refuser ou suspendre sont les deux seuls leviers qui restent : ils ferment l'acces a la base joueurs, que l'inscription ouvre desormais seule. Ouvrir une ligne charge son dossier a droite.")}
        />
        {error ? <QueueError message={error.message} /> : null}
        {!rows.length && !error ? (
          <EmptyState
            icon={ShieldCheckIcon}
            title={
              etat === "en_attente_validation"
                ? i18n.t("Aucun compte professionnel en attente")
                : i18n.t("Aucun dossier dans cet etat")
            }
            description={
              etat === "en_attente_validation"
                ? i18n.t("Les dossiers arrivent ici apres l'upload des justificatifs professionnels.")
                : i18n.t("Changez l'etat demande dans le bandeau ci-dessus pour retrouver les dossiers deja tranches.")
            }
          />
        ) : (
          <Table className={STACKED_ON_MOBILE}>
            <TableHeader>
              <TableRow>
                <TableHead>{i18n.t("Contact")}</TableHead>
                <TableHead>{i18n.t("Type / organisation")}</TableHead>
                <TableHead>{i18n.t("Justificatifs")}</TableHead>
                <TableHead className="max-lg:hidden">{i18n.t("Depose")}</TableHead>
                <TableHead className="text-right">{i18n.t("Decision rapide")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const profile = profiles.get(row.id);
                const docs = docsByPro.get(row.id) ?? [];
                const isActive = active?.id === row.id;

                return (
                  <TableRow key={row.id} className={isActive ? "row-flagged" : undefined}>
                    <TableCell>
                      <UserCell
                        name={displayName(profile, [row.contact_full_name], i18n.locale)}
                        secondary={profile?.email}
                        avatarUrl={profile?.avatar_url}
                        href={dossierHref(row.id)}
                      />
                    </TableCell>
                    <TableCell>
                      <StatusPill tone="info">
                        {i18n.labels.label(PROFESSIONAL_TYPE, row.professional_type)}
                      </StatusPill>
                      <span className="mt-1 block max-w-48 truncate text-xs text-muted-foreground">
                        {row.organization_name ?? i18n.t("Organisation non renseignee")}
                        {[row.city, row.country].filter(Boolean).length
                          ? ` · ${[row.city, row.country].filter(Boolean).join(", ")}`
                          : ""}
                      </span>
                    </TableCell>
                    <TableCell>
                      {docs.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {docs.map((document) => (
                            <DocumentPreviewDialog
                              key={document.id}
                              url={i18n.path(`/admin/documents?bucket=professional-documents&path=${encodeURIComponent(document.storage_path)}`)}
                              label={document.document_label}
                            />
                          ))}
                        </div>
                      ) : (
                        <StatusPill tone="warning">{i18n.t("Aucun document")}</StatusPill>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-lg:hidden">
                      {i18n.format.timeAgo(row.updated_at)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-2">
                        {/* Un geste qui ne peut rien changer n'est pas
                            propose — voir la file des joueurs. */}
                        {row.status === "valide" ? null : (
                          <ActionButton
                            action={setProfessionalStatus.bind(null, row.id, "valide", undefined)}
                          >
                            <CheckIcon />
                            {i18n.t("Valider")}
                          </ActionButton>
                        )}
                        {row.status === "refuse" ? null : (
                        <ReasonDialog
                          action={setProfessionalStatus.bind(null, row.id, "refuse")}
                          trigger={
                            <Button variant="ghost" size="icon-sm" aria-label={i18n.t("Refuser ce compte")}>
                              <XIcon className="text-destructive" />
                            </Button>
                          }
                          title={i18n.t("Refuser ce compte professionnel")}
                          description={i18n.t("Le motif est enregistre sur le compte et transmis au professionnel.")}
                          placeholder={i18n.t("Justificatif non conforme, structure non identifiee…")}
                          submitLabel={i18n.t("Refuser le compte")}
                        />
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <Pagination
          basePath={i18n.path("/admin/validations/professionnels")}
          params={{ vue: "professionnels", q: search, etat, page: String(page) }}
          page={page}
          pageSize={PAGE_SIZE}
          total={count ?? 0}
        />
      </Panel>

      {active ? (
        <DossierRail
          reference={i18n.t("Dossier actif · {0}", { "0": active.id.slice(0, 8) })}
          title={active.organization_name ?? displayName(activeProfile, [active.contact_full_name], i18n.locale)}
          status={
            <StatusPill tone={activeDocs.length ? "warning" : "danger"}>
              {activeDocs.length
                ? i18n.t("{0} piece(s) a examiner", { "0": activeDocs.length })
                : i18n.t("Aucune piece deposee")}
            </StatusPill>
          }
          actions={
            <>
              <ActionButton
                className="w-full justify-center"
                action={setProfessionalStatus.bind(null, active.id, "valide", undefined)}
              >
                <CheckIcon />
                {i18n.t("Valider et notifier le compte")}</ActionButton>
              <div className="grid grid-cols-2 gap-2">
                <ReasonDialog
                  action={setProfessionalStatus.bind(null, active.id, "incomplet")}
                  trigger={
                    <Button variant="outline" size="xs" className="w-full">
                      <MessageSquareWarningIcon />
                      {i18n.t("Demander une piece")}</Button>
                  }
                  title={i18n.t("Demander des modifications")}
                  description={i18n.t("Le compte repasse au statut incomplet et le professionnel recoit le motif a corriger.")}
                  placeholder={i18n.t("Justificatif ou information a corriger...")}
                  submitLabel={i18n.t("Envoyer la demande")}
                  destructive={false}
                />
                <ReasonDialog
                  action={setProfessionalStatus.bind(null, active.id, "refuse")}
                  trigger={
                    <Button variant="destructive" size="xs" className="w-full">
                      <XIcon />
                      {i18n.t("Rejeter le compte")}</Button>
                  }
                  title={i18n.t("Refuser ce compte professionnel")}
                  description={i18n.t("Le motif est enregistre sur le compte et transmis au professionnel.")}
                  placeholder={i18n.t("Justificatif non conforme, structure non identifiee…")}
                  submitLabel={i18n.t("Refuser le compte")}
                />
              </div>
            </>
          }
          footnote={i18n.t("Un compte professionnel valide accede a la base joueurs et peut ouvrir un Scout Day. Valider la structure et valider ses pieces sont deux gestes distincts : le statut du compte est celui que lit l'application.")}
        >
          <ComplianceList
            items={[
              {
                label: i18n.t("Justificatifs deposes"),
                verdict: i18n.t("{0} piece(s)", { "0": activeDocs.length }),
                tone: activeDocs.length ? "success" : "danger",
              },
              {
                label: i18n.t("Piece refusee au dossier"),
                verdict: activeDocs.some((doc) => doc.status === "refuse")
                  ? i18n.t("Oui — a reexaminer")
                  : i18n.t("Aucune"),
                tone: activeDocs.some((doc) => doc.status === "refuse") ? "danger" : "success",
              },
              {
                label: i18n.t("Organisation renseignee"),
                verdict: active.organization_name ? i18n.t("Oui") : i18n.t("Manquante"),
                tone: active.organization_name ? "success" : "warning",
              },
              {
                label: i18n.t("Localisation"),
                verdict: [active.city, active.country].filter(Boolean).join(", ") || i18n.t("Non renseignee"),
                tone: active.city || active.country ? "success" : "neutral",
              },
            ]}
          />

          <ProfessionalDossier
            pro={active as unknown as Record<string, string | null>}
            profile={activeProfile}
            documents={activeDocs as ProDocumentRow[]}
            documentsVerified={active.documents_verified}
          />
        </DossierRail>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------ justificatifs */

