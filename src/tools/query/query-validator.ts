// Allowlist for the ActualQL the query tool accepts.
//
// Reason: the compiler in @actual-app/core 26.x (src/server/aql/compiler.ts) pastes select names,
// $literal values, nested arrays and literals compared with id fields into SQL unescaped, and it
// silently drops or misreads many malformed expressions. Blocking bad shapes one by one kept
// missing some, so only the functions, operators and argument shapes below get through. Field
// names need no list: the compiler checks them against its schema.
import type { QueryArgs } from '../../types.js';

type Expression = string | Record<string, unknown>;

const FIELD_PATTERN = /^[A-Za-z_]\w*(\.\w+)*$/;
const STAR_PATTERN = /^([A-Za-z_]\w*\.)*\*$/;
const ALIAS_PATTERN = /^[A-Za-z_]\w*$/;

// Reason: the compiler's isKeyword() only quotes "group", so any other SQL keyword used as a
// select name produces a syntax error. These are the SQLite keywords that fail as an unquoted alias.
const RESERVED_ALIASES = new Set(
  'add all alter and as autoincrement between case check collate commit constraint create default deferrable delete distinct drop else escape except exists foreign from group having in index insert intersect into is isnull join limit not nothing notnull null on or order primary references returning select set table then to transaction union unique update using values when where'.split(
    ' '
  )
);

// Reason: Actual adds these keys to result rows itself, so a select name would be overwritten.
const ROW_KEYS = new Set(['id', '_parent_id', '_unmatched', 'subtransactions']);

const AGGREGATES = new Set(['$sum', '$count']);

/** Allowed functions, with the number of integer arguments after the first one. */
const FUNCTIONS = new Map<string, number>([
  ['$sum', 0],
  ['$count', 0],
  ['$lower', 0],
  ['$nocase', 0],
  ['$substr', 2],
  ['$neg', 0],
  ['$abs', 0],
  ['$idiv', 1],
  ['$day', 0],
  ['$month', 0],
  ['$year', 0],
]);

const COMPARISONS = new Set(['$eq', '$ne', '$gt', '$gte', '$lt', '$lte']);

// Reason: $like is compiled to a RegExp where each % is ".*", run synchronously per row, so many
// wildcards backtrack for seconds and block the server. $regexp has the same problem, unbounded.
// ponytail: flat cap; very long texts can still be slow. Lift it if Actual gets a linear matcher.
const MAX_LIKE_WILDCARDS = 2;

const DATE_LIKE = /^\d{4}-\d{2}(-\d{2})?$/;

// No reachable table uses one of these names, or those in NON_TEXT_FIELDS, for an id or text field,
// so checking the last path segment is enough.
const BOOLEAN_FIELDS = new Set(
  'is_parent is_child starting_balance_flag cleared reconciled tombstone offbudget closed is_income hidden favorite learn_categories completed posts_transaction _has_splits'.split(
    ' '
  )
);

// Reason: $oneof compares as text, so it silently misses on these.
const NON_TEXT_FIELDS = new Set([...BOOLEAN_FIELDS, 'amount', 'date', 'next_date', 'sort_order']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

/** Rejects strings the compiler cannot carry safely, wherever they appear. */
function assertSafeStrings(value: unknown): void {
  if (typeof value === 'string') {
    if (value.includes("'")) {
      throw new Error(
        'Single quotes are not allowed in query values; use $like with ? (one character) in their place ("%Joe?s%")'
      );
    }
    // Reason: the compiler reads a string starting with ":" as a named parameter, which is never bound.
    if (value.startsWith(':')) {
      throw new Error(`Values cannot start with ":" ("${value}"); use $like with a leading ? or % instead`);
    }
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(assertSafeStrings);
  }
}

function assertField(field: string): void {
  if (!FIELD_PATTERN.test(field)) {
    throw new Error(
      `Invalid field name "${field}": write plain names such as "amount" or "payee.name" here, without $`
    );
  }
}

/**
 * Checks a function call such as {"$sum": "$amount"}, including nested calls.
 *
 * @param expr - The function object
 * @param inTransform - Whether "$" (the filtered field) is allowed, and aggregates are not
 */
function assertFunction(expr: unknown, inTransform = false): void {
  if (!isObject(expr)) throw new Error('Expected a function object such as {"$sum": "$amount"}');
  const entries = Object.entries(expr);
  // Reason: the compiler only reads the first key of a function object and ignores the rest.
  if (entries.length !== 1) {
    throw new Error(
      `Each expression object must have exactly one key, got ${entries.length} (${entries.map(([key]) => key).join(', ')})`
    );
  }
  const [name, rawArgs] = entries[0];
  const extra = FUNCTIONS.get(name);
  const allowed = [...FUNCTIONS.keys()].filter((fn) => !inTransform || !AGGREGATES.has(fn));
  if (extra === undefined || !allowed.includes(name)) {
    throw new Error(`${name} is not supported${inTransform ? ' in $transform' : ''}; use one of ${allowed.join(' ')}`);
  }

  const [first, ...rest] = toArray(rawArgs);
  if (isObject(first)) {
    assertFunction(first, inTransform);
  } else if (!(name === '$count' && first === '*') && !(inTransform && first === '$')) {
    // Reason: without the $, the compiler uses the name as constant text instead of the field.
    if (typeof first !== 'string' || !first.startsWith('$') || !FIELD_PATTERN.test(first.slice(1))) {
      throw new Error(`${name} needs a field written with $ (such as "$amount") or a function as its first argument`);
    }
  }
  if (rest.length !== extra || !rest.every(Number.isInteger)) {
    throw new Error(
      extra === 0 ? `${name} takes exactly one argument` : `${name} takes a field and then ${extra} integer argument(s)`
    );
  }
  // Reason: SQLite counts from 1; a start of 0 silently returns one character too few.
  if (name === '$substr' && rest[0] === 0) throw new Error('$substr positions start at 1, not 0');
  // Reason: SQLite returns null for a division by zero instead of failing.
  if (name === '$idiv' && rest[0] === 0) throw new Error('$idiv cannot divide by 0');
}

function assertLikePattern(op: string, pattern: unknown): void {
  // Reason: a field reference would take the pattern from row data, past the wildcard cap.
  if (typeof pattern !== 'string' || pattern.startsWith('$')) {
    throw new Error(`${op} needs a text pattern; write \\$ for a leading $`);
  }
  // Reason: the compiler strips diacritics, which include ^ and `, after this check. In "\^%" that
  // would join the backslash to the next character and change which % are wildcards.
  const unescaped = pattern.replace(/\\[%?\\$]/g, '');
  if (unescaped.includes('\\')) {
    throw new Error(`${op} allows a backslash only before % ? $ or another backslash`);
  }
  // Reason: such a pattern matches every row, null fields included, or none at all.
  if (!pattern.normalize('NFD').replace(/%|\p{Diacritic}/gu, '')) {
    throw new Error(`${op} needs some text besides % and accents; to find rows with any value use {"$ne": null}`);
  }
  const wildcards = unescaped.split('%').length - 1;
  if (wildcards > MAX_LIKE_WILDCARDS) {
    throw new Error(
      `${op} allows at most ${MAX_LIKE_WILDCARDS} % wildcards; split the pattern into several conditions`
    );
  }
}

// Reason: the compiler quotes $oneof elements as text without casting or unescaping them, so
// numbers, booleans, null, dates and "\$" would silently match nothing.
function assertOneOf(field: string, values: unknown): void {
  if (!Array.isArray(values)) throw new Error(`$oneof on "${field}" needs an array`);
  const isText = (v: unknown): boolean => typeof v === 'string' && !DATE_LIKE.test(v) && !v.includes('\\$');
  if (NON_TEXT_FIELDS.has(field.split('.').pop() ?? '') || !values.every(isText)) {
    throw new Error(
      `$oneof on "${field}" only matches ids and plain text, taken literally (no \\$ escape); for other values use {"$or": [{"${field}": ...}, {"${field}": ...}]}`
    );
  }
}

function assertComparison(field: string, op: string, value: unknown): void {
  if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
    throw new Error(`${op} on "${field}" needs a plain value; to apply a function to the field use $transform`);
  }
  // Reason: the compiler turns null into 0 for boolean fields, so "is null" would mean "is false".
  const path = field.split('.');
  if (value === null && BOOLEAN_FIELDS.has(path.pop() ?? '')) {
    const hint = path.length ? `to find rows without one, filter {"${path.join('.')}": null}` : 'use false';
    throw new Error(`"${field}" cannot be compared with null; ${hint}`);
  }
  if (op !== '$eq' && op !== '$ne' && (value === null || typeof value === 'boolean')) {
    throw new Error(`${op} on "${field}" needs a number, text or date, not ${String(value)}`);
  }
}

function assertOperator(field: string, cond: Record<string, unknown>): void {
  const { $transform, ...operators } = cond;
  const ops = Object.keys(operators);
  // Reason: the compiler uses only the first operator, so {"$gte": a, "$lte": b} would become $gte.
  if (ops.length > 1) {
    throw new Error(
      `Filter on "${field}" has more than one operator (${ops.join(', ')}); use one object per operator: {"${field}": [{"${ops[0]}": ...}, {"${ops[1]}": ...}]}`
    );
  }
  if (ops.length === 0) throw new Error(`Filter on "${field}" has no operator`);
  if ($transform !== undefined) {
    assertFunction(typeof $transform === 'string' ? { [$transform]: '$' } : $transform, true);
  }

  const op = ops[0];
  const value = operators[op];
  if (op === '$like' || op === '$notlike') assertLikePattern(op, value);
  else if (op === '$oneof') assertOneOf(field, value);
  else if (COMPARISONS.has(op)) assertComparison(field, op, value);
  else throw new Error(`${op} is not supported; use one of ${[...COMPARISONS].join(' ')} $oneof $like $notlike`);
}

function assertBranches(op: string, value: unknown): void {
  const branches = toArray(value);
  // Reason: the compiler drops empty and falsy branches, which would silently widen the result.
  if (!branches.length || !branches.every((b) => isObject(b) && Object.keys(b).length > 0)) {
    throw new Error(`${op} needs a non-empty list of conditions`);
  }
  // Reason: the compiler ORs every key of every branch, so [{a, b}, {c}] would mean a OR b OR c.
  if (op === '$or' && Array.isArray(value) && value.some((b) => Object.keys(b).length > 1)) {
    throw new Error(
      'Each object in an $or list must have exactly one key; to AND fields in a branch use {"$or": [{"$and": [{"a": 1}, {"b": 2}]}, {"c": 3}]}'
    );
  }
  branches.forEach((b) => assertConditions(b as Record<string, unknown>));
}

/** Checks a filter object: field conditions combined with $and / $or. */
function assertConditions(conds: Record<string, unknown>): void {
  for (const [field, cond] of Object.entries(conds)) {
    if (field === '$and' || field === '$or') {
      assertBranches(field, cond);
      continue;
    }
    assertField(field);
    if (Array.isArray(cond)) {
      // Reason: the compiler drops an empty array, so the query would match every row.
      if (!cond.length || !cond.every(isObject)) {
        throw new Error(
          `Filter on "${field}" must be a value or a non-empty list of operator objects; to match any of several values use $oneof or $or`
        );
      }
      cond.forEach((c) => assertOperator(field, c));
    } else if (isObject(cond)) {
      assertOperator(field, cond);
    } else {
      assertComparison(field, '$eq', cond);
    }
  }
}

function assertSelect(select: Expression[]): void {
  const names = new Set<string>();
  for (const item of select) {
    if (typeof item === 'string') {
      if (!STAR_PATTERN.test(item)) assertField(item);
      continue;
    }
    const aliases = Object.keys(item);
    // Reason: the compiler only reads the first key of a select object and ignores the rest.
    if (aliases.length !== 1) {
      throw new Error('Each select object must have exactly one key: [{"a": "amount"}, {"b": "notes"}]');
    }
    const alias = aliases[0];
    if (!ALIAS_PATTERN.test(alias)) {
      throw new Error(`Invalid select name "${alias}": use letters, digits and _ only`);
    }
    if (alias !== 'group' && RESERVED_ALIASES.has(alias.toLowerCase())) {
      throw new Error(`Select name "${alias}" is a reserved SQL word; choose another name`);
    }
    // Reason: rows are objects, so of two columns with one name only the last survives.
    if (ROW_KEYS.has(alias) || names.has(alias) || select.includes(alias) || select.includes('*')) {
      throw new Error(
        `Select name "${alias}" could clash with another column; use a unique name other than ${[...ROW_KEYS].join(', ')}, and list fields instead of "*"`
      );
    }
    names.add(alias);
    const value = item[alias];
    if (typeof value === 'string') assertField(value);
    else assertFunction(value);
  }
}

/** Returns the sorted expression in the form select and groupBy use, without its direction. */
function orderExpression(item: Expression): Expression {
  if (typeof item === 'string') return item;
  const keys = Object.keys(item);
  if (keys.length === 1 && !keys[0].startsWith('$')) return keys[0];
  const { $dir: _dir, ...expr } = item;
  return expr;
}

function assertExpression(expr: Expression): void {
  if (typeof expr === 'string') assertField(expr);
  else assertFunction(expr);
}

function hasAggregate(expr: unknown): boolean {
  return isObject(expr) && Object.entries(expr).some(([k, v]) => AGGREGATES.has(k) || toArray(v).some(hasAggregate));
}

/** One spelling per expression, so "$amount" and ["$amount"] compare equal. */
function canonical(expr: unknown): string {
  if (!isObject(expr)) return String(expr);
  const [name, args] = Object.entries(expr)[0];
  return `${name}(${toArray(args).map(canonical).join(',')})`;
}

// Reason: SQLite returns the value of an arbitrary row for a column that is neither grouped nor
// aggregated, for example one payee's name next to everybody's total.
function assertGrouping(select: Expression[], groupBy: Expression[], orderBy: Expression[]): void {
  if (groupBy.some(hasAggregate)) throw new Error('groupBy cannot contain $sum or $count');
  if (!groupBy.length && !select.some((item) => isObject(item) && hasAggregate(Object.values(item)[0]))) {
    if (orderBy.some(hasAggregate)) throw new Error('orderBy with $sum or $count needs groupBy');
    return;
  }

  // Plain names become "$name", the form they have inside functions.
  const asArgument = (expr: unknown): unknown => (typeof expr === 'string' ? `$${expr}` : expr);
  const keys = new Set(groupBy.map((expr) => canonical(asArgument(expr))));
  const isSingleValued = (expr: unknown): boolean => {
    if (typeof expr === 'number' || keys.has(canonical(expr))) return true;
    if (!isObject(expr)) return false;
    const [name, args] = Object.entries(expr)[0];
    return AGGREGATES.has(name) || toArray(args).every(isSingleValued);
  };
  const values = select.map((item) => (typeof item === 'string' ? item : Object.values(item)[0]));
  for (const expr of [...values, ...orderBy]) {
    if (!isSingleValued(asArgument(expr))) {
      const shown = typeof expr === 'string' ? `"${expr}"` : JSON.stringify(expr);
      throw new Error(`${shown} is neither grouped nor aggregated, so its value would be arbitrary; add it to groupBy`);
    }
  }
}

/**
 * Rejects any query outside the supported subset of ActualQL.
 *
 * @param query - Arguments that already passed QueryArgsSchema
 * @throws Error with an agent-readable message naming the supported form
 */
export function assertSupportedQuery(query: QueryArgs): void {
  const { select = [], filter = {}, groupBy = [] } = query;
  const orderBy = (query.orderBy ?? []).map(orderExpression);

  assertSafeStrings([select, filter, groupBy, query.orderBy]);
  assertSelect(select);
  assertConditions(filter);
  [...groupBy, ...orderBy].forEach(assertExpression);
  assertGrouping(select, groupBy, orderBy);
}
