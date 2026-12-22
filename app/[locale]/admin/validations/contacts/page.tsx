import type { Metadata } from "next";
import { Suspense } from "react";
import {
  BadgeCheckIcon,
  BriefcaseIcon,
  CheckIcon,
  HandshakeIcon,
  MailQuestionMarkIcon,
  UserIcon,
  XIcon,
} from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { DefinitionList, type DefinitionItem } from "@/components/admin/definition-list";
import { DetailDialog } from "@/components/admin/detail-dialog";
import { EmptyState } from "@/components/admin/empty-state";
import { TableSkeleton } from "@/components/admin/skeletons";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { StatusPill } from "@/components/admin/status-pill";
import { UserCell } from "@/components/admin/user-cell";
import { QueueError, ValidationFilter } from "@/components/admin/validations/pieces";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { setContactRequestStatus } from "@/lib/actions/contact-requests";
import { requirePermission } from "@/lib/auth";
import { ageFromBirthDate } from "@/lib/format";
import { getAdminI18n } from "@/lib/i18n/admin";
import { PLAYER_LEVEL, PROFESSIONAL_TYPE } from "@/lib/labels";
import { displayName, fetchProfilesByIds, type ProfileSummary } from "@/lib/queries/profiles";
import { EMPTY_ID, PAGE_SIZE, validationStatus } from "@/lib/queries/validations-shared";
import { createClient } from "@/lib/supabase/server";

/**
 * §12 — **les demandes de contact** (migration mobile `0140`, decision client
 * du 2026-12-21).
 *
 * Un recruteur ne peut plus ecrire a un joueur de sa propre initiative. Il
 * depose une demande depuis l'application ; cet ecran la montre avec **les
 * deux profils**, et seule une acceptation ouvre la messagerie entre ces deux
 * personnes-la.
 *
 * ⚠️⚠️ **CETTE FILE BLOQUE QUELQU'UN, ET C'EST LA SEULE DE LA SECTION.** Un
 * justificatif non examine ne gene personne : le compte est deja actif depuis
 * `0137`. Ici, tant que la demande dort, deux personnes ne peuvent pas se
 * parler — et le recruteur a paye son abonnement pour cela. Le delai de
 * traitement est donc une promesse commerciale, pas seulement du confort.
 *
 * ⚠️ **Ce qui rend ce canal defendable n'est pas cet ecran**, c'est `0132` :
 * aucune messagerie directe professionnel <-> joueur mineur, dans les deux
 * sens. La base refuse la demande avant qu'elle arrive ici. L'age est
 * neanmoins affiche dans le dossier, parce qu'une regle qu'on ne voit pas
 * s'appliquer finit par ne plus etre crue.
 */
export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Demandes de contact") };
}

export default async function ContactRequestsPage({
  searchParams,
}: PageProps<"/[locale]/admin/validations/contacts">) {
  const i18n = await getAdminI18n();
  await requirePermission("verifications.review");

  const resolved = await searchParams;
  const page = Math.max(1, Number(resolved.page ?? 1) || 1);
  const etat = validationStatus(
    "contact",
    typeof resolved.etat === "string" ? resolved.etat : undefined,
  );
  const path = i18n.path("/admin/validations/contacts");

  return (
    <>
      <PageHeader
        breadcrumb={[
          { label: i18n.t("Validations"), href: i18n.path("/admin/validations/joueurs") },
          { label: i18n.t("Demandes de contact") },
        ]}
        title={i18n.t("Demandes de contact a trancher")}
        description={i18n.t("Un professionnel et un joueur ne peuvent echanger que si vous l'avez accepte. Tant qu'une demande attend, les deux comptes ne peuvent pas se parler.")}
      />

      <ValidationFilter path={path} scope="contact" etat={etat} />

      <Suspense fallback={<TableSkeleton rows={PAGE_SIZE} />}>
        <ContactQueue page={page} etat={etat} />
      </Suspense>
    </>
  );
}

type ContactRequestRow = {
  id: string;
  professional_id: string;
  player_id: string;
  requested_by: string;
  status: string;
  request_note: string | null;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

async function ContactQueue({ page, etat }: { page: number; etat: string }) {
  const i18n = await getAdminI18n();
  const supabase = await createClient();

  // ⚠️ « toutes » N'EST PAS UN STATUT DE LA TABLE : c'est l'absence de
  // filtre. Un `.eq("status", "toutes")` ne rendrait aucune ligne — **sans
  // erreur** — et l'ecran annoncerait « aucune demande » sur une file
  // pleine. Meme piege que celui documente dans `validations-shared.ts`.
  let query = supabase
    .from("contact_requests")
    .select(
      "id, professional_id, player_id, requested_by, status, request_note, review_note, created_at, reviewed_at, reviewed_by",
      { count: "exact" },
    );
  if (etat !== "toutes") query = query.eq("status", etat);

  const { data, error, count } = await query
    // ⚠️ Les plus ANCIENNES d'abord : c'est une file d'attente, et celle-ci
    // fait patienter deux personnes. Les autres files du back-office lisent
    // « les plus recentes d'abord » parce qu'elles n'empechent rien.
    .order("created_at", { ascending: true })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  const rows = (data ?? []) as ContactRequestRow[];

  // Une requete par table, jamais une par ligne : `DetailDialog` rend ses
  // enfants cote serveur, donc une file de huit lignes construit huit
  // dossiers meme si personne n'en ouvre un.
  const profiles = await fetchProfilesByIds(
    rows.flatMap((row) => [row.professional_id, row.player_id]),
  );
  const playerIds = rows.length ? rows.map((row) => row.player_id) : [EMPTY_ID];
  const proIds = rows.length ? rows.map((row) => row.professional_id) : [EMPTY_ID];

  const [playersResult, prosResult] = await Promise.all([
    supabase
      .from("player_profiles")
      .select("id, first_name, last_name, birth_date, main_position, level, current_club, country, city, status, identity_verified")
      .in("id", playerIds),
    supabase
      .from("professional_profiles")
      .select("id, professional_type, contact_full_name, organization_name, position_title, country, city, status, documents_verified")
      .in("id", proIds),
  ]);

  type Row = Record<string, string | number | boolean | null>;
  const playerById = new Map((playersResult.data ?? []).map((r) => [r.id as string, r as Row]));
  const proById = new Map((prosResult.data ?? []).map((r) => [r.id as string, r as Row]));

  return (
    <Panel>
      <PanelHeader
        title={i18n.t("Demandes en file")}
        description={i18n.t("Accepter ouvre la messagerie entre ces deux comptes, dans les deux sens. Refuser la coupe, y compris sur une demande deja acceptee : c'est ainsi qu'on revoque une autorisation.")}
      />
      {error ? <QueueError message={error.message} /> : null}
      {!rows.length && !error ? (
        <EmptyState
          icon={MailQuestionMarkIcon}
          title={
            etat === "en_attente"
              ? i18n.t("Aucune demande en attente")
              : etat === "toutes"
                ? i18n.t("Aucune demande de contact")
                : i18n.t("Aucune demande dans cet etat")
          }
          description={
            etat === "en_attente"
              ? i18n.t("Les demandes deposees depuis l'application arriveront ici.")
              : i18n.t("Changez l'etat demande dans le bandeau ci-dessus pour retrouver les demandes deja tranchees.")
          }
        />
      ) : (
        <Table className={STACKED_ON_MOBILE}>
          <TableHeader>
            <TableRow>
              <TableHead>{i18n.t("Professionnel")}</TableHead>
              <TableHead>{i18n.t("Joueur")}</TableHead>
              <TableHead>{i18n.t("A l'initiative")}</TableHead>
              <TableHead>{i18n.t("Etat")}</TableHead>
              <TableHead className="max-lg:hidden">{i18n.t("Depose")}</TableHead>
              <TableHead className="text-right">{i18n.t("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const proProfile = profiles.get(row.professional_id);
              const playerProfile = profiles.get(row.player_id);
              const pro = proById.get(row.professional_id);
              const player = playerById.get(row.player_id);
              const proName = displayName(
                proProfile,
                [pro?.contact_full_name as string, pro?.organization_name as string],
                i18n.locale,
              );
              const playerName = displayName(
                playerProfile,
                [player?.first_name as string, player?.last_name as string],
                i18n.locale,
              );
              const askedByPro = row.requested_by === row.professional_id;

              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <UserCell
                      name={proName}
                      secondary={(pro?.organization_name as string) ?? proProfile?.email}
                      avatarUrl={proProfile?.avatar_url}
                      href={i18n.path(`/admin/utilisateurs/${row.professional_id}`)}
                    />
                  </TableCell>
                  <TableCell>
                    <UserCell
                      name={playerName}
                      secondary={playerProfile?.email}
                      avatarUrl={playerProfile?.avatar_url}
                      href={i18n.path(`/admin/utilisateurs/${row.player_id}`)}
                    />
                  </TableCell>
                  <TableCell>
                    <StatusPill tone={askedByPro ? "info" : "neutral"}>
                      {askedByPro ? i18n.t("Le professionnel") : i18n.t("Le joueur")}
                    </StatusPill>
                  </TableCell>
                  <TableCell>
                    {/* ⚠️⚠️ CE QUI DISTINGUE UNE VRAIE DECISION D'UNE
                        AUTORISATION EN BLOC, et c'est l'information la plus
                        utile de cet ecran. La reprise du §6 de la migration
                        mobile `0140` a accepte D'OFFICE toutes les paires qui
                        avaient deja une conversation : personne ne l'a
                        decide, et `reviewed_by` y est NUL. Sans cette
                        colonne, l'administration ne peut pas savoir qui elle
                        a reellement autorise — et ne sait donc pas quoi
                        revoquer. */}
                    {row.status === "accepte" && !row.reviewed_by ? (
                      <StatusPill tone="warning">{i18n.t("Autorisee en bloc")}</StatusPill>
                    ) : row.status === "accepte" ? (
                      <StatusPill tone="success">{i18n.t("Acceptee")}</StatusPill>
                    ) : row.status === "refuse" ? (
                      <StatusPill tone="danger">{i18n.t("Refusee")}</StatusPill>
                    ) : (
                      <StatusPill tone="neutral">{i18n.t("En attente")}</StatusPill>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground max-lg:hidden">
                    {i18n.format.formatDateTime(row.created_at)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-2">
                      <DetailDialog
                        label={i18n.t("Dossier")}
                        title={i18n.t("Demande de contact — {0} et {1}", { "0": proName, "1": playerName })}
                        description={i18n.t("Les deux profils, et ce que le demandeur a ecrit.")}
                      >
                        <ContactPairDossier
                          row={row}
                          pro={pro}
                          player={player}
                          proProfile={proProfile}
                          playerProfile={playerProfile}
                          proName={proName}
                          playerName={playerName}
                        />
                      </DetailDialog>
                      {/* Un geste qui ne peut rien changer n'est pas propose. */}
                      {row.status === "accepte" ? null : (
                        <ActionButton action={setContactRequestStatus.bind(null, row.id, "accepte", undefined)}>
                          <CheckIcon />
                          {i18n.t("Accepter")}
                        </ActionButton>
                      )}
                      {row.status === "refuse" ? null : (
                        <ReasonDialog
                          action={setContactRequestStatus.bind(null, row.id, "refuse")}
                          trigger={
                            <Button variant="destructive" size="xs">
                              <XIcon />
                              {i18n.t("Refuser")}
                            </Button>
                          }
                          title={i18n.t("Refuser cette demande de contact")}
                          description={i18n.t("Le motif est transmis au demandeur dans sa notification. Il pourra redeposer une demande plus tard.")}
                          placeholder={i18n.t("Profil hors cible, demande prematuree…")}
                          submitLabel={i18n.t("Refuser la demande")}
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
        basePath={i18n.path("/admin/validations/contacts")}
        params={{ etat, page: String(page) }}
        page={page}
        pageSize={PAGE_SIZE}
        total={count ?? 0}
      />
    </Panel>
  );
}

/**
 * Les deux profils cote a cote — ce que le client a demande, mot pour mot :
 * « l'admin voit les deux profils, et s'il veut accepter il peut ».
 *
 * ⚠️ On ne reutilise PAS `PlayerDossier` / `ProfessionalDossier` : ces deux
 * composants portent le dossier COMPLET d'une validation (pieces, historique
 * de clubs, compteurs de medias, representant legal), soit cinq requetes de
 * plus par ligne pour des informations qui ne pesent rien dans CETTE
 * decision. Ce qui la pese : qui est ce recruteur, quel joueur il vise, quel
 * age a ce joueur, et ce que le demandeur a ecrit. Les deux liens « voir le
 * compte » de la ligne menent au dossier complet quand il faut aller plus
 * loin.
 */
async function ContactPairDossier({
  row,
  pro,
  player,
  proProfile,
  playerProfile,
  proName,
  playerName,
}: {
  row: ContactRequestRow;
  pro?: Record<string, string | number | boolean | null>;
  player?: Record<string, string | number | boolean | null>;
  proProfile?: ProfileSummary;
  playerProfile?: ProfileSummary;
  proName: string;
  playerName: string;
}) {
  const i18n = await getAdminI18n();
  const age = ageFromBirthDate((player?.birth_date as string) ?? null);
  const isMinor = Boolean(playerProfile?.is_minor) || (age !== null && age < 18);

  const proItems: DefinitionItem[] = [
    { label: i18n.t("Nom complet"), icon: UserIcon, value: orDash(proName) },
    { label: i18n.t("Organisation"), icon: BriefcaseIcon, value: orDash(pro?.organization_name as string) },
    {
      label: i18n.t("Type"),
      value: pro?.professional_type
        ? i18n.labels.label(PROFESSIONAL_TYPE, pro.professional_type as string)
        : "—",
    },
    { label: i18n.t("Fonction"), value: orDash(pro?.position_title as string) },
    { label: i18n.t("Lieu"), value: place(pro) },
    {
      // ⚠️ La coche de `0137`, et elle compte ici plus qu'ailleurs : c'est la
      // seule verification qu'un « recruteur » soit une organisation reelle,
      // et cet ecran decide s'il peut demarcher quelqu'un.
      label: i18n.t("Justificatifs verifies"),
      icon: BadgeCheckIcon,
      value:
        pro?.documents_verified === undefined
          ? "—"
          : pro.documents_verified
            ? <StatusPill tone="success">{i18n.t("Verifie")}</StatusPill>
            : <StatusPill tone="warning">{i18n.t("Non verifie")}</StatusPill>,
    },
    { label: i18n.t("E-mail"), value: orDash(proProfile?.email), className: "sm:col-span-2" },
  ];

  const playerItems: DefinitionItem[] = [
    { label: i18n.t("Nom complet"), icon: UserIcon, value: orDash(playerName) },
    {
      label: i18n.t("Age"),
      value:
        age === null ? (
          "—"
        ) : isMinor ? (
          // ⚠️ `0132` refuse deja la demande cote base : si une ligne de
          // mineur apparaissait ici, c'est que la garde a saute. La pastille
          // est donc un TEMOIN, pas une simple information.
          <StatusPill tone="danger">{i18n.t("{0} ans — MINEUR", { "0": age })}</StatusPill>
        ) : (
          i18n.t("{0} ans", { "0": age })
        ),
    },
    { label: i18n.t("Poste"), value: orDash(player?.main_position as string) },
    {
      label: i18n.t("Niveau"),
      value: player?.level ? i18n.labels.label(PLAYER_LEVEL, player.level as string) : "—",
    },
    { label: i18n.t("Club actuel"), value: orDash(player?.current_club as string) },
    { label: i18n.t("Lieu"), value: place(player) },
    {
      label: i18n.t("Identite verifiee"),
      icon: BadgeCheckIcon,
      value:
        player?.identity_verified === undefined
          ? "—"
          : player.identity_verified
            ? <StatusPill tone="success">{i18n.t("Verifie")}</StatusPill>
            : <StatusPill tone="warning">{i18n.t("Non verifie")}</StatusPill>,
    },
  ];

  const requestItems: DefinitionItem[] = [
    {
      label: i18n.t("A l'initiative"),
      icon: HandshakeIcon,
      value: row.requested_by === row.professional_id ? i18n.t("Le professionnel") : i18n.t("Le joueur"),
    },
    { label: i18n.t("Depose"), value: i18n.format.formatDateTime(row.created_at) },
    {
      label: i18n.t("Message du demandeur"),
      value: orDash(row.request_note),
      className: "sm:col-span-2",
    },
    ...(row.review_note
      ? [{ label: i18n.t("Motif enregistre"), value: row.review_note, className: "sm:col-span-2" }]
      : []),
  ];

  return (
    <div className="space-y-5">
      <Section title={i18n.t("La demande")}>
        <DefinitionList items={requestItems} />
      </Section>
      <Section title={i18n.t("Le professionnel")}>
        <DefinitionList items={proItems} />
      </Section>
      <Section title={i18n.t("Le joueur")}>
        <DefinitionList items={playerItems} />
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <p className="text-[0.625rem] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
        {title}
      </p>
      {children}
    </section>
  );
}

/** Une valeur absente s'affiche « — » plutot que de faire disparaitre sa ligne. */
function orDash(value?: string | null) {
  return value?.trim() ? value : "—";
}

function place(row?: Record<string, string | number | boolean | null>) {
  const parts = [row?.city, row?.country].filter(Boolean) as string[];
  return parts.length ? parts.join(", ") : "—";
}
