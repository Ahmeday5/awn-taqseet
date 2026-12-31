import { ValidatorFn } from '@angular/forms';

/** Egyptian mobile with any country prefix: `010…`, `2010…`, `+2010…`, `+20010…`. */
const EGYPT_MOBILE = /^(?:\+?20)?0?(1[0125]\d{8})$/;
/** E.164: `+`, a country code that can't start with 0, 8–15 digits in total. */
const INTERNATIONAL = /^\+[1-9]\d{7,14}$/;
const EGYPT_CODE = '+20';

/** Spaces, dashes, dots, parentheses and the invisible marks pasted with RTL text. */
const SEPARATORS = /[\s\-().\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function toLatinDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * The form the backend stores: Egyptian mobiles as `01xxxxxxxxx`, any other
 * country as `+<digits>`. `null` when the input is neither — a foreign number
 * needs its `+` or `00`, otherwise its country can't be known.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  let value = toLatinDigits(raw ?? '').replace(SEPARATORS, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;

  const egyptian = EGYPT_MOBILE.exec(value);
  if (egyptian) return `0${egyptian[1]}`;
  return INTERNATIONAL.test(value) && !value.startsWith(EGYPT_CODE) ? value : null;
}

/** Value to submit: normalized when recognised, otherwise as typed (an untouched legacy number). */
export function phoneForSubmit(raw: string): string {
  return normalizePhone(raw) ?? raw.trim();
}

/**
 * Accepts Egyptian and international numbers. `original` returns the stored
 * number while editing: the backend keeps a legacy value that doesn't match
 * as long as it is unchanged, so the form must not block it either.
 * Reports under `pattern` to reuse the standard "غير صحيح" message.
 */
export function phoneValidator(original: () => string | null = () => null): ValidatorFn {
  return (control) => {
    const value = String(control.value ?? '').trim();
    if (!value || normalizePhone(value) !== null || value === original()?.trim()) return null;
    return { pattern: true };
  };
}
