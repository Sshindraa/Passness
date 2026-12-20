import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  CLEANUP_IMMUTABILITY_TRIGGERS,
  STAGING_CLEANUP_MANIFEST,
  StagingCleanupError,
  assertApplyConfirmation,
  assertStagingCleanupEnvironment,
  buildR2DeleteRequest,
  deleteR2Objects,
  isEphemeralTestTarget,
  isStagingCleanupEnvironment,
  resolveStagingCleanupDatabaseUrl,
  validateManifest,
} from './cleanup-staging-smoke.mjs';

const source = readFileSync(new URL('./cleanup-staging-smoke.mjs', import.meta.url), 'utf8');
const NEON_STAGING_URL =
  'postgresql://user:***@ep-wispy-unit-asjh5kok-pooler.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require';

describe('nettoyage staging — garde-fous d’environnement', () => {
  it('refuse sans marqueur explicite', () => {
    expect(isStagingCleanupEnvironment({ NODE_ENV: 'test' })).toBe(false);
    expect(() => assertStagingCleanupEnvironment({ NODE_ENV: 'test' })).toThrow(
      /PASSNESS_STAGING_CLEANUP=1/,
    );
  });

  it('refuse en production', () => {
    const environment = { NODE_ENV: 'production', PASSNESS_STAGING_CLEANUP: '1' };
    expect(isStagingCleanupEnvironment(environment)).toBe(false);
    expect(() => assertStagingCleanupEnvironment(environment)).toThrow(/production/);
  });

  it('autorise uniquement le marqueur explicite hors production', () => {
    const environment = { NODE_ENV: 'test', PASSNESS_STAGING_CLEANUP: '1' };
    expect(isStagingCleanupEnvironment(environment)).toBe(true);
    expect(() => assertStagingCleanupEnvironment(environment)).not.toThrow();
  });

  it('exige une URL dédiée ciblant Neon staging', () => {
    expect(() => resolveStagingCleanupDatabaseUrl({})).toThrow(/PASSNESS_STAGING_DATABASE_URL/);
    expect(() =>
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: 'postgresql://user:***@localhost:5432/neondb',
      }),
    ).toThrow(/Neon staging/);
    expect(() =>
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: 'postgresql://user:***@db.example.com/neondb',
      }),
    ).toThrow(/neon\.tech/);
    expect(() =>
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: NEON_STAGING_URL,
      }),
    ).not.toThrow();
    expect(
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: NEON_STAGING_URL,
      }),
    ).toBe(NEON_STAGING_URL);
  });

  it('n’autorise le local que pour une base éphémère de test marquée', () => {
    const localUrl = 'postgresql://uttily:***@127.0.0.1:5432/passness_cleanup_ephemeral_abc123';
    const wrongDb = 'postgresql://uttily:***@127.0.0.1:5432/neondb';
    expect(
      isEphemeralTestTarget(localUrl, { NODE_ENV: 'test', PASSNESS_CLEANUP_EPHEMERAL_TEST: '1' }),
    ).toBe(true);
    expect(isEphemeralTestTarget(localUrl, { NODE_ENV: 'test' })).toBe(false);
    expect(
      isEphemeralTestTarget(localUrl, {
        NODE_ENV: 'production',
        PASSNESS_CLEANUP_EPHEMERAL_TEST: '1',
      }),
    ).toBe(false);
    expect(
      isEphemeralTestTarget(wrongDb, { NODE_ENV: 'test', PASSNESS_CLEANUP_EPHEMERAL_TEST: '1' }),
    ).toBe(false);
    expect(() =>
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: localUrl,
        NODE_ENV: 'test',
      }),
    ).toThrow(/Neon staging/);
    expect(
      resolveStagingCleanupDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: localUrl,
        NODE_ENV: 'test',
        PASSNESS_CLEANUP_EPHEMERAL_TEST: '1',
      }),
    ).toBe(localUrl);
  });

  it('exige une confirmation explicite par hôte, un checkpoint et la confirmation Tier 2', () => {
    const base = {
      CONFIRM_STAGING_CLEANUP: 'ep-wispy-unit-asjh5kok-pooler.c-4.eu-central-1.aws.neon.tech',
      STAGING_CLEANUP_CHECKPOINT: 'neon-snapshot:passness-staging-20261219T2100Z',
    };
    expect(() =>
      assertApplyConfirmation(
        { STAGING_CLEANUP_CHECKPOINT: base.STAGING_CLEANUP_CHECKPOINT },
        NEON_STAGING_URL,
      ),
    ).toThrow(/CONFIRM_STAGING_CLEANUP/);
    expect(() =>
      assertApplyConfirmation(
        {
          CONFIRM_STAGING_CLEANUP: 'autre-hote.neon.tech',
          STAGING_CLEANUP_CHECKPOINT: base.STAGING_CLEANUP_CHECKPOINT,
        },
        NEON_STAGING_URL,
      ),
    ).toThrow(/CONFIRM_STAGING_CLEANUP/);
    expect(() =>
      assertApplyConfirmation(
        { CONFIRM_STAGING_CLEANUP: base.CONFIRM_STAGING_CLEANUP },
        NEON_STAGING_URL,
      ),
    ).toThrow(/STAGING_CLEANUP_CHECKPOINT/);
    expect(() =>
      assertApplyConfirmation(
        { ...base, STAGING_CLEANUP_CHECKPOINT: 'contient un espace' },
        NEON_STAGING_URL,
      ),
    ).toThrow(/STAGING_CLEANUP_CHECKPOINT/);
    expect(() => assertApplyConfirmation(base, NEON_STAGING_URL)).not.toThrow();
    expect(() => assertApplyConfirmation(base, NEON_STAGING_URL, { includeTier2: true })).toThrow(
      /CONFIRM_STAGING_CLEANUP_TIER2=1/,
    );
    expect(() =>
      assertApplyConfirmation({ ...base, CONFIRM_STAGING_CLEANUP_TIER2: '1' }, NEON_STAGING_URL, {
        includeTier2: true,
      }),
    ).not.toThrow();
  });
});

describe('nettoyage staging — manifeste de cibles', () => {
  it('est valide et ne contient aucun doublon', () => {
    expect(validateManifest()).toBe(true);
    expect(STAGING_CLEANUP_MANIFEST.version).toBe(2);
    expect(STAGING_CLEANUP_MANIFEST.tier1.users).toHaveLength(1);
    expect(STAGING_CLEANUP_MANIFEST.tier1.authUsers).toHaveLength(1);
    expect(STAGING_CLEANUP_MANIFEST.tier1.drafts).toHaveLength(14);
    expect(STAGING_CLEANUP_MANIFEST.tier1.bookings).toHaveLength(8);
    expect(STAGING_CLEANUP_MANIFEST.tier1.payments).toHaveLength(14);
    expect(STAGING_CLEANUP_MANIFEST.tier2.items).toHaveLength(1);
    expect(STAGING_CLEANUP_MANIFEST.tier2.retirePlans).toHaveLength(1);
    expect(STAGING_CLEANUP_MANIFEST.tier2.destinations).toHaveLength(1);
    expect(STAGING_CLEANUP_MANIFEST.tier2.lyonLocationId).toBe(
      '80fdb04a-4ff8-46ca-baef-d076934adc66',
    );
  });

  it('refuse un doublon ou une cible conservée qui recoupe une suppression', () => {
    const duplicated = structuredClone(STAGING_CLEANUP_MANIFEST);
    duplicated.tier1.drafts.push(duplicated.tier1.drafts[0]);
    expect(() => validateManifest(duplicated)).toThrow(/doublon/);

    const collision = structuredClone(STAGING_CLEANUP_MANIFEST);
    collision.tier2.kept.annecyPlanId = collision.tier2.retirePlans[0];
    expect(() => validateManifest(collision)).toThrow(/recoupe/);
  });

  it('décrit des compteurs attendus stricts (aucun zéro implicite)', () => {
    const expected = STAGING_CLEANUP_MANIFEST.tier1.expected;
    for (const [table, value] of Object.entries(expected)) {
      expect(Number.isInteger(value), table).toBe(true);
      expect(value, table).toBeGreaterThanOrEqual(0);
    }
    expect(expected.auth_two_factors).toBe(0);
    expect(expected.documents).toBe(24);
    expect(expected.notifications).toBe(25);
    expect(expected.inventory_blocks).toBe(22);
    expect(expected.payment_webhook_events).toBe(14);
    expect(
      Object.values(STAGING_CLEANUP_MANIFEST.tier1.statuses.drafts).reduce((a, b) => a + b, 0),
    ).toBe(14);
    expect(STAGING_CLEANUP_MANIFEST.tier1.statuses.drafts).toEqual({
      CONVERTED: 8,
      CANCELLED: 6,
    });
    expect(STAGING_CLEANUP_MANIFEST.tier1.statuses.payments).toEqual({
      SUCCEEDED: 8,
      CANCELLED: 6,
    });
  });

  it('le script ne contient ni truncate, ni suppression de produit/location hors Tier 2', () => {
    expect(source).not.toMatch(/\bTRUNCATE\b/i);
    expect(source).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(source).toContain('DELETE FROM users WHERE id = ANY');
    expect(source).not.toContain('DELETE FROM products');
    expect(source).not.toContain('DELETE FROM product_photos');
  });

  it('désactive et réactive explicitement les déclencheurs d’immutabilité en mode apply', () => {
    expect(CLEANUP_IMMUTABILITY_TRIGGERS).toHaveLength(10);
    expect(CLEANUP_IMMUTABILITY_TRIGGERS.map((entry) => `${entry.table}.${entry.trigger}`)).toEqual(
      [
        'bookings.before_check_booking_financial_immutability',
        'booking_lines.before_check_booking_line_immutability',
        'booking_lines.after_validate_flexible_booking_aggregates_line',
        'booking_draft_lines.before_check_draft_line_immutability',
        'booking_draft_lines.after_validate_flexible_draft_aggregates_line',
        'booking_drafts.before_check_draft_financial_immutability',
        'documents.no_delete_documents',
        'document_render_snapshots.no_delete_document_render_snapshots',
        'product_analytics_events.guard_product_analytics_event_deletion',
        'product_analytics_events.guard_product_analytics_event_deletion_requires_aggregate',
      ],
    );
    expect(source).toContain("await setCleanupTriggers(tx, 'DISABLE')");
    expect(source).toContain("await setCleanupTriggers(tx, 'ENABLE')");
    expect(source).toContain('await assertCleanupTriggersEnabled(tx)');
    expect(source).toContain('SET CONSTRAINTS ALL IMMEDIATE');
  });
});

describe('nettoyage staging — requêtes R2 signées', () => {
  const baseRequest = {
    accountId: 'account123456',
    accessKeyId: 'AKIDTEST',
    secretAccessKey: 'secret-value-never-printed',
    bucket: 'uttily-staging-documents',
    key: '7884055f-10dd-4524-82e6-eb09a9368bce',
    now: new Date('2026-12-19T21:00:00Z'),
  };

  it('construit une requête DELETE SigV4 déterministe sans exposer le secret', () => {
    const first = buildR2DeleteRequest(baseRequest);
    const second = buildR2DeleteRequest(baseRequest);
    expect(first.method).toBe('DELETE');
    expect(first.url).toBe(
      'https://account123456.eu.r2.cloudflarestorage.com/uttily-staging-documents/7884055f-10dd-4524-82e6-eb09a9368bce',
    );
    expect(first.headers['x-amz-date']).toBe('20261219T210000Z');
    expect(first.headers['x-amz-content-sha256']).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(first.headers.authorization).toBe(second.headers.authorization);
    expect(first.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/20261219\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(JSON.stringify(first)).not.toContain('secret-value-never-printed');

    const other = buildR2DeleteRequest({ ...baseRequest, secretAccessKey: 'autre-secret' });
    expect(other.headers.authorization).not.toBe(first.headers.authorization);
  });

  it('encode les segments de clé et refuse les entrées invalides', () => {
    const nested = buildR2DeleteRequest({
      ...baseRequest,
      key: 'product-photos/3d16cbd6/e014e364/photo 1.jpg',
    });
    expect(nested.url).toBe(
      'https://account123456.eu.r2.cloudflarestorage.com/uttily-staging-documents/product-photos/3d16cbd6/e014e364/photo%201.jpg',
    );
    expect(() => buildR2DeleteRequest({ ...baseRequest, bucket: 'BAD BUCKET' })).toThrow(
      StagingCleanupError,
    );
    expect(() => buildR2DeleteRequest({ ...baseRequest, accountId: 'bad' })).toThrow(
      StagingCleanupError,
    );
    expect(() => buildR2DeleteRequest({ ...baseRequest, key: '' })).toThrow(StagingCleanupError);
  });

  it('supprime via fetch et distingue DELETED / NOT_FOUND / ERROR sans fuite', async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/missing')) return { status: 404 };
      if (url.endsWith('/boom')) return { status: 500 };
      return { status: 204 };
    };
    const result = await deleteR2Objects(
      ['ok-key', 'missing', 'boom'],
      {
        R2_ACCOUNT_ID: 'account123456',
        R2_ACCESS_KEY_ID: 'AKIDTEST',
        R2_SECRET_ACCESS_KEY: 'secret-value-never-printed',
        R2_BUCKET_NAME: 'uttily-staging-documents',
      },
      fetchImpl,
    );
    expect(calls).toHaveLength(3);
    expect(calls[0].options.method).toBe('DELETE');
    expect(calls[0].options.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(result.status).toBe('PARTIAL');
    expect(result.deleted).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results.map((entry) => entry.status)).toEqual(['DELETED', 'NOT_FOUND', 'ERROR']);
    expect(JSON.stringify(result)).not.toContain('secret-value-never-printed');

    await expect(deleteR2Objects(['ok-key'], {}, fetchImpl)).rejects.toThrow(/R2_ACCOUNT_ID/);
  });

  it('n’accepte un endpoint R2 surchargé qu’en mode test éphémère', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push(url);
      return { status: 204 };
    };
    const baseEnv = {
      R2_ACCOUNT_ID: 'account123456',
      R2_ACCESS_KEY_ID: 'AKIDTEST',
      R2_SECRET_ACCESS_KEY: 'secret',
      R2_BUCKET_NAME: 'uttily-staging-documents',
      PASSNESS_R2_ENDPOINT_BASE: 'http://127.0.0.1:9999',
    };
    await deleteR2Objects(['k'], baseEnv, fetchImpl);
    expect(seen[0]).toMatch(/^https:\/\/account123456\.eu\.r2\.cloudflarestorage\.com\//);

    await deleteR2Objects(
      ['k'],
      { ...baseEnv, NODE_ENV: 'test', PASSNESS_CLEANUP_EPHEMERAL_TEST: '1' },
      fetchImpl,
    );
    expect(seen[1]).toBe('http://127.0.0.1:9999/uttily-staging-documents/k');

    await deleteR2Objects(
      ['k'],
      {
        ...baseEnv,
        NODE_ENV: 'test',
        PASSNESS_CLEANUP_EPHEMERAL_TEST: '1',
        PASSNESS_R2_ENDPOINT_BASE: 'https://evil.example',
      },
      fetchImpl,
    );
    expect(seen[2]).toMatch(/^https:\/\/account123456\.eu\.r2\.cloudflarestorage\.com\//);
  });
});
