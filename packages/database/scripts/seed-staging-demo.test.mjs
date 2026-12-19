import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  assertStagingFixtureEnvironment,
  isStagingFixtureEnvironment,
  resolveStagingFixtureDatabaseUrl,
} from './seed-staging-demo.mjs';

const seedSource = readFileSync(new URL('./seed-staging-demo.mjs', import.meta.url), 'utf8');

describe('staging demo fixture guards', () => {
  it('refuse la fixture sans marqueur staging explicite', () => {
    expect(isStagingFixtureEnvironment({ NODE_ENV: 'test' })).toBe(false);
    expect(() => assertStagingFixtureEnvironment({ NODE_ENV: 'test' })).toThrow(
      /PASSNESS_STAGING_FIXTURE=1/,
    );
  });

  it('refuse la fixture en production', () => {
    const environment = { NODE_ENV: 'production', PASSNESS_STAGING_FIXTURE: '1' };
    expect(isStagingFixtureEnvironment(environment)).toBe(false);
    expect(() => assertStagingFixtureEnvironment(environment)).toThrow(/non production/);
  });

  it('autorise uniquement le marqueur explicite hors production', () => {
    const environment = { NODE_ENV: 'test', PASSNESS_STAGING_FIXTURE: '1' };
    expect(isStagingFixtureEnvironment(environment)).toBe(true);
    expect(() => assertStagingFixtureEnvironment(environment)).not.toThrow();
  });

  it('exige une variable dédiée à la base staging distante', () => {
    expect(() => resolveStagingFixtureDatabaseUrl({})).toThrow(/PASSNESS_STAGING_DATABASE_URL/);
    expect(() =>
      resolveStagingFixtureDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: 'postgresql://user:pass@localhost:5432/staging',
      }),
    ).toThrow(/base staging distante/);
    expect(() =>
      resolveStagingFixtureDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/staging',
      }),
    ).toThrow(/base staging distante/);
    expect(() =>
      resolveStagingFixtureDatabaseUrl({
        PASSNESS_STAGING_DATABASE_URL:
          'postgresql://user:pass@ep-staging-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require',
      }),
    ).not.toThrow();
  });

  it('cible la catégorie commerciale kayak sans conversion equipment', () => {
    expect(seedSource).toContain("const STAGING_DEMO_CATEGORY_SLUG = 'kayak'");
    expect(seedSource).not.toContain("'equipment'");
    expect(seedSource).not.toContain('"equipment"');
  });

  it('ne modifie pas la publication ni les photos dans la mise à jour produit', () => {
    const updateStart = seedSource.indexOf('UPDATE "products"');
    const updateEnd = seedSource.indexOf('WHERE "id" = ${productId}', updateStart);
    expect(updateStart).toBeGreaterThan(-1);
    expect(updateEnd).toBeGreaterThan(updateStart);
    const updateStatement = seedSource.slice(updateStart, updateEnd);
    expect(updateStatement).not.toContain('publication_status');
    expect(updateStatement).not.toContain('product_photos');
    expect(seedSource).not.toContain('INSERT INTO "product_photos"');
  });
});
