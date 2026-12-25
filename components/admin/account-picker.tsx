"use client";

import * as React from "react";
import { CheckIcon, Loader2Icon, SearchIcon, UserRoundIcon, XIcon } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/lib/format";
import { useAdminTranslations } from "@/lib/i18n/admin-client";
import { cn } from "@/lib/utils";

export type Account = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  /**
   * La ligne secondaire, quand « adresse · role » ne dit pas ce qu'il faut.
   * ⚠️ Ajoute pour l'organisateur d'un Scout Day, qui n'est pas une ligne de
   * `profiles` mais de `professional_profiles` : il n'a pas d'adresse
   * e-mail (verifie sur la base — `professional_profiles.email` repond
   * `42703`), et ce qui l'identifie est son organisation. Faire passer un
   * nom d'organisation par le champ `email` aurait affiche la bonne chose
   * en mentant sur ce qu'elle est.
   */
  subtitle?: string;
  /**
   * Photo du compte, **deja signee** par l'appelant. Le bucket `avatars` est
   * prive depuis la migration mobile `0051` : une URL publique stockee en
   * base rend 400 et la vignette reste vide, sans erreur. Absente, la
   * pastille d'initiales reprend sa place.
   */
  photoUrl?: string | null;
};

/**
 * Choix d'un compte destinataire, par recherche.
 *
 * ⚠️ **Remplace un `<select>` natif de deux mille lignes.** Celui-ci ne se
 * parcourait pas — il fallait deviner l'ordre alphabetique et faire defiler —
 * et surtout il obligeait la page a serialiser deux mille comptes a chaque
 * ouverture, pour un choix qu'on fait rarement. La recherche interroge le
 * serveur au fil de la frappe et ne rend que ce qui s'affiche.
 *
 * ⚠️ La liste est un `role="listbox"` pilote a `aria-activedescendant` : le
 * focus reste dans le champ de saisie pendant qu'on parcourt aux fleches,
 * ce qui est le motif attendu d'une zone de recherche — deplacer le focus
 * sur chaque option couperait la frappe.
 */
export function AccountPicker({
  value,
  selected,
  onSelect,
  search,
  disabled,
  name = "target_value",
  placeholder,
  emptyLabel,
  minChars = 2,
  pageSize = 12,
}: {
  /** Identifiant retenu, ou chaine vide. */
  value: string;
  /** Le compte deja choisi, pour l'afficher sans le rechercher. */
  selected: Account | null;
  onSelect: (account: Account | null) => void;
  search: (query: string) => Promise<Account[]>;
  disabled?: boolean;
  /**
   * Le nom du champ cache, donc la cle attendue dans le `FormData` du
   * Server Action. Par defaut celui de la diffusion de notifications, le
   * premier appelant — un autre formulaire passe le sien.
   */
  name?: string;
  /** Invite du champ de recherche : elle dit **ou** la recherche cherche. */
  placeholder?: string;
  /** Phrase affichee quand la recherche ne rend rien. */
  emptyLabel?: string;
  /**
   * Nombre de caracteres avant que la recherche parte. **Zero** fait
   * apparaitre une premiere liste des l'ouverture, ce qui evite le panneau
   * qui ne contient qu'une consigne — on voit ce qu'on peut choisir, puis on
   * affine. Deux par defaut : c'est ce que demande l'annuaire complet des
   * comptes, ou un seul caractere ramenerait la moitie de la base.
   */
  minChars?: number;
  /**
   * Nombre de resultats que la recherche rend au plus. Sert **uniquement** a
   * dire que la liste est coupee : une liste tronquee en silence se lit comme
   * une liste complete, et on conclut qu'un compte n'existe pas.
   */
  pageSize?: number;
}) {
  const i18n = useAdminTranslations();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Account[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();

  // La recherche part apres une pause de frappe : une requete par touche
  // ferait dix allers-retours pour un nom de dix lettres.
  //
  // ⚠️ Rien ne part tant que le panneau est ferme : avec `minChars = 0` la
  // premiere liste doit arriver a l'ouverture, pas au montage d'un formulaire
  // qu'on n'a pas encore touche.
  React.useEffect(() => {
    if (!open) return;
    const term = query.trim();
    let cancelled = false;
    // ⚠️ Tout `setState` vit **dans** le minuteur, jamais dans le corps de
    // l'effet : `react-hooks` refuse le second (« cascading renders »), et il
    // a raison — l'indicateur de recherche doit s'allumer quand la requete
    // part, pas a chaque touche.
    const timer = setTimeout(() => {
      if (term.length < minChars) {
        setResults([]);
        return;
      }
      setBusy(true);
      search(term)
        .then((rows) => {
          // Une reponse arrivee apres une frappe plus recente est perimee :
          // l'afficher ferait clignoter la liste vers un etat passe.
          if (cancelled) return;
          setResults(rows);
          setActive(0);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, search, open, minChars]);

  // Un clic hors du panneau le referme, comme tout menu.
  React.useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const choose = (account: Account) => {
    onSelect(account);
    setOpen(false);
    setQuery("");
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!results.length) return;
      setActive((index) =>
        event.key === "ArrowDown"
          ? (index + 1) % results.length
          : (index - 1 + results.length) % results.length,
      );
      return;
    }
    if (event.key === "Enter" && results[active]) {
      event.preventDefault();
      choose(results[active]);
      return;
    }
    if (event.key === "Escape") setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      {/* La valeur retenue voyage dans `FormData` sous le nom attendu par le
          Server Action : le composant n'en change pas le contrat. */}
      <input type="hidden" name={name} value={value} />

      {selected && !open ? (
        /* La fiche retenue occupe la meme boite que le champ de recherche :
           hauteur, bordure et fond de `Input`. Sans cadre, le choix fait
           flotter deux lignes de texte au milieu d'un formulaire ou tous les
           autres champs sont encadres — c'est ce qui faisait « pas fini ». */
        <div className="flex min-h-10 w-full items-center gap-2.5 rounded-md border border-input bg-secondary px-2.5 py-1.5">
          <Thumb name={selected.name} photoUrl={selected.photoUrl} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold leading-tight">{selected.name}</span>
            {subtitleOf(selected) ? (
              <span className="block truncate text-[0.6875rem] leading-tight text-muted-foreground">
                {subtitleOf(selected)}
              </span>
            ) : null}
            {detailOf(selected) ? (
              <span className="block truncate text-[0.6875rem] leading-tight text-muted-foreground/80">
                {detailOf(selected)}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen(true)}
            className="h-7 shrink-0 rounded-md px-2 text-[0.6875rem] font-semibold text-brand hover:bg-accent"
          >
            {i18n.t("Changer")}
          </button>
          <button
            type="button"
            disabled={disabled}
            aria-label={i18n.t("Retirer le compte choisi")}
            onClick={() => onSelect(null)}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative flex h-10 w-full items-center rounded-md border border-input bg-secondary px-3.5 transition-colors focus-within:border-ring/60">
          <SearchIcon className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
          <input
            role="combobox"
            aria-expanded={open && results.length > 0}
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            value={query}
            disabled={disabled}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            placeholder={placeholder ?? i18n.t("Chercher un compte par nom ou adresse")}
            className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground"
          />
          {busy ? (
            <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" />
          ) : null}
        </div>
      )}

      {open && !selected ? (
        <div className="absolute z-20 mt-1.5 w-full overflow-hidden rounded-lg border border-border bg-card shadow-lg">
          {query.trim().length < minChars ? (
            /* ⚠️ N'arrive plus qu'aux appelants qui exigent deux caracteres
               (`minChars = 2`). Partout ailleurs le panneau s'ouvre sur une
               premiere liste : un panneau qui ne contient qu'une consigne
               fait toucher deux fois pour ne rien voir. */
            <p className="px-3 py-2.5 text-xs text-muted-foreground">
              {i18n.t("Tapez au moins {0} caracteres pour chercher.", { "0": minChars })}
            </p>
          ) : results.length ? (
            <>
              <ul id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1">
                {results.map((account, index) => (
                  <li key={account.id}>
                    <button
                      type="button"
                      id={`${listId}-${index}`}
                      role="option"
                      aria-selected={index === active}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(account)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left",
                        index === active && "bg-accent",
                      )}
                    >
                      <Thumb name={account.name} photoUrl={account.photoUrl} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium leading-tight">
                          {account.name}
                        </span>
                        {subtitleOf(account) ? (
                          <span className="block truncate text-[0.6875rem] leading-tight text-muted-foreground">
                            {subtitleOf(account)}
                          </span>
                        ) : null}
                        {detailOf(account) ? (
                          <span className="block truncate text-[0.6875rem] leading-tight text-muted-foreground/80">
                            {detailOf(account)}
                          </span>
                        ) : null}
                      </span>
                      {account.id === value ? (
                        <CheckIcon className="size-4 shrink-0 text-brand" />
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
              {/* ⚠️ Une liste coupee en silence se lit comme une liste
                  complete : on cherche un nom, on ne le voit pas, on conclut
                  qu'il n'existe pas. Meme regle que les exports CSV du depot,
                  qui disent tous ce qu'ils laissent dehors. */}
              {results.length >= pageSize ? (
                <p className="border-t border-border px-3 py-2 text-[0.6875rem] text-muted-foreground">
                  {i18n.t("Les {0} premiers resultats. Affinez la recherche pour voir les autres.", {
                    "0": pageSize,
                  })}
                </p>
              ) : null}
            </>
          ) : (
            <p className="px-3 py-2.5 text-xs text-muted-foreground">
              {busy ? i18n.t("Recherche en cours") : (emptyLabel ?? i18n.t("Aucun compte ne correspond."))}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * La troisieme ligne : l'adresse e-mail, **et seulement quand l'appelant a
 * ecrit sa propre deuxieme ligne**. Sans `subtitle`, `subtitleOf()` affiche
 * deja « adresse · role » : l'ajouter ici l'ecrirait deux fois.
 */
function detailOf(account: Account) {
  return account.subtitle ? account.email : null;
}

/** La ligne secondaire d'une entree : celle qu'on lui a donnee, sinon
 *  « adresse · role », la forme d'origine. */
function subtitleOf(account: Account) {
  return account.subtitle ?? [account.email, account.role].filter(Boolean).join(" · ");
}

/**
 * La vignette d'une entree : la photo si on l'a, les initiales sinon.
 *
 * ⚠️ `Avatar` du systeme, pas une pastille maison : c'est le composant que
 * portent deja les vingtaines de `<UserCell>` du back-office, et une copie
 * divergerait a la premiere retouche.
 */
function Thumb({ name, photoUrl }: { name: string; photoUrl?: string | null }) {
  return (
    <Avatar className="size-8 shrink-0 rounded-full">
      {photoUrl ? <AvatarImage src={photoUrl} alt="" /> : null}
      <AvatarFallback className="rounded-full bg-accent text-[0.5625rem] font-bold tracking-wider">
        {name ? initials(name) : <UserRoundIcon className="size-3.5" />}
      </AvatarFallback>
    </Avatar>
  );
}
