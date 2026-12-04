// The structured license a creator curates. Built by a function so every schema
// that embeds it (Terms, the content projections) gets its own standalone copy:
// validation compiles each schema on its own, without $ref.
//
// duration, usage and edits are the original three choices. Every other field is
// optional, so offers signed before they existed stay valid, and an absent field
// keeps its conservative default (described in the field's comment).

const text = max => ({ type: 'string', minLength: 1, maxLength: max, pattern: '\\S' });
const positive = max => ({ type: 'integer', minimum: 1, maximum: max });
const enumeration = (...values) => ({ type: 'string', enum: values });
const shape = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false
});

export const TERRITORIES = ['worldwide', 'kenya', 'east_africa', 'africa'];
export const RESTRICTED_CATEGORIES = ['political', 'religious', 'alcohol', 'gambling', 'tobacco_vaping', 'adult', 'competitors'];

export function buildLicenseScope() {
  return shape({
    duration: { oneOf: [
      shape({ unit: enumeration('days', 'months', 'years'), count: positive(36500) }),
      shape({ unit: { const: 'perpetual' } })
    ] },
    usage: enumeration('organic_social', 'owned_channels', 'paid_digital', 'all_media'),
    edits: enumeration('standard', 'ai_assisted'),
    // Where the content may be used. Absent: worldwide.
    territory: { oneOf: [
      shape({ type: enumeration(...TERRITORIES) }),
      shape({ type: { const: 'countries' }, countries: {
        type: 'array', minItems: 1, maxItems: 60, uniqueItems: true,
        items: { type: 'string', pattern: '^[A-Z]{2}$' }
      } })
    ] },
    // Whether the creator stays free to license the same content to others.
    // Absent: none (non-exclusive). period_days absent: the whole license term.
    exclusivity: { oneOf: [
      shape({ type: { const: 'none' } }),
      shape({ type: { const: 'category' }, category: text(100), period_days: positive(36500) }, ['type', 'category']),
      shape({ type: { const: 'full' }, period_days: positive(36500) }, ['type'])
    ] },
    // Paid promotion run through the creator's own account (whitelisting or
    // spark ads). Absent: not allowed.
    creator_account_ads: { type: 'boolean' },
    // Absent: no credit required.
    attribution: { oneOf: [
      shape({ required: { const: false } }),
      shape({ required: { const: true }, credit: text(200) })
    ] },
    // The creator reviews the brand's final edit before it is published. Absent: no review.
    approval: { oneOf: [
      shape({ required: { const: false } }),
      shape({ required: { const: true }, response_days: positive(30) })
    ] },
    // Brand categories that may not use the content.
    restricted_categories: { type: 'array', maxItems: RESTRICTED_CATEGORIES.length, uniqueItems: true,
      items: enumeration(...RESTRICTED_CATEGORIES) },
    // Named competitors, when 'competitors' is restricted.
    competitors: text(500),
    // Elements in the video the creator has not cleared (music, logos, people).
    third_party_exclusions: text(1000),
    special_conditions: text(2000)
  }, ['duration', 'usage', 'edits']);
}

// The creator's signed confirmation of a rights declaration published by the
// deployment (for example "I own or have cleared everything in this video").
export function buildDeclaration() {
  return shape({
    version: { type: 'string', pattern: '^[0-9]{1,4}(\\.[0-9]{1,4}){0,2}$' },
    sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    accepted: { const: true }
  });
}
