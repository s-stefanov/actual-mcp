// ----------------------------
// SCHEDULE REFERENCES: look up accounts, payees and categories by ID or name
// ----------------------------

import { getAccounts, getPayees } from '../../actual-api.js';
import { fetchAllCategories } from '../../core/data/fetch-categories.js';

/** Something with an ID and a name: an account, payee or category. */
export interface NamedEntity {
  id: string;
  name: string;
  closed?: boolean;
}

/** Accounts, payees and categories of the loaded budget. */
export interface ReferenceData {
  accounts: NamedEntity[];
  payees: NamedEntity[];
  categories: NamedEntity[];
}

/**
 * Loads the accounts, payees and categories that schedules refer to.
 */
export async function loadReferenceData(): Promise<ReferenceData> {
  const [accounts, payees, categories] = await Promise.all([getAccounts(), getPayees(), fetchAllCategories()]);
  return {
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, closed: a.closed === true })),
    payees: payees.map((p) => ({ id: p.id, name: p.name })),
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
  };
}

/**
 * Finds one entity by exact ID, else by name (trimmed, case-insensitive).
 *
 * @param kind - What is looked up, for error messages ("account", "payee", "category")
 * @param ref - The ID or name the caller gave
 * @param items - The entities to search
 * @returns The entity, or an error message when none or several match
 */
export function resolveReference(
  kind: string,
  ref: string,
  items: NamedEntity[]
): { entity: NamedEntity } | { error: string } {
  const byId = items.find((item) => item.id === ref);
  if (byId) {
    return { entity: byId };
  }
  const wanted = ref.trim().toLowerCase();
  const byName = items.filter((item) => (item.name ?? '').trim().toLowerCase() === wanted);
  if (byName.length === 1) {
    return { entity: byName[0] };
  }
  if (byName.length > 1) {
    const ids = byName.map((item) => item.id).join(', ');
    return { error: `${byName.length} ${kind}s are named "${ref}" (${ids}); pass the ID instead` };
  }
  return { error: `No ${kind} with ID or name "${ref}"` };
}

/**
 * Resolves an account and rejects closed ones, since Actual skips schedules on closed accounts.
 */
export function resolveAccount(ref: string, data: ReferenceData): { entity: NamedEntity } | { error: string } {
  const found = resolveReference('account', ref, data.accounts);
  if ('entity' in found && found.entity.closed) {
    return { error: `Account "${found.entity.name}" is closed; schedules on closed accounts do not run` };
  }
  return found;
}
