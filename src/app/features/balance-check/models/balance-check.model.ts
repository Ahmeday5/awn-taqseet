/**
 * Wire contract for `GET dashboard/balance-check`.
 *
 * The endpoint reconciles everything the company owns (assets) against
 * everything it owes (obligations). `difference = assets.total -
 * obligations.total` and `isBalanced` is the server's verdict — the client
 * never re-derives it (rounding rules live on the backend).
 */

/** Profit treasuries are excluded server-side, so only these three appear. */
export type BalanceTreasuryType = 'Main' | 'SubRepresentative' | 'Bank';

export interface BalanceTreasuryDto {
  id: number;
  name: string;
  /** Kept open (`string`) so an unknown future type degrades to a neutral badge. */
  type: BalanceTreasuryType | string;
  balance: number;
}

export interface BalanceReceivablesDto {
  amount: number;
  contractsCount: number;
  installmentsCount: number;
}

export interface BalanceWarehouseDto {
  id: number;
  name: string;
  quantity: number;
  /** Stock value at purchase cost. */
  value: number;
}

export interface BalanceSubAccountDto {
  id: number;
  name: string;
  representativeId: number | null;
  balance: number;
}

export interface BalanceAssetsDto {
  treasuriesTotal: number;
  treasuries: BalanceTreasuryDto[];
  receivables: BalanceReceivablesDto;
  inventoryTotal: number;
  warehouses: BalanceWarehouseDto[];
  subAccountsTotal: number;
  subAccounts: BalanceSubAccountDto[];
  total: number;
}

/**
 * Id of the synthetic "الشركة" line the API puts first in
 * `obligations.shareholders` — its `contributedAmount` is the company balance.
 */
export const COMPANY_SHAREHOLDER_ID = 0;

export interface BalanceShareholderDto {
  /** `COMPANY_SHAREHOLDER_ID` (0) for the company's own line. */
  id: number;
  name: string;
  /** May be negative on the company line. */
  contributedAmount: number;
}

export function isCompanyShareholderLine(row: BalanceShareholderDto): boolean {
  return row.id === COMPANY_SHAREHOLDER_ID;
}

/**
 * Current profits still held:
 * `totalProfit = profitsTreasury + companyProfitsTreasury + representativesProfits`
 * — the same figure as the profits screen; never clamped (may be negative).
 * The first five fields are informational only.
 */
export interface BalanceProfitDto {
  grossContractsProfit: number;
  revenues: number;
  expenses: number;
  distributedProfit: number;
  representativeCommission: number;
  totalProfit: number;
  /** Unsettled profits (company + shareholders pending shares). */
  profitsTreasury: number;
  /** Company profits treasury (the company balance). */
  companyProfitsTreasury: number;
  /** Σ unpaid representative commissions — negative when overpaid. */
  representativesProfits: number;
  representatives: BalanceRepresentativeProfitDto[];
  /**
   * Profit not collected yet in the non-cancelled contracts, same figure as the
   * representative statement. Display only — in neither `totalProfit` nor the total.
   */
  remainingProfit: number;
  /** Split of `remainingProfit`; the management is representative `0`. */
  remainingProfitByRepresentative: BalanceRepresentativeRemainingProfitDto[];
}

export interface BalanceRepresentativeRemainingProfitDto {
  representativeId: number;
  representativeName: string;
  remainingProfit: number;
}

export interface BalanceRepresentativeProfitDto {
  representativeId: number;
  representativeName: string;
  amount: number;
}

export interface BalanceSupplierDto {
  id: number;
  name: string;
  invoicesCount: number;
  outstanding: number;
}

export interface BalanceObligationsDto {
  /** Shareholders' capital only — the company balance now lives in `profit.companyProfitsTreasury`. */
  shareholdersCapitalTotal: number;
  /** Real shareholders only (older builds also prepended a company line, `id: 0`). */
  shareholders: BalanceShareholderDto[];
  /** The company balance — display only, already inside `profit.totalProfit`; never add it to a total. */
  companyBalance: number;
  profit: BalanceProfitDto;
  /**
   * Unrealised profit inside the remaining installments (contract margin +
   * representative commission), plus any uncovered below-cost sale loss.
   * Part of `total`.
   */
  deferredProfit: number;
  supplierPayablesTotal: number;
  suppliers: BalanceSupplierDto[];
  total: number;
}

export interface BalanceCheckDto {
  assets: BalanceAssetsDto;
  obligations: BalanceObligationsDto;
  /** `assets.total - obligations.total` */
  difference: number;
  /** `true` when `difference == 0` (server-side rounding). */
  isBalanced: boolean;
}
