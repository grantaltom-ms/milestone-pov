import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { verifyCityDisclosure, disclosureWarningText, type StyledDoc, type StyledElement } from "./disclosure.ts";
import { getRulesForJurisdiction } from "./city-rules.ts";

type Run = { text: string; bold?: boolean; size?: number };
const para = (runs: Run[], namedStyleType = "NORMAL_TEXT") => ({
  paragraph: {
    paragraphStyle: { namedStyleType },
    elements: runs.map((r) => ({
      textRun: {
        content: r.text,
        textStyle: {
          ...(r.bold === undefined ? {} : { bold: r.bold }),
          ...(r.size === undefined ? {} : { fontSize: { magnitude: r.size, unit: "PT" } }),
        },
      },
    })),
  },
});

const doc = (disclosure: ReturnType<typeof para>[], headingStyle = { bold: true, size: 20 }): StyledDoc => ({
  namedStyles: {
    styles: [
      { namedStyleType: "NORMAL_TEXT", textStyle: { fontSize: { magnitude: 11, unit: "PT" } } },
      { namedStyleType: "HEADING_1", textStyle: { bold: headingStyle.bold, fontSize: { magnitude: headingStyle.size, unit: "PT" } } },
    ],
  },
  body: {
    content: [
      para([{ text: "TOTAL AMOUNT DUE: $1,200.00\n", bold: true }]),
      para([{ text: "The following additional information only applies if your rental premises is located in the City of Burien:\n", bold: true }]),
      ...disclosure,
      para([{ text: "Landlords are required to attach Renting in Burien Handbook.\n" }]),
    ],
  },
});

const burien = getRulesForJurisdiction("Burien");
const seatac = getRulesForJurisdiction("SeaTac");

describe("city disclosure type size", () => {
  const inTable = (...cells: ReturnType<typeof para>[][]) => ({
    table: { tableRows: [{ tableCells: cells.map((content) => ({ content })) }] },
  });
  const tableDoc = (content: StyledElement[]): StyledDoc => ({
    namedStyles: { styles: [{ namedStyleType: "NORMAL_TEXT", textStyle: { fontSize: { magnitude: 11, unit: "PT" } } }] },
    body: { content },
  });

  test("finds and passes a disclosure laid out inside a table", () => {
    const d = tableDoc([
      para([{ text: "TOTAL AMOUNT DUE: $1,200.00\n", bold: true }]),
      inTable([
        para([{ text: "You have 14 days to pay the rent required by this notice.\n", bold: true, size: 16 }]),
        para([{ text: "... before the hearing date to avoid eviction.\n", bold: true, size: 16 }]),
      ]),
    ]);
    const check = verifyCityDisclosure(d, burien);
    assert.equal(check.found, true);
    assert.equal(check.ok, true, check.problems.join(" | "));
  });

  test("catches undersized text that continues the disclosure inside a table", () => {
    const d = tableDoc([
      para([{ text: "You have 14 days to pay the rent required by this notice.\n", bold: true, size: 16 }]),
      inTable([para([{ text: "... before the hearing date to avoid eviction.\n", bold: true }])]),
    ]);
    const check = verifyCityDisclosure(d, burien);
    assert.equal(check.ok, false);
    assert.match(check.problems.join(" "), /11pt, needs 16pt/);
  });

  test("passes when the whole statement is 16pt bold, from a heading style or set on the text", () => {
    const d = doc([
      para([{ text: "You have 14 days to pay the rent required by this notice. After 14 days, you may pay\n" }], "HEADING_1"),
      para([{ text: "$10.00 per month ... before the hearing date to avoid eviction.\n", bold: true, size: 16 }]),
    ]);
    const check = verifyCityDisclosure(d, burien);
    assert.equal(check.ok, true, check.problems.join(" | "));
    assert.equal(disclosureWarningText(check, "Burien", burien), null);
  });

  test("catches a second paragraph that is bold but normal size", () => {
    const d = doc([
      para([{ text: "You have 14 days to pay the rent required by this notice. After 14 days, you may pay\n" }], "HEADING_1"),
      para([{ text: "$10.00 per month ... before the hearing date to avoid eviction.\n", bold: true }]),
    ]);
    const check = verifyCityDisclosure(d, burien);
    assert.equal(check.ok, false);
    assert.match(check.problems.join(" "), /11pt, needs 16pt/);
    assert.match(disclosureWarningText(check, "Burien", burien) ?? "", /16-point bold/);
  });

  test("catches a heading style that is smaller than 16pt", () => {
    const d = doc(
      [para([{ text: "You have 30 days to pay the rent required by this notice ... to avoid eviction.\n" }], "HEADING_1")],
      { bold: true, size: 14 }
    );
    assert.equal(verifyCityDisclosure(d, seatac).ok, false);
  });

  test("catches text that is big but not bold", () => {
    const d = doc([para([{ text: "You have 30 days to pay the rent required by this notice ... to avoid eviction.\n", size: 16 }])]);
    const check = verifyCityDisclosure(d, seatac);
    assert.equal(check.ok, false);
    assert.match(check.problems.join(" "), /Not bold/);
  });

  test("text set to not bold overrides a bold heading", () => {
    const d = doc([para([{ text: "You have 30 days to pay the rent required by this notice ... to avoid eviction.\n", bold: false }], "HEADING_1")]);
    assert.equal(verifyCityDisclosure(d, seatac).ok, false);
  });

  test("a missing disclosure is reported", () => {
    const check = verifyCityDisclosure(doc([]), burien);
    assert.equal(check.found, false);
    assert.equal(check.ok, false);
  });

  test("cities without a type-size rule are not checked", () => {
    for (const city of ["Seattle", "Renton", "Kirkland"]) {
      const check = verifyCityDisclosure(doc([]), getRulesForJurisdiction(city));
      assert.equal(check.required, false);
      assert.equal(check.ok, true);
    }
  });

  test("checking the same notice many times gives the same answer", () => {
    const d = doc([para([{ text: "You have 14 days to pay the rent required by this notice ... to avoid eviction.\n", bold: true }])]);
    for (let i = 0; i < 10; i++) assert.equal(verifyCityDisclosure(d, burien).problems.length, 1);
  });
});
