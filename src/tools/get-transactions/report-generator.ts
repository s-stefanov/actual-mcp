// Generates the response/report for get-transactions tool
import { formatAmount } from '../../utils.js';
import type { ParsedGetTransactionsInput } from './input-parser.js';
import type { MappedTransaction } from './transaction-mapper.js';

export interface PageInfo {
  offset: number;
  total: number;
  uncategorized: boolean;
}

/**
 * Describes every filter in use, including "All history" when no dates were given.
 *
 * @param input - Parsed get-transactions input
 * @returns A comma-separated description
 */
export function describeFilters(input: ParsedGetTransactionsInput): string {
  const { startDate, endDate } = input;
  let dates = 'All history';
  if (startDate && endDate) dates = `Date range: ${startDate} to ${endDate}`;
  else if (startDate) dates = `From ${startDate}`;
  else if (endDate) dates = `Until ${endDate}`;

  return [
    input.accountId !== undefined ? `Account: ${input.accountId}` : null,
    dates,
    input.minAmount !== undefined ? `Min amount: ${formatAmount(input.minAmount * 100)}` : null,
    input.maxAmount !== undefined ? `Max amount: ${formatAmount(input.maxAmount * 100)}` : null,
    input.categoryName !== undefined ? `Category: ${input.categoryName}` : null,
    input.categoryId !== undefined ? `Category ID: ${input.categoryId}` : null,
    input.payeeName !== undefined ? `Payee contains: ${input.payeeName}` : null,
    input.uncategorized ? 'Uncategorized' : null,
  ]
    .filter(Boolean)
    .join(', ');
}

function pagingLine(shown: number, { offset, total, uncategorized }: PageInfo): string {
  if (total === 0) return 'No matching transactions.';
  if (shown === 0) {
    return `No transactions at offset ${offset}; ${total} match in total. Use an offset below ${total}.`;
  }
  const end = offset + shown;
  let line = `Showing ${offset + 1}–${end} of ${total} matching transactions.`;
  if (end < total) {
    line += ` Next page: offset ${end}.`;
    // Reason: categorising a page removes those rows from the uncategorized results,
    // so moving to the next offset would skip rows that slid forward.
    if (uncategorized) line += ' If you categorised transactions on this page, start again at offset 0 instead.';
  }
  return line;
}

export class GetTransactionsReportGenerator {
  generate(mappedTransactions: MappedTransaction[], filterDescription: string, page: PageInfo): string {
    const heading = `# Filtered Transactions\n\n${filterDescription}\n${pagingLine(mappedTransactions.length, page)}`;
    if (mappedTransactions.length === 0) return heading;

    const header =
      '| ID | Date | Payee | Category | Amount | Cleared | Notes | Transfer |\n| ---- | ----- | -------- | ------ | ----- | ------- | ----- | -------- |\n';
    const rows = mappedTransactions.flatMap((t) => this._rowsFor(t)).join('\n');
    return `${heading}\n\n${header}${rows}`;
  }

  // Reason: A split's subtransactions are rendered as extra rows right under their parent
  // (id prefixed with "↳") so a subtransaction's id — needed to target it with
  // update-transaction, e.g. to turn one leg into a transfer — is visible without adding a
  // second table or changing the column count consumers already parse.
  private _rowsFor(t: MappedTransaction): string[] {
    const parentRow = `| ${t.id} | ${t.date} | ${t.payee} | ${t.category} | ${t.amount} | ${t.cleared} | ${t.notes} | ${t.transferId} |`;
    const subRows = (t.subtransactions ?? []).map(
      (sub) =>
        `| ↳ ${sub.id} | ${sub.date} | ${sub.payee} | ${sub.category} | ${sub.amount} | ${sub.cleared} | ${sub.notes} | ${sub.transferId} |`
    );
    return [parentRow, ...subRows];
  }
}
