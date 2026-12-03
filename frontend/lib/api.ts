import {
  CreateOfferPayload,
  CreateOfferResponse,
  DiscoveryListing,
  Offer,
  OfferStatusResponse,
  OwnedVideo,
  PaymentRequestResponse,
  PurchaseStatusResponse,
  UploadAuthorization,
  VideoRegistrationInput,
  VideoRecord,
} from "./types";
import { DeclarationConfirmation, LicenseDuration, LicenseScope, cleanLicense, nameForTerms, toSignedDuration } from "./licenseTerms";
import { sha256Hex, signHttpAuthorization, signOfferEvent } from "./nostr";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

type Method = "GET" | "POST" | "DELETE";

type BackendOffer = {
  id: string;
  creator_pubkey: string;
  terms: {
    title?: string; description?: string; brand: string; content_url: string;
    content_sha256: string; amount_sats?: number; usage_rights: string;
    price?: { currency: string; amount_minor: number };
    lightning_address?: string;
    duration: LicenseDuration;
    license?: LicenseScope;
    declaration?: DeclarationConfirmation;
    supersedes?: string;
  };
  status: "draft" | "publishing" | "published" | "licensing" | "licensed" | "withdrawn";
  withdrawn_at?: number;
  withdrawn_reason?: Offer["withdrawnReason"];
  superseded_by?: string | null;
  event_id: string | null;
  license_event_id?: string;
  licensed_at?: string | number;
  video_id?: string;
  preview_url?: string;
  thumbnail_url?: string | null;
  payment?: { status?: "pending" | "settled" | "attested"; settled_at?: number; purchase_id?: string; purchaseId?: string };
};

function idempotencyKey() { return crypto.randomUUID().replaceAll("-", ""); }
function apiUrl(path: string) { return `${API_BASE_URL.replace(/\/$/, "")}${path}`; }
async function errorMessage(response: Response): Promise<string> {
  try { return (await response.json())?.error?.message ?? "The request could not be completed."; }
  catch { return "The request could not be completed."; }
}
async function signedRequest<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const url = apiUrl(path);
  const rawBody = body === undefined ? "" : JSON.stringify(body);
  const key = method === "POST" ? idempotencyKey() : undefined;
  const authorization = await signHttpAuthorization({ method, url, body: rawBody, idempotencyKey: key });
  const response = await fetch(url, {
    method,
    headers: { Authorization: authorization, ...(key ? { "Idempotency-Key": key, "Content-Type": "application/json" } : {}) },
    ...(method === "POST" ? { body: rawBody } : {}),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<T>;
}
export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "--:--";
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}
// The backend derives the same shape, so creators are identified the same way
// everywhere. There is no profile resolver to resolve a display name from.
export const creatorHandle = (pubkey: string) =>
  `${pubkey.slice(0, 8)}…${pubkey.slice(-6)}`;

/**
 * Builds the POST /offers body. With a videoId the server resolves the canonical
 * media reference and fingerprint itself, so no content reference is sent. Without
 * one the browser must supply both fields, and there is nothing else to fingerprint.
 */
async function offerDraftFrom(payload: CreateOfferPayload) {
  // Prices are entered in whole Kenyan shillings and signed in cents. A Lightning
  // Address is only included when the creator wants to accept Bitcoin too.
  const lightningAddress = payload.creatorLightningAddress.trim();
  const base = {
    title: payload.title.trim(), description: payload.description.trim(),
    brand: payload.brandName.trim(),
    price: { currency: "KES", amount_minor: Math.round(payload.priceKes) * 100 },
    // The curated choices and the day count the license end date comes from
    // are signed together; the backend rejects them if they disagree.
    usage_rights: payload.licenseDescription.trim(), duration: toSignedDuration(payload.license.duration),
    license: cleanLicense(payload.license),
    ...(lightningAddress ? { lightning_address: lightningAddress } : {}),
    ...(payload.declaration ? { declaration: payload.declaration } : {}),
    ...(payload.supersedes ? { supersedes: payload.supersedes } : {}),
  };
  if (payload.videoId) return { ...base, video_id: payload.videoId };
  const content_url = payload.contentUrl.trim();
  return { ...base, content_url, content_sha256: await sha256Hex(content_url) };
}
function fromBackend(offer: BackendOffer): Offer {
  // Anyone but the creator gets only the stub of a taken-down offer.
  if (!offer.terms) {
    return { offerId: offer.id, title: "Offer no longer available", description: "", contentUrl: "", brandName: "",
      priceSats: null, price: null, licenseName: "", license: null, licenseDuration: { type: "perpetual" },
      licenseDescription: "", status: "WITHDRAWN", unavailable: true, nostrEventId: "", creatorHandle: "", creatorPubkey: "",
      ...(offer.withdrawn_at ? { withdrawnAt: offer.withdrawn_at } : {}),
      ...(offer.superseded_by ? { supersededBy: offer.superseded_by } : {}) };
  }
  return {
    ...(offer.withdrawn_reason ? { withdrawnReason: offer.withdrawn_reason } : {}),
    ...(offer.superseded_by ? { supersededBy: offer.superseded_by } : {}),
    ...(offer.terms.supersedes ? { supersedes: offer.terms.supersedes } : {}), offerId: offer.id, title: offer.terms.title || "Untitled Content", description: offer.terms.description || offer.terms.usage_rights,
    contentUrl: offer.terms.content_url, preview_url: offer.preview_url, thumbnail_url: offer.thumbnail_url, brandName: offer.terms.brand,
    priceSats: offer.terms.amount_sats ?? null, price: offer.terms.price ?? null,
    creatorLightningAddress: offer.terms.lightning_address,
    licenseName: nameForTerms(offer.terms.license, offer.terms.duration), license: offer.terms.license ?? null,
    licenseDuration: offer.terms.duration, licenseDescription: offer.terms.usage_rights,
    ...(offer.video_id ? { videoId: offer.video_id } : {}),
    ...(offer.withdrawn_at ? { withdrawnAt: offer.withdrawn_at } : {}),
    // A license signed but still awaiting relay publication is already issued,
    // so the buyer can download while "licensing" settles to "licensed".
    status: offer.status === "withdrawn" ? "WITHDRAWN"
      : offer.status === "licensed" || (offer.status === "licensing" && offer.license_event_id) ? "LICENSED"
      : offer.payment?.status === "attested" ? "PAYMENT_ATTESTED"
      : offer.payment?.status === "settled" ? "PAYMENT_SETTLED" : offer.payment?.status === "pending" ? "PAYMENT_PENDING" : "OPEN",
    nostrEventId: offer.event_id ?? "Pending relay acknowledgement",
    ...(offer.payment?.settled_at ? { paymentSettledAt: offer.payment.settled_at } : {}),
    ...(offer.licensed_at ? { licensedAt: offer.licensed_at } : {}),
    ...(offer.license_event_id ? { licenseNostrEventId: offer.license_event_id } : {}),
    ...(offer.payment?.purchase_id ? { purchaseId: offer.payment.purchase_id } : {}),
    ...(offer.payment?.purchaseId ? { purchaseId: offer.payment.purchaseId } : {}),
    creatorHandle: creatorHandle(offer.creator_pubkey), creatorPubkey: offer.creator_pubkey };
}
async function waitForPublication(offerId: string): Promise<BackendOffer> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const offer = await signedRequest<BackendOffer>("GET", `/offers/${offerId}`);
    if (offer.status === "published") return offer;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Your offer was queued but the relay has not acknowledged it yet. Please try again shortly.");
}
export async function createOffer(payload: CreateOfferPayload): Promise<CreateOfferResponse> {
  const draft = await signedRequest<BackendOffer>("POST", "/offers", await offerDraftFrom(payload));
  // Sign the terms the SERVER resolved, not a local reconstruction. For a
  // video-backed offer the backend replaced the content reference and
  // fingerprint, and a mismatched event is rejected at publish with 400.
  const event = await signOfferEvent({ kind: Number(process.env.NEXT_PUBLIC_NOSTR_OFFER_KIND ?? "9998"),
    terms: draft.terms, attestorPubkey: process.env.NEXT_PUBLIC_NOSTR_ATTESTOR_PUBKEY ?? "" });
  await signedRequest<BackendOffer>("POST", `/offers/${draft.id}/publish`, event);
  const published = await waitForPublication(draft.id);
  return { offerId: published.id, status: "OPEN", nostrEventId: published.event_id ?? event.id, publicUrl: `/offers/${published.id}` };
}

/**
 * Publishes an offer that already exists as a draft, using the terms the server
 * already stored. The creator never re-enters terms they have already submitted,
 * and the signature covers the stored terms rather than a local copy.
 */
export async function publishOffer(offerId: string): Promise<CreateOfferResponse> {
  const draft = await signedRequest<BackendOffer>("GET", `/offers/${offerId}`);
  const event = await signOfferEvent({ kind: Number(process.env.NEXT_PUBLIC_NOSTR_OFFER_KIND ?? "9998"),
    terms: draft.terms, attestorPubkey: process.env.NEXT_PUBLIC_NOSTR_ATTESTOR_PUBKEY ?? "" });
  await signedRequest<BackendOffer>("POST", `/offers/${offerId}/publish`, event);
  const published = await waitForPublication(offerId);
  return { offerId: published.id, status: "OPEN", nostrEventId: published.event_id ?? event.id, publicUrl: `/offers/${published.id}` };
}

/**
 * Takes a published offer down. Brands can no longer find or buy it, and its
 * link says it was taken down. A signed offer cannot be edited, so to change
 * it the creator publishes a new offer (see the "Revise & republish" flow).
 */
export async function withdrawOffer(offerId: string, reason?: Offer["withdrawnReason"]): Promise<void> {
  await signedRequest<BackendOffer>("POST", `/offers/${offerId}/withdraw`, reason ? { reason } : undefined);
}

// ---------------------------------------------------------------------------
// Content layer. Every call below is authenticated with the creator's Nostr
// signer; the backend derives the owner from that signature, so no creator key
// is ever sent from the browser.
// ---------------------------------------------------------------------------

/** Authorises one direct browser-to-Cloudinary upload. */
export function authorizeUpload(): Promise<UploadAuthorization> {
  return signedRequest<UploadAuthorization>("POST", "/videos/upload-authorization");
}

/** Registers an asset the browser already uploaded, and returns the stored record. */
export function registerVideo(input: VideoRegistrationInput): Promise<OwnedVideo> {
  return signedRequest<OwnedVideo>("POST", "/videos", input);
}

/** The authenticated creator's own videos, each with its authoritative offers. */
export async function listMyVideos(): Promise<OwnedVideo[]> {
  return (await signedRequest<{ videos: OwnedVideo[] }>("GET", "/videos")).videos;
}

export async function getMyVideo(videoId: string): Promise<OwnedVideo> {
  return signedRequest<OwnedVideo>("GET", `/videos/${videoId}`);
}

/** Deletes an owned video that no offer references. */
export function deleteVideo(videoId: string): Promise<{ id: string; deleted: true }> {
  return signedRequest("DELETE", `/videos/${videoId}`);
}

/** Brand discovery. Public: needs no credentials. */
export async function discoverOffers(): Promise<DiscoveryListing[]> {
  const response = await fetch(apiUrl("/offers"));
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json() as { offers: DiscoveryListing[] }).offers;
}
export async function getOffer(offerId: string): Promise<Offer> {
  const response = await fetch(apiUrl(`/offers/${offerId}`));
  if (!response.ok) throw new Error(await errorMessage(response));
  return fromBackend(await response.json() as BackendOffer);
}

/**
 * Reads an offer with the creator's signature. Required for a draft, which is
 * private to its owner until the licensing engine publishes it.
 */
export function getMyOffer(offerId: string): Promise<Offer> {
  return signedRequest<BackendOffer>("GET", `/offers/${offerId}`).then(fromBackend);
}
function purchaseCredentials(offerId: string) {
  const key = `anza:purchase:${offerId}`;
  const previous = sessionStorage.getItem(key);
  if (previous) {
    const value = JSON.parse(previous) as { idempotencyKey: string; accessToken: string };
    if (/^[0-9a-f]{32}$/.test(value.idempotencyKey) && /^[0-9a-f]{64}$/.test(value.accessToken)) return value;
  }
  const value = {
    idempotencyKey: crypto.randomUUID().replaceAll("-", ""),
    accessToken: `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", ""),
  };
  sessionStorage.setItem(key, JSON.stringify(value));
  return value;
}
function purchaseMetadataKey(offerId: string) {
  return `anza:purchase:meta:${offerId}`;
}
export function storePurchaseId(offerId: string, purchaseId: string) {
  if (typeof window === "undefined") return;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(purchaseId)) return;
  try {
    sessionStorage.setItem(purchaseMetadataKey(offerId), JSON.stringify({ purchaseId }));
  } catch {
    /* ignore */
  }
}
export function getStoredPurchaseId(offerId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(purchaseMetadataKey(offerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { purchaseId?: string };
    if (parsed && typeof parsed.purchaseId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(parsed.purchaseId)) {
      return parsed.purchaseId;
    }
  } catch {
    /* ignore */
  }
  return null;
}
/**
 * Persist a download grant token issued by the backend during license
 * attestation. The token is consumed directly by the offer page without
 * requiring a separate issueDownloadGrant round-trip.
 */
export function persistDownloadGrant(offerId: string, grantToken: string, expiresAt: number | null) {
  if (typeof window === "undefined") return;
  if (!/^[0-9a-f]{64}$/.test(grantToken)) return;
  try {
    sessionStorage.setItem(downloadGrantKey(offerId), JSON.stringify({ grantToken, expiresAt }));
  } catch {
    /* ignore */
  }
}
export function getStoredDownloadGrant(offerId: string): { grantToken: string; expiresAt: number | null } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(downloadGrantKey(offerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { grantToken?: string; expiresAt?: number | null };
    if (parsed && typeof parsed.grantToken === "string" && /^[0-9a-f]{64}$/.test(parsed.grantToken)) {
      return { grantToken: parsed.grantToken, expiresAt: parsed.expiresAt ?? null };
    }
  } catch {
    /* ignore */
  }
  return null;
}
function downloadGrantKey(offerId: string) {
  return `anza:download-grant:${offerId}`;
}
export async function createPaymentRequest(offerId: string): Promise<PaymentRequestResponse> {
  const credentials = purchaseCredentials(offerId);
  const response = await fetch(apiUrl(`/offers/${offerId}/payment`), {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": credentials.idempotencyKey,
      "X-Purchase-Token": credentials.accessToken },
    body: "{}",
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<PaymentRequestResponse>;
}
export async function getPurchaseStatus(purchaseId: string, offerId: string): Promise<PurchaseStatusResponse> {
  const credentials = purchaseCredentials(offerId);
  const response = await fetch(apiUrl(`/purchases/${purchaseId}/status`), {
    headers: { "X-Purchase-Token": credentials.accessToken },
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<PurchaseStatusResponse>;
}
export async function getOfferStatus(offerId: string): Promise<OfferStatusResponse> {
  const response = await fetch(apiUrl(`/offers/${offerId}/status`));
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<OfferStatusResponse>;
}

export async function issueDownloadGrant(purchaseId: string, offerId: string): Promise<{ grantToken: string; expiresAt: number }> {
  const credentials = purchaseCredentials(offerId);
  const response = await fetch(apiUrl(`/purchases/${purchaseId}/download-grant`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": credentials.idempotencyKey,
      "X-Purchase-Token": credentials.accessToken,
    },
    body: "{}",
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

/** Download grant for a buyer who paid through an external checkout provider. */
export async function issueExternalDownloadGrant(offerId: string, credential: string): Promise<{ grantToken: string; expiresAt: number }> {
  const response = await fetch(apiUrl(`/purchases/${offerId}/download-grant`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey(),
      "X-External-Credential": credential,
    },
    body: "{}",
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

export async function consumeDownloadGrant(grantToken: string): Promise<{ url: string; expiresAt: number }> {
  const response = await fetch(apiUrl(`/downloads/${grantToken}`));
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

