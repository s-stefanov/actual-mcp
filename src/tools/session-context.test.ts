import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../actual-schedule-api.js', () => ({
  getSchedules: vi.fn(),
  getScheduleRules: vi.fn(),
  createSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  getUpcomingDates: vi.fn(),
  getNextScheduleDate: vi.fn(),
  getTransactionsByIds: vi.fn(),
}));
vi.mock('./schedules/resolve-references.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./schedules/resolve-references.js')>()),
  loadReferenceData: vi.fn(),
}));

import { createSchedule, deleteSchedule, getScheduleRules, getSchedules } from '../actual-schedule-api.js';
import { loadReferenceData } from './schedules/resolve-references.js';
import { createToolSessionContext } from './session-context.js';
import { setupTools } from './index.js';

type CallTool = (request: { params: { name: string; arguments: Record<string, unknown> } }) => Promise<CallToolResult>;

/** Registers tools on a stub server (one client session) and returns its CallTool handler. */
function connectSession(): CallTool {
  let callTool: CallTool | undefined;
  const server = {
    setRequestHandler: (schema: unknown, fn: CallTool) => {
      if (schema === CallToolRequestSchema) callTool = fn;
    },
  } as unknown as Server;
  setupTools(server, true);
  return callTool!;
}

const call = (callTool: CallTool, name: string, args: Record<string, unknown>): Promise<CallToolResult> =>
  callTool({ params: { name, arguments: args } });

describe('createToolSessionContext', () => {
  it('starts with no created schedules', () => {
    expect(createToolSessionContext().createdScheduleIds.size).toBe(0);
  });
});

describe('session context wiring in setupTools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadReferenceData).mockResolvedValue({
      accounts: [{ id: 'a1', name: 'Checking', closed: false }],
      payees: [{ id: 'p1', name: 'Gym' }],
      categories: [],
    });
    vi.mocked(getSchedules).mockResolvedValue([]);
    vi.mocked(getScheduleRules).mockResolvedValue(new Map());
    vi.mocked(createSchedule).mockResolvedValue('s-new');
    vi.mocked(deleteSchedule).mockResolvedValue(undefined);
  });

  it('lets the session that created a schedule delete it, but not another session', async () => {
    const sessionA = connectSession();
    const sessionB = connectSession();

    const created = await call(sessionA, 'create-schedule', {
      name: 'Gym',
      account: 'Checking',
      payee: 'Gym',
      amount: -3000,
      date: '2027-01-15',
    });
    expect(created.isError).toBeFalsy();
    vi.mocked(getSchedules).mockResolvedValue([
      {
        id: 's-new',
        name: 'Gym',
        account: 'a1',
        payee: 'p1',
        amount: -3000,
        amountOp: 'isapprox',
        date: '2027-01-15',
        posts_transaction: false,
      },
    ]);

    const fromB = await call(sessionB, 'delete-schedule', { id: 's-new' });
    expect(fromB.isError).toBe(true);
    expect(deleteSchedule).not.toHaveBeenCalled();

    const fromA = await call(sessionA, 'delete-schedule', { id: 's-new' });
    expect(fromA.isError).toBeFalsy();
    expect(deleteSchedule).toHaveBeenCalledWith('s-new');
  });
});
