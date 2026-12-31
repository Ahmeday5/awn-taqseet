import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';

import { ShareholdersService } from '../../services/shareholders.service';
import {
  CompanyBalanceTxType,
  Shareholder,
  ShareholdersSummary,
} from '../../models/shareholder.model';
import { ProfitRoundingFixResult } from '../../models/profit-settlement.model';
import {
  ProfitSettlement,
  ProfitSettlementPreview,
} from '../../models/profit-settlement.model';
import { ShareholderFormModalComponent } from '../../components/shareholder-form-modal/shareholder-form-modal.component';
import { ProfitDistributionModalComponent } from '../../components/profit-distribution-modal/profit-distribution-modal.component';
import { ProfitSettlementDetailsModalComponent } from '../../components/profit-settlement-details-modal/profit-settlement-details-modal.component';
import { ShareholderCapitalModalComponent } from '../../components/shareholder-capital-modal/shareholder-capital-modal.component';
import { CapitalizeAllProfitsModalComponent } from '../../components/capitalize-all-profits-modal/capitalize-all-profits-modal.component';
import { ReinvestAllDistributedProfitsModalComponent } from '../../components/reinvest-all-distributed-profits-modal/reinvest-all-distributed-profits-modal.component';
import { ShareholderStatementModalComponent } from '../../components/shareholder-statement-modal/shareholder-statement-modal.component';
import { CompanyProfitStatementModalComponent } from '../../components/company-profit-statement-modal/company-profit-statement-modal.component';
import { CompanyBalanceDuplicatesModalComponent } from '../../components/company-balance-duplicates-modal/company-balance-duplicates-modal.component';
import { CompanyBalanceModalComponent } from '../../components/company-balance-modal/company-balance-modal.component';
import { ModalComponent } from '../../../../shared/components/modal/modal.component';

import { PaginationComponent } from '../../../../shared/components/pagination/pagination.component';
import { CurrencyArPipe } from '../../../../shared/pipes/currency-ar.pipe';
import { DateArPipe } from '../../../../shared/pipes/date-ar.pipe';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { FormMode } from '../../../../shared/models/form-mode.model';
import { PERMISSIONS } from '../../../../core/constants/permissions.const';
import { DialogService } from '../../../../core/services/dialog.service';
import { ToastService } from '../../../../core/services/toast.service';
import { HttpCacheService } from '../../../../core/services/http-cache.service';
import { PrintService } from '../../../../core/services/print.service';
import { onInvalidate } from '../../../../core/utils/auto-refresh.util';
import { fetchAllPages } from '../../../../core/utils/api-list.util';
import { ApiError } from '../../../../core/models/api-response.model';

const DEFAULT_PAGE_SIZE = 10;
const REFETCH_DEBOUNCE_MS = 300;

@Component({
  selector: 'app-shareholders',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    RouterLink,
    CompanyBalanceModalComponent,
    ModalComponent,
    ShareholderFormModalComponent,
    ProfitDistributionModalComponent,
    ProfitSettlementDetailsModalComponent,
    ShareholderCapitalModalComponent,
    CapitalizeAllProfitsModalComponent,
    ReinvestAllDistributedProfitsModalComponent,
    ShareholderStatementModalComponent,
    CompanyProfitStatementModalComponent,
    CompanyBalanceDuplicatesModalComponent,
    PaginationComponent,
    CurrencyArPipe,
    DateArPipe,
    HasPermissionDirective,
  ],
  templateUrl: './shareholders.component.html',
  styleUrl: './shareholders.component.scss',
})
export class ShareholdersComponent {
  private readonly service = inject(ShareholdersService);
  private readonly dialog = inject(DialogService);
  private readonly toast = inject(ToastService);
  private readonly cache = inject(HttpCacheService);
  private readonly printer = inject(PrintService);

  /** Exposed so the template can gate write actions with `*appHasPermission`. */
  protected readonly PERMS = PERMISSIONS;

  // ── data ──
  /** Rows as returned — page 1 also carries the synthetic "الشركة" row (isCompany). */
  protected readonly shareholders = signal<Shareholder[]>([]);
  /** Real shareholders only — the company row is display-only and excluded from aggregates. */
  private readonly realShareholders = computed(() =>
    this.shareholders().filter((s) => !s.isCompany),
  );

  // ── summary (header cards) ──
  protected readonly summary = signal<ShareholdersSummary | null>(null);
  protected readonly summaryLoading = signal(false);

  // ── company balance deposit/withdraw ──
  protected readonly CompanyBalanceTxType = CompanyBalanceTxType;
  protected readonly companyTxOpen = signal(false);
  protected readonly companyTxType = signal<CompanyBalanceTxType>(
    CompanyBalanceTxType.Deposit,
  );
  protected readonly loading = signal(false);
  protected readonly isPrinting = signal(false);
  protected readonly fixingRounding = signal(false);
  protected readonly roundingFix = signal<ProfitRoundingFixResult | null>(null);

  // ── filters ──
  protected readonly searchTerm = signal('');
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = signal(DEFAULT_PAGE_SIZE);

  // ── server pagination meta ──
  protected readonly count = signal(0);
  protected readonly totalPages = signal(0);

  // ── modal state ──
  protected readonly modalOpen = signal(false);
  protected readonly modalMode = signal<FormMode>('create');
  protected readonly modalShareholder = signal<Shareholder | null>(null);

  /** Tracks which row is currently being deleted, for inline button state. */
  protected readonly deletingId = signal<number | null>(null);

  // ── pending-distribution preview (live) ──
  protected readonly preview = signal<ProfitSettlementPreview | null>(null);
  protected readonly previewLoading = signal(false);
  protected readonly previewSearch = signal('');
  protected readonly previewPageIndex = signal(1);
  protected readonly previewPageSize = signal(DEFAULT_PAGE_SIZE);
  protected readonly previewLines = computed(() => this.preview()?.lines?.data ?? []);
  protected readonly previewCount = computed(() => this.preview()?.lines?.count ?? 0);
  protected readonly previewTotalPages = computed(
    () => this.preview()?.lines?.totalPages ?? 0,
  );
  protected readonly previewTotal = computed(
    () => this.preview()?.totalAmount ?? 0,
  );
  protected readonly previewTotalShareholdersShare = computed(
    () => this.preview()?.totalShareholdersShare ?? 0,
  );
  protected readonly previewTotalCompanyShare = computed(
    () => this.preview()?.totalCompanyShare ?? 0,
  );
  protected readonly previewTreasuryName = computed(
    () => this.preview()?.profitsTreasuryName ?? '—',
  );
  /** Whether there's anything to distribute — based on the whole-population total, not the current search/page. */
  protected readonly hasPendingProfits = computed(() => this.previewTotal() > 0);

  private readonly previewTrigger = computed(() => ({
    search: this.previewSearch().trim(),
    pageIndex: this.previewPageIndex(),
    pageSize: this.previewPageSize(),
  }));

  // ── profit-settlement modals ──
  protected readonly distributeOpen = signal(false);
  protected readonly detailsOpen = signal(false);
  protected readonly detailsId = signal<number | null>(null);

  // ── per-shareholder capital modal ──
  protected readonly capitalOpen = signal(false);
  protected readonly capitalShareholder = signal<Shareholder | null>(null);

  // ── capitalize-all-profits modal ──
  protected readonly capitalizeAllOpen = signal(false);

  // ── reinvest-all-distributed-profits modal ──
  protected readonly reinvestAllOpen = signal(false);

  // ── statement modal ──
  protected readonly statementOpen = signal(false);
  protected readonly statementShareholder = signal<Shareholder | null>(null);

  // ── company profit statement modal ──
  protected readonly companyStatementOpen = signal(false);
  protected readonly duplicatesOpen = signal(false);

  // ── derived ──
  protected readonly hasFilters = computed(() => this.searchTerm().length > 0);

  /** Page-level aggregates for the summary cards. */
  protected readonly pageContributed = computed(() =>
    this.realShareholders().reduce((s, sh) => s + (sh.contributedAmount ?? 0), 0),
  );
  protected readonly pageProfit = computed(() =>
    this.realShareholders().reduce((s, sh) => s + (sh.totalProfitReceived ?? 0), 0),
  );
  protected readonly pageOwnership = computed(() =>
    this.realShareholders().reduce((s, sh) => s + (sh.ownedPercentage ?? 0), 0),
  );
  protected readonly pageAccruedProfit = computed(() =>
    this.realShareholders().reduce((s, sh) => s + (sh.accruedProfit ?? 0), 0),
  );

  /** Combined trigger — any filter / page change refetches. */
  private readonly fetchTrigger = computed(() => ({
    search: this.searchTerm().trim(),
    pageIndex: this.pageIndex(),
    pageSize: this.pageSize(),
  }));

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const trigger = this.fetchTrigger();
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(
        () => this.fetch(trigger),
        REFETCH_DEBOUNCE_MS,
      );
    });

    // The pending-distribution preview paginates/searches independently too.
    effect(() => {
      const trigger = this.previewTrigger();
      if (this.previewDebounceTimer) clearTimeout(this.previewDebounceTimer);
      this.previewDebounceTimer = setTimeout(
        () => this.loadPreview(trigger),
        REFETCH_DEBOUNCE_MS,
      );
    });

    // A treasury write (transfer, voucher, profit distribution) can change a
    // shareholder's capital treasury or profit figures — refresh both lists on
    // either scope.
    onInvalidate(this.cache, 'shareholder', () => this.refreshAll());
    onInvalidate(this.cache, 'treasur', () => this.refreshAll());

    this.loadSummary();
  }

  private refreshAll(): void {
    this.refresh();
    this.loadSummary(true);
    this.loadPreview(this.previewTrigger());
  }

  // ─────────── summary ───────────

  protected loadSummary(force = false): void {
    this.summaryLoading.set(true);
    this.service.getSummary(force).subscribe({
      next: (summary) => {
        this.summary.set(summary);
        this.summaryLoading.set(false);
      },
      error: () => {
        this.summary.set(null);
        this.summaryLoading.set(false);
      },
    });
  }

  // ─────────── company balance deposit / withdraw ───────────

  protected openCompanyTx(type: CompanyBalanceTxType): void {
    this.companyTxType.set(type);
    this.companyTxOpen.set(true);
  }

  protected closeCompanyTx(): void {
    this.companyTxOpen.set(false);
  }

  /** The service invalidation already triggers refreshAll() (summary + list). */
  protected onCompanyTxSaved(): void {
    this.companyTxOpen.set(false);
  }

  // ─────────── pending-distribution preview ───────────

  protected loadPreview(
    trigger: ReturnType<typeof this.previewTrigger> = this.previewTrigger(),
  ): void {
    this.previewLoading.set(true);
    this.service.previewSettlement(trigger).subscribe({
      next: (preview) => {
        this.preview.set(preview);
        this.previewLoading.set(false);
      },
      error: () => {
        this.preview.set(null);
        this.previewLoading.set(false);
      },
    });
  }

  protected onPreviewSearch(value: string): void {
    this.previewSearch.set(value);
    if (this.previewPageIndex() !== 1) this.previewPageIndex.set(1);
  }

  protected clearPreviewSearch(): void {
    if (!this.previewSearch()) return;
    this.previewSearch.set('');
    if (this.previewPageIndex() !== 1) this.previewPageIndex.set(1);
  }

  protected onPreviewPageChange(page: number): void {
    this.previewPageIndex.set(page);
  }

  protected onPreviewPageSizeChange(size: number): void {
    this.previewPageSize.set(size);
    if (this.previewPageIndex() !== 1) this.previewPageIndex.set(1);
  }

  // ─────────── data loaders ───────────

  private fetch(
    trigger: ReturnType<typeof this.fetchTrigger>,
    force = false,
  ): void {
    this.loading.set(true);
    const stream$ = force
      ? this.service.refresh(trigger)
      : this.service.list(trigger);

    stream$.subscribe({
      next: (page) => {
        const data = page?.data ?? [];
        this.shareholders.set(data);
        this.count.set(page?.count ?? 0);
        this.totalPages.set(page?.totalPages ?? 0);
        this.loading.set(false);
        // Keep capitalShareholder in sync so the modal reflects the latest contributedAmount
        if (this.capitalOpen()) {
          const capId = this.capitalShareholder()?.id;
          const fresh = capId != null ? data.find((s) => s.id === capId) : null;
          if (fresh) this.capitalShareholder.set(fresh);
        }
      },
      error: (err: ApiError) => {
        this.shareholders.set([]);
        this.count.set(0);
        this.totalPages.set(0);
        this.loading.set(false);
        this.toast.error(err?.message || 'تعذّر تحميل المساهمين');
      },
    });
  }

  protected refresh(): void {
    this.fetch(this.fetchTrigger(), true);
  }

  /** Exports every shareholder matching the active search to a PDF. */
  protected printShareholders(): void {
    if (this.isPrinting()) return;
    this.isPrinting.set(true);
    const search = this.searchTerm().trim();

    fetchAllPages<Shareholder>((pageIndex, pageSize) =>
      this.service.refresh({ search, pageIndex, pageSize }),
    ).subscribe({
      next: (all) => {
        this.isPrinting.set(false);
        // The synthetic company row is display-only — keep it out of the list
        // and totals; its balance is printed in the meta block instead.
        const rows = all.filter((r) => !r.isCompany);
        const companyBalance = this.summary()?.companyBalance;
        const totalContributed = rows.reduce(
          (s, r) => s + (r.contributedAmount ?? 0),
          0,
        );
        const totalProfit = rows.reduce(
          (s, r) => s + (r.totalProfitReceived ?? 0),
          0,
        );

        this.printer.print<Shareholder>({
          title: 'قائمة المساهمين',
          subtitle: 'الشركاء ونسب الملكية والأرباح الموزّعة',
          meta: [
            ...(search ? [{ label: 'بحث', value: search }] : []),
            ...(companyBalance != null
              ? [{ label: 'رصيد الشركة', value: `${Math.round(companyBalance).toLocaleString('ar-EG')} ج.م` }]
              : []),
          ],
          orientation: 'landscape',
          columns: [
            {
              key: 'id',
              header: '#',
              align: 'center',
              width: '46px',
              format: (v) => `#${v}`,
            },
            { key: 'name', header: 'المساهم', align: 'start', bold: true },
            { key: 'phoneNumber', header: 'الهاتف', align: 'start' },
            { key: 'address', header: 'العنوان', align: 'start' },
            {
              key: 'contributedAmount',
              header: 'قيمة المساهمة',
              align: 'end',
              format: 'currency',
              bold: true,
            },
            {
              key: 'ownedPercentage',
              header: 'نسبة الملكية',
              align: 'center',
              format: 'percent',
            },
            {
              key: 'totalProfitReceived',
              header: 'الأرباح الموزّعة',
              align: 'end',
              format: 'currency',
            },
            {
              key: 'capitalTreasuryName',
              header: 'خزينة رأس المال',
              align: 'start',
            },
            {
              key: 'createdAt',
              header: 'تاريخ الانضمام',
              align: 'center',
              format: 'shortDate',
            },
            { key: 'notes', header: 'ملاحظات', align: 'start' },
          ],
          totals: {
            label: 'الإجمالي',
            labelColSpan: 4,
            cells: [
              `${Math.round(totalContributed).toLocaleString('ar-EG')} ج.م`,
              '',
              `${Math.round(totalProfit).toLocaleString('ar-EG')} ج.م`,
              '',
              '',
              '',
            ],
          },
          rows,
        });
      },
      error: () => {
        this.isPrinting.set(false);
        this.toast.error('تعذر تجهيز ملف الطباعة');
      },
    });
  }

  // ─────────── filter handlers ───────────

  protected onSearch(value: string): void {
    this.searchTerm.set(value);
    this.resetPage();
  }

  protected clearSearch(): void {
    if (!this.searchTerm()) return;
    this.searchTerm.set('');
    this.resetPage();
  }

  protected onPageChange(page: number): void {
    this.pageIndex.set(page);
  }

  protected onPageSizeChange(size: number): void {
    this.pageSize.set(size);
    this.resetPage();
  }

  private resetPage(): void {
    if (this.pageIndex() !== 1) this.pageIndex.set(1);
  }

  // ─────────── modal handlers ───────────

  protected openCreate(): void {
    this.modalShareholder.set(null);
    this.modalMode.set('create');
    this.modalOpen.set(true);
  }

  protected openEdit(shareholder: Shareholder): void {
    this.modalShareholder.set(shareholder);
    this.modalMode.set('edit');
    this.modalOpen.set(true);
  }

  protected closeModal(): void {
    this.modalOpen.set(false);
  }

  protected onSaved(_saved: Shareholder): void {
    const wasCreate = this.modalMode() === 'create';
    this.modalOpen.set(false);
    // A new partner shifts every ownership %, so a fresh fetch is always
    // the correct view. Jump to page 1 on create so the new row is visible.
    if (wasCreate && this.pageIndex() !== 1) {
      this.pageIndex.set(1);
    } else {
      this.refresh();
    }
  }

  // ─────────── delete ───────────

  protected async confirmDelete(shareholder: Shareholder): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'حذف مساهم',
      message: `هل أنت متأكد من حذف "${shareholder.name}"؟ هذا الإجراء لا يمكن التراجع عنه.`,
      confirmText: 'حذف',
      cancelText: 'إلغاء',
      type: 'danger',
    });
    if (!ok) return;

    this.deletingId.set(shareholder.id);
    this.service.delete(shareholder.id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.toast.success('تم حذف المساهم بنجاح');
        // Step back a page if we just emptied a non-first page; else refetch.
        if (this.shareholders().length === 1 && this.pageIndex() > 1) {
          this.pageIndex.update((p) => p - 1);
        } else {
          this.refresh();
        }
      },
      error: (err: ApiError) => {
        this.deletingId.set(null);
        this.toast.error(err.message || 'تعذّر حذف المساهم');
      },
    });
  }

  // ─────────── profit-settlement modals ───────────

  protected openDistribute(): void {
    this.distributeOpen.set(true);
  }

  protected closeDistribute(): void {
    this.distributeOpen.set(false);
  }

  protected onSettled(settlement: ProfitSettlement): void {
    this.distributeOpen.set(false);
    // Service invalidation triggers refreshAll(); open the new settlement's
    // breakdown immediately.
    this.openDetails(settlement.id);
  }

  protected openDetails(id: number): void {
    this.detailsId.set(id);
    this.detailsOpen.set(true);
  }

  protected closeDetails(): void {
    this.detailsOpen.set(false);
  }

  // ─────────── capital modal ───────────

  protected openCapital(shareholder: Shareholder): void {
    this.capitalShareholder.set(shareholder);
    this.capitalOpen.set(true);
  }

  protected closeCapital(): void {
    this.capitalOpen.set(false);
  }

  protected onCapitalChanged(): void {
    this.loadPreview();
  }

  // ─────────── capitalize-all modal ───────────

  protected openCapitalizeAll(): void {
    this.capitalizeAllOpen.set(true);
  }

  protected closeCapitalizeAll(): void {
    this.capitalizeAllOpen.set(false);
  }

  protected onCapitalizedAll(): void {
    this.capitalizeAllOpen.set(false);
  }

  // ─────────── reinvest-all-distributed-profits modal ───────────

  protected openReinvestAll(): void {
    this.reinvestAllOpen.set(true);
  }

  /**
   * No success handler needed: the modal stays open on its summary, and the
   * service's cache invalidation already triggers refreshAll().
   */
  protected closeReinvestAll(): void {
    this.reinvestAllOpen.set(false);
  }

  // ─────────── statement modal ───────────

  protected openStatement(shareholder: Shareholder): void {
    this.statementShareholder.set(shareholder);
    this.statementOpen.set(true);
  }

  protected closeStatement(): void {
    this.statementOpen.set(false);
  }

  // ─────────── company profit statement ───────────

  protected openCompanyStatement(): void {
    this.companyStatementOpen.set(true);
  }

  /** Duplicates are deleted from the statement, so the review hands over to it. */
  protected openStatementFromDuplicates(): void {
    this.duplicatesOpen.set(false);
    this.companyStatementOpen.set(true);
  }

  protected closeCompanyStatement(): void {
    this.companyStatementOpen.set(false);
  }

  /** Admin maintenance — zeroes sub-1.00 rounding residue in the profits treasury. Idempotent. */
  protected async runFixRounding(): Promise<void> {
    if (this.fixingRounding()) return;
    const ok = await this.dialog.confirm({
      title: 'تسوية فروق التقريب',
      message:
        'سيتم تصفية فروق التقريب الصغيرة (أقل من 1.00) المتبقية في خزنة الأرباح على حساب الشركة. ' +
        'المبالغ الأكبر لا تُلمس وتُعرض للمراجعة. العملية آمنة ويمكن تكرارها. هل تريد المتابعة؟',
      confirmText: 'تنفيذ التسوية',
      cancelText: 'إلغاء',
      type: 'warning',
    });
    if (!ok) return;

    this.fixingRounding.set(true);
    this.service.fixSettlementRounding().subscribe({
      next: (r) => {
        this.fixingRounding.set(false);
        if (r.status === 'NeedsReview') {
          this.roundingFix.set(r);
          return;
        }
        const msg = r.message || (r.applied ? 'تمت تسوية فروق التقريب' : 'لا توجد فروق تقريب');
        if (r.applied) this.toast.success(msg);
        else this.toast.info(msg);
      },
      error: (err: ApiError) => {
        this.fixingRounding.set(false);
        this.toast.error(err.message || 'تعذّر تسوية فروق التقريب');
      },
    });
  }
}
