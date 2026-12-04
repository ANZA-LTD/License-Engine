import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHmac } from 'node:crypto';
import { nip19 } from 'nostr-tools';
import { getPublicKey } from 'nostr-tools/pure';
import { createOfferService } from '../src/services/offers/service.js';
import { buildOfferEvent } from '../src/services/nostr/events.js';
import { createRelayPublisher } from '../src/services/nostr/publisher.js';
import { authenticate, sha256 } from '../src/middleware/auth.js';
import { HttpError } from '../src/utils/errors.js';
import { readConfig } from '../src/config/index.js';
import { matchOfferRoute } from '../src/routes/offers.js';
import { Readable } from 'node:stream';
import { createApp } from '../src/app.js';

const pubkey = 'a'.repeat(64);
const attestorPubkey = 'b'.repeat(64);
const terms = { brand: 'Example', lightning_address: 'creator@example.org', content_url: 'https://example.com/video', content_sha256: 'c'.repeat(64),
  amount_sats: 500, usage_rights: 'Organic social use only', duration: { type: 'fixed', days: 30 } };
const event = () => ({ ...buildOfferEvent({ kind: 9998, creatorPubkey: pubkey, attestorPubkey, terms, createdAt: 1000 }),
  id: 'd'.repeat(64), sig: 'e'.repeat(128) });

// In-memory test double only; production always uses PostgreSQL.
function setup(verifyEvent = () => true, paymentProvider = null) {
  const offers = new Map(), requests = new Map(), outbox = [], activePurchases = new Set();
  const store = {
    getOffer: async id => offers.get(id),
    saveOfferDocument: async document => {
      offers.set(document.offerId || document.id, document);
      return document;
    },
    saveLightningWebhook: async entry => entry,
    async idempotent(scope, digest, work) {
      const prior = requests.get(scope);
      if (prior) {
        if (prior.digest !== digest) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Conflict');
        return prior.result;
      }
      const result = await work({
        insertOffer: async offer => offers.set(offer.id, offer),
        getOfferForUpdate: async id => offers.get(id),
        updateOffer: async offer => offers.set(offer.id, offer),
        hasActivePurchase: async id => activePurchases.has(id),
        queueOffer: async (offer, signed) => { offers.set(offer.id, offer); outbox.push(signed); }
      });
      requests.set(scope, { digest, result });
      return result;
    }
  };
  return { offers, outbox, activePurchases, service: createOfferService({ store, verifyEvent, kind: 9998, attestorPubkey, speedWebhookSecret: 'test-webhook-secret', paymentProvider, now: () => 1000 }) };
}
const create = service => service.create({ pubkey, body: terms, key: 'create-key-000001', digest: 'create-digest' });
const publish = (service, id, body = event()) => service.publish({ id, pubkey, body, key: 'publish-key-0001', digest: JSON.stringify(body) });

test('create validates input, assigns creator, and replays the saved result', async () => {
  const { service, offers } = setup();
  const first = await create(service);
  assert.equal(first.status, 201);
  assert.equal(first.body.creator_pubkey, pubkey);
  assert.equal(first.body.status, 'draft');
  assert.deepEqual(await create(service), first);
  assert.equal(offers.size, 1);
  await assert.rejects(service.create({ pubkey, body: { ...terms, amount_sats: 1 }, key: 'create-key-000001', digest: 'changed' }), { status: 409 });
  await assert.rejects(service.create({ body: { ...terms, amount_sats: -1 } }), { status: 400 });
  await assert.rejects(service.create({ body: { ...terms, content_url: 'https://user:password@example.com/' } }), { status: 400 });
  const missingContentHash = { ...terms };
  delete missingContentHash.content_sha256;
  await assert.rejects(service.create({ pubkey, body: missingContentHash, key: 'create-key-000002', digest: 'invalid' }), { status: 400 });
});
test('a curated license is accepted only when its duration matches the signed day count', async () => {
  const { service } = setup();
  const curated = (license, duration) => service.create({ pubkey, body: { ...terms, license, duration },
    key: `curated-${JSON.stringify(license)}-${JSON.stringify(duration)}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120), digest: JSON.stringify([license, duration]) });
  const threeYears = { duration: { unit: 'years', count: 3 }, usage: 'all_media', edits: 'standard' };
  const created = await curated(threeYears, { type: 'fixed', days: 1095 });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.terms.license, threeYears);
  const months = { duration: { unit: 'months', count: 18 }, usage: 'paid_digital', edits: 'ai_assisted' };
  assert.equal((await curated(months, { type: 'fixed', days: 540 })).status, 201);
  const perpetual = { duration: { unit: 'perpetual' }, usage: 'organic_social', edits: 'standard' };
  assert.equal((await curated(perpetual, { type: 'perpetual' })).status, 201);
  await assert.rejects(curated(threeYears, { type: 'fixed', days: 30 }), { status: 400 });
  await assert.rejects(curated(perpetual, { type: 'fixed', days: 30 }), { status: 400 });
  await assert.rejects(curated({ ...threeYears, duration: { unit: 'years', count: 101 } }, { type: 'fixed', days: 36865 }), { status: 400 });
  await assert.rejects(curated({ ...threeYears, usage: 'everything' }, { type: 'fixed', days: 1095 }), { status: 400 });
  await assert.rejects(curated({ ...threeYears, edits: 'anything' }, { type: 'fixed', days: 1095 }), { status: 400 });
  // Offers signed before curated licenses carry no license object and stay valid.
  assert.equal((await create(service)).status, 201);
});
test('a creator can take a published offer down; it is then unpurchasable but still readable', async () => {
  const provider = { createInvoice: async () => { throw new Error('must not invoice a withdrawn offer'); } };
  const { service, offers, activePurchases } = setup(() => true, provider);
  const withdraw = (id, who = pubkey, key = 'withdraw-key-0001') => service.withdraw({ id, pubkey: who, key, digest: '' });
  const { body } = await create(service);
  await assert.rejects(withdraw(body.id), { status: 409, code: 'OFFER_NOT_PUBLISHED' });
  offers.set(body.id, { ...body, status: 'published', event_id: 'd'.repeat(64) });
  await assert.rejects(withdraw(body.id, 'f'.repeat(64), 'withdraw-key-0002'), { status: 403 });
  activePurchases.add(body.id);
  await assert.rejects(withdraw(body.id, pubkey, 'withdraw-key-0003'), { status: 409, code: 'PURCHASE_IN_PROGRESS' });
  activePurchases.delete(body.id);
  const result = await withdraw(body.id, pubkey, 'withdraw-key-0004');
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'withdrawn');
  assert.equal(result.body.withdrawn_at, 1000);
  assert.equal((await withdraw(body.id, pubkey, 'withdraw-key-0005')).body.status, 'withdrawn');
  assert.equal((await service.get(body.id, undefined)).body.status, 'withdrawn');
  await assert.rejects(service.createPayment(body.id), { status: 404 });
  const licensed = await service.create({ pubkey, body: terms, key: 'create-key-licensed', digest: 'licensed' });
  offers.set(licensed.body.id, { ...licensed.body, status: 'licensed', event_id: 'e'.repeat(64), license_event_id: 'f'.repeat(64) });
  await assert.rejects(withdraw(licensed.body.id, pubkey, 'withdraw-key-0006'), { status: 409, code: 'OFFER_ALREADY_LICENSED' });
});
test('withdraw is a creator-authenticated POST route', () => {
  assert.deepEqual(matchOfferRoute('POST', '/api/offers/abc/withdraw'), { action: 'withdraw', id: 'abc', auth: true });
  assert.equal(matchOfferRoute('GET', '/api/offers/abc/withdraw'), null);
});
test('payment requests a Polar LND invoice at the saved offer price and reuses an unexpired invoice', async () => {
  const invoices = [];
  const provider = { createInvoice: async input => {
    invoices.push(input);
    return { id: 'invoice-1', payment_hash: 'f'.repeat(64), request: 'lnbc1paymentrequest', amount_sat: '500', status: 'pending', expires_at: 4600 };
  } };
  const { service, offers } = setup(() => true, provider);
  const { body } = await create(service);
  offers.set(body.id, { ...body, status: 'published' });
  const payment = await service.createPayment(body.id);
  assert.equal(payment.status, 201);
  assert.deepEqual(payment.body, { offerId: body.id, amountSats: 500, paymentRequest: 'lnbc1paymentrequest' });
  assert.deepEqual(invoices, [{ amountSats: 500, description: 'ContentPort license: ' + body.id, expiry: 3600, reference: 'contentport_' + body.id }]);
  assert.equal((await service.createPayment(body.id)).status, 200);
  assert.equal(invoices.length, 1);
  assert.deepEqual((await service.getStatus(body.id)).body, { offerId: body.id, status: 'PAYMENT_PENDING' });
});
test('payment replaces an expired pending Lightning invoice', async () => {
  let calls = 0;
  const provider = { createInvoice: async () => {
    calls += 1;
    return { id: `invoice-${calls}`, payment_hash: String(calls).repeat(64), request: `lnbc1fresh${calls}`,
      amount_sat: 500, status: 'pending', expires_at: 4600 };
  } };
  const { service, offers } = setup(() => true, provider);
  const { body } = await create(service);
  offers.set(body.id, { ...body, status: 'published', payment: {
    status: 'pending', amount_sats: 500, request: 'lnbc1expired', expires_at: 999
  } });
  const result = await service.createPayment(body.id);
  assert.equal(result.status, 201);
  assert.equal(result.body.paymentRequest, 'lnbc1fresh1');
  assert.equal(calls, 1);
});
test('status records a Polar LND settlement before reporting it to the frontend', async () => {
  const provider = { lookupInvoice: async hash => {
    assert.equal(hash, 'f'.repeat(64));
    return { status: 'settled', settled_at: 1200 };
  } };
  const { service, offers } = setup(() => true, provider);
  const { body } = await create(service);
  offers.set(body.id, { ...body, status: 'published', payment: {
    provider: 'polar-lnd', payment_hash: 'f'.repeat(64), status: 'pending', amount_sats: 500, request: 'lnbc1paymentrequest'
  } });
  assert.deepEqual((await service.getStatus(body.id)).body, {
    offerId: body.id, status: 'PAYMENT_SETTLED', paymentSettledAt: 1200
  });
  assert.equal(offers.get(body.id).payment.status, 'settled');
});
test('draft reads require the owner; published offers are public', async () => {
  const { service, offers } = setup();
  const { body } = await create(service);
  await assert.rejects(service.get(body.id), { status: 404 });
  await assert.rejects(service.get(body.id, attestorPubkey), { status: 404 });
  assert.equal((await service.get(body.id, pubkey)).status, 200);
  offers.set(body.id, { ...body, status: 'published', payment: {
    provider: 'nostr-zap', invoice_id: 'private-invoice-id', payment_hash: 'f'.repeat(64),
    request: 'private-bolt11-invoice', amount_sats: 500, status: 'attested',
    reference: 'private-purchase-id', settled_at: 1000
  } });
  const publicOffer = await service.get(body.id);
  assert.equal(publicOffer.status, 200);
  assert.deepEqual(publicOffer.body.payment, { status: 'attested', settled_at: 1000 });
  const creatorOffer = await service.get(body.id, pubkey);
  assert.equal(creatorOffer.body.payment.request, 'private-bolt11-invoice');
});
test('publishing queues the signed event exactly once and does not claim relay success', async () => {
  const { service, outbox } = setup();
  const { body } = await create(service);
  const result = await publish(service, body.id);
  assert.equal(result.status, 202);
  assert.equal(result.body.status, 'publishing');
  assert.equal(result.body.event_id, event().id);
  await publish(service, body.id);
  assert.equal(outbox.length, 1);
  assert.deepEqual(outbox[0], event());
});
test('forged events, different owners, changed terms and stale events are rejected', async () => {
  const bad = setup(() => false);
  await assert.rejects(publish(bad.service, (await create(bad.service)).body.id), { status: 400 });
  const { service, outbox } = setup();
  const { body } = await create(service);
  await assert.rejects(service.publish({ id: body.id, pubkey: attestorPubkey, body: event(), key: 'other', digest: 'other' }), { status: 403 });
  for (const change of [
    { kind: 9999 }, { created_at: 0 }, { pubkey: attestorPubkey }, { tags: [] },
    { content: JSON.stringify({ schema: 'contentport.offer.v1', terms: { ...terms, amount_sats: 1 }, attestor_pubkey: attestorPubkey }) }
  ]) await assert.rejects(publish(service, body.id, { ...event(), ...change }), { status: 400 });
  assert.equal(outbox.length, 0);
});
test('a queued offer cannot be replaced with another event', async () => {
  const { service, outbox } = setup();
  const { body } = await create(service);
  await publish(service, body.id);
  await assert.rejects(service.publish({ id: body.id, pubkey, body: { ...event(), id: 'f'.repeat(64) }, key: 'new-key', digest: 'new' }), { status: 409 });
  assert.equal(outbox.length, 1);
});

function authFixture() {
  const rawBody = Buffer.from(JSON.stringify(terms));
  const key = 'create-key-000001';
  const auth = { ...event(), kind: 27235, content: '', tags: [
    ['u', 'http://localhost:3000/api/offers'], ['method', 'POST'],
    ['payload', sha256(rawBody)], ['contentport-idempotency-key', key]
  ] };
  return { auth, args: { method: 'POST', url: 'http://localhost:3000/api/offers', rawBody,
    idempotencyKey: key, now: 1000, verifyEvent: () => true } };
}
const header = auth => 'Nostr ' + Buffer.from(JSON.stringify(auth)).toString('base64');
test('HTTP auth binds the signer to URL, method, raw body and idempotency key', () => {
  const { auth, args } = authFixture();
  assert.equal(authenticate({ ...args, authorization: header(auth) }), pubkey);
  for (const change of [{ method: 'GET' }, { url: args.url + '?changed=1' }, { rawBody: Buffer.from('{}') },
    { idempotencyKey: 'different' }, { now: 2000 }, { verifyEvent: () => false }]) {
    assert.throws(() => authenticate({ ...args, authorization: header(auth), ...change }), { status: 401 });
  }
  auth.tags.push(['u', args.url]);
  assert.throws(() => authenticate({ ...args, authorization: header(auth) }), { status: 401 });
});

function socketType(behavior) {
  return class extends EventEmitter {
    constructor(url) { super(); this.url = url; queueMicrotask(() => this.emit('open')); }
    addEventListener(name, callback) { this.on(name, callback); }
    send(data) { const [, signed] = JSON.parse(data); behavior(this, signed); }
    close() { this.emit('close'); }
  };
}
test('publisher requires a positive OK for the exact event ID', async () => {
  const WebSocketImpl = socketType((socket, signed) => {
    socket.emit('message', { data: JSON.stringify(['OK', 'wrong-id', true, '']) });
    socket.emit('message', { data: JSON.stringify(['OK', signed.id, true, 'saved']) });
  });
  const publishEvent = createRelayPublisher({ relays: ['wss://example.com'], WebSocketImpl });
  assert.equal(await publishEvent(event()), 'wss://example.com');
});
test('relay rejection and missing acknowledgements fail; another relay can succeed', async () => {
  const reject = socketType((socket, signed) => socket.emit('message', { data: JSON.stringify(['OK', signed.id, false, 'blocked']) }));
  await assert.rejects(createRelayPublisher({ relays: ['wss://bad'], WebSocketImpl: reject })(event()), /No configured relay/);
  await assert.rejects(createRelayPublisher({ relays: ['wss://silent'], WebSocketImpl: socketType(() => {}), timeoutMs: 10 })(event()));
  const mixed = socketType((socket, signed) => socket.emit('message', { data: JSON.stringify(['OK', signed.id, socket.url.endsWith('good'), '']) }));
  assert.equal(await createRelayPublisher({ relays: ['wss://bad', 'wss://good'], WebSocketImpl: mixed })(event()), 'wss://good');
});
test('configuration rejects missing keys and insecure non-local relays', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/test', NOSTR_OFFER_KIND: '9998', NOSTR_ATTESTOR_PUBKEY: attestorPubkey, NOSTR_RELAYS: 'ws://localhost:7777' };
  assert.equal(readConfig(env).kind, 9998);
  assert.equal(readConfig(env).host, '127.0.0.1');
  assert.equal(readConfig(env).appEnv, 'development');
  assert.equal(readConfig(env).paymentNetwork, 'regtest');
  assert.equal(readConfig(env).paymentImplementation, 'polar-lnd');
  assert.equal(readConfig(env).paymentEnabled, true);
  assert.equal(readConfig({ ...env, K_SERVICE: 'licensing-api', PORT: '8080' }).host, '0.0.0.0');
  assert.equal(readConfig({ ...env, K_SERVICE: 'licensing-api', PORT: '8080' }).port, 8080);
  assert.deepEqual(readConfig({ ...env, CORS_ORIGINS: 'https://brands.example, https://admin.example' }).corsOrigins,
    ['https://brands.example', 'https://admin.example']);
  assert.deepEqual(readConfig({ ...env, CORS_ORIGIN: 'http://localhost:3001' }).corsOrigins, ['http://localhost:3001']);
  assert.equal(readConfig({ ...env, NOSTR_ATTESTOR_PUBKEY: nip19.npubEncode(attestorPubkey) }).attestorPubkey, attestorPubkey);

  assert.throws(() => readConfig({ ...env, NOSTR_OFFER_KIND: '' }));
  assert.throws(() => readConfig({ ...env, NOSTR_RELAYS: 'ws://remote.example' }));
  assert.throws(() => readConfig({ ...env, CORS_ORIGINS: 'https://brands.example/path' }));
  assert.throws(() => readConfig({ ...env, CORS_ORIGINS: 'http://brands.example' }));
  const stagingSecret = Buffer.from('11'.repeat(32), 'hex');
  const stagingPubkey = getPublicKey(stagingSecret);
  const mainnetEnv = { ...env, NODE_ENV: 'production', APP_ENV: 'staging', PAYMENT_NETWORK: 'mainnet',
    PUBLIC_ORIGIN: 'https://api.example', NOSTR_RELAYS: 'wss://relay.example',
    NOSTR_ATTESTOR_PUBKEY: stagingPubkey, NOSTR_ATTESTOR_PRIVATE_KEY: nip19.nsecEncode(stagingSecret),
    SWAGGER_UI_USERNAME: 'docs', SWAGGER_UI_PASSWORD: 'random-local-test-password-12345',
    LE_ATTESTATION_SECRET: 'test-attestation-secret-0123456789' };
  assert.equal(readConfig(mainnetEnv).paymentEnabled, false);
  assert.equal(readConfig(mainnetEnv).paymentImplementation, 'lnurl-zap');
  assert.throws(() => readConfig({ ...mainnetEnv,
    NOSTR_RELAYS: Array.from({ length: 11 }, (_, index) => `wss://relay${index}.example`).join(',') }), /at most 10 relays/);
  assert.equal(readConfig({ ...mainnetEnv, PAYMENT_ENABLED: 'true' }).paymentEnabled, true);
  assert.throws(() => readConfig({ ...env, NODE_ENV: 'production' }), /PAYMENT_NETWORK=mainnet/);
  assert.throws(() => readConfig({ ...mainnetEnv, PAYMENT_NETWORK: 'regtest' }), /PAYMENT_NETWORK=mainnet/);
  assert.throws(() => readConfig({ ...mainnetEnv, LND_MACAROON: 'polar-secret' }), /must not configure Polar/);
  assert.throws(() => readConfig({ ...mainnetEnv, NOSTR_ATTESTOR_PRIVATE_KEY: undefined }), /requires an unlocked/);
  const productionDocs = readConfig({ ...mainnetEnv, APP_ENV: 'production', SWAGGER_UI_USERNAME: 'docs',
    SWAGGER_UI_PASSWORD: 'random-local-test-password-12345' }).docsAuth;
  assert.equal(productionDocs.readOnly, true);
  assert.throws(() => readConfig({ ...env, SWAGGER_UI_USERNAME: 'docs', SWAGGER_UI_PASSWORD: 'short' }), /at least 32 and at most 256/);
  assert.equal(matchOfferRoute('POST', '/api/offers').action, 'create');
  assert.equal(matchOfferRoute('POST', '/api/offers/abc/publish').action, 'publish');
});

test('HTTP routing returns JSON, validates auth, and creates an offer', async () => {
  const { service } = setup();
  const app = createApp({ service, verifyEvent: () => true, origin: 'http://localhost:3000', now: () => 1000 });
  const inject = (url, method, headers = {}, payload = '') => new Promise(resolve => {
    const request = Readable.from(payload ? [Buffer.from(payload)] : []);
    Object.assign(request, { url, method, headers });
    let status;
    app.emit('request', request, {
      setHeader() {}, writeHead(code) { status = code; },
      end(body) { resolve({ status, body: JSON.parse(body) }); }
    });
  });
  const { auth, args } = authFixture();
  const headers = { 'content-type': 'application/json', 'idempotency-key': args.idempotencyKey };
  assert.equal((await inject('/api/offers', 'POST', headers, args.rawBody.toString())).status, 401);
  const created = await inject('/api/offers', 'POST', { ...headers, authorization: header(auth) }, args.rawBody.toString());
  assert.equal(created.status, 201);
  assert.equal(created.body.creator_pubkey, pubkey);
  assert.equal((await inject(`/api/offers/${created.body.id}`, 'GET')).status, 404);
  assert.equal((await inject('/api/payments/test', 'GET')).status, 404);
  app.close();
});

test('health checks separate liveness from database readiness and enforce exact CORS origins', async () => {
  const { service } = setup();
  let ready = false;
  let readinessUnavailable = false;
  const errors = [];
  const app = createApp({ service, verifyEvent: () => true, origin: 'https://api.example',
    corsOrigins: ['https://brands.example'],
    readinessCheck: async () => {
      if (readinessUnavailable) throw new Error('database unavailable');
      return ready;
    },
    onError: error => errors.push(error) });
  const inject = (url, method = 'GET', headers = {}) => new Promise(resolve => {
    const request = Readable.from([]);
    Object.assign(request, { url, method, headers });
    let status;
    const responseHeaders = {};
    app.emit('request', request, {
      setHeader(name, value) { responseHeaders[name] = value; },
      writeHead(code) { status = code; },
      end(body) { resolve({ status, headers: responseHeaders, body: body ? JSON.parse(body) : null }); }
    });
  });

  const live = await inject('/health/live');
  assert.equal(live.status, 200);
  assert.deepEqual(live.body, { status: 'alive' });
  assert.equal((await inject('/health/ready')).status, 503);
  ready = true;
  assert.equal((await inject('/health/ready')).status, 200);
  readinessUnavailable = true;
  const unavailable = await inject('/health/ready');
  assert.equal(unavailable.status, 503);
  assert.deepEqual(unavailable.body, { status: 'not_ready', error: 'Required dependencies are unavailable.' });
  assert.equal(errors.length, 1);
  assert.equal((await inject('/health/live')).status, 200);
  const allowed = await inject('/health/live', 'GET', { origin: 'https://brands.example' });
  assert.equal(allowed.headers['Access-Control-Allow-Origin'], 'https://brands.example');
  const denied = await inject('/health/live', 'GET', { origin: 'https://attacker.example' });
  assert.equal(denied.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(denied.headers.Vary, 'Origin');
  const preflight = await inject('/health/live', 'OPTIONS', { origin: 'https://brands.example' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['Access-Control-Allow-Origin'], 'https://brands.example');
  const deniedPreflight = await inject('/health/live', 'OPTIONS', { origin: 'https://attacker.example' });
  assert.equal(deniedPreflight.status, 204);
  assert.equal(deniedPreflight.headers['Access-Control-Allow-Origin'], undefined);
  app.close();
});

test('Swagger documentation requires Basic Auth and production UI is read-only', async () => {
  const { service } = setup();
  const credentials = { username: 'docs', password: 'random-local-test-password-12345', readOnly: true };
  const app = createApp({ service, verifyEvent: () => true, origin: 'https://api.example', docsAuth: credentials });
  const inject = (url, headers = {}) => new Promise(resolve => {
    const request = Readable.from([]);
    Object.assign(request, { url, method: 'GET', headers });
    let status;
    const responseHeaders = {};
    let body = '';
    app.emit('request', request, {
      setHeader(name, value) { responseHeaders[name] = value; },
      writeHead(code, headers = {}) { status = code; Object.assign(responseHeaders, headers); },
      end(value) { body = value ?? ''; resolve({ status, headers: responseHeaders, body }); }
    });
  });
  const unauthorized = await inject('/docs/');
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers['WWW-Authenticate'], /^Basic realm=/);
  const docsRedirect = await inject('/docs');
  assert.equal(docsRedirect.status, 308);
  assert.equal(docsRedirect.headers.Location, '/docs/');
  assert.equal((await inject('/docs/openapi.json')).status, 401);

  const authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`;
  const page = await inject('/docs/', { authorization });
  assert.equal(page.status, 200);
  assert.match(page.headers['Content-Security-Policy'], /nonce-/);
  assert.match(page.body, /supportedSubmitMethods:\["get","head","options"\]/);
  const openApi = await inject('/docs/openapi.json', { authorization });
  assert.equal(openApi.status, 200);
  assert.match(openApi.headers['Content-Type'], /application\/json/);
  const asset = await inject('/docs/swagger-ui.css', { authorization });
  assert.equal(asset.status, 200);
  assert.match(asset.headers['Content-Type'], /text\/css/);
  app.close();
});

test('lightning webhook endpoint accepts signed Speed callbacks', async () => {
  const received = [];
  const store = {
    getOffer: async () => undefined,
    saveOfferDocument: async document => document,
    saveLightningWebhook: async entry => { received.push(entry); return entry; },
    async idempotent(scope, digest, work) {
      return work({ insertOffer: async offer => offer, getOfferForUpdate: async () => undefined, queueOffer: async offer => offer });
    }
  };
  const secret = 'wsec_c3BlZWQtd2ViaG9vay1zZWNyZXQ=';
  const service = createOfferService({ store, verifyEvent: () => true, kind: 9998, attestorPubkey, speedWebhookSecret: secret, now: () => 1000 });
  const app = createApp({ service, verifyEvent: () => true, origin: 'http://localhost:3000', now: () => 1000 });
  const inject = (url, method, headers = {}, payload = '') => new Promise(resolve => {
    const request = Readable.from(payload ? [Buffer.from(payload)] : []);
    Object.assign(request, { url, method, headers });
    let status;
    app.emit('request', request, { setHeader() {}, writeHead(code) { status = code; }, end(body) { resolve({ status, body: JSON.parse(body) }); } });
  });
  const payload = JSON.stringify({
    event_type: 'payment.paid',
    data: { object: { id: 'pi_123', metadata: { offer_id: 'contentport_offer_123' }, payment_method_options: { lightning: { id: 'lni_123' } } } }
  });
  const id = 'msg_123';
  const timestamp = '1000';
  const signature = createHmac('sha256', Buffer.from('c3BlZWQtd2ViaG9vay1zZWNyZXQ=', 'base64'))
    .update(`${id}.${timestamp}.${payload}`).digest('base64');
  assert.equal((await inject('/api/webhooks/lightning', 'POST', { 'content-type': 'application/json' }, payload)).status, 401);
  assert.equal((await inject('/api/webhooks/lightning', 'POST', { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': 'v1,bad' }, payload)).status, 401);
  const result = await inject('/api/webhooks/speed/lightning', 'POST', { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` }, payload);
  assert.equal(result.status, 200);
  assert.equal(result.body.received, true);
  assert.equal(result.body.provider, 'speed');
  assert.equal(result.body.eventType, 'payment.paid');
  assert.equal(result.body.offerId, 'offer_123');
  assert.equal(received.length, 1);
  assert.equal(received[0].provider, 'speed');
  assert.equal(received[0].paymentHash, 'lni_123');
  app.close();
});
test('real Nostr signature verification (requires installed nostr-tools)', async t => {
  let tools;
  try { tools = await import('nostr-tools/pure'); }
  catch (error) { if (error.code === 'ERR_MODULE_NOT_FOUND') { t.skip('nostr-tools installation was not approved'); return; } throw error; }
  const secret = tools.generateSecretKey();
  const signed = tools.finalizeEvent({ kind: 9998, created_at: 1000, tags: [], content: 'original' }, secret);
  assert.equal(tools.verifyEvent(JSON.parse(JSON.stringify(signed))), true);
  assert.equal(tools.verifyEvent({ ...JSON.parse(JSON.stringify(signed)), content: 'tampered' }), false);
});
