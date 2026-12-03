export type LateFeeCapRule =
  | { type: "flat"; amount: number; period: string }
  | { type: "percentOfMonthlyRent"; percent: number };

export interface CityRules {
  // noticeDays is intentionally NOT stored here.
  // It is sourced per-building from column G of the mapping sheet,
  // because federal law (CARES Act) and individual lease agreements
  // can require longer notice periods than the city default.
  requiresCityEvictionLanguage?: boolean;
  requiresRightToCounselLanguage?: boolean;
  requiresCityPayOrVacateDisclosure?: boolean;
  disclosureFontSizePt?: number;
  disclosureBold?: boolean;
  /**
   * How the required statement starts, when it is worded differently from the usual "You have N days to pay the rent
   * required by this notice". King County's statement opens with its own code section, so a Burien or SeaTac template
   * put on a county building isn't mistaken for the county's form.
   */
  disclosureStart?: RegExp;
  cityDisclosureTextMustBeAttorneyEditable?: boolean;
  lateFeeCap?: LateFeeCapRule;
  prohibitNoticePreparationFees?: boolean;
  prohibitNoticeServiceFees?: boolean;
  prohibitOtherLatePaymentFees?: boolean;
  excludeLateFeesFromDemand?: boolean;
  requiresMonthYearForEachCharge?: boolean;
  allowedDemandCategories?: string[];
  disallowedDemandCategories?: string[];
  requiredPreflightChecks: string[];
}

/**
 * Charges that are not rent under RCW 59.18.030, so a pay or vacate notice may not demand them anywhere in
 * Washington, not only in Seattle. Move-in and COVID repayment installments are not on this list: RCW 59.18.283(3)
 * lets a notice demand them.
 */
export const WA_NOT_RENT_CATEGORIES: readonly string[] = [
  "late_fee",
  "attorney_fee",
  "notice_fee",
  "service_fee",
  "nsf_fee",
  "damage_charge",
  "deposit",
  "one_time_fee",
];

export const cityRules: Record<string, CityRules> = {
  Seattle: {

    requiresCityEvictionLanguage: true,
    requiresRightToCounselLanguage: true,
    requiresMonthYearForEachCharge: true,
    lateFeeCap: { type: "flat", amount: 10, period: "month" },
    prohibitNoticePreparationFees: true,
    prohibitNoticeServiceFees: true,
    excludeLateFeesFromDemand: true,
    allowedDemandCategories: [
      "monthly_rent",
      "utilities",
      "parking",
      "storage",
      "move_in_installment",
      "covid_repayment_installment",
      "other_recurring_periodic_lease_charge",
    ],
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "Seattle city eviction language included in template",
      "Right-to-legal-counsel language included in template",
      "No late fees, notice fees, or NSF fees included in demand",
      "Personal-service attempt workflow reviewed",
      "Each charge itemized with month and year",
    ],
  },

  Burien: {

    requiresCityPayOrVacateDisclosure: true,
    disclosureFontSizePt: 16,
    disclosureBold: true,
    lateFeeCap: { type: "flat", amount: 10, period: "month" },
    prohibitOtherLatePaymentFees: true,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "Burien 16-point bold disclosure included in template",
      "Rental housing business license compliance confirmed",
      "Rental inspection compliance confirmed (if applicable)",
      "Tenant information packet compliance confirmed",
    ],
  },

  SeaTac: {

    requiresCityPayOrVacateDisclosure: true,
    disclosureFontSizePt: 16,
    disclosureBold: true,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    cityDisclosureTextMustBeAttorneyEditable: true,
    requiredPreflightChecks: [
      "SeaTac 16-point bold disclosure included in template",
      "Renting in SeaTac Guide compliance confirmed",
      "Fixed-income due-date accommodation checked",
      "Just-cause basis confirmed",
    ],
  },

  Redmond: {

    requiresCityPayOrVacateDisclosure: false,
    lateFeeCap: { type: "percentOfMonthlyRent", percent: 1.5 },
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "No Redmond-specific pay-or-vacate disclosure found — statewide form used",
      "Late fees excluded from demand",
    ],
  },

  Renton: {

    requiresCityPayOrVacateDisclosure: false,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "No Renton-specific pay-or-vacate disclosure found — statewide form used",
      "Rental registration/inspection compliance reviewed (if applicable)",
    ],
  },

  "Des Moines": {

    requiresCityPayOrVacateDisclosure: false,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "No Des Moines-specific pay-or-vacate disclosure found — statewide form used",
    ],
  },

  Bellevue: {

    requiresCityPayOrVacateDisclosure: false,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "No Bellevue-specific pay-or-vacate disclosure found — statewide form used",
    ],
  },

  Issaquah: {

    requiresCityPayOrVacateDisclosure: false,
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "No Issaquah-specific pay-or-vacate disclosure found — statewide form used",
      "Rent-increase rules handled separately — not part of pay-or-vacate notice",
    ],
  },

  // Outside every city's limits in King County (White Center, Skyway, Fairwood and the like), even when the mailing
  // city says Seattle, Renton or Kent. King County Code 12.25 (Ordinance 19311) gives tenants 30 days to pay, caps
  // late fees at 1.5% of the monthly rent, and requires the county's statement in 16-point bold type (KCC 12.25.130),
  // on the county's own Nonpayment Notice (kingcounty.gov/eviction-notices). The 30 days are applied in
  // notice-period.ts, whatever column G says.
  "Unincorporated King County": {

    requiresCityPayOrVacateDisclosure: true,
    disclosureFontSizePt: 16,
    disclosureBold: true,
    disclosureStart: /king county code[\s\S]*you have \d+ days to pay the rent required by this notice/i,
    lateFeeCap: { type: "percentOfMonthlyRent", percent: 1.5 },
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      "Template is King County's own Nonpayment Notice, with the county's 30-day statement in 16-point bold (KCC 12.25.130)",
      "Building confirmed outside every city's limits (a Seattle, Renton or Kent mailing city doesn't decide this)",
      "30-day notice period used (KCC 12.25.030(A)(1)(a))",
      "Late fees excluded from demand (capped at 1.5% of monthly rent, KCC 12.25.060)",
      "Compare with the current county form at kingcounty.gov/eviction-notices before serving",
    ],
  },
};

/**
 * Looks up city rules by jurisdiction string (case-insensitive, partial match).
 * Falls back to a safe default if the jurisdiction isn't in the table.
 */
export function getRulesForJurisdiction(jurisdiction: string): CityRules {
  const normalised = jurisdiction.trim().toLowerCase();

  const match = Object.entries(cityRules).find(([city]) =>
    normalised.includes(city.toLowerCase())
  );

  if (match) return match[1];

  // Safe statewide fallback
  return {
    excludeLateFeesFromDemand: true,
    disallowedDemandCategories: [...WA_NOT_RENT_CATEGORIES],
    requiredPreflightChecks: [
      `No city-specific rules found for "${jurisdiction}" — statewide form used`,
      "Verify with counsel before serving",
    ],
  };
}

/**
 * The notice forms this tool generates are written to Washington's landlord-
 * tenant statutes. Nonpayment notices in other states are governed by
 * different law — California, for one, requires a three-day notice to pay or
 * quit on its own form — so serving a Washington form outside Washington is
 * not a formatting mismatch, it is an invalid notice.
 *
 * Column E of the mapping sheet is therefore a hard gate, not a label.
 */
const WASHINGTON = new Set(["wa", "washington"]);

export interface StateCheck {
  serviceable: boolean;
  /** Plain-English explanation for the manager. Set only when not serviceable. */
  reason?: string;
}

export function checkServiceableState(
  state: string,
  propertyName: string
): StateCheck {
  const trimmed = (state ?? "").trim();

  // A blank state is unknown, not assumed-Washington: the stakes of guessing
  // wrong are an unservable notice, and the fix is one cell in the sheet.
  if (!trimmed) {
    return {
      serviceable: false,
      reason:
        `No state is set for "${propertyName}" in the mapping sheet (column E). ` +
        `Fill it in before generating a notice — these forms are valid in Washington only.`,
    };
  }

  if (WASHINGTON.has(trimmed.toLowerCase())) return { serviceable: true };

  return {
    serviceable: false,
    reason:
      `"${propertyName}" is in ${trimmed}, not Washington. These notice forms are ` +
      `written to Washington law and are not valid in ${trimmed}, so no notice was ` +
      `generated. Handle this property's nonpayment notice under ${trimmed} law instead.`,
  };
}
