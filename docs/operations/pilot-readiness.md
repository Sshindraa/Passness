# Pilot Readiness — Matrice unique de clôture avant pilote réel

**Chantier :** 21-P0 — External Decision Preparation (matrice héritée du Chantier 20-C)
**Branche de référence :** `staging` (vérifiée au checkout courant)
**Référence de version :** document vivant ; vérifier le commit courant du dépôt
avant utilisation. Les anciennes baselines `origin/main = ...` sont historiques.
**Dernière revue de cohérence :** 2026-12-20
**Date d'établissement :** 2026-08-28
**Mise à jour 21-P0 :** 2026-09-10
**Mise à jour 2026-12-20 :** état réel de production (Better Auth, scheduler, worker, rollback Vercel, Neon Free/PITR, export CSV Clerk), réconciliation documentaire `FIN-002`, dossiers observabilité et Stripe LIVE.

## Statut de ce document

Ce document est la **source de vérité unique** de la clôture avant le premier
pilote réel. Toute question de type « peut-on lancer le pilote ? » se répond
ici, et nulle part ailleurs.

> **Avertissement — ce chantier ne donne AUCUN avis juridique.**
> Il recense, qualifie et relie des preuves. Il ne valide aucune conformité. Il
> ne se substitue à aucun avocat, expert-comptable ou DPO.

**Règle absolue :** un sujet marqué `HUMAN_SIGNOFF_REQUIRED` ne devient
**jamais** `APPROVED` sans une preuve humaine explicite **déjà présente** dans
le dépôt (décision écrite, référencée et datée). L'absence de validation n'est
jamais une validation.

## États autorisés

| État | Signification |
| --- | --- |
| `TECHNICALLY_VERIFIED` | Mécanisme présent, exécutable et prouvé par le code ou les tests. Ne préjuge en rien de sa validité juridique. |
| `HUMAN_SIGNOFF_REQUIRED` | Validation humaine écrite attendue. Aucun défaut technique, aucune valeur par défaut et aucune absence de réponse ne peut s'y substituer. |
| `APPROVED` | Validation humaine explicite **déjà présente** dans le dépôt, référencée dans la colonne preuve. |
| `BLOCKED` | Capacité absente ou incohérence majeure : un chantier de construction ou une décision préalable est requis avant toute évaluation. |
| `NOT_APPLICABLE` | Hors périmètre du premier pilote, sans risque résiduel identifié à ce stade. |

## Résumé de clôture — snapshot du 2026-12-20

Les packs juridique, finance et DPO ainsi que le `pilot-unblock-plan.md`
enregistrent des arbitrages humains formellement actés le 2026-09-04 (commit
`d30f6f5`, auteur `Sshindraa <hamza.akkif@outlook.fr>`). La **réconciliation
documentaire du 2026-12-20** aligne `decision-registry.md`, `ADR-029`,
`ADR-030`, `marketplace-fees-current-state.md`, `finance-decision-pack.md` et ce
document : `FIN-002 = APPROVED` pour le périmètre pilote. `AGENTS.md` conserve
une ligne historique à mettre à jour (fichier protégé, approbation humaine
requise). Cette réconciliation ne vaut ni preuve de configuration LIVE, ni GO
produit.

**État réel de production au 2026-12-20** — preuves :
[`pv-cutover-prod-pr94-2026-12-20.md`](pv-cutover-prod-pr94-2026-12-20.md),
[`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md),
[`pv-prod-worker-2026-12-20.md`](pv-prod-worker-2026-12-20.md),
[`pv-prod-recovery-2026-12-20.md`](pv-prod-recovery-2026-12-20.md).

| Élément | État vérifié au 2026-12-20 | Preuve |
| --- | --- | --- |
| Cutover Better Auth | **Fait** — PR #94 fusionnée (`9af4e3cf`, `12:49:15Z`), CI 17/17, prod `dpl_2tUh…` READY alias `passness.com`, `/api/auth/ok` 200, 3/3 comptes Clerk migrés, Clerk retiré de l'application (variables et `legacy_clerk_id` conservés pour la fenêtre de retour arrière) | PV cutover §3–§5 |
| Scheduler production | **Actif** — Worker Cloudflare `passness-production-cron`, `*/15`, tick réel `14:00:23Z` : 4 × `200` / `success`, non-régression `14:30Z` | PV scheduler §4–§6 |
| Worker production | **Actif** — conteneur Docker `passness-production-worker` sur `sokar` depuis `15:22:27Z` (image `passness-worker:prod-9af4e3cf`, 11 clés `.env.worker` mode 600, parité 11/11) ; 1er cycle `15:22:28–32Z` : 3 PDF dans R2 `passness-production-documents`, e-mail test `@example.com` → `EMAIL_SEND_FAILED` attendu | PV worker §1–§4 |
| Rollback Vercel | **Exercé** — aller-retour même SHA `9af4e3cf` en 20 s (`14:29:56Z`→`14:30:16Z`), alias et `/api/auth/ok` revérifiés, `autoAssignCustomDomains` remis à `true` ; limite plan Hobby : 1 seul déploiement en arrière | PV recovery §2 |
| Base Neon production | **Reste plan Free** — PITR **documenté, non exercé** (ni `neonctl`, ni clé/console, plan et rétention non confirmés) ; sauvegardes provider et RPO/RTO non prouvés | PV recovery §4 ; [`prod-recovery-procedure.md`](prod-recovery-procedure.md) ; ADR-050 recommande Neon Launch avant lancement commercial |
| Export CSV Clerk | **Fait** — `~/passness-dryrun/clerk-users-20261220.csv`, mode 600, 802 o, 4 lignes (en-tête + 3 comptes), hors dépôt ; aucune adresse ni PII consignée | Contrôle Lead 2026-12-20 |
| Stripe production | **TEST uniquement** — `STRIPE_ENVIRONMENT=TEST`, `PAYMENTS_LIVE_ENABLED=false` (`sensitive`, réécrits `13:40:26–27Z`) ; `STRIPE_WEBHOOK_IP_ALLOWLIST` et `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED` absentes ; aucun compte connecté LIVE ; dossier : [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md) | PV scheduler §2/§4.2 ; preflight PR #94 §2.1 |
| Observabilité | **Configurée le 2026-12-20** — Better Stack (offre gratuite, région US `us-west-2a`) : 2 applications Error tracking (`passness-web`, `passness-worker`) + monitor uptime `https://passness.com/api/auth/ok` (Up) + heartbeats worker 15 min & scheduler 15 min ; `SENTRY_DSN` Vercel Production et `.env.worker`, secret `HEARTBEAT_URL` Worker ; sonde synthétique reçue (1 occurrence, sans PII) ; preuves : [pv-observability-betterstack-2026-12-20.md](pv-observability-betterstack-2026-12-20.md) | PV observability 2026-12-20 |

| Gate | État courant | Preuve / limite | Bloque le pilote |
| --- | --- | --- | --- |
| Décisions humaines du 2026-09-04 | `APPROVED` | Packs signoff + [`pilot-unblock-plan.md`](pilot-unblock-plan.md) ; réconcilié le 2026-12-20 (`FIN-002 = APPROVED` dans `decision-registry.md`, `ADR-029`, `ADR-030`, `marketplace-fees-current-state.md`, `finance-decision-pack.md` ; ligne `AGENTS.md` en attente d'approbation du fichier protégé) | Non |
| Périmètre tarifaire horaire | `TECHNICALLY_VERIFIED` | [`ADR-043`](../decisions/ADR-043-first-pilot-pricing-scope.md) ; offres 30 min exclues du pilote | Non |
| Données réelles du partenaire | `BLOCKED` | [`pilot-partner-readiness.md`](pilot-partner-readiness.md) reste `NOT_PROVIDED` ; volet prospection loueurs Lyon ouvert (`t_a6735907`, passness-biz) | Oui |
| Connected Account, secrets et webhooks LIVE | `BLOCKED` | Prod en `TEST` / `PAYMENTS_LIVE_ENABLED=false` ; variables Edge absentes ; aucun compte LIVE ; checklist exacte : [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md) | Oui |
| Capture centralisée des exceptions et alerting | `VERIFIED` | Better Stack (gratuit) activé le 2026-12-20 : DSN web/worker posés (Vercel Production, `.env.worker`), heartbeat worker + scheduler, monitor uptime Up, sonde synthétique reçue (1 occurrence, sans PII) ; preuve [`pv-observability-betterstack-2026-12-20.md`](pv-observability-betterstack-2026-12-20.md) | Non |
| Recovery provider et RPO/RTO | `TO_VERIFY` | Rollback Vercel exercé ; Neon reste Free, PITR non exercé ; aucune mesure RPO/RTO production ; export CSV Clerk fait | Oui |
| Contacts d'incident et GO produit | `NOT_PROVIDED` | [`decision-registry.md`](decision-registry.md) `OPS-001`, `PRODUCT-001` | Oui |

**Verdict : `PILOT_READY = NO_GO`.** Les décisions humaines sont enregistrées et
la réconciliation documentaire `FIN-002` est faite, mais les preuves opératoires
restantes — données réelles du partenaire, observabilité de production,
configuration Stripe LIVE, recovery provider et RPO/RTO, contacts d'incident, GO
produit — ne sont pas établies. Aucune case n'est cochée sans preuve.

La matrice détaillée ci-dessous est héritée du chantier 21-P0/20-C ; les lignes
financières, fiscales, de remboursement et Stripe LIVE ont été resynchronisées
le 2026-12-20 sur les sign-offs du 2026-09-04. Pour les autres lignes
documentaires, les packs signoff et le snapshot ci-dessus font foi.

## Préparation des décisions externes — Chantier 21-P0

La préparation externe est complète, mais aucune décision humaine n'est
approuvée par cette matrice :

| Statut | Valeur | Référence |
| --- | --- | --- |
| `TECHNICAL_READY` | `PASS` (31 blockers techniques levés) | [`mvp-pilot-readiness.md`](../implementation/mvp-pilot-readiness.md) |
| `EXTERNAL_DECISION_READY` | `PASS` | [`decision-registry.md`](decision-registry.md), [`pilot-unblock-plan.md`](pilot-unblock-plan.md) |
| `EXTERNAL_SIGNOFF_RECORDED` | `PASS` ✅ | Décisions DPO, Juridique et Finance formellement actées le 2026-09-04 dans les packs référencés ; réconciliées dans les sources canoniques le 2026-12-20 (`FIN-002 = APPROVED`) |
| `PILOT_READY` | `NO_GO` | Données partenaire réelles, observabilité de production, configuration Stripe LIVE, recovery provider/RPO-RTO, contacts d'incident et GO produit restent à prouver |

Packs de décision : [`legal-decision-pack.md`](signoff/legal-decision-pack.md),
[`finance-decision-pack.md`](signoff/finance-decision-pack.md),
[`privacy-decision-pack.md`](signoff/privacy-decision-pack.md) et
[`subprocessors-inventory.md`](signoff/subprocessors-inventory.md).
La collecte partenaire et l'exécution opérateur sont préparées dans
[`pilot-partner-readiness.md`](pilot-partner-readiness.md) et
[`live-operator-checklist.md`](live-operator-checklist.md).

**Règle absolue 21-P0 :** les valeurs techniques existantes (`v1`,
`NOT_APPLICABLE`, `invoiceIssuer: Passness`, taux documenté), les états provider
et le drill local ne valent pas une approbation humaine ou commerciale.

---

## C2.A — Contractuel / client (matrice détaillée héritée, à resynchroniser)

| Sujet | État technique | État documentaire | Owner du sign-off | Preuve / lien | Bloque pilote |
| --- | --- | --- | --- | --- | --- |
| CGU / CGV (texte client) | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-001`, 2026-09-04) | Juridique + Porteur produit | Version `v1` et snapshot persistés ; pages publiques publiées (`/terms`, `/rental-terms`, `/legal`, alias `/cgu`, `/cgv`) dans `apps/web/src/app/[locale]/` et notice opposable dans le checkout client. Textes approuvés le 2026-09-04 (`LEGAL-001`). | Non (décision) ; preuve LIVE via `OPS-004` |
| Versions des terms | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-001`, 2026-09-04) | Juridique | Version `v1` codée en dur côté serveur (`apps/web/src/lib/payment-config.ts`, `legalTermsVersion: 'v1'`) et côté client (`apps/web/src/features/checkout/checkout-client.tsx:219`). Voir C3-F1. | Non (décision) |
| Snapshot d'acceptation | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-001`, 2026-09-04) | Juridique | `{ termsVersion, userId, acceptedAt }` persisté (`packages/database/src/schema.ts:1133-1134`, `1312`). Le document `v1` existe et est lié au clic de paiement dans `CheckoutClient` ; chaîne d'opposabilité validée le 2026-09-04. | Non (décision) |
| Conditions Pro (contrat loueur) | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-002`, 2026-09-04) | Juridique + Porteur produit | Contrat loueur bilingue publié sur `/pro-terms` (version `v1` canonique) ; case d'acceptation obligatoire dans l'onboarding organisation (`OrganizationOnboardingView`) et enregistrement immuable dans `audit_log` (`ORGANIZATION_PRO_TERMS_ACCEPTED`). Approuvé le 2026-09-04. | Non (décision) |
| Annulation — politiques | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-004`, 2026-09-04) | Juridique | Implémentation conforme aux tableaux Lot 4 : `FLEXIBLE` / `MODERATE` / `FIRM` dans `packages/core/src/cancellations/preview-booking-cancellation.ts:139-178`, fenêtre de grâce `GRACE_WINDOW_24H` lignes 134-138, fuseau IANA du lieu de retrait. Politiques approuvées le 2026-09-04. | Non (décision) |
| Remboursement — base de calcul | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-005`, `FIN-002`, `FIN-006`, 2026-09-04 ; réconcilié 2026-12-20) | Juridique + Finance | Le legacy conserve l'option A historique (total TTC). Pour le split 13/7, `calculateSplitCancellationRefund` calcule le delta par composant conformément à `ADR-030` (validé le 2026-09-04) : 100 % exécuté sur le provider, partiels routés en `FAILED_REQUIRES_MANUAL_ACTION` sous 5 jours ouvrés ; cas non supportés fail-closed (`SPLIT_REFUND_UNRESOLVED`). | Non (décision) ; preuve LIVE via `OPS-004` |
| Annulation — fenêtre horaire 30 min | `NOT_APPLICABLE` | `APPROVED` | Juridique + Produit | Offres de location horaire de 30 minutes exclues du premier pilote par arbitrage du 2026-09-04 ; le périmètre serveur est verrouillé par [`ADR-043`](../decisions/ADR-043-first-pilot-pricing-scope.md). | Non (hors périmètre pilote) |
| Dommages / dégâts matériels | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-002`, `LEGAL-003`, 2026-09-04) | Juridique | Table `damageReports` et `maintenanceCases` exposées dans le back-office (ADR-028 §3). Clauses Contrat Pro v1 et procédures de constat de dommages approuvées le 2026-09-04 ; preuve opératoire LIVE à produire. | Non (décision) |
| Pickup / return (retrait / restitution) | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-003`, 2026-09-04) | Juridique + Produit | Machine à états de fulfillment (ADR-011, ADR-012) : `READY_FOR_PICKUP` → retrait → restitution/clôture. Clauses Contrat Pro v1 et gestion retard/substitution approuvées le 2026-09-04. | Non (décision) |
| Responsabilité | `NOT_APPLICABLE` | `APPROVED` (`LEGAL-002`, `LEGAL-003`, 2026-09-04) | Juridique | Répartition contractuelle de responsabilité du Contrat Pro v1 approuvée le 2026-09-04. | Non (décision) |
| Caution / dépôt de garantie | `NOT_APPLICABLE` | `APPROVED` (`FIN-007`, `LEGAL-002`, 2026-09-04) | Finance + Juridique | Aucune caution sur le PaymentIntent de location (ADR-010) ; caution physique directe au comptoir retenue pour le pilote (approuvé le 2026-09-04). | Non (décision) |

## C2.B — Finance

| Sujet | État technique | État documentaire | Owner du sign-off | Preuve / lien | Bloque pilote |
| --- | --- | --- | --- | --- | --- |
| Merchant / settlement model | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-001`, 2026-09-04) | Finance + Juridique | `settlementMerchantMode: 'PLATFORM'` par défaut (`packages/core/src/connected-accounts/create-connected-account.ts:146`) ; `onBehalfOfAccountId` systématiquement `null` (`apps/web/src/app/actions/payments.ts:105`). Destination charge mono-loueur approuvée le 2026-09-04. | Non (décision) |
| Commission — règle commerciale | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-002`, 2026-09-04 ; réconcilié 2026-12-20) | Finance + Porteur produit | `ADR-029` et le registre serveur implémentent `split-13-7-v1` : base `subtotal + mandatory fees`, 13 % frais loueur + 7 % service client, `HALF_UP_PER_COMPONENT`, sans fixe, snapshots immuables. Sign-off enregistré le 2026-09-04, réconcilié dans les sources canoniques le 2026-12-20 ; `FIN-002 = APPROVED`. L'activation LIVE reste soumise à `OPS-004`/`PARTNER-002` et au GO produit. | Non (décision) ; preuve LIVE via `OPS-004` |
| TVA / fiscalité — statut de taxe | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-003`, 2026-09-04) | Expert-comptable + Juridique | `status: 'NOT_APPLICABLE'` avec `amountMinor: null` et `rateBps: null` (`apps/web/src/lib/payment-config.ts`). Franchise en base de TVA (art. 293 B du CGI) approuvée pour le premier pilote le 2026-09-04. | Non (décision) |
| Invoice issuer (émetteur de facture) | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-004`, 2026-09-04) | Expert-comptable + Juridique | `invoiceIssuer: 'Passness'` (`apps/web/src/lib/payment-config.ts`) propagé dans `TaxRuleSnapshot`. Intermédiation Passness SAS (vendeur : loueur) approuvée le 2026-09-04. | Non (décision) |
| Reçus / factures (documents) | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-005`, 2026-09-04) | Expert-comptable + Juridique | Pipeline de documents transactionnels livré (ADR-013, ADR-015) : génération PDF, snapshot immuable, `tax_status` / `tax_amount_minor` / `tax_rate_bps` transportés (`load-document-render-data.ts:232`, `534`). Mentions légales obligatoires dynamiques Loueur & Passness SAS intégrées (Lot 21-F1) et catalogue approuvé le 2026-09-04. | Non (décision) |
| Refunds (exécution) | `TECHNICALLY_VERIFIED` | `APPROVED` (`FIN-006`, `LEGAL-005`, 2026-09-04) | Finance + Juridique | Worker et cron d'exécution des remboursements (G7M B2B2 / B2B2B) ; compensation intégrale des paiements tardifs (`docs/implementation/g7m-b2b2a-refund-execution.md`, `g7m-c4b-supplement-compensation.md`). Remboursements 100 % automatiques via Stripe, partiels en instruction manuelle sous 5 jours ouvrés (ADR-030) ; cas non supportés fail-closed (`SPLIT_REFUND_UNRESOLVED`). | Non (décision) ; preuve LIVE via `OPS-004` |
| Amendements financiers — mentions légales | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-006`, `FIN-005`, `FIN-006`, 2026-09-04) | Juridique + Finance | ADR-023 acceptée, G7M C1–C5 implémentés et fusionnés. Régime des avenants/amendements (ADR-023/ADR-030) et mentions des documents amendés approuvés le 2026-09-04 ; vérification des versions déployées au LIVE via `OPS-004`. | Non (décision) |
| Stripe Connect terms | `TECHNICALLY_VERIFIED` | `APPROVED` (`LEGAL-007`, `FIN-001`, 2026-09-04) | Juridique + Finance | Destination charge (ADR-010), onboarding Express France (ADR-024) et embarqué (ADR-025). Mandat d'encaissement/reversement et conditions Stripe Connect approuvés le 2026-09-04 ; acceptation partenaire à conserver hors dépôt (`PARTNER-002`). | Non (décision) |
| Fiscalité hors France | `NOT_APPLICABLE` | `NOT_APPLICABLE` | — | Périmètre pilote = France / Lyon, EUR uniquement (`docs/implementation/mvp-pilot-readiness.md`). Question ouverte G7B-R3 « Fiscalité par pays » reste fermée pour le pilote. | Non |

## C2.C — Privacy

| Sujet | État technique | État documentaire | Owner du sign-off | Preuve / lien | Bloque pilote |
| --- | --- | --- | --- | --- | --- |
| Politique de confidentialité | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO + Juridique | Page publique publiée (`/privacy`, alias `/politique-de-confidentialite`), version `v1`, responsable de traitement, contact DPO (`privacy@passness.com`), droits des personnes et registre des sous-traitants (Stripe, Clerk, Neon, Cloudflare R2, Resend, Vercel). Prête pour revue DPO. | **Oui** |
| Finalités | `NOT_APPLICABLE` | `BLOCKED` | DPO | Aucun registre des finalités. Non déductible du code : le code dit *ce qui est fait*, jamais *pour quelle finalité déclarée*. | **Oui** |
| Rétention — annonce aux personnes | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO | Rétention analytics techniquement implémentée (90 j raw / 24 mois agrégats, ADR-022) et durées contractuelles désormais annoncées dans la politique de confidentialité publiée `/[locale]/privacy` (v1). En attente de validation DPO (`DPO-002`). | **Oui** |
| Suppression / effacement | `TECHNICALLY_VERIFIED` | `APPROVED` | DPO + Juridique + Engineering | `eraseUserAccount` applique l'effacement idempotent, la neutralisation des identifiants directs, le scellement probatoire 5/10 ans et la suppression de l'identité externe selon [`ADR-039`](../decisions/ADR-039-gdpr-erasure-and-probatory-seal.md). | Non (sous réserve des garde-fous métier) |
| Export des données personnelles (portabilité) | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO + Engineering | Endpoint authentifié `/api/account/privacy/export` scindé en copie intégrale Art. 15 (`buildPersonalDataCopy`, sans IDs Stripe ni URLs de stockage) et dataset portable Art. 20 (`buildPortableData`) (Lot 21-P1). Prêt pour validation de périmètre par le DPO (`DPO-004`). | Non (technique levé) |
| Droits utilisateurs (accès, rectification, opposition) | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO | Page client bilingue `/[locale]/account/privacy`, suivi des demandes avec calcul d'échéance légale (+1 mois calendaire), journalisation audit minimale ADR-016 et runbook d'instruction opérateur livrés (Lot 21-P1). | Non (technique levé) |
| Sous-traitants (registre & DPA) | `TECHNICALLY_VERIFIED` | `DECISION_PACK_READY_FOR_DPO_SIGNOFF` | DPO + Juridique | Dossier complet [`21-p1c-subprocessors-dpo-005.md`](./21-p1c-subprocessors-dpo-005.md) et inventaire [`subprocessors-inventory.md`](./signoff/subprocessors-inventory.md) livrés : 6 sous-traitants instruits (Clerk, Stripe, Neon, Cloudflare, Resend, Vercel), bases DPF et SCC 2021/914, DPA officiels référencés et formulaires d'arbitrage prêts pour signature DPO. | **Oui** |
| Géocodage — conformité fournisseur | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | Juridique + Technique | ADR-027 retient PostgreSQL/PostGIS pour le runtime canonique ; Photon reste candidat d'enrichissement avec hébergement, droits de réutilisation et cache à valider avant ingestion (`docs/implementation/open-questions.md`). | Non |

## C2.D — Analytics

| Sujet | État technique | État documentaire | Owner du sign-off | Preuve / lien | Bloque pilote |
| --- | --- | --- | --- | --- | --- |
| Analytics PRODUCTION verrouillé | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO | Triple verrou, non contournable par configuration : (1) `resolveAnalyticsEnvironment` retourne `DISABLED` pour `PRODUCTION` en dur (`packages/core/src/product-analytics/runtime.ts`) ; (2) `MaintenanceAnalyticsEnvironment = Exclude<AnalyticsEnvironment, 'PRODUCTION'>` — un oubli ne compile pas (`apps/web/src/lib/product-analytics-maintenance.ts`) ; (3) `productionCollectionEnabled: false` constant (ADR-022 §2.6 amendée, Chantier 18-A). | Non (reste OFF) |
| Analytics first-party agrégés | `TECHNICALLY_VERIFIED` | `NOT_APPLICABLE` | — | Aucun provider externe (ADR-022 §2.1). Quatre compteurs entiers (`searches`, `searchesWithResults`, `bookingAttempts`, `bookingsConfirmed`), aucune dimension démographique, géographique ou identifiante. | Non |
| Purge / rétention analytics exécutable | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO | `purgeExpiredProductAnalytics` traite raw (90 j) **et** agrégats (24 mois) avec compaction additive, advisory locks et ordre de verrouillage déterministe (`packages/core/src/product-analytics/purge.ts`). Exécuté par le cron Vercel quotidien `17 3 * * *` sur `/api/cron/process-product-analytics`, authentifié fail-closed par `CRON_SECRET`, réponse bornée à des compteurs et codes allow-listés. | Non |
| Activation analytics PRODUCTION | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | DPO | Verrouillée par construction (voir ci-dessus). La collecte PRODUCTION **reste OFF** : elle ne bloque donc pas le pilote. Son lever éventuel requiert la validation privacy et ne peut pas être obtenu par une variable d'environnement. | Non |
| Analytics — sous-traitant externe | `NOT_APPLICABLE` | `NOT_APPLICABLE` | — | Aucun SDK client, aucun cookie analytics, aucun provider externe (ADR-022 §2.1, §3). | Non |

## C2.E — Partenaire Pro

| Sujet | État technique | État documentaire | Owner du sign-off | Preuve / lien | Bloque pilote |
| --- | --- | --- | --- | --- | --- |
| Informations légales entreprise | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | Porteur produit + Juridique | Colonnes légales ajoutées sur `organizations` (migration 0057) : SIRET/SIREN avec validation Luhn, numéro de TVA intracommunautaire (calcul automatique et contrôle), forme juridique (`LEGAL_FORMS`), siège social et représentant légal. Écran de gestion dédié avec audit trail (`ORGANIZATION_LEGAL_SETTINGS_UPDATED`). | Non (bloqueur technique levé — Lot 21-O1) |
| Établissements | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | Porteur produit | Jalon `LOCATION` : adresse complète, coordonnées géographiques, `pickupEnabled` et au moins une plage horaire (`onboarding-readiness.ts:60-90`). Aucune pièce justificative d'établissement requise. | Non |
| Facturation partenaire | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | Finance + Expert-comptable | Génération du décompte officiel de commission et de reversement (`generateCommissionStatementCsv`) avec mentions obligatoires Passness SAS / Loueur et vue loueur `/statement` (Lot 21-F1). Prêt pour validation comptable (`FIN-008`). | Non (bloqueur technique levé — Lot 21-F1) |
| Connected Account LIVE readiness | `TECHNICALLY_VERIFIED` | `HUMAN_SIGNOFF_REQUIRED` | Finance + Porteur produit | Jalon `PAYMENTS` : `chargesEnabled \|\| onboardingStatus === 'ENABLED'` (`onboarding-readiness.ts:244`). Garde-fou LIVE en place : `STRIPE_ENVIRONMENT=LIVE` exige `PAYMENTS_LIVE_ENABLED=true` (`payment-config.ts`). **État prod au 2026-12-20 :** aucun compte connecté LIVE, aucun partenaire retenu ; checklist exacte : [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md). | **Oui** |
| Stripe LIVE credentials | `TECHNICALLY_VERIFIED` | `PROCEDURE_DOCUMENTED` | Porteur produit + Engineering | Non configurés en dépôt public (règle zéro secret). **État prod au 2026-12-20 :** `STRIPE_ENVIRONMENT=TEST`, `PAYMENTS_LIVE_ENABLED=false` (`sensitive`, réécrits `13:40:26–27Z`), clés en mode TEST ; procédure et checklist : [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md). | **Oui** |
| Stripe LIVE webhooks | `TECHNICALLY_VERIFIED` | `PROCEDURE_DOCUMENTED` | Engineering + Porteur produit | Endpoints Platform et Connect livrés avec IP allow-list et vérification signature ; **État prod au 2026-12-20 :** `STRIPE_WEBHOOK_IP_ALLOWLIST` et `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED` absentes, aucun webhook LIVE créé/vérifié ; checklist : [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md). | **Oui** |

---

## C3 — Cohérence code ↔ documents

Sept points de cohérence ont été identifiés. Les incohérences exigeant une
décision externe restent en `HUMAN_SIGNOFF_REQUIRED`.

### C3-F1 — Version de terms et documents publiés (gravité : haute — alignée techniquement)

Le pipeline persiste et valide une version de terms `v1` :

- `apps/web/src/lib/payment-config.ts` : `legalTermsVersion: 'v1'`.
- `apps/web/src/features/checkout/checkout-client.tsx` : `termsVersion: 'v1'` envoyé par le client.
- `packages/core/src/financial-terms/resolve-financial-terms.ts` : valide que `acceptance.termsVersion === config.legalTermsVersion`.

**Alignement technique V1 :**  
La version `v1` correspond désormais aux documents publics effectivement publiés :
- `/[locale]/terms` (Conditions Générales d'Utilisation de la plateforme) ;
- `/[locale]/rental-terms` (Conditions Générales de Location d'équipements) ;
- `/[locale]/privacy` (Politique de confidentialité et protection des données).

Le composant `CheckoutClient` affiche expressément les liens vers ces trois documents
avec la mention de version `v1` avant le bouton d'action et de paiement. Le snapshot
`terms_acceptance_snapshot` (`{ termsVersion: 'v1', userId, acceptedAt }`) fait donc
référence à des documents opposables existants, prêts pour revue juridique (`LEGAL-001`).

### C3-F2 — Règle de remboursement à distinguer legacy/split (gravité : haute — sign-off enregistré)

Le comportement de remboursement n'est pas identique pour les deux générations
de réservation :

- **legacy** : `packages/core/src/cancellations/preview-booking-cancellation.ts`
  utilise `booking.totalAmountMinor` comme montant payé et applique le
  pourcentage de remboursement historique ;
- **split 13/7** : le parcours reste fail-closed avant toute création ou
  soumission de refund non supporté par le provider avec
  `SPLIT_REFUND_UNRESOLVED`. La politique par delta entre états effectifs et
  composant par composant est déclarée approuvée dans le pack finance/juridique
  du 2026-09-04 et reste encadrée par `ADR-030`.

La base legacy reste donc techniquement assimilable à l'option A « total TTC »,
mais cette observation ne vaut pas validation juridique ou financière. Pour le
split, le traitement des composants est proposé par ADR-030 ; les frais Stripe,
le reverse transfer, le règlement hors plateforme et le message client restent
à valider.

**Décision enregistrée :** juridique + finance, 2026-09-04. La capacité
provider et la preuve d'exploitation LIVE restent à vérifier ; toute évolution
split doit conserver un snapshot versionné et des tests d'invariance.

### C3-F3 — Émetteur de facture et statut fiscal (gravité : haute — sign-off enregistré)

`apps/web/src/lib/payment-config.ts` (`loadFinancialTermsConfig`) durcit :

```ts
tax: {
  version: 'v1',
  status: 'NOT_APPLICABLE',
  amountMinor: null,
  rateBps: null,
  invoiceIssuer: 'Passness',
},
```

Le pack finance du 2026-09-04 déclare `NOT_APPLICABLE` (article 293 B du CGI)
et `invoiceIssuer: 'Passness'` approuvés pour le premier pilote. Ces valeurs sont
ensuite propagées dans le snapshot fiscal immuable de chaque paiement
(`TaxRuleSnapshot`) puis dans les documents transactionnels.

Le mécanisme lui-même est sain : aucune substitution silencieuse par zéro, le
résolveur échoue en `FINANCIAL_TERMS_UNRESOLVED` si la configuration est
absente. Seules les **valeurs** posent problème.

**Décision enregistrée :** expert-comptable + juridique, 2026-09-04. Toute
évolution fiscale ou de l'émetteur doit être versionnée avant un nouveau
paiement ; le code courant n'est pas réécrit dans le cadre de cette
réconciliation documentaire.

### C3-F4 — Rétention annoncée ≠ rétention documentée (gravité : moyenne — corrigée)

ADR-022 §2.6 affirmait : « G7H-A fournit une primitive de purge, mais aucun
worker/cron n'est encore branché ». Cette affirmation est devenue fausse : le
cron existe (`apps/web/vercel.json`, `17 3 * * *`) et la route
`/api/cron/process-product-analytics` l'expose avec authentification fail-closed.

**Correction appliquée :** ADR-022 §2.6 amendée pour décrire le câblage réel
(Chantier 18-A), en conservant l'invariant de verrouillage PRODUCTION.

### C3-F5 — Inventaire des endpoints cron incomplet (gravité : faible — corrigée)

`docs/implementation/environments.md` listait trois endpoints cron et omettait
`process-product-analytics`.

**Correction appliquée :** endpoint ajouté à la description de `CRON_SECRET`.

### C3-F6 — Mentions légales et textes contractuels publics (gravité : haute — corrigée)

Les pages publiques suivantes sont désormais publiées en français et anglais :
- `/[locale]/terms` (CGU plateforme) ;
- `/[locale]/rental-terms` (CGL loueur) ;
- `/[locale]/privacy` (Politique de confidentialité) ;
- `/[locale]/legal` (Mentions légales société et hébergement) ;
- Redirections canoniques d'alias : `/cgu`, `/cgv`, `/politique-de-confidentialite`, `/mentions-legales`.

La validation humaine formelle du contenu par le juridique (`LEGAL-001`, `DPO-002`)
reste requise avant le premier pilote réel.

### C3-F7 — Aucun secret exposé (gravité : nulle — constat positif)

Vérifié et conforme : ADR-028 §4 garantit l'absence d'exposition de
`INVITATION_SECRET`, tokens bruts et clés secrètes dans les vues de support ;
le back-office est fail-closed sur `is_platform_admin` ; la route cron analytics
n'expose qu'un code d'erreur allow-listé. Aucune correction nécessaire.

---

## C4 — Privacy engineering

État des capacités, prouvé uniquement sur ce qui est techniquement vérifiable.

| Capacité | État | Preuve |
| --- | --- | --- |
| Analytics first-party agrégés | `TECHNICALLY_VERIFIED` | ADR-022 §2.1-2.3 ; PostgreSQL uniquement, quatre compteurs, aucune dimension identifiante. |
| Analytics PRODUCTION verrouillé | `TECHNICALLY_VERIFIED` | Triple verrou (runtime, type, constante). Aucune variable d'environnement ne peut l'activer. |
| Purge / rétention analytics exécutable | `TECHNICALLY_VERIFIED` | `purgeExpiredProductAnalytics` (raw 90 j + agrégats 24 mois, compaction additive, advisory locks) ; cron quotidien authentifié. |
| Exports tenant-safe | `TECHNICALLY_VERIFIED` | `/api/dashboard/[orgId]/finances/export-csv` : `requireFinancialViewerOf(orgId)` retourne l'`organizationId` **résolu côté serveur**, transmis au Core — jamais le paramètre d'URL. |
| Export données personnelles (Art. 15 / 20) | `TECHNICALLY_VERIFIED` | `buildPersonalDataCopy` (Art. 15) et `buildPortableData` (Art. 20) via `/api/account/privacy/export`, excluant strictement secrets techniques et Stripe IDs (Lot 21-P1). |
| Recueil des demandes de droits RGPD | `TECHNICALLY_VERIFIED` | Table `privacy_requests` (migration 0058), formulaire client bilingue `/[locale]/account/privacy`, audit minimaliste ADR-016 (Lot 21-P1). |
| Support data limitée | `TECHNICALLY_VERIFIED` | ADR-028 : `/internal` fail-closed sur `is_platform_admin`, aucune fuite de secrets, `audit_log` append-only, liste fermée de quatre actions support. |
| Mécanismes de suppression / anonymisation | `REQUEST_INTAKE_ONLY` | Intake livré via `privacy_requests` (Lot 21-P1) ; moteur d'anonymisation automatisé différé au Lot 21-P2 sous condition d'arbitrage `DPO-003`. Voir C4-F1. |
| Absence de secret dans les données exposées | `TECHNICALLY_VERIFIED` | ADR-028 §4 ; codes d'erreur allow-listés sur la route cron analytics ; exports RGPD sans secrets ni Stripe IDs. |

### C4-F1 — Suppression / anonymisation : intake livré, purge automatisée différée (Lot 21-P1 & P2)

**État actuel (Lot 21-P1) :**  
Le canal de recueil formalisé des demandes d'effacement et de rectification est
désormais opérationnel. Toute demande soumise via `/[locale]/account/privacy` est
enregistrée de façon traçable dans `privacy_requests` avec horodatage, statut
`PENDING`, calcul d'échéance légale (+1 mois calendaire) et journalisation
audit minimaliste ADR-016. L'instruction humaine s'appuie sur le runbook opérateur
[`docs/runbooks/privacy-requests.md`](../runbooks/privacy-requests.md).

**Pourquoi la purge automatique est différée au Lot 21-P2 :**  
La suppression pure et simple d'un utilisateur entre en conflit direct avec des
obligations légales de conservation impératives — factures et documents
transactionnels (10 ans selon le Code de commerce et le CGI), contrats signés,
ledger de paiements et audit log immuable. Déterminer ce qui est effaçable,
anonymisable ou conservé relève exclusivement de la décision `DPO-003`. Le chantier
technique `PRIVACY-ERASURE` (Lot 21-P2) sera déclenché dès que cet arbitrage
aura été rendu par le DPO.

### C4-F2 — Export des données personnelles : capacité livrée (Lot 21-P1)

**Capacité livrée :**  
Le Lot 21-P1 a implémenté le mécanisme d'accès et d'exportation de données
personnelles pour les utilisateurs authentifiés :
1. **Copie intégrale Art. 15 RGPD :** [`buildPersonalDataCopy`](file:///Users/hamza/Projects/Passness/packages/core/src/privacy/build-personal-data-copy.ts)
   regroupe identité, adresses, réservations, statuts de paiement et consentements
   sans exposer d'identifiants techniques tiers (Stripe Customer/Payment IDs)
   ni d'URLs d'objets R2 signées.
2. **Portabilité Art. 20 RGPD :** [`buildPortableData`](file:///Users/hamza/Projects/Passness/packages/core/src/privacy/build-portable-data.ts)
   fournit un dataset JSON structuré, couramment utilisé et lisible par machine.
3. **Endpoint sécurisé :** `/api/account/privacy/export` accessible uniquement à
   l'utilisateur authentifié pour ses propres données.

Le périmètre et le format sont déclarés approuvés par le DPO (`DPO-004`) le
2026-09-04. La preuve de fonctionnement et les limites de rétention fournisseur
restent à conserver séparément.

---

## AVANT LE PREMIER PILOTE RÉEL

État au 2026-12-20. Les sign-offs du 2026-09-04 sont enregistrés et réconciliés
(`FIN-002 = APPROVED`) ; les cases opérationnelles restent ouvertes tant que
leur preuve réelle n'est pas conservée dans le dossier autorisé.

- [x] Validation juridique CGU/CGV — sign-off enregistré le 2026-09-04
- [x] Validation annulation/remboursement — sign-off enregistré le 2026-09-04 ; horaire 30 min exclu du pilote
- [x] Validation privacy/rétention/analytics — sign-off enregistré le 2026-09-04 ; analytics production maintenu OFF
- [x] Validation finance/TVA/commission/invoice issuer — sign-off enregistré le 2026-09-04 ; `FIN-002` réconcilié le 2026-12-20 (`APPROVED`)
- [x] Capture centralisée des exceptions et alerting configurés et testés — **fait le 2026-12-20** : Better Stack (offre gratuite), sonde synthétique reçue sans PII, monitor uptime Up, heartbeats worker/scheduler ; preuve [`pv-observability-betterstack-2026-12-20.md`](pv-observability-betterstack-2026-12-20.md)
- [ ] Stripe LIVE credentials configurés — **non fait** ; prod en `STRIPE_ENVIRONMENT=TEST` / `PAYMENTS_LIVE_ENABLED=false` ; checklist [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md)
- [ ] Stripe LIVE webhooks configurés — **non fait** (endpoints LIVE non créés/vérifiés ; `STRIPE_WEBHOOK_IP_ALLOWLIST` et `STRIPE_WEBHOOK_RATE_LIMIT_VERIFIED` absentes)
- [ ] Connected Account LIVE partenaire pilote ready — **non fait** (aucun partenaire retenu, dossier `NOT_PROVIDED`)
- [ ] Backup/provider recovery et RPO/RTO validés — **non fait** : rollback Vercel exercé le 2026-12-20 ; Neon reste **Free**, PITR documenté **non exercé** ; RPO/RTO production non mesurés ; export CSV Clerk fait
- [ ] Incident contacts définis — **non fait** (`OPS-001`)
- [ ] Go explicite porteur produit — **non donné** (`PRODUCT-001`)

**Règle de cochage :** une case ne peut être cochée que si la preuve
correspondante est présente dans ce document ou dans un document référencé. Une
case non prouvée reste non cochée. Une case opérationnelle non cochée bloque le
pilote. Une case de sign-off cochée reflète le dernier enregistrement
documentaire connu ; elle ne remplace pas une preuve provider ou un go produit.

### Séparation des drills et preuves d'exploitation

| Élément | Statut actuel | Preuve / limite | Owner, méthode et prochaine action |
| --- | --- | --- | --- |
| Restore mechanism local drill | `PASS` | [`chantier-20b-restore-drill-report.md`](../implementation/chantier-20b-restore-drill-report.md) : PostgreSQL/PostGIS local éphémère, `pg_dump` custom puis `pg_restore`, fixture vérifiée, résultat `PASS`. | Owner recovery ; rejouer localement avec `PASSNESS_RECOVERY_DRILL=1 NODE_ENV=test` après changement de migration ; cela ne teste pas production. |
| Operation drill "Samedi Type" | `PASS` | [`saturday-drill-report.md`](signoff/saturday-drill-report.md) (Lot 21-S1) : validation E2E 08h00 - 20h30 sur PostgreSQL réel (réservation web, walk-in comptoir, substitution, prolongation GiST, avarie/maintenance, clôture financière et export RGPD). | Engineering + Produit ; commande `pnpm drill:saturday`. Ne teste pas l'environnement LIVE. |
| Cutover Better Auth production | `PASS` | [`pv-cutover-prod-pr94-2026-12-20.md`](pv-cutover-prod-pr94-2026-12-20.md) : PR #94 `9af4e3cf`, CI 17/17, `/api/auth/ok` 200, 3/3 comptes Clerk migrés ; Clerk retiré de l'application, variables et `legacy_clerk_id` conservés pour la fenêtre de retour arrière. | Fenêtre de retour arrière à clore formellement ; export CSV fait. |
| Scheduler production | `PASS` (premier tick réel) | [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md) §6 : Worker Cloudflare `passness-production-cron`, `*/15`, tick `14:00:23Z` 4 × `200` / `success`, non-régression `14:30Z`. | Surveiller les ticks ; alerting à outiller (`t_edc1e391`). |
| Worker production | `PASS` (premier cycle réel) | [`pv-prod-worker-2026-12-20.md`](pv-prod-worker-2026-12-20.md) §1/§4 : conteneur `passness-production-worker` actif depuis `15:22:27Z`, 11 clés `.env.worker` mode 600, parité 11/11, cycle `15:22:28–32Z` : 3 PDF dans R2 `passness-production-documents`, e-mail test `@example.com` → `EMAIL_SEND_FAILED` attendu. | Surveiller les cycles ; alerte heartbeat à outiller (`t_edc1e391`). |
| Rollback Vercel Production | `PASS` (exercé) | [`pv-prod-recovery-2026-12-20.md`](pv-prod-recovery-2026-12-20.md) §2 : aller-retour même SHA `9af4e3cf` en 20 s (`14:29:56Z`→`14:30:16Z`), alias et `/api/auth/ok` revérifiés, `autoAssignCustomDomains` remis à `true` ; limite plan Hobby = 1 déploiement en arrière. | Ne pas confondre avec une restauration base ; cible de rollback courante `dpl_B1Qq…`. |
| Export CSV Clerk | `PASS` (fait) | `~/passness-dryrun/clerk-users-20261220.csv` : mode 600, 802 o, 4 lignes = en-tête + 3 comptes ; hors dépôt, aucune adresse affichée. | Conserver jusqu'à clôture de la fenêtre de retour arrière puis supprimer. |
| Production/provider restore procedure | `DOCUMENTED, NOT EXERCISED` | [`prod-recovery-procedure.md`](prod-recovery-procedure.md) §2 (Neon PITR) ; **non exercé** (ni `neonctl`, ni clé/console, plan et rétention non confirmés ; `passness-production` reste sur le plan Free — ADR-050 recommande Neon Launch). | Owner recovery + opérateur Neon ; décider Neon Launch ou fournir un accès console, puis exercer une branche PITR isolée avec GO. |
| Provider backup configuration | `TO_VERIFY` | Aucune preuve Neon de fréquence, rétention ou configuration effective sur le plan Free. | Owner recovery + opérateur Neon ; confirmer par écrit la fenêtre de rétention ou migrer Neon Launch. |
| Production RPO/RTO | `TO_CONFIRM` | Le drill local mesure environ 10,8 s et le rollback Vercel 20 s (web, même SHA) ; aucune mesure de restauration Neon ni SLA production n'est déduite. | Owner recovery + engineering ; mesurer via un exercice PITR autorisé puis faire accepter les limites. |

Le statut `PASS` des drills locaux et des exercices web (rollback Vercel) ne
coche pas la case de recovery de production et ne transforme pas les statuts
provider en preuve de disponibilité.

### Analytics production

`PRODUCTION ANALYTICS = OFF`. Les verrous runtime/type/configuration restent
inchangés ; aucune activation ni modification privacy n'est réalisée dans ce
chantier.

---

## Blocage Pilot-Ready

Le pilote réel est **bloqué**. Les dépendances critiques, par ordre de
déblocage :

1. **Collecter et vérifier les données réelles du partenaire Pro pilote**
   (SIRET, TVA, Kbis, établissement, catalogue, horaires, prix, contacts) —
   dossier [`pilot-partner-readiness.md`](pilot-partner-readiness.md) ; volet
   prospection loueurs vélo Lyon ouvert (`t_a6735907`, passness-biz).
2. **Configurer et prouver l'observabilité de production** : capture centralisée
   des exceptions, alerting et rétention, avec un test synthétique non sensible —
   dossier [`observability-prod-dossier-2026-12-20.md`](observability-prod-dossier-2026-12-20.md),
   cartes dev `t_322e815a` (web) et `t_edc1e391` (worker + scheduler).
3. **Configurer LIVE** (credentials, webhooks et compte connecté) puis exécuter
   `pnpm readiness:live` dans l'environnement autorisé — checklist
   [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md).
4. **Vérifier le recovery provider (Neon PITR, RPO/RTO), les contacts d'incident
   et le go produit** après les étapes précédentes.

## Références

- [`decision-registry.md`](decision-registry.md) — registre canonique des décisions 21-P0
- [`pilot-unblock-plan.md`](pilot-unblock-plan.md) — plan des 31 blockers et des cases préparatoires
- [`stripe-live-dossier-2026-12-20.md`](stripe-live-dossier-2026-12-20.md) — checklist complète Stripe LIVE (sans bascule)
- [`observability-prod-dossier-2026-12-20.md`](observability-prod-dossier-2026-12-20.md) — choix outillé capture exceptions / alerting / rétention
- [`pv-cutover-prod-pr94-2026-12-20.md`](pv-cutover-prod-pr94-2026-12-20.md) — PV cutover Better Auth
- [`pv-prod-scheduler-env-2026-12-20.md`](pv-prod-scheduler-env-2026-12-20.md) — PV scheduler Cloudflare et env production
- [`pv-prod-worker-2026-12-20.md`](pv-prod-worker-2026-12-20.md) — PV worker Docker production
- [`pv-prod-recovery-2026-12-20.md`](pv-prod-recovery-2026-12-20.md) — PV rollback Vercel, Neon PITR, export CSV Clerk
- [`prod-recovery-procedure.md`](prod-recovery-procedure.md) — procédure de reprise production
- [`signoff/legal-decision-pack.md`](signoff/legal-decision-pack.md) — pack juridique
- [`signoff/finance-decision-pack.md`](signoff/finance-decision-pack.md) — pack finance et matrice money flow
- [`signoff/privacy-decision-pack.md`](signoff/privacy-decision-pack.md) — pack DPO et data map
- [`signoff/subprocessors-inventory.md`](signoff/subprocessors-inventory.md) — inventaire à vérifier
- [`pilot-partner-readiness.md`](pilot-partner-readiness.md) — collecte partenaire sans données réelles
- [`live-operator-checklist.md`](live-operator-checklist.md) — séquence de configuration LIVE sans secrets
- `docs/product/lot4-legal-validation.md` — politiques d'annulation, base de remboursement
- `docs/product/lot5-finance-legal-validation.md` — décisions A à F, garde-fou d'environnement
- `docs/implementation/mvp-pilot-readiness.md` — baseline technique après Lot 7
- `docs/implementation/open-questions.md` — questions ouvertes G7B-R3
- `docs/implementation/environments.md` — inventaire des variables d'environnement
- `docs/decisions/ADR-010-*.md` — paiement Stripe Connect et verrous LIVE
- `docs/decisions/ADR-022-*.md` — analytics produit, privacy et rétention
- `docs/decisions/ADR-024-*.md`, `ADR-025-*.md` — onboarding Stripe Connect
- `docs/decisions/ADR-028-*.md` — back-office et support V1
