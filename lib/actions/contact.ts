"use server";

import { headers } from "next/headers";
import { Resend } from "resend";

import { rateLimit } from "@/lib/rate-limit";
import { TURNSTILE_ENFORCED, verifyTurnstile } from "@/lib/turnstile";

export type ContactResult = {
  ok: boolean;
  reason?: "missing" | "invalid" | "too_many" | "captcha" | "unconfigured" | "send_failed";
};

/**
 * Les plafonds du formulaire, **cote serveur**. Le formulaire porte deja des
 * `maxLength`, mais un attribut HTML ne garde rien : cette action est
 * joignable par un POST direct, sans passer par la page.
 */
const LIMITS = { name: 100, email: 254, subject: 150, message: 1500 } as const;

/**
 * Trois envois par quart d'heure et par adresse.
 *
 * Assez pour qu'un visiteur se reprenne apres une faute de frappe, trop peu
 * pour qu'une boucle depense le quota Resend et la reputation du domaine
 * expediteur — qui est aussi celui des campagnes.
 */
const RATE = { limit: 3, windowMs: 15 * 60 * 1000 } as const;

/** Une adresse e-mail plausible. Le seul juge reste le serveur qui la lira. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/;

/**
 * L'adresse du visiteur, telle que la voit l'hebergeur.
 *
 * ⚠️ ELLE EST DECLARATIVE. `x-forwarded-for` se falsifie ; derriere un proxy
 * de confiance (Vercel, Cloudflare) la PREMIERE entree est celle du client
 * reel, et c'est tout ce que ce plafond demande. Sans en-tete, tout le monde
 * partage la meme cle — le plafond devient global plutot qu'inexistant.
 */
async function callerIp() {
  const list = await headers();
  const forwarded = list.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || list.get("x-real-ip") || "inconnu";
}

const FROM_ADDRESS = "contact@ifriqiya-soccer.com";

/**
 * `ifriqiya-soccer.com` est verifie sur Resend pour l'**envoi** (SPF/DKIM),
 * mais n'a pas d'enregistrement MX : personne ne peut recevoir de courrier a
 * `contact@ifriqiya-soccer.com` tant que le client n'y a pas branche une
 * messagerie. En attendant, la destination reelle est la boite Gmail deja
 * utilisee pour l'app mobile (confirmee vivante : les e-mails de
 * reinitialisation de mot de passe y arrivent). A remplacer par
 * `contact@ifriqiya-soccer.com` des que sa messagerie sera configuree.
 */
const DELIVERY_ADDRESS = "ifriqiya.star@gmail.com";

/**
 * Envoie reellement l'e-mail du formulaire de contact public, via Resend
 * (`RESEND_API_KEY`). Pas de garde d'authentification ici — contrairement aux
 * Server Actions du back-office (`lib/actions/*.ts`), celle-ci est appelee
 * depuis une page publique sans session.
 *
 * Le domaine d'envoi (`ifriqiya-soccer.com`) doit rester verifie dans le
 * tableau de bord Resend (enregistrements SPF/DKIM) : sans cela Resend refuse
 * l'envoi. Tant que `RESEND_API_KEY` est absente ou que l'envoi echoue, le
 * formulaire (`components/site/contact-form.tsx`) affiche une erreur au
 * visiteur plutot que de pretendre que le message est parti.
 */
export async function sendContactEmail(formData: FormData): Promise<ContactResult> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const subject = String(formData.get("subject") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();

  /**
   * ⚠️ LE PIEGE A ROBOTS REPOND « ENVOYE ». Un champ cache qu'un humain ne
   * voit pas et qu'un robot remplit par reflexe. Lui dire qu'il a ete repere
   * lui apprendrait a contourner le piege ; on ne lui dit rien, et rien ne
   * part.
   */
  if (String(formData.get("societe") ?? "").trim()) {
    return { ok: true };
  }

  if (!name || !email || !subject || !message) {
    return { ok: false, reason: "missing" };
  }
  if (
    name.length > LIMITS.name ||
    email.length > LIMITS.email ||
    subject.length > LIMITS.subject ||
    message.length > LIMITS.message ||
    !EMAIL_SHAPE.test(email)
  ) {
    return { ok: false, reason: "invalid" };
  }

  const ip = await callerIp();
  if (!rateLimit(`contact:${ip}`, RATE).allowed) {
    return { ok: false, reason: "too_many" };
  }

  // Ne vaut que si la cle secrete est posee dans l'environnement de cette
  // application ; sinon il n'y a pas de defi a verifier et le formulaire
  // repose sur les deux gardes ci-dessus (cf. `lib/turnstile.ts`).
  if (TURNSTILE_ENFORCED) {
    const token = String(formData.get("captcha") ?? "") || null;
    if (!(await verifyTurnstile(token, ip))) {
      return { ok: false, reason: "captcha" };
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { ok: false, reason: "unconfigured" };
  }

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from: `Ifriqiya Soccer Star <${FROM_ADDRESS}>`,
    to: DELIVERY_ADDRESS,
    replyTo: email,
    subject: `[Contact Ifriqiya Soccer Star] ${subject}`,
    text: `${message}\n\n—\nNom : ${name}\nE-mail : ${email}`,
  });

  if (error) {
    return { ok: false, reason: "send_failed" };
  }

  return { ok: true };
}
