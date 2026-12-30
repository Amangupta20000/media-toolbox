import assert from "node:assert/strict";
import test from "node:test";
import { activeFreeAccessOffer, freeAccessOfferForCode, hasActiveAuthorizedLicense, isFreeAccessCode } from "../lib/free-access.js";

const now = 1_800_000_000_000;

test("scheduled offers expose the expected codes and UTC boundaries", () => {
  assert.equal(freeAccessOfferForCode("newyear27")?.code, "NewYear27");
  assert.equal(isFreeAccessCode("NewYear27"), true);
  assert.equal(activeFreeAccessOffer(Date.parse("2026-12-31T23:59:59.999Z"))?.code, "FreeForAll");
  assert.equal(activeFreeAccessOffer(Date.parse("2027-01-01T00:00:00.000Z"))?.code, "NewYear27");
  assert.equal(activeFreeAccessOffer(Date.parse("2027-02-16T00:00:00.000Z")), null);
});

test("offer popup suppression requires a connected active authorized license", () => {
  assert.equal(hasActiveAuthorizedLicense({ connected: false, authorization: { mode: "activation", authorized: true, expiresAt: now + 60_000 } }, now), false);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, authorization: { mode: "locked", authorized: false } }, now), false);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, authorization: { mode: "trial", authorized: true, expiresAt: now + 60_000 } }, now), false);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, authorization: { mode: "activation", authorized: true, expiresAt: now + 60_000 } }, now), true);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, health: { authorization: { mode: "activation", authorized: true, expiresAt: now + 60_000 } } }, now), true);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, authorization: { mode: "activation", authorized: true, expiresAt: now } }, now), false);
  assert.equal(hasActiveAuthorizedLicense({ connected: true, authorization: { mode: "admin", authorized: true } }, now), true);
});
