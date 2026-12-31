import { IdempotencyKey } from './idempotency-key.util';

describe('IdempotencyKey', () => {
  it('keeps the create key across retries, even after an edit', () => {
    const key = new IdempotencyKey();
    const first = key.forCreate({ amount: 1 });

    expect(key.forCreate({ amount: 1 })).toBe(first);
    expect(key.payloadChanged).toBeFalse();
    expect(key.forCreate({ amount: 2 })).toBe(first);
    expect(key.payloadChanged).toBeTrue();
  });

  it('issues a new key after a successful save', () => {
    const key = new IdempotencyKey();
    const first = key.forCreate({ amount: 1 });
    key.reset();

    expect(key.forCreate({ amount: 1 })).not.toBe(first);
    expect(key.payloadChanged).toBeFalse();
  });

  it('reuses an update key only for identical data on the same record', () => {
    const key = new IdempotencyKey();
    const first = key.forUpdate(5, { amount: 1 });

    expect(key.forUpdate(5, { amount: 1 })).toBe(first);
    expect(key.forUpdate(6, { amount: 1 })).not.toBe(first);
    expect(key.forUpdate(6, { amount: 2 })).not.toBe(first);
    expect(key.payloadChanged).toBeFalse();
  });

  it('never shares a key between create and update', () => {
    const key = new IdempotencyKey();
    const update = key.forUpdate(5, { amount: 1 });

    expect(key.forCreate({ amount: 1 })).not.toBe(update);
  });
});
