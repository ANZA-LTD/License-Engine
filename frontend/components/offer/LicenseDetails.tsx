import { User, Calendar, ShieldQuestion, Tag, Clock, Megaphone, Wand2 } from "lucide-react";
import { Offer } from "@/lib/types";
import { describeDurationChoice, EDIT_OPTIONS, licenseDetailLines, USAGE_OPTIONS } from "@/lib/licenseTerms";
import { formatPrice } from "@/lib/price";

/**
 * The label/value grid used on both the public offer page (spec section 11)
 * and the licensed confirmation page (spec section 18) — those two screens
 * show almost the same fields, so this is shared rather than duplicated.
 */
export function LicenseDetails({ offer, brandLabel = "Licensed To" }: { offer: Offer; brandLabel?: string }) {
  const { license } = offer;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        <Field icon={<User size={14} />} label={brandLabel} value={offer.brandName} />
        <Field icon={<Calendar size={14} />} label="License" value={offer.licenseName} />
        <Field icon={<Tag size={14} />} label="Price" value={formatPrice(offer.price, offer.priceSats)} />
      </div>

      {license && (
        <div className="grid grid-cols-1 gap-4 rounded-lg bg-surface p-4 sm:grid-cols-3">
          <Field icon={<Clock size={14} />} label="Duration" value={describeDurationChoice(license.duration)} />
          <Field
            icon={<Megaphone size={14} />}
            label="Usage"
            value={USAGE_OPTIONS.find((o) => o.value === license.usage)?.label ?? license.usage}
          />
          <Field
            icon={<Wand2 size={14} />}
            label="Edits"
            value={EDIT_OPTIONS.find((o) => o.value === license.edits)?.label ?? license.edits}
          />
        </div>
      )}

      {license && (
        <dl className="divide-y divide-border rounded-lg border border-border">
          {licenseDetailLines(license).map((line) => (
            <div key={line.label} className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3 sm:gap-4">
              <dt className="text-xs font-semibold uppercase tracking-wide text-text-secondary">{line.label}</dt>
              <dd className="text-sm text-text-primary [overflow-wrap:anywhere] sm:col-span-2">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div>
        <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-secondary">
          <ShieldQuestion size={14} /> Rights &amp; terms
        </p>
        <p className="whitespace-pre-line text-sm text-text-primary [overflow-wrap:anywhere]">
          {offer.licenseDescription}
        </p>
      </div>
    </div>
  );
}

function Field({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0">
      <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-secondary">
        {icon} {label}
      </p>
      <p className="text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{value}</p>
    </div>
  );
}
