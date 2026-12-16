"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CoinsIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ActionResult } from "@/lib/actions/result";
import { useAdminI18n } from "@/lib/i18n/admin-client";
import { cn } from "@/lib/utils";

/** La valeur du choix « ne rien convertir ». */
const NONE = "__aucune__";

/**
 * Le nom et le symbole d'une devise, dans la langue de l'administration.
 *
 * ⚠️ PAR `Intl`, PAS PAR UNE TABLE ECRITE A LA MAIN. Une liste de noms
 * recopiee serait a traduire deux fois et vieillirait ; le navigateur
 * connait deja les cent soixante-six, dans les deux langues du back-office.
 * Une devise qu'il ne nomme pas retombe sur son code, ce qui reste exact.
 */
function describe(code: string, locale: string): { name: string; symbol: string } {
  let name = code;
  let symbol = code;
  try {
    name = new Intl.DisplayNames([locale], { type: "currency" }).of(code) ?? code;
  } catch {
    /* le code seul fera l'affaire */
  }
  try {
    const parts = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(1);
    symbol = parts.find((part) => part.type === "currency")?.value ?? code;
  } catch {
    /* idem */
  }
  return { name, symbol };
}

/**
 * La devise dans laquelle les montants agreges sont presentes, changeable
 * depuis l'en-tete.
 *
 * ⚠️⚠️ C'EST UN REGLAGE DE PLATEFORME, PAS UNE PREFERENCE D'AFFICHAGE. Le
 * choix est ecrit dans `platform_settings` : il vaut pour TOUS les
 * administrateurs. Le mettre a portee de main ne doit pas le faire passer
 * pour un filtre personnel — d'ou l'intitule accessible qui le dit, et le
 * refus explicite quand le compte n'a pas le droit (`setDisplayCurrency()`
 * exige `events.validate`, comme la policy exige `is_super_admin()`). Le
 * controle reste visible et c'est le serveur qui tranche, le motif en
 * toast : la regle de tout ce back-office.
 *
 * ⚠️ `Select` DE BASE UI ET NON UN `<select>` NATIF, par exception a la
 * convention du depot. Celle-ci reserve le natif aux formulaires lus en
 * `FormData` ; ici il n'y a pas de formulaire, et surtout chaque entree doit
 * porter trois informations — le code, le nom en toutes lettres et le
 * symbole — qu'un `<option>` ne sait afficher que collees en une chaine.
 * Les devises reellement encaissees sont par ailleurs regroupees a part, ce
 * qu'un natif ne fait pas non plus.
 */
export function CurrencySelect({
  action,
  value,
  collected,
  others,
  label,
  noneLabel,
  collectedLabel,
  othersLabel,
}: {
  /** `setDisplayCurrency`, liee cote serveur. */
  action: (formData: FormData) => Promise<ActionResult>;
  value: string;
  /** Les devises que la plateforme encaisse reellement. */
  collected: string[];
  /** Les autres, proposees pour la lecture. */
  others: string[];
  label: string;
  noneLabel: string;
  collectedLabel: string;
  othersLabel: string;
}) {
  const { locale, dict } = useAdminI18n();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function choose(next: string) {
    const code = next === NONE ? "" : next;
    if (code === value) return; // rien a ecrire, rien a releve
    const formData = new FormData();
    formData.set("display_currency", code);
    startTransition(async () => {
      try {
        const result = await action(formData);
        if (result.ok) {
          toast.success(result.message);
          // Tout l'ecran tient a ce choix — tuiles, graphique, finances :
          // on relit depuis le serveur plutot que de recoller un etat local.
          router.refresh();
        } else {
          toast.error(result.message);
        }
      } catch {
        toast.error(dict.common.actionFailed);
      }
    });
  }

  const active = value ? describe(value, locale) : null;

  const option = (code: string) => {
    const { name, symbol } = describe(code, locale);
    return (
      <SelectItem key={code} value={code}>
        {/* Le symbole dans une case de largeur fixe : sans elle, « € » et
            « F CFA » decalaient le code d'une ligne a l'autre et la colonne
            cessait de se lire.

            ⚠️ VIDE QUAND LE SYMBOLE EST LE CODE. `Intl` retombe sur le code
            pour les devises sans symbole court — le dinar, le dirham, le
            franc CFA — et la ligne affichait alors « TND  TND  dinar
            tunisien ». La case reste la pour tenir l'alignement ; elle ne
            repete simplement pas ce que la colonne d'a cote dit deja. */}
        <span className="inline-flex w-7 shrink-0 justify-center text-xs font-semibold text-muted-foreground">
          {symbol === code ? "" : symbol}
        </span>
        <span className="font-semibold tabular-nums">{code}</span>
        {/* ⚠️ `first-letter:uppercase`, PAS `capitalize` : celui-ci met une
            majuscule a CHAQUE mot, et `Intl` rend « dollar des Etats-Unis »
            — qui devenait « Dollar Des États-Unis ». */}
        <span className="truncate text-xs text-muted-foreground first-letter:uppercase">
          {name}
        </span>
      </SelectItem>
    );
  };

  return (
    <Select value={value || NONE} onValueChange={(next) => choose(String(next))} disabled={pending}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        aria-busy={pending}
        className={cn(
          "h-8 gap-2 rounded-full border-transparent py-0 pr-2.5 pl-2.5 text-xs transition-colors",
          // Une conversion active se VOIT : la pastille prend l'accent de la
          // marque. Sans conversion elle reste sourde — c'est l'etat neutre,
          // celui qui n'approxime rien, pas un etat a signaler.
          active
            ? "bg-brand/12 text-brand ring-1 ring-brand/25 hover:bg-brand/18"
            : "bg-accent text-muted-foreground hover:text-foreground",
        )}
      >
        {pending ? (
          <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
        ) : (
          <CoinsIcon className={cn("size-3.5 shrink-0", active ? "text-brand" : "")} />
        )}
        <SelectValue>
          {active ? (
            <span className="flex items-baseline gap-1">
              <span className="font-bold tabular-nums">{value}</span>
              <span className="text-[0.6875rem] opacity-70">{active.symbol}</span>
            </span>
          ) : (
            <span className="font-semibold">{noneLabel}</span>
          )}
        </SelectValue>
      </SelectTrigger>

      <SelectContent align="start" alignItemWithTrigger={false} className="w-80">
        <SelectGroup>
          {/* ⚠️ « Aucune conversion » EN PREMIER, et dit en toutes lettres :
              c'est la seule vue qui n'approxime rien, pas un repli. */}
          <SelectItem value={NONE}>
            <span className="inline-flex w-7 shrink-0 justify-center text-xs text-muted-foreground">
              —
            </span>
            <span className="font-semibold">{noneLabel}</span>
          </SelectItem>
        </SelectGroup>

        {/* Les devises de la plateforme d'abord : ce sont les seules ou
            « convertir » veut dire « ne rien convertir du tout » pour une
            partie des montants. */}
        {collected.length ? (
          <SelectGroup className="border-t border-border/70">
            <SelectLabel className="px-3 py-1.5 text-[0.625rem] tracking-wider uppercase">
              {collectedLabel}
            </SelectLabel>
            {collected.map(option)}
          </SelectGroup>
        ) : null}

        {others.length ? (
          <SelectGroup className="border-t border-border/70">
            <SelectLabel className="px-3 py-1.5 text-[0.625rem] tracking-wider uppercase">
              {othersLabel}
            </SelectLabel>
            {others.map(option)}
          </SelectGroup>
        ) : null}
      </SelectContent>
    </Select>
  );
}
