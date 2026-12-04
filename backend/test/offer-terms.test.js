import test from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { createOfferService, fullExclusivitySeconds } from '../src/services/offers/service.js';
import { buildOfferEvent } from '../src/services/nostr/events.js';
import { validate } from '../src/validators/validation.js';
import { readConfig } from '../src/config/index.js';
import { HttpError } from '../src/utils/errors.js';
import { v2 as cloudinarySdk } from 'cloudinary';

// Signed preview URLs are built locally; no request is made.
cloudinarySdk.config({ cloud_name: 'demo', api_key: '1234', api_secret: 'test-secret-only' });

const creatorSecret = Buffer.from('21'.repeat(32), 'hex');
const creator = getPublicKey(creatorSecret);
const attestorSecret = Buffer.from('31'.repeat(32), 'hex');
const attestorPubkey = getPublicKey(attestorSecret);
const base = { brand: 'Example', content_url: 'https://example.com/video', content_sha256: 'c'.repeat(64),
  price: { currency: 'KES', amount_minor: 1500000 }, usage_rights: 'Paid online ads', duration: { type: 'fixed', days: 180 } };
const rich = {
  duration: { unit: 'months', count: 6 }, usage: 'paid_digital', edits: 'standard',
  territory: { type: 'countries', countries: ['KE', 'UG', 'TZ'] },
  exclusivity: { type: 'category', category: 'skincare', period_days: 90 },
  creator_account_ads: true,
  attribution: { required: true, credit: 'Tag @creator' },
  approval: { required: true, response_days: 3 },
  restricted_categories: ['alcohol', 'competitors'], competitors: 'Brand X',
  third_party_exclusions: 'Background music is not cleared.',
  special_conditions: 'Not before 15 December.'
};
const declaration = { version: '1.0', sha256: 'd'.repeat(64), accepted: true };

// In-memory test double only; production always uses PostgreSQL.
function setup({ offerDeclaration = null, clock = 1000 } = {}) {
  const offers = new Map(), outbox = [], active = new Set();
  let n = 0;
  const tx = {
    insertOffer: async offer => offers.set(offer.id, offer),
    getOfferForUpdate: async id => offers.get(id),
    updateOffer: async offer => offers.set(offer.id, offer),
    hasActivePurchase: async id => active.has(id),
    queueOffer: async (offer, signed) => { offers.set(offer.id, offer); outbox.push(signed); }
  };
  const store = {
    getOffer: async id => offers.get(id),
    getOfferEvent: async (_id, eventId) => outbox.find(event => event.id === eventId),
    listOffersByVideo: async videoId => [...offers.values()].filter(offer => offer.video_id === videoId),
    getOwnedVideo: async (id, owner) => owner === creator ? { id, status: 'ready', reference_sha256: 'c'.repeat(64),
      cloud_name: 'demo', public_id: 'contentport/videos/v', asset_version: 1, format: 'mp4' } : null,
    idempotent: async (_scope, _digest, work) => work(tx),
    recordExternalLicense: async ({ offerId, buildEvent, externalReference, settledAt }) => {
      const current = offers.get(offerId);
      const event = buildEvent(current);
      outbox.push(event);
      const next = { ...current, status: 'licensing', license_event_id: event.id, licensed_at: settledAt,
        external_payment: { reference: externalReference, settled_at: settledAt } };
      offers.set(offerId, next);
      return { offer: next, created: true };
    }
  };
  const service = createOfferService({ store, verifyEvent, kind: 9998, attestorPubkey, attestorSecretKey: attestorSecret,
    paymentEnabled: false, offerDeclaration, now: () => clock });
  const create = (body, pubkey = creator) => service.create({ pubkey, body, key: `create-key-${++n}`.padEnd(16, '0'), digest: String(n) });
  const publish = async (id, createdAt = clock) => {
    const signed = finalizeEvent(buildOfferEvent({ kind: 9998, creatorPubkey: creator, attestorPubkey, terms: offers.get(id).terms, createdAt }), creatorSecret);
    return service.publish({ id, pubkey: creator, body: signed, key: `publish-key-${++n}`.padEnd(16, '0'), digest: signed.id });
  };
  const markPublished = id => offers.set(id, { ...offers.get(id), status: 'published' });
  return { service, offers, outbox, active, create, publish, markPublished };
}

test('the extended license terms are accepted, signed, and validated', async () => {
  const { create } = setup();
  const created = await create({ ...base, license: rich });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.terms.license, rich);
  // Offers with only the original three choices stay valid.
  assert.equal((await create({ ...base, license: { duration: { unit: 'months', count: 6 }, usage: 'organic_social', edits: 'standard' } })).status, 201);
  const reject = license => assert.rejects(create({ ...base, license: { ...rich, ...license } }), { status: 400 });
  await reject({ exclusivity: { type: 'full', period_days: 200 } });          // longer than the 180-day license
  await reject({ usage: 'organic_social' });                                  // creator-account ads need paid use
  await reject({ restricted_categories: ['alcohol'] });                       // competitors named without the restriction
  await reject({ territory: { type: 'countries', countries: ['KE', 'KE'] } });
  await reject({ territory: { type: 'countries', countries: ['kenya'] } });
  await reject({ territory: { type: 'mars' } });
  await reject({ attribution: { required: true } });
  await reject({ approval: { required: true, response_days: 60 } });
  await reject({ exclusivity: { type: 'category' } });
  await reject({ restricted_categories: ['crypto'] });
  await reject({ unknown_field: true });
});

test('a configured rights declaration must be confirmed at its current version', async () => {
  const offerDeclaration = { version: '1.0', sha256: 'd'.repeat(64), required: true };
  const { create } = setup({ offerDeclaration });
  await assert.rejects(create(base), { status: 400, code: 'DECLARATION_REQUIRED' });
  await assert.rejects(create({ ...base, declaration: { ...declaration, version: '0.9' } }), { status: 409, code: 'DECLARATION_OUTDATED' });
  await assert.rejects(create({ ...base, declaration: { ...declaration, sha256: 'e'.repeat(64) } }), { status: 409, code: 'DECLARATION_OUTDATED' });
  await assert.rejects(create({ ...base, declaration: { ...declaration, accepted: false } }), { status: 400 });
  assert.equal((await create({ ...base, declaration })).status, 201);
  // Without configuration, a declaration is optional.
  assert.equal((await setup().create(base)).status, 201);
});

test('declaration configuration requires both the version and the hash', () => {
  const env = { DATABASE_URL: 'postgresql://x', NOSTR_OFFER_KIND: '9998', NOSTR_RELAYS: 'ws://localhost:7777',
    NOSTR_ATTESTOR_PUBKEY: attestorPubkey, PAYMENT_NETWORK: 'regtest' };
  assert.equal(readConfig(env).offerDeclaration, null);
  assert.deepEqual(readConfig({ ...env, OFFER_DECLARATION_VERSION: '1.0', OFFER_DECLARATION_SHA256: 'D'.repeat(64) }).offerDeclaration,
    { version: '1.0', sha256: 'd'.repeat(64), required: true });
  assert.equal(readConfig({ ...env, OFFER_DECLARATION_VERSION: '1.0', OFFER_DECLARATION_SHA256: 'd'.repeat(64), OFFER_DECLARATION_REQUIRED: 'false' }).offerDeclaration.required, false);
  assert.throws(() => readConfig({ ...env, OFFER_DECLARATION_VERSION: '1.0' }), /both/);
  assert.throws(() => readConfig({ ...env, OFFER_DECLARATION_VERSION: '1.0', OFFER_DECLARATION_SHA256: 'xyz' }), /SHA-256/);
});

test('publishing a revision takes the old offer down and links the two', async () => {
  const { create, publish, markPublished, offers, service, active } = setup();
  const old = (await create(base)).body;
  await publish(old.id);
  markPublished(old.id);
  const revision = (await create({ ...base, price: { currency: 'KES', amount_minor: 2000000 }, supersedes: old.id })).body;
  assert.equal(revision.terms.supersedes, old.id);
  // Not while a brand is paying for the old offer.
  active.add(old.id);
  await assert.rejects(publish(revision.id), { code: 'PURCHASE_IN_PROGRESS' });
  active.delete(old.id);
  assert.equal((await publish(revision.id)).status, 202);
  const replaced = offers.get(old.id);
  assert.equal(replaced.status, 'withdrawn');
  assert.equal(replaced.withdrawn_reason, 'revised');
  assert.equal(replaced.superseded_by, revision.id);
  // Brands see only that it is gone and where it went; the record is intact.
  const publicView = await service.get(old.id, undefined);
  assert.deepEqual(publicView.body, { id: old.id, status: 'withdrawn', withdrawn_at: 1000, superseded_by: revision.id });
  assert.equal((await service.get(old.id, creator)).body.terms.brand, 'Example');
  // An offer can be replaced only once, only by its creator, and only when live or taken down.
  await assert.rejects(create({ ...base, supersedes: old.id }), { code: 'OFFER_ALREADY_REVISED' });
  await assert.rejects(create({ ...base, supersedes: revision.id }, 'f'.repeat(64)), { status: 404 });
  const draft = (await create(base)).body;
  await assert.rejects(create({ ...base, supersedes: draft.id }), { code: 'OFFER_NOT_REVISABLE' });
});

test('a withdrawal can record a reason', async () => {
  const { create, publish, markPublished, service } = setup();
  const offer = (await create(base)).body;
  await publish(offer.id);
  markPublished(offer.id);
  await assert.rejects(service.withdraw({ id: offer.id, pubkey: creator, body: { reason: 'bored' }, key: 'withdraw-key-0001', digest: 'a' }), { status: 400 });
  const result = await service.withdraw({ id: offer.id, pubkey: creator, body: { reason: 'rights_issue' }, key: 'withdraw-key-0002', digest: 'b' });
  assert.equal(result.body.withdrawn_reason, 'rights_issue');
  const minimal = (await service.get(offer.id, 'f'.repeat(64))).body;
  assert.deepEqual(Object.keys(minimal).sort(), ['id', 'status', 'superseded_by', 'withdrawn_at']);
});

test('full exclusivity blocks offering the same video again until it ends', async () => {
  const licensedAt = 10_000;
  const { create, offers } = setup({ clock: licensedAt + 30 * 86400 });
  offers.set('sold', { id: 'sold', creator_pubkey: creator, video_id: 'v1', status: 'licensed', license_event_id: 'f'.repeat(64),
    licensed_at: licensedAt, terms: { ...base, license: { ...rich, restricted_categories: [], competitors: undefined, exclusivity: { type: 'full', period_days: 60 } } } });
  const { content_url: _u, content_sha256: _h, ...draft } = base;
  await assert.rejects(create({ ...draft, video_id: 'v1' }), { status: 409, code: 'EXCLUSIVITY_ACTIVE' });
  assert.equal((await create({ ...draft, video_id: 'v2' })).status, 201);
  const later = setup({ clock: licensedAt + 61 * 86400 });
  later.offers.set('sold', offers.get('sold'));
  assert.equal((await later.create({ ...draft, video_id: 'v1' })).status, 201);
});

test('exclusivity length follows the period, else the license term', () => {
  assert.equal(fullExclusivitySeconds({ ...base, license: { ...rich, exclusivity: { type: 'full', period_days: 10 } } }), 10 * 86400);
  assert.equal(fullExclusivitySeconds({ ...base, license: { ...rich, exclusivity: { type: 'full' } } }), 180 * 86400);
  assert.equal(fullExclusivitySeconds({ ...base, duration: { type: 'perpetual' }, license: { ...rich, duration: { unit: 'perpetual' }, exclusivity: { type: 'full' } } }), Infinity);
  assert.equal(fullExclusivitySeconds({ ...base, license: rich }), null);
  assert.equal(fullExclusivitySeconds(base), null);
});

test('the buyer acceptance digest is written into the signed license event', async () => {
  const { create, publish, markPublished, service, outbox, offers } = setup();
  const offer = (await create(base)).body;
  await publish(offer.id);
  markPublished(offer.id);
  const digest = '6'.repeat(64);
  const body = { offerId: offer.id, offerEventId: offers.get(offer.id).event_id, externalReference: 'anza_ref_000001',
    settledAt: 1500, credentialToken: 'a'.repeat(64), acceptanceDigest: digest };
  await assert.rejects(service.externalPaymentAttestation({ id: offer.id, body: { ...body, acceptanceDigest: 'nope' } }), { code: 'VALIDATION_ERROR' });
  const result = await service.externalPaymentAttestation({ id: offer.id, body });
  assert.equal(result.status, 201);
  const event = outbox.find(item => item.id === result.body.licenseEventId);
  assert.equal(verifyEvent(event), true);
  assert.equal(JSON.parse(event.content).acceptance_sha256, digest);
  assert.throws(() => validate('Settlement', { offer_event_id: 'a'.repeat(64), settled_at: 1, acceptance_sha256: 'short' }));
});

test('HttpError stays the error type for refused revisions', async () => {
  const { create } = setup();
  await create(base).then(() => assert.rejects(create({ ...base, supersedes: 'missing' }), error => error instanceof HttpError && error.status === 404));
});
