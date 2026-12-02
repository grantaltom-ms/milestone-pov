import type { CityRules } from "./city-rules.ts";

// =============================================================================
// The public POV app's rulebook, read over its /api/rules/resolve endpoint.
//
// The bot's own table (city-rules.ts) stays the floor: the rulebook can only add to it (more charges kept out of the
// demand, more checks, a warning about the notice period), never loosen it. When the rulebook can't be reached, is
// not set up, or answers with something unexpected, the bot carries on with its own table alone and says so.
// =============================================================================

/** The parts of the rulebook's answer the bot uses. The endpoint sends more; anything else is ignored. */
export interface RulebookAnswer {
  ok: true;
  city: string;
  jurisdiction: { slug: string; name: string } | null;
  fallback: "statewide" | null;
  noticeDays: number | null;
  legends: Array<{ key: string; fontSizePt: number | null; bold: boolean }>;
  chargeRules: { blockedClassifications: string[] } | null;
  manualReview: string[];
  warnings: string[];
}

export type RulebookLookup =
  | { ok: true; answer: RulebookAnswer }
  | { ok: false; reason: "not_configured" | "unreachable" | "rejected" | "no_rules" | "bad_answer"; detail?: string };

export interface RulebookOptions {
  baseUrl?: string;
  secret?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const DEFAULT_RULEBOOK_URL = "https://wapov.dev";

/** Asks the public app's rulebook about one city. Never throws: every failure comes back as { ok: false }. */
export async function fetchRulebook(
  query: { state: string; city: string; asOf?: string },
  options: RulebookOptions = {}
): Promise<RulebookLookup> {
  const secret = options.secret ?? process.env.RULES_API_SECRET;
  if (!secret) return { ok: false, reason: "not_configured" };

  const baseUrl = (options.baseUrl ?? process.env.POV_APP_URL ?? DEFAULT_RULEBOOK_URL).replace(/\/+$/, "");
  const params = new URLSearchParams({ state: query.state, city: query.city, notice_type: "pay_or_vacate" });
  if (query.asOf) params.set("as_of", query.asOf);

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  // The limit covers reading the answer too, so a rulebook that sends headers and then stalls can't hold up a notice.
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000);
  let res: Response;
  let body: unknown;
  try {
    try {
      res = await fetchImpl(`${baseUrl}/api/rules/resolve?${params}`, {
        headers: { Authorization: `Bearer ${secret}` },
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (err) {
      return { ok: false, reason: "unreachable", detail: err instanceof Error ? err.message : String(err) };
    }
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      return { ok: false, reason: "rejected", detail: `HTTP ${res.status}` };
    }
    try {
      body = await readJson(res, controller.signal);
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, reason: "unreachable", detail: "timed out reading the answer" };
      return { ok: false, reason: "bad_answer", detail: `HTTP ${res.status}, not JSON${err instanceof Error ? `: ${err.message}` : ""}` };
    }
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 422) return { ok: false, reason: "no_rules", detail: messageOf(body) };
  if (!res.ok) return { ok: false, reason: "unreachable", detail: `HTTP ${res.status}` };

  const answer = parseAnswer(body);
  return answer ? { ok: true, answer } : { ok: false, reason: "bad_answer" };
}

/** Reads the JSON body, giving up as soon as the time limit passes even if the body stream ignores the abort. */
function readJson(res: Response, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    res.json().then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      }
    );
  });
}

function messageOf(body: unknown): string | undefined {
  return body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
    ? (body as { message: string }).message
    : undefined;
}

function strings(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((s) => typeof s === "string") ? (v as string[]) : null;
}

/** Checks the shape of the answer so a changed endpoint can't feed the bot garbage. */
export function parseAnswer(body: unknown): RulebookAnswer | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.ok !== true || typeof b.city !== "string") return null;
  const noticeDays = b.noticeDays === null || typeof b.noticeDays === "number" ? (b.noticeDays as number | null) : undefined;
  const manualReview = strings(b.manualReview);
  const warnings = strings(b.warnings);
  if (noticeDays === undefined || !manualReview || !warnings || !Array.isArray(b.legends)) return null;

  const legends: RulebookAnswer["legends"] = [];
  for (const l of b.legends as unknown[]) {
    if (!l || typeof l !== "object") return null;
    const x = l as Record<string, unknown>;
    if (typeof x.key !== "string") return null;
    legends.push({
      key: x.key,
      fontSizePt: typeof x.fontSizePt === "number" ? x.fontSizePt : null,
      bold: x.bold === true,
    });
  }

  let chargeRules: RulebookAnswer["chargeRules"] = null;
  if (b.chargeRules && typeof b.chargeRules === "object") {
    const blocked = strings((b.chargeRules as Record<string, unknown>).blockedClassifications);
    if (!blocked) return null;
    chargeRules = { blockedClassifications: blocked };
  }

  const j = b.jurisdiction as Record<string, unknown> | null | undefined;
  return {
    ok: true,
    city: b.city,
    jurisdiction: j && typeof j.slug === "string" && typeof j.name === "string" ? { slug: j.slug, name: j.name } : null,
    fallback: b.fallback === "statewide" ? "statewide" : null,
    noticeDays,
    legends,
    chargeRules,
    manualReview,
    warnings,
  };
}

/**
 * The public app's charge classifications, turned back into the bot's charge categories. The same mapping as the
 * public app's APPFOLIO_CODE_MAP (lib/legal-rules/charge-classifier.ts), read the other way.
 */
export const CLASSIFICATION_TO_CATEGORIES: Record<string, readonly string[]> = {
  rent: ["monthly_rent"],
  utility: ["utilities"],
  recurring_lease_charge: [
    "parking",
    "storage",
    "move_in_installment",
    "covid_repayment_installment",
    "other_recurring_periodic_lease_charge",
  ],
  late_fee: ["late_fee"],
  legal_fee: ["attorney_fee"],
  service_fee: ["notice_fee", "service_fee", "nsf_fee"],
  damage: ["damage_charge"],
  deposit: ["deposit"],
  unknown: ["one_time_fee"],
};

export interface MergedRules {
  rules: CityRules;
  /** One line for the Slack message when the rulebook's notice period is longer than the mapping sheet's. */
  noticeDaysWarning: string | null;
  /** One line for the Slack message saying which rules were used. */
  sourceNote: string;
}

/**
 * Adds what the rulebook says to the bot's own rules for the city. Nothing the bot already keeps out of the demand
 * or checks for is taken away. Rules that would protect a tenant less are ignored.
 */
export function mergeRulebook(local: CityRules, lookup: RulebookLookup, sheetNoticeDays: number, place: string): MergedRules {
  if (!lookup.ok) {
    return {
      rules: local,
      noticeDaysWarning: null,
      sourceNote: `_Checked against the bot's built-in ${place} rules only: the rulebook ${fallbackReason(lookup.reason)}._`,
    };
  }
  const a = lookup.answer;

  const blocked = new Set(local.disallowedDemandCategories ?? []);
  for (const c of a.chargeRules?.blockedClassifications ?? []) {
    // "rent" and "utility" are never blocked by the bot on the rulebook's say-so: a rule that kept rent out of a
    // rent notice would be a mistake in the rulebook, not a reason to send a notice with no rent on it.
    if (c === "rent" || c === "utility") continue;
    for (const cat of CLASSIFICATION_TO_CATEGORIES[c] ?? []) blocked.add(cat);
  }

  const checks = [...local.requiredPreflightChecks];
  const seen = new Set(checks.map((c) => c.trim().toLowerCase()));
  const add = (line: string) => {
    const t = line.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      checks.push(t);
    }
  };
  for (const m of a.manualReview) add(`Rulebook: ${m}`);
  for (const w of a.warnings) add(`Rulebook: ${w}`);

  // A city legend the rulebook wants in large bold type, for a city the bot has no disclosure check for.
  if (!local.requiresCityPayOrVacateDisclosure) {
    for (const l of a.legends) {
      if (l.bold || (l.fontSizePt ?? 0) >= 14) {
        add(`Rulebook: the ${a.jurisdiction?.name ?? place} notice language must print${l.fontSizePt ? ` in ${l.fontSizePt}-point` : ""}${l.bold ? " bold" : ""} type; check the template`);
      }
    }
  }

  let noticeDaysWarning: string | null = null;
  if (a.noticeDays !== null && Number.isInteger(sheetNoticeDays) && sheetNoticeDays < a.noticeDays) {
    noticeDaysWarning =
      `:warning: *Notice period may be too short.* The rulebook gives ${a.noticeDays} days for ${a.jurisdiction?.name ?? place}, ` +
      `but the mapping sheet says ${sheetNoticeDays}. Check the property's row (column G) before serving.`;
  }

  return {
    rules: { ...local, disallowedDemandCategories: [...blocked], requiredPreflightChecks: checks },
    noticeDaysWarning,
    sourceNote:
      a.fallback === "statewide"
        ? `_Checked against the POV app rulebook (statewide rules; no approved ${place} rules yet) and the bot's own rules._`
        : `_Checked against the POV app rulebook and the bot's own rules._`,
  };
}

function fallbackReason(reason: Extract<RulebookLookup, { ok: false }>["reason"]): string {
  switch (reason) {
    case "not_configured":
      return "link isn't set up yet";
    case "rejected":
      return "didn't accept the bot's key";
    case "no_rules":
      return "has no approved rules for this place";
    case "bad_answer":
      return "sent an answer the bot couldn't read";
    default:
      return "didn't answer";
  }
}
