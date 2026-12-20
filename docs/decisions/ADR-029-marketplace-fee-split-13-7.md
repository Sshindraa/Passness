# ADR-029 — Split des frais marketplace 13/7

**Statut :** acceptée pour le pilote — implémentation technique autorisée par le produit ;
sign-off Finance/Juridique enregistré le 2026-09-04 (`finance-decision-pack.md`, `FIN-002`),
réconcilié dans les sources canoniques le 2026-12-20 (`FIN-002 = APPROVED`).
L'activation LIVE reste subordonnée aux prérequis opérationnels `OPS-004` /
`PARTNER-002` et au GO explicite du porteur produit.

**Date :** 2026-08-29

## Contexte

Le premier modèle de paiement mélangeait la base de location et une
commission configurable par environnement. Cette représentation ne permettait
pas d'afficher séparément le prix payé par le client, les frais de service et
les frais imputables au loueur.

## Décision

Le registre serveur fermé expose une seule règle active : `split-13-7-v1`.

- base marketplace : `subtotalAmountMinor + mandatoryFeesAmountMinor` ;
- frais plateforme loueur : 13 % (`1300` bps), arrondi `HALF_UP_PER_COMPONENT` ;
- frais de service client : 7 % (`700` bps), avec le même arrondi ;
- aucun frais fixe ; frais mensuel Passness OS : `0` ;
- total client : base + frais de service ;
- net de la base loueur : base - frais plateforme loueur ;
- `platformApplicationFeeAmountMinor` : somme des deux composants ;
- invariant : `customerTotal - platformApplicationFee = merchantNet`.

Chaque draft, payment, booking et amendement split conserve son snapshot
économique immuable. Les paiements utilisent le total client et l'application
fee technique du snapshot. `commissionAmountMinor`, quand il reste présent,
est uniquement une projection de compatibilité du frais loueur ; il n'est
jamais l'autorité du split.

## Compatibilité et périmètre

Les lignes legacy restent legacy : aucune migration rétroactive de taux ou de
montant n'est effectuée. Les chemins inconnus, snapshots falsifiés, versions de
règle inconnues et refunds split non spécifiés échouent fermés. Les refunds
legacy conservent leur comportement existant.

Les amendements split utilisent `FINAL_STATE_DELTA_PER_COMPONENT` sous la règle
historique du booking. La politique de remboursement par delta est décrite dans
[ADR-030](ADR-030-split-refund-policy.md) et a été approuvée par Finance/Juridique
le 2026-09-04 (`LEGAL-005`, `FIN-006`). L'exécution reste limitée par la capacité
provider : remboursements 100 % exécutés automatiquement, partiels routés en
instruction manuelle auditée.

### CURRENT_SPLIT_FEE_REFUND_BEHAVIOR

Le provider actuel ne reçoit que le montant global du paiement et les flags
agrégés `reverse_transfer` / `refund_application_fee`. Il ne permet donc pas
de décider séparément du remboursement du prix marchand, des 13 % loueur et
des 7 % client. Conformément à ADR-030 : les annulations intégrales (100 %)
sont exécutées sur le provider avec `reverse_transfer` et
`refund_application_fee` ; les annulations partielles et les refunds split non
supportés par la capacité provider basculent en instruction manuelle auditée
(`FAILED_REQUIRES_MANUAL_ACTION`, sous 5 jours ouvrés — `FIN-006`). Les refunds
legacy continuent à utiliser leur comportement historique, avec leurs flags
persistés.

Le registre serveur est la seule autorité des taux et de la version. Ni le
navigateur ni une variable d'environnement ne peuvent les fournir.

## Conséquences

La recherche, l'offre, le draft et le checkout exposent la même économie
all-in. Le checkout détaille la location, les frais de service et le total.
Les vues Pro affichent le prix de location, le frais plateforme loueur et le
net de location ; un net de location n'est pas présenté comme un payout Stripe.

Le choix produit 13/7 est enregistré. Le sign-off Finance/Juridique du 2026-09-04
(`finance-decision-pack.md`, `FIN-002`) couvre la base, les taux, l'arrondi, la
date d'effet (date du sign-off pilote) et le renvoi à ADR-030 pour les
remboursements ; la fiscalité (`FIN-003`) et le settlement (`FIN-001`) sont
approuvés séparément. `FIN-002` est `APPROVED` depuis la réconciliation
documentaire du 2026-12-20. L'activation LIVE reste subordonnée à `OPS-004`
(credentials et webhooks Stripe LIVE, `pnpm readiness:live`), `PARTNER-002`
(compte connecté loueur LIVE) et au GO explicite du porteur produit
(`PRODUCT-001`).
