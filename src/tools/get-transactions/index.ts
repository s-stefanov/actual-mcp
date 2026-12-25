// Orchestrator for get-transactions tool
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { GetTransactionsInputParser } from './input-parser.js';
import { GetTransactionsDataFetcher } from './data-fetcher.js';
import { buildTransactionFilter } from './filter-builder.js';
import { GetTransactionsMapper } from './transaction-mapper.js';
import { describeFilters, GetTransactionsReportGenerator } from './report-generator.js';
import { success, errorFromCatch } from '../../utils/response.js';
import { GetTransactionsArgsSchema, type GetTransactionsArgs, type ToolInput } from '../../types.js';
import { toJSONSchema } from 'zod';

export const schema = {
  name: 'get-transactions',
  description:
    "List transactions newest first, a page at a time (default 100), with simple filters: account, date range, amount range, one category (exact name or ID), partial payee name, or uncategorized (matches Actual's Uncategorized view). Split transactions come back whole. Limits: no totals, grouping or counts other than the number of matches; no OR conditions; no filtering by notes, cleared status, category group or account type; one category at a time. For anything else, use the query tool.",
  inputSchema: toJSONSchema(GetTransactionsArgsSchema) as ToolInput,
};

export async function handler(args: GetTransactionsArgs): Promise<CallToolResult> {
  try {
    const input = new GetTransactionsInputParser().parse(args);
    const fetcher = new GetTransactionsDataFetcher();
    const categoryId = await fetcher.resolveCategoryId(input);
    const filter = buildTransactionFilter(input, categoryId);
    const { transactions, total } = await fetcher.fetchPage(filter, input.limit, input.offset);

    const markdown = new GetTransactionsReportGenerator().generate(
      new GetTransactionsMapper().map(transactions),
      describeFilters(input),
      { offset: input.offset, total, uncategorized: input.uncategorized }
    );
    return success(markdown);
  } catch (err) {
    return errorFromCatch(err);
  }
}
