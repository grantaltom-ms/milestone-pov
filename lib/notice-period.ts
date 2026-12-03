import type { ParsedNotice } from "./claude.ts";

/**
 * The notice period the bot actually prints. Column G of the mapping sheet sets it for each building, but two things
 * raise it to 30 days whatever the sheet says, the same way the POV app does:
 *
 * 1. A housing authority voucher. The federal CARES Act (15 U.S.C. § 9058(c)) requires 30 days' notice for a
 *    "covered dwelling", and one voucher tenant makes the whole property covered, so every notice there gives 30
 *    days. The bot sees one tenant's report at a time, so when a report shows a housing authority payment it gives
 *    this notice 30 days and asks for column G to be changed, so the rest of the property's notices follow.
 * 2. Unincorporated King County. King County Code 12.25.030(A)(1)(a) gives tenants 30 days to pay.
 *
 * It never lowers the sheet's number.
 */
export const MIN_COVERED_NOTICE_DAYS = 30;

/**
 * Charge and payment descriptions that belong to a housing authority (the same pattern the POV app uses): its
 * share of the rent ("HAP"), or a payment it made.
 */
const HOUSING_ASSISTANCE_DESCRIPTION =
  /\b(HAP|PHA|housing assistance( payment)?|subsid(y|ized)|section 8|voucher (portion|rent|payment)|KCHA|SHA|RHA|housing authority)\b/i;

export function isHousingAssistanceDescription(description: string): boolean {
  return HOUSING_ASSISTANCE_DESCRIPTION.test(description);
}

/** True when any line on the report is a housing authority's payment or share. */
export function reportShowsHousingAssistance(parsed: ParsedNotice): boolean {
  const lines = [...parsed.rent_charges, ...parsed.utility_charges, ...parsed.recurring_fees, ...parsed.payments];
  return lines.some((line) => isHousingAssistanceDescription(line.description ?? ""));
}

export function isUnincorporatedKingCounty(jurisdiction: string | null | undefined): boolean {
  return /\bunincorporated king county\b/i.test(jurisdiction ?? "");
}

export interface NoticePeriod {
  /** The number printed on the notice and used for the pay-by dates, as a string like the sheet's. */
  days: string;
  /** True when the sheet's number was raised. */
  raised: boolean;
  /** For Slack, when the sheet's number was raised; null otherwise. */
  warning: string | null;
}

export function noticePeriod(sheetDays: string, jurisdiction: string, parsed: ParsedNotice): NoticePeriod {
  const reasons: string[] = [];
  if (reportShowsHousingAssistance(parsed)) {
    reasons.push(
      "The report shows a housing authority payment, so this tenant has a voucher. The federal CARES Act requires 30 days, and one voucher tenant makes every notice at the property 30 days."
    );
  }
  if (isUnincorporatedKingCounty(jurisdiction)) {
    reasons.push("Unincorporated King County gives tenants 30 days to pay (KCC 12.25.030).");
  }

  const sheet = Number(sheetDays);
  const sheetOk = Number.isInteger(sheet) && sheet > 0;
  if (reasons.length === 0 || (sheetOk && sheet >= MIN_COVERED_NOTICE_DAYS)) {
    return { days: sheetDays, raised: false, warning: null };
  }

  const said = sheetOk ? `the ${sheet} days in the mapping sheet` : "the mapping sheet's notice days";
  return {
    days: String(MIN_COVERED_NOTICE_DAYS),
    raised: true,
    warning:
      `:warning: *This notice gives ${MIN_COVERED_NOTICE_DAYS} days, not ${said}.* ${reasons.join(" ")} ` +
      `Change column G for this property to ${MIN_COVERED_NOTICE_DAYS} so every notice there gives ${MIN_COVERED_NOTICE_DAYS} days.`,
  };
}
