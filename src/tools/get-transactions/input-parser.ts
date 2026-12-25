// Parses and validates input arguments for get-transactions tool

export const DEFAULT_PAGE_SIZE = 100;

export interface ParsedGetTransactionsInput {
  accountId?: string;
  startDate?: string;
  endDate?: string;
  minAmount?: number;
  maxAmount?: number;
  categoryId?: string;
  categoryName?: string;
  payeeName?: string;
  uncategorized: boolean;
  limit: number;
  offset: number;
}

function isInteger(value: unknown, min: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min;
}

export class GetTransactionsInputParser {
  /**
   * Validates get-transactions arguments and applies paging defaults.
   *
   * @param args - Raw tool arguments
   * @returns Parsed input with uncategorized, limit and offset filled in
   * @throws Error when inputs conflict or paging values are invalid
   */
  parse(args: unknown): ParsedGetTransactionsInput {
    if (!args || typeof args !== 'object') {
      throw new Error('Arguments must be an object');
    }
    const argsObj = args as Record<string, unknown>;
    const { accountId, startDate, endDate, minAmount, maxAmount, categoryId, categoryName, payeeName } = argsObj;
    const { uncategorized, limit, offset } = argsObj;

    // Reason: an empty string means "no filter", as it did before the move to ActualQL.
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
    const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
    const parsed: ParsedGetTransactionsInput = {
      accountId: str(accountId),
      startDate: str(startDate),
      endDate: str(endDate),
      minAmount: num(minAmount),
      maxAmount: num(maxAmount),
      categoryId: str(categoryId),
      categoryName: str(categoryName),
      payeeName: str(payeeName),
      uncategorized: uncategorized === true,
      limit: limit === undefined ? DEFAULT_PAGE_SIZE : (limit as number),
      offset: offset === undefined ? 0 : (offset as number),
    };

    // Reason: ActualQL pastes values compared with id fields into SQL unescaped
    // (@actual-app/core 26.x compiler.ts), and no Actual ID contains a quote.
    for (const key of ['accountId', 'categoryId'] as const) {
      if (parsed[key]?.includes("'")) throw new Error(`${key} must not contain single quotes`);
      // Reason: ActualQL reads a leading $ as a field reference and a leading : as a named parameter.
      if (/^[$:]/.test(parsed[key] ?? '')) throw new Error(`${key} must not start with $ or :`);
    }
    for (const key of ['startDate', 'endDate'] as const) {
      const value = parsed[key];
      if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(`${key} must be a date in YYYY-MM-DD format`);
      }
      // Reason: ActualQL turns the string into an integer without checking it, so 2025-02-30 would
      // silently shift the window; a real date survives a round trip through Date unchanged.
      const time = value === undefined ? 0 : Date.parse(`${value}T00:00:00Z`);
      if (value !== undefined && (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value)) {
        throw new Error(`${key} is not a real calendar date: ${value}`);
      }
    }
    if (parsed.categoryId !== undefined && parsed.categoryName !== undefined) {
      throw new Error('Use either categoryId or categoryName, not both');
    }
    if (parsed.uncategorized && (parsed.categoryId !== undefined || parsed.categoryName !== undefined)) {
      throw new Error('uncategorized cannot be combined with categoryId or categoryName');
    }
    if (!isInteger(parsed.limit, 1)) {
      throw new Error('limit must be a positive integer');
    }
    if (!isInteger(parsed.offset, 0)) {
      throw new Error('offset must be a non-negative integer');
    }
    return parsed;
  }
}
