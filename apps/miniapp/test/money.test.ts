import { describe, expect, it } from 'vitest';
import { formatCents, sumLineCents } from '../miniprogram/utils/money';

describe('money helpers', () => {
  it('formats cents as yuan currency', () => {
    expect(formatCents(2800)).toBe('¥28.00');
    expect(sumLineCents(2800, 2)).toBe(5600);
  });
});
