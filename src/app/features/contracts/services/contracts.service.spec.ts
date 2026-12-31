import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { PaymentType } from '../constants/payment-type.const';
import { DirectContractFormState } from '../models/contract.model';
import { ContractsService } from './contracts.service';

describe('ContractsService direct contracts', () => {
  const form: DirectContractFormState = {
    clientId: 1,
    items: [{ productName: 'هاتف', purchasePrice: 100, quantity: 1 }],
    paymentType: PaymentType.Cash,
    dateOfSale: '2026-01-01',
    cashPrice: 150,
    treasuryId: 1,
    downPayment: 150,
    profitRate: 0,
    installmentsCount: 0,
    installmentAmount: 0,
    paymentFrequency: 'Monthly',
    firstInstallmentDate: '2026-02-01',
    isCustomInstallmentAmount: false,
    representativeId: null,
    supplierInvoice: {
      supplierId: 7,
      paidAmount: 0,
      treasuryId: null,
      notes: null,
      items: [{ productName: 'هاتف', quantity: 1, unitPrice: 100, discountAmount: 0 }],
    },
  };
  let service: ContractsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ContractsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('creates contract and invoice in one request carrying the key', () => {
    service.createDirect(form, 'key-1').subscribe();

    const { request } = http.expectOne((r) => r.url.endsWith('dashboard/contracts/direct'));
    expect(request.method).toBe('POST');
    expect(request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(request.body.supplierInvoice.supplierId).toBe(7);
  });

  it('sends the key when updating', () => {
    service.updateDirect(5, form, 'key-2').subscribe();

    const { request } = http.expectOne((r) => r.url.endsWith('dashboard/contracts/direct/5'));
    expect(request.method).toBe('PUT');
    expect(request.headers.get('Idempotency-Key')).toBe('key-2');
  });
});
