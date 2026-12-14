import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  catchError,
  firstValueFrom,
  forkJoin,
  map,
  Observable,
  of,
} from 'rxjs';

import { ShareholdersService } from '../../services/shareholders.service';
import {
  CapitalClassificationStatement,
  CapitalClassificationStatementEntry,
} from '../../models/capital-classification.model';
import {
  buildClassificationStatementReport,
  classificationStatementCaption,
  classificationStatementFileName,
} from '../../constants/classification-statement.util';

import { PaginationComponent } from '../../../../shared/components/pagination/pagination.component';
import { CurrencyArPipe } from '../../../../shared/pipes/currency-ar.pipe';
import { DateArPipe } from '../../../../shared/pipes/date-ar.pipe';
import {
  DateRange,
  EMPTY_DATE_RANGE,
  hasDateRange,
  periodLabel,
  withPeriod,
} from '../../../../shared/utils/period-label.util';
import { WhatsappShareButtonComponent } from '../../../../shared/components/whatsapp-share-button/whatsapp-share-button.component';
import { ToastService } from '../../../../core/services/toast.service';
import { PdfExportService } from '../../../../core/services/pdf-export.service';
import { ApiError } from '../../../../core/models/api-response.model';
import { apiErrorToMessage } from '../../../../core/utils/api-error.util';
import { fetchAllPages } from '../../../../core/utils/api-list.util';

const DEFAULT_PAGE_SIZE = 10;

/** `YYYY-MM-DD` of the calendar day before `isoDay` (pure date math, no time zone). */
function dayBefore(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * كشف حساب التصنيف — every capital movement tagged with one classification,
 * newest first. Net balance and running balance may be negative (shown red).
 */
@Component({
  selector: 'app-capital-classification-statement',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    PaginationComponent,
    CurrencyArPipe,
    DateArPipe,
    WhatsappShareButtonComponent,
  ],
  templateUrl: './capital-classification-statement.component.html',
  styleUrl: './capital-classification-statement.component.scss',
})
export class CapitalClassificationStatementComponent {
  /** Route param, bound via `withComponentInputBinding`. */
  readonly id = input.required<string>();

  private readonly service = inject(ShareholdersService);
  private readonly toast = inject(ToastService);
  private readonly pdf = inject(PdfExportService);

  protected readonly statement = signal<CapitalClassificationStatement | null>(
    null,
  );
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly fromDate = signal('');
  protected readonly toDate = signal('');
  /** The range the shown totals were fetched with — totals are scoped to it by the API. */
  private readonly appliedRange = signal<DateRange>(EMPTY_DATE_RANGE);
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = signal(DEFAULT_PAGE_SIZE);
  /**
   * Balance carried into the applied period. The API restarts the running
   * balance at zero when a date filter is set, so this is shown as
   * "رصيد أول المدة" — `null` when no start date is applied.
   */
  protected readonly openingBalance = signal<number | null>(null);

  protected readonly classificationId = computed(() => Number(this.id()) || 0);
  protected readonly entries = computed(
    () => this.statement()?.entries.data ?? [],
  );
  protected readonly count = computed(
    () => this.statement()?.entries.count ?? 0,
  );
  protected readonly totalPages = computed(
    () => this.statement()?.entries.totalPages ?? 0,
  );
  protected readonly hasFilters = computed(
    () => !!this.fromDate() || !!this.toDate(),
  );

  protected readonly isPeriodApplied = computed(() =>
    hasDateRange(this.appliedRange()),
  );
  protected readonly periodText = computed(() =>
    periodLabel(this.appliedRange()),
  );
  protected readonly netTitle = computed(() =>
    withPeriod('صافي الرصيد', this.appliedRange()),
  );

  protected readonly title = computed(
    () => this.statement()?.classification?.name ?? 'كشف حساب التصنيف',
  );

  constructor() {
    effect(() => {
      const id = this.classificationId();
      if (!id) return;
      untracked(() => {
        this.fromDate.set('');
        this.toDate.set('');
        this.appliedRange.set(EMPTY_DATE_RANGE);
        this.pageIndex.set(1);
        this.statement.set(null);
        this.fetch(false);
      });
    });
  }

  protected readonly fileName = computed(() =>
    classificationStatementFileName(
      this.statement()?.classification?.name ?? '',
    ),
  );

  /** Caption sent with the PDF — reflects the period the shown totals cover. */
  protected readonly whatsappCaption = computed(() => {
    const st = this.statement();
    if (!st) return '';
    return classificationStatementCaption({
      classificationName: st.classification?.name ?? '',
      period: this.periodText() || null,
      totals: st,
      openingBalance: this.openingBalance(),
    });
  });

  /**
   * The full ledger of the applied period (every page, not the draft inputs)
   * as a PDF — invoked by the WhatsApp share button on click.
   */
  protected readonly buildStatementPdf = async (): Promise<string> => {
    const st = this.statement();
    const id = this.classificationId();
    if (!st || !id) throw new Error('No classification statement loaded');
    const range = this.appliedRange();

    const entries = await firstValueFrom(
      fetchAllPages<CapitalClassificationStatementEntry>(
        (pageIndex, pageSize) =>
          this.service
            .getClassificationStatement(
              id,
              {
                pageIndex,
                pageSize,
                fromDate: range.fromDate || undefined,
                toDate: range.toDate || undefined,
              },
              true,
            )
            .pipe(map((res) => res.entries)),
      ),
    );

    return this.pdf.renderReport(
      buildClassificationStatementReport({
        classificationName: st.classification?.name ?? '',
        period: this.periodText() || null,
        totals: st,
        openingBalance: this.openingBalance(),
        entries,
      }),
    );
  };

  protected applyDates(): void {
    this.pageIndex.set(1);
    this.fetch(true);
  }

  protected clearDates(): void {
    this.fromDate.set('');
    this.toDate.set('');
    this.applyDates();
  }

  protected refresh(): void {
    this.fetch(true);
  }

  protected onPageChange(page: number): void {
    this.pageIndex.set(page);
    this.fetch(false);
  }

  protected onPageSizeChange(size: number): void {
    this.pageSize.set(size);
    this.pageIndex.set(1);
    this.fetch(false);
  }

  private fetch(force: boolean): void {
    const id = this.classificationId();
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    const range = {
      fromDate: this.fromDate() || undefined,
      toDate: this.toDate() || undefined,
    } satisfies DateRange;
    forkJoin([
      this.service.getClassificationStatement(
        id,
        { pageIndex: this.pageIndex(), pageSize: this.pageSize(), ...range },
        force,
      ),
      this.loadOpeningBalance(id, range.fromDate, force),
    ]).subscribe({
      next: ([res, opening]) => {
        this.statement.set(res);
        this.openingBalance.set(opening);
        this.appliedRange.set(range);
        this.loading.set(false);
      },
      error: (err: ApiError) => {
        const msg = apiErrorToMessage(err, 'تعذّر تحميل كشف حساب التصنيف');
        this.statement.set(null);
        this.openingBalance.set(null);
        this.error.set(msg);
        this.loading.set(false);
        this.toast.error(msg);
      },
    });
  }

  /**
   * Net of every movement before `fromDate` (the period's opening balance).
   * Best-effort: a failure hides the figure instead of failing the statement.
   */
  private loadOpeningBalance(
    id: number,
    fromDate: string | undefined,
    force: boolean,
  ): Observable<number | null> {
    if (!fromDate) return of(null);
    return this.service
      .getClassificationStatement(
        id,
        { pageIndex: 1, pageSize: 1, toDate: dayBefore(fromDate) },
        force,
      )
      .pipe(
        map((res) => res.netBalance ?? 0),
        catchError(() => of(null)),
      );
  }
}
