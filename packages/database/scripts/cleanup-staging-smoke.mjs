/**
 * Nettoyage fail-closed de la fixture de smoke staging (carte t_df5ecf64).
 *
 * Portée : staging uniquement (branche Neon staging, Stripe TEST, bucket R2
 * `uttily-staging-documents`). Aucune production, aucun secret affiché.
 *
 * Par défaut : `--dry-run` (transaction READ ONLY, aucun écrit). L'écriture
 * exige `--apply` + les confirmations explicites ci-dessous + un checkpoint
 * préalable référencé. Le script refuse toute cible locale, sauf mode test
 * éphémère explicitement marqué (`NODE_ENV=test`, `PASSNESS_CLEANUP_EPHEMERAL_TEST=1`
 * et base `passness_cleanup_ephemeral_*`).
 *
 * Manifeste : IDs racines contrôlés (compte synthétique, brouillons, réservations,
 * paiements) + compteurs attendus par table. Toute dérive (ligne en plus ou en
 * moins, référence externe) fait échouer la transaction avant toute écriture.
 *
 * Mode --apply uniquement : les déclencheurs d'immutabilité/append-only du schéma
 * (10 déclencheurs listés dans CLEANUP_IMMUTABILITY_TRIGGERS) sont désactivés
 * dans la transaction, les suppressions sont comptées, puis les déclencheurs
 * sont réactivés et vérifiés avant le COMMIT. Un échec annule la transaction.
 */
import { createHash, createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPHEMERAL_DATABASE_PATTERN = /^passness_cleanup_ephemeral_[a-z0-9_]+$/;
const CHECKPOINT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{7,199}$/;
const R2_ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9]{6,64}$/;
const R2_BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const R2_SIGNING_REGION = 'auto';

export class StagingCleanupError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StagingCleanupError';
  }
}

const TIER1_DRAFTS = Object.freeze([
  'c3cb9591-e79b-494f-af44-796d4ebc95d8', // smoke 27f4d030 (CONVERTED)
  'a533dae9-0810-45ea-9301-8299244629d1', // brouillon QA (CANCELLED scheduler 2026-12-20)
  'a3689ca3-50f5-4b0c-a572-ada2994df27d', // t_97fb403d mise au point 1 (CONVERTED)
  'a5f2d390-fea7-4e4e-a1ac-a96d796b6e78', // t_97fb403d mise au point 2 (CONVERTED)
  '783a6462-cf5c-4252-986e-b0e8312c526a', // t_97fb403d mise au point 3 (CONVERTED)
  'ea492758-dd55-42af-aa75-be506b9633bc', // t_97fb403d test officiel (CONVERTED)
  'e1522994-be42-4193-b17a-2ac9eae354fa', // t_97fb403d résidu non payé (CANCELLED scheduler 2026-12-20)
  '0f11e768-74a7-47c0-9ff1-4c97e60e4901', // t_667bb445 résidu non payé 1 (CANCELLED)
  'a65a4208-b361-4468-ba10-7734b2e3fa8d', // t_667bb445 résidu non payé 2 (CANCELLED)
  '3dc07e78-35ce-4505-bfc1-d0f106a14fe4', // t_667bb445 résidu non payé 3 (CANCELLED)
  '3358f539-3046-4577-9b26-42fdddb53b56', // t_667bb445 résidu non payé 4 (CANCELLED)
  '3593d435-7f41-4f9a-8148-e45062ffd86b', // t_667bb445 vérification fonctionnelle 1 (CONVERTED)
  'ef078d87-98de-4f20-b66a-2f076cd22424', // t_667bb445 vérification fonctionnelle 2 (CONVERTED)
  'baeff89b-7a4b-4802-82d3-5adbdda361c3', // t_667bb445 test officiel (CONVERTED)
]);

const TIER1_BOOKINGS = Object.freeze([
  '27f4d030-1afa-4113-a7a0-86d80ec76e68', // smoke
  'e3493963-d708-402d-9cc5-06769aa2cb56', // t_97fb403d mise au point 1
  '5f07cb18-e5aa-4e5f-bded-39a57f8dd964', // t_97fb403d mise au point 2
  '32336642-ca25-481d-9a84-ed3b1efe25e7', // t_97fb403d mise au point 3
  '77837540-53f4-4f4d-8caf-5a9f33538893', // t_97fb403d test officiel
  '64eed13e-6ec6-4d20-90ee-d83d167462f9', // t_667bb445 vérification fonctionnelle 1
  '69fde13f-8e7a-48f9-843d-16ef54574766', // t_667bb445 vérification fonctionnelle 2
  '78406a5e-2473-4c28-b003-75a02726bd49', // t_667bb445 test officiel
]);

const TIER1_PAYMENTS = Object.freeze([
  'be62e8b2-366c-4ebc-beb2-25569c28122e', // smoke (SUCCEEDED)
  '9182fdaa-c0e6-4f57-978c-7c70bf3c9cbb', // QA (CANCELLED scheduler 2026-12-20)
  'f7bbc2d9-b013-4535-a10d-6a3bb2473335', // t_97fb403d 1 (SUCCEEDED)
  '4d964a91-9834-4c61-84c6-94786c5bea26', // t_97fb403d 2 (SUCCEEDED)
  '920c2bff-74d1-4ed7-a779-97a4a63bb242', // t_97fb403d 3 (SUCCEEDED)
  'ebab7d74-863c-4e09-94b0-2ffd55ed6be6', // t_97fb403d officiel (SUCCEEDED)
  '78d8481a-181c-42d0-b525-8105cc3c06c0', // t_97fb403d résidu (CANCELLED scheduler 2026-12-20)
  '1c8a0ee3-0ace-42fe-83a7-7675c750caee', // t_667bb445 résidu non payé 1 (CANCELLED)
  'bd2a2add-8076-4f2f-a0fe-7fbd7b95feab', // t_667bb445 résidu non payé 2 (CANCELLED)
  '84e7f541-8b11-4e54-9650-d707971c1d25', // t_667bb445 résidu non payé 3 (CANCELLED)
  '2bd35a83-f223-4d9d-a213-a473ebf88e07', // t_667bb445 résidu non payé 4 (CANCELLED)
  '19e9f505-8e4f-4e8e-8090-e27c911eafd6', // t_667bb445 vérification fonctionnelle 1 (SUCCEEDED)
  '0b5d7efa-9789-442f-8461-a80a812d3e7e', // t_667bb445 vérification fonctionnelle 2 (SUCCEEDED)
  'c6c782ed-32ac-4465-94b5-d6a68433754b', // t_667bb445 test officiel (SUCCEEDED)
]);

// Déclencheurs d'immutabilité/append-only qui bloquent la suppression des
// artefacts de smoke (réservations confirmées, lignes, documents, snapshots,
// événements analytics de moins de 90 jours). Ils ne sont désactivés qu'en
// mode --apply, dans la transaction de nettoyage, puis réactivés et contrôlés
// avant le COMMIT. Une annulation de transaction restaure leur état.
export const CLEANUP_IMMUTABILITY_TRIGGERS = Object.freeze([
  Object.freeze({
    table: 'bookings',
    trigger: 'before_check_booking_financial_immutability',
  }),
  Object.freeze({
    table: 'booking_lines',
    trigger: 'before_check_booking_line_immutability',
  }),
  Object.freeze({
    table: 'booking_lines',
    trigger: 'after_validate_flexible_booking_aggregates_line',
  }),
  Object.freeze({
    table: 'booking_draft_lines',
    trigger: 'before_check_draft_line_immutability',
  }),
  Object.freeze({
    table: 'booking_draft_lines',
    trigger: 'after_validate_flexible_draft_aggregates_line',
  }),
  Object.freeze({
    table: 'booking_drafts',
    trigger: 'before_check_draft_financial_immutability',
  }),
  Object.freeze({ table: 'documents', trigger: 'no_delete_documents' }),
  Object.freeze({
    table: 'document_render_snapshots',
    trigger: 'no_delete_document_render_snapshots',
  }),
  Object.freeze({
    table: 'product_analytics_events',
    trigger: 'guard_product_analytics_event_deletion',
  }),
  Object.freeze({
    table: 'product_analytics_events',
    trigger: 'guard_product_analytics_event_deletion_requires_aggregate',
  }),
]);

export const STAGING_CLEANUP_MANIFEST = Object.freeze({
  version: 2,
  reference:
    'QA t_44a9b5ac §4 + PV t_97fb403d §5 + PV t_4ef4a12a §3.4 + PV t_667bb445 §6 (staging, 2026-12-19) + dry-run réel 2026-12-20 (statuts CANCELLED scheduler, artefacts t_667bb445)',
  tier1: Object.freeze({
    users: Object.freeze([
      Object.freeze({ id: '47cd7c8f-aa92-4b54-8e96-6f02f8da74e5', email: 'delivered@resend.dev' }),
    ]),
    authUsers: Object.freeze([
      Object.freeze({ id: '3iHlcHdW1OIfbXw2P0N6o4kRz9QDTX8L', email: 'delivered@resend.dev' }),
    ]),
    drafts: TIER1_DRAFTS,
    bookings: TIER1_BOOKINGS,
    payments: TIER1_PAYMENTS,
    statuses: Object.freeze({
      drafts: Object.freeze({ CONVERTED: 8, CANCELLED: 6 }),
      bookings: Object.freeze({ CONFIRMED: 8 }),
      payments: Object.freeze({ SUCCEEDED: 8, CANCELLED: 6 }),
    }),
    // Compteurs attendus, dérivés des IDs racines ci-dessus. Toute différence
    // (nouvelle ligne liée, ligne disparue) bloque l'exécution.
    expected: Object.freeze({
      users: 1,
      auth_users: 1,
      auth_accounts: 1,
      auth_sessions: 1,
      auth_two_factors: 0,
      booking_drafts: 14,
      booking_draft_lines: 14,
      allocations: 14,
      inventory_blocks: 22,
      bookings: 8,
      booking_lines: 8,
      booking_items: 8,
      payments: 14,
      payment_attempts: 14,
      payment_webhook_events: 14,
      outbox_events: 8,
      outbox_effects: 32,
      documents: 24,
      document_render_snapshots: 8,
      notifications: 25,
      notification_deliveries: 8,
      idempotency_records: 44,
      product_analytics_events: 22,
    }),
  }),
  tier2: Object.freeze({
    // Fixture Lyon créée le 2026-12-19 (destination, lieu, plan, exemplaire).
    // Contrainte de schéma (migration 0032) : un plan ACTIVE ne peut être ni
    // supprimé ni modifié ; seul ACTIVE → RETIRED est permis. Le plan Lyon est
    // donc RETIRÉ (état terminal), jamais supprimé ; sa ligne, ses fenêtres et
    // ses traductions restent (historique immuable). Le lieu Lyon reste aussi
    // (référence FK `pricing_plans.location_id` NO ACTION + historique), avec
    // ses horaires. Le produit 871e5685, sa variante, les photos et les objets
    // Annecy existent depuis le 2026-08-15 et restent en place (partagés).
    items: Object.freeze(['e014e364-a7f0-4230-92cd-3f88d246f576']),
    retirePlans: Object.freeze(['9e7f229b-a95d-4e2b-88a1-7e4d3131a7c7']),
    destinations: Object.freeze(['95df00ab-c9f9-4470-92a7-a118be5c5dfa']),
    lyonLocationId: '80fdb04a-4ff8-46ca-baef-d076934adc66',
    kept: Object.freeze({
      productId: '0dc3b057-479b-4d02-a49a-a8ebe9c0e633',
      variantId: 'e8c9d3a0-b070-4982-9d45-a7a3ed74e917',
      annecyLocationId: '44853daf-1633-4c34-82b2-940c63f6a1ad',
      annecyDestinationId: '30ea130f-0379-4ee6-936e-874f1c246d75',
      annecyPlanId: '80bcf86d-6e56-4b86-b469-f58aad2447ba',
      annecyItemId: 'e351d17f-6808-4f00-af29-a1ec8fd751bb',
      productPhotos: 4,
    }),
    expected: Object.freeze({
      inventory_items: 1,
      destinations: 1,
      destination_translations: 2,
      pricing_plans_retired: 1,
    }),
  }),
});

export function validateManifest(manifest = STAGING_CLEANUP_MANIFEST) {
  if (manifest.version !== 2) {
    throw new StagingCleanupError('Version de manifeste de nettoyage staging non supportée.');
  }

  const seen = new Set();
  const register = (label, value, kind = 'uuid') => {
    if (
      kind === 'uuid' ? !UUID_PATTERN.test(value) : typeof value !== 'string' || value.length === 0
    ) {
      throw new StagingCleanupError(`Manifeste invalide : ${label} (${kind}).`);
    }
    const key = `${kind}:${value.toLowerCase()}`;
    if (seen.has(key)) {
      throw new StagingCleanupError(`Manifeste invalide : doublon ${label}.`);
    }
    seen.add(key);
  };

  for (const user of manifest.tier1.users) register('tier1.users', user.id);
  for (const user of manifest.tier1.authUsers) register('tier1.authUsers', user.id, 'text');
  for (const id of manifest.tier1.drafts) register('tier1.drafts', id);
  for (const id of manifest.tier1.bookings) register('tier1.bookings', id);
  for (const id of manifest.tier1.payments) register('tier1.payments', id);
  for (const id of manifest.tier2.items) register('tier2.items', id);
  for (const id of manifest.tier2.retirePlans) register('tier2.retirePlans', id);
  for (const id of manifest.tier2.destinations) register('tier2.destinations', id);
  register('tier2.lyonLocationId', manifest.tier2.lyonLocationId);

  const kept = manifest.tier2.kept;
  for (const [label, id] of [
    ['kept.productId', kept.productId],
    ['kept.variantId', kept.variantId],
    ['kept.annecyLocationId', kept.annecyLocationId],
    ['kept.annecyDestinationId', kept.annecyDestinationId],
    ['kept.annecyPlanId', kept.annecyPlanId],
    ['kept.annecyItemId', kept.annecyItemId],
  ]) {
    if (seen.has(`uuid:${id.toLowerCase()}`)) {
      throw new StagingCleanupError(
        `Manifeste invalide : ${label} recoupe une cible de suppression.`,
      );
    }
    register(label, id);
  }
  if (!Number.isInteger(kept.productPhotos) || kept.productPhotos < 0) {
    throw new StagingCleanupError('Manifeste invalide : kept.productPhotos.');
  }

  const t1 = manifest.tier1.expected;
  const statusDrafts = Object.values(manifest.tier1.statuses.drafts).reduce((a, b) => a + b, 0);
  const statusBookings = Object.values(manifest.tier1.statuses.bookings).reduce((a, b) => a + b, 0);
  const statusPayments = Object.values(manifest.tier1.statuses.payments).reduce((a, b) => a + b, 0);
  if (
    statusDrafts !== manifest.tier1.drafts.length ||
    t1.booking_drafts !== manifest.tier1.drafts.length
  ) {
    throw new StagingCleanupError('Manifeste invalide : statuts des brouillons incohérents.');
  }
  if (
    statusBookings !== manifest.tier1.bookings.length ||
    t1.bookings !== manifest.tier1.bookings.length
  ) {
    throw new StagingCleanupError('Manifeste invalide : statuts des réservations incohérents.');
  }
  if (
    statusPayments !== manifest.tier1.payments.length ||
    t1.payments !== manifest.tier1.payments.length
  ) {
    throw new StagingCleanupError('Manifeste invalide : statuts des paiements incohérents.');
  }
  return true;
}

export function isStagingCleanupEnvironment(environment = process.env) {
  return environment?.PASSNESS_STAGING_CLEANUP === '1' && environment?.NODE_ENV !== 'production';
}

export function assertStagingCleanupEnvironment(environment = process.env) {
  if (environment?.PASSNESS_STAGING_CLEANUP !== '1') {
    throw new StagingCleanupError(
      'Le nettoyage staging exige PASSNESS_STAGING_CLEANUP=1 ; aucune écriture sans ce marqueur.',
    );
  }
  if (environment?.NODE_ENV === 'production') {
    throw new StagingCleanupError('Nettoyage staging refusé avec NODE_ENV=production.');
  }
}

function isEphemeralTestEnvironment(environment = process.env) {
  return environment?.NODE_ENV === 'test' && environment?.PASSNESS_CLEANUP_EPHEMERAL_TEST === '1';
}

export function isEphemeralTestTarget(databaseUrl, environment = process.env) {
  if (!isEphemeralTestEnvironment(environment)) return false;
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const databaseName = parsed.pathname.replace(/^\//, '');
  return (
    ['postgres:', 'postgresql:'].includes(parsed.protocol) &&
    LOCAL_DATABASE_HOSTS.has(host) &&
    EPHEMERAL_DATABASE_PATTERN.test(databaseName)
  );
}

export function resolveStagingCleanupDatabaseUrl(environment = process.env) {
  const databaseUrl = environment?.PASSNESS_STAGING_DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.length === 0 ||
    databaseUrl.trim() !== databaseUrl
  ) {
    throw new StagingCleanupError(
      'PASSNESS_STAGING_DATABASE_URL doit être renseignée (URL Neon staging), sans espaces.',
    );
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new StagingCleanupError(
      'PASSNESS_STAGING_DATABASE_URL doit être une URL PostgreSQL valide.',
    );
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new StagingCleanupError('PASSNESS_STAGING_DATABASE_URL doit être une URL PostgreSQL.');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!databaseName) {
    throw new StagingCleanupError('PASSNESS_STAGING_DATABASE_URL doit nommer une base.');
  }

  if (LOCAL_DATABASE_HOSTS.has(host)) {
    if (isEphemeralTestTarget(databaseUrl, environment)) return databaseUrl;
    throw new StagingCleanupError(
      'PASSNESS_STAGING_DATABASE_URL doit cibler la base Neon staging, pas une base locale.',
    );
  }

  if (!host.endsWith('.neon.tech')) {
    throw new StagingCleanupError(
      'PASSNESS_STAGING_DATABASE_URL doit cibler un endpoint Neon (…neon.tech) de staging.',
    );
  }

  return databaseUrl;
}

export function assertApplyConfirmation(environment, databaseUrl, { includeTier2 = false } = {}) {
  const host = new URL(databaseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (environment?.CONFIRM_STAGING_CLEANUP !== host) {
    throw new StagingCleanupError(
      `--apply exige CONFIRM_STAGING_CLEANUP=${host} (hôte exact de la base ciblée).`,
    );
  }
  const checkpoint = environment?.STAGING_CLEANUP_CHECKPOINT;
  if (typeof checkpoint !== 'string' || !CHECKPOINT_PATTERN.test(checkpoint)) {
    throw new StagingCleanupError(
      '--apply exige STAGING_CLEANUP_CHECKPOINT=<référence du checkpoint vérifié> (8 à 200 caractères, sans espace).',
    );
  }
  if (includeTier2 && environment?.CONFIRM_STAGING_CLEANUP_TIER2 !== '1') {
    throw new StagingCleanupError(
      '--include-tier2 avec --apply exige CONFIRM_STAGING_CLEANUP_TIER2=1.',
    );
  }
  return { host, checkpoint };
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hmacSha256(key, value) {
  return createHmac('sha256', key).update(value).digest();
}

/**
 * Construit une requête DELETE S3 signée SigV4 pour Cloudflare R2.
 * Fonction pure : aucune valeur secrète n'est renvoyée hors en-tête Authorization.
 */
export function buildR2DeleteRequest({
  accountId,
  accessKeyId,
  secretAccessKey,
  bucket,
  key,
  now = new Date(),
  endpointBase,
}) {
  if (!R2_ACCOUNT_ID_PATTERN.test(accountId ?? '')) {
    throw new StagingCleanupError('R2_ACCOUNT_ID invalide.');
  }
  if (typeof accessKeyId !== 'string' || accessKeyId.length === 0) {
    throw new StagingCleanupError('R2_ACCESS_KEY_ID manquant.');
  }
  if (typeof secretAccessKey !== 'string' || secretAccessKey.length === 0) {
    throw new StagingCleanupError('R2_SECRET_ACCESS_KEY manquant.');
  }
  if (!R2_BUCKET_PATTERN.test(bucket ?? '')) {
    throw new StagingCleanupError('R2_BUCKET_NAME invalide.');
  }
  if (typeof key !== 'string' || key.length === 0 || /[\u0000-\u001f\u007f]/.test(key)) {
    throw new StagingCleanupError('Clé R2 invalide.');
  }
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const base = endpointBase ?? `https://${accountId}.eu.r2.cloudflarestorage.com`;
  const url = new URL(`${base}/${bucket}/${encodedKey}`);

  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex('');
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalHeaders = [
    `host:${url.host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    '',
  ].join('\n');
  const canonicalRequest = [
    'DELETE',
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${R2_SIGNING_REGION}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signingKey = hmacSha256(
    hmacSha256(
      hmacSha256(hmacSha256(`AWS4${secretAccessKey}`, dateStamp), R2_SIGNING_REGION),
      's3',
    ),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    url: url.toString(),
    method: 'DELETE',
    headers: {
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    },
  };
}

export async function deleteR2Objects(keys, environment = process.env, fetchImpl = fetch) {
  const accountId = environment?.R2_ACCOUNT_ID;
  const accessKeyId = environment?.R2_ACCESS_KEY_ID;
  const secretAccessKey = environment?.R2_SECRET_ACCESS_KEY;
  const bucket = environment?.R2_BUCKET_NAME;
  if (
    typeof accountId !== 'string' ||
    typeof accessKeyId !== 'string' ||
    typeof secretAccessKey !== 'string' ||
    typeof bucket !== 'string'
  ) {
    throw new StagingCleanupError(
      'Suppression R2 demandée (--apply-r2) sans R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET_NAME.',
    );
  }

  let endpointBase;
  if (isEphemeralTestEnvironment(environment)) {
    const override = environment?.PASSNESS_R2_ENDPOINT_BASE;
    if (typeof override === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/.test(override)) {
      endpointBase = override;
    }
  }

  const results = [];
  let deleted = 0;
  let failed = 0;
  for (const key of keys) {
    try {
      const request = buildR2DeleteRequest({
        accountId,
        accessKeyId,
        secretAccessKey,
        bucket,
        key,
        endpointBase,
      });
      const response = await fetchImpl(request.url, {
        method: request.method,
        headers: request.headers,
      });
      if (response.status === 204 || response.status === 200) {
        results.push({ key, status: 'DELETED', httpStatus: response.status });
        deleted += 1;
      } else if (response.status === 404) {
        results.push({ key, status: 'NOT_FOUND', httpStatus: 404 });
      } else {
        results.push({ key, status: 'ERROR', httpStatus: response.status });
        failed += 1;
      }
    } catch {
      results.push({ key, status: 'ERROR' });
      failed += 1;
    }
  }

  return {
    bucket,
    status: failed === 0 ? 'DELETED' : 'PARTIAL',
    deleted,
    failed,
    results,
  };
}

function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new StagingCleanupError(`Compteur invalide: ${label}.`);
  }
}

function createCleanupPlan(includeTier2) {
  const manifest = STAGING_CLEANUP_MANIFEST;
  const t1 = manifest.tier1;
  const t2 = manifest.tier2;
  return {
    manifest,
    includeTier2,
    ids: {
      users: [...t1.users.map((entry) => entry.id)],
      authUsers: [...t1.authUsers.map((entry) => entry.id)],
      emails: [...new Set([...t1.users, ...t1.authUsers].map((entry) => entry.email))],
      drafts: [...t1.drafts],
      bookings: [...t1.bookings],
      payments: [...t1.payments],
      tier2Items: [...t2.items],
      tier2RetirePlans: [...t2.retirePlans],
      tier2Destinations: [...t2.destinations],
      tier2LyonLocationId: t2.lyonLocationId,
    },
  };
}

const TRIGGER_TABLE_PATTERN = /^[a-z_]+$/;
const TRIGGER_NAME_PATTERN = /^[a-z_]+$/;

async function setCleanupTriggers(tx, action) {
  const verb = action === 'DISABLE' ? 'DISABLE' : action === 'ENABLE' ? 'ENABLE' : null;
  if (!verb) {
    throw new StagingCleanupError(`Action de déclencheur invalide: ${action}.`);
  }
  for (const { table, trigger } of CLEANUP_IMMUTABILITY_TRIGGERS) {
    if (!TRIGGER_TABLE_PATTERN.test(table) || !TRIGGER_NAME_PATTERN.test(trigger)) {
      throw new StagingCleanupError('Manifeste de déclencheurs invalide.');
    }
    await tx.unsafe(`ALTER TABLE "${table}" ${verb} TRIGGER "${trigger}"`);
  }
}

async function assertCleanupTriggersEnabled(tx) {
  for (const { table, trigger } of CLEANUP_IMMUTABILITY_TRIGGERS) {
    const rows = await tx`
      SELECT t.tgenabled::text AS state
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema()
        AND c.relname = ${table}
        AND t.tgname = ${trigger}
        AND NOT t.tgisinternal
    `;
    if (rows.length !== 1 || rows[0].state !== 'O') {
      throw new StagingCleanupError(`Déclencheur ${table}.${trigger} non réactivé avant COMMIT.`);
    }
  }
}

async function executeCleanup(tx, sql, plan) {
  const { manifest, ids, includeTier2 } = plan;
  const aggregateIds = [...ids.drafts, ...ids.bookings, ...ids.payments];
  const textAuthUserIds = [...ids.authUsers];
  const arrayParam = (values) => sql.array(values);

  const preflight = {};
  const assertCheck = (name, observed, expected) => {
    preflight[name] = observed;
    if (observed !== expected) {
      throw new StagingCleanupError(
        `Contrôle préalable échoué: ${name} (attendu ${expected}, observé ${observed}). Aucune écriture effectuée.`,
      );
    }
  };

  const count = async (query) => {
    const rows = await query;
    const value = rows?.[0]?.n;
    return Number(value ?? 0);
  };

  let triggerCount = 0;
  for (const { table, trigger } of CLEANUP_IMMUTABILITY_TRIGGERS) {
    triggerCount += await count(tx`
      SELECT count(*)::int AS n
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema()
        AND c.relname = ${table}
        AND t.tgname = ${trigger}
        AND NOT t.tgisinternal
    `);
  }
  assertCheck(
    'declencheurs_immutabilite_presents',
    triggerCount,
    CLEANUP_IMMUTABILITY_TRIGGERS.length,
  );

  // ── Contrôles préalables Tier 1 (identité des cibles + absence de références externes)
  const ua = (values) => arrayParam(values);
  assertCheck(
    'users_cibles',
    await count(tx`
      SELECT count(*)::int AS n FROM users
      WHERE id = ANY(${ua(ids.users)}::uuid[]) AND email = ANY(${ua(ids.emails)}::text[])
    `),
    manifest.tier1.expected.users,
  );
  assertCheck(
    'auth_users_cibles',
    await count(tx`
      SELECT count(*)::int AS n FROM auth_users
      WHERE id = ANY(${ua(textAuthUserIds)}::text[]) AND email = ANY(${ua(ids.emails)}::text[])
    `),
    manifest.tier1.expected.auth_users,
  );
  assertCheck(
    'bookings_cibles_confirmees',
    await count(tx`
      SELECT count(*)::int AS n FROM bookings
      WHERE id = ANY(${ua(ids.bookings)}::uuid[]) AND status = 'CONFIRMED'
    `),
    manifest.tier1.statuses.bookings.CONFIRMED,
  );
  assertCheck(
    'drafts_cibles_converties',
    await count(tx`
      SELECT count(*)::int AS n FROM booking_drafts
      WHERE id = ANY(${ua(ids.drafts)}::uuid[]) AND status = 'CONVERTED'
    `),
    manifest.tier1.statuses.drafts.CONVERTED,
  );
  assertCheck(
    'drafts_cibles_cancelled',
    await count(tx`
      SELECT count(*)::int AS n FROM booking_drafts
      WHERE id = ANY(${ua(ids.drafts)}::uuid[]) AND status = 'CANCELLED'
    `),
    manifest.tier1.statuses.drafts.CANCELLED,
  );
  assertCheck(
    'payments_cibles_succeeded',
    await count(tx`
      SELECT count(*)::int AS n FROM payments
      WHERE id = ANY(${ua(ids.payments)}::uuid[]) AND status = 'SUCCEEDED'
    `),
    manifest.tier1.statuses.payments.SUCCEEDED,
  );
  assertCheck(
    'payments_cibles_cancelled',
    await count(tx`
      SELECT count(*)::int AS n FROM payments
      WHERE id = ANY(${ua(ids.payments)}::uuid[]) AND status = 'CANCELLED'
    `),
    manifest.tier1.statuses.payments.CANCELLED,
  );

  // Aucune autre ligne du compte synthétique hors manifeste
  assertCheck(
    'drafts_hors_manifeste_du_compte',
    await count(tx`
      SELECT count(*)::int AS n FROM booking_drafts
      WHERE customer_user_id = ANY(${ua(ids.users)}::uuid[])
        AND NOT (id = ANY(${ua(ids.drafts)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'bookings_hors_manifeste_du_compte',
    await count(tx`
      SELECT count(*)::int AS n FROM bookings
      WHERE customer_user_id = ANY(${ua(ids.users)}::uuid[])
        AND NOT (id = ANY(${ua(ids.bookings)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'payments_hors_manifeste_du_compte',
    await count(tx`
      SELECT count(*)::int AS n FROM payments
      WHERE customer_user_id = ANY(${ua(ids.users)}::uuid[])
        AND NOT (id = ANY(${ua(ids.payments)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'bookings_hors_manifeste_sur_drafts_cibles',
    await count(tx`
      SELECT count(*)::int AS n FROM bookings
      WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[])
        AND NOT (id = ANY(${ua(ids.bookings)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'payments_hors_manifeste_sur_drafts_cibles',
    await count(tx`
      SELECT count(*)::int AS n FROM payments
      WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[])
        AND NOT (id = ANY(${ua(ids.payments)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'idempotency_resources_bookings',
    await count(tx`
      SELECT count(*)::int AS n FROM idempotency_records
      WHERE resource_id = ANY(${ua(ids.bookings)}::uuid[])
    `),
    0,
  );
  assertCheck(
    'notifications_sink_hors_manifeste',
    await count(tx`
      SELECT count(*)::int AS n FROM notifications
      WHERE recipient = 'delivered@resend.dev'
        AND NOT (booking_id = ANY(${ua(ids.bookings)}::uuid[]))
    `),
    0,
  );
  assertCheck(
    'blocs_item_lyon_hors_manifeste',
    await count(tx`
      SELECT count(*)::int AS n FROM inventory_blocks
      WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
        AND NOT (source_id = ANY(${ua(aggregateIds)}::uuid[]))
    `),
    0,
  );

  // Tables métier liées (aucune ne doit référencer les cibles hors périmètre)
  const zeroChecks = [
    [
      'refunds_sur_paiements_cibles',
      tx`SELECT count(*)::int AS n FROM refunds WHERE payment_id = ANY(${ua(ids.payments)}::uuid[])`,
    ],
    [
      'booking_amendments_sur_bookings_cibles',
      tx`SELECT count(*)::int AS n FROM booking_amendments WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'booking_cancellations_sur_bookings_cibles',
      tx`SELECT count(*)::int AS n FROM booking_cancellations WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'booking_fulfillment_events_sur_bookings_cibles',
      tx`SELECT count(*)::int AS n FROM booking_fulfillment_events WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'condition_reports_sur_cibles',
      tx`
        SELECT count(*)::int AS n FROM condition_reports
        WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])
           OR inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
      `,
    ],
    [
      'damage_reports_sur_cibles',
      tx`
        SELECT count(*)::int AS n FROM damage_reports
        WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])
           OR inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
      `,
    ],
    [
      'maintenance_cases_sur_item_lyon',
      tx`SELECT count(*)::int AS n FROM maintenance_cases WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])`,
    ],
    [
      'manual_block_series_sur_item_lyon',
      tx`SELECT count(*)::int AS n FROM manual_block_series WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])`,
    ],
    [
      'audit_log_sur_cibles',
      tx`
        SELECT count(*)::int AS n FROM audit_log
        WHERE actor_user_id = ANY(${ua(ids.users)}::uuid[])
           OR target_id = ANY(${ua(aggregateIds)}::uuid[])
      `,
    ],
    [
      'organization_memberships_du_compte',
      tx`SELECT count(*)::int AS n FROM organization_memberships WHERE user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'organization_invitations_du_compte',
      tx`
        SELECT count(*)::int AS n FROM organization_invitations
        WHERE invited_by = ANY(${ua(ids.users)}::uuid[])
           OR revoked_by = ANY(${ua(ids.users)}::uuid[])
           OR accepted_by_user_id = ANY(${ua(ids.users)}::uuid[])
      `,
    ],
    [
      'privacy_requests_du_compte',
      tx`
        SELECT count(*)::int AS n FROM privacy_requests
        WHERE user_id = ANY(${ua(ids.users)}::uuid[])
           OR decision_by_user_id = ANY(${ua(ids.users)}::uuid[])
           OR response_notified_by_user_id = ANY(${ua(ids.users)}::uuid[])
           OR extended_by_user_id = ANY(${ua(ids.users)}::uuid[])
      `,
    ],
    [
      'privacy_probatory_seals_du_compte',
      tx`SELECT count(*)::int AS n FROM privacy_probatory_seals WHERE user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'blocs_crees_par_compte_hors_manifeste',
      tx`
        SELECT count(*)::int AS n FROM inventory_blocks
        WHERE created_by = ANY(${ua(ids.users)}::uuid[])
          AND NOT (source_id = ANY(${ua(aggregateIds)}::uuid[]))
      `,
    ],
    [
      'inventory_movements_du_compte',
      tx`SELECT count(*)::int AS n FROM inventory_movements WHERE created_by = ANY(${ua(ids.users)}::uuid[]) OR inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])`,
    ],
    [
      'maintenance_cases_acteurs_compte',
      tx`
        SELECT count(*)::int AS n FROM maintenance_cases
        WHERE opened_by = ANY(${ua(ids.users)}::uuid[])
           OR started_by = ANY(${ua(ids.users)}::uuid[])
           OR resolved_by = ANY(${ua(ids.users)}::uuid[])
      `,
    ],
    [
      'manual_block_series_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM manual_block_series WHERE created_by = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'booking_cancellations_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM booking_cancellations WHERE cancelled_by_user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'booking_amendments_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM booking_amendments WHERE created_by = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'booking_fulfillment_events_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM booking_fulfillment_events WHERE actor_user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'condition_reports_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM condition_reports WHERE reporter_user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'damage_reports_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM damage_reports WHERE reporter_user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'refunds_acteurs_compte',
      tx`SELECT count(*)::int AS n FROM refunds WHERE settled_off_platform_by = ANY(${ua(ids.users)}::uuid[])`,
    ],
    [
      'amendment_payments_du_compte',
      tx`SELECT count(*)::int AS n FROM amendment_payments WHERE customer_user_id = ANY(${ua(ids.users)}::uuid[])`,
    ],
  ];
  for (const [name, query] of zeroChecks) {
    assertCheck(name, await count(query), 0);
  }

  if (includeTier2) {
    const kept = manifest.tier2.kept;
    const lyonLoc = ids.tier2LyonLocationId;
    const retirePlans = ids.tier2RetirePlans;
    assertCheck(
      'lyon_drafts_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM booking_drafts
        WHERE location_id = ${lyonLoc}::uuid
          AND NOT (id = ANY(${ua(ids.drafts)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'lyon_bookings_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM bookings
        WHERE location_id = ${lyonLoc}::uuid
          AND NOT (id = ANY(${ua(ids.bookings)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'lyon_plans_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM pricing_plans
        WHERE location_id = ${lyonLoc}::uuid
          AND NOT (id = ANY(${ua(retirePlans)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'lyon_items_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM inventory_items
        WHERE current_location_id = ${lyonLoc}::uuid
          AND NOT (id = ANY(${ua(ids.tier2Items)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'plan_lyon_actif_avant_retrait',
      await count(tx`
        SELECT count(*)::int AS n FROM pricing_plans
        WHERE id = ANY(${ua(retirePlans)}::uuid[]) AND lifecycle_state = 'ACTIVE'
      `),
      manifest.tier2.expected.pricing_plans_retired,
    );
    assertCheck(
      'plan_lyon_references_draft_lines_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM booking_draft_lines
        WHERE pricing_plan_id = ANY(${ua(retirePlans)}::uuid[])
          AND NOT (draft_id = ANY(${ua(ids.drafts)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'plan_lyon_references_booking_lines_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM booking_lines
        WHERE pricing_plan_id = ANY(${ua(retirePlans)}::uuid[])
          AND NOT (booking_id = ANY(${ua(ids.bookings)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'item_lyon_booking_items_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM booking_items
        WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
          AND NOT (booking_id = ANY(${ua(ids.bookings)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'item_lyon_allocations_hors_manifeste',
      await count(tx`
        SELECT count(*)::int AS n FROM allocations a
        JOIN inventory_blocks b ON b.id = a.inventory_block_id
        WHERE b.inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
          AND NOT (b.source_id = ANY(${ua(aggregateIds)}::uuid[]))
      `),
      0,
    );
    assertCheck(
      'inventory_movements_lyon',
      await count(tx`
        SELECT count(*)::int AS n FROM inventory_movements
        WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
           OR from_location_id = ${lyonLoc}::uuid
           OR to_location_id = ${lyonLoc}::uuid
      `),
      0,
    );
    assertCheck(
      'manual_block_series_lyon',
      await count(tx`
        SELECT count(*)::int AS n FROM manual_block_series
        WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])
           OR location_id = ${lyonLoc}::uuid
      `),
      0,
    );
    assertCheck(
      'kept_product',
      await count(
        tx`SELECT count(*)::int AS n FROM products WHERE id = ${kept.productId} AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'kept_variant',
      await count(
        tx`SELECT count(*)::int AS n FROM product_variants WHERE id = ${kept.variantId} AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'kept_annecy_item',
      await count(
        tx`SELECT count(*)::int AS n FROM inventory_items WHERE id = ${kept.annecyItemId} AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'kept_annecy_plan',
      await count(tx`SELECT count(*)::int AS n FROM pricing_plans WHERE id = ${kept.annecyPlanId}`),
      1,
    );
    assertCheck(
      'kept_annecy_location',
      await count(
        tx`SELECT count(*)::int AS n FROM locations WHERE id = ${kept.annecyLocationId} AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'kept_annecy_destination',
      await count(
        tx`SELECT count(*)::int AS n FROM destinations WHERE id = ${kept.annecyDestinationId} AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'kept_product_photos',
      await count(tx`
        SELECT count(*)::int AS n FROM product_photos
        WHERE product_id = ${kept.productId} AND file_state = 'AVAILABLE' AND deleted_at IS NULL
      `),
      kept.productPhotos,
    );
    assertCheck(
      'lyon_location_conservee',
      await count(
        tx`SELECT count(*)::int AS n FROM locations WHERE id = ${lyonLoc}::uuid AND deleted_at IS NULL`,
      ),
      1,
    );
    assertCheck(
      'plan_lyon_fenetres_conservees',
      await count(tx`
        SELECT count(*)::int AS n FROM pricing_plan_windows
        WHERE pricing_plan_id = ANY(${ua(retirePlans)}::uuid[])
      `),
      1,
    );
    assertCheck(
      'plan_lyon_traductions_conservees',
      await count(tx`
        SELECT count(*)::int AS n FROM pricing_plan_translations
        WHERE pricing_plan_id = ANY(${ua(retirePlans)}::uuid[])
      `),
      2,
    );
  }

  // ── Définition des tables cibles (compteur total, compteur cible, suppression)
  const t1Expected = manifest.tier1.expected;
  const t2Expected = manifest.tier2.expected;

  const tier1Tables = [
    { table: 'notification_deliveries', expected: t1Expected.notification_deliveries },
    { table: 'outbox_effects', expected: t1Expected.outbox_effects },
    { table: 'documents', expected: t1Expected.documents },
    { table: 'document_render_snapshots', expected: t1Expected.document_render_snapshots },
    { table: 'notifications', expected: t1Expected.notifications },
    { table: 'product_analytics_events', expected: t1Expected.product_analytics_events },
    { table: 'payment_webhook_events', expected: t1Expected.payment_webhook_events },
    { table: 'payment_attempts', expected: t1Expected.payment_attempts },
    { table: 'outbox_events', expected: t1Expected.outbox_events },
    { table: 'booking_items', expected: t1Expected.booking_items },
    { table: 'booking_lines', expected: t1Expected.booking_lines },
    { table: 'bookings', expected: t1Expected.bookings },
    { table: 'allocations', expected: t1Expected.allocations },
    { table: 'inventory_blocks', expected: t1Expected.inventory_blocks },
    { table: 'booking_draft_lines', expected: t1Expected.booking_draft_lines },
    { table: 'payments', expected: t1Expected.payments },
    { table: 'idempotency_records', expected: t1Expected.idempotency_records },
    { table: 'booking_drafts', expected: t1Expected.booking_drafts },
    { table: 'auth_two_factors', expected: t1Expected.auth_two_factors },
    { table: 'auth_sessions', expected: t1Expected.auth_sessions },
    { table: 'auth_accounts', expected: t1Expected.auth_accounts },
    { table: 'users', expected: t1Expected.users },
    { table: 'auth_users', expected: t1Expected.auth_users },
  ];

  const tier2Tables = [
    { table: 'inventory_items', expected: t2Expected.inventory_items },
    { table: 'destination_translations', expected: t2Expected.destination_translations },
    { table: 'destinations', expected: t2Expected.destinations },
  ];

  const activeTierTables = includeTier2 ? [...tier1Tables, ...tier2Tables] : [...tier1Tables];

  // Pour le compteur cible, on exécute la même clause WHERE que la suppression en
  // la liant dans un SELECT : construction explicite par table (pas de SQL libre).
  const targetSelects = {
    notification_deliveries: () =>
      tx`SELECT count(*)::int AS n FROM notification_deliveries WHERE outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    outbox_effects: () =>
      tx`SELECT count(*)::int AS n FROM outbox_effects WHERE outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    documents: () =>
      tx`SELECT count(*)::int AS n FROM documents WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    document_render_snapshots: () =>
      tx`SELECT count(*)::int AS n FROM document_render_snapshots WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    notifications: () =>
      tx`SELECT count(*)::int AS n FROM notifications WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    product_analytics_events: () =>
      tx`SELECT count(*)::int AS n FROM product_analytics_events
        WHERE (event_type = 'BOOKING_CONFIRMED' AND source_id = ANY(${ua(ids.bookings)}::uuid[]))
           OR (event_type = 'BOOKING_ATTEMPTED' AND source_id IN (
             SELECT id FROM idempotency_records
             WHERE operation = 'create_booking_draft' AND resource_id = ANY(${ua(ids.drafts)}::uuid[])
           ))`,
    payment_webhook_events: () =>
      tx`SELECT count(*)::int AS n FROM payment_webhook_events
        WHERE provider_object_id IN (
          SELECT provider_payment_intent_id FROM payment_attempts
          WHERE payment_id = ANY(${ua(ids.payments)}::uuid[]) AND provider_payment_intent_id IS NOT NULL
        )`,
    payment_attempts: () =>
      tx`SELECT count(*)::int AS n FROM payment_attempts WHERE payment_id = ANY(${ua(ids.payments)}::uuid[])`,
    outbox_events: () =>
      tx`SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[])`,
    booking_items: () =>
      tx`SELECT count(*)::int AS n FROM booking_items WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    booking_lines: () =>
      tx`SELECT count(*)::int AS n FROM booking_lines WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    bookings: () =>
      tx`SELECT count(*)::int AS n FROM bookings WHERE id = ANY(${ua(ids.bookings)}::uuid[])`,
    allocations: () =>
      tx`SELECT count(*)::int AS n FROM allocations
        WHERE draft_line_id IN (SELECT id FROM booking_draft_lines WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[]))
           OR inventory_block_id IN (SELECT id FROM inventory_blocks WHERE source_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    inventory_blocks: () =>
      tx`SELECT count(*)::int AS n FROM inventory_blocks WHERE source_id = ANY(${ua(aggregateIds)}::uuid[])`,
    booking_draft_lines: () =>
      tx`SELECT count(*)::int AS n FROM booking_draft_lines WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[])`,
    payments: () =>
      tx`SELECT count(*)::int AS n FROM payments WHERE id = ANY(${ua(ids.payments)}::uuid[])`,
    idempotency_records: () =>
      tx`SELECT count(*)::int AS n FROM idempotency_records WHERE resource_id = ANY(${ua([...ids.drafts, ...ids.payments])}::uuid[])`,
    booking_drafts: () =>
      tx`SELECT count(*)::int AS n FROM booking_drafts WHERE id = ANY(${ua(ids.drafts)}::uuid[])`,
    auth_two_factors: () =>
      tx`SELECT count(*)::int AS n FROM auth_two_factors WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    auth_sessions: () =>
      tx`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    auth_accounts: () =>
      tx`SELECT count(*)::int AS n FROM auth_accounts WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    users: () => tx`SELECT count(*)::int AS n FROM users WHERE id = ANY(${ua(ids.users)}::uuid[])`,
    auth_users: () =>
      tx`SELECT count(*)::int AS n FROM auth_users WHERE id = ANY(${ua(textAuthUserIds)}::text[])`,
    inventory_items: () =>
      tx`SELECT count(*)::int AS n FROM inventory_items WHERE id = ANY(${ua(ids.tier2Items)}::uuid[])`,
    destination_translations: () =>
      tx`SELECT count(*)::int AS n FROM destination_translations WHERE destination_id = ANY(${ua(ids.tier2Destinations)}::uuid[])`,
    destinations: () =>
      tx`SELECT count(*)::int AS n FROM destinations WHERE id = ANY(${ua(ids.tier2Destinations)}::uuid[])`,
  };

  const before = {};
  for (const spec of activeTierTables) {
    const total = Number(
      (await tx.unsafe(`SELECT count(*)::int AS n FROM "${spec.table}"`))?.[0]?.n ?? 0,
    );
    const target = await count(targetSelects[spec.table]());
    before[spec.table] = { total, target, expected: spec.expected };
    if (target !== spec.expected) {
      throw new StagingCleanupError(
        `Écart de compteur pour ${spec.table}: attendu ${spec.expected}, observé ${target}. Aucune écriture effectuée.`,
      );
    }
  }

  // Clés R2 des documents ciblés (documents.storage_key + outbox_effects.storage_key)
  const docKeyRows = await tx`
    SELECT storage_key AS key FROM documents
    WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])
    ORDER BY storage_key
  `;
  const effectKeyRows = await tx`
    SELECT DISTINCT storage_key AS key FROM outbox_effects
    WHERE storage_key IS NOT NULL
      AND outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[]))
    ORDER BY storage_key
  `;
  const documentKeys = docKeyRows.map((row) => String(row.key));
  const effectKeys = effectKeyRows.map((row) => String(row.key));
  if (
    new Set(documentKeys).size !== documentKeys.length ||
    new Set(effectKeys).size !== effectKeys.length
  ) {
    throw new StagingCleanupError('Clés R2 dupliquées dans les documents ciblés.');
  }
  if (
    documentKeys.length !== effectKeys.length ||
    documentKeys.some((key, index) => key !== effectKeys[index])
  ) {
    throw new StagingCleanupError('Clés R2 incohérentes entre documents et effets outbox ciblés.');
  }
  if (documentKeys.length !== manifest.tier1.expected.documents) {
    throw new StagingCleanupError(
      `Nombre de clés R2 inattendu: ${documentKeys.length} (attendu ${manifest.tier1.expected.documents}).`,
    );
  }

  const deletedCounts = {};
  const retiredCounts = { pricing_plans: 0 };
  if (!plan.apply) {
    const remaining = {};
    for (const spec of activeTierTables) {
      remaining[spec.table] = {
        totalBefore: before[spec.table].total,
        plannedDelete: spec.expected,
        totalPredicted: before[spec.table].total - spec.expected,
        targetPredicted: 0,
      };
    }
    return {
      tiers: includeTier2 ? ['tier1', 'tier2'] : ['tier1'],
      manifestVersion: manifest.version,
      cleanupTriggers: CLEANUP_IMMUTABILITY_TRIGGERS.map(
        (entry) => `${entry.table}.${entry.trigger}`,
      ),
      targetIds: {
        users: ids.users,
        authUsers: ids.authUsers,
        drafts: ids.drafts,
        bookings: ids.bookings,
        payments: ids.payments,
        ...(includeTier2
          ? {
              tier2: {
                items: ids.tier2Items,
                retirePlans: ids.tier2RetirePlans,
                destinations: ids.tier2Destinations,
                lyonLocationId: ids.tier2LyonLocationId,
              },
            }
          : {}),
      },
      before,
      plannedDeletes: Object.fromEntries(activeTierTables.map((s) => [s.table, s.expected])),
      plannedRetire: includeTier2
        ? { pricing_plans: manifest.tier2.expected.pricing_plans_retired }
        : {},
      after: remaining,
      deleted: Object.fromEntries(activeTierTables.map((s) => [s.table, 0])),
      retired: retiredCounts,
      preflight: { checks: Object.keys(preflight).length, values: preflight },
      r2Keys: documentKeys,
    };
  }

  // ── Suppressions Tier 1 dans l'ordre FK
  // Les déclencheurs d'immutabilité/append-only sont désactivés uniquement ici
  // (mode --apply), dans la transaction courante, puis réactivés et vérifiés
  // avant le COMMIT. Un échec annule la transaction et restaure leur état.
  await setCleanupTriggers(tx, 'DISABLE');
  const deleteTier1 = [
    [
      'notification_deliveries',
      tx`DELETE FROM notification_deliveries WHERE outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    ],
    [
      'outbox_effects',
      tx`DELETE FROM outbox_effects WHERE outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    ],
    ['documents', tx`DELETE FROM documents WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`],
    [
      'document_render_snapshots',
      tx`DELETE FROM document_render_snapshots WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'notifications',
      tx`DELETE FROM notifications WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'product_analytics_events',
      tx`DELETE FROM product_analytics_events
        WHERE (event_type = 'BOOKING_CONFIRMED' AND source_id = ANY(${ua(ids.bookings)}::uuid[]))
           OR (event_type = 'BOOKING_ATTEMPTED' AND source_id IN (
             SELECT id FROM idempotency_records
             WHERE operation = 'create_booking_draft' AND resource_id = ANY(${ua(ids.drafts)}::uuid[])
           ))`,
    ],
    [
      'payment_webhook_events',
      tx`DELETE FROM payment_webhook_events
        WHERE provider_object_id IN (
          SELECT provider_payment_intent_id FROM payment_attempts
          WHERE payment_id = ANY(${ua(ids.payments)}::uuid[]) AND provider_payment_intent_id IS NOT NULL
        )`,
    ],
    [
      'payment_attempts',
      tx`DELETE FROM payment_attempts WHERE payment_id = ANY(${ua(ids.payments)}::uuid[])`,
    ],
    [
      'outbox_events',
      tx`DELETE FROM outbox_events WHERE aggregate_id = ANY(${ua(aggregateIds)}::uuid[])`,
    ],
    [
      'booking_items',
      tx`DELETE FROM booking_items WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    [
      'booking_lines',
      tx`DELETE FROM booking_lines WHERE booking_id = ANY(${ua(ids.bookings)}::uuid[])`,
    ],
    ['bookings', tx`DELETE FROM bookings WHERE id = ANY(${ua(ids.bookings)}::uuid[])`],
    [
      'allocations',
      tx`DELETE FROM allocations
        WHERE draft_line_id IN (SELECT id FROM booking_draft_lines WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[]))
           OR inventory_block_id IN (SELECT id FROM inventory_blocks WHERE source_id = ANY(${ua(aggregateIds)}::uuid[]))`,
    ],
    [
      'inventory_blocks',
      tx`DELETE FROM inventory_blocks WHERE source_id = ANY(${ua(aggregateIds)}::uuid[])`,
    ],
    [
      'booking_draft_lines',
      tx`DELETE FROM booking_draft_lines WHERE draft_id = ANY(${ua(ids.drafts)}::uuid[])`,
    ],
    ['payments', tx`DELETE FROM payments WHERE id = ANY(${ua(ids.payments)}::uuid[])`],
    [
      'idempotency_records',
      tx`DELETE FROM idempotency_records WHERE resource_id = ANY(${ua([...ids.drafts, ...ids.payments])}::uuid[])`,
    ],
    ['booking_drafts', tx`DELETE FROM booking_drafts WHERE id = ANY(${ua(ids.drafts)}::uuid[])`],
    [
      'auth_two_factors',
      tx`DELETE FROM auth_two_factors WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    ],
    [
      'auth_sessions',
      tx`DELETE FROM auth_sessions WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    ],
    [
      'auth_accounts',
      tx`DELETE FROM auth_accounts WHERE user_id = ANY(${ua(textAuthUserIds)}::text[])`,
    ],
    ['users', tx`DELETE FROM users WHERE id = ANY(${ua(ids.users)}::uuid[])`],
    ['auth_users', tx`DELETE FROM auth_users WHERE id = ANY(${ua(textAuthUserIds)}::text[])`],
  ];

  for (const [table, query] of deleteTier1) {
    const spec = tier1Tables.find((entry) => entry.table === table);
    assertNonNegativeInteger(spec?.expected, `expected.${table}`);
    const result = await query;
    const affected = Number(result.count ?? 0);
    deletedCounts[table] = affected;
    if (affected !== spec.expected) {
      throw new StagingCleanupError(
        `Suppression ${table}: ${affected} ligne(s) affectée(s), attendu ${spec.expected}. Transaction annulée.`,
      );
    }
  }

  if (includeTier2) {
    // Contrainte de schéma (0032) : le plan Lyon est ACTIVE, donc non
    // supprimable et ses enfants (fenêtres, traductions, paliers) sont gelés.
    // Seule transition possible : ACTIVE → RETIRED (terminal, irréversible).
    const retireResult = await tx`
      UPDATE pricing_plans
      SET lifecycle_state = 'RETIRED', updated_at = now()
      WHERE id = ANY(${ua(ids.tier2RetirePlans)}::uuid[])
        AND lifecycle_state = 'ACTIVE'
    `;
    const retiredAffected = Number(retireResult.count ?? 0);
    if (retiredAffected !== manifest.tier2.expected.pricing_plans_retired) {
      throw new StagingCleanupError(
        `Retrait du plan Lyon: ${retiredAffected} ligne(s) mise(s) à RETIRED, attendu ${manifest.tier2.expected.pricing_plans_retired}. Transaction annulée.`,
      );
    }
    retiredCounts.pricing_plans = retiredAffected;

    // Une destination active interdit la suppression de ses traductions FR/EN
    // (déclencheur before_protect_destination_translations) : on la désactive
    // d'abord. Dans tous les cas la destination est supprimée ensuite.
    await tx`
      UPDATE destinations
      SET is_active = false, updated_at = now()
      WHERE id = ANY(${ua(ids.tier2Destinations)}::uuid[]) AND is_active = true
    `;

    const deleteTier2 = [
      [
        'inventory_items',
        tx`DELETE FROM inventory_items WHERE id = ANY(${ua(ids.tier2Items)}::uuid[])`,
      ],
      [
        'destination_translations',
        tx`DELETE FROM destination_translations WHERE destination_id = ANY(${ua(ids.tier2Destinations)}::uuid[])`,
      ],
      [
        'destinations',
        tx`DELETE FROM destinations WHERE id = ANY(${ua(ids.tier2Destinations)}::uuid[])`,
      ],
    ];
    for (const [table, query] of deleteTier2) {
      const spec = tier2Tables.find((entry) => entry.table === table);
      assertNonNegativeInteger(spec?.expected, `expected.${table}`);
      const result = await query;
      const affected = Number(result.count ?? 0);
      deletedCounts[table] = affected;
      if (affected !== spec.expected) {
        throw new StagingCleanupError(
          `Suppression ${table}: ${affected} ligne(s) affectée(s), attendu ${spec.expected}. Transaction annulée.`,
        );
      }
    }
  }

  // Vide les événements de déclencheurs différés (clés étrangères NO ACTION
  // notamment) avant de réactiver les déclencheurs ; échoue si une référence
  // externe subsiste. Les déclencheurs d'agrégats désactivés ci-dessus ne
  // s'exécutent pas.
  await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  await setCleanupTriggers(tx, 'ENABLE');
  await assertCleanupTriggersEnabled(tx);

  // ── Contrôles après suppression (avant commit) : cibles à 0, totaux décrémentés
  const after = {};
  for (const spec of activeTierTables) {
    const total = Number(
      (await tx.unsafe(`SELECT count(*)::int AS n FROM "${spec.table}"`))?.[0]?.n ?? 0,
    );
    const target = await count(targetSelects[spec.table]());
    const predictedTotal = before[spec.table].total - spec.expected;
    after[spec.table] = { total, target, expected: spec.expected };
    if (target !== 0) {
      throw new StagingCleanupError(
        `Contrôle après suppression échoué: ${spec.table} conserve ${target} ligne(s) cible(s).`,
      );
    }
    if (total !== predictedTotal) {
      throw new StagingCleanupError(
        `Contrôle après suppression échoué: ${spec.table} total ${total} ≠ prédit ${predictedTotal}.`,
      );
    }
  }

  const postChecks = {};
  const assertPost = async (name, query, expected = 0) => {
    const observed = await count(query);
    postChecks[name] = observed;
    if (observed !== expected) {
      throw new StagingCleanupError(
        `Contrôle post-nettoyage échoué: ${name} (attendu ${expected}, observé ${observed}).`,
      );
    }
  };
  await assertPost(
    'users_compte_synthetique_restant',
    tx`SELECT count(*)::int AS n FROM users WHERE email = 'delivered@resend.dev' OR id = ANY(${ua(ids.users)}::uuid[])`,
  );
  await assertPost(
    'auth_users_compte_synthetique_restant',
    tx`SELECT count(*)::int AS n FROM auth_users WHERE email = 'delivered@resend.dev' OR id = ANY(${ua(textAuthUserIds)}::text[])`,
  );
  await assertPost(
    'blocs_item_lyon_restants',
    tx`SELECT count(*)::int AS n FROM inventory_blocks WHERE inventory_item_id = ANY(${ua(ids.tier2Items)}::uuid[])`,
    0,
  );
  await assertPost(
    'bookings_lieux_lyon_restants',
    tx`SELECT count(*)::int AS n FROM bookings WHERE location_id = ${ids.tier2LyonLocationId}::uuid`,
    0,
  );
  await assertPost(
    'drafts_lieux_lyon_restants',
    tx`SELECT count(*)::int AS n FROM booking_drafts WHERE location_id = ${ids.tier2LyonLocationId}::uuid`,
    0,
  );
  if (includeTier2) {
    const kept = manifest.tier2.kept;
    await assertPost(
      'kept_product_apres',
      tx`SELECT count(*)::int AS n FROM products WHERE id = ${kept.productId} AND deleted_at IS NULL`,
      1,
    );
    await assertPost(
      'kept_annecy_item_apres',
      tx`SELECT count(*)::int AS n FROM inventory_items WHERE id = ${kept.annecyItemId} AND deleted_at IS NULL`,
      1,
    );
    await assertPost(
      'kept_product_photos_apres',
      tx`
        SELECT count(*)::int AS n FROM product_photos
        WHERE product_id = ${kept.productId} AND file_state = 'AVAILABLE' AND deleted_at IS NULL
      `,
      kept.productPhotos,
    );
    await assertPost(
      'plan_lyon_retire_apres',
      tx`
        SELECT count(*)::int AS n FROM pricing_plans
        WHERE id = ANY(${ua(ids.tier2RetirePlans)}::uuid[]) AND lifecycle_state = 'RETIRED'
      `,
      1,
    );
    await assertPost(
      'lyon_location_conservee_apres',
      tx`SELECT count(*)::int AS n FROM locations WHERE id = ${ids.tier2LyonLocationId}::uuid AND deleted_at IS NULL`,
      1,
    );
    await assertPost(
      'plan_lyon_fenetres_conservees_apres',
      tx`
        SELECT count(*)::int AS n FROM pricing_plan_windows
        WHERE pricing_plan_id = ANY(${ua(ids.tier2RetirePlans)}::uuid[])
      `,
      1,
    );
    await assertPost(
      'plan_lyon_traductions_conservees_apres',
      tx`
        SELECT count(*)::int AS n FROM pricing_plan_translations
        WHERE pricing_plan_id = ANY(${ua(ids.tier2RetirePlans)}::uuid[])
      `,
      2,
    );
  }

  return {
    tiers: includeTier2 ? ['tier1', 'tier2'] : ['tier1'],
    manifestVersion: manifest.version,
    cleanupTriggers: CLEANUP_IMMUTABILITY_TRIGGERS.map(
      (entry) => `${entry.table}.${entry.trigger}`,
    ),
    targetIds: {
      users: ids.users,
      authUsers: ids.authUsers,
      drafts: ids.drafts,
      bookings: ids.bookings,
      payments: ids.payments,
      ...(includeTier2
        ? {
            tier2: {
              items: ids.tier2Items,
              retirePlans: ids.tier2RetirePlans,
              destinations: ids.tier2Destinations,
              lyonLocationId: ids.tier2LyonLocationId,
            },
          }
        : {}),
    },
    before,
    plannedDeletes: Object.fromEntries(activeTierTables.map((s) => [s.table, s.expected])),
    plannedRetire: includeTier2
      ? { pricing_plans: manifest.tier2.expected.pricing_plans_retired }
      : {},
    after,
    deleted: deletedCounts,
    retired: retiredCounts,
    preflight: { checks: Object.keys(preflight).length, values: preflight },
    postChecks,
    r2Keys: documentKeys,
  };
}

function sanitizeErrorMessage(error) {
  const raw = error instanceof Error ? error.message : 'Erreur inconnue.';
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[url-redacted]')
    .replace(/(password|secret|token|authorization)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]');
}

export async function runStagingCleanup({
  argv = process.argv.slice(2),
  environment = process.env,
  fetchImpl = fetch,
} = {}) {
  const args = new Set(argv);
  const allowedFlags = new Set(['--dry-run', '--apply', '--include-tier2', '--apply-r2']);
  for (const arg of args) {
    if (!allowedFlags.has(arg)) {
      throw new StagingCleanupError(`Option inconnue: ${arg}.`);
    }
  }
  const apply = args.has('--apply');
  const includeTier2 = args.has('--include-tier2');
  const applyR2 = args.has('--apply-r2');
  if (apply && args.has('--dry-run')) {
    throw new StagingCleanupError('Choisir --dry-run (défaut) ou --apply, pas les deux.');
  }
  if (applyR2 && !apply) {
    throw new StagingCleanupError(
      '--apply-r2 exige --apply (les clés R2 ne sont supprimées qu’après commit du nettoyage DB).',
    );
  }

  assertStagingCleanupEnvironment(environment);
  validateManifest();
  const databaseUrl = resolveStagingCleanupDatabaseUrl(environment);
  const targetHost = new URL(databaseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const confirmation = apply
    ? assertApplyConfirmation(environment, databaseUrl, { includeTier2 })
    : null;
  const plan = { ...createCleanupPlan(includeTier2), apply };

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 20 });
  try {
    const result = apply
      ? await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended('passness-staging-smoke-cleanup', 0))`;
          return executeCleanup(tx, sql, plan);
        })
      : await sql.begin(async (tx) => {
          await tx`SET TRANSACTION READ ONLY`;
          return executeCleanup(tx, sql, plan);
        });

    let r2 = {
      bucket: typeof environment.R2_BUCKET_NAME === 'string' ? environment.R2_BUCKET_NAME : null,
      keysCount: result.r2Keys.length,
      keys: result.r2Keys,
      status: 'NOT_REQUESTED',
      deleted: 0,
      failed: 0,
      results: [],
    };
    if (apply && applyR2) {
      const deletion = await deleteR2Objects(result.r2Keys, environment, fetchImpl);
      r2 = { ...r2, ...deletion, keys: result.r2Keys };
    }

    return {
      mode: apply ? 'apply' : 'dry_run',
      targetHost,
      checkpoint: confirmation?.checkpoint ?? null,
      ...result,
      r2,
    };
  } finally {
    await sql.end();
  }
}

function isMainModule() {
  return (
    process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])
  );
}

if (isMainModule()) {
  runStagingCleanup()
    .then((summary) => {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      if (summary.r2?.failed > 0) process.exitCode = 2;
    })
    .catch((error) => {
      if (error instanceof StagingCleanupError) {
        process.stderr.write(`${sanitizeErrorMessage(error)}\n`);
      } else {
        process.stderr.write(`Nettoyage staging échoué: ${sanitizeErrorMessage(error)}\n`);
      }
      process.exitCode = 1;
    });
}
