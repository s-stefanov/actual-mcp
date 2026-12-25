import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../actual-schedule-api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../actual-schedule-api.js')>()),
  getSchedules: vi.fn(),
  getScheduleRules: vi.fn(),
  deleteSchedule: vi.fn(),
}));
vi.mock('../resolve-references.js', () => ({
  loadReferenceData: vi.fn(),
}));

import { deleteSchedule, getScheduleRules, getSchedules } from '../../../actual-schedule-api.js';
import { loadReferenceData } from '../resolve-references.js';
import { createToolSessionContext, type ToolSessionContext } from '../../session-context.js';
import { handler, schema } from './index.js';

const text = (result: { content: Array<{ type: string; text?: string }> }): string => result.content[0].text ?? '';

describe('delete-schedule tool', () => {
  let session: ToolSessionContext;

  beforeEach(() => {
    vi.clearAllMocks();
    session = createToolSessionContext();
    vi.mocked(getSchedules).mockResolvedValue([
      {
        id: 's1',
        name: 'Mine',
        rule: 'r1',
        amount: -100,
        amountOp: 'is',
        date: '2027-01-01',
        posts_transaction: false,
      },
      {
        id: 's2',
        name: 'Theirs',
        rule: 'r2',
        amount: -100,
        amountOp: 'is',
        date: '2027-01-01',
        posts_transaction: false,
      },
    ]);
    vi.mocked(getScheduleRules).mockResolvedValue(new Map());
    vi.mocked(loadReferenceData).mockResolvedValue({ accounts: [], payees: [], categories: [] });
    vi.mocked(deleteSchedule).mockResolvedValue(undefined);
  });

  it('is named delete-schedule and marked as a write tool', () => {
    expect(schema.name).toBe('delete-schedule');
    expect(schema.description).toMatch(/^Write tool/);
  });

  it('deletes a schedule created in this session and forgets it', async () => {
    session.createdScheduleIds.add('s1');

    const result = await handler({ id: 's1' }, session);

    expect(result.isError).toBeFalsy();
    expect(deleteSchedule).toHaveBeenCalledWith('s1');
    expect(session.createdScheduleIds.has('s1')).toBe(false);
    expect(JSON.parse(text(result)).deleted.name).toBe('Mine');
  });

  it('refuses a schedule from outside this session unless allowPreexisting is set', async () => {
    const refused = await handler({ id: 's2' }, session);

    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('allowPreexisting: true');
    expect(deleteSchedule).not.toHaveBeenCalled();

    const allowed = await handler({ id: 's2', allowPreexisting: true }, session);

    expect(allowed.isError).toBeFalsy();
    expect(deleteSchedule).toHaveBeenCalledWith('s2');
  });

  it('treats a call without a session context as "not created in this session"', async () => {
    const result = await handler({ id: 's1' });

    expect(result.isError).toBe(true);
    expect(deleteSchedule).not.toHaveBeenCalled();
  });

  it('shows what would be deleted on dryRun, without deleting', async () => {
    session.createdScheduleIds.add('s1');

    const result = await handler({ id: 's1', dryRun: true }, session);

    expect(JSON.parse(text(result))).toMatchObject({ dryRun: true, createdInSession: true, wouldDelete: { id: 's1' } });
    expect(deleteSchedule).not.toHaveBeenCalled();
    expect(session.createdScheduleIds.has('s1')).toBe(true);
  });

  it.each([
    [{}, 'id'],
    [{ id: '' }, 'id'],
    [{ id: 'Mine' }, 'names are not accepted'],
  ])('rejects %j', async (args, message) => {
    const result = await handler(args, session);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain(message);
    expect(deleteSchedule).not.toHaveBeenCalled();
  });

  it('returns the API error when deleting fails', async () => {
    session.createdScheduleIds.add('s1');
    vi.mocked(deleteSchedule).mockRejectedValue(new Error('sync failed'));

    const result = await handler({ id: 's1' }, session);

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('sync failed');
    expect(session.createdScheduleIds.has('s1')).toBe(true);
  });
});
