"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Input, Textarea, Select } from "@/components/ui/FormFields";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { createOffer, getMyOffer, getMyVideo, listMyVideos } from "@/lib/api";
import { CreateOfferPayload, OfferSummary } from "@/lib/types";
import { probeSigner, subscribeSigner, SignerProbe } from "@/lib/nostr";
import { SignInPanel } from "@/components/signer/SignInPanel";
import { canCreateOfferFromUploadedVideo } from "@/lib/offerAccess";
import { fiatMinorToSats, useBtcRate } from "@/lib/price";
import { loadCheckoutProvider, type CreatorCopy, type CreatorNotice } from "@/lib/checkout";
import {
  DEFAULT_LICENSE,
  DURATION_UNIT_OPTIONS,
  DurationUnit,
  EDIT_OPTIONS,
  LicenseEdits,
  LicenseScope,
  LicenseUsage,
  MAX_COUNT,
  USAGE_OPTIONS,
  describeDurationChoice,
  durationError,
  licenseDescription as generateDescription,
  licenseDetailLines,
  licenseError,
  licenseName,
  scopeFromLegacy,
} from "@/lib/licenseTerms";
import { DEFAULT_EXTRAS, LicenseBuilder, LicenseExtras, extrasFrom } from "@/components/offer/LicenseBuilder";
import { DocumentScrollGate } from "@/components/legal/DocumentScrollGate";
import { DeclarationDocument, confirmationFor, declarationConfigured, loadDeclaration } from "@/lib/declaration";

/** Everything the form edits except the license, which has its own state. */
type FormState = Omit<CreateOfferPayload, "license" | "licenseDescription">;

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  contentUrl: "",
  brandName: "",
  priceKes: 0,
  creatorLightningAddress: "",
};

type Errors = Partial<Record<keyof FormState | "licenseDuration" | "licenseDescription" | "licenseDetails" | "video", string>>;

const UNIT_START: Record<DurationUnit, string> = { days: "30", months: "3", years: "1" };

/** Statuses that mean a video already has an offer a brand can see or is about to. */
const ACTIVE_OFFER = new Set(["published", "licensing", "draft", "publishing"]);

/** Spec section 9/10 — validates, shows a preview, then publishes via lib/api.createOffer. */
export function OfferForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Arriving from a video card puts the selected video in the address. The form
  // then submits only its id, so the backend resolves the content reference and
  // fingerprint from the video record instead of trusting a pasted URL.
  const videoId = searchParams.get("videoId")?.trim() || null;
  // "Revise & republish": the taken-down offer whose terms pre-fill this form.
  const fromOfferId = searchParams.get("from")?.trim() || null;
  const [linkedVideo, setLinkedVideo] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Errors>({});
  const [step, setStep] = useState<"edit" | "preview">("edit");
  const [submitting, setSubmitting] = useState(false);
  const [signer, setSigner] = useState<SignerProbe | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Set once the linked video loads. When the video already carries an offer
  // (live or draft), re-creation is blocked so the creator can't publish a
  // duplicate for content that is already offered.
  const [existingOffer, setExistingOffer] = useState<OfferSummary | null>(null);
  // A creator enrolled with the configured checkout provider is paid through
  // it and does not need a Lightning Address. Until
  // that is known, the address stays required.
  const [enrolled, setEnrolled] = useState(false);
  // Wording supplied by the checkout provider for its enrolled creators.
  const [creatorCopy, setCreatorCopy] = useState<CreatorCopy | null>(null);
  const [creatorNotice, setCreatorNotice] = useState<CreatorNotice | null>(null);

  // License choices. The count is kept as typed text so the field can be
  // cleared while typing; it is validated before preview.
  const [durationUnit, setDurationUnit] = useState<DurationUnit | "perpetual">(
    DEFAULT_LICENSE.duration.unit,
  );
  const [durationCount, setDurationCount] = useState<string>(
    DEFAULT_LICENSE.duration.unit === "perpetual" ? "" : String(DEFAULT_LICENSE.duration.count),
  );
  const [usage, setUsage] = useState<LicenseUsage>(DEFAULT_LICENSE.usage);
  const [edits, setEdits] = useState<LicenseEdits>(DEFAULT_LICENSE.edits);
  const [extras, setExtras] = useState<LicenseExtras>(DEFAULT_EXTRAS);
  // The description is generated from the choices until the creator edits it.
  const [customDescription, setCustomDescription] = useState<string | null>(null);

  // Republishing: the offer being revised, and the creator's videos that can
  // carry the new offer (the same video, or a corrected upload). `replaces` is
  // true when the new offer will take the old one's place (a live or
  // taken-down offer); a licensed offer is only used as a template.
  const [revising, setRevising] = useState<{ id: string; title: string; withdrawn: boolean; replaces: boolean } | null>(null);
  const [videoChoices, setVideoChoices] = useState<{ id: string; title: string }[]>([]);

  // The deployment's rights declaration, when one is configured.
  const [declaration, setDeclaration] = useState<DeclarationDocument | null>(null);
  const [declarationError, setDeclarationError] = useState<string | null>(null);
  const [declarationChecked, setDeclarationChecked] = useState(false);

  const license: LicenseScope = useMemo(
    () => ({
      duration:
        durationUnit === "perpetual"
          ? { unit: "perpetual" }
          : { unit: durationUnit, count: Number(durationCount) },
      usage,
      edits,
      ...extras,
    }),
    [durationUnit, durationCount, usage, edits, extras],
  );
  const licenseDurationError = durationError(license.duration);
  const detailsError = licenseDurationError ? null : licenseError(license);
  const generatedDescription = licenseDurationError ? "" : generateDescription(license);
  const description = customDescription ?? generatedDescription;
  const name = licenseDurationError ? "" : licenseName(license);

  const rate = useBtcRate("KES");
  const satsEstimate =
    rate && form.priceKes > 0 ? fiatMinorToSats(Math.round(form.priceKes) * 100, rate.btc_price_minor) : null;

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function applyLicense(scope: LicenseScope) {
    setDurationUnit(scope.duration.unit);
    setDurationCount(scope.duration.unit === "perpetual" ? "" : String(scope.duration.count));
    setUsage(scope.usage);
    setEdits(scope.edits);
    setExtras(extrasFrom(scope));
  }

  useEffect(() => {
    if (step !== "preview" || !declarationConfigured() || declaration) return;
    let cancelled = false;
    setDeclarationError(null);
    loadDeclaration()
      .then((doc) => { if (!cancelled) setDeclaration(doc); })
      .catch((cause) => { if (!cancelled) setDeclarationError(cause instanceof Error ? cause.message : "The rights declaration could not be loaded."); });
    return () => { cancelled = true; };
  }, [step, declaration]);

  useEffect(() => {
    void probeSigner().then(setSigner);
    return subscribeSigner(setSigner);
  }, []);

  const signerPubkey = signer?.status === "connected" ? signer.pubkey : null;
  useEffect(() => {
    if (!signerPubkey) return;
    let cancelled = false;
    void (async () => {
      const provider = await loadCheckoutProvider();
      if (provider?.creatorNotice && !cancelled) {
        provider.creatorNotice(signerPubkey)
          .then((notice) => { if (!cancelled) setCreatorNotice(notice); })
          .catch(() => { /* A notice is optional. */ });
      }
      if (!provider?.isCreatorEnrolled || cancelled) return;
      try {
        const isEnrolled = await provider.isCreatorEnrolled(signerPubkey);
        if (!cancelled) {
          setEnrolled(isEnrolled);
          setCreatorCopy(isEnrolled ? provider.creatorCopy ?? null : null);
        }
      } catch {
        /* Unknown enrolment keeps the Lightning Address required. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signerPubkey]);

  // Only the authenticated creator can read their own video, so a foreign or
  // mistyped id fails here rather than at publish time.
  useEffect(() => {
    if (!videoId) {
      setLinkedVideo(null);
      setVideoError(
        "Upload a video first, then create the offer from that uploaded asset.",
      );
      return;
    }

    let cancelled = false;
    setVideoError(null);
    setLinkedVideo(null);
    getMyVideo(videoId)
      .then((owned) => {
        if (cancelled) return;
        setLinkedVideo({ id: owned.video.id, title: owned.video.title });
        setForm((prev) => ({
          ...prev,
          title: prev.title || owned.video.title,
          // Shown for context only. The server re-derives this value itself.
          contentUrl: owned.preview_url,
        }));
        // The live offer being revised is replaced, not duplicated.
        const existing = owned.offers.find((o) => ACTIVE_OFFER.has(o.status) && o.offer_id !== fromOfferId);
        setExistingOffer(existing ?? null);
      })
      .catch((cause) => {
        if (cancelled) return;
        setVideoError(
          cause instanceof Error
            ? cause.message
            : "That video could not be loaded.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [videoId, fromOfferId]);

  // Revise & republish: copy the creator's own earlier offer into the form so
  // they only change what the brand asked for. Waits for the signer so the
  // offer is only used as a template by the creator who made it.
  useEffect(() => {
    if (!fromOfferId || !signerPubkey) return;
    let cancelled = false;
    void (async () => {
      try {
        const previous = await getMyOffer(fromOfferId);
        if (cancelled || previous.creatorPubkey !== signerPubkey) return;
        setRevising({
          id: previous.offerId, title: previous.title, withdrawn: previous.status === "WITHDRAWN",
          replaces: (previous.status === "WITHDRAWN" || previous.status === "OPEN") && !previous.supersededBy,
        });
        setForm((prev) => ({
          ...prev,
          title: previous.title,
          description: previous.description,
          brandName: previous.brandName,
          priceKes: previous.price?.currency === "KES" ? Math.round(previous.price.amount_minor / 100) : prev.priceKes,
          creatorLightningAddress: previous.creatorLightningAddress ?? "",
        }));
        const scope = previous.license ?? scopeFromLegacy(previous.licenseDuration);
        applyLicense(scope);
        // Keep a hand-written description; regenerate one that was generated.
        setCustomDescription(
          previous.license && previous.licenseDescription === generateDescription(previous.license)
            ? null
            : previous.licenseDescription,
        );
      } catch {
        /* Without the template the creator simply fills the form in. */
      }
      try {
        const videos = await listMyVideos();
        if (cancelled) return;
        setVideoChoices(
          videos
            .filter((entry) => entry.video.status === "ready"
              && !entry.offers.some((o) => ACTIVE_OFFER.has(o.status) && o.offer_id !== fromOfferId))
            .map((entry) => ({ id: entry.video.id, title: entry.video.title })),
        );
      } catch {
        /* The current video stays selected. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fromOfferId, signerPubkey]);

  function chooseVideo(id: string) {
    const params = new URLSearchParams({ videoId: id, ...(fromOfferId ? { from: fromOfferId } : {}) });
    router.replace(`/create?${params.toString()}`);
  }

  function validate(): boolean {
    const next: Errors = {};

    if (!canCreateOfferFromUploadedVideo(videoId)) {
      next.contentUrl =
        "Upload a video first, then create the offer from that uploaded asset.";
      setErrors(next);
      return false;
    }

    if (!form.title.trim()) next.title = "Content title is required.";
    if (!form.description.trim()) next.description = "Description is required.";
    // A video-backed offer does not need a typed URL: the server resolves it.
    if (!linkedVideo && !/^https?:\/\/.+/.test(form.contentUrl.trim()))
      next.contentUrl = "Please enter a valid content URL.";
    if (Boolean(videoId) && !linkedVideo)
      next.contentUrl = videoError ?? "Waiting for your video to load.";
    if (!form.brandName.trim()) next.brandName = "Brand is required.";
    const address = form.creatorLightningAddress.trim();
    const validAddress = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(address);
    if (!enrolled && !validAddress)
      next.creatorLightningAddress =
        "Enter a public Lightning Address (name@domain) so brands can pay you.";
    if (enrolled && address && !validAddress)
      next.creatorLightningAddress =
        "Check the format (name@domain), or leave this empty.";
    if (!Number.isInteger(form.priceKes) || form.priceKes <= 0)
      next.priceKes = "Enter a price in whole Kenyan shillings.";
    if (licenseDurationError) next.licenseDuration = licenseDurationError;
    if (detailsError) next.licenseDetails = detailsError;
    if (!description.trim())
      next.licenseDescription = "License description is required.";
    else if (description.trim().length > 2000)
      next.licenseDescription = "Keep the license description under 2,000 characters.";

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function handlePreview(e: React.FormEvent) {
    e.preventDefault();
    if (validate()) setStep("preview");
  }

  async function handlePublish() {
    setSubmitting(true);
    setSubmitError(null);
    if (signer?.status !== "connected") {
      setSubmitError("Sign in to Anza above to publish this offer.");

      setSubmitting(false);
      return;
    }
    if (declarationConfigured() && (!declaration || !declarationChecked)) {
      setSubmitError("Read and confirm the rights declaration to publish.");
      setSubmitting(false);
      return;
    }
    try {
      const res = await createOffer({
        ...form,
        license,
        licenseDescription: description,
        videoId: linkedVideo ? linkedVideo.id : undefined,
        ...(declaration ? { declaration: confirmationFor(declaration) } : {}),
        ...(revising?.replaces ? { supersedes: revising.id } : {}),
      });
      // BACKEND TEAM: res.publicUrl is returned by POST /api/offers — we use
      // res.offerId directly since our route is always /offers/:offerId.
      router.push(`/offers/${res.offerId}`);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Something went wrong publishing this offer. Please try again.",
      );
      setSubmitting(false);
    }
  }

  if (!canCreateOfferFromUploadedVideo(videoId)) {
    return (
      <Card>
        <h2 className="mb-2 text-lg font-semibold text-text-primary">
          Uploads are required before creating an offer
        </h2>
        <p className="mb-5 text-sm text-text-secondary">
          Direct URL entry is disabled to keep offers tied to ANZA-hosted
          content and protect creator rights.
        </p>
        <Link
          href="/creator-profile"
          className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
        >
          Go to My Videos
        </Link>
      </Card>
    );
  }

  if (existingOffer) {
    return (
      <Card>
        <h2 className="mb-2 text-lg font-semibold text-text-primary">
          An offer already exists for this video
        </h2>
        <p className="mb-4 text-sm text-text-secondary">
          A licensing offer for{" "}
          <span className="font-medium">{linkedVideo?.title ?? "this video"}</span>{" "}
          already exists, so a new one cannot be created from it. To change it,
          take that offer down first, then choose Revise &amp; republish.
        </p>
        <Link
          href={`/offers/${existingOffer.offer_id}`}
          className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
        >
          View existing offer
        </Link>
      </Card>
    );
  }

  if (step === "preview") {
    return (
      <Card>
        <h2 className="mb-1 text-lg font-semibold text-text-primary">
          Preview offer
        </h2>
        <p className="mb-6 text-sm text-text-secondary">
          Check the details below before publishing. Publishing creates a
          public, shareable licensing offer. Once published it cannot be
          edited: to change it you take it down and republish.
        </p>

        <SignerBanner signer={signer} />

        <dl className="mb-6 min-w-0 space-y-4 rounded-lg bg-surface p-5">
          <PreviewRow label="Content title" value={form.title} />
          <PreviewRow label="Description" value={form.description} />
          <PreviewRow
            label="Content URL"
            value={
              linkedVideo
                ? `${form.contentUrl}  (resolved from your video at publish time)`
                : form.contentUrl
            }
          />
          <PreviewRow label="Brand" value={form.brandName} />
          {form.creatorLightningAddress.trim() && (
            <PreviewRow
              label="Creator Lightning Address"
              value={form.creatorLightningAddress}
            />
          )}
          <PreviewRow
            label="Price"
            value={`KES ${form.priceKes.toLocaleString()}`}
          />
          {enrolled && (
            <PreviewRow
              label="How you get paid"
              value={
                form.creatorLightningAddress.trim()
                  ? creatorCopy?.payoutSummaryWithLightning ?? "Through your payment provider, or Bitcoin to your Lightning Address if the brand pays that way"
                  : creatorCopy?.payoutSummary ?? "Through your payment provider"
              }
            />
          )}
          <PreviewRow label="License" value={name} />
          <PreviewRow label="Duration" value={describeDurationChoice(license.duration)} />
          <PreviewRow
            label="Usage"
            value={USAGE_OPTIONS.find((o) => o.value === usage)?.label ?? usage}
          />
          <PreviewRow
            label="Edits"
            value={EDIT_OPTIONS.find((o) => o.value === edits)?.label ?? edits}
          />
          {licenseDetailLines(license).map((line) => (
            <PreviewRow key={line.label} label={line.label} value={line.value} />
          ))}
          <PreviewRow label="License description" value={description} />
          {revising?.replaces && (
            <PreviewRow
              label="Replaces"
              value={`“${revising.title}”. Publishing takes it down, and anyone with its link is sent to this offer.`}
            />
          )}
        </dl>

        {declarationConfigured() && (
          <div className="mb-6">
            {declaration ? (
              <DocumentScrollGate
                title={declaration.title}
                version={declaration.version}
                body={declaration.body}
                confirmLabel="I confirm this declaration is true for this video and these terms."
                checked={declarationChecked}
                onCheckedChange={setDeclarationChecked}
              />
            ) : (
              <p className={`text-sm ${declarationError ? "font-medium text-red-600" : "text-text-secondary"}`}>
                {declarationError ?? "Loading the rights declaration…"}
              </p>
            )}
          </div>
        )}

        {submitError && (
          <p className="mb-4 text-sm font-medium text-red-600">{submitError}</p>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row">
          <Button
            variant="secondary"
            type="button"
            onClick={() => setStep("edit")}
            disabled={submitting}
          >
            Edit
          </Button>
          <Button
            type="button"
            fullWidth
            onClick={handlePublish}
            disabled={submitting || (declarationConfigured() && !declarationChecked)}
          >
            {submitting ? "Publishing…" : "Publish Offer"}
          </Button>
        </div>
      </Card>
    );
  }

  const usageOption = USAGE_OPTIONS.find((o) => o.value === usage);
  const editOption = EDIT_OPTIONS.find((o) => o.value === edits);
  // Keep the current video selectable even if it is not in the eligible list.
  const choices =
    linkedVideo && !videoChoices.some((v) => v.id === linkedVideo.id)
      ? [linkedVideo, ...videoChoices]
      : videoChoices;

  return (
    <Card>
      <form onSubmit={handlePreview} className="space-y-5">
        {creatorNotice && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm ${creatorNotice.tone === "warning"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-blue-200 bg-blue-50 text-blue-900"}`}
          >
            <p>{creatorNotice.message}</p>
            {creatorNotice.actionLabel && creatorNotice.actionUrl && /^https:\/\//.test(creatorNotice.actionUrl) && (
              <a
                href={creatorNotice.actionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block font-semibold underline"
              >
                {creatorNotice.actionLabel}
              </a>
            )}
          </div>
        )}
        {revising && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <p className="font-medium">
              {revising.withdrawn ? "Revising" : "Starting from"} “{revising.title}”
            </p>
            <p className="mt-1 text-emerald-800">
              {revising.replaces
                ? revising.withdrawn
                  ? "Your previous terms are filled in. Change only what the brand asked for, then publish. The new offer replaces the old one, and anyone with the old link is sent here."
                  : "Your previous terms are filled in. Change what you need, then publish. Publishing takes the current offer down and puts this one in its place."
                : "Your previous terms are filled in. Update the brand and anything else that is different, then publish."}
            </p>
          </div>
        )}

        {revising && choices.length > 0 && (
          <Select
            label="Video for this offer"
            value={linkedVideo?.id ?? videoId ?? ""}
            onChange={(e) => chooseVideo(e.target.value)}
          >
            {choices.map((video) => (
              <option key={video.id} value={video.id}>
                {video.title}
              </option>
            ))}
          </Select>
        )}
        {revising && (
          <p className="-mt-3 text-xs text-text-secondary">
            Keep the same video if only the terms change. If you made a corrected
            video, upload it from My Videos first and choose it here.
          </p>
        )}

        {videoId && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm">
            {linkedVideo ? (
              <>
                <p className="font-medium text-blue-900">
                  Creating an offer for “{linkedVideo.title}”
                </p>
                <p className="mt-1 text-blue-800">
                  Only the video id is sent. The backend looks up the canonical
                  reference and fingerprint, so this offer always points at the
                  asset you uploaded.
                </p>
              </>
            ) : (
              <p className="text-blue-900">
                {videoError ?? "Loading your video…"}
              </p>
            )}
          </div>
        )}

        <Input
          label="Content Title"
          placeholder="Summer Campaign Video"
          value={form.title}
          onChange={(e) => update("title", e.target.value)}
          error={errors.title}
        />

        <Textarea
          label="Description"
          placeholder="Short promotional video for social media featuring our latest product launch."
          value={form.description}
          onChange={(e) => update("description", e.target.value)}
          error={errors.description}
        />

        <Input
          label="Content URL"
          placeholder="https://res.cloudinary.com/..."
          hint={
            linkedVideo
              ? "Filled from your video. The backend re-resolves this reference and signs its fingerprint, so brands only ever see the watermarked preview."
              : "Use a publicly accessible image or video URL."
          }
          readOnly={Boolean(linkedVideo)}
          className={linkedVideo ? "bg-surface text-text-secondary" : ""}
          value={form.contentUrl}
          onChange={(e) => update("contentUrl", e.target.value)}
          error={errors.contentUrl}
        />

        <Input
          label="Brand"
          placeholder="Acme Kenya"
          value={form.brandName}
          onChange={(e) => update("brandName", e.target.value)}
          error={errors.brandName}
        />

        <Input
          label="Price (KES)"
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          placeholder="4000"
          value={form.priceKes || ""}
          onChange={(e) => update("priceKes", Number(e.target.value))}
          error={errors.priceKes}
          hint={
            // Enrolled creators are paid through their provider, so sats are
            // only mentioned when they also accept Bitcoin.
            enrolled && !form.creatorLightningAddress.trim()
              ? creatorCopy?.priceHint ?? "What the brand pays through your payment provider."
              : satsEstimate
                ? `≈ ${satsEstimate.toLocaleString()} sats at today's rate. Bitcoin buyers pay the live equivalent.`
                : "Bitcoin buyers pay the live sats equivalent."
          }
        />

        <Input
          label={enrolled ? "Lightning Address (optional)" : "Creator Lightning Address"}
          placeholder="creator@example.com"
          hint={
            enrolled
              ? creatorCopy?.lightningAddressHint ?? "Only add this if you also want to accept Bitcoin."
              : "Where Bitcoin payments are sent. It is included in your signed offer, so changing it later means publishing a new offer."
          }
          value={form.creatorLightningAddress}
          onChange={(e) => update("creatorLightningAddress", e.target.value)}
          error={errors.creatorLightningAddress}
        />

        <fieldset className="space-y-5 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold text-text-primary">
            License terms
          </legend>
          <p className="-mt-2 text-xs text-text-secondary">
            Choose how long, where, and how the brand may use your video. The
            license name and description are written for you from these choices.
          </p>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Select
              label="Duration"
              value={durationUnit}
              onChange={(e) => {
                const next = e.target.value as DurationUnit | "perpetual";
                setDurationUnit(next);
                // A sensible starting number for the new unit; the creator can
                // type any number (e.g. 3 years, 18 months).
                if (next !== "perpetual") setDurationCount(UNIT_START[next]);
              }}
            >
              {DURATION_UNIT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {durationUnit !== "perpetual" && (
              <Input
                label={`Number of ${durationUnit}`}
                type="number"
                min={1}
                max={MAX_COUNT[durationUnit]}
                step={1}
                inputMode="numeric"
                placeholder={durationUnit === "years" ? "3" : durationUnit === "months" ? "6" : "30"}
                value={durationCount}
                onChange={(e) => setDurationCount(e.target.value.replace(/[^0-9]/g, ""))}
                error={errors.licenseDuration}
                hint={
                  licenseDurationError
                    ? undefined
                    : `${describeDurationChoice(license.duration)} from the date of purchase.`
                }
              />
            )}
          </div>
          {durationUnit === "perpetual" && (
            <p className="-mt-3 text-xs text-text-secondary">
              No end date: the brand can use the video for as long as it wants,
              within the usage you choose below.
            </p>
          )}

          <div>
            <Select
              label="Usage (where the brand may use it)"
              value={usage}
              onChange={(e) => setUsage(e.target.value as LicenseUsage)}
            >
              {USAGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {usageOption && (
              <p className="mt-1.5 text-xs text-text-secondary">{usageOption.summary}</p>
            )}
          </div>

          <div>
            <Select
              label="Edits & AI"
              value={edits}
              onChange={(e) => setEdits(e.target.value as LicenseEdits)}
            >
              {EDIT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {editOption && (
              <p className="mt-1.5 text-xs text-text-secondary">{editOption.summary}</p>
            )}
            <p className="mt-1.5 text-xs text-text-secondary">
              Always protected: brands can never train AI on your face or voice,
              make a digital copy of you, or use AI to make you say or do
              something you didn’t.
            </p>
          </div>

          <LicenseBuilder value={extras} usage={usage} onChange={setExtras} error={errors.licenseDetails ?? null} />

          <div className="rounded-lg bg-surface px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
              License name
            </p>
            <p className="mt-0.5 text-sm font-semibold text-text-primary">
              {name || "Enter a duration to see the license name"}
            </p>
          </div>

          <div>
            <Textarea
              label="License Description"
              rows={10}
              value={description}
              onChange={(e) => setCustomDescription(e.target.value)}
              error={errors.licenseDescription}
              hint="Written from your choices above. You can edit the wording if you need to."
            />
            {customDescription !== null && generatedDescription && (
              <button
                type="button"
                onClick={() => setCustomDescription(null)}
                className="mt-1.5 text-xs font-semibold text-brand hover:underline"
              >
                Reset to the wording for my choices
              </button>
            )}
          </div>
        </fieldset>

        <Button type="submit" fullWidth>
          Preview Offer →
        </Button>
      </form>
    </Card>
  );
}
function SignerBanner({ signer }: { signer: SignerProbe | null }) {
  if (signer === null) {
    return (
      <div className="mb-5 rounded-lg border border-border bg-surface px-4 py-3 text-sm">
        Checking your sign-in…
      </div>
    );
  }

  if (signer.status === "connected") {
    return (
      <div className="mb-5 flex items-center gap-2 rounded-lg border border-success bg-success-bg px-4 py-3 text-sm">
        <span className="h-2 w-2 rounded-full bg-success" />
        Publishing as{" "}
        <code className="font-mono text-xs">
          {signer.pubkey.slice(0, 8)}…{signer.pubkey.slice(-6)}
        </code>
      </div>
    );
  }

  return (
    <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-4 text-sm">
      <p className="mb-3 font-medium text-amber-800">Sign in to sign and publish this offer.</p>
      <SignInPanel locked={signer.status === "locked"} />
    </div>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
        {label}
      </dt>
      <dd className="mt-0.5 min-w-0 whitespace-pre-line text-sm text-text-primary [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
