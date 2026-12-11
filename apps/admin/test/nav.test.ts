import { describe, expect, it } from 'vitest';
import { canAccessPath, navItemsForRole } from '../src/lib/nav';

describe('admin nav guards', () => {
  it('hides manager-only routes for barista', () => {
    expect(navItemsForRole('BARISTA').map((i) => i.to)).toEqual(['/pos']);
    expect(navItemsForRole('MANAGER').map((i) => i.to)).toContain('/analytics');
  });

  it('blocks barista from manager paths', () => {
    expect(canAccessPath('BARISTA', '/pos')).toBe(true);
    expect(canAccessPath('BARISTA', '/products')).toBe(false);
    expect(canAccessPath('MANAGER', '/settings')).toBe(true);
  });
});
