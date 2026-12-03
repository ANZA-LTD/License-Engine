// `||`, not `??`: a Docker build argument that is declared but not passed arrives as "".
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://anza.app";

/** Optional: where new creators create an account (set by the operator). */
export const SIGNUP_URL = process.env.NEXT_PUBLIC_SIGNUP_URL ?? "";

/** Optional: where creators enroll with the operator's checkout provider. */
export const ONBOARD_URL = process.env.NEXT_PUBLIC_ONBOARD_URL ?? "";
