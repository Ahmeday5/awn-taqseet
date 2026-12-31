/** One operation inside a group of identical deposits/withdrawals. */
export interface CompanyBalanceDuplicateItem {
  id: number;
  voucherNumber: string | null;
  recordedAt: string | null;
  userName: string | null;
}

/** Operations sharing type, amount, day, treasury and notes — may still be genuine. */
export interface CompanyBalanceDuplicateGroup {
  direction: string | null;
  amount: number;
  date: string;
  treasuryId: number | null;
  treasuryName: string | null;
  notes: string | null;
  count: number;
  /** Amount of every operation beyond the first. */
  excessAmount: number;
  transactions: CompanyBalanceDuplicateItem[] | null;
}

/** Voucher whose treasury movements are missing, extra or of a different amount. */
export interface CompanyBalanceLedgerIssue {
  voucherId: number;
  voucherNumber: string | null;
  voucherAmount: number | null;
  companyMovementsCount: number;
  companyMovementsNet: number;
  cashMovementsCount: number;
  cashMovementsNet: number;
  issue: string | null;
}

/** `GET dashboard/shareholders/company-balance/duplicates-report` — read-only. */
export interface CompanyBalanceDuplicatesReport {
  transactionsCount: number;
  suspectedDuplicates: CompanyBalanceDuplicateGroup[] | null;
  suspectedNetExcess: number;
  ledgerIssues: CompanyBalanceLedgerIssue[] | null;
}
