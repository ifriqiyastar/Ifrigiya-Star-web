import type { Metadata } from "next";
import { CoinsIcon, LanguagesIcon } from "lucide-react";

import { PageHeader } from "@/components/admin/page-header";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { NoteCards } from "@/components/admin/note-cards";
import { LanguageChoice } from "@/components/admin/language-choice";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import { ServerForm } from "@/components/admin/server-form";
import { ActionButton } from "@/components/admin/action-button";
import {
  refreshCurrencyRates,
  setCurrencyConversion,
  setDisplayCurrency,
} from "@/lib/actions/platform-settings";
import { COMMON_CURRENCIES, formatRates } from "@/lib/currency-conversion";
import {
  fetchCollectedCurrencies,
  fetchCurrencyConversion,
} from "@/lib/queries/platform-settings";
import { requireAdmin } from "@/lib/auth";
import { fill, getAdminDict } from "@/lib/i18n/admin";
import { makeFormat } from "@/lib/format";
import { getAdminLocale } from "@/lib/i18n/admin";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getAdminDict();
  return { title: dict.settings.title };
}

/**
 * Les parametres personnels de la session d'administration.
 *
 * Une seule section pour l'instant, et c'est volontaire : la langue est le
 * seul reglage que le produit sait reellement stocker et appliquer. Le reste
 * des preferences qu'un ecran de parametres appelle d'habitude — theme,
 * densite, notifications par courriel — n'a aujourd'hui ni colonne ni
 * prestataire derriere lui, et les afficher desactivees ferait exactement ce
 * que le reste du back-office s'interdit : promettre une fonction qui
 * n'existe pas.
 *
 * `requireAdmin()` est appele ici comme sur toute page d'administration : la
 * mise en page le fait deja, mais chaque page reste lisible seule.
 */
export default async function ParametresPage() {
  await requireAdmin();
  const [dict, conversion, locale, collected] = await Promise.all([
    getAdminDict(),
    fetchCurrencyConversion(),
    getAdminLocale(),
    fetchCollectedCurrencies(),
  ]);
  const { formatDateTime } = makeFormat(locale);

  /**
   * Les devises proposees : la liste ecrite, plus celles que la plateforme
   * encaisse reellement et celles qui ont deja un taux.
   *
   * ⚠️ LES SIENNES D'ABORD. Une devise encaissee absente du selecteur
   * rendrait impossible d'afficher les montants dans leur propre unite,
   * c'est-a-dire sans aucune conversion — la seule vue qui n'approxime
   * rien.
   */
  const currencyOptions = [
    ...new Set([
      ...(conversion.target ? [conversion.target] : []),
      ...Object.keys(conversion.rates),
      ...COMMON_CURRENCIES,
    ]),
  ].sort();

  /**
   * Les devises encaissees qu'aucun taux ne couvre.
   *
   * ⚠️⚠️ C'EST LA SEULE RAISON D'AFFICHER UNE SAISIE MANUELLE. Les taux sont
   * releves automatiquement chez le fournisseur des qu'une devise est
   * choisie ; il en cote cent soixante-six, dont toutes celles du selecteur.
   * Montrer en permanence un champ « taux de change » faisait passer le
   * reglage pour manuel alors qu'il ne l'est pas, et invitait a retaper a la
   * main ce que la machine venait de relever. Le rattrapage n'apparait donc
   * que s'il a quelque chose a rattraper.
   */
  const uncovered = conversion.target
    ? collected.filter(
        (code) => code !== conversion.target && !(code in conversion.rates),
      )
    : [];
  const d = dict.settings;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        breadcrumb={[{ label: dict.settings.breadcrumb }, { label: dict.settings.title }]}
        title={dict.settings.title}
        description={dict.settings.description}
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <Panel className="lg:col-span-7">
          <PanelHeader
            title={dict.settings.languagePanel}
            description={dict.settings.languagePanelDesc}
          />
          <div className="p-5">
            <LanguageChoice />
          </div>
        </Panel>

        {/*
          La devise de presentation et ses taux.

          ⚠️ LE TAUX EST UNE DONNEE, PAS UNE CONSTANTE DU CODE. Le client
          veut un total unique en euro ; un tel total est legitime a
          condition que le taux qui le produit soit affiche et modifiable.
          Enfoui dans le code, il deviendrait un chiffre que personne ne
          peut ni verifier ni corriger.

          ⚠️ Une devise SANS taux n'est pas convertie, pas comptee, et
          l'ecran la nomme. Laisser ce champ vide est donc un etat lisible —
          seule la devise cible est alors convertie — et non un etat faux.
        */}
        <Panel className="lg:col-span-5">
          <PanelHeader title={d.currencyPanel} description={d.currencyPanelDesc} />
          {/* ⚠️ UN SEUL GESTE : choisir la devise releve ses taux dans la
              foulee. Les deux moities n'ont pas de sens separees — une
              devise sans taux affiche « EUR » sans rien convertir, des taux
              sans devise n'affichent rien — et laisser l'administrateur
              tenir la sequence lui-meme l'exposerait a un etat
              intermediaire faux. */}
          <ServerForm
            action={setDisplayCurrency}
            className="space-y-4 p-5"
            submitLabel={d.currencyApply}
          >
            <div className="space-y-1.5">
              <Label htmlFor="display_currency">{d.currencyTarget}</Label>
              <NativeSelect
                id="display_currency"
                name="display_currency"
                defaultValue={conversion.target ?? ""}
              >
                {/* Ne rien convertir reste un choix, et le premier :
                    c'est la seule vue qui n'approxime rien. */}
                <option value="">{d.currencyNone}</option>
                {currencyOptions.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </NativeSelect>
              <p className="text-[0.6875rem] text-muted-foreground">{d.currencyTargetHint}</p>
            </div>
          </ServerForm>

          {/* ⚠️ LE RATTRAPAGE MANUEL N'APPARAIT QUE S'IL SERT. Les taux sont
              releves automatiquement ; un champ de saisie affiche en
              permanence faisait passer le reglage pour manuel et invitait a
              retaper ce que la machine venait de relever. */}
          {uncovered.length ? (
            <ServerForm
              action={setCurrencyConversion}
              className="space-y-4 border-t border-border/70 p-5"
              submitLabel={d.currencySave}
            >
              <input type="hidden" name="display_currency" value={conversion.target ?? ""} />
              <div className="space-y-1.5">
                <Label htmlFor="exchange_rates">{d.currencyRates}</Label>
                <p className="text-[0.6875rem] text-warning">
                  {fill(d.currencyUncovered, { list: uncovered.join(", ") })}
                </p>
                <Input
                  id="exchange_rates"
                  name="exchange_rates"
                  defaultValue={formatRates(conversion.rates)}
                  placeholder="USD=0.92, TND=0.29"
                  autoComplete="off"
                />
                <p className="text-[0.6875rem] text-muted-foreground">{d.currencyRatesHint}</p>
              </div>
            </ServerForm>
          ) : null}

          <div className="space-y-2 border-t border-border/70 p-5">
            {/* ⚠️ LA PROVENANCE ET LA DATE, A COTE DES TAUX. Un taux qui
                chiffre de l'argent doit pouvoir etre remonte a sa source, et
                un barème quotidien vieux de six jours n'est pas un barème
                d'aujourd'hui. Les taire laisserait croire a une fraicheur
                que rien ne garantit. */}
            {/* ⚠️ LA PROVENANCE ET LA DATE, A COTE DES TAUX. Un taux qui
                chiffre de l'argent doit pouvoir etre remonte a sa source, et
                un barème quotidien vieux de six jours n'est pas un barème
                d'aujourd'hui. */}
            {conversion.updatedAt ? (
              <p className="text-[0.6875rem] text-muted-foreground">
                {fill(conversion.source ? d.currencyFetched : d.currencyTyped, {
                  date: formatDateTime(conversion.updatedAt),
                  source: conversion.source ?? "",
                })}
              </p>
            ) : null}
            {/* Le relevé est un GESTE, pas un effet de bord d'un affichage :
                une page qui ecrirait en se chargeant ferait varier un chiffre
                d'argent sans que personne ne l'ait demande. Choisir une
                devise le declenche deja ; ce bouton ne sert qu'a rafraichir
                sans changer de devise. */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <ActionButton action={refreshCurrencyRates} variant="outline">
                {d.currencyFetch}
              </ActionButton>
              <span className="text-[0.6875rem] text-muted-foreground">{d.currencyFetchHint}</span>
            </div>
          </div>
        </Panel>
      </div>

      <NoteCards
        notes={[
          { icon: LanguagesIcon, title: dict.language.label, body: d.scopeNote },
          { icon: CoinsIcon, title: d.currencyPanel, body: d.currencyNote },
        ]}
      />
    </div>
  );
}
