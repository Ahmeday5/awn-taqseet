import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { MoneyArPipe } from '../../../../shared/pipes/money-ar.pipe';
import { BalanceProfitDto } from '../../models/balance-check.model';
import { buildProfitLines } from '../../utils/balance-check.view-model';

/**
 * Current-profits composition, one line per term:
 *   خزنة الأرباح + أرباح الشركة + أرباح المناديب
 * followed by the per-representative split. Bars are scaled to the largest term.
 */
@Component({
  selector: 'app-profit-breakdown',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyArPipe],
  templateUrl: './profit-breakdown.component.html',
  styleUrl: './profit-breakdown.component.scss',
})
export class ProfitBreakdownComponent {
  readonly profit = input.required<BalanceProfitDto>();

  protected readonly lines = computed(() => buildProfitLines(this.profit()));
}
