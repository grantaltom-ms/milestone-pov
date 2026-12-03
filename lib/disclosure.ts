/**
 * Checks that a finished notice prints the city's pay or vacate disclosure the way the city requires.
 *
 * Burien and SeaTac require the "You have N days to pay the rent required by this notice ... to avoid eviction"
 * statement in 16-point bold type, and unincorporated King County requires its own "... you have 30 days to pay the
 * rent required by this notice ... awarded to the landlord by a judge" statement the same way (KCC 12.25.130). The bot copies a hand-kept Google Doc template for each city, so the only way to
 * know the printed notice meets that rule is to read the finished document back, the same way the Declaration of
 * Service is checked (lib/declaration.ts).
 *
 * Google Docs often gives a heading its size and bold from the paragraph's named style (Heading 1, for one) rather
 * than on the text itself, so the check works out the size and bold each piece of text will actually print with.
 */
import type { CityRules } from "./city-rules";

export interface StyledTextStyle {
  bold?: boolean | null;
  fontSize?: { magnitude?: number | null; unit?: string | null } | null;
}
export interface StyledParagraph {
  elements?: Array<{ textRun?: { content?: string | null; textStyle?: StyledTextStyle | null } | null }> | null;
  paragraphStyle?: { namedStyleType?: string | null } | null;
}
/** A piece of a document's body: a paragraph, or a table whose cells hold more pieces. */
export interface StyledElement {
  paragraph?: StyledParagraph | null;
  table?: { tableRows?: Array<{ tableCells?: Array<{ content?: StyledElement[] | null }> | null }> | null } | null;
  tableOfContents?: { content?: StyledElement[] | null } | null;
}
export interface StyledDoc {
  body?: { content?: StyledElement[] | null } | null;
  namedStyles?: { styles?: Array<{ namedStyleType?: string | null; textStyle?: StyledTextStyle | null }> | null } | null;
}

export interface DisclosureCheck {
  /** False when the city has no type-size rule, so nothing was checked. */
  required: boolean;
  found: boolean;
  ok: boolean;
  problems: string[];
}

const START = /you have \d+ days to pay the rent required by this notice/i;
// Burien's and SeaTac's statement ends "to avoid eviction"; King County's ends "awarded to the landlord by a judge".
const END = /to avoid eviction|awarded to the landlord by a judge/i;
/** Google Docs' own size for normal text when a document does not set one. */
const DOCS_DEFAULT_SIZE = 11;

/** Every paragraph in reading order, including those inside table cells, which templates often use for layout. */
function allParagraphs(content: StyledElement[] | null | undefined): StyledParagraph[] {
  const out: StyledParagraph[] = [];
  for (const c of content ?? []) {
    if (c.paragraph) out.push(c.paragraph);
    for (const row of c.table?.tableRows ?? []) for (const cell of row.tableCells ?? []) out.push(...allParagraphs(cell.content));
    if (c.tableOfContents) out.push(...allParagraphs(c.tableOfContents.content));
  }
  return out;
}

function paragraphText(p: StyledParagraph): string {
  return (p.elements ?? []).map((e) => e.textRun?.content ?? "").join("");
}

export function verifyCityDisclosure(doc: StyledDoc, rules: CityRules): DisclosureCheck {
  const minSize = rules.disclosureFontSizePt;
  const mustBeBold = rules.disclosureBold === true;
  if (!rules.requiresCityPayOrVacateDisclosure || (!minSize && !mustBeBold)) {
    return { required: false, found: false, ok: true, problems: [] };
  }

  const named = new Map<string, StyledTextStyle>();
  for (const s of doc.namedStyles?.styles ?? []) if (s.namedStyleType) named.set(s.namedStyleType, s.textStyle ?? {});
  const normal = named.get("NORMAL_TEXT") ?? {};

  const paragraphs = allParagraphs(doc.body?.content);
  const start = rules.disclosureStart ?? START;
  const startIndex = paragraphs.findIndex((p) => start.test(paragraphText(p)));
  if (startIndex === -1) {
    return {
      required: true,
      found: false,
      ok: false,
      problems: ['The city disclosure ("You have … days to pay the rent required by this notice") was not found.'],
    };
  }

  const problems = new Set<string>();
  for (let i = startIndex; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const style = named.get(p.paragraphStyle?.namedStyleType ?? "NORMAL_TEXT") ?? {};
    for (const el of p.elements ?? []) {
      const run = el.textRun;
      if (!run?.content || !run.content.trim()) continue;
      const own = run.textStyle ?? {};
      const bold = own.bold ?? style.bold ?? normal.bold ?? false;
      const size = own.fontSize?.magnitude ?? style.fontSize?.magnitude ?? normal.fontSize?.magnitude ?? DOCS_DEFAULT_SIZE;
      const snippet = run.content.trim().slice(0, 40);
      if (mustBeBold && !bold) problems.add(`Not bold: "${snippet}…"`);
      if (minSize && size < minSize) problems.add(`${size}pt, needs ${minSize}pt: "${snippet}…"`);
    }
    if (END.test(paragraphText(p))) break;
  }

  return { required: true, found: true, ok: problems.size === 0, problems: [...problems] };
}

/** The Slack warning for a disclosure that will not print as the city requires, or null when it is fine. */
export function disclosureWarningText(check: DisclosureCheck, jurisdiction: string, rules: CityRules): string | null {
  if (check.ok) return null;
  if (!check.found && /\bunincorporated king county\b/i.test(jurisdiction)) {
    return (
      `:warning: *This notice is not on King County's own Nonpayment Notice.* The county's 30-day statement ` +
      `("you have 30 days to pay the rent required by this notice") wasn't found, and unincorporated King County ` +
      `requires the county's form, with that statement in 16-point bold (KCC 12.25.130). Point column I for this ` +
      `property at a template made from the county's form (kingcounty.gov/eviction-notices) and make the notice again ` +
      `before serving.`
    );
  }
  const rule = [rules.disclosureFontSizePt ? `${rules.disclosureFontSizePt}-point` : "", rules.disclosureBold ? "bold" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    `:warning: *The ${jurisdiction} disclosure on this notice is not printed in ${rule} type, as the city requires.* ` +
    `Fix the template (and this copy) before serving.\n` +
    check.problems.map((p) => `• ${p}`).join("\n")
  );
}
