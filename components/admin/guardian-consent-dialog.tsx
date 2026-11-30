"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions/result";
import { useAdminI18n } from "@/lib/i18n/admin-client";

/** Ce que le formulaire remonte. Volontairement identique a la RPC. */
export type GuardianConsentInput = {
  fullName: string;
  relationship?: string;
  email?: string;
  phone?: string;
  channel?: string;
};

/**
 * Consigner le consentement d'un representant legal, pour un compte de mineur.
 *
 * ⚠️ CE FORMULAIRE N'EST PLUS UN PEAGE — il reste le seul chemin. Jusqu'a la
 * migration 0135 (decision client du 2026-11-30), la base REFUSAIT de valider
 * un compte de mineur sans consentement enregistre : sans ce formulaire, le
 * dossier n'avait aucune sortie. Le trigger est desormais desarme et
 * l'administration valide ces comptes directement. Consigner le consentement
 * reste possible, et recommande : c'est la seule trace de ce qui a ete
 * recueilli. Il arrive par telephone, par WhatsApp ou par courriel — c'est ici
 * qu'on l'enregistre.
 *
 * ⚠️ Le canal n'est pas decoratif : il dit par quel moyen l'accord a ete
 * recueilli, et c'est — avec le nom de l'administrateur, pose par la base — ce
 * qui distingue un accord reellement obtenu d'une case cochee. Il est donc
 * pre-rempli sur rien : choisir « Autre » doit etre un choix, pas un defaut
 * qu'on laisse passer.
 *
 * ⚠️ Les libelles arrivent en props depuis le composant serveur, comme pour
 * `ReasonDialog` : un composant client ne peut pas lire `lib/i18n/admin.ts`
 * (il tire `server-only`), et la compilation echouerait.
 */
export function GuardianConsentDialog({
  action,
  trigger,
  title,
  description,
  channels,
  labels,
  submitLabel,
}: {
  action: (input: GuardianConsentInput) => Promise<ActionResult>;
  trigger: React.ReactNode;
  title: string;
  description?: string;
  /** `{value,label}` de `GUARDIAN_CONSENT_CHANNEL`, dans l'ordre de declaration. */
  channels: { value: string; label: string }[];
  labels: {
    fullName: string;
    relationship: string;
    relationshipPlaceholder: string;
    email: string;
    phone: string;
    channel: string;
    channelPlaceholder: string;
  };
  submitLabel: string;
}) {
  const { dict } = useAdminI18n();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  // Comme dans `ReasonDialog` : `router.refresh()` ne s'attend pas, donc l'etat
  // occupe doit couvrir la transition — sinon la modale se ferme sur un dossier
  // qui affiche encore « sans representant legal ».
  const [refreshing, startRefresh] = React.useTransition();
  const busy = pending || refreshing;

  const [fullName, setFullName] = React.useState("");
  const [channel, setChannel] = React.useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("fullName") ?? "").trim();
    if (!name || !channel) return;
    setPending(true);
    try {
      const result = await action({
        fullName: name,
        relationship: String(form.get("relationship") ?? ""),
        email: String(form.get("email") ?? ""),
        phone: String(form.get("phone") ?? ""),
        channel,
      });
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        setFullName("");
        setChannel("");
        startRefresh(() => router.refresh());
      } else {
        toast.error(result.message);
      }
    } catch {
      toast.error(dict.common.actionFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Meme raison que dans `ReasonDialog` : l'attribut va sur le declencheur,
          le bouton de soumission vivant dans un portail. */}
      <DialogTrigger
        data-action-busy={busy ? "true" : undefined}
        render={
          React.isValidElement(trigger)
            ? React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
                "data-slot": "dialog-trigger",
              })
            : (trigger as unknown as React.ReactElement)
        }
      />
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="guardian-full-name">{labels.fullName}</Label>
              <Input
                id="guardian-full-name"
                name="fullName"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                required
                autoComplete="off"
              />
            </div>
            {/* ⚠️ `sm:` et non `grid-cols-2` d'emblee : sur mobile, deux pistes
                `minmax(0,1fr)` ecrasent les champs sous leur contenu sans
                jamais declencher de defilement horizontal. */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="guardian-relationship">{labels.relationship}</Label>
                <Input
                  id="guardian-relationship"
                  name="relationship"
                  placeholder={labels.relationshipPlaceholder}
                  autoComplete="off"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="guardian-phone">{labels.phone}</Label>
                <Input id="guardian-phone" name="phone" type="tel" autoComplete="off" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="guardian-email">{labels.email}</Label>
              <Input id="guardian-email" name="email" type="email" autoComplete="off" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="guardian-channel">{labels.channel}</Label>
              <NativeSelect
                id="guardian-channel"
                name="channel"
                value={channel}
                onChange={(event) => setChannel(event.target.value)}
                required
              >
                <option value="" disabled>
                  {labels.channelPlaceholder}
                </option>
                {channels.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={busy || !fullName.trim() || !channel}>
              {busy ? <Loader2Icon className="animate-spin" /> : null}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
