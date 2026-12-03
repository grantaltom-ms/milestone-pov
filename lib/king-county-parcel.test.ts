import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { checkKingCountyParcel, parcelWarningText, pickCandidate } from "./king-county-parcel.ts";

/** Stands in for King County's map services, so the tests are fast, free and don't depend on the county. */
const PLACES = [
  { match: "10401 16th ave sw", address: "10401 16TH AVE SW, WA, 98146", x: -122.355406, y: 47.50986, pin: "6303400275", name: "KING COUNTY", uninc: 1 },
  { match: "12601 76th ave s", address: "12601 76TH AVE S, WA, 98178", x: -122.237935, y: 47.48731, pin: "0231000040", name: "KING COUNTY", uninc: 1 },
  { match: "600 4th ave", address: "600 4TH AVE, Seattle, WA, 98104", x: -122.3305, y: 47.60395, pin: "0942000810", name: "SEATTLE", uninc: 0 },
  { match: "15100 ne 8th st", address: "15100 NE 8TH ST, Bellevue, WA, 98007", x: -122.1406, y: 47.6172, pin: "2825059001", name: "Bellevue", uninc: 0 },
];

function fakeCounty(calls: string[] = []) {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    let body: unknown = { error: { code: 404 } };
    if (url.pathname.endsWith("/findAddressCandidates")) {
      const single = (url.searchParams.get("SingleLine") ?? "").toLowerCase();
      const hit = PLACES.find((p) => single.startsWith(p.match));
      body = {
        candidates: hit
          ? [{ address: hit.address, location: { x: hit.x, y: hit.y }, score: 99.5, attributes: { Loc_name: "address_point", PIN: hit.pin } }]
          : [],
      };
    } else if (url.pathname.endsWith("/MapServer/2/query")) {
      const [x] = (url.searchParams.get("geometry") ?? "").split(",").map(Number);
      const hit = PLACES.find((p) => Math.abs(p.x - x) < 1e-6);
      body = { features: hit ? [{ attributes: { NAME: hit.name, UNINC: hit.uninc } }] : [] };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const opts = (calls?: string[]) => ({ baseUrl: "http://county.test/services", fetchImpl: fakeCounty(calls) });

describe("King County parcel check", () => {
  test("a White Center building with a Seattle mailing address is unincorporated", async () => {
    const check = await checkKingCountyParcel({ address: "10401 16th Ave SW", city: "Seattle", zip: "98146" }, opts());
    assert.equal(check.status, "found");
    if (check.status !== "found") return;
    assert.equal(check.jurisdiction, "Unincorporated King County");
    assert.equal(check.pin, "6303400275");

    const warning = parcelWarningText(check, "Seattle");
    assert.match(warning ?? "", /outside every city, in unincorporated King County/);
    assert.match(warning ?? "", /mapping sheet says Seattle \(column H\)/);
    assert.equal(parcelWarningText(check, "Unincorporated King County"), null);
  });

  test("a unit number on the sheet's address doesn't stop the match", async () => {
    const check = await checkKingCountyParcel({ address: "12601 76th Ave S #204", city: "Seattle", zip: "98178" }, opts());
    assert.equal(check.status === "found" && check.jurisdiction, "Unincorporated King County");
  });

  test("a downtown Seattle building agrees with Seattle", async () => {
    const check = await checkKingCountyParcel({ address: "600 4th Ave", city: "Seattle", zip: "98104" }, opts());
    assert.equal(check.status === "found" && check.jurisdiction, "Seattle");
    assert.equal(parcelWarningText(check, "Seattle"), null);
    assert.match(parcelWarningText(check, "Unincorporated King County") ?? "", /in the City of Seattle/);
  });

  test("an address outside King County, or a service that's down, gives no warning", async () => {
    const away = await checkKingCountyParcel({ address: "123 Main St", city: "Yakima", zip: "98901" }, opts());
    assert.equal(away.status, "not_found");
    assert.equal(parcelWarningText(away, "Statewide"), null);

    const down = await checkKingCountyParcel(
      { address: "600 4th Ave", city: "Seattle" },
      { baseUrl: "http://county.test", fetchImpl: (async () => new Response("no", { status: 503 })) as typeof fetch }
    );
    assert.equal(down.status, "unavailable");
    assert.equal(parcelWarningText(down, "Seattle"), null);

    const thrown = await checkKingCountyParcel(
      { address: "600 4th Ave", city: "Seattle" },
      { baseUrl: "http://county.test", fetchImpl: (async () => { throw new Error("offline"); }) as typeof fetch }
    );
    assert.equal(thrown.status, "unavailable");
  });

  test("a match on another house number or zip is somebody else's building", () => {
    const candidates = [{ address: "123 MAIN ST, Kent, WA, 98032", score: 95, location: { x: 1, y: 2 } }];
    assert.equal(pickCandidate(candidates, { address: "123 Main St", zip: "98901" }), null);
    assert.equal(pickCandidate(candidates, { address: "125 Main St" }), null);
    assert.ok(pickCandidate(candidates, { address: "123 Main St", zip: "98032" }));
  });

  test("checking many buildings in a row makes two calls each and keeps answers apart", async () => {
    const calls: string[] = [];
    const sheet = [
      { address: "10401 16th Ave SW", city: "Seattle", zip: "98146", h: "Seattle", warn: true },
      { address: "600 4th Ave", city: "Seattle", zip: "98104", h: "Seattle", warn: false },
      { address: "15100 NE 8th St", city: "Bellevue", zip: "98007", h: "Bellevue", warn: false },
      { address: "12601 76th Ave S", city: "Seattle", zip: "98178", h: "Unincorporated King County", warn: false },
    ];
    for (let round = 0; round < 3; round++) {
      for (const row of sheet) {
        const check = await checkKingCountyParcel(row, opts(calls));
        assert.equal(Boolean(parcelWarningText(check, row.h)), row.warn, `${row.address}, round ${round}`);
      }
    }
    assert.equal(calls.length, sheet.length * 3 * 2);
  });
});
