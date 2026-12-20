# Renommage Uttily → Passness : état au 16 novembre 2026

## Déjà basculé

- Le code visible, les paquets (`@passness/*`), les textes, les emails, les images et les noms de fichiers utilisent Passness.
- Le dépôt GitHub et le dossier local sont renommés en Passness; `origin` pointe sur `Sshindraa/Passness`.
- Les bases PostgreSQL temporaires de GitHub Actions utilisent maintenant des identifiants Passness; elles sont recréées à chaque workflow et ne partagent aucun volume local ou de production.
- Le projet Vercel staging est `passness-staging`. L'alias vérifié `passness-staging.vercel.app` est attaché à la branche `staging` et sert la version Passness. **Vérifié le 2026-12-19** : il répond HTTP 200 ; l'ancien alias `uttily-staging.vercel.app` répond HTTP 404 `DEPLOYMENT_NOT_FOUND` et ne doit plus être utilisé (voir [runbook pré-vol staging](staging-preflight.md)).
- Le code Wrangler porte le nom `passness-staging-cron` et cible `https://passness-staging.vercel.app`. **Vérifié le 2026-12-19** : déploiement observé dans les journaux Wrangler locaux du 2026-11-17T15:37Z (nom, variable cible, `PUT schedules`, sous-domaine `passness-staging-cron.uttily-staging.workers.dev`) ; `/health` répond HTTP 200. L'état compte Cloudflare (version, cron, secret) reste à confirmer en ligne (jeton Wrangler expiré) — procédure dans le runbook.

## Identifiants conservés volontairement

| Référence | Pourquoi elle reste | Étape avant retrait |
| --- | --- | --- |
| `uttily:uttily`, base `uttily`, volume `uttily-postgres-data` et URLs locales | Ils correspondent à la base et au volume locaux existants. Changer ces valeurs sans migration peut laisser le volume inaccessible. | Sauvegarder, recréer ou migrer la base, puis mettre à jour les `.env` locaux. |
| `uttily-checksum-sha256`, `uttily-size-bytes` | Des objets R2 existants portent ces métadonnées. Le code écrit les clés Passness et les anciennes clés, et lit les deux formats. | Recenser et réécrire les objets; retirer les anciennes clés après la période de compatibilité. |
| `uttily_export_version` | C'est le champ v1 déjà consommé par des téléchargements/clients existants. L'export émet maintenant les champs Passness et Uttily. | Confirmer la migration des consommateurs avant de retirer l'alias v1. |
| `anonymized.uttily.local` | Des adresses de suppression sont déjà persistées dans PostgreSQL. | Revoir et migrer ces lignes avant de changer la génération. |
| Noms des buckets R2 `uttily-*` | Ce sont des ressources Cloudflare existantes, pas des alias de marque. | Créer les buckets Passness, copier et contrôler les objets, basculer la configuration puis conserver l'ancien bucket durant la rétention prévue. |
| Conteneur `uttily-worker-staging` et dossier `/home/deploy/uttily-staging-worker` sur `sokar` | Renommés le 18 novembre 2026 en `passness-worker-staging` et `passness-staging-worker`. Vérifié sur `sokar` : `/opt/uttily` et `systemd/uttily-worker.service` n'existent pas. Cloudflare ne contient que `passness-staging-cron`. | **Vérifié le 2026-12-19** : le processus worker tourne avec `WORKER_INTERVAL_MS=900000` ; `.env.worker` a été aligné de `60000` à `900000` (9/9 variables identiques par empreinte, sauvegarde `.env.worker.bak-20261219-192937`). L'environnement du conteneur en cours est figé dans sa configuration Docker (créé depuis un fichier temporaire supprimé) : une modification de `.env.worker` exige de recréer le conteneur. Voir [runbook pré-vol staging](staging-preflight.md). |
| Compte Clerk `uttily-staging-e2e+clerk_test@…`, `uttily-demo-rental`, `Uttily Demo Rental` | Ce sont des identifiants de test externes potentiellement utilisés dans Clerk et la base staging. | Renommer les objets dans Clerk et PostgreSQL avant d'actualiser les fixtures et la documentation. |
| Commentaires dans `drizzle/0002`, `0004`, `0008`, `0010` | Ils font partie de migrations déjà appliquées; les réécrire altérerait l'historique du schéma. | Les conserver comme provenance historique. |
| Anciennes URLs et noms dans les comptes-rendus de déploiement | Ils décrivent l'état réel au moment des tests. | Les conserver dans les comptes-rendus historiques; mettre à jour les runbooks actifs séparément. |
| Slug d'équipe Vercel `uttily` et métadonnées des anciens déploiements | Le renommage du projet n'a pas renommé l'équipe ni les enregistrements historiques. | Le slug d'équipe nécessite une action distincte dans les réglages Vercel; les métadonnées de déploiement restent historiques. |

## Production et opérations restantes

- `passness.com` sert maintenant la marque Passness depuis la fusion de rebranding `8f1eb31`; le déploiement Vercel production correspondant est `dpl_GfgYd6MTBhbD5NZBCXBmHNqsbrCW`.
- Le domaine `uttily.com` est configuré dans Vercel avec une redirection permanente 301 vers `passness.com`, mais Cloudflare continue de servir l'ancien site en HTTP 200. Le DNS est délégué à Cloudflare et la configuration Vercel le signale `misconfigured`: les IP publiques actuelles sont `172.67.212.136` et `104.21.83.44`; Vercel recommande pour l'apex les enregistrements A `216.198.79.1` et `64.29.17.1`. Aucun accès Cloudflare n'est disponible dans cette session. Appliquer ces enregistrements en mode DNS-only ou créer une règle de redirection Cloudflare, puis vérifier que `uttily.com` renvoie effectivement un 301.
- La CI GitHub Actions de la PR de rebranding (`43779089564`, commit `b20d7bf`) et la CI après fusion sur `main` (`43779702567`, commit `8f1eb31`) passent tous leurs jobs.
- La PR [`staging → main` #86](https://github.com/Sshindraa/Passness/pull/86) reste ouverte et indépendante du rebranding; elle cible toujours l'ancien commit de base `bb94735` et GitHub la signale actuellement non fusionnable. Le Worker staging n'a pas été redéployé, car Wrangler/Cloudflare ne sont pas disponibles dans cet environnement.
- Vérifier les domaines d'envoi Resend, l'endpoint webhook Stripe et l'état du Worker avant de basculer ces services. Ces fournisseurs n'ont pas été modifiés ici.
- Le checkout local principal comporte des changements non committés; ne pas le réinitialiser ni le pousser en bloc. La PR #90 est fusionnée; les étapes restantes sont la redirection DNS Cloudflare, les opérations Worker/Resend/Stripe et le suivi de la PR #86.
- Clerk est retiré par ADR-047 : plus aucun réglage Clerk à faire pour le renommage.

## État staging vérifié le 2026-12-19

Détail, sorties expurgées et procédure avant chaque smoke :
[`staging-preflight.md`](staging-preflight.md) et
[PV du 2026-12-19](../implementation/pv-staging-config-post-renommage-2026-12-19.md).

- **Alias** : `passness-staging.vercel.app` HTTP 200 ; `uttily-staging.vercel.app`
  HTTP 404 `DEPLOYMENT_NOT_FOUND`.
- **Webhooks Stripe TEST** : `we_1U4rTwBT4FohmAAFCuZKzggW` (platform) et
  `we_1U8lBkBT4FohmAAFGyfuF8Vx` (connect) sont `enabled`, `livemode=false` et
  pointent vers `https://passness-staging.vercel.app/api/webhooks/stripe/{platform,connect}`.
  Les descriptions Stripe gardent l'étiquette historique « Uttily staging ».
- **Scheduler Cloudflare** : source `passness-staging-cron` (`*/15 * * * *`,
  cible `passness-staging.vercel.app`) ; `/health` HTTP 200 sur
  `passness-staging-cron.uttily-staging.workers.dev` ; vérification compte
  Cloudflare en ligne non réalisée (jeton Wrangler expiré).
- **Worker sokar** : processus `node dist/index.js` (PID 986524) avec
  `WORKER_INTERVAL_MS=900000` ; source réelle = configuration Docker du
  conteneur (fichier temporaire `worker-staging.env` supprimé) ; `.env.worker`
  réconcilié à `900000`.
- **Fixture démo** : produit `871e5685-202c-4a6e-a66a-d9eed17ad923`
  « Kayak de démonstration » (`kayak-demo-staging`), catégorie commerciale
  `kayak`, `PUBLISHED`, 4 photos, lieux Annecy Centre et Lyon Confluence.
  Corrigé via `pnpm db:seed:staging-demo` (script fail-closed). Recherche
  publique vérifiée non vide à Lyon et Annecy.
