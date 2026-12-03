import { test, describe } from "node:test";
import assert from "node:assert/strict";
import type { ParsedNotice } from "./claude.ts";
import { noticePeriod, reportShowsHousingAssistance, isUnincorporatedKingCounty } from "./notice-period.ts";

function report(overrides: Partial<ParsedNotice> = {}): ParsedNotice {
  return {
    tenant_name: "Test Tenant",
    property: "Castle",
    address: "2132 2nd Avenue #406, Seattle, WA 98121",
    rent_charges: [{ description: "Rental Charges - March 2026", amount: 1800, date: "2026-03-01", category: "monthly_rent" }],
    utility_charges: [],
    recurring_fees: [],
    payments: [{ description: "Payment applied to Rental Charges", amount: 200, date: "2026-03-10", category: "payment" }],
    late_fees: [],
    ...overrides,
  };
}

const withHap = () =>
  report({
    payments: [
      { description: "KCHA HAP payment - March 2026", amount: 1200, date: "2026-03-03", category: "payment" },
      { description: "Payment applied to Rental Charges", amount: 200, date: "2026-03-10", category: "payment" },
    ],
  });

describe("housing authority lines on the report", () => {
  test("a housing authority payment marks a voucher tenant", () => {
    assert.equal(reportShowsHousingAssistance(withHap()), true);
    for (const description of ["Housing Assistance Payment", "Section 8 portion", "Seattle Housing Authority payment", "SHA HAP", "RHA payment"]) {
      assert.equal(
        reportShowsHousingAssistance(report({ payments: [{ description, amount: 100, date: null, category: "payment" }] })),
        true,
        description
      );
    }
  });

  test("ordinary lines and look-alike words don't", () => {
    assert.equal(reportShowsHousingAssistance(report()), false);
    for (const description of ["Shaw Parking", "Happy Hour Fee", "Chapter rent", "Washer rent"]) {
      assert.equal(
        reportShowsHousingAssistance(report({ recurring_fees: [{ description, amount: 10, date: null, category: "parking" }] })),
        false,
        description
      );
    }
  });
});

describe("the notice period printed", () => {
  test("a voucher tenant raises 14 days to 30 and asks for column G to change", () => {
    const period = noticePeriod("14", "Seattle", withHap());
    assert.equal(period.days, "30");
    assert.equal(period.raised, true);
    assert.match(period.warning ?? "", /gives 30 days, not the 14 days in the mapping sheet/);
    assert.match(period.warning ?? "", /CARES Act/);
    assert.match(period.warning ?? "", /Change column G for this property to 30/);
  });

  test("unincorporated King County raises 14 days to 30", () => {
    assert.equal(isUnincorporatedKingCounty("Unincorporated King County"), true);
    assert.equal(isUnincorporatedKingCounty("King County"), false);
    const period = noticePeriod("14", "Unincorporated King County", report());
    assert.equal(period.days, "30");
    assert.match(period.warning ?? "", /KCC 12\.25\.030/);
  });

  test("both reasons are given when both apply", () => {
    const period = noticePeriod("14", "Unincorporated King County", withHap());
    assert.match(period.warning ?? "", /CARES Act[\s\S]*KCC 12\.25\.030/);
  });

  test("a blank column G is raised too", () => {
    const period = noticePeriod("", "Unincorporated King County", report());
    assert.equal(period.days, "30");
    assert.match(period.warning ?? "", /the mapping sheet's notice days/);
  });

  test("it never lowers the sheet and leaves other notices alone", () => {
    assert.deepEqual(noticePeriod("60", "Unincorporated King County", withHap()), { days: "60", raised: false, warning: null });
    assert.deepEqual(noticePeriod("30", "Seattle", withHap()), { days: "30", raised: false, warning: null });
    assert.deepEqual(noticePeriod("14", "Seattle", report()), { days: "14", raised: false, warning: null });
    assert.deepEqual(noticePeriod("14", "Burien", report()), { days: "14", raised: false, warning: null });
  });

  test("the same report gives the same answer every time", () => {
    const first = noticePeriod("14", "Seattle", withHap());
    for (let i = 0; i < 20; i++) assert.deepEqual(noticePeriod("14", "Seattle", withHap()), first);
    for (let i = 0; i < 20; i++) assert.equal(noticePeriod("14", "Seattle", report()).days, "14");
  });
});
