# Storage buckets, signed URLs and media

> Reference for [`../../CLAUDE.md`](../../CLAUDE.md). **Read when:** displaying
> any image, video or document that lives in Supabase Storage, or debugging a
> picture that does not appear in the back-office.

## ⚠️⚠️ No media bucket is public any more (Sept 2026)

Reported as three separate bugs — the preview popup showed no image, "Ouvrir le
media" led nowhere, and no player or professional photo appeared anywhere in
the back-office. **One cause**: the whole admin built `/object/public/...` URLs
for buckets that migration mobile `0051` made private.

Probed against the live project, and the method matters as much as the result:

```
GET  /storage/v1/object/public/avatars/__probe__  -> NoSuchBucket
POST /storage/v1/object/sign/avatars/__probe__    -> permission denied for function is_admin
```

⚠️ **`NoSuchBucket` on the public route does NOT distinguish "absent" from
"private"** — it is the *sign* probe that settles it: a Postgres/RLS error
means Storage reached the database, so the bucket exists and is private.
`avatars`, `post-media`, `player-videos` and `player-photos` are all four
private. `blog-media` answered `NoSuchKey`, i.e. it exists **and is still
public** — it belongs to the website, and nothing here routes it differently.

The fix, in `lib/supabase/config.ts`:

- `storagePathOf(bucket, value)` normalises what the database actually holds.
  ⚠️ **The columns are not homogeneous, and that is a mobile-side divergence,
  not a choice**: `player_profiles.profile_photo_url` and
  `professional_profiles.photo_url` hold a **complete public URL**, while
  `posts.media_url` and `player_videos.storage_path` hold sometimes a path and
  sometimes a URL. Both shapes are accepted; a stale signed URL has its token
  stripped and is re-signed; `dummy/photo/url.jpg` (the pre-upload sentinel,
  the same one the five mobile SQL functions exclude with `like 'http%'`)
  yields null instead of a guaranteed 404; and an **external** address — a
  YouTube thumbnail — is returned untouched rather than swallowed.
- `storageUrl(bucket, value)` returns the `/admin/documents` URL, the route
  that already signs private buckets with the admin session and redirects.
  `avatars`, `post-media` and `player-videos` were added to its allow-list.

⚠️ **Avatars are signed at the source, in `accountAvatarUrl()`
(`lib/queries/profiles.ts`), and every reader must go through it.** `avatar_url`
feeds roughly twenty `<UserCell>` call sites; **three** different files were
computing it (`fetchProfilesByIds`, `lib/queries/users.ts`, and the
`utilisateurs/[id]` page), which is three places to fix and three to forget.
They are now one function.

- **Cost, accepted**: one redirect per image, each re-running the admin check
  and a signing round-trip. Fine for a back-office, and it is the mechanism
  already used for identity documents — but not a path for a public page.
- **Except on `/admin/utilisateurs` (Oct 2026)**, where 25 rows meant 25 of
  those detours per load. `signAvatarUrls()` (`lib/queries/profiles.ts`) signs
  the whole page in **one** `createSignedUrls` call and the `<img>` points
  straight at Storage; `accountAvatarUrl()` stays the fallback for whatever it
  did not cover (external URL, sentinel, signing failure). ⚠️ The signed URLs
  are **cached in memory** and reused while ≥ 15 min of their hour remain: a
  signature carries a fresh token every call, and `AutoRefresh` replays the
  page every 30 s, so without the cache every `src` would change and the
  browser would re-download every thumbnail twice a minute. The export route
  passes `signAvatars: false` — it shows no image. `fetchProfilesByIds(ids,
  { signAvatars: true })` offers the same thing to any screen; `/admin/scout-days`
  uses it. It is **off by default** on purpose: one extra round trip only pays
  for itself on a list of thumbnails.
- `/admin/scout-days` also ran its six reads one after another and filtered
  `q` in JavaScript over the already-paginated page (the moderation bug again).
  The reads now go out together in one `Promise.all`, and the search is an
  `ilike` inside the query through `orLikeTerm()` (now imported from
  `lib/queries/search-term.ts`, the single home of every search escaper).
- ⚠️ **In the popup the image is a plain `<img>`, not `next/image`.** The
  source is a route that **redirects**; Next's optimizer would try to fetch the
  original itself, from a host not declared in `next.config.ts`, and 400 a
  perfectly valid image.
- `tests/storage-url.test.cjs` transpiles the real `config.ts` and runs it —
  10 assertions, including a non-null witness and **verified by mutation**
  (putting `publicStorageUrl` back makes it fail 1/10). `npm test` runs both
  suites.

⚠️ **One thing this does not settle.** The probe above ran as `anon`, and
`permission denied for function is_admin` is the 0082 failure documented in the
mobile repo: one non-executable function poisons reads of *every* bucket,
because Postgres OR-expands all permissive policies on `storage.objects`. For
`anon` that refusal is intended (0070/0071 closed it deliberately). Whether
**`authenticated`** — which is what the back-office actually uses — hits the
same wall could not be measured without an admin session. If images still do
not appear after this change, that is the next thing to check: paste
`scripts/health-check.sql` from the mobile repo and read control n° 4, then
apply `0082_storage_policy_execute.sql`.


## ⚠️ A scan previewed in an `<iframe>` downloads instead of displaying (Dec 2026)

Reported as "the CIN preview does not show up, and it downloads the CIN onto my
PC". Both halves, one cause — and **not** the one worth suspecting first.

What was measured against the live project before touching anything, because
four plausible causes had to be eliminated:

| Suspicion | Probe | Verdict |
|---|---|---|
| The stored path is stale | 17 `identity_verifications` rows vs. the objects really in the bucket | all 17 resolve, 0 missing |
| The file is served as `application/octet-stream` | `storage.objects` metadata on the three private buckets | 18 + 6 objects, every one `image/jpeg`, `image/png` or `image/heic` |
| Supabase forces a download | `curl -D-` on a fresh signed URL, with `Sec-Fetch-Dest: iframe` | `content-type: image/jpeg`, **no `content-disposition`** |
| Signing is refused for the admin session | avatars elsewhere in the back-office | they display — `createSignedUrl` works |

So Storage was innocent. The cause was in the preview itself: both
`DocumentPreviewDialog` and `DocumentFrame` put the signed URL in an
`<iframe>`, whatever the file. An `<iframe src>` is a **navigation**, and a
browser is free to answer a navigation toward an image by downloading it —
which is exactly what happened, leaving an empty frame and a copy of someone's
identity document in the reviewer's Downloads folder.

**An `<img>` cannot produce a download**: it is a subresource load, not a
navigation. It displays, or it breaks visibly. `documentKind()`
(`lib/document-kind.ts`, a neutral module — `DocumentPreviewDialog` is a client
component) reads the extension out of the `path=` parameter of the
`/admin/documents` URL and answers:

- `image` (jpg, jpeg, png, webp, gif, avif, bmp) → `<img object-contain>`;
  `contain` and not `cover`, a crop would cut the document number off;
- `heic` / `heif` → `image` as well, **because `/admin/documents` transcodes
  them**: the route signs those two extensions with `transform`, and Storage
  answers JPEG. Probed on this project 2026-12-13 — the one `.heic` passport
  comes back `image/jpeg`, 1758 px wide, i.e. its native size. ⚠️ `width: 2500`
  is a **ceiling, not a resize** (Storage never upscales): only a photo genuinely
  wider than that is reduced, so a document number stays readable. The route
  falls back to the untransformed file if signing with `transform` fails — the
  add-on may be absent on another project — and `documentKind()` still answers
  `heic`, with a sentence on screen, for a **direct** signed URL, which serves
  the raw file;
- `frame` → the `<iframe>`, which stays for PDFs (a player's CV) and for
  anything unrecognised.

⚠️ The extension is read from `path=`, **not from the whole address**: a
direct signed URL (`signStorageUrls()`) ends in a JWT whose last segment looks
exactly like an extension. `tests/document-kind.test.cjs` holds that case, and
says plainly what it cannot cover — a browser's decision to download is not
observable from Node. Verified by mutation, and the first attempt proved
nothing: reading the whole address keeps every test green, because `path`
is percent-encoded and the `.jpeg` ends up at the end of the URL anyway. The
three mutations that do fail are listed in the suite's header.
