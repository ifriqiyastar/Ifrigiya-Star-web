"use client";

import * as React from "react";
import { ImageOffIcon, Loader2Icon, SendIcon, UserRoundIcon } from "lucide-react";

import { AccountPicker, type Account } from "@/components/admin/account-picker";
import { Button } from "@/components/ui/button";
import { useAdminTranslations } from "@/lib/i18n/admin-client";
import {
  fetchFeedPlayerPhotos,
  publishFeedPost,
  searchFeedPlayers,
} from "@/lib/actions/feed-posts";
import { MAX_POST_CONTENT, type FeedPlayerPhoto } from "@/lib/feed-post-shared";
import { cn } from "@/lib/utils";

/**
 * §9 — le composeur du fil (migration mobile `0144`).
 *
 * Trois gestes, dans l'ordre ou le client les a decrits : **choisir un
 * joueur**, **choisir une de ses photos**, **ecrire**. La photo est
 * facultative, le texte aussi — mais pas les deux.
 *
 * ⚠️ **Le joueur n'est PAS enregistre sur la publication**, et c'est une
 * limite assumee du schema : `posts` ne porte ni joueur mis en avant ni
 * seconde image. Choisir un joueur sert donc ici a **retrouver ses photos**,
 * et son nom n'arrive dans la publication que si l'administration l'ecrit.
 * Lier formellement la publication au joueur demanderait une colonne de plus
 * sur `posts` — donc un grant explicite (regle du depot) et une reecriture de
 * `feed_posts()`, qui a deja ete elargie six fois. C'est une decision a
 * prendre pour elle-meme, pas un effet de bord de ce composeur.
 *
 * ⚠️ **Une photo par publication.** `posts.media_url` est une colonne, pas un
 * tableau. Pour en montrer trois, on publie trois fois — ce qui reste
 * honnete vis-a-vis du fil, ou un carrousel silencieux n'existerait pas.
 */
export function FeedPostComposer() {
  const i18n = useAdminTranslations();
  const [player, setPlayer] = React.useState<Account | null>(null);
  const [photos, setPhotos] = React.useState<FeedPlayerPhoto[]>([]);
  const [photoPath, setPhotoPath] = React.useState<string | null>(null);
  const [loadingPhotos, setLoadingPhotos] = React.useState(false);
  const [content, setContent] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ ok: boolean; message: string } | null>(null);

  /**
   * La galerie se charge **dans le gestionnaire de choix**, pas dans un
   * effet.
   *
   * ⚠️ C'est la regle `react-hooks/set-state-in-effect`, et elle a raison
   * ici : changer de joueur est un EVENEMENT, pas une synchronisation avec
   * un systeme exterieur. Un `useEffect([player])` devait appeler
   * `setPhotos([])` et `setLoadingPhotos(true)` dans son corps — donc des
   * rendus en cascade a chaque frappe du selecteur.
   *
   * ⚠️ `requestRef` ecarte les reponses perimees : on peut changer de joueur
   * pendant un chargement, et la reponse en retard afficherait les photos de
   * quelqu'un d'autre sous le nom courant. Comparer a `player` ne suffirait
   * pas — revenir au meme joueur relancerait la meme comparaison vraie.
   */
  const requestRef = React.useRef(0);

  async function selectPlayer(account: Account | null) {
    const ticket = ++requestRef.current;
    setPlayer(account);
    setPhotos([]);
    setPhotoPath(null);
    if (!account) {
      setLoadingPhotos(false);
      return;
    }
    setLoadingPhotos(true);
    try {
      const rows = await fetchFeedPlayerPhotos(account.id);
      if (requestRef.current === ticket) setPhotos(rows);
    } catch {
      if (requestRef.current === ticket) setPhotos([]);
    } finally {
      if (requestRef.current === ticket) setLoadingPhotos(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      const outcome = await publishFeedPost({ content, photoPath });
      setResult(outcome);
      // On ne vide le formulaire qu'en cas de succes : apres un refus, le
      // texte redige doit rester a l'ecran. Le perdre est exactement ce que
      // le garde-fou des coordonnees (0088) a deja coute une fois.
      if (outcome.ok) {
        setContent("");
        // ⚠️ Par `selectPlayer(null)` et non par trois `setState` separes :
        // c'est lui qui invalide aussi la requete de galerie en cours.
        await selectPlayer(null);
      }
    } finally {
      setBusy(false);
    }
  }

  const empty = !content.trim() && !photoPath;

  return (
    <form onSubmit={submit} className="space-y-5">
      <section className="space-y-2">
        <Label>{i18n.t("1. Le joueur a mettre en avant")}</Label>
        <AccountPicker
          value={player?.id ?? ""}
          selected={player}
          onSelect={selectPlayer}
          search={searchFeedPlayers}
          disabled={busy}
        />
        <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
          {i18n.t("Le choix sert a retrouver ses photos. Son nom n'apparait dans la publication que si vous l'ecrivez.")}
        </p>
      </section>

      <section className="space-y-2">
        <Label>{i18n.t("2. La photo")}</Label>
        {!player ? (
          <Placeholder icon={UserRoundIcon}>
            {i18n.t("Choisissez d'abord un joueur pour voir ses photos.")}
          </Placeholder>
        ) : loadingPhotos ? (
          <Placeholder icon={Loader2Icon} spin>
            {i18n.t("Chargement des photos…")}
          </Placeholder>
        ) : !photos.length ? (
          <Placeholder icon={ImageOffIcon}>
            {i18n.t("Ce joueur n'a aucune photo. Vous pouvez publier un texte seul.")}
          </Placeholder>
        ) : (
          <>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {photos.map((photo) => {
                const picked = photoPath === photo.path;
                return (
                  <li key={photo.id}>
                    {/* Un bouton, pas une case a cocher sur une image : le
                        choix est exclusif et la cible doit faire toute la
                        vignette, pas un carre de 16 px dans un coin. */}
                    <button
                      type="button"
                      onClick={() => setPhotoPath(picked ? null : photo.path)}
                      disabled={busy}
                      aria-pressed={picked}
                      className={cn(
                        "relative block aspect-square w-full overflow-hidden rounded-lg border-2 transition",
                        picked
                          ? "border-primary ring-2 ring-primary/30"
                          : "border-transparent hover:border-muted-foreground/40",
                      )}
                    >
                      {photo.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={photo.previewUrl}
                          alt={photo.caption ?? ""}
                          className="size-full object-cover"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center bg-muted">
                          <ImageOffIcon className="size-4 text-muted-foreground" />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
              {i18n.t("Une photo par publication. Touchez-la de nouveau pour la retirer.")}
            </p>
          </>
        )}
      </section>

      <section className="space-y-2">
        <Label htmlFor="feed-content">{i18n.t("3. Le texte")}</Label>
        <textarea
          id="feed-content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          disabled={busy}
          rows={5}
          maxLength={MAX_POST_CONTENT}
          placeholder={i18n.t("Ex : ce que la communaute lira dans son fil.")}
          className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
          {/* La regle de 0088 vaut pour l'administration aussi : la dire
              AVANT la frappe, pas en refus apres l'envoi. */}
          {i18n.t("Pas de telephone, d'e-mail ni de reseau social dans le texte : la base les refuse, pour tout le monde.")}
        </p>
      </section>

      {result ? (
        <p
          aria-live="polite"
          className={cn(
            "rounded-lg px-3 py-2 text-xs",
            result.ok ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive",
          )}
        >
          {result.message}
        </p>
      ) : null}

      {/* ⚠️ Le bouton n'est PAS desactive quand le formulaire est vide : un
          bouton mort sans explication est pire qu'un refus explique. Il
          l'est pendant l'envoi, ce qui est un etat, pas un jugement. */}
      <Button type="submit" disabled={busy} className="gap-2">
        {busy ? <Loader2Icon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
        {i18n.t("Publier au fil")}
      </Button>
      {empty ? (
        <span className="ml-3 text-[0.6875rem] text-muted-foreground">
          {i18n.t("Ecrivez un texte ou choisissez une photo.")}
        </span>
      ) : null}
    </form>
  );
}

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-foreground">
      {children}
    </label>
  );
}

function Placeholder({
  icon: Icon,
  spin,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  spin?: boolean;
  children: React.ReactNode;
}) {
  return (
    <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-4 text-xs text-muted-foreground">
      <Icon className={cn("size-4 shrink-0", spin && "animate-spin")} />
      {children}
    </p>
  );
}
