/**
 * Checks a building's address against King County's own records, so a building whose mailing city says "Seattle"
 * or "Renton" but that sits outside city limits (White Center, Skyway, Fairwood and the like) isn't given that
 * city's notice. The mailing city on an address is a post office name; it doesn't say which city, if any, the
 * building is in. Column H of the mapping sheet decides which rules the bot uses, so the bot warns when King
 * County's records disagree with it. It never changes anything by itself.
 *
 * Uses King County's free public map services (no key), the same way the POV app's property screen does: its
 * address locator finds the address and its parcel number, then its "cities and unincorporated areas" layer says
 * which city the point is in, or that it is unincorporated. An address outside King County finds nothing, and a
 * service that can't be reached is skipped, so this never holds up a notice.
 */

export const KING_COUNTY_GIS_DEFAULT_URL = "https://gismaps.kingcounty.gov/arcgis/rest/services";
/** A weaker match than this is somebody else's address, not this one. */
const MIN_SCORE = 85;

export type ParcelCheck =
  | {
      status: "found";
      matchedAddress: string;
      pin: string | null;
      /** The city the building is in, or null when it is outside every city. */
      city: string | null;
      unincorporated: boolean;
      /** What the records mean in the bot's terms: a city name, or "Unincorporated King County". */
      jurisdiction: string;
    }
  | { status: "not_found" }
  | { status: "unavailable" };

interface Candidate {
  address?: string;
  score?: number;
  location?: { x?: number; y?: number };
  attributes?: { Loc_name?: string; PIN?: string };
}

function houseNumber(address: string): string | null {
  return address.trim().match(/^(\d+)/)?.[1] ?? null;
}

/**
 * The best match: an address on a parcel before a point worked out along the street, higher score first. A match
 * with another house number or another zip is a different building, so it is skipped.
 */
export function pickCandidate(candidates: Candidate[], input?: { address: string; zip?: string | null }): Candidate | null {
  const wantNumber = input ? houseNumber(input.address) : null;
  const wantZip = input?.zip?.trim().match(/^\d{5}/)?.[0] ?? null;
  const usable = candidates.filter((c) => {
    if (typeof c.score !== "number" || c.score < MIN_SCORE) return false;
    if (!Number.isFinite(c.location?.x) || !Number.isFinite(c.location?.y)) return false;
    const matched = c.address ?? "";
    if (wantNumber && houseNumber(matched) !== wantNumber) return false;
    const gotZip = matched.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1];
    if (wantZip && gotZip && gotZip !== wantZip) return false;
    return true;
  });
  usable.sort((a, b) => {
    const aPoint = a.attributes?.Loc_name === "address_point" && a.attributes?.PIN ? 1 : 0;
    const bPoint = b.attributes?.Loc_name === "address_point" && b.attributes?.PIN ? 1 : 0;
    return bPoint - aPoint || (b.score ?? 0) - (a.score ?? 0);
  });
  return usable[0] ?? null;
}

function titleCase(name: string): string {
  return name
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export interface ParcelOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function checkKingCountyParcel(
  property: { address: string; city: string; zip?: string | null },
  options: ParcelOptions = {}
): Promise<ParcelCheck> {
  // The sheet's address may carry a unit ("2132 2nd Avenue #406"); the county's records don't.
  const address = property.address.replace(/\s*(#|apt\.?|unit|ste\.?|suite)\s*[\w-]+\s*$/i, "").trim();
  const city = property.city.trim();
  if (!address || !city) return { status: "not_found" };
  const single = [address, city, "WA", property.zip?.trim()].filter(Boolean).join(", ");
  const base = (options.baseUrl ?? process.env.KING_COUNTY_GIS_URL ?? KING_COUNTY_GIS_DEFAULT_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000);

  const getJson = async (url: URL): Promise<unknown> => {
    const res = await fetchImpl(url.toString(), { signal: controller.signal, headers: { accept: "application/json" }, cache: "no-store" });
    if (!res.ok) throw new Error(`King County GIS answered ${res.status}`);
    return await res.json();
  };

  try {
    const geocode = new URL(`${base}/Address/Composite_locator/GeocodeServer/findAddressCandidates`);
    geocode.searchParams.set("SingleLine", single);
    geocode.searchParams.set("outFields", "Loc_name,Score,Match_addr,City,PIN");
    geocode.searchParams.set("maxLocations", "3");
    geocode.searchParams.set("outSR", "4326");
    geocode.searchParams.set("f", "json");
    const found = (await getJson(geocode)) as { candidates?: Candidate[]; error?: unknown };
    if (found.error) return { status: "unavailable" };
    const best = pickCandidate(found.candidates ?? [], { address, zip: property.zip });
    if (!best) return { status: "not_found" };

    const area = new URL(`${base}/Administration/KingCo_AdministrativeAreas/MapServer/2/query`);
    area.searchParams.set("geometry", `${best.location!.x},${best.location!.y}`);
    area.searchParams.set("geometryType", "esriGeometryPoint");
    area.searchParams.set("inSR", "4326");
    area.searchParams.set("spatialRel", "esriSpatialRelIntersects");
    area.searchParams.set("outFields", "NAME,UNINC");
    area.searchParams.set("returnGeometry", "false");
    area.searchParams.set("f", "json");
    const areas = (await getJson(area)) as { features?: { attributes?: { NAME?: unknown; UNINC?: unknown } }[]; error?: unknown };
    if (areas.error) return { status: "unavailable" };
    const attrs = areas.features?.[0]?.attributes;
    if (!attrs || typeof attrs.NAME !== "string" || !attrs.NAME.trim()) return { status: "not_found" };

    const unincorporated = Number(attrs.UNINC) === 1;
    const name = titleCase(attrs.NAME.trim());
    // Only King County's own unincorporated land is "Unincorporated King County"; anything else it can't name.
    if (unincorporated && name !== "King County") return { status: "not_found" };
    return {
      status: "found",
      matchedAddress: best.address ?? single,
      pin: best.attributes?.Loc_name === "address_point" && best.attributes?.PIN ? best.attributes.PIN : null,
      city: unincorporated ? null : name,
      unincorporated,
      jurisdiction: unincorporated ? "Unincorporated King County" : name,
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The Slack warning when King County's records put the building somewhere other than column H says, or null when
 * they agree, found nothing, or couldn't be reached.
 */
export function parcelWarningText(check: ParcelCheck, sheetJurisdiction: string): string | null {
  if (check.status !== "found") return null;
  const sheet = sheetJurisdiction.trim().toLowerCase();
  const agrees = check.unincorporated
    ? /\bunincorporated\b/.test(sheet) && /\bking county\b/.test(sheet)
    : sheet.includes(check.jurisdiction.toLowerCase()) && !/\bunincorporated\b/.test(sheet);
  if (agrees) return null;

  const where = check.unincorporated ? "outside every city, in unincorporated King County" : `in the City of ${check.city}`;
  const parcel = check.pin ? ` (parcel ${check.pin})` : "";
  return (
    `:warning: *Check the jurisdiction.* King County's records put ${check.matchedAddress}${parcel} ${where}, ` +
    `but the mapping sheet says ${sheetJurisdiction.trim() || "nothing"} (column H). ` +
    `The mailing city doesn't decide which rules apply. If the records are right, this notice follows the wrong rules: ` +
    `fix column H and make the notice again before serving.`
  );
}
