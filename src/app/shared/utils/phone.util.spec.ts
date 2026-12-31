import { FormControl } from '@angular/forms';
import { normalizePhone, phoneForSubmit, phoneValidator } from './phone.util';
import { toWhatsappPhone } from './whatsapp-share.util';

describe('phone util', () => {
  it('stores every Egyptian form as 01xxxxxxxxx', () => {
    for (const raw of [
      '01012345678',
      '+201012345678',
      '00201012345678',
      '201012345678',
      '+20 (0)10-1234 5678',
      '٠١٠١٢٣٤٥٦٧٨',
    ]) {
      expect(normalizePhone(raw)).withContext(raw).toBe('01012345678');
    }
  });

  it('stores foreign numbers as +digits', () => {
    expect(normalizePhone('+966 50 123 4567')).toBe('+966501234567');
    expect(normalizePhone('00971501234567')).toBe('+971501234567');
  });

  it('rejects numbers whose country is unknown or that are incomplete', () => {
    for (const raw of ['', '0101234567', '0551122334', '966501234567', '+20101234567', '+0123456789', 'abc']) {
      expect(normalizePhone(raw)).withContext(raw).toBeNull();
    }
  });

  it('validator lets an unchanged legacy number through, but not an edited one', () => {
    const validate = phoneValidator(() => '12345');
    expect(validate(new FormControl('12345'))).toBeNull();
    expect(validate(new FormControl('123456'))).toEqual({ pattern: true });
    expect(validate(new FormControl(''))).toBeNull();
    expect(phoneForSubmit(' 12345 ')).toBe('12345');
  });

  it('WhatsApp gets 20 for Egyptian numbers only', () => {
    expect(toWhatsappPhone('01012345678')).toBe('201012345678');
    expect(toWhatsappPhone('+966501234567')).toBe('966501234567');
    expect(toWhatsappPhone('00966501234567')).toBe('966501234567');
    expect(toWhatsappPhone('966501234567')).toBe('966501234567');
    expect(toWhatsappPhone('0551122334')).toBeNull();
    expect(toWhatsappPhone(null)).toBeNull();
  });
});
