import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchRulebook, mergeRulebook, parseAnswer, type RulebookLookup } from "./rulebook.ts";
import { getRulesForJurisdiction, WA_NOT_RENT_CATEGORIES } from "./city-rules.ts";

// The shape /api/rules/resolve sends (POV app lib/legal-rules/rulebook.ts, ResolvedRulebook), trimmed to a city.
function answer(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    state: "WA",
    city: "Burien",
    noticeType: "pay_or_vacate",
    asOf: "2026-12-01",
    jurisdiction: { slug: "burien", name: "Burien" },
    fallback: null,
    cityRule: null,
    noticeRegime: "14_day",
    noticeDays: 14,
    legends: [
      { key: "burien_disclosure", ruleKey: "x", versionId: "v1", placement: "separate_page", fontSizePt: 16, bold: true, paragraphs: [], renderedParagraphs: [] },
    ],
    attachments: [],
    chargeRules: { demandableClassifications: ["rent", "utility"], blockedClassifications: ["late_fee", "legal_fee", "service_fee"], unknownChargesBlockGeneration: true },
    lateFeeRule: null,
    manualReview: ["Confirm the rental housing license is current"],
    warnings: [],
    ruleVersionIds: ["v1"],
    ...overrides,
  };
}

function respond(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
}

const query = { state: "WA", city: "Burien" };

test("sends the key, the city and the notice type, and reads the answer", async () => {
  let seenUrl = "";
  let seenAuth = "";
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seenUrl = url;
    seenAuth = new Headers(init?.headers).get("authorization") ?? "";
    return new Response(JSON.stringify(answer()), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await fetchRulebook(query, { secret: "s3cret", baseUrl: "https://example.test/", fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(seenAuth, "Bearer s3cret");
  assert.equal(seenUrl, "https://example.test/api/rules/resolve?state=WA&city=Burien&notice_type=pay_or_vacate");
});

test("without a key it doesn't call out at all", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    return new Response("{}");
  }) as typeof fetch;
  const r = await fetchRulebook(query, { secret: "", fetchImpl });
  assert.deepEqual(r, { ok: false, reason: "not_configured" });
  assert.equal(called, false);
});

test("a network failure, a refused key, a city with no rules and a garbled answer all fall back", async () => {
  const thrower = (async () => {
    throw new Error("ECONNRESET");
  }) as typeof fetch;
  assert.equal((await fetchRulebook(query, { secret: "k", fetchImpl: thrower })).ok, false);

  const cases: Array<[number, unknown, string]> = [
    [401, { error: "Unauthorized" }, "rejected"],
    [503, { error: "Rules API is not configured" }, "rejected"],
    [422, { ok: false, error: "no_approved_rules", message: "none" }, "no_rules"],
    [500, { error: "boom" }, "unreachable"],
    [200, "<html>not json</html>", "bad_answer"],
    [200, { ok: true, city: "Burien" }, "bad_answer"],
  ];
  for (const [status, body, reason] of cases) {
    const r = await fetchRulebook(query, { secret: "k", fetchImpl: respond(status, body) });
    assert.equal(r.ok, false, `${status}`);
    if (!r.ok) assert.equal(r.reason, reason, `${status}`);
  }
});

test("gives up after the time limit rather than holding up the notice", async () => {
  const slow = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
  const started = Date.now();
  const r = await fetchRulebook(query, { secret: "k", fetchImpl: slow, timeoutMs: 50 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "unreachable");
  assert.ok(Date.now() - started < 2000);
});

test("gives up when the answer starts but its body stalls", async () => {
  const stalled = (async () =>
    new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":')); } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const started = Date.now();
  const r = await fetchRulebook(query, { secret: "k", fetchImpl: stalled, timeoutMs: 50 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "unreachable");
  assert.ok(Date.now() - started < 2000);
});

test("when the rulebook isn't used, the bot's own rules go through unchanged and the message says so", () => {
  const local = getRulesForJurisdiction("Burien");
  const m = mergeRulebook(local, { ok: false, reason: "not_configured" }, 14, "Burien");
  assert.equal(m.rules, local);
  assert.equal(m.noticeDaysWarning, null);
  assert.match(m.sourceNote, /built-in Burien rules only/);
  assert.match(m.sourceNote, /isn't set up yet/);
});

function lookup(overrides: Record<string, unknown> = {}): RulebookLookup {
  const parsed = parseAnswer(answer(overrides));
  assert.ok(parsed);
  return { ok: true, answer: parsed };
}

test("the rulebook can add charges to keep out, but never lets back one the bot keeps out", () => {
  const local = { ...getRulesForJurisdiction("Burien"), disallowedDemandCategories: ["late_fee", "deposit"] };
  const m = mergeRulebook(local, lookup({ chargeRules: { blockedClassifications: ["service_fee"] } }), 14, "Burien");
  const blocked = new Set(m.rules.disallowedDemandCategories);
  for (const c of ["late_fee", "deposit", "notice_fee", "service_fee", "nsf_fee"]) assert.ok(blocked.has(c), c);
});

test("a rulebook rule blocking rent or utilities is ignored, so a notice still demands rent", () => {
  const local = getRulesForJurisdiction("Renton");
  const m = mergeRulebook(local, lookup({ chargeRules: { blockedClassifications: ["rent", "utility"] } }), 14, "Renton");
  assert.ok(!m.rules.disallowedDemandCategories?.includes("monthly_rent"));
  assert.ok(!m.rules.disallowedDemandCategories?.includes("utilities"));
  for (const c of WA_NOT_RENT_CATEGORIES) assert.ok(m.rules.disallowedDemandCategories?.includes(c), c);
});

test("adds the rulebook's review items to the checklist once each", () => {
  const local = getRulesForJurisdiction("Burien");
  const m = mergeRulebook(
    local,
    lookup({ manualReview: ["Confirm the rental housing license is current", "confirm the rental housing license is current "], warnings: ["Tukwila needs review"] }),
    14,
    "Burien"
  );
  const added = m.rules.requiredPreflightChecks.slice(local.requiredPreflightChecks.length);
  assert.deepEqual(added, ["Rulebook: Confirm the rental housing license is current", "Rulebook: Tukwila needs review"]);
  assert.equal(local.requiredPreflightChecks.length, getRulesForJurisdiction("Burien").requiredPreflightChecks.length, "the city table itself is untouched");
});

test("flags a bold city legend for a city the bot has no type-size check for", () => {
  const m = mergeRulebook(
    getRulesForJurisdiction("Tacoma"),
    lookup({ city: "Tacoma", jurisdiction: { slug: "tacoma", name: "Tacoma" } }),
    14,
    "Tacoma"
  );
  assert.ok(m.rules.requiredPreflightChecks.some((c) => /Tacoma notice language must print in 16-point bold/.test(c)));
  // Burien already has its own check, so no second line.
  const b = mergeRulebook(getRulesForJurisdiction("Burien"), lookup(), 14, "Burien");
  assert.ok(!b.rules.requiredPreflightChecks.some((c) => /must print in/.test(c)));
});

test("warns when the mapping sheet's notice period is shorter than the rulebook's, not when it's longer", () => {
  const local = getRulesForJurisdiction("Burien");
  assert.match(mergeRulebook(local, lookup({ noticeDays: 30 }), 14, "Burien").noticeDaysWarning ?? "", /30 days for Burien.*says 14/);
  assert.equal(mergeRulebook(local, lookup({ noticeDays: 14 }), 30, "Burien").noticeDaysWarning, null);
  assert.equal(mergeRulebook(local, lookup({ noticeDays: null }), 14, "Burien").noticeDaysWarning, null);
});

test("says when only the statewide rules applied", () => {
  const m = mergeRulebook(getRulesForJurisdiction("Kent"), lookup({ fallback: "statewide", jurisdiction: null }), 14, "Kent");
  assert.match(m.sourceNote, /statewide rules; no approved Kent rules yet/);
});

test("gives the same result for many notices in a row", async () => {
  const fetchImpl = respond(200, answer());
  const local = getRulesForJurisdiction("Burien");
  let first: string | null = null;
  for (let i = 0; i < 25; i++) {
    const r = await fetchRulebook(query, { secret: "k", fetchImpl });
    const m = mergeRulebook(local, r, 14, "Burien");
    const key = JSON.stringify(m);
    first ??= key;
    assert.equal(key, first);
  }
  assert.equal(local.requiredPreflightChecks.length, getRulesForJurisdiction("Burien").requiredPreflightChecks.length);
});
