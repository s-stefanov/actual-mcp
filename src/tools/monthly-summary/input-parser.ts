export class MonthlySummaryInputParser {
  parse(args: unknown = {}): { months: number; accountId?: string } {
    const normalized = args === undefined ? {} : args;
    if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
      throw new Error('Arguments must be an object');
    }
    const argsObj = normalized as Record<string, unknown>;
    const months = typeof argsObj.months === 'number' && argsObj.months > 0 ? argsObj.months : 3;
    const accountId =
      typeof argsObj.accountId === 'string' && argsObj.accountId.length > 0 ? argsObj.accountId : undefined;
    return { months, accountId };
  }
}
