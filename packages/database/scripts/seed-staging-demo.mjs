import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const STAGING_ORGANIZATION_SLUG = 'uttily-demo-rental';
const STAGING_DEMO_PRODUCT_PUBLIC_ID = '871e5685-202c-4a6e-a66a-d9eed17ad923';
const STAGING_DEMO_PRODUCT_NAME = 'Kayak de démonstration';
const STAGING_DEMO_PRODUCT_SLUG = 'kayak-demo-staging';
const STAGING_DEMO_PRODUCT_DESCRIPTION =
  'Kayak de démonstration staging (Lyon Confluence et Annecy Centre).';
const STAGING_DEMO_CATEGORY_SLUG = 'kayak';
const MIN_VALID_PHOTOS = 3;
const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class StagingFixtureError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StagingFixtureError';
  }
}

export function isStagingFixtureEnvironment(environment = process.env) {
  return environment?.PASSNESS_STAGING_FIXTURE === '1' && environment?.NODE_ENV !== 'production';
}

export function assertStagingFixtureEnvironment(environment = process.env) {
  if (!isStagingFixtureEnvironment(environment)) {
    throw new StagingFixtureError(
      'La fixture staging exige PASSNESS_STAGING_FIXTURE=1 et un NODE_ENV non production.',
    );
  }
}

export function resolveStagingFixtureDatabaseUrl(environment = process.env) {
  const databaseUrl = environment?.PASSNESS_STAGING_DATABASE_URL;

  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.length === 0 ||
    databaseUrl.trim() !== databaseUrl
  ) {
    throw new StagingFixtureError(
      'PASSNESS_STAGING_DATABASE_URL doit être renseignée et pointer vers la base Neon staging.',
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new StagingFixtureError(
      'PASSNESS_STAGING_DATABASE_URL doit être une URL PostgreSQL valide.',
    );
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  const normalizedHostname = hostname.replace(/^\[|\]$/g, '');
  if (
    !['postgres:', 'postgresql:'].includes(parsedUrl.protocol) ||
    LOCAL_DATABASE_HOSTS.has(hostname) ||
    LOCAL_DATABASE_HOSTS.has(normalizedHostname)
  ) {
    throw new StagingFixtureError(
      'PASSNESS_STAGING_DATABASE_URL doit pointer vers la base staging distante, pas une base locale.',
    );
  }

  return databaseUrl;
}

async function applyStagingDemoFixture(sql) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('passness-staging-demo-fixture', 0))`;

    const organizations = await tx`
      SELECT "id"
      FROM "organizations"
      WHERE "slug" = ${STAGING_ORGANIZATION_SLUG}
        AND "deleted_at" IS NULL
      LIMIT 1
      FOR UPDATE
    `;
    if (organizations.length !== 1) {
      throw new StagingFixtureError(
        'Organisation de démonstration staging introuvable ou ambiguë.',
      );
    }
    const organizationId = organizations[0].id;

    const categories = await tx`
      SELECT "id"
      FROM "categories"
      WHERE "slug" = ${STAGING_DEMO_CATEGORY_SLUG}
        AND "is_active" = true
      LIMIT 1
    `;
    if (categories.length !== 1) {
      throw new StagingFixtureError(
        'Catégorie commerciale kayak introuvable ou inactive en staging.',
      );
    }
    const categoryId = categories[0].id;

    const products = await tx`
      SELECT "id"
      FROM "products"
      WHERE "organization_id" = ${organizationId}
        AND "public_id" = ${STAGING_DEMO_PRODUCT_PUBLIC_ID}
        AND "deleted_at" IS NULL
      LIMIT 1
      FOR UPDATE
    `;
    if (products.length !== 1) {
      throw new StagingFixtureError('Produit de démonstration staging introuvable ou ambigu.');
    }
    const productId = products[0].id;

    // La fixture ne touche ni publication_status, ni photos, ni prix : le
    // produit doit déjà être publiable (publication réelle via l'interface).
    await tx`
      UPDATE "products"
      SET
        "category_id" = ${categoryId},
        "name" = ${STAGING_DEMO_PRODUCT_NAME},
        "slug" = ${STAGING_DEMO_PRODUCT_SLUG},
        "description" = ${STAGING_DEMO_PRODUCT_DESCRIPTION},
        "updated_at" = now()
      WHERE "id" = ${productId}
    `;

    const details = await tx`
      SELECT
        p."publication_status" AS "publicationStatus",
        c."slug" AS "categorySlug",
        (
          SELECT count(*)::int
          FROM "product_photos" pp
          WHERE pp."product_id" = p."id"
            AND pp."file_state" = 'AVAILABLE'
            AND pp."deleted_at" IS NULL
        ) AS "validPhotos",
        (
          SELECT COALESCE(string_agg(l."slug", ',' ORDER BY l."slug"), '')
          FROM "locations" l
          WHERE l."organization_id" = p."organization_id"
            AND l."deleted_at" IS NULL
            AND l."is_publicly_listed" = true
            AND l."pickup_enabled" = true
        ) AS "locations"
      FROM "products" p
      JOIN "categories" c ON c."id" = p."category_id"
      WHERE p."id" = ${productId}
    `;

    const detail = details[0];
    if (
      !detail ||
      detail.categorySlug !== STAGING_DEMO_CATEGORY_SLUG ||
      detail.publicationStatus !== 'PUBLISHED' ||
      Number(detail.validPhotos) < MIN_VALID_PHOTOS
    ) {
      throw new StagingFixtureError(
        'La fixture staging corrigée ne remplit pas les conditions de publication publique (catégorie kayak, statut PUBLISHED, 3 photos valides).',
      );
    }

    return {
      organizationSlug: STAGING_ORGANIZATION_SLUG,
      productPublicId: STAGING_DEMO_PRODUCT_PUBLIC_ID,
      productName: STAGING_DEMO_PRODUCT_NAME,
      productSlug: STAGING_DEMO_PRODUCT_SLUG,
      categorySlug: detail.categorySlug,
      publicationStatus: detail.publicationStatus,
      validPhotos: Number(detail.validPhotos),
      locations: detail.locations,
    };
  });
}

export async function seedStagingDemoFixture() {
  assertStagingFixtureEnvironment();
  const databaseUrl = resolveStagingFixtureDatabaseUrl();
  const sql = postgres(databaseUrl, { max: 1 });

  try {
    return await applyStagingDemoFixture(sql);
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
  seedStagingDemoFixture()
    .then((summary) => {
      console.log(
        `Staging demo fixture applied: organization=${summary.organizationSlug} product=${summary.productPublicId} name="${summary.productName}" slug=${summary.productSlug} category=${summary.categorySlug} publicationStatus=${summary.publicationStatus} photos=${summary.validPhotos} locations=${summary.locations}`,
      );
    })
    .catch((error) => {
      if (error instanceof StagingFixtureError) {
        console.error(error.message);
      } else {
        console.error('Staging demo fixture failed.');
      }
      process.exitCode = 1;
    });
}
