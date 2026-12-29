import { describe, it, expect, vi } from 'vitest';

vi.mock('../../actual-api.js', () => ({
  getAccounts: vi.fn(),
  getPayees: vi.fn(),
}));
vi.mock('../../core/data/fetch-categories.js', () => ({
  fetchAllCategories: vi.fn(),
}));

import { getAccounts, getPayees } from '../../actual-api.js';
import { fetchAllCategories } from '../../core/data/fetch-categories.js';
import { loadReferenceData, resolveAccount, resolveReference, type ReferenceData } from './resolve-references.js';

const refs: ReferenceData = {
  accounts: [
    { id: 'a1', name: 'Checking', closed: false },
    { id: 'a2', name: 'Old Card', closed: true },
  ],
  payees: [
    { id: 'p1', name: 'Bank' },
    { id: 'p2', name: 'Insurer' },
    { id: 'p3', name: 'insurer ' },
  ],
  categories: [{ id: 'c1', name: 'Mortgage' }],
};

describe('resolveReference', () => {
  it('finds an entity by exact ID', () => {
    expect(resolveReference('payee', 'p1', refs.payees)).toEqual({ entity: refs.payees[0] });
  });

  it('finds an entity by name, ignoring case and surrounding spaces', () => {
    expect(resolveReference('category', '  mortgage ', refs.categories)).toEqual({ entity: refs.categories[0] });
  });

  it('refuses a name that matches several entities and lists their IDs', () => {
    const result = resolveReference('payee', 'Insurer', refs.payees);

    expect('error' in result && result.error).toContain('2 payees are named "Insurer" (p2, p3)');
  });

  it('reports an unknown reference', () => {
    const result = resolveReference('category', 'Rent', refs.categories);

    expect('error' in result && result.error).toBe('No category with ID or name "Rent"');
  });
});

describe('resolveAccount', () => {
  it('rejects a closed account', () => {
    const result = resolveAccount('Old Card', refs);

    expect('error' in result && result.error).toContain('is closed');
  });
});

describe('loadReferenceData', () => {
  it('loads accounts, payees and leaf categories', async () => {
    vi.mocked(getAccounts).mockResolvedValue([{ id: 'a1', name: 'Checking', closed: false }] as never);
    vi.mocked(getPayees).mockResolvedValue([{ id: 'p1', name: 'Bank', transfer_acct: null }] as never);
    vi.mocked(fetchAllCategories).mockResolvedValue([{ id: 'c1', name: 'Mortgage', group_id: 'g1' }] as never);

    expect(await loadReferenceData()).toEqual({
      accounts: [{ id: 'a1', name: 'Checking', closed: false }],
      payees: [{ id: 'p1', name: 'Bank' }],
      categories: [{ id: 'c1', name: 'Mortgage' }],
    });
  });

  it('propagates an API failure', async () => {
    vi.mocked(getAccounts).mockRejectedValue(new Error('budget not loaded'));

    await expect(loadReferenceData()).rejects.toThrow('budget not loaded');
  });
});
