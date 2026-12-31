import { generateUUID } from './uuid.util';

/** Request header the backend uses to recognise a resent save. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/**
 * Key of the save a form is currently attempting. It survives failed attempts,
 * so resending after a lost response returns the saved record instead of
 * creating a second one; call `reset()` once the save succeeds.
 */
export class IdempotencyKey {
  private key: string | null = null;
  private scope = '';
  private readonly sentPayloads = new Set<string>();

  /**
   * Creating: the key is kept even when the user edits the form between
   * attempts — an earlier attempt may have been saved, and a new key would
   * duplicate it. Check `payloadChanged` when the server answers `replayed`.
   */
  forCreate(payload: unknown): string {
    return this.next('create', JSON.stringify(payload));
  }

  /**
   * Updating: repeating a PUT can't duplicate anything, while reusing the key
   * for different data would drop the new edits — so each payload has its own.
   */
  forUpdate(id: number, payload: unknown): string {
    const body = JSON.stringify(payload);
    if (!this.sentPayloads.has(body)) this.reset();
    return this.next(`update:${id}`, body);
  }

  /** True when attempts sharing the current key carried different data. */
  get payloadChanged(): boolean {
    return this.sentPayloads.size > 1;
  }

  reset(): void {
    this.key = null;
    this.sentPayloads.clear();
  }

  private next(scope: string, body: string): string {
    if (scope !== this.scope) this.reset();
    this.scope = scope;
    this.sentPayloads.add(body);
    return (this.key ??= generateUUID());
  }
}
