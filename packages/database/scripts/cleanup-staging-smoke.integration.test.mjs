import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';

import { runMigrations } from '../src/migrate';
import { STAGING_CLEANUP_MANIFEST } from './cleanup-staging-smoke.mjs';

const execFileAsync = promisify(execFile);
const sourceUrl = process.env.DATABASE_URL;
const ci = process.env.CI === '1' || process.env.CI === 'true';
// En CI les tests PostgreSQL tournent toujours ; en local ils sont skippés
// sans DATABASE_URL ou avec SKIP_INTEGRATION_TESTS=1 (comme migrate.test.ts).
const skip = !ci && (!sourceUrl || process.env.SKIP_INTEGRATION_TESTS === '1');

const dbName = `passness_cleanup_ephemeral_${Date.now().toString(36)}_${process.pid.toString(36)}`;
const scriptPath = fileURLToPath(new URL('./cleanup-staging-smoke.mjs', import.meta.url));
const manifest = STAGING_CLEANUP_MANIFEST;
const t1 = manifest.tier1;
const t2 = manifest.tier2;

const ORG = '3d16cbd6-e776-43e6-b83c-11071fca1200';
const KAYAK_CATEGORY = 'e50a5bb8-9a3a-4705-aec6-e40b6535773c';
const ANNECY_LOCATION = t2.kept.annecyLocationId;
const LYON_LOCATION = t2.lyonLocationId;
const ANNECY_DESTINATION = t2.kept.annecyDestinationId;
const LYON_DESTINATION = t2.destinations[0];
const PRODUCT = t2.kept.productId;
const VARIANT = t2.kept.variantId;
const ANNECY_ITEM = t2.kept.annecyItemId;
const LYON_ITEM = t2.items[0];
const ANNECY_PLAN = t2.kept.annecyPlanId;
const LYON_PLAN = t2.retirePlans[0];

// Association stable entre les 14 brouillons et les 14 paiements (8 convertis,
// 6 annulés par le scheduler). Les bookings existent pour les index 0,2,3,4,5,11,12,13.
const BOOKING_BY_DRAFT_INDEX = new Map([
  [0, t1.bookings[0]],
  [2, t1.bookings[1]],
  [3, t1.bookings[2]],
  [4, t1.bookings[3]],
  [5, t1.bookings[4]],
  [11, t1.bookings[5]],
  [12, t1.bookings[6]],
  [13, t1.bookings[7]],
]);

function dbUrlFor(name) {
  const url = new URL(sourceUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

// L'hôte de confirmation dépend de DATABASE_URL (localhost en CI, 127.0.0.1
// en local selon la configuration) : ne pas le coder en dur.
function hostFor(databaseUrl) {
  return new URL(databaseUrl).hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

async function insertStagingFixture(sql) {
  const tx = sql;
  const json = (value) => sql.json(value);
  const targetUser = t1.users[0];
  const targetAuthUser = t1.authUsers[0];
  const keepUser = randomUUID();
  const keepDraft = randomUUID();
  const createDraftIdempotencyIds = [];

  await tx`INSERT INTO "users" ("id", "email", "display_name", "locale", "oidc_subject", "oidc_provider") VALUES
    (${targetUser.id}, ${targetUser.email}, 'Staging E2E 2026-12-19', 'fr', ${targetAuthUser.id}, 'better-auth'),
    (${keepUser}, 'keep@example.test', 'Keep User', 'fr', NULL, NULL)`;
  await tx`INSERT INTO "auth_users" ("id", "name", "email") VALUES (${targetAuthUser.id}, 'Staging E2E 2026-12-19', ${targetAuthUser.email})`;
  await tx`INSERT INTO "auth_accounts" ("id", "account_id", "provider_id", "user_id") VALUES ('acc-target', ${targetAuthUser.id}, 'credential', ${targetAuthUser.id})`;
  await tx`INSERT INTO "auth_sessions" ("id", "expires_at", "token", "user_id") VALUES ('sess-target', now() + interval '30 days', 'token-target-staging', ${targetAuthUser.id})`;

  await tx`INSERT INTO "organizations" ("id", "legal_name", "slug") VALUES (${ORG}, 'Uttily Demo Rental', 'uttily-demo-rental')`;
  let [kayakCategory] = await tx`SELECT "id" FROM "categories" WHERE "slug" = 'kayak' LIMIT 1`;
  if (!kayakCategory) {
    [kayakCategory] =
      await tx`INSERT INTO "categories" ("id", "slug", "name") VALUES (${KAYAK_CATEGORY}, 'kayak', 'Kayak') RETURNING "id"`;
  }
  await tx`INSERT INTO "countries" ("country_code", "is_active", "default_currency", "default_locale") VALUES ('FR', true, 'EUR', 'fr') ON CONFLICT ("country_code") DO NOTHING`;

  await tx`INSERT INTO "locations" (
      "id", "public_id", "organization_id", "name", "slug", "time_zone", "address_line1", "city", "postal_code",
      "country_code", "geo_point", "pickup_enabled", "is_publicly_listed", "operating_currency"
    ) VALUES
    (${ANNECY_LOCATION}, '7a936bfb-8e89-4e32-a6af-b0564a95e2dc', ${ORG}, 'Uttily Annecy Centre', 'annecy-centre', 'Europe/Paris', '1 quai Annecy', 'Annecy', '74000', 'FR', ST_SetSRID(ST_MakePoint(6.13, 45.90), 4326), true, true, 'EUR'),
    (${LYON_LOCATION}, 'cb6530a3-839d-4989-98e4-cce100ce951b', ${ORG}, 'Passness Lyon Confluence', 'lyon-confluence', 'Europe/Paris', '2 quai Lyon', 'Lyon', '69002', 'FR', ST_SetSRID(ST_MakePoint(4.81, 45.74), 4326), true, true, 'EUR')`;

  for (let weekday = 0; weekday < 7; weekday += 1) {
    await tx`INSERT INTO "location_opening_hours" ("id", "location_id", "weekday", "open_time", "close_time") VALUES (${randomUUID()}, ${LYON_LOCATION}, ${weekday}, '08:00', '20:00')`;
  }
  await tx`INSERT INTO "location_opening_hours" ("id", "location_id", "weekday", "open_time", "close_time") VALUES (${randomUUID()}, ${ANNECY_LOCATION}, 0, '08:00', '20:00')`;

  await tx`INSERT INTO "destinations" (
      "id", "public_id", "slug", "country_code", "place_type", "center",
      "bbox_south", "bbox_west", "bbox_north", "bbox_east", "is_active"
    ) VALUES
    (${ANNECY_DESTINATION}, '00b95a61-a457-4585-a3a5-e5dc4258d9e7', 'uttily-demo-annecy', 'FR', 'CITY', ST_SetSRID(ST_MakePoint(6.13, 45.90), 4326), 45.8, 6.0, 46.0, 6.2, false),
    (${LYON_DESTINATION}, 'e25dc3a4-3521-42b5-ba2c-7978ab24e4dd', 'lyon', 'FR', 'CITY', ST_SetSRID(ST_MakePoint(4.81, 45.74), 4326), 45.7, 4.7, 45.8, 4.9, false)`;
  await tx`INSERT INTO "destination_translations" ("id", "destination_id", "locale", "label") VALUES
    (${randomUUID()}, ${ANNECY_DESTINATION}, 'fr', 'Annecy'),
    (${randomUUID()}, ${ANNECY_DESTINATION}, 'en', 'Annecy'),
    (${randomUUID()}, ${LYON_DESTINATION}, 'fr', 'Lyon'),
    (${randomUUID()}, ${LYON_DESTINATION}, 'en', 'Lyon')`;
  await tx`UPDATE "destinations" SET "is_active" = true WHERE "id" IN (${ANNECY_DESTINATION}, ${LYON_DESTINATION})`;

  await tx`INSERT INTO "products" ("id", "public_id", "organization_id", "category_id", "name", "slug", "description", "publication_status") VALUES (
    ${PRODUCT}, '871e5685-202c-4a6e-a66a-d9eed17ad923', ${ORG}, ${kayakCategory.id},
    'Kayak de démonstration', 'kayak-demo-staging', 'Fixture staging', 'PUBLISHED'
  )`;
  await tx`INSERT INTO "product_variants" ("id", "public_id", "product_id", "name", "sku_suffix", "daily_price_amount_minor", "currency") VALUES (
    ${VARIANT}, ${randomUUID()}, ${PRODUCT}, 'Standard', '', 8500, 'EUR'
  )`;
  for (let index = 0; index < 4; index += 1) {
    await tx`INSERT INTO "product_photos" (
        "id", "public_id", "organization_id", "product_id", "storage_key", "content_type", "byte_size",
        "width_px", "height_px", "checksum_sha256", "sort_order", "file_state"
      ) VALUES (
        ${randomUUID()}, ${randomUUID()}, ${ORG}, ${PRODUCT}, ${`product-photos/test-${index}.jpg`}, 'image/jpeg', 1000,
        1000, 800, ${String(index).repeat(64)}, ${index}, 'AVAILABLE'
      )`;
  }

  await tx`INSERT INTO "pricing_plans" (
      "id", "organization_id", "product_variant_id", "location_id", "plan_type", "currency",
      "price_amount_minor", "version", "lifecycle_state"
    ) VALUES
    (${ANNECY_PLAN}, ${ORG}, ${VARIANT}, ${ANNECY_LOCATION}, 'DAILY', 'EUR', 8500, 1, 'DRAFT'),
    (${LYON_PLAN}, ${ORG}, ${VARIANT}, ${LYON_LOCATION}, 'DAILY', 'EUR', 8500, 1, 'DRAFT')`;
  await tx`INSERT INTO "pricing_plan_windows" ("id", "pricing_plan_id", "location_id", "weekday_mask", "start_time", "end_time") VALUES
    (${randomUUID()}, ${ANNECY_PLAN}, ${ANNECY_LOCATION}, 127, '08:00', '20:00'),
    (${randomUUID()}, ${LYON_PLAN}, ${LYON_LOCATION}, 127, '08:00', '20:00')`;
  for (const planId of [ANNECY_PLAN, LYON_PLAN]) {
    await tx`INSERT INTO "pricing_plan_translations" ("id", "pricing_plan_id", "locale", "public_label") VALUES
      (${randomUUID()}, ${planId}, 'fr', 'Tarif journalier'),
      (${randomUUID()}, ${planId}, 'en', 'Daily rate')`;
  }
  await tx`UPDATE "pricing_plans" SET "lifecycle_state" = 'ACTIVE' WHERE "id" IN (${ANNECY_PLAN}, ${LYON_PLAN})`;

  await tx`INSERT INTO "inventory_items" ("id", "organization_id", "product_variant_id", "internal_sku", "condition", "status", "current_location_id") VALUES
    (${ANNECY_ITEM}, ${ORG}, ${VARIANT}, 'DEMO-KAYAK-001', 'GOOD', 'ACTIVE', ${ANNECY_LOCATION}),
    (${LYON_ITEM}, ${ORG}, ${VARIANT}, 'LYON-E2E-001', 'GOOD', 'ACTIVE', ${LYON_LOCATION})`;

  const paymentByDraft = new Map();
  const notificationRows = [];
  const idemRows = [];

  const insertDraftChain = async ({
    draftId,
    customerId,
    locationId,
    status,
    paymentStatus,
    succeeded,
    withLine = true,
    offsetDays = 400,
  }) => {
    await tx`INSERT INTO "booking_drafts" (
        "id", "organization_id", "location_id", "customer_user_id", "status",
        "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
        "timezone", "prep_buffer_minutes", "cleanup_buffer_minutes",
        "subtotal_amount_minor", "mandatory_fees_amount_minor", "total_amount_minor",
        "billable_unit_count", "cancellation_policy_snapshot", "expires_at"
      ) VALUES (
        ${draftId}, ${ORG}, ${locationId}, ${customerId}, 'HELD',
        now() + (${offsetDays}::int * interval '1 day'), now() + ((${offsetDays + 2}::int) * interval '1 day'),
        now() + (${offsetDays}::int * interval '1 day') - interval '30 minutes', now() + ((${offsetDays + 2}::int) * interval '1 day') + interval '30 minutes',
        'Europe/Paris', 30, 30, 17000, 0, 17000, 2, ${json({ code: 'FLEXIBLE' })}, now() + interval '1 hour'
      )`;
    let draftLineId = null;
    if (withLine) {
      draftLineId = randomUUID();
      await tx`INSERT INTO "booking_draft_lines" (
          "id", "draft_id", "variant_id", "quantity", "unit_price_amount_minor", "billable_unit_count",
          "line_total_amount_minor", "variant_snapshot"
        ) VALUES (
          ${draftLineId}, ${draftId}, ${VARIANT}, 1, 8500, 2, 17000, ${json({ name: 'Kayak de démonstration', variantName: 'Standard' })}
        )`;
    }
    const holdBlockId = randomUUID();
    await tx`INSERT INTO "inventory_blocks" (
        "id", "organization_id", "inventory_item_id", "type", "status",
        "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
        "expires_at", "source_id", "created_by"
      ) VALUES (
        ${holdBlockId}, ${ORG}, ${LYON_ITEM}, 'HOLD', 'ACTIVE',
        now() + (${offsetDays}::int * interval '1 day'), now() + ((${offsetDays + 2}::int) * interval '1 day'),
        now() + (${offsetDays}::int * interval '1 day') - interval '30 minutes', now() + ((${offsetDays + 2}::int) * interval '1 day') + interval '30 minutes',
        now() + interval '1 hour', ${draftId}, ${customerId}
      )`;
    if (draftLineId) {
      await tx`INSERT INTO "allocations" ("id", "draft_line_id", "inventory_block_id", "status")
        VALUES (${randomUUID()}, ${draftLineId}, ${holdBlockId}, 'ALLOCATED')`;
      // Le déclencheur d'allocation exige un brouillon HELD ; la transition
      // vers CONVERTED / PAYMENT_PROCESSING intervient après l'allocation.
      const draftUpdate =
        await tx`UPDATE "booking_drafts" SET "status" = ${status}, "updated_at" = now() WHERE "id" = ${draftId} AND "status" = 'HELD'`;
      expect(Number(draftUpdate.count), 'transition du brouillon').toBe(1);
      if (status === 'CONVERTED') {
        await tx`UPDATE "allocations" SET "status" = 'CONVERTED' WHERE "inventory_block_id" = ${holdBlockId}`;
        await tx`UPDATE "inventory_blocks" SET "status" = 'CONVERTED' WHERE "id" = ${holdBlockId}`;
      } else {
        await tx`UPDATE "allocations" SET "status" = 'RELEASED' WHERE "inventory_block_id" = ${holdBlockId}`;
        await tx`UPDATE "inventory_blocks" SET "status" = 'RELEASED' WHERE "id" = ${holdBlockId}`;
      }
    }
    const paymentId = paymentByDraft.get(draftId);
    if (paymentId) {
      await tx`INSERT INTO "payments" (
          "id", "organization_id", "draft_id", "customer_user_id", "status", "amount_minor",
          "tax_status", "tax_amount_minor", "commission_amount_minor",
          "financial_terms_version", "legal_terms_version", "terms_acceptance_snapshot",
          "connected_account_id", "settlement_merchant_mode", "environment", "processing_deadline_at", "succeeded_at", "cancelled_at"
        ) VALUES (
          ${paymentId}, ${ORG}, ${draftId}, ${customerId}, ${paymentStatus}, 18190,
          'NOT_APPLICABLE', 0, 300,
          'v1', 'v1', ${json({ termsVersion: 'v1', source: 'staging-cleanup-test' })},
          'acct_test_staging', 'PLATFORM', 'TEST',
          now() + interval '30 minutes', ${succeeded ? new Date() : null}, ${succeeded ? null : new Date()}
        )`;
      await tx`INSERT INTO "payment_attempts" (
          "id", "organization_id", "payment_id", "attempt_number", "status",
          "provider_payment_intent_id", "provider_idempotency_key", "provider_status"
        ) VALUES (
          ${randomUUID()}, ${ORG}, ${paymentId}, 1, ${paymentStatus},
          ${`pi_test_${paymentId.slice(0, 8)}`}, ${`idem_${paymentId}`}, ${succeeded ? 'succeeded' : 'canceled'}
        )`;
    }
    return { draftLineId, holdBlockId, offsetDays };
  };

  for (let index = 0; index < t1.drafts.length; index += 1) {
    const draftId = t1.drafts[index];
    const paymentId = t1.payments[index];
    const bookingId = BOOKING_BY_DRAFT_INDEX.get(index) ?? null;
    const converted = bookingId !== null;
    paymentByDraft.set(draftId, paymentId);

    const chain = await insertDraftChain({
      draftId,
      customerId: targetUser.id,
      locationId: LYON_LOCATION,
      status: converted ? 'CONVERTED' : 'CANCELLED',
      paymentStatus: converted ? 'SUCCEEDED' : 'CANCELLED',
      succeeded: converted,
      offsetDays: 400 + index * 10,
    });

    idemRows.push({
      id: randomUUID(),
      operation: 'create_booking_draft',
      resourceId: draftId,
      customerId: targetUser.id,
    });
    idemRows.push({
      id: randomUUID(),
      operation: 'initiate_payment',
      resourceId: paymentId,
      customerId: targetUser.id,
    });

    const providerIntent = `pi_test_${paymentId.slice(0, 8)}`;
    await tx`INSERT INTO "payment_webhook_events" (
        "id", "organization_id", "environment", "provider_event_id", "provider_event_created_at",
        "event_type", "provider_object_id", "api_version", "payload_sha256", "normalized_payload",
        "status", "processed_at"
      ) VALUES (
        ${randomUUID()}, ${ORG}, 'TEST', ${`evt_test_${paymentId.slice(0, 8)}`}, 1797714000,
        ${converted ? 'payment_intent.succeeded' : 'payment_intent.canceled'}, ${providerIntent},
        '2025-01-27.acacia', ${'b'.repeat(64)},
        ${json({ type: converted ? 'payment_intent.succeeded' : 'payment_intent.canceled', paymentId })}, 'PROCESSED', now()
      )`;

    if (!converted) {
      // Une deuxième clé d'idempotence de paiement par résidu annulé.
      idemRows.push({
        id: randomUUID(),
        operation: 'initiate_payment',
        resourceId: paymentId,
        customerId: targetUser.id,
      });
      continue;
    }

    const bookingLineId = randomUUID();
    const bookingBlockId = randomUUID();
    const bookingItemId = randomUUID();
    await tx`INSERT INTO "bookings" (
        "id", "organization_id", "location_id", "customer_user_id", "draft_id", "payment_id", "status",
        "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
        "timezone", "prep_buffer_minutes", "cleanup_buffer_minutes",
        "subtotal_amount_minor", "mandatory_fees_amount_minor", "total_amount_minor",
        "tax_status", "tax_amount_minor", "commission_amount_minor",
        "billable_unit_count", "cancellation_policy_snapshot", "terms_acceptance_snapshot", "confirmed_at"
      ) VALUES (
        ${bookingId}, ${ORG}, ${LYON_LOCATION}, ${targetUser.id}, ${draftId}, ${paymentId}, 'CONFIRMED',
        now() + (${chain.offsetDays}::int * interval '1 day'), now() + ((${chain.offsetDays + 2}::int) * interval '1 day'),
        now() + (${chain.offsetDays}::int * interval '1 day') - interval '30 minutes', now() + ((${chain.offsetDays + 2}::int) * interval '1 day') + interval '30 minutes',
        'Europe/Paris', 30, 30, 17000, 0, 17000,
        'NOT_APPLICABLE', 0, 300,
        2, ${json({ code: 'FLEXIBLE' })}, ${json({ termsVersion: 'v1' })}, now()
      )`;
    await tx`INSERT INTO "booking_lines" (
        "id", "booking_id", "variant_id", "quantity", "unit_price_amount_minor", "billable_unit_count",
        "line_total_amount_minor", "variant_snapshot"
      ) VALUES (
        ${bookingLineId}, ${bookingId}, ${VARIANT}, 1, 8500, 2, 17000,
        ${json({ name: 'Kayak de démonstration', variantName: 'Standard' })}
      )`;
    await tx`INSERT INTO "inventory_blocks" (
        "id", "organization_id", "inventory_item_id", "type", "status",
        "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
        "source_id", "created_by"
      ) VALUES (
        ${bookingBlockId}, ${ORG}, ${LYON_ITEM}, 'BOOKING', 'ACTIVE',
        now() + (${chain.offsetDays}::int * interval '1 day'), now() + ((${chain.offsetDays + 2}::int) * interval '1 day'),
        now() + (${chain.offsetDays}::int * interval '1 day') - interval '30 minutes', now() + ((${chain.offsetDays + 2}::int) * interval '1 day') + interval '30 minutes',
        ${bookingId}, ${targetUser.id}
      )`;
    await tx`INSERT INTO "booking_items" (
        "id", "booking_id", "booking_line_id", "inventory_item_id", "source_hold_block_id", "booking_block_id"
      ) VALUES (${bookingItemId}, ${bookingId}, ${bookingLineId}, ${LYON_ITEM}, ${chain.holdBlockId}, ${bookingBlockId})`;

    const outboxId = randomUUID();
    const snapshotId = randomUUID();
    await tx`INSERT INTO "outbox_events" (
        "id", "organization_id", "aggregate_type", "aggregate_id", "event_type", "event_version",
        "payload", "status", "attempt_count", "available_at", "processed_at", "idempotency_key"
      ) VALUES (
        ${outboxId}, ${ORG}, 'BOOKING', ${bookingId}, 'BOOKING_CONFIRMED', 'v1',
        ${json({ bookingId })}, 'PROCESSED', 0, now(), now(), ${`booking_confirmed_${bookingId}`}
      )`;
    await tx`INSERT INTO "document_render_snapshots" (
        "id", "organization_id", "outbox_event_id", "booking_id", "snapshot", "template_version"
      ) VALUES (${snapshotId}, ${ORG}, ${outboxId}, ${bookingId}, ${json({ source: 'staging-cleanup-test' })}, 'v1')`;

    for (const type of ['CONFIRMATION', 'CONTRACT', 'RECEIPT']) {
      const documentId = randomUUID();
      const storageKey = randomUUID();
      await tx`INSERT INTO "documents" (
          "id", "organization_id", "booking_id", "type", "version", "storage_key", "content_type",
          "checksum_sha256", "size_bytes", "template_version", "generated_at",
          "source_outbox_event_id", "render_snapshot_id", "idempotency_key"
        ) VALUES (
          ${documentId}, ${ORG}, ${bookingId}, ${type}, 1, ${storageKey}, 'application/pdf',
          ${'d'.repeat(64)}, 1000, 'v1', now(), ${outboxId}, ${snapshotId},
          ${`doc_${outboxId}_${type}_v1`}
        )`;
      const effectId = randomUUID();
      await tx`INSERT INTO "outbox_effects" (
          "id", "organization_id", "outbox_event_id", "effect_type", "status",
          "document_id", "storage_key", "idempotency_key", "completed_at"
        ) VALUES (
          ${effectId}, ${ORG}, ${outboxId}, ${`GENERATE_${type}`}, 'COMPLETED',
          ${documentId}, ${storageKey}, ${`effect_${outboxId}_${type}`}, now()
        )`;
    }
    const sendEmailEffectId = randomUUID();
    await tx`INSERT INTO "outbox_effects" (
        "id", "organization_id", "outbox_event_id", "effect_type", "status", "idempotency_key", "completed_at"
      ) VALUES (${sendEmailEffectId}, ${ORG}, ${outboxId}, 'SEND_EMAIL', 'COMPLETED', ${`effect_${outboxId}_SEND_EMAIL`}, now())`;
    await tx`INSERT INTO "notification_deliveries" (
        "id", "organization_id", "outbox_event_id", "outbox_effect_id", "recipient_email",
        "template_key", "provider_idempotency_key", "status", "provider_message_id", "sent_at", "idempotency_key"
      ) VALUES (
        ${randomUUID()}, ${ORG}, ${outboxId}, ${sendEmailEffectId}, 'delivered@resend.dev',
        'booking_confirmed_customer', ${`provider_${outboxId}`}, 'SENT', ${`msg_${paymentId.slice(0, 8)}`}, now(),
        ${`email_delivery_${outboxId}_v1`}
      )`;

    for (const template of [
      'PICKUP_REMINDER_CUSTOMER',
      'RETURN_REMINDER_CUSTOMER',
      'BOOKING_CONFIRMED_MERCHANT',
    ]) {
      notificationRows.push({
        id: randomUUID(),
        bookingId,
        template,
        recipient: targetUser.email,
        status: 'PENDING',
        key: `booking:${bookingId}:${template}:v1`,
      });
    }
  }

  // Notification fixture t_4ef4a12a (sink) rattachée au booking smoke.
  notificationRows.push({
    id: '1306e3a9-fa1d-49ed-bf1d-c6ffd80a1507',
    bookingId: t1.bookings[0],
    template: 'BOOKING_CONFIRMED_MERCHANT',
    recipient: 'delivered@resend.dev',
    status: 'SENT',
    key: 'fixture:t_4ef4a12a:booking-confirmed-merchant:sink:v1',
  });
  for (const notification of notificationRows) {
    await tx`INSERT INTO "notifications" ("id", "organization_id", "booking_id", "template", "recipient", "status", "idempotency_key", "sent_at")
      VALUES (${notification.id}, ${ORG}, ${notification.bookingId}, ${notification.template}, ${notification.recipient}, ${notification.status}, ${notification.key}, CASE WHEN ${notification.status} = 'SENT' THEN now() ELSE NULL END)`;
  }

  // 44 lignes d'idempotence cibles (14 create_booking_draft + 30 initiate_payment) + 1 conservée.
  expect(idemRows).toHaveLength(34);
  for (let index = 0; index < 10; index += 1) {
    idemRows.push({
      id: randomUUID(),
      operation: 'initiate_payment',
      resourceId: t1.payments[index % t1.payments.length],
      customerId: targetUser.id,
    });
  }
  expect(idemRows).toHaveLength(44);
  for (const row of idemRows) {
    await tx`INSERT INTO "idempotency_records" ("id", "organization_id", "operation", "key", "request_fingerprint", "status", "resource_id",
        "response_status_code", "response_body", "completed_at")
      VALUES (${row.id}, ${ORG}, ${row.operation}, ${`key_${row.id}`}, ${'a'.repeat(64)}, 'COMPLETED', ${row.resourceId},
        201, ${json({ ok: true })}, now())`;
    if (row.operation === 'create_booking_draft') createDraftIdempotencyIds.push(row.id);
  }
  await tx`INSERT INTO "idempotency_records" (
      "id", "organization_id", "operation", "key", "request_fingerprint", "status", "resource_id",
      "response_status_code", "response_body", "completed_at"
    )
    VALUES (${randomUUID()}, ${ORG}, 'create_booking_draft', 'keep_key', ${'a'.repeat(64)}, 'COMPLETED', ${randomUUID()},
      201, ${json({ ok: true })}, now())`;
  expect(createDraftIdempotencyIds).toHaveLength(14);

  // 22 événements analytics cibles + 1 conservé.
  for (const bookingId of t1.bookings) {
    await tx`INSERT INTO "product_analytics_events" ("id", "event_type", "environment", "source_id", "occurred_at")
      VALUES (${randomUUID()}, 'BOOKING_CONFIRMED', 'DEVELOPMENT', ${bookingId}, now())`;
  }
  for (const idemId of createDraftIdempotencyIds) {
    await tx`INSERT INTO "product_analytics_events" ("id", "event_type", "environment", "source_id", "occurred_at")
      VALUES (${randomUUID()}, 'BOOKING_ATTEMPTED', 'DEVELOPMENT', ${idemId}, now())`;
  }
  await tx`INSERT INTO "product_analytics_events" ("id", "event_type", "environment", "source_id", "occurred_at")
    VALUES (${randomUUID()}, 'BOOKING_CONFIRMED', 'DEVELOPMENT', ${randomUUID()}, now())`;

  // Chaîne conservée à Annecy (ne doit jamais être touchée par le nettoyage).
  await tx`INSERT INTO "booking_drafts" (
      "id", "organization_id", "location_id", "customer_user_id", "status",
      "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
      "timezone", "prep_buffer_minutes", "cleanup_buffer_minutes",
      "subtotal_amount_minor", "mandatory_fees_amount_minor", "total_amount_minor",
      "billable_unit_count", "cancellation_policy_snapshot", "expires_at"
    ) VALUES (
      ${keepDraft}, ${ORG}, ${ANNECY_LOCATION}, ${keepUser}, 'HELD',
      now() + interval '500 days', now() + interval '502 days',
      now() + interval '500 days' - interval '30 minutes', now() + interval '502 days' + interval '30 minutes',
      'Europe/Paris', 30, 30, 17000, 0, 17000, 2, ${json({ code: 'FLEXIBLE' })}, now() + interval '1 hour'
    )`;
  const keepLineId = randomUUID();
  const keepBlockId = randomUUID();
  const keepPaymentId = randomUUID();
  await tx`INSERT INTO "booking_draft_lines" (
      "id", "draft_id", "variant_id", "quantity", "unit_price_amount_minor", "billable_unit_count",
      "line_total_amount_minor", "variant_snapshot"
    ) VALUES (
      ${keepLineId}, ${keepDraft}, ${VARIANT}, 1, 8500, 2, 17000,
      ${json({ name: 'Kayak de démonstration', variantName: 'Standard' })}
    )`;
  await tx`INSERT INTO "inventory_blocks" (
      "id", "organization_id", "inventory_item_id", "type", "status",
      "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at",
      "expires_at", "source_id", "created_by"
    ) VALUES (
      ${keepBlockId}, ${ORG}, ${ANNECY_ITEM}, 'HOLD', 'ACTIVE',
      now() + interval '500 days', now() + interval '502 days',
      now() + interval '500 days' - interval '30 minutes', now() + interval '502 days' + interval '30 minutes',
      now() + interval '500 days' + interval '1 hour', ${keepDraft}, ${keepUser}
    )`;
  await tx`INSERT INTO "allocations" ("id", "draft_line_id", "inventory_block_id", "status")
    VALUES (${randomUUID()}, ${keepLineId}, ${keepBlockId}, 'ALLOCATED')`;
  await tx`UPDATE "booking_drafts" SET "status" = 'CONVERTED', "updated_at" = now() WHERE "id" = ${keepDraft}`;
  await tx`UPDATE "allocations" SET "status" = 'CONVERTED' WHERE "inventory_block_id" = ${keepBlockId}`;
  await tx`UPDATE "inventory_blocks" SET "status" = 'CONVERTED' WHERE "id" = ${keepBlockId}`;
  await tx`INSERT INTO "payments" (
      "id", "organization_id", "draft_id", "customer_user_id", "status", "amount_minor",
      "tax_status", "tax_amount_minor", "commission_amount_minor",
      "financial_terms_version", "legal_terms_version", "terms_acceptance_snapshot",
      "connected_account_id", "settlement_merchant_mode", "environment", "succeeded_at"
    ) VALUES (
      ${keepPaymentId}, ${ORG}, ${keepDraft}, ${keepUser}, 'SUCCEEDED', 18190,
      'NOT_APPLICABLE', 0, 300, 'v1', 'v1', ${json({ termsVersion: 'v1' })},
      'acct_test_staging', 'PLATFORM', 'TEST', now()
    )`;
  await tx`INSERT INTO "payment_attempts" (
      "id", "organization_id", "payment_id", "attempt_number", "status",
      "provider_payment_intent_id", "provider_idempotency_key", "provider_status"
    ) VALUES (
      ${randomUUID()}, ${ORG}, ${keepPaymentId}, 1, 'SUCCEEDED',
      'pi_test_keep_chain', 'idem_keep_chain', 'succeeded'
    )`;
  return { keepDraft, keepUser, keepPaymentId, keepBlockId, keepLineId };
}

describe.skipIf(skip)('nettoyage staging — test à blanc et apply sur base éphémère', () => {
  let admin;
  let sql;
  let testUrl;
  let fixture;

  beforeAll(async () => {
    expect(sourceUrl, 'DATABASE_URL requis pour le test d’intégration').toBeTruthy();
    admin = postgres(sourceUrl, { max: 1 });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);
    testUrl = dbUrlFor(dbName);
    await runMigrations(testUrl);
    sql = postgres(testUrl, { max: 1 });
    await sql.begin(async (tx) => {
      fixture = await insertStagingFixture(tx);
    });
  }, 600000);

  afterAll(async () => {
    if (sql) await sql.end();
    if (admin) {
      await admin.unsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
      );
      await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}"`);
      await admin.end();
    }
  });

  const baseEnv = (overrides = {}) => ({
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    PASSNESS_STAGING_CLEANUP: '1',
    PASSNESS_CLEANUP_EPHEMERAL_TEST: '1',
    PASSNESS_STAGING_DATABASE_URL: testUrl,
    ...overrides,
  });

  const runCli = async (args, envOverrides = {}) => {
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
        env: baseEnv(envOverrides),
        maxBuffer: 10 * 1024 * 1024,
      });
      return { code: 0, stdout, stderr };
    } catch (error) {
      return {
        code: typeof error.code === 'number' ? error.code : 1,
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      };
    }
  };

  it('dry-run (lecture seule) : compteurs avant/après, IDs, clés R2 et aucune écriture', async () => {
    const beforeCounts = await sql`
      SELECT
        (SELECT count(*)::int FROM booking_drafts) AS drafts,
        (SELECT count(*)::int FROM bookings) AS bookings,
        (SELECT count(*)::int FROM documents) AS documents,
        (SELECT count(*)::int FROM notifications) AS notifications
    `;
    const run = await runCli(['--dry-run']);
    expect(run.code, run.stderr).toBe(0);
    const summary = JSON.parse(run.stdout);
    expect(summary.mode).toBe('dry_run');
    expect(summary.tiers).toEqual(['tier1']);
    expect(summary.deleted.booking_drafts).toBe(0);
    expect(summary.before.booking_drafts).toEqual({ total: 15, target: 14, expected: 14 });
    expect(summary.before.bookings).toEqual({ total: 8, target: 8, expected: 8 });
    expect(summary.before.documents).toEqual({ total: 24, target: 24, expected: 24 });
    expect(summary.before.notifications).toEqual({ total: 25, target: 25, expected: 25 });
    expect(summary.before.idempotency_records).toEqual({ total: 45, target: 44, expected: 44 });
    expect(summary.before.product_analytics_events).toEqual({
      total: 23,
      target: 22,
      expected: 22,
    });
    expect(summary.after.booking_drafts.totalPredicted).toBe(1);
    expect(summary.after.documents).toEqual({
      totalBefore: 24,
      plannedDelete: 24,
      totalPredicted: 0,
      targetPredicted: 0,
    });
    expect(summary.r2.status).toBe('NOT_REQUESTED');
    expect(summary.r2.keysCount).toBe(24);
    expect(new Set(summary.r2.keys).size).toBe(24);
    expect(summary.r2.deleted).toBe(0);
    expect(summary.targetIds.drafts).toEqual([...t1.drafts]);
    expect(summary.targetIds.bookings).toEqual([...t1.bookings]);
    expect(summary.targetIds.payments).toEqual([...t1.payments]);
    expect(summary.preflight.checks).toBeGreaterThan(20);
    expect(summary.cleanupTriggers).toHaveLength(10);
    expect(summary.cleanupTriggers).toContain(
      'bookings.before_check_booking_financial_immutability',
    );
    expect(summary.cleanupTriggers).toContain('documents.no_delete_documents');
    console.log(
      '[cleanup-staging-smoke] dry-run summary',
      JSON.stringify({
        mode: summary.mode,
        tiers: summary.tiers,
        before: summary.before,
        plannedDeletes: summary.plannedDeletes,
        plannedRetire: summary.plannedRetire,
        after: summary.after,
        preflightChecks: summary.preflight.checks,
        cleanupTriggers: summary.cleanupTriggers,
        r2: { status: summary.r2.status, keysCount: summary.r2.keysCount },
        targetIds: summary.targetIds,
      }),
    );

    const afterCounts = await sql`
      SELECT
        (SELECT count(*)::int FROM booking_drafts) AS drafts,
        (SELECT count(*)::int FROM bookings) AS bookings,
        (SELECT count(*)::int FROM documents) AS documents,
        (SELECT count(*)::int FROM notifications) AS notifications
    `;
    expect(afterCounts).toEqual(beforeCounts);
  });

  it('fail-closed : une référence externe inattendue annule tout sans écriture', async () => {
    const strayBlock = randomUUID();
    await sql`INSERT INTO "inventory_blocks" (
        "id", "organization_id", "inventory_item_id", "type", "status",
        "customer_start_at", "customer_end_at", "blocked_start_at", "blocked_end_at", "expires_at", "source_id"
      ) VALUES (
        ${strayBlock}, ${ORG}, ${LYON_ITEM}, 'HOLD', 'ACTIVE',
        now() + interval '600 days', now() + interval '602 days',
        now() + interval '600 days' - interval '30 minutes', now() + interval '602 days' + interval '30 minutes',
        now() + interval '1 hour', ${randomUUID()}
      )`;
    try {
      const run = await runCli(['--apply'], {
        CONFIRM_STAGING_CLEANUP: hostFor(testUrl),
        STAGING_CLEANUP_CHECKPOINT: 'test-checkpoint-20261219',
      });
      expect(run.code).toBe(1);
      expect(run.stderr).toMatch(/Contrôle préalable échoué: blocs_item_lyon_hors_manifeste/);
      expect(run.stdout).toBe('');
      const counts = await sql`
        SELECT
          (SELECT count(*)::int FROM booking_drafts WHERE id = ANY(${sql.array(t1.drafts)}::uuid[])) AS drafts,
          (SELECT count(*)::int FROM bookings WHERE id = ANY(${sql.array(t1.bookings)}::uuid[])) AS bookings,
          (SELECT count(*)::int FROM documents) AS documents
      `;
      expect(counts[0]).toEqual({ drafts: 14, bookings: 8, documents: 24 });
    } finally {
      await sql`DELETE FROM "inventory_blocks" WHERE id = ${strayBlock}`;
    }
  });

  it('apply complet (Tier 1 + Tier 2 + R2) : suppressions exactes, conservés intacts, rollback si écart', async () => {
    const targetKeys = (await sql`SELECT storage_key FROM documents ORDER BY storage_key`).map(
      (row) => row.storage_key,
    );
    expect(targetKeys).toHaveLength(24);

    const requests = [];
    const server = createServer((request, response) => {
      requests.push({
        method: request.method,
        url: request.url,
        authorization: request.headers.authorization,
      });
      response.statusCode = 204;
      response.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const run = await runCli(['--apply', '--include-tier2', '--apply-r2'], {
        CONFIRM_STAGING_CLEANUP: hostFor(testUrl),
        STAGING_CLEANUP_CHECKPOINT: 'test-checkpoint-20261219',
        CONFIRM_STAGING_CLEANUP_TIER2: '1',
        R2_ACCOUNT_ID: 'account123456',
        R2_ACCESS_KEY_ID: 'AKIDTEST',
        R2_SECRET_ACCESS_KEY: 'secret-value-never-printed',
        R2_BUCKET_NAME: 'uttily-staging-documents',
        PASSNESS_R2_ENDPOINT_BASE: `http://127.0.0.1:${port}`,
      });
      expect(run.code, run.stderr).toBe(0);
      const summary = JSON.parse(run.stdout);
      expect(summary.mode).toBe('apply');
      expect(summary.tiers).toEqual(['tier1', 'tier2']);
      expect(summary.checkpoint).toBe('test-checkpoint-20261219');
      expect(summary.cleanupTriggers).toHaveLength(10);
      expect(summary.deleted).toEqual({
        notification_deliveries: 8,
        outbox_effects: 32,
        documents: 24,
        document_render_snapshots: 8,
        notifications: 25,
        product_analytics_events: 22,
        payment_webhook_events: 14,
        payment_attempts: 14,
        outbox_events: 8,
        booking_items: 8,
        booking_lines: 8,
        bookings: 8,
        allocations: 14,
        inventory_blocks: 22,
        booking_draft_lines: 14,
        payments: 14,
        idempotency_records: 44,
        booking_drafts: 14,
        auth_two_factors: 0,
        auth_sessions: 1,
        auth_accounts: 1,
        users: 1,
        auth_users: 1,
        inventory_items: 1,
        destination_translations: 2,
        destinations: 1,
      });
      expect(summary.retired).toEqual({ pricing_plans: 1 });
      expect(summary.plannedRetire).toEqual({ pricing_plans: 1 });
      for (const [table, values] of Object.entries(summary.after)) {
        expect(values.target, table).toBe(0);
      }
      expect(summary.r2.status).toBe('DELETED');
      expect(summary.r2.deleted).toBe(24);
      expect(summary.r2.failed).toBe(0);
      expect(summary.r2.keys.sort()).toEqual(targetKeys);
      expect(requests).toHaveLength(24);
      for (const request of requests) {
        expect(request.method).toBe('DELETE');
        expect(request.url.startsWith('/uttily-staging-documents/')).toBe(true);
        expect(request.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\//);
      }
      expect(run.stdout).not.toContain('secret-value-never-printed');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    const remaining = await sql`
      SELECT
        (SELECT count(*)::int FROM users WHERE email = 'delivered@resend.dev') AS target_users,
        (SELECT count(*)::int FROM auth_users) AS target_auth_users,
        (SELECT count(*)::int FROM bookings) AS bookings,
        (SELECT count(*)::int FROM booking_drafts) AS drafts,
        (SELECT count(*)::int FROM booking_draft_lines) AS draft_lines,
        (SELECT count(*)::int FROM allocations) AS allocations,
        (SELECT count(*)::int FROM inventory_blocks) AS blocks,
        (SELECT count(*)::int FROM payments) AS payments,
        (SELECT count(*)::int FROM payment_attempts) AS attempts,
        (SELECT count(*)::int FROM payment_webhook_events) AS webhooks,
        (SELECT count(*)::int FROM outbox_events) AS outbox,
        (SELECT count(*)::int FROM outbox_effects) AS effects,
        (SELECT count(*)::int FROM documents) AS documents,
        (SELECT count(*)::int FROM document_render_snapshots) AS snapshots,
        (SELECT count(*)::int FROM notifications) AS notifications,
        (SELECT count(*)::int FROM notification_deliveries) AS deliveries,
        (SELECT count(*)::int FROM idempotency_records) AS idempotency,
        (SELECT count(*)::int FROM product_analytics_events) AS analytics,
        (SELECT count(*)::int FROM inventory_items) AS items,
        (SELECT count(*)::int FROM pricing_plans) AS plans,
        (SELECT count(*)::int FROM pricing_plan_windows) AS plan_windows,
        (SELECT count(*)::int FROM pricing_plan_translations) AS plan_translations,
        (SELECT count(*)::int FROM locations) AS locations,
        (SELECT count(*)::int FROM location_opening_hours) AS opening_hours,
        (SELECT count(*)::int FROM destinations) AS destinations,
        (SELECT count(*)::int FROM destination_translations) AS destination_translations,
        (SELECT count(*)::int FROM products) AS products,
        (SELECT count(*)::int FROM product_variants) AS variants,
        (SELECT count(*)::int FROM product_photos) AS photos
    `;
    expect(remaining[0]).toEqual({
      target_users: 0,
      target_auth_users: 0,
      bookings: 0,
      drafts: 1,
      draft_lines: 1,
      allocations: 1,
      blocks: 1,
      payments: 1,
      attempts: 1,
      webhooks: 0,
      outbox: 0,
      effects: 0,
      documents: 0,
      snapshots: 0,
      notifications: 0,
      deliveries: 0,
      idempotency: 1,
      analytics: 1,
      items: 1,
      plans: 2,
      plan_windows: 2,
      plan_translations: 4,
      locations: 2,
      opening_hours: 8,
      destinations: 1,
      destination_translations: 2,
      products: 1,
      variants: 1,
      photos: 4,
    });

    const kept = await sql`
      SELECT
        (SELECT count(*)::int FROM users WHERE id = ${fixture.keepUser}) AS keep_user,
        (SELECT count(*)::int FROM booking_drafts WHERE id = ${fixture.keepDraft}) AS keep_draft,
        (SELECT count(*)::int FROM inventory_items WHERE id = ${ANNECY_ITEM}) AS keep_item,
        (SELECT count(*)::int FROM pricing_plans WHERE id = ${ANNECY_PLAN}) AS keep_plan,
        (SELECT count(*)::int FROM locations WHERE id = ${ANNECY_LOCATION}) AS keep_location,
        (SELECT count(*)::int FROM destinations WHERE id = ${ANNECY_DESTINATION}) AS keep_destination,
        (SELECT count(*)::int FROM products WHERE id = ${PRODUCT}) AS keep_product,
        (SELECT count(*)::int FROM product_photos WHERE product_id = ${PRODUCT} AND file_state = 'AVAILABLE') AS keep_photos,
        (SELECT count(*)::int FROM pricing_plans WHERE id = ${LYON_PLAN}) AS lyon_plan,
        (SELECT lifecycle_state::text FROM pricing_plans WHERE id = ${LYON_PLAN}) AS lyon_plan_state,
        (SELECT count(*)::int FROM inventory_items WHERE id = ${LYON_ITEM}) AS lyon_item,
        (SELECT count(*)::int FROM locations WHERE id = ${LYON_LOCATION}) AS lyon_location,
        (SELECT count(*)::int FROM destinations WHERE id = ${LYON_DESTINATION}) AS lyon_destination
    `;
    expect(kept[0]).toEqual({
      keep_user: 1,
      keep_draft: 1,
      keep_item: 1,
      keep_plan: 1,
      keep_location: 1,
      keep_destination: 1,
      keep_product: 1,
      keep_photos: 4,
      lyon_plan: 1,
      lyon_plan_state: 'RETIRED',
      lyon_item: 0,
      lyon_location: 1,
      lyon_destination: 0,
    });

    // Rejouer le dry-run après nettoyage échoue proprement (plus de cibles) sans écriture.
    const rerun = await runCli(['--dry-run']);
    expect(rerun.code).toBe(1);
    expect(rerun.stderr).toMatch(/Contrôle préalable échoué/);
  });
});
