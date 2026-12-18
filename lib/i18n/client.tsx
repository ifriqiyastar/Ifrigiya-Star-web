"use client";

import { createContext, useContext } from "react";

import type { Dictionary } from "./dictionaries";
import { DEFAULT_LOCALE, LOCALE_DIR, LOCALE_TAG, type Locale } from "./config";

/**
 * Le pendant client de `getDictionary()`.
 *
 * `next/root-params` est interdit aux composants client, donc la langue et son
 * dictionnaire descendent une seule fois depuis la mise en page de `[locale]`
 * et vivent ensuite dans un contexte. Les composants client lisent
 * `useI18n()` au lieu de recevoir leurs textes en props : la barre de
 * navigation, le carrousel et le formulaire de contact en ont tous besoin, et
 * les faire transiter par des props traverserait des composants qui n'en
 * utilisent aucun.
 */
type I18nValue = {
  locale: Locale;
  dict: Dictionary;
  dir: "ltr" | "rtl";
  intlTag: string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({
  locale,
  dict,
  children,
}: {
  locale: Locale;
  dict: Dictionary;
  children: React.ReactNode;
}) {
  return (
    <I18nContext.Provider
      value={{ locale, dict, dir: LOCALE_DIR[locale], intlTag: LOCALE_TAG[locale] }}
    >
      {children}
    </I18nContext.Provider>
  );
}

/**
 * La variante tolerante, pour les composants qui peuvent se rendre **hors**
 * du fournisseur : la page d'erreur du site public (`app/[locale]/error.tsx`)
 * se rend au-dessus de la mise en page quand c'est elle qui a echoue, et
 * jeter la masquerait l'erreur reelle.
 *
 * ⚠️ ELLE REND `null` PLUTOT QU'UN DICTIONNAIRE DE REPLI, et c'est le poids
 * du paquet qui le decide : importer `messages/fr.json` ici mettrait 48 ko de
 * JSON dans le lot commun a TOUS les composants client du site — l'entete, le
 * carrousel, le formulaire — alors que le dictionnaire leur arrive deja du
 * serveur. L'appelant qui a besoin d'un repli l'importe chez lui, ou il ne
 * pese que sur sa propre route.
 */
export function useI18nSafe(): I18nValue | null {
  return useContext(I18nContext);
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  // Un composant client rendu hors du fournisseur n'a aucun texte a afficher :
  // mieux vaut une erreur nette au developpement qu'une page vide en ligne.
  if (!value) {
    throw new Error("useI18n doit etre appele sous <I18nProvider>.");
  }
  return value;
}

export { DEFAULT_LOCALE };
export type { Locale };
