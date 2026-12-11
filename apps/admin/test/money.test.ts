import { describe, expect, it } from 'vitest';
import { centsToYuanInput, yuanToCents } from '../src/lib/money';

describe('money helpers', () => {
  it('converts yuan input to integer cents', () => {
    expect(yuanToCents('28.00')).toBe(2800);
    expect(yuanToCents('0.1')).toBe(10);
    expect(yuanToCents('-1')).toBe(0);
  });

  it('formats cents for editable yuan fields', () => {
    expect(centsToYuanInput(2800)).toBe('28.00');
  });
});
