import { test } from "node:test";
import assert from "node:assert/strict";
import { isWaLegalHoliday, payByDate, payByDatesText, todayInWashington } from "./pay-by-date.ts";

// The same cases as the public POV app's database tests (supabase/tests/pay-by-date.test.ts), so both apps agree.
const cases: Array<[string, Parameters<typeof payByDate>[1], number, string]> = [
  ["2026-12-01", "personal", 14, "2026-12-15"],
  ["2026-12-01", "post_and_mail", 14, "2026-12-21"], // Dec 20 is a Sunday
  ["2026-12-02", "substituted", 14, "2026-12-21"],
  ["2026-12-02", "substituted", 14, "2026-12-21"],
  ["2026-12-05", "personal", 14, "2026-12-21"], // Dec 19 Saturday
  ["2026-12-11", "personal", 14, "2026-12-28"], // Christmas Friday, then the weekend
  ["2026-11-12", "personal", 14, "2026-11-30"], // Thanksgiving and the day after
  ["2026-12-13", "post_and_mail", 14, "2027-01-04"], // New Year's Day Friday, then the weekend
  ["2026-12-01", "personal", 30, "2026-12-31"],
  ["2026-12-01", "substituted", 30, "2027-01-05"],
];

for (const [served, method, days, expected] of cases) {
  test(`served ${served} (${method}, ${days} days) → ${expected}`, () => {
    assert.equal(payByDate(served, method, days), expected);
  });
}

test("observed holidays: a Saturday holiday moves to Friday, a Sunday one to Monday", () => {
  assert.equal(isWaLegalHoliday("2026-07-03"), true); // July 4, 2026 is a Saturday
  assert.equal(isWaLegalHoliday("2027-12-31"), true); // Jan 1, 2028 is a Saturday
  assert.equal(isWaLegalHoliday("2028-12-26"), false); // Dec 25, 2028 is a Monday
  assert.equal(isWaLegalHoliday("2027-12-24"), true); // Dec 25, 2027 is a Saturday
});

test("gives the same dates when asked many times in a row", () => {
  for (let i = 0; i < 20; i++) assert.equal(payByDate("2026-12-01", "post_and_mail", 14), "2026-12-21");
});

test("refuses a bad date, method or day count", () => {
  assert.throws(() => payByDate("2026-02-30", "personal", 14));
  assert.throws(() => payByDate("soon", "personal", 14));
  assert.throws(() => payByDate("2026-12-01", "email" as never, 14));
  // Mail alone is not service in Washington (RCW 59.12.040); the mailed copy always goes with another way.
  assert.throws(() => payByDate("2026-12-01", "mail" as never, 14));
  assert.throws(() => payByDate("2026-12-01", "personal", 0));
});

test("the Slack text shows both dates", () => {
  const text = payByDatesText("2026-12-01", 14);
  assert.match(text, /December 1, 2026/);
  assert.match(text, /in person: \*December 15, 2026\*/);
  assert.match(text, /posted on the door and mailed \(5 extra days\): \*December 21, 2026\*/);
});

test("today is Washington's date, not the server's", () => {
  // 2026-12-02 03:00 UTC is still December 1 in Seattle.
  assert.equal(todayInWashington(new Date("2026-12-02T03:00:00Z")), "2026-12-01");
});
