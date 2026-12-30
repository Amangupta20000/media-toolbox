export const FREE_ACCESS_CODE = "FreeForAll";
export const FREE_ACCESS_ACTIVATION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
export const FREE_ACCESS_EXPIRY_AT = Date.parse("2027-01-01T00:00:00.000Z");
export const FREE_ACCESS_EXPIRY_LABEL = "December 31, 2026";
export const FREE_ACCESS_DURATION_MS = FREE_ACCESS_ACTIVATION_DURATION_MS;

export const NEW_YEAR_ACCESS_CODE = "NewYear27";
export const NEW_YEAR_ACCESS_START_AT = Date.parse("2027-01-01T00:00:00.000Z");
// The offer is available through February 15, 2027, ending at the next UTC midnight.
export const NEW_YEAR_ACCESS_EXPIRY_AT = Date.parse("2027-02-16T00:00:00.000Z");
export const NEW_YEAR_ACCESS_EXPIRY_LABEL = "February 15, 2027";
export const NEW_YEAR_ACCESS_DURATION_MS = 1 * 24 * 60 * 60 * 1000;

// Kept for compatibility with existing launch-window consumers and stored data.
// Scheduled offers now use their explicit start and expiry timestamps below.
export const FREE_ACCESS_CODE_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
export const FREE_ACCESS_REDEMPTION_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
export const FREE_ACCESS_ISSUED_AT_SETTING = "free_access_issued_at";

export const FREE_ACCESS_OFFERS = Object.freeze([
  Object.freeze({
    id: "freeforall",
    code: FREE_ACCESS_CODE,
    startsAt: 0,
    expiresAt: FREE_ACCESS_EXPIRY_AT,
    expiryLabel: FREE_ACCESS_EXPIRY_LABEL,
    durationMs: FREE_ACCESS_DURATION_MS,
  }),
  Object.freeze({
    id: "newyear27",
    code: NEW_YEAR_ACCESS_CODE,
    startsAt: NEW_YEAR_ACCESS_START_AT,
    expiresAt: NEW_YEAR_ACCESS_EXPIRY_AT,
    expiryLabel: NEW_YEAR_ACCESS_EXPIRY_LABEL,
    durationMs: NEW_YEAR_ACCESS_DURATION_MS,
  }),
]);

export function freeAccessOfferForCode(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return FREE_ACCESS_OFFERS.find((offer) => offer.code.toLowerCase() === normalized) || null;
}

export function activeFreeAccessOffer(now = Date.now()) {
  return FREE_ACCESS_OFFERS.find((offer) => now >= offer.startsAt && now < offer.expiresAt) || null;
}

export function isFreeAccessCode(value) {
  return Boolean(freeAccessOfferForCode(value));
}

export function hasActiveAuthorizedLicense(localAgentStatus, now = Date.now()) {
  const authorization = localAgentStatus?.authorization || localAgentStatus?.health?.authorization;
  if (!localAgentStatus?.connected || !authorization?.authorized) return false;
  if (authorization.mode === "admin") return true;
  if (authorization.mode !== "activation") return false;
  const expiresAt = Number(authorization.expiresAt || 0);
  return !expiresAt || expiresAt > now;
}
