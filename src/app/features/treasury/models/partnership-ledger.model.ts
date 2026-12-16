/**
 * Partnership calculator ("جدول المساهمين") model.
 *
 * The screen is a thin front-end over the existing **sub-accounts** backend:
 * each party (broker / capital owner) is a sub-account, their entitlement
 * (commission / net profit) is seeded as a Receipt voucher, and every
 * withdrawal is a Payment voucher. Only the *inputs and links* are persisted
 * locally (localStorage); all money lives on the server.
 */

/** Which linked account a figure/withdrawal belongs to. */
export enum LedgerParty {
  /** الوسيط — paid out of their commission. */
  Broker = 'broker',
  /** صاحب المال — paid out of their net profit. */
  Owner = 'owner',
}

/** Section 1 inputs — the parties and the profit terms (local only). */
export interface PartnershipTerms {
  ownerName: string;
  brokerName: string;
  operatorName: string;
  /** رأس المال */
  capital: number;
  /** نسبة الربح % (0–100) */
  profitPercent: number;
  /** نسبة عمولة الوسيط % (0–100) */
  brokerCommissionPercent: number;
}

/**
 * The locally-persisted link state — ties the on-screen calculator to the
 * server-side sub-accounts it seeds and draws from.
 */
export interface PartnershipLinks {
  /** Sub-account id for the capital owner, once created. */
  ownerAccountId: number | null;
  /** Sub-account id for the broker, once created. */
  brokerAccountId: number | null;
  /** Treasury every voucher (seed + withdrawal) posts through. */
  treasuryId: number | null;
  /** The commission already seeded for the broker (to compute top-up deltas). */
  seededBrokerCommission: number;
  /** The net profit already seeded for the owner. */
  seededOwnerNet: number;
}

/** Whole persisted state for the screen. */
export interface PartnershipLedgerState {
  terms: PartnershipTerms;
  links: PartnershipLinks;
}

export const DEFAULT_TERMS: PartnershipTerms = {
  ownerName: '',
  brokerName: '',
  operatorName: '',
  capital: 0,
  profitPercent: 0,
  brokerCommissionPercent: 0,
};

export const DEFAULT_LINKS: PartnershipLinks = {
  ownerAccountId: null,
  brokerAccountId: null,
  treasuryId: null,
  seededBrokerCommission: 0,
  seededOwnerNet: 0,
};
