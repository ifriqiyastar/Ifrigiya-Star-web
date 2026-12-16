/**
 * Les durees d'un Premium accorde a la main, et le calcul de sa date de fin.
 *
 * Module neutre : il n'importe RIEN. C'est ce qui lui permet d'etre lu a la
 * fois par la Server Action (`lib/actions/finances.ts`) et par la fenetre
 * cliente (`components/admin/premium-dialog.tsx`) — un composant client qui
 * importerait `lib/actions/*` casserait la compilation, la regle du depot —
 * et d'etre execute tel quel par `tests/premium-grant.test.cjs`.
 */

/** La valeur du champ « duree » qui veut dire : pas de date de fin. */
export const PREMIUM_UNLIMITED = "illimitee";

/** Les durees proposees, en mois. L'ordre est celui de la liste deroulante. */
export const PREMIUM_MONTHS = [1, 3, 6, 12, 24] as const;

/**
 * Borne haute, en mois. Ce n'est pas une limite produit mais un garde-fou de
 * saisie : « sans fin » a sa propre valeur, donc un nombre de mois demesure
 * ne peut etre qu'une erreur. La meme borne est posee dans
 * `admin_grant_premium()` — les deux doivent rester d'accord, sans quoi
 * l'ecran accepterait ce que la base refuse.
 */
export const PREMIUM_MAX_MONTHS = 120;

/**
 * Lit le champ « duree » d'un formulaire.
 *
 * Rend `{ months: null }` pour un Premium sans fin, `{ months: n }` pour une
 * duree, et `null` quand la valeur n'est ni l'un ni l'autre. ⚠️ Les trois
 * reponses sont distinctes : confondre « sans fin » et « valeur invalide »
 * ferait accorder un acces perpetuel sur une saisie cassee.
 */
export function parsePremiumDuration(value: unknown): { months: number | null } | null {
  if (value === PREMIUM_UNLIMITED) return { months: null };
  const months = Number(value);
  if (!Number.isInteger(months) || months < 1 || months > PREMIUM_MAX_MONTHS) return null;
  return { months };
}

/**
 * `date + n mois`, **avec le meme debordement que Postgres**.
 *
 * ⚠️ `new Date(y, m + n, d)` DEBORDE : le 31 janvier plus un mois y donne le
 * 3 mars, parce que fevrier n'a pas de 31. Postgres, lui, rabat sur le
 * dernier jour du mois vise — `'2026-01-31'::timestamptz + interval '1 month'`
 * vaut le 28 fevrier. Les deux chemins de ce depot doivent poser la MEME date
 * de fin : la fonction `admin_grant_premium()` quand elle existe, ce calcul
 * quand elle manque. Sans ce rabattement, le meme geste donnerait trois jours
 * de Premium de plus selon l'etat de la base.
 */
export function addMonthsClamped(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const target = new Date(date.getTime());
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  // Dernier jour du mois vise : le jour 0 du mois suivant.
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}
