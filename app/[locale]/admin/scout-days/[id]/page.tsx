import { Suspense } from "react";
import { getAdminI18n } from "@/lib/i18n/admin";
import { AxisScores } from "@/components/admin/axis-scores";
import { STACKED_ON_MOBILE } from "@/components/admin/table-stack";
import { EVALUATION_SCORE_COLUMNS } from "@/lib/evaluation-axes";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  ArrowLeftIcon,
  BadgeCheckIcon,
  CalendarDaysIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  FilePlus2Icon,
  FileTextIcon,
  MapPinIcon,
  PenLineIcon,
  SendIcon,
  ShieldCheckIcon,
  TicketIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";

import { ActionButton } from "@/components/admin/action-button";
import { DefinitionList } from "@/components/admin/definition-list";
import { EligibilityCriteria } from "@/components/admin/eligibility-criteria";
import { EmptyState } from "@/components/admin/empty-state";
import { PageHeader } from "@/components/admin/page-header";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { StatCard } from "@/components/admin/stat-card";
import { StatusPill } from "@/components/admin/status-pill";
import { ScoutDayDialog } from "@/components/admin/scout-day-dialog";
import { UserCell } from "@/components/admin/user-cell";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { activatePaymentManually, cancelScoutDayPayment, recordScoutDayPayment } from "@/lib/actions/finances";
import {
  deleteScoutDay,
  refuseScoutDay,
  setRegistrationStatus,
  setScoutDayStatus,
  validateScoutDay,
} from "@/lib/actions/scout-days";

import { PAYMENT_METHOD, PAYMENT_STATUS, REGISTRATION_STATUS, SCOUT_DAY_STATUS } from "@/lib/labels";
import { displayName, fetchProfilesByIds } from "@/lib/queries/profiles";
// Alias : `EligibilityCriteria` est deja le composant d'affichage importe plus haut.
import type { EligibilityCriteria as CriteriaShape } from "@/lib/football";
import { fetchCountries } from "@/lib/countries-api";
import { createClient } from "@/lib/supabase/server";
import { getAdminAccess, requirePermission } from "@/lib/auth";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const i18n = await getAdminI18n();
  return { title: i18n.t("Scout Day") };
}

const EMPTY_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * Le formulaire de modification, et le seul endroit qui demande le
 * referentiel pays (`fetchCountries()`, service externe).
 */
async function EditDialog(
  props: Omit<React.ComponentProps<typeof ScoutDayDialog>, "countries">,
) {
  const countries = await fetchCountries();
  return <ScoutDayDialog countries={countries} {...props} />;
}

export default async function ScoutDayDetailPage({
  params,
}: PageProps<"/[locale]/admin/scout-days/[id]">) {
  const i18n = await getAdminI18n();

  const admin = await requirePermission("events.manage");
  const { permissions } = await getAdminAccess(admin.userId);
  const canValidate = permissions.includes("events.validate");
  const { id } = await params;
  const supabase = await createClient();

  const { data: scoutDay } = await supabase
    .from("scout_days")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!scoutDay) notFound();


  const { data: registrations } = await supabase
    .from("scout_day_registrations")
    .select(
      "id, player_id, status, is_eligible, eligibility_checked_at, payment_id, registered_at",
    )
    .eq("scout_day_id", id)
    .order("registered_at", { ascending: false });

  const rows = registrations ?? [];
  const paymentIds = rows.map((row) => row.payment_id).filter(Boolean) as string[];

  const [profiles, payments, evaluations] = await Promise.all([
    fetchProfilesByIds([
      scoutDay.organizer_id,
      scoutDay.validated_by,
      ...rows.map((row) => row.player_id),
    ]),
    supabase
      .from("payments")
      .select("id, amount, currency, method, status, provider_reference, paid_at")
      .in("id", paymentIds.length ? paymentIds : [EMPTY_UUID]),
    supabase
      .from("scout_evaluations")
      .select(
        `id, registration_id, evaluator_id, ${EVALUATION_SCORE_COLUMNS}, overall_score, comment, visible_to_player, created_at`,
      )
      .in("registration_id", rows.length ? rows.map((row) => row.id) : [EMPTY_UUID]),
  ]);

  const paymentById = new Map((payments.data ?? []).map((row) => [row.id, row]));
  const evaluationsByRegistration = new Map<string, NonNullable<typeof evaluations.data>>();
  for (const evaluation of evaluations.data ?? []) {
    const list = evaluationsByRegistration.get(evaluation.registration_id) ?? [];
    list.push(evaluation);
    evaluationsByRegistration.set(evaluation.registration_id, list);
  }

  const organizer = profiles.get(scoutDay.organizer_id);
  const validator = scoutDay.validated_by ? profiles.get(scoutDay.validated_by) : undefined;
  const awaitingValidation = scoutDay.status === "en_attente_validation";
  const confirmed = rows.filter((row) => ["confirme", "present"].includes(row.status)).length;
  const collected = (payments.data ?? [])
    .filter((payment) => ["reussi", "active_manuellement"].includes(payment.status))
    .reduce((acc, payment) => acc + Number(payment.amount ?? 0), 0);
  const pendingPayments = (payments.data ?? []).filter(
    (payment) => payment.status === "en_attente",
  ).length;

  const criteria = (scoutDay.eligibility_criteria ?? {}) as Record<string, unknown>;

  return (
    <>
      <div>
        <Link
          href={i18n.path("/admin/scout-days")}
          className={cn(buttonVariants({ variant: "ghost", size: "xs" }), "mb-3 -ml-3")}
        >
          <ArrowLeftIcon />
          {i18n.t("Tous les Scout Days")}</Link>
        <PageHeader
          kicker={i18n.t("Scout Days")}
          title={scoutDay.title}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <StatusPill tone={i18n.labels.entry(SCOUT_DAY_STATUS, scoutDay.status).tone}>
                {i18n.labels.label(SCOUT_DAY_STATUS, scoutDay.status)}
              </StatusPill>
              <StatusPill tone={scoutDay.is_paid ? "brand" : "neutral"}>
                {scoutDay.is_paid
                  ? i18n.format.formatAmount(scoutDay.price_amount, scoutDay.price_currency ?? "TND")
                  : i18n.t("Gratuit")}
              </StatusPill>
              <span className="text-muted-foreground">
                {i18n.format.formatDate(scoutDay.event_date)}
                {scoutDay.location ? ` · ${scoutDay.location}` : ""}
              </span>
            </span>
          }
          actions={
            <>
              {/* ⚠️ LE REFERENTIEL PAYS QUITTE LE CHEMIN CRITIQUE. Il vient
                  d'un service externe et n'est lu que par ce formulaire, que
                  l'on n'ouvre pas a chaque visite : attendu ici, il retardait
                  l'affichage de TOUTE la fiche — inscriptions, paiements,
                  rapports compris. Sous sa frontiere, le bouton apparait des
                  que la liste arrive, le reste n'attend plus. */}
              <Suspense fallback={null}>
                <EditDialog
                  value={{
                    id: scoutDay.id,
                    title: scoutDay.title,
                    description: scoutDay.description,
                    event_date: scoutDay.event_date,
                    start_time: scoutDay.start_time,
                    end_time: scoutDay.end_time,
                    location: scoutDay.location,
                    capacity: scoutDay.capacity,
                    location_address: scoutDay.location_address,
                    latitude: scoutDay.latitude,
                    longitude: scoutDay.longitude,
                    // Le jsonb tel quel : le formulaire edite les vraies cles.
                    eligibility_criteria: criteria as CriteriaShape,
                    is_paid: scoutDay.is_paid,
                    price_amount: scoutDay.price_amount,
                    price_currency: scoutDay.price_currency,
                  }}
                />
              </Suspense>
              {scoutDay.status === "publie" ? (
                <ActionButton
                  action={setScoutDayStatus.bind(null, scoutDay.id, "brouillon")}
                  size="sm"
                >
                  {i18n.t("Depublier")}</ActionButton>
              ) : canValidate ? (
                <ActionButton
                  action={
                    awaitingValidation
                      ? validateScoutDay.bind(null, scoutDay.id)
                      : setScoutDayStatus.bind(null, scoutDay.id, "publie")
                  }
                  variant="default"
                  size="sm"
                >
                  <CheckIcon />
                  {awaitingValidation ? i18n.t("Valider") : i18n.t("Publier")}
                </ActionButton>
              ) : null}
              {awaitingValidation && canValidate ? (
                <ReasonDialog
                  action={refuseScoutDay.bind(null, scoutDay.id)}
                  trigger={
                    <button
                      type="button"
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-destructive/40 px-4 text-sm font-medium text-destructive hover:bg-destructive/10"
                    >
                      {i18n.t("Refuser")}</button>
                  }
                  title={i18n.t("Refuser cet evenement")}
                  description={i18n.t("L'evenement retourne en brouillon chez son organisateur, qui recoit le motif en notification.")}
                  label={i18n.t("Motif du refus")}
                  placeholder={i18n.t("Lieu imprecis, tarif incoherent, date a confirmer…")}
                  submitLabel={i18n.t("Refuser l'evenement")}
                />
              ) : null}
              {/* Cloturer ne s'offre que sur un evenement EN LIGNE : on cloture
                  une journee qui a eu lieu. Propose sur un brouillon ou sur un
                  evenement en attente de validation, ce bouton le sortait du
                  circuit de validation et le rendait invisible des joueurs —
                  `cloture` passe le filtre de la RPC mais n'est jamais « ouvert ».
                  C'est arrive en production le 2026-08-31. */}
              {scoutDay.status === "publie" ? (
                <ActionButton
                  action={setScoutDayStatus.bind(null, scoutDay.id, "cloture")}
                  size="sm"
                  confirm={{
                    title: i18n.t("Cloturer cet evenement"),
                    description:
                      i18n.t("A reserver a une journee qui a eu lieu : un evenement cloture n'apparait plus dans les opportunites ouvertes des joueurs. Pour un evenement qui n'aura pas lieu, utilisez « Annuler », qui previent les inscrits."),
                    actionLabel: i18n.t("Cloturer"),
                  }}
                >
                  {i18n.t("Cloturer")}</ActionButton>
              ) : null}
              {["brouillon", "en_attente_validation", "publie"].includes(scoutDay.status) ? (
                <ActionButton
                  action={setScoutDayStatus.bind(null, scoutDay.id, "annule")}
                  variant="destructive"
                  size="sm"
                >
                  <XIcon />
                  {i18n.t("Annuler")}</ActionButton>
              ) : null}
              {/* `redirectTo` : sans lui, le bouton rejouait la page de
                  l'evenement qu'il venait de supprimer, et l'on tombait sur
                  une page introuvable. Rouge et corbeille : c'est le seul geste
                  irreversible de la barre. */}
              <ActionButton
                action={deleteScoutDay.bind(null, scoutDay.id)}
                variant="ghost"
                size="sm"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                redirectTo={i18n.path("/admin/scout-days")}
                confirm={{
                  title: i18n.t("Supprimer cet evenement"),
                  description:
                    i18n.t("L'evenement et ses inscriptions seront definitivement supprimes. Preferez « Annuler » pour un evenement qui n'aura pas lieu."),
                  actionLabel: i18n.t("Supprimer definitivement"),
                }}
              >
                <Trash2Icon />
                {i18n.t("Supprimer")}</ActionButton>
            </>
          }
        />
      </div>

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label={i18n.t("Inscriptions")}
          value={`${i18n.format.formatNumber(rows.length)}${scoutDay.capacity ? ` / ${scoutDay.capacity}` : ""}`}
          hint={i18n.t("{0} confirmees ou presentes", { "0": i18n.format.formatNumber(confirmed) })}
          icon={CalendarDaysIcon}
        />
        <StatCard
          label={i18n.t("Encaisse")}
          value={i18n.format.formatAmount(collected, scoutDay.price_currency ?? "TND")}
          hint={i18n.t("{0} paiement(s) en attente", { "0": i18n.format.formatNumber(pendingPayments) })}
        />
        <StatCard
          label={i18n.t("Evaluations")}
          value={i18n.format.formatNumber(evaluations.data?.length ?? 0)}
          hint={i18n.t("Rapports de scouting saisis")}
        />
        <StatCard
          label={i18n.t("Places restantes")}
          value={
            scoutDay.capacity ? i18n.format.formatNumber(Math.max(0, scoutDay.capacity - rows.length)) : "—"
          }
          hint={scoutDay.capacity ? i18n.t("Capacite declaree") : i18n.t("Aucune capacite definie")}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader title={i18n.t("Fiche de l'evenement")} />
          <div className="space-y-5 px-4 py-5 sm:px-5">
            <DefinitionList
              items={[
                {
                  label: i18n.t("Organisateur"),
                  icon: UserIcon,
                  value: (
                    <Link
                      href={i18n.path(`/admin/utilisateurs/${scoutDay.organizer_id}`)}
                      className="hover:text-brand"
                    >
                      {displayName(organizer, undefined, i18n.locale)}
                    </Link>
                  ),
                },
                { label: i18n.t("Date"), icon: CalendarIcon, value: i18n.format.formatDate(scoutDay.event_date) },
                {
                  label: i18n.t("Horaires"),
                  icon: ClockIcon,
                  value:
                    [scoutDay.start_time, scoutDay.end_time]
                      .filter(Boolean)
                      .map((value) => String(value).slice(0, 5))
                      .join(" – ") || "—",
                },
                { label: i18n.t("Lieu"), icon: MapPinIcon, value: scoutDay.location ?? "—" },
                {
                  label: i18n.t("Capacite"),
                  icon: UsersIcon,
                  value: scoutDay.capacity ? i18n.t("{0} places", { "0": scoutDay.capacity }) : i18n.t("Non limitee"),
                },
                {
                  label: i18n.t("Tarif"),
                  icon: TicketIcon,
                  value: scoutDay.is_paid
                    ? i18n.format.formatAmount(scoutDay.price_amount, scoutDay.price_currency ?? "TND")
                    : i18n.t("Gratuit"),
                },
                {
                  label: i18n.t("Cree le"),
                  icon: FilePlus2Icon,
                  value: i18n.format.formatDateTime(scoutDay.created_at),
                },
                {
                  label: i18n.t("Mis a jour le"),
                  icon: PenLineIcon,
                  value: i18n.format.formatDateTime(scoutDay.updated_at),
                },
                // Trace de validation (migration 0040) : ces trois lignes sont
                // ecrites par le trigger, pas par le back-office.
                ...(scoutDay.submitted_at
                  ? [
                      {
                        label: i18n.t("Soumis le"),
                        icon: SendIcon,
                        value: i18n.format.formatDateTime(scoutDay.submitted_at),
                      },
                    ]
                  : []),
                ...(scoutDay.validated_at
                  ? [
                      {
                        label: scoutDay.status === "publie" ? i18n.t("Valide le") : i18n.t("Decision du"),
                        icon: BadgeCheckIcon,
                        value: i18n.format.formatDateTime(scoutDay.validated_at),
                      },
                      { label: i18n.t("Par"), icon: ShieldCheckIcon, value: displayName(validator, undefined, i18n.locale) },
                    ]
                  : []),
              ]}
            />
            {scoutDay.validation_reason ? (
              <div className="space-y-1.5 rounded-xl bg-destructive/10 px-4 py-3">
                <p className="text-[0.625rem] font-semibold tracking-[0.18em] text-destructive uppercase">
                  {i18n.t("Motif du refus communique a l'organisateur")}</p>
                <p className="text-sm leading-relaxed whitespace-pre-line">
                  {scoutDay.validation_reason}
                </p>
              </div>
            ) : null}
            {scoutDay.description ? (
              <div className="flex items-start gap-3 border-t border-border/60 pt-5">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary">
                  <FileTextIcon className="size-4 text-foreground/70" />
                </span>
                <div className="min-w-0 space-y-1.5">
                  <p className="text-[0.625rem] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
                    {i18n.t("Description")}</p>
                  <p className="text-sm leading-relaxed whitespace-pre-line">
                    {scoutDay.description}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title={i18n.t("Criteres d'eligibilite")}
            description={i18n.t("Filtres declares par l'organisateur. Un critere absent n'est pas filtrant.")}
          />
          <div className="px-4 py-5 sm:px-5">
            <EligibilityCriteria criteria={criteria} />
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title={i18n.t("Inscriptions et paiements")}
          description={i18n.t("Un paiement encaisse hors ligne se debloque via « Activer manuellement ».")}
        />
        {!rows.length ? (
          <EmptyState
            icon={CalendarDaysIcon}
            title={i18n.t("Aucune inscription")}
            description={i18n.t("Aucun joueur ne s'est encore inscrit a cet evenement.")}
          />
        ) : (
          <Table className={STACKED_ON_MOBILE}>
            <TableHeader>
              <TableRow>
                <TableHead>{i18n.t("Joueur")}</TableHead>
                <TableHead>{i18n.t("Statut")}</TableHead>
                <TableHead className="max-lg:hidden">{i18n.t("Eligibilite")}</TableHead>
                <TableHead>{i18n.t("Paiement")}</TableHead>
                <TableHead className="max-lg:hidden">{i18n.t("Evaluation")}</TableHead>
                <TableHead className="max-lg:hidden">{i18n.t("Inscrit le")}</TableHead>
                <TableHead className="text-right">{i18n.t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const player = profiles.get(row.player_id);
                const payment = row.payment_id ? paymentById.get(row.payment_id) : undefined;
                const registrationEvaluations = evaluationsByRegistration.get(row.id) ?? [];
                const bestScore = registrationEvaluations.length
                  ? Math.max(
                      ...registrationEvaluations.map((evaluation) =>
                        Number(evaluation.overall_score ?? 0),
                      ),
                    )
                  : null;

                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <UserCell
                        name={displayName(player, undefined, i18n.locale)}
                        secondary={player?.email}
                        avatarUrl={player?.avatar_url}
                        preview={player}
                        href={i18n.path(`/admin/utilisateurs/${row.player_id}`)}
                      />
                    </TableCell>
                    <TableCell>
                      <StatusPill tone={i18n.labels.entry(REGISTRATION_STATUS, row.status).tone}>
                        {i18n.labels.label(REGISTRATION_STATUS, row.status)}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="max-lg:hidden">
                      {row.is_eligible === null ? (
                        <span className="text-xs text-muted-foreground">{i18n.t("Non verifiee")}</span>
                      ) : (
                        <StatusPill tone={row.is_eligible ? "success" : "danger"}>
                          {row.is_eligible ? i18n.t("Eligible") : i18n.t("Non eligible")}
                        </StatusPill>
                      )}
                    </TableCell>
                    <TableCell>
                      {payment ? (
                        <div className="flex flex-col gap-1">
                          <StatusPill tone={i18n.labels.entry(PAYMENT_STATUS, payment.status).tone}>
                            {i18n.labels.label(PAYMENT_STATUS, payment.status)}
                          </StatusPill>
                          <span className="text-xs text-muted-foreground">
                            {i18n.format.formatAmount(payment.amount, payment.currency ?? "TND")} ·{" "}
                            {i18n.labels.label(PAYMENT_METHOD, payment.method)}
                          </span>
                        </div>
                      ) : scoutDay.is_paid ? (
                        <StatusPill tone="warning">{i18n.t("Aucun paiement")}</StatusPill>
                      ) : (
                        <span className="text-xs text-muted-foreground">{i18n.t("Gratuit")}</span>
                      )}
                    </TableCell>
                    <TableCell className="max-lg:hidden">
                      {bestScore === null ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <span className="font-semibold tabular-nums">
                          {bestScore.toFixed(1)}
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            /100
                          </span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-lg:hidden">
                      {i18n.format.formatDate(row.registered_at)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {row.status !== "confirme" ? (
                          <ActionButton
                            action={setRegistrationStatus.bind(null, row.id, "confirme")}
                          >
                            {i18n.t("Confirmer")}</ActionButton>
                        ) : null}
                        {row.status !== "present" ? (
                          <ActionButton
                            action={setRegistrationStatus.bind(null, row.id, "present")}
                            variant="secondary"
                          >
                            {i18n.t("Present")}</ActionButton>
                        ) : null}
                        {row.status !== "absent" ? (
                          <ActionButton
                            action={setRegistrationStatus.bind(null, row.id, "absent")}
                            variant="ghost"
                          >
                            {i18n.t("Absent")}</ActionButton>
                        ) : null}
                        {row.status !== "refuse" ? (
                          <ActionButton
                            action={setRegistrationStatus.bind(null, row.id, "refuse")}
                            variant="destructive"
                          >
                            {i18n.t("Refuser")}</ActionButton>
                        ) : null}
                        {/* ⚠️ Trois etats, trois gestes. Jusqu'ici seul le
                            paiement DEJA EN ATTENTE avait un bouton : une
                            inscription sans aucune ligne de paiement — le cas
                            NORMAL d'un encaissement en especes, tant que
                            personne ne l'a saisi — affichait « Aucun
                            paiement » sans rien proposer, et un encaissement
                            enregistre par erreur ne pouvait plus etre annule.
                            L'organisateur disposait des deux gestes dans
                            l'application mobile, l'administrateur non. */}
                        {scoutDay.is_paid && !payment ? (
                          <ActionButton
                            action={recordScoutDayPayment.bind(null, row.id)}
                            variant="default"
                          >
                            {i18n.t("Marquer comme paye")}</ActionButton>
                        ) : null}
                        {payment?.status === "en_attente" ? (
                          <ActionButton
                            action={activatePaymentManually.bind(null, payment.id)}
                            variant="default"
                          >
                            {i18n.t("Activer le paiement")}</ActionButton>
                        ) : null}
                        {payment && ["reussi", "active_manuellement"].includes(payment.status) ? (
                          <ActionButton
                            action={cancelScoutDayPayment.bind(null, payment.id)}
                            variant="ghost"
                          >
                            {i18n.t("Annuler l'encaissement")}</ActionButton>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>

      {evaluations.data?.length ? (
        <Panel>
          <PanelHeader
            title={i18n.t("Rapports de scouting")}
            description={i18n.t("Le bareme du score /100 n'est pas fixe par le cahier des charges : les scores affiches sont ceux saisis par les evaluateurs, et la note globale est calculee cote serveur.")}
          />
          <Table className={STACKED_ON_MOBILE}>
            <TableHeader>
              <TableRow>
                <TableHead>{i18n.t("Joueur")}</TableHead>
                {/* UNE colonne, et non quatre fixes : depuis la migration
                    mobile 0091 une evaluation porte six axes ou quatre selon
                    sa date, et quatre en-tetes figes affichaient « Technique
                    0 » sur celles qui n'en ont pas. */}
                <TableHead>{i18n.t("Notes")}</TableHead>
                <TableHead>{i18n.t("Global")}</TableHead>
                <TableHead>{i18n.t("Visible au joueur")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {evaluations.data.map((evaluation) => {
                const registration = rows.find((row) => row.id === evaluation.registration_id);
                const player = registration ? profiles.get(registration.player_id) : undefined;
                return (
                  <TableRow key={evaluation.id}>
                    <TableCell>{displayName(player, undefined, i18n.locale)}</TableCell>
                    <TableCell>
                      <AxisScores row={evaluation} />
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {evaluation.overall_score}
                    </TableCell>
                    <TableCell>
                      <StatusPill tone={evaluation.visible_to_player ? "success" : "neutral"}>
                        {evaluation.visible_to_player ? i18n.t("Publie") : i18n.t("Prive")}
                      </StatusPill>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Panel>
      ) : null}
    </>
  );
}
