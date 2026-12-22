import { NavIconName } from '../../../shared/components/nav-icon/nav-icon.component';
import { BalanceProfitDto } from '../models/balance-check.model';

/** Palette keys — each maps to the global `--{tone}` / `--{tone}-l` CSS variables. */
export type BalanceTone = 'bl' | 'gr' | 'am' | 're' | 'te' | 'pu' | 'pi';

export type AssetSectionKey =
  | 'treasuries'
  | 'receivables'
  | 'inventory'
  | 'subAccounts';

export type ObligationSectionKey = 'capital' | 'profit' | 'deferredProfit' | 'suppliers';

export type BalanceSectionKey = AssetSectionKey | ObligationSectionKey;

export interface BalanceSectionMeta {
  readonly title: string;
  readonly description: string;
  readonly icon: NavIconName;
  readonly tone: BalanceTone;
}

/**
 * Presentation metadata for every reconciliation line. Declaration order is
 * the render order (and the order of the composition-bar segments).
 */
export const ASSET_SECTIONS: Readonly<Record<AssetSectionKey, BalanceSectionMeta>> = {
  treasuries: {
    title: 'الخزائن',
    description: 'أرصدة كل الخزائن النقدية والبنكية — بدون خزائن الأرباح',
    icon: 'wallet',
    tone: 'bl',
  },
  receivables: {
    title: 'المستحقات',
    description: 'إجمالي الأقساط المستحقة على العملاء ولم تُسدَّد بعد',
    icon: 'file-invoice',
    tone: 'gr',
  },
  inventory: {
    title: 'المخزون',
    description: 'قيمة البضاعة المتاحة في المخازن بسعر الشراء',
    icon: 'warehouse',
    tone: 'am',
  },
  subAccounts: {
    title: 'الحسابات الفرعية',
    description: 'صافي أرصدة الحسابات الفرعية المرتبطة بالمناديب',
    icon: 'users',
    tone: 'pu',
  },
};

export const OBLIGATION_SECTIONS: Readonly<
  Record<ObligationSectionKey, BalanceSectionMeta>
> = {
  capital: {
    title: 'رأس مال الشركاء',
    description: 'إجمالي مساهمات الشركاء في رأس المال — رصيد الشركة محسوب ضمن الأرباح الحالية',
    icon: 'hand-coin',
    tone: 'te',
  },
  profit: {
    title: 'الأرباح الحالية',
    description: 'الأرباح الموجودة فعليًا ولم تُصرف بعد: خزنة الأرباح + أرباح الشركة + أرباح المناديب',
    icon: 'chart',
    tone: 'gr',
  },
  deferredProfit: {
    title: 'الأرباح المؤجلة',
    description:
      'ربح العقود الذي لم يُحصَّل بعد — الجزء المتضمَّن في الأقساط المتبقية من ربح العقد وعمولة المندوب، ' +
      'ويشمل خسارة أي بيع تحت التكلفة لم تتحملها الخزائن',
    icon: 'file-invoice',
    tone: 'am',
  },
  suppliers: {
    title: 'مستحقات الموردين',
    description: 'المتبقي للموردين على فواتير المشتريات المفتوحة',
    icon: 'truck',
    tone: 're',
  },
};

export type ProfitLineKey = Extract<
  keyof BalanceProfitDto,
  'profitsTreasury' | 'companyProfitsTreasury' | 'representativesProfits'
>;

export interface ProfitLineMeta {
  readonly key: ProfitLineKey;
  readonly label: string;
  readonly hint: string;
}

/**
 * Current-profits composition, in reading order (every term is added; a
 * term may itself be negative):
 *   profits treasury + company profits + representatives' profits
 */
export const PROFIT_LINES: ReadonlyArray<ProfitLineMeta> = [
  {
    key: 'profitsTreasury',
    label: 'خزنة الأرباح',
    hint: 'حصة الشركة وحصة المساهمين التي لم تُسوَّ بعد',
  },
  {
    key: 'companyProfitsTreasury',
    label: 'أرباح الشركة',
    hint: 'رصيد الشركة من الأرباح المسوّاة ولم يُسحب',
  },
  {
    key: 'representativesProfits',
    label: 'أرباح المناديب',
    hint: 'عمولات المناديب المستحقة ولم تُصرف',
  },
];

export const BALANCE_CHECK_COPY = {
  title: 'ميزان المراجعة',
  subtitle: 'مطابقة إجمالي الأصول مع إجمالي الالتزامات — يجب أن يكون الفرق صفرًا',
  loadError: 'تعذّر تحميل ميزان المراجعة. حاول مجددًا.',
  forbidden: 'ليس لديك صلاحية لعرض ميزان المراجعة.',
} as const;
