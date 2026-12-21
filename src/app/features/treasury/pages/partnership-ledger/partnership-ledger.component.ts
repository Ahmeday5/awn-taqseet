import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, of, switchMap } from 'rxjs';

import {
  DEFAULT_LINKS,
  DEFAULT_TERMS,
  LedgerParty,
  PartnershipLedgerState,
  PartnershipLinks,
  PartnershipTerms,
} from '../../models/partnership-ledger.model';
import { TreasuryService } from '../../services/treasury.service';
import { SubAccountsService } from '../../../sub-accounts/services/sub-accounts.service';
import {
  SubAccount,
  SubAccountVoucher,
} from '../../../sub-accounts/models/sub-account.model';
import { VoucherType } from '../../../vouchers/enums/voucher.enums';
import { LookupItem } from '../../../../core/models/lookup.model';
import { DialogService } from '../../../../core/services/dialog.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ApiError } from '../../../../core/models/api-response.model';
import { TreasuryLookupItem } from '../../models/treasury-lookup.model';
import { TreasuryLabelPipe } from '../../../../shared/pipes/treasury-label.pipe';

const STORAGE_KEY = 'partnership-ledger-v2';
const STATEMENT_PAGE_SIZE = 50;

/** One row in the merged, newest-first history table. */
interface HistoryRow {
  voucherId: number;
  party: LedgerParty;
  isWithdrawal: boolean;
  amount: number;
  balanceAfter: number;
  date: string;
  notes: string | null;
  /** Transfer-leg mirrors can't be edited/deleted through the voucher API. */
  deletable: boolean;
}

@Component({
  selector: 'app-partnership-ledger',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FormsModule, TreasuryLabelPipe],
  templateUrl: './partnership-ledger.component.html',
  styleUrl: './partnership-ledger.component.scss',
})
export class PartnershipLedgerComponent {
  private readonly treasuryService = inject(TreasuryService);
  private readonly subAccounts = inject(SubAccountsService);
  private readonly dialog = inject(DialogService);
  private readonly toast = inject(ToastService);

  protected readonly LedgerParty = LedgerParty;

  // ── Section 1: terms (local) ──
  protected readonly terms = signal<PartnershipTerms>({ ...DEFAULT_TERMS });

  // ── server links (local) ──
  protected readonly links = signal<PartnershipLinks>({ ...DEFAULT_LINKS });

  // ── treasuries dropdown ──
  protected readonly treasuries = signal<TreasuryLookupItem[]>([]);

  // ── server-fetched balances + histories ──
  protected readonly ownerAccount = signal<SubAccount | null>(null);
  protected readonly brokerAccount = signal<SubAccount | null>(null);
  protected readonly ownerVouchers = signal<SubAccountVoucher[]>([]);
  protected readonly brokerVouchers = signal<SubAccountVoucher[]>([]);

  // ── busy flags ──
  protected readonly seeding = signal(false);
  protected readonly loadingLedger = signal(false);
  protected readonly withdrawingBroker = signal(false);
  protected readonly withdrawingOwner = signal(false);

  // ── withdrawal entry forms (one per party) ──
  protected readonly brokerAmount = signal<number | null>(null);
  protected readonly brokerDate = signal<string>(this.today());
  protected readonly brokerNote = signal<string>('');

  protected readonly ownerAmount = signal<number | null>(null);
  protected readonly ownerDate = signal<string>(this.today());
  protected readonly ownerNote = signal<string>('');

  // ─────────── derived: Section 1 figures (local calc) ───────────

  /** إجمالي الربح = رأس المال × نسبة الربح */
  protected readonly totalProfit = computed(
    () => this.terms().capital * (this.terms().profitPercent / 100),
  );

  /** عمولة الوسيط = إجمالي الربح × نسبة العمولة */
  protected readonly brokerCommission = computed(
    () => this.totalProfit() * (this.terms().brokerCommissionPercent / 100),
  );

  /** صافي ربح صاحب المال = إجمالي الربح − عمولة الوسيط */
  protected readonly ownerNetProfit = computed(
    () => this.totalProfit() - this.brokerCommission(),
  );

  // ── display names ──
  protected readonly ownerLabel = computed(
    () => this.terms().ownerName.trim() || 'صاحب المال',
  );
  protected readonly brokerLabel = computed(
    () => this.terms().brokerName.trim() || 'الوسيط',
  );

  // ── link state ──
  protected readonly isLinked = computed(
    () =>
      this.links().ownerAccountId != null &&
      this.links().brokerAccountId != null,
  );

  /** The current entitlements differ from what was last seeded → offer a top-up. */
  protected readonly needsResync = computed(() => {
    if (!this.isLinked()) return false;
    const l = this.links();
    return (
      Math.round(this.brokerCommission()) !==
        Math.round(l.seededBrokerCommission) ||
      Math.round(this.ownerNetProfit()) !== Math.round(l.seededOwnerNet)
    );
  });

  // ── server-side balances (null until linked/loaded) ──
  protected readonly brokerBalance = computed(
    () => this.brokerAccount()?.balance ?? null,
  );
  protected readonly ownerBalance = computed(
    () => this.ownerAccount()?.balance ?? null,
  );

  protected readonly brokerWithdrawn = computed(() =>
    this.sumWithdrawals(this.brokerVouchers()),
  );
  protected readonly ownerWithdrawn = computed(() =>
    this.sumWithdrawals(this.ownerVouchers()),
  );
  protected readonly totalWithdrawn = computed(
    () => this.brokerWithdrawn() + this.ownerWithdrawn(),
  );

  // ── merged history, newest first ──
  protected readonly rows = computed<HistoryRow[]>(() => {
    const merged = [
      ...this.ownerVouchers().map((v) => this.toRow(v, LedgerParty.Owner)),
      ...this.brokerVouchers().map((v) => this.toRow(v, LedgerParty.Broker)),
    ];
    // Server already returns newest-first per account; merge by date desc,
    // breaking ties by voucher id desc (later id = later entry).
    return merged.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return b.voucherId - a.voucherId;
    });
  });

  protected readonly hasRows = computed(() => this.rows().length > 0);

  constructor() {
    this.restore();
    this.loadTreasuries();
    if (this.isLinked()) this.reloadLedger();

    // Persist terms + links on change.
    effect(() => {
      const state: PartnershipLedgerState = {
        terms: this.terms(),
        links: this.links(),
      };
      this.persist(state);
    });
  }

  // ─────────── Section 1 term updates ───────────

  protected updateTerm<K extends keyof PartnershipTerms>(
    key: K,
    value: PartnershipTerms[K],
  ): void {
    this.terms.update((t) => ({ ...t, [key]: value }));
  }

  /** Coerce text to a non-negative number (empty/invalid → 0). */
  protected toNumber(value: string): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  protected setTreasury(value: string): void {
    const id = Number(value) || null;
    this.links.update((l) => ({ ...l, treasuryId: id }));
  }

  // ─────────── seed / resync entitlements ───────────

  /**
   * Links the two parties to sub-accounts (creating them on first use) and
   * posts opening Receipt vouchers for the current commission / net profit.
   * On resync, it posts only the *delta* as a Receipt (increase) or Payment
   * (decrease), so the balances track the recomputed figures.
   */
  protected seedOrResync(): void {
    const treasuryId = this.links().treasuryId;
    if (!treasuryId) {
      this.toast.error('اختر الخزنة أولاً');
      return;
    }
    if (this.brokerCommission() <= 0 && this.ownerNetProfit() <= 0) {
      this.toast.error('أدخل رأس المال والنِّسب أولاً');
      return;
    }

    this.seeding.set(true);
    const date = this.today();

    // Ensure each account exists, then post the needed adjustment vouchers.
    const ensureBroker$ = this.ensureAccount(
      LedgerParty.Broker,
      this.brokerLabel(),
    );
    const ensureOwner$ = this.ensureAccount(
      LedgerParty.Owner,
      this.ownerLabel(),
    );

    forkJoin({ broker: ensureBroker$, owner: ensureOwner$ })
      .pipe(
        switchMap(({ broker, owner }) => {
          const l = this.links();
          const brokerDelta =
            Math.round(this.brokerCommission()) -
            Math.round(l.seededBrokerCommission);
          const ownerDelta =
            Math.round(this.ownerNetProfit()) - Math.round(l.seededOwnerNet);

          const calls = [];
          if (brokerDelta !== 0) {
            calls.push(
              this.subAccounts.createVoucher(broker.id, {
                treasuryId,
                type: brokerDelta > 0 ? VoucherType.Receipt : VoucherType.Payment,
                amount: Math.abs(brokerDelta),
                date,
                notes:
                  l.seededBrokerCommission === 0
                    ? 'رصيد افتتاحي — عمولة الوسيط'
                    : 'تسوية عمولة الوسيط',
              }),
            );
          }
          if (ownerDelta !== 0) {
            calls.push(
              this.subAccounts.createVoucher(owner.id, {
                treasuryId,
                type: ownerDelta > 0 ? VoucherType.Receipt : VoucherType.Payment,
                amount: Math.abs(ownerDelta),
                date,
                notes:
                  l.seededOwnerNet === 0
                    ? 'رصيد افتتاحي — صافي ربح صاحب المال'
                    : 'تسوية صافي ربح صاحب المال',
              }),
            );
          }

          // Record the newly-linked ids + the seeded figures regardless.
          this.links.update((cur) => ({
            ...cur,
            brokerAccountId: broker.id,
            ownerAccountId: owner.id,
            seededBrokerCommission: Math.round(this.brokerCommission()),
            seededOwnerNet: Math.round(this.ownerNetProfit()),
          }));

          return calls.length ? forkJoin(calls) : of([]);
        }),
      )
      .subscribe({
        next: () => {
          this.seeding.set(false);
          this.toast.success('تم تمهيد/تحديث أرصدة الحسابات');
          this.reloadLedger();
        },
        error: (err: ApiError) => {
          this.seeding.set(false);
          this.toast.error(err?.message || 'تعذّر تمهيد الأرصدة');
          // Links may be partially set; reload what we can.
          if (this.isLinked()) this.reloadLedger();
        },
      });
  }

  /** Returns the existing linked account, or creates a new sub-account. */
  private ensureAccount(party: LedgerParty, name: string) {
    const id =
      party === LedgerParty.Broker
        ? this.links().brokerAccountId
        : this.links().ownerAccountId;
    if (id != null) return this.subAccounts.getById(id);
    return this.subAccounts.create({ name: name || 'حساب', phoneNumber: '' });
  }

  /**
   * Detaches the screen from its linked sub-accounts and clears the calculator,
   * ready for a new partnership. This is **local only** — the sub-accounts and
   * their full history stay on the server (visible in the sub-accounts screen),
   * because they hold real money movements and are not this screen's to delete.
   */
  protected async unlink(): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'فكّ الربط وبدء شراكة جديدة',
      message:
        'سيُعاد ضبط الشاشة لشراكة جديدة. حسابات الوسيط وصاحب المال الحالية وكل سجلّها تبقى محفوظة في شاشة الحسابات الفرعية — لن يُحذف أي شيء من السيرفر.',
      confirmText: 'فكّ الربط',
      cancelText: 'إلغاء',
      type: 'warning',
    });
    if (!ok) return;

    this.links.set({ ...DEFAULT_LINKS });
    this.terms.set({ ...DEFAULT_TERMS });
    this.ownerAccount.set(null);
    this.brokerAccount.set(null);
    this.ownerVouchers.set([]);
    this.brokerVouchers.set([]);
    this.brokerAmount.set(null);
    this.brokerNote.set('');
    this.brokerDate.set(this.today());
    this.ownerAmount.set(null);
    this.ownerNote.set('');
    this.ownerDate.set(this.today());
    this.toast.success('تم فكّ الربط — يمكنك بدء شراكة جديدة');
  }

  // ─────────── withdrawals ───────────

  protected addWithdrawal(party: LedgerParty): void {
    const treasuryId = this.links().treasuryId;
    if (!treasuryId) {
      this.toast.error('اختر الخزنة أولاً');
      return;
    }
    const accountId =
      party === LedgerParty.Broker
        ? this.links().brokerAccountId
        : this.links().ownerAccountId;
    if (accountId == null) {
      this.toast.error('مهّد الأرصدة أولاً لربط الحسابات');
      return;
    }

    const isBroker = party === LedgerParty.Broker;
    const amount = isBroker ? this.brokerAmount() : this.ownerAmount();
    const date = isBroker ? this.brokerDate() : this.ownerDate();
    const note = (isBroker ? this.brokerNote() : this.ownerNote()).trim();

    if (amount == null || !(amount > 0)) {
      this.toast.error('المبلغ المسحوب يجب أن يكون أكبر من صفر');
      return;
    }
    if (!date) {
      this.toast.error('اختر تاريخ العملية');
      return;
    }

    const busy = isBroker ? this.withdrawingBroker : this.withdrawingOwner;
    busy.set(true);

    this.subAccounts
      .createVoucher(accountId, {
        treasuryId,
        type: VoucherType.Payment,
        amount,
        date,
        notes: note || 'سحب',
      })
      .subscribe({
        next: () => {
          busy.set(false);
          if (isBroker) {
            this.brokerAmount.set(null);
            this.brokerNote.set('');
            this.brokerDate.set(this.today());
          } else {
            this.ownerAmount.set(null);
            this.ownerNote.set('');
            this.ownerDate.set(this.today());
          }
          const who = isBroker ? this.brokerLabel() : this.ownerLabel();
          this.toast.success(
            `تم تسجيل سحب ${amount.toLocaleString('ar-SA')} من ${who}`,
          );
          this.reloadLedger();
        },
        error: (err: ApiError) => {
          busy.set(false);
          this.toast.error(err?.message || 'تعذّر تسجيل السحب');
        },
      });
  }

  protected async deleteRow(row: HistoryRow): Promise<void> {
    if (!row.deletable) {
      this.toast.error('لا يمكن حذف هذه العملية');
      return;
    }
    const who =
      row.party === LedgerParty.Broker ? this.brokerLabel() : this.ownerLabel();
    const kind = row.isWithdrawal ? 'سحب' : 'إيداع';
    const ok = await this.dialog.confirm({
      title: 'حذف عملية',
      message: `هل تريد حذف ${kind} ${row.amount.toLocaleString(
        'ar-SA',
      )} من حساب "${who}"؟ سيُعاد المبلغ إلى الرصيد تلقائياً.`,
      confirmText: 'حذف',
      cancelText: 'إلغاء',
      type: 'danger',
    });
    if (!ok) return;

    this.subAccounts.deleteVoucher(row.voucherId).subscribe({
      next: () => {
        this.toast.success('تم حذف العملية وإرجاع المبلغ للرصيد');
        this.reloadLedger();
      },
      error: (err: ApiError) =>
        this.toast.error(err?.message || 'تعذّر حذف العملية'),
    });
  }

  // ─────────── loaders ───────────

  private loadTreasuries(): void {
    this.treasuryService.lookup().subscribe({
      next: (items) => this.treasuries.set(items),
      error: () => this.treasuries.set([]),
    });
  }

  /** Reloads both accounts' balances and statements from the server. */
  protected reloadLedger(): void {
    const { brokerAccountId, ownerAccountId } = this.links();
    if (brokerAccountId == null || ownerAccountId == null) return;

    this.loadingLedger.set(true);
    forkJoin({
      broker: this.subAccounts.refreshStatement(brokerAccountId, {
        pageIndex: 1,
        pageSize: STATEMENT_PAGE_SIZE,
      }),
      owner: this.subAccounts.refreshStatement(ownerAccountId, {
        pageIndex: 1,
        pageSize: STATEMENT_PAGE_SIZE,
      }),
    }).subscribe({
      next: ({ broker, owner }) => {
        this.brokerAccount.set(broker.account);
        this.ownerAccount.set(owner.account);
        this.brokerVouchers.set(broker.vouchers?.data ?? []);
        this.ownerVouchers.set(owner.vouchers?.data ?? []);
        this.loadingLedger.set(false);
      },
      error: (err: ApiError) => {
        this.loadingLedger.set(false);
        this.toast.error(err?.message || 'تعذّر تحميل أرصدة الحسابات');
      },
    });
  }

  // ─────────── helpers ───────────

  private toRow(v: SubAccountVoucher, party: LedgerParty): HistoryRow {
    const isWithdrawal = v.type === VoucherType.Payment;
    return {
      voucherId: v.id,
      party,
      isWithdrawal,
      amount: v.amount,
      balanceAfter: v.balanceAfter,
      date: this.dateOnly(v.date),
      notes: v.notes,
      // Transfer-leg mirrors carry no treasury and can't be deleted via the API.
      deletable: v.treasuryId != null,
    };
  }

  private sumWithdrawals(vouchers: SubAccountVoucher[]): number {
    return vouchers
      .filter((v) => v.type === VoucherType.Payment)
      .reduce((s, v) => s + v.amount, 0);
  }

  protected partyLabel(party: LedgerParty): string {
    return party === LedgerParty.Broker
      ? `${this.brokerLabel()} (الوسيط)`
      : `${this.ownerLabel()} (صاحب المال)`;
  }

  private dateOnly(iso: string): string {
    return (iso || '').slice(0, 10);
  }

  private today(): string {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  }

  // ─────────── persistence ───────────

  private persist(state: PartnershipLedgerState): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable — screen still works in-memory */
    }
  }

  private restore(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PartnershipLedgerState>;
      if (parsed.terms) this.terms.set({ ...DEFAULT_TERMS, ...parsed.terms });
      if (parsed.links) this.links.set({ ...DEFAULT_LINKS, ...parsed.links });
    } catch {
      /* corrupt payload — start fresh */
    }
  }
}
