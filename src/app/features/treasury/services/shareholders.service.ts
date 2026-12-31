import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import { API_ENDPOINTS } from '../../../core/constants/api-endpoints.const';
import { PagedResponse } from '../../../core/models/api-response.model';
import {
  withCache,
  withCacheBypass,
  withCacheInvalidate,
  withInlineHandling,
  withSkipLoader,
} from '../../../core/http/http-context.tokens';
import { map } from 'rxjs/operators';
import {
  asPaged,
  fetchAllPages,
  toList,
  toPaged,
} from '../../../core/utils/api-list.util';
import {
  CompanyBalanceTransaction,
  CompanyBalanceTransactionPayload,
  CompanyBalanceTxSource,
  ConsolidateHistoricalResult,
  CreateShareholderPayload,
  ReconcileHistoricalResult,
  Shareholder,
  ShareholdersQuery,
  ShareholdersSummary,
  UpdateShareholderPayload,
} from '../models/shareholder.model';
import {
  CapitalClassification,
  CapitalClassificationPayload,
  CapitalClassificationsQuery,
  CapitalClassificationStatement,
  CapitalClassificationStatementEntry,
  CapitalClassificationStatementQuery,
} from '../models/capital-classification.model';
import {
  CreateProfitSettlementPayload,
  ProfitSettlement,
  ProfitSettlementPreview,
  ProfitSettlementPreviewQuery,
  ProfitSettlementRow,
  ProfitSettlementsQuery,
  ProfitRoundingFixResult,
} from '../models/profit-settlement.model';
import {
  CapitalizeAllProfitsPayload,
  CapitalizeProfitPayload,
  CapitalizeProfitsResult,
  CapitalTransaction,
  CapitalTransactionsQuery,
  CreateCapitalTransactionPayload,
  ReinvestAllDistributedProfitsPayload,
  ReinvestAllDistributedProfitsResult,
  ReinvestDistributedProfitPayload,
  UpdateCapitalTransactionPayload,
  WithdrawDistributedProfitPayload,
} from '../models/capital-transaction.model';
import {
  ShareholderStatement,
  StatementQuery,
} from '../models/shareholder-statement.model';
import { CompanyBalanceDuplicatesReport } from '../models/company-balance-duplicates.model';
import {
  CompanyProfitStatement,
  CompanyProfitStatementQuery,
} from '../models/company-profit-statement.model';
import { ShareholderTreasuryLookup } from '../models/shareholder-treasury-lookup.model';

/**
 * A shareholder's contribution moves capital-treasury money and recomputes
 * every partner's `ownedPercentage`, so writes invalidate both the
 * shareholders list and the treasury scope — balances refetch everywhere.
 */
const SHAREHOLDERS_CACHE_KEY = 'shareholder';
const TREASURY_CACHE_KEY = 'treasur';
/**
 * `dashboard/company-profit-statement` matches neither key above, yet every
 * capital/profit write moves the company balance — so it gets its own scope.
 */
const COMPANY_STATEMENT_CACHE_KEY = 'company-profit-statement';

/** Scopes dropped by any write that moves money or shifts ownership %. */
const MONEY_WRITE_SCOPES = [
  SHAREHOLDERS_CACHE_KEY,
  TREASURY_CACHE_KEY,
  COMPANY_STATEMENT_CACHE_KEY,
] as const;

/** Short TTL: ownership percentages shift whenever any partner is added/removed. */
const SHAREHOLDERS_TTL_MS = 60 * 1000;

@Injectable({ providedIn: 'root' })
export class ShareholdersService {
  private readonly api = inject(ApiService);

  list(query: ShareholdersQuery = {}): Observable<PagedResponse<Shareholder>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.base, {
        params: this.toParams(query),
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      })
      .pipe(toPaged<Shareholder>());
  }

  /** User-driven refresh — bypasses the in-memory cache. */
  refresh(query: ShareholdersQuery = {}): Observable<PagedResponse<Shareholder>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.base, {
        params: this.toParams(query),
        context: withCacheBypass(withCache({ ttlMs: SHAREHOLDERS_TTL_MS })),
      })
      .pipe(toPaged<Shareholder>());
  }

  getById(id: number): Observable<Shareholder> {
    return this.api.get<Shareholder>(API_ENDPOINTS.shareholders.byId(id), {
      context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
    });
  }

  create(payload: CreateShareholderPayload): Observable<Shareholder> {
    return this.api.post<Shareholder>(
      API_ENDPOINTS.shareholders.base,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  update(
    id: number,
    payload: UpdateShareholderPayload,
  ): Observable<Shareholder> {
    return this.api.put<Shareholder>(
      API_ENDPOINTS.shareholders.byId(id),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  delete(id: number): Observable<{ message: string }> {
    return this.api.delete<{ message: string }>(
      API_ENDPOINTS.shareholders.byId(id),
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  private toParams(query: ShareholdersQuery): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
      search: query.search?.trim() || undefined,
    };
  }

  // ─────────────── profit settlements ───────────────

  /**
   * Dry-run of the next distribution. Never cached (it must reflect the live
   * profits balance) and runs without the global loader so the modal can show
   * its own spinner. `lines` is paginated/searchable server-side; the totals
   * stay whole-population regardless of `query`.
   */
  previewSettlement(
    query: ProfitSettlementPreviewQuery = {},
  ): Observable<ProfitSettlementPreview> {
    return this.api.get<ProfitSettlementPreview>(
      API_ENDPOINTS.shareholders.profitSettlementPreview,
      {
        params: this.toPreviewParams(query),
        context: withSkipLoader(),
      },
    );
  }

  private toPreviewParams(
    query: ProfitSettlementPreviewQuery,
  ): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
      search: query.search?.trim() || undefined,
    };
  }

  /**
   * Executes the distribution: drains the profits treasury and issues a
   * payment voucher per shareholder. Invalidates shareholders (profit totals)
   * and treasury (balances + vouchers) scopes.
   */
  settleProfits(
    payload: CreateProfitSettlementPayload,
  ): Observable<ProfitSettlement> {
    return this.api.post<ProfitSettlement>(
      API_ENDPOINTS.shareholders.profitSettlement,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Admin maintenance: books sub-1.00 rounding residue left in the profits
   * treasury against the company balance. Idempotent; amounts ≥ 1.00 are
   * left untouched and returned as `NeedsReview`.
   */
  fixSettlementRounding(): Observable<ProfitRoundingFixResult> {
    return this.api.post<ProfitRoundingFixResult>(
      API_ENDPOINTS.shareholders.profitSettlementFixRounding,
      {},
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  listSettlements(
    query: ProfitSettlementsQuery = {},
  ): Observable<PagedResponse<ProfitSettlementRow>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.profitSettlements, {
        params: this.toSettlementParams(query),
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      })
      .pipe(toPaged<ProfitSettlementRow>());
  }

  refreshSettlements(
    query: ProfitSettlementsQuery = {},
  ): Observable<PagedResponse<ProfitSettlementRow>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.profitSettlements, {
        params: this.toSettlementParams(query),
        context: withCacheBypass(withCache({ ttlMs: SHAREHOLDERS_TTL_MS })),
      })
      .pipe(toPaged<ProfitSettlementRow>());
  }

  getSettlement(id: number): Observable<ProfitSettlement> {
    return this.api.get<ProfitSettlement>(
      API_ENDPOINTS.shareholders.profitSettlementById(id),
      { context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }) },
    );
  }

  private toSettlementParams(
    query: ProfitSettlementsQuery,
  ): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
    };
  }

  // ─────────────── capital movements ───────────────

  /**
   * Rolls part of a shareholder's accrued profit into their capital, drawn from
   * the profits treasury. Changes both the partner's capital/profit figures and
   * the profits-treasury balance, so it invalidates both scopes.
   */
  capitalizeProfit(
    shareholderId: number,
    payload: CapitalizeProfitPayload,
  ): Observable<CapitalizeProfitsResult> {
    return this.api.post<CapitalizeProfitsResult>(
      API_ENDPOINTS.shareholders.capitalizeProfit(shareholderId),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Books part of a shareholder's already-distributed profit back into their
   * capital. Ledger-only (no treasury balance moves), but capital and every
   * partner's ownership % shift, so both scopes are invalidated to keep
   * shareholder lists and treasury-side views consistent.
   */
  reinvestDistributedProfit(
    shareholderId: number,
    payload: ReinvestDistributedProfitPayload,
  ): Observable<CapitalTransaction> {
    return this.api.post<CapitalTransaction>(
      API_ENDPOINTS.shareholders.reinvestDistributedProfit(shareholderId),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Pays part of a shareholder's distributed profit out in cash from the
   * chosen treasury. Capital is untouched, but the treasury balance moves, so
   * both scopes are invalidated.
   */
  withdrawDistributedProfit(
    shareholderId: number,
    payload: WithdrawDistributedProfitPayload,
  ): Observable<unknown> {
    return this.api.post<unknown>(
      API_ENDPOINTS.shareholders.withdrawDistributedProfit(shareholderId),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Books every shareholder's full distributed-profit balance into their
   * capital in one shot. Ledger-only, but every partner's capital and
   * ownership % shift, so both scopes are invalidated.
   */
  reinvestAllDistributedProfits(
    payload: ReinvestAllDistributedProfitsPayload,
  ): Observable<ReinvestAllDistributedProfitsResult> {
    return this.api.post<ReinvestAllDistributedProfitsResult>(
      API_ENDPOINTS.shareholders.reinvestAllDistributedProfits,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Rolls every shareholder's AccruedProfit into their capital in one shot.
   * Invalidates both shareholders and treasury scopes (balances + percentages shift).
   */
  capitalizeAllProfits(
    payload: CapitalizeAllProfitsPayload,
  ): Observable<CapitalizeProfitsResult> {
    return this.api.post<CapitalizeProfitsResult>(
      API_ENDPOINTS.shareholders.capitalizeAllProfits,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Records a deposit (`Receipt`) or withdrawal (`Payment`) against a
   * shareholder's capital, moving money in/out of the chosen treasury.
   * Recomputes every partner's ownership %, so both scopes are invalidated.
   */
  createCapitalTransaction(
    shareholderId: number,
    payload: CreateCapitalTransactionPayload,
  ): Observable<CapitalTransaction> {
    return this.api.post<CapitalTransaction>(
      API_ENDPOINTS.shareholders.capitalTransactions(shareholderId),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Edits a previously recorded deposit/withdrawal in place (not available for
   * profit-capitalisation rows). Recomputes ownership %, so both scopes are invalidated.
   */
  updateCapitalTransaction(
    shareholderId: number,
    transactionId: number,
    payload: UpdateCapitalTransactionPayload,
  ): Observable<CapitalTransaction> {
    return this.api.put<CapitalTransaction>(
      API_ENDPOINTS.shareholders.capitalTransactionById(shareholderId, transactionId),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Deletes a deposit/withdrawal or a distributed-profit reinvestment/cash
   * withdrawal (the latter two return their amount to the distributed-profit
   * balance; a withdrawal also refunds its treasury). Not
   * available for profit-capitalisation rows. Recomputes ownership %, so both
   * scopes are invalidated.
   */
  deleteCapitalTransaction(
    shareholderId: number,
    transactionId: number,
  ): Observable<{ message: string }> {
    return this.api.delete<{ message: string }>(
      API_ENDPOINTS.shareholders.capitalTransactionById(shareholderId, transactionId),
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  listCapitalTransactions(
    shareholderId: number,
    query: CapitalTransactionsQuery = {},
  ): Observable<PagedResponse<CapitalTransaction>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.capitalTransactions(shareholderId), {
        params: this.toCapitalTxParams(query),
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      })
      .pipe(toPaged<CapitalTransaction>());
  }

  refreshCapitalTransactions(
    shareholderId: number,
    query: CapitalTransactionsQuery = {},
  ): Observable<PagedResponse<CapitalTransaction>> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.capitalTransactions(shareholderId), {
        params: this.toCapitalTxParams(query),
        context: withCacheBypass(withCache({ ttlMs: SHAREHOLDERS_TTL_MS })),
      })
      .pipe(toPaged<CapitalTransaction>());
  }

  private toCapitalTxParams(
    query: CapitalTransactionsQuery,
  ): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
      classificationId: query.classificationId ?? undefined,
    };
  }

  // ─────────────── shareholder statement ───────────────

  getStatement(
    shareholderId: number,
    query: StatementQuery = {},
  ): Observable<ShareholderStatement> {
    return this.api.get<ShareholderStatement>(
      API_ENDPOINTS.shareholders.statement(shareholderId),
      {
        params: this.toStatementParams(query),
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      },
    );
  }

  refreshStatement(
    shareholderId: number,
    query: StatementQuery = {},
  ): Observable<ShareholderStatement> {
    return this.api.get<ShareholderStatement>(
      API_ENDPOINTS.shareholders.statement(shareholderId),
      {
        params: this.toStatementParams(query),
        context: withCacheBypass(withCache({ ttlMs: SHAREHOLDERS_TTL_MS })),
      },
    );
  }

  private toStatementParams(query: StatementQuery): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      classificationId: query.classificationId ?? undefined,
    };
  }

  // ─────────────── company profit statement ───────────────

  getCompanyProfitStatement(
    query: CompanyProfitStatementQuery = {},
  ): Observable<CompanyProfitStatement> {
    return this.api.get<CompanyProfitStatement>(
      API_ENDPOINTS.shareholders.companyProfitStatement,
      {
        params: this.toCompanyStatementParams(query),
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      },
    );
  }

  refreshCompanyProfitStatement(
    query: CompanyProfitStatementQuery = {},
  ): Observable<CompanyProfitStatement> {
    return this.api.get<CompanyProfitStatement>(
      API_ENDPOINTS.shareholders.companyProfitStatement,
      {
        params: this.toCompanyStatementParams(query),
        context: withCacheBypass(withCache({ ttlMs: SHAREHOLDERS_TTL_MS })),
      },
    );
  }

  /** Never cached: it is re-run to confirm the result after deleting a duplicate. */
  companyBalanceDuplicatesReport(): Observable<CompanyBalanceDuplicatesReport> {
    return this.api.get<CompanyBalanceDuplicatesReport>(
      API_ENDPOINTS.shareholders.companyBalanceDuplicatesReport,
      { context: withInlineHandling() },
    );
  }

  private toCompanyStatementParams(
    query: CompanyProfitStatementQuery,
  ): Record<string, unknown> {
    return {
      PageIndex: query.pageIndex ?? 1,
      PageSize: query.pageSize ?? 10,
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.transactionType ? { transactionType: query.transactionType } : {}),
    };
  }

  // ─────────────── summary + company balance ───────────────

  /** Header cards: shareholders count, capital, company balance (may be negative). */
  getSummary(force = false): Observable<ShareholdersSummary> {
    const ctx = withCache({ ttlMs: SHAREHOLDERS_TTL_MS });
    return this.api.get<ShareholdersSummary>(
      API_ENDPOINTS.shareholders.summary,
      { context: force ? withCacheBypass(ctx) : ctx },
    );
  }

  /**
   * Deposit/withdraw against the company's own balance, moving real money
   * in/out of the chosen treasury. Withdrawals are never blocked (the
   * balance may go negative). Ownership % shifts and a treasury moves, so
   * both scopes are invalidated.
   */
  createCompanyBalanceTransaction(
    payload: CompanyBalanceTransactionPayload,
  ): Observable<CompanyBalanceTransaction> {
    return this.api.post<CompanyBalanceTransaction>(
      API_ENDPOINTS.shareholders.companyBalanceTransactions,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /**
   * Edits an `isEditable` company-statement line; `source` is the line's own
   * (mandatory for transfers). `treasuryId: null` keeps the current treasury;
   * `capitalClassificationId: null` clears the classification — callers
   * resend the current one to keep it.
   */
  updateCompanyBalanceTransaction(
    id: number,
    source: CompanyBalanceTxSource,
    payload: CompanyBalanceTransactionPayload,
  ): Observable<CompanyBalanceTransaction> {
    return this.api.put<CompanyBalanceTransaction>(
      API_ENDPOINTS.shareholders.companyBalanceTransactionById(id),
      payload,
      {
        params: { source },
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /** Deletes an `isEditable` company-statement line, reversing its effect on the company balance and its treasury. */
  deleteCompanyBalanceTransaction(
    id: number,
    source: CompanyBalanceTxSource,
  ): Observable<unknown> {
    return this.api.delete<unknown>(
      API_ENDPOINTS.shareholders.companyBalanceTransactionById(id),
      {
        params: { source },
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /** Admin one-off (idempotent — a second run is a no-op). */
  reconcileHistoricalCompanyBalance(): Observable<ReconcileHistoricalResult> {
    return this.api.post<ReconcileHistoricalResult>(
      API_ENDPOINTS.shareholders.reconcileHistoricalCompanyBalance,
      {},
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  /** Admin one-off (idempotent): merges legacy per-profit company-share rows into consolidated vouchers. */
  consolidateHistoricalCompanyBalance(): Observable<ConsolidateHistoricalResult> {
    return this.api.post<ConsolidateHistoricalResult>(
      API_ENDPOINTS.shareholders.consolidateHistoricalCompanyBalance,
      {},
      {
        context: withInlineHandling(
          withCacheInvalidate(MONEY_WRITE_SCOPES),
        ),
      },
    );
  }

  // ─────────────── capital classifications ───────────────

  listClassifications(
    query: CapitalClassificationsQuery = {},
    force = false,
  ): Observable<PagedResponse<CapitalClassification>> {
    const ctx = withCache({ ttlMs: SHAREHOLDERS_TTL_MS });
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.capitalClassifications, {
        params: this.toParams(query),
        context: force ? withCacheBypass(ctx) : ctx,
      })
      .pipe(toPaged<CapitalClassification>());
  }

  /** Every classification, for the capital-movement pickers/filters. */
  allClassifications(): Observable<CapitalClassification[]> {
    return fetchAllPages<CapitalClassification>((pageIndex, pageSize) =>
      this.listClassifications({ pageIndex, pageSize }),
    );
  }

  getClassification(id: number): Observable<CapitalClassification> {
    return this.api.get<CapitalClassification>(
      API_ENDPOINTS.shareholders.capitalClassificationById(id),
      { context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }) },
    );
  }

  createClassification(
    payload: CapitalClassificationPayload,
  ): Observable<CapitalClassification> {
    return this.api.post<CapitalClassification>(
      API_ENDPOINTS.shareholders.capitalClassifications,
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate([SHAREHOLDERS_CACHE_KEY]),
        ),
      },
    );
  }

  updateClassification(
    id: number,
    payload: CapitalClassificationPayload,
  ): Observable<CapitalClassification> {
    return this.api.put<CapitalClassification>(
      API_ENDPOINTS.shareholders.capitalClassificationById(id),
      payload,
      {
        context: withInlineHandling(
          withCacheInvalidate([SHAREHOLDERS_CACHE_KEY]),
        ),
      },
    );
  }

  deleteClassification(id: number): Observable<unknown> {
    return this.api.delete<unknown>(
      API_ENDPOINTS.shareholders.capitalClassificationById(id),
      {
        context: withInlineHandling(
          withCacheInvalidate([SHAREHOLDERS_CACHE_KEY]),
        ),
      },
    );
  }

  getClassificationStatement(
    id: number,
    query: CapitalClassificationStatementQuery = {},
    force = false,
  ): Observable<CapitalClassificationStatement> {
    const ctx = withCache({ ttlMs: SHAREHOLDERS_TTL_MS });
    return this.api
      .get<CapitalClassificationStatement>(
        API_ENDPOINTS.shareholders.capitalClassificationStatement(id),
        {
          params: {
            PageIndex: query.pageIndex ?? 1,
            PageSize: query.pageSize ?? 10,
            fromDate: query.fromDate || undefined,
            toDate: query.toDate || undefined,
          },
          context: force ? withCacheBypass(ctx) : ctx,
        },
      )
      .pipe(
        map((res) => ({
          ...res,
          entries: asPaged<CapitalClassificationStatementEntry>(res?.entries),
        })),
      );
  }

  // ─────────────── treasuries lookup (unfiltered — includes profit/rep treasuries) ───────────────

  /** Every treasury, for the shareholder-area treasury pickers (capitalize/distribute/capital). */
  treasuriesLookup(): Observable<ShareholderTreasuryLookup[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.shareholders.treasuriesLookup, {
        context: withCache({ ttlMs: SHAREHOLDERS_TTL_MS }),
      })
      .pipe(toList<ShareholderTreasuryLookup>());
  }
}
