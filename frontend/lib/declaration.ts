/**
 * Optional rights declaration a creator confirms when publishing an offer
 * ("I own or have cleared everything in this video...").
 *
 * The deployment publishes the text at NEXT_PUBLIC_OFFER_DECLARATION_URL as JSON:
 *   { title, version, sha256, body, effectiveDate? }
 * where sha256 is the hex SHA-256 of the UTF-8 body. The backend is configured
 * with the same version and hash (OFFER_DECLARATION_VERSION / _SHA256) and
 * refuses offers that confirm anything else. Without the URL, no declaration
 * is shown and none is sent.
 */

import type { DeclarationConfirmation } from "./licenseTerms";

export interface DeclarationDocument {
  title: string;
  version: string;
  sha256: string;
  body: string;
  effectiveDate?: string;
}

const URL_SETTING = process.env.NEXT_PUBLIC_OFFER_DECLARATION_URL?.trim() || "";

export const declarationConfigured = () => Boolean(URL_SETTING);

async function sha256Text(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Loads the current declaration and checks that the text matches its hash, so
 * the creator confirms exactly the words they were shown.
 */
export async function loadDeclaration(): Promise<DeclarationDocument | null> {
  if (!URL_SETTING) return null;
  const response = await fetch(URL_SETTING, { headers: { Accept: "application/json" }, cache: "no-store" });
  if (!response.ok) throw new Error("The rights declaration could not be loaded. Please try again.");
  const doc = (await response.json()) as Partial<DeclarationDocument>;
  if (typeof doc.body !== "string" || typeof doc.version !== "string" || typeof doc.sha256 !== "string") {
    throw new Error("The rights declaration could not be read.");
  }
  if ((await sha256Text(doc.body)) !== doc.sha256) {
    throw new Error("The rights declaration did not load correctly. Refresh the page and try again.");
  }
  return { title: doc.title || "Rights declaration", version: doc.version, sha256: doc.sha256, body: doc.body,
    ...(doc.effectiveDate ? { effectiveDate: doc.effectiveDate } : {}) };
}

export const confirmationFor = (doc: DeclarationDocument): DeclarationConfirmation => ({
  version: doc.version, sha256: doc.sha256, accepted: true,
});
