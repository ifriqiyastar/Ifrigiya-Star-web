"use client";

/**
 * « Cette video est-elle prete a etre diffusee en continu ? »
 *
 * ⚠️⚠️ **CE QUE CA DETECTE, ET POURQUOI CA COMPTE** (mesure le 2026-12-24
 * sur une vraie publication) : un MP4 range ses boites a plat. `mdat` porte
 * les octets, `moov` porte l'INDEX — les tables d'echantillons et les
 * decalages, **pour la piste video ET pour la piste audio**.
 *
 * Un encodeur ecrit `moov` en DERNIER par defaut, parce qu'il ne connait les
 * decalages qu'une fois tout ecrit. Resultat sur un fichier servi en HTTP :
 * le lecteur doit aller chercher la fin avant de pouvoir se deplacer dedans.
 * Ce qu'on observe alors sur Android, et c'est exactement le symptome
 * remonte : **on avance de quelques minutes, l'image suit, le SON disparait**
 * — la video retrouve ses images cles, l'audio n'a pas sa table.
 *
 * `-movflags +faststart` deplace `moov` AVANT `mdat`. C'est tout ce qui
 * separe une video qui se parcourt d'une video qui se casse.
 *
 * ⚠️ On ne lit PAS le fichier entier : seules les en-tetes de boites sont
 * tranchees (8 a 16 octets chacune), et on s'arrete des qu'on a vu `moov` ou
 * `mdat`. Lire 2 Go dans le navigateur pour verifier 8 octets serait une
 * facon de rendre l'ecran inutilisable.
 */
export type FaststartVerdict = "faststart" | "moov-at-end" | "unknown";

export async function inspectFaststart(file: File): Promise<FaststartVerdict> {
  try {
    let offset = 0;
    // Garde-fou : un fichier malforme ne doit pas faire tourner cette boucle
    // pour toujours.
    for (let guard = 0; guard < 64; guard += 1) {
      const header = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
      if (header.byteLength < 8) return "unknown";

      let size = header.getUint32(0);
      const type = String.fromCharCode(
        header.getUint8(4), header.getUint8(5), header.getUint8(6), header.getUint8(7),
      );

      // `moov` avant `mdat` : l'index est en tete, la video se parcourt.
      if (type === "moov") return "faststart";
      // `mdat` d'abord : l'index est forcement apres, donc a la fin.
      if (type === "mdat") return "moov-at-end";

      if (size === 1) {
        // Taille 64 bits : elle suit le type, sur huit octets.
        if (header.byteLength < 16) return "unknown";
        size = Number(header.getBigUint64(8));
      }
      // `size === 0` signifie « jusqu'a la fin du fichier » : plus rien apres.
      if (size === 0) return "unknown";
      if (size < 8) return "unknown";
      offset += size;
      if (offset >= file.size) return "unknown";
    }
    return "unknown";
  } catch {
    // Un fichier illisible n'est pas un fichier non optimise : on ne dit rien
    // plutot que d'accuser a tort.
    return "unknown";
  }
}
