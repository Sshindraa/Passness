# Live operator checklist — préparation de configuration

**Référence de version :** document vivant ; vérifier le commit courant du dépôt
avant exécution. Les anciennes baselines `origin/main = ...` sont historiques.
**Dernière revue de cohérence :** 2026-12-20
**Statut :** `READY_FOR_CONFIGURATION`
**Secrets :** jamais inscrits dans ce document, les logs ou un commit
**Analytics production :** `OFF`

Cette checklist ordonne la configuration et la validation opérateur. Elle ne
déclenche aucune activation par elle-même. Toute case reste non cochée tant que
la preuve correspondante n'est pas conservée dans le dossier opérationnel
autorisé.

## Séquence obligatoire

1. [x] **Legal / Finance / DPO blockers approved** — décisions formelles actées et signées le 2026-09-04 (`legal-decision-pack.md`, `finance-decision-pack.md`, `privacy-decision-pack.md`, `21-p1c-subprocessors-dpo-005.md`).
2. [x] **Applicable documents produced** — documents client/loueur v1 publiés (`/terms`, `/rental-terms`, `/pro-terms`, `/privacy`, reçus et décomptes Lot 21-F1). Preuve de consentement `terms_acceptance_snapshot` active au checkout.
3. [ ] **Exception capture and alerting** — configurer un sink centralisé autorisé pour les exceptions applicatives et worker, définir la rétention/les alertes, puis valider un événement synthétique sans donnée sensible. *État au 2026-12-20 : non configuré ; choix outillé, coûts/alternatives et plan dans [`observability-prod-dossier-2026-12-20.md`](observability-prod-dossier-2026-12-20.md) ; cartes dev `t_322e815a` (web) et `t_edc1e391` (worker + scheduler).*
4. [ ] **Production secrets** — configurer les variables de production dans le gestionnaire autorisé, sans les copier dans le dépôt, un ticket, un log ou une capture ; vérifier présence/format sans afficher les valeurs.
   - *État au 2026-12-20 (preuves : [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md), [`pv-prod-worker-2026-12-20.md`](pv-prod-worker-2026-12-20.md), [`pv-prod-recovery-2026-12-20.md`](pv-prod-recovery-2026-12-20.md), aucune valeur consignée)* : variables Vercel Production complétées — `R2_BUCKET_NAME`, `AUTH_EMAIL_FROM` (Config), `SUPPORT_EMAIL`, `INVITATION_SECRET`, `DATABASE_DIRECT_URL` (`12:46Z`), `CRON_SECRET` roté (`sensitive`), `STRIPE_ENVIRONMENT=TEST` et `PAYMENTS_LIVE_ENABLED=false` réécrits (`sensitive`) avant redéploiement ; bucket R2 `passness-production-documents` (EU) créé ; scheduler Cloudflare `passness-production-cron` actif (`*/15`, tick réel `14:00Z` prouvé, 4 × 200) ; worker Docker `passness-production-worker` actif sur `sokar` depuis le `2026-12-20T15:22:27Z` (image `passness-worker:prod-9af4e3cf`, 11 clés `.env.worker` mode 600, parité 11/11, premier cycle prouvé `15:22Z` : 3 documents déposés dans R2, e-mail test `@example.com` `EMAIL_SEND_FAILED` attendu ; PV `pv-prod-worker-2026-12-20.md`) ; **rollback Vercel exercé le 2026-12-20** (aller-retour même SHA, PV `pv-prod-recovery-2026-12-20.md`, procédure `prod-recovery-procedure.md`) ; Neon PITR **documenté, non exercé** — décision Hamza 2026-12-20 16:50 CET : `passness-production` reste sur **Neon Free** (pas de passage Neon Launch, pas d'exercice PITR ; rétention limitée, ADR-050) et export CSV Clerk **fait le 2026-12-20** (3 comptes, fichier hors dépôt mode 600, PII non affichée, conservé jusqu'à clôture de la fenêtre de retour arrière ; variables Clerk et `legacy_clerk_id` toujours en place) — PV `pv-prod-recovery-2026-12-20.md` § 8. La case reste ouverte tant que les autres étapes LIVE (Stripe LIVE, webhooks LIVE, readiness) ne sont pas validées.
5. [ ] **Stripe LIVE platform** — configurer l'environnement Stripe LIVE et le garde-fou d'activation (voir [`21-ops-stripe-live-activation.md`](../runbooks/21-ops-stripe-live-activation.md)) ; ne jamais réutiliser un secret TEST.
6. [ ] **Platform LIVE webhook** — créer/configurer l'endpoint Platform, fournir son secret hors dépôt et vérifier une signature/route dans l'environnement autorisé.
7. [ ] **Connect LIVE webhook** — créer/configurer l'endpoint Connect, fournir son secret hors dépôt et vérifier la projection des événements signés.
8. [ ] **Partner Connected Account LIVE** — rattacher le bon compte à l'organisation partenaire, terminer l'onboarding autorisé et vérifier côté serveur `charges_enabled`, `payouts_enabled` et l'état de transfert.
9. [ ] **Real `pnpm readiness:live`** — exécuter la commande existante `pnpm readiness:live` dans le projet/environnement autorisé ; conserver le résultat borné et non sensible.
10. [ ] **Safe smoke tests** — exécuter uniquement les scénarios autorisés (tests ping webhooks décrits dans le runbook) ; ne pas confirmer une réservation commerciale avant tous les sign-offs.
11. [ ] **Operator validation** — l'opérateur et le porteur produit signent la preuve de configuration, les contacts, le recovery et les résultats des smoke tests.

## Garde-fous

- Réutiliser `scripts/readiness-live.mjs` via `pnpm readiness:live`. Aucun nouveau validator n'est créé dans 21-P0.
- Les credentials, secrets webhook, clés R2/Resend/Clerk, URLs privées et données personnelles ne sont jamais inscrits ici.
- `PRODUCTION ANALYTICS = OFF` reste inchangé, même si les étapes LIVE sont validées.
- Une validation technique de readiness ne remplace pas une décision juridique, finance ou DPO.
- Le pilote ne devient pas `READY` tant qu'une case nécessaire reste non prouvée.

## Evidence à conserver

Conserver uniquement des preuves non secrètes : SHA déployé, environnement,
horodatage UTC, statut de la commande, codes d'erreur bornés, identifiants
fonctionnels minimisés et signataires. Ne pas déposer de secret, payload de
carte, KYC, token ou URL privée.
