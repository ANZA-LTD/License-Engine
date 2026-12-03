/**
 * Curated license terms: the single source of truth for what a creator can
 * choose, how a license is named, and the plain-English description brands read.
 *
 * A license is three choices:
 *   - Duration: a number of days, months or years, or perpetual (no end date).
 *   - Usage: where the brand may use the video. Each tier includes every tier
 *     before it (social -> + website -> + paid ads -> all media).
 *   - Edits: standard edits only (default), or AI-assisted edits of this video.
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

export interface LicenseScope {
  duration: LicenseDurationChoice;
  usage: LicenseUsage;
  edits: LicenseEdits;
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

/** The full license description generated from the creator's choices. */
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
