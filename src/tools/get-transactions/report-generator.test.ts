import { describe, it, expect } from 'vitest';
import { describeFilters, GetTransactionsReportGenerator, type PageInfo } from './report-generator.js';
import type { MappedTransaction } from './transaction-mapper.js';

const onePage: PageInfo = { offset: 0, total: 1, uncategorized: false };
const base = { uncategorized: false, limit: 100, offset: 0 };

describe('GetTransactionsReportGenerator', () => {
  const generator = new GetTransactionsReportGenerator();

  const transferRow = {
    id: 'tx-1',
    date: '2024-05-01',
    payee: 'Savings',
    category: '(Uncategorized)',
    amount: '$50.00',
    notes: '',
    cleared: true,
    transferId: 'tx-2',
  };

  const regularRow = {
    id: 'tx-3',
    date: '2024-05-02',
    payee: 'Coffee Shop',
    category: 'Dining',
    amount: '-$12.34',
    notes: 'morning',
    cleared: false,
    transferId: '',
  };

  it('renders the Transfer column in the header', () => {
    const md = generator.generate([transferRow], 'Date range: 2024-05-01 to 2024-05-31', onePage);

    expect(md).toContain('| ID | Date | Payee | Category | Amount | Cleared | Notes | Transfer |');
    expect(md).toContain('| ---- | ----- | -------- | ------ | ----- | ------- | ----- | -------- |');
  });

  it('renders transferId in the Transfer cell for transfer rows', () => {
    const md = generator.generate([transferRow], '', onePage);

    expect(md).toContain('| tx-1 | 2024-05-01 | Savings | (Uncategorized) | $50.00 | true |  | tx-2 |');
  });

  it('leaves the Transfer cell empty for non-transfer rows', () => {
    const md = generator.generate([regularRow], '', onePage);

    expect(md).toContain('| tx-3 | 2024-05-02 | Coffee Shop | Dining | -$12.34 | false | morning |  |');
  });

  it('preserves the leading columns so name-anchored parsers do not break', () => {
    const md = generator.generate([regularRow], '', onePage);
    const headerLine = md.split('\n').find((line) => line.startsWith('| ID |'));

    expect(headerLine).toBeDefined();
    const headers = headerLine!
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    expect(headers.slice(0, 7)).toEqual(['ID', 'Date', 'Payee', 'Category', 'Amount', 'Cleared', 'Notes']);
    expect(headers[7]).toBe('Transfer');
  });

  it('renders a split subtransaction as its own row, nested under the parent, with its id visible', () => {
    const splitRow = {
      ...regularRow,
      id: 'tx-parent',
      subtransactions: [
        {
          id: 'tx-child-1',
          date: '2024-05-02',
          payee: '(No payee)',
          category: 'Groceries',
          amount: '-$8.00',
          notes: '',
          cleared: false,
          transferId: '',
        },
        {
          id: 'tx-child-2',
          date: '2024-05-02',
          payee: 'Transfer: Savings',
          category: '(Uncategorized)',
          amount: '-$4.34',
          notes: '',
          cleared: false,
          transferId: 'tx-transfer-counterpart',
        },
      ],
    };

    const md = generator.generate([splitRow], '', onePage);
    const lines = md.split('\n');
    const parentIndex = lines.findIndex((line) => line.startsWith('| tx-parent |'));

    expect(parentIndex).toBeGreaterThan(-1);
    // The child rows immediately follow the parent row, keeping the id visible so it can be
    // targeted with update-transaction (e.g. to turn a leg into a transfer).
    expect(lines[parentIndex + 1]).toContain('| ↳ tx-child-1 |');
    expect(lines[parentIndex + 1]).toContain('Groceries');
    expect(lines[parentIndex + 2]).toContain('| ↳ tx-child-2 |');
    expect(lines[parentIndex + 2]).toContain('tx-transfer-counterpart');
  });

  it('does not add any rows for a transaction without subtransactions', () => {
    const md = generator.generate([regularRow], '', onePage);
    const rowLines = md
      .split('\n')
      .filter((line) => line.startsWith('|') && !line.startsWith('| ID') && !line.startsWith('| ----'));

    expect(rowLines).toHaveLength(1);
  });

  const rowsOf = (n: number): MappedTransaction[] =>
    Array.from({ length: n }, (_, i) => ({ ...regularRow, id: `tx-${i}` }));

  it('shows page position and next offset', () => {
    const md = generator.generate(rowsOf(50), '', { offset: 50, total: 340, uncategorized: false });

    expect(md).toContain('Showing 51–100 of 340 matching transactions. Next page: offset 100.');
  });

  it('has no next offset on the last page', () => {
    const md = generator.generate(rowsOf(40), '', { offset: 300, total: 340, uncategorized: false });

    expect(md).toContain('Showing 301–340 of 340 matching transactions.');
    expect(md).not.toContain('Next page');
  });

  it('says when nothing matches and drops the table', () => {
    const md = generator.generate([], 'All history', { offset: 0, total: 0, uncategorized: false });

    expect(md).toContain('No matching transactions.');
    expect(md).not.toContain('| ID |');
  });

  it('explains an offset past the end instead of saying nothing matches', () => {
    const md = generator.generate([], '', { offset: 400, total: 340, uncategorized: false });

    expect(md).toContain('No transactions at offset 400; 340 match in total. Use an offset below 340.');
    expect(md).not.toContain('No matching transactions.');
  });

  it('warns uncategorized paging to restart at offset 0', () => {
    const md = generator.generate(rowsOf(100), '', { offset: 0, total: 250, uncategorized: true });

    expect(md).toContain(
      'Next page: offset 100. If you categorised transactions on this page, start again at offset 0 instead.'
    );
  });
});

describe('describeFilters', () => {
  it('says all history when no dates are given', () => {
    expect(describeFilters(base)).toBe('All history');
  });

  it('lists every filter in order', () => {
    expect(
      describeFilters({
        ...base,
        accountId: 'acc-1',
        startDate: '2025-01-01',
        endDate: '2025-01-31',
        minAmount: -100,
        maxAmount: -5.5,
        categoryName: 'Groceries',
        payeeName: 'Whole',
      })
    ).toBe(
      'Account: acc-1, Date range: 2025-01-01 to 2025-01-31, Min amount: -$100.00, Max amount: -$5.50, Category: Groceries, Payee contains: Whole'
    );
  });

  it('lists categoryId and uncategorized', () => {
    expect(describeFilters({ ...base, categoryId: 'cat-1' })).toBe('All history, Category ID: cat-1');
    expect(describeFilters({ ...base, uncategorized: true })).toBe('All history, Uncategorized');
  });

  it('describes a single date bound', () => {
    expect(describeFilters({ ...base, startDate: '2025-01-01' })).toBe('From 2025-01-01');
    expect(describeFilters({ ...base, endDate: '2025-01-31' })).toBe('Until 2025-01-31');
  });
});
