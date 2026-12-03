/**
 * Curated license terms: the single source of truth for what a creator can
 * choose, how a license is named, and the plain-English description brands read.
 *
 * A license is three core choices:
 *   - Duration: a number of days, months or years, or perpetual (no end date).
 *   - Usage: where the brand may use the video. Each tier includes every tier
 *     before it (social -> + website -> + paid ads -> all media).
 *   - Edits: standard edits only (default), or AI-assisted edits of this video.
 * plus optional detail: territory, exclusivity, ads through the creator's own
 * account, attribution, approval before publishing, restricted categories,
 * uncleared third-party elements and special conditions. An absent detail keeps
 * its conservative default (worldwide, non-exclusive, no creator-account ads...).
 * Some AI uses are never allowed, whatever is chosen (see ALWAYS_PROHIBITED).
 *
 * The backend signs these choices into the offer terms as `license`, plus the
 * day count (`duration`) the license end date is computed from. A month is 30
 * days and a year is 365 days; the backend rejects terms where they disagree.
 */

export type DurationUnit = "days" | "months" | "years";
export type LicenseDurationChoice =
  | { unit: DurationUnit; count: number }
  | { unit: "perpetual" };
export type LicenseUsage = "organic_social" | "owned_channels" | "paid_digital" | "all_media";
export type LicenseEdits = "standard" | "ai_assisted";

export type Territory =
  | { type: "worldwide" | "kenya" | "east_africa" | "africa" }
  | { type: "countries"; countries: string[] };
export type Exclusivity =
  | { type: "none" }
  | { type: "category"; category: string; period_days?: number }
  | { type: "full"; period_days?: number };
export type RestrictedCategory =
  | "political" | "religious" | "alcohol" | "gambling" | "tobacco_vaping" | "adult" | "competitors";

export interface LicenseScope {
  duration: LicenseDurationChoice;
  usage: LicenseUsage;
  edits: LicenseEdits;
  /** Absent: worldwide. */
  territory?: Territory;
  /** Absent: non-exclusive. */
  exclusivity?: Exclusivity;
  /** Paid ads through the creator's own account. Absent: not allowed. */
  creator_account_ads?: boolean;
  attribution?: { required: false } | { required: true; credit: string };
  approval?: { required: false } | { required: true; response_days: number };
  restricted_categories?: RestrictedCategory[];
  competitors?: string;
  third_party_exclusions?: string;
  special_conditions?: string;
}

/** Signed rights-declaration confirmation (see lib/declaration.ts). */
export interface DeclarationConfirmation {
  version: string;
  sha256: string;
  accepted: true;
}

/** The signed day count. */
export type LicenseDuration = { type: "fixed"; days: number } | { type: "perpetual" };

export const UNIT_DAYS: Record<DurationUnit, number> = { days: 1, months: 30, years: 365 };
export const MAX_DAYS = 36500;
/** Largest count allowed for each unit (100 years). */
export const MAX_COUNT: Record<DurationUnit, number> = { days: 36500, months: 1216, years: 100 };

export const DEFAULT_LICENSE: LicenseScope = {
  duration: { unit: "days", count: 30 },
  usage: "organic_social",
  edits: "standard",
};

export const DURATION_UNIT_OPTIONS: { value: DurationUnit | "perpetual"; label: string }[] = [
  { value: "days", label: "Days" },
  { value: "months", label: "Months" },
  { value: "years", label: "Years" },
  { value: "perpetual", label: "Perpetual (no end date)" },
];

export const USAGE_OPTIONS: {
  value: LicenseUsage;
  label: string;
  short: string;
  /** One line shown under the dropdown. */
  summary: string;
  /** Sentence used in the license description. */
  rights: string;
}[] = [
  {
    value: "organic_social",
    label: "Social media only",
    short: "Social Media",
    summary: "Regular posts on the brand's own social media accounts. No paid ads.",
    rights:
      "The brand may post this video as regular (unpaid) posts on its own social media accounts. Paid advertising, boosted posts and ads run through the creator's account are not included.",
  },
  {
    value: "owned_channels",
    label: "Social media + website",
    short: "Social + Website",
    summary: "Social media, plus the brand's website, online store, emails and app. No paid ads.",
    rights:
      "The brand may use this video in regular (unpaid) posts on its own social media accounts, and on its own website, online store, email newsletters and app. Paid advertising is not included.",
  },
  {
    value: "paid_digital",
    label: "Social + website + paid online ads",
    short: "Paid Online Ads",
    summary: "Everything above, plus paid and boosted ads online (social ads, YouTube and other online video ads).",
    rights:
      "The brand may use this video on its own social media accounts, website, online store, email newsletters and app, and in paid online advertising: paid and boosted social media ads, YouTube and other online video ads. Running ads through the creator's own account needs the creator's separate permission. TV, cinema, billboards and print are not included.",
  },
  {
    value: "all_media",
    label: "All media (incl. TV commercials & billboards)",
    short: "All Media",
    summary: "Everything above, plus TV commercials (TVC), cinema, billboards, in-store screens and print.",
    rights:
      "The brand may use this video in all media: its own social media accounts, website, online store, email newsletters and app; paid online advertising; and TV commercials (TVC), cinema, billboards and other outdoor advertising, in-store screens and print. Running ads through the creator's own account needs the creator's separate permission.",
  },
];

export const EDIT_OPTIONS: {
  value: LicenseEdits;
  label: string;
  summary: string;
  rights: string;
}[] = [
  {
    value: "standard",
    label: "Standard edits only",
    summary: "Trim, crop, resize, add captions, logos, music and text. No AI changes to the creator's face, voice or words.",
    rights:
      "The brand may make standard edits: trimming, cropping, resizing, colour correction, and adding captions, logos, music and text. The brand may not use AI to change the creator's face, body, voice or words.",
  },
  {
    value: "ai_assisted",
    label: "AI-assisted edits allowed",
    summary: "Standard edits, plus AI translation, dubbing and retouching of this video. What the creator says must keep its meaning.",
    rights:
      "The brand may make standard edits (trimming, cropping, resizing, colour correction, and adding captions, logos, music and text), and may use AI tools on this video only to translate or dub it and to retouch it. Translations and dubbing must keep the meaning of what the creator says.",
  },
];

export const TERRITORY_OPTIONS: { value: Territory["type"]; label: string }[] = [
  { value: "worldwide", label: "Worldwide" },
  { value: "kenya", label: "Kenya only" },
  { value: "east_africa", label: "East African Community (EAC) countries" },
  { value: "africa", label: "Africa" },
  { value: "countries", label: "Specific countries" },
];

export const EXCLUSIVITY_OPTIONS: { value: Exclusivity["type"]; label: string; summary: string }[] = [
  { value: "none", label: "Non-exclusive", summary: "You can license this video to other brands too." },
  { value: "category", label: "Category-exclusive", summary: "You won't license it to another brand in one category (e.g. skincare)." },
  { value: "full", label: "Exclusive", summary: "You won't license this video to anyone else. You can't offer it again until exclusivity ends." },
];

export const RESTRICTED_OPTIONS: { value: RestrictedCategory; label: string }[] = [
  { value: "political", label: "Political content or campaigns" },
  { value: "religious", label: "Religious content" },
  { value: "alcohol", label: "Alcohol" },
  { value: "gambling", label: "Gambling and betting" },
  { value: "tobacco_vaping", label: "Tobacco and vaping" },
  { value: "adult", label: "Adult content" },
  { value: "competitors", label: "Competitors of my other brand partners" },
];

export const ALWAYS_PROHIBITED =
  "In every case the brand may not: use this video, or the creator's face or voice, to train AI models; create a digital replica, avatar or voice clone of the creator; or use AI to make new content showing the creator saying or doing anything they did not say or do in this video.";

const usageOption = (usage: LicenseUsage) => USAGE_OPTIONS.find((o) => o.value === usage) ?? USAGE_OPTIONS[0];
const editOption = (edits: LicenseEdits) => EDIT_OPTIONS.find((o) => o.value === edits) ?? EDIT_OPTIONS[0];

const UNIT_SINGULAR: Record<DurationUnit, string> = { days: "day", months: "month", years: "year" };
const UNIT_TITLE: Record<DurationUnit, string> = { days: "Day", months: "Month", years: "Year" };

/** Signed day count for a duration choice (null for perpetual). */
export function durationDays(choice: LicenseDurationChoice): number | null {
  return choice.unit === "perpetual" ? null : choice.count * UNIT_DAYS[choice.unit];
}

export function toSignedDuration(choice: LicenseDurationChoice): LicenseDuration {
  const days = durationDays(choice);
  return days === null ? { type: "perpetual" } : { type: "fixed", days };
}

/** A problem with the duration the creator typed, or null when it is valid. */
export function durationError(choice: LicenseDurationChoice): string | null {
  if (choice.unit === "perpetual") return null;
  if (!Number.isInteger(choice.count) || choice.count < 1) return "Enter a whole number of 1 or more.";
  if ((durationDays(choice) ?? 0) > MAX_DAYS) return "A license can last at most 100 years. Choose Perpetual for no end date.";
  return null;
}

/** "3 years (1,095 days)", "30 days", or "Perpetual". */
export function describeDurationChoice(choice: LicenseDurationChoice): string {
  if (choice.unit === "perpetual") return "Perpetual";
  const unit = choice.count === 1 ? UNIT_SINGULAR[choice.unit] : choice.unit;
  const base = `${choice.count.toLocaleString("en-GB")} ${unit}`;
  if (choice.unit === "days") return base;
  return `${base} (${(durationDays(choice) ?? 0).toLocaleString("en-GB")} days)`;
}

/** The license name brands see, e.g. "3-Year · Paid Online Ads". */
export function licenseName(scope: LicenseScope): string {
  const usage = usageOption(scope.usage).short;
  const edits = scope.edits === "ai_assisted" ? " · AI Edits Allowed" : "";
  if (scope.duration.unit === "perpetual") {
    return scope.usage === "all_media" ? `Full Buyout (Perpetual · All Media)${edits}` : `Perpetual · ${usage}${edits}`;
  }
  return `${scope.duration.count.toLocaleString("en-GB")}-${UNIT_TITLE[scope.duration.unit]} · ${usage}${edits}`;
}

const plural = (n: number, unit: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? unit : `${unit}s`}`;

/** "6 months (180 days)", "2 years (730 days)" or "45 days". */
export function describeDays(days: number): string {
  if (days % 365 === 0) return `${plural(days / 365, "year")} (${days.toLocaleString("en-GB")} days)`;
  if (days % 30 === 0 && days >= 60) return `${plural(days / 30, "month")} (${days.toLocaleString("en-GB")} days)`;
  return plural(days, "day");
}

export function describeTerritory(scope: LicenseScope): string {
  const t = scope.territory;
  if (!t) return "Worldwide";
  if (t.type === "countries") return `These countries only: ${t.countries.join(", ")}`;
  return TERRITORY_OPTIONS.find((o) => o.value === t.type)?.label ?? "Worldwide";
}

export function describeExclusivity(scope: LicenseScope): string {
  const e = scope.exclusivity;
  if (!e || e.type === "none") return "Non-exclusive. The creator may license this video to others.";
  const period = e.period_days ? ` for ${describeDays(e.period_days)} from the date of purchase` : " for the license period";
  if (e.type === "full") return `Exclusive${period}. The creator will not license this video to anyone else during that time.`;
  return `Category-exclusive (${e.category})${period}. The creator will not license this video to another brand in that category during that time.`;
}

export function describeRestricted(scope: LicenseScope): string {
  const labels = (scope.restricted_categories ?? []).map((k) => RESTRICTED_OPTIONS.find((o) => o.value === k)?.label ?? k);
  if (scope.competitors && labels.length) labels.push(`Named competitors: ${scope.competitors}`);
  return labels.length ? `The video may not be used for: ${labels.join("; ")}.` : "None beyond the law and these terms.";
}

/** Each additional term as a label and its plain-English meaning. */
export function licenseDetailLines(scope: LicenseScope): { label: string; value: string }[] {
  const paid = scope.usage === "paid_digital" || scope.usage === "all_media";
  return [
    { label: "Territory", value: describeTerritory(scope) },
    { label: "Organic or paid", value: paid ? "Organic and paid advertising." : "Organic (unpaid) use only. No paid advertising." },
    {
      label: "Ads through the creator's account",
      value: scope.creator_account_ads
        ? "Allowed for the license period (for example Spark Ads or partnership ads)."
        : "Not allowed without the creator's separate permission.",
    },
    { label: "Exclusivity", value: describeExclusivity(scope) },
    { label: "Attribution", value: scope.attribution?.required ? `Required: ${scope.attribution.credit}` : "Not required." },
    {
      label: "Approval before publishing",
      value: scope.approval?.required
        ? `The brand sends edited versions to the creator for approval before publishing. The creator responds within ${plural(scope.approval.response_days, "day")}.`
        : "Not required.",
    },
    { label: "Restricted categories", value: describeRestricted(scope) },
    { label: "Third-party elements not cleared", value: scope.third_party_exclusions || "None declared by the creator." },
    { label: "Special conditions", value: scope.special_conditions || "None." },
    {
      label: "Resale and sublicensing",
      value: "Not permitted. The brand may not resell, sublicense, assign, distribute as stock content or make the video available as a standalone asset to others.",
    },
  ];
}

/**
 * The license description generated from the three core choices. It is signed
 * as usage_rights (at most 2,000 characters), so the additional terms are not
 * repeated here: they are signed in `license` and shown by licenseDetailLines.
 */
export function licenseDescription(scope: LicenseScope): string {
  const duration =
    scope.duration.unit === "perpetual"
      ? "Duration: Perpetual. The brand may use the video for as long as it wants, with no end date."
      : `Duration: ${describeDurationChoice(scope.duration)}, starting on the date of purchase.`;
  return [
    `Usage: ${usageOption(scope.usage).label}. ${usageOption(scope.usage).rights}`,
    duration,
    `Edits: ${editOption(scope.edits).label}. ${editOption(scope.edits).rights}`,
    `Always prohibited: ${ALWAYS_PROHIBITED}`,
  ].join("\n\n");
}

/**
 * The first problem with the additional terms, or null. Mirrors the backend's
 * record rules so the creator sees the problem before signing.
 */
export function licenseError(scope: LicenseScope): string | null {
  const termDays = durationDays(scope.duration);
  const t = scope.territory;
  if (t?.type === "countries") {
    if (!t.countries.length) return "Add at least one country, or choose another territory.";
    if (t.countries.some((c) => !/^[A-Z]{2}$/.test(c))) return "Use two-letter country codes, e.g. KE, UG, TZ.";
    if (new Set(t.countries).size !== t.countries.length) return "Each country should be listed once.";
  }
  const e = scope.exclusivity;
  if (e?.type === "category" && !e.category.trim()) return "Name the category you'll stay exclusive in.";
  if (e && e.type !== "none" && e.period_days !== undefined) {
    if (!Number.isInteger(e.period_days) || e.period_days < 1) return "Exclusivity must last at least 1 day.";
    if (termDays !== null && e.period_days > termDays) return "Exclusivity can't last longer than the license.";
  }
  if (scope.creator_account_ads && !(scope.usage === "paid_digital" || scope.usage === "all_media")) {
    return "Ads through your account need a usage that includes paid ads.";
  }
  if (scope.attribution?.required && !scope.attribution.credit.trim()) return "Write how the brand should credit you.";
  if (scope.approval?.required && !(scope.approval.response_days >= 1 && scope.approval.response_days <= 30)) {
    return "Approval response time must be 1 to 30 days.";
  }
  return null;
}

/**
 * The license exactly as it will be signed: blanks trimmed away and fields
 * that only apply to another choice dropped.
 */
export function cleanLicense(scope: LicenseScope): LicenseScope {
  const out: LicenseScope = { duration: scope.duration, usage: scope.usage, edits: scope.edits };
  if (scope.territory) {
    out.territory = scope.territory.type === "countries"
      ? { type: "countries", countries: scope.territory.countries.map((c) => c.trim().toUpperCase()).filter(Boolean) }
      : { type: scope.territory.type };
  }
  if (scope.exclusivity) {
    const e = scope.exclusivity;
    out.exclusivity = e.type === "none" ? { type: "none" }
      : e.type === "full" ? { type: "full", ...(e.period_days ? { period_days: e.period_days } : {}) }
      : { type: "category", category: e.category.trim(), ...(e.period_days ? { period_days: e.period_days } : {}) };
  }
  if (scope.creator_account_ads !== undefined) out.creator_account_ads = scope.creator_account_ads;
  if (scope.attribution) {
    out.attribution = scope.attribution.required ? { required: true, credit: scope.attribution.credit.trim() } : { required: false };
  }
  if (scope.approval) {
    out.approval = scope.approval.required ? { required: true, response_days: scope.approval.response_days } : { required: false };
  }
  if (scope.restricted_categories?.length) out.restricted_categories = [...scope.restricted_categories];
  if (scope.competitors?.trim() && scope.restricted_categories?.includes("competitors")) out.competitors = scope.competitors.trim();
  if (scope.third_party_exclusions?.trim()) out.third_party_exclusions = scope.third_party_exclusions.trim();
  if (scope.special_conditions?.trim()) out.special_conditions = scope.special_conditions.trim();
  return out;
}

/** Name for an offer signed before curated licenses existed. */
export function legacyLicenseName(duration: LicenseDuration): string {
  if (duration.type === "perpetual") return "Perpetual";
  if (duration.days === 30) return "30-Day Social";
  if (duration.days === 90) return "90-Day Commercial";
  return `${duration.days.toLocaleString("en-GB")}-Day License`;
}

/** The name of any offer's license, curated or legacy. */
export function nameForTerms(license: LicenseScope | null | undefined, duration: LicenseDuration): string {
  return license ? licenseName(license) : legacyLicenseName(duration);
}

/** Best-effort starting choices when revising an offer that has no curated license. */
export function scopeFromLegacy(duration: LicenseDuration): LicenseScope {
  return {
    ...DEFAULT_LICENSE,
    duration: duration.type === "perpetual" ? { unit: "perpetual" } : { unit: "days", count: duration.days },
  };
}
