import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';

import { containsArabic } from '../../../../core/constants/api-messages.const';
import { ApiError } from '../../../../core/models/api-response.model';
import { apiErrorToMessage } from '../../../../core/utils/api-error.util';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ModalComponent } from '../../../../shared/components/modal/modal.component';
import { AmountArPipe } from '../../../../shared/pipes/money-ar.pipe';
import { DateArPipe } from '../../../../shared/pipes/date-ar.pipe';

import {
  CompanyBalanceDuplicatesReport,
  CompanyBalanceLedgerIssue,
} from '../../models/company-balance-duplicates.model';
import { ShareholdersService } from '../../services/shareholders.service';

const DEPOSIT_DIRECTIONS: ReadonlySet<string | null> = new Set(['Receipt', 'Deposit']);

/**
 * Review of company-balance operations that look duplicated. Read-only: two
 * identical operations can both be real, so deleting stays a deliberate step
 * in the company statement.
 */
@Component({
  selector: 'app-company-balance-duplicates-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ModalComponent, BadgeComponent, AmountArPipe, DateArPipe],
  templateUrl: './company-balance-duplicates-modal.component.html',
  styleUrl: './company-balance-duplicates-modal.component.scss',
})
export class CompanyBalanceDuplicatesModalComponent {
  readonly open = input.required<boolean>();
  readonly closed = output<void>();
  /** The user wants to act on the result in the company statement. */
  readonly statementRequested = output<void>();

  private readonly service = inject(ShareholdersService);

  protected readonly report = signal<CompanyBalanceDuplicatesReport | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly groups = computed(() => this.report()?.suspectedDuplicates ?? []);
  protected readonly issues = computed(() => this.report()?.ledgerIssues ?? []);
  protected readonly isClean = computed(
    () => this.report() !== null && !this.groups().length && !this.issues().length,
  );

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.load());
    });
  }

  protected load(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set(null);
    this.service.companyBalanceDuplicatesReport().subscribe({
      next: (report) => {
        this.report.set(report);
        this.loading.set(false);
      },
      error: (err: ApiError) => {
        this.report.set(null);
        this.error.set(apiErrorToMessage(err, 'تعذّر تحميل تقرير الحركات المتكررة'));
        this.loading.set(false);
      },
    });
  }

  protected isDeposit(direction: string | null): boolean {
    return DEPOSIT_DIRECTIONS.has(direction);
  }

  protected issueText(issue: CompanyBalanceLedgerIssue): string {
    return issue.issue && containsArabic(issue.issue)
      ? issue.issue
      : 'حركات الخزنة لا تطابق السند';
  }
}
