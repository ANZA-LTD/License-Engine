"use client";

import { useState } from "react";
import { Input, Select, Textarea } from "@/components/ui/FormFields";
import {
  EXCLUSIVITY_OPTIONS,
  Exclusivity,
  LicenseScope,
  LicenseUsage,
  RESTRICTED_OPTIONS,
  RestrictedCategory,
  TERRITORY_OPTIONS,
  Territory,
} from "@/lib/licenseTerms";

/** The license fields beyond duration, usage and edits. */
export type LicenseExtras = Omit<LicenseScope, "duration" | "usage" | "edits">;

export const DEFAULT_EXTRAS: LicenseExtras = {
  territory: { type: "worldwide" },
  exclusivity: { type: "none" },
  creator_account_ads: false,
  attribution: { required: false },
  approval: { required: false },
  restricted_categories: [],
};

export function extrasFrom(scope: LicenseScope): LicenseExtras {
  const { duration: _d, usage: _u, edits: _e, ...extras } = scope;
  return { ...DEFAULT_EXTRAS, ...extras };
}

const numberOrUndefined = (value: string) => {
  const digits = value.replace(/[^0-9]/g, "");
  return digits ? Number(digits) : undefined;
};

/**
 * Additional license terms. Everything here is optional and starts on the
 * protective default (worldwide, non-exclusive, no ads through the creator's
 * account, no restricted categories), so a creator can skip the section.
 */
export function LicenseBuilder({
  value,
  usage,
  onChange,
  error,
}: {
  value: LicenseExtras;
  usage: LicenseUsage;
  onChange: (next: LicenseExtras) => void;
  error?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const set = <K extends keyof LicenseExtras>(key: K, next: LicenseExtras[K]) => onChange({ ...value, [key]: next });
  const territory = value.territory ?? { type: "worldwide" };
  const exclusivity = value.exclusivity ?? { type: "none" };
  const restricted = value.restricted_categories ?? [];
  const paidUse = usage === "paid_digital" || usage === "all_media";
  const [countriesText, setCountriesText] = useState(territory.type === "countries" ? territory.countries.join(", ") : "");

  const toggleRestricted = (category: RestrictedCategory) =>
    set("restricted_categories", restricted.includes(category) ? restricted.filter((c) => c !== category) : [...restricted, category]);

  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
        aria-expanded={open}
      >
        <span>
          <span className="block text-sm font-semibold text-text-primary">More license terms</span>
          <span className="block text-xs text-text-secondary">
            Territory, exclusivity, credit, approval, restricted categories and special conditions.
          </span>
        </span>
        <span className="text-sm font-semibold text-brand">{open ? "Hide" : "Show"}</span>
      </button>

      {error && !open && <p className="px-4 pb-3 text-sm font-medium text-red-600">{error}</p>}

      {open && (
        <div className="space-y-5 border-t border-border px-4 py-4">
          <div>
            <Select
              label="Territory (where the brand may use it)"
              value={territory.type}
              onChange={(e) => {
                const type = e.target.value as Territory["type"];
                set("territory", type === "countries"
                  ? { type, countries: countriesText.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean) }
                  : { type });
              }}
            >
              {TERRITORY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            {territory.type === "countries" && (
              <div className="mt-3">
                <Input
                  label="Countries"
                  placeholder="KE, UG, TZ"
                  value={countriesText}
                  hint="Two-letter country codes, separated by commas."
                  onChange={(e) => {
                    setCountriesText(e.target.value);
                    set("territory", { type: "countries",
                      countries: e.target.value.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean) });
                  }}
                />
              </div>
            )}
          </div>

          <div>
            <Select
              label="Exclusivity"
              value={exclusivity.type}
              onChange={(e) => {
                const type = e.target.value as Exclusivity["type"];
                set("exclusivity", type === "none" ? { type } : type === "full" ? { type } : { type, category: "" });
              }}
            >
              {EXCLUSIVITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <p className="mt-1.5 text-xs text-text-secondary">
              {EXCLUSIVITY_OPTIONS.find((o) => o.value === exclusivity.type)?.summary}
            </p>
            {exclusivity.type !== "none" && (
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {exclusivity.type === "category" && (
                  <Input
                    label="Category"
                    placeholder="Skincare"
                    value={exclusivity.category}
                    onChange={(e) => set("exclusivity", { ...exclusivity, category: e.target.value })}
                  />
                )}
                <Input
                  label="Exclusive for (days)"
                  inputMode="numeric"
                  placeholder="Whole license"
                  value={exclusivity.period_days ? String(exclusivity.period_days) : ""}
                  hint="Leave empty for the whole license period."
                  onChange={(e) => set("exclusivity", { ...exclusivity, period_days: numberOrUndefined(e.target.value) } as Exclusivity)}
                />
              </div>
            )}
          </div>

          <label className={`flex items-start gap-3 text-sm ${paidUse ? "" : "opacity-60"}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-border"
              checked={Boolean(value.creator_account_ads)}
              disabled={!paidUse}
              onChange={(e) => set("creator_account_ads", e.target.checked)}
            />
            <span>
              <span className="font-medium text-text-primary">Allow ads through my own account</span>
              <span className="block text-xs text-text-secondary">
                {paidUse
                  ? "The brand may run this video as a paid ad from your account (Spark Ads, partnership ads) during the license."
                  : "Needs a usage that includes paid online ads."}
              </span>
            </span>
          </label>

          <div>
            <label className="flex items-center gap-3 text-sm font-medium text-text-primary">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border"
                checked={Boolean(value.attribution?.required)}
                onChange={(e) => set("attribution", e.target.checked ? { required: true, credit: "" } : { required: false })}
              />
              Require credit
            </label>
            {value.attribution?.required && (
              <div className="mt-3">
                <Input
                  label="How the brand should credit you"
                  placeholder="Tag @yourhandle in the caption"
                  value={value.attribution.credit}
                  onChange={(e) => set("attribution", { required: true, credit: e.target.value })}
                />
              </div>
            )}
          </div>

          <div>
            <label className="flex items-center gap-3 text-sm font-medium text-text-primary">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border"
                checked={Boolean(value.approval?.required)}
                onChange={(e) => set("approval", e.target.checked ? { required: true, response_days: 3 } : { required: false })}
              />
              Approve edits before they go live
            </label>
            {value.approval?.required && (
              <div className="mt-3">
                <Input
                  label="I'll respond within (days)"
                  inputMode="numeric"
                  value={String(value.approval.response_days || "")}
                  hint="1 to 30 days."
                  onChange={(e) => set("approval", { required: true, response_days: numberOrUndefined(e.target.value) ?? 0 })}
                />
              </div>
            )}
          </div>

          <fieldset>
            <legend className="text-sm font-medium text-text-primary">The brand may not use this video for</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {RESTRICTED_OPTIONS.map((o) => (
                <label key={o.value} className="flex items-center gap-2 text-sm text-text-primary">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-border"
                    checked={restricted.includes(o.value)}
                    onChange={() => toggleRestricted(o.value)}
                  />
                  {o.label}
                </label>
              ))}
            </div>
            {restricted.includes("competitors") && (
              <div className="mt-3">
                <Input
                  label="Named competitors (optional)"
                  placeholder="Brand X, Brand Y"
                  value={value.competitors ?? ""}
                  onChange={(e) => set("competitors", e.target.value)}
                />
              </div>
            )}
          </fieldset>

          <Textarea
            label="Anything in the video you haven't cleared (optional)"
            rows={2}
            placeholder="e.g. the background music in the first 5 seconds"
            value={value.third_party_exclusions ?? ""}
            onChange={(e) => set("third_party_exclusions", e.target.value)}
            hint="Music, logos, artwork or other people the brand must clear or remove."
          />

          <Textarea
            label="Special conditions (optional)"
            rows={2}
            placeholder="e.g. not to be published before 15 December"
            value={value.special_conditions ?? ""}
            onChange={(e) => set("special_conditions", e.target.value)}
          />

          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
