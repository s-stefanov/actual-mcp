// ----------------------------
// TOOL SESSION CONTEXT
// ----------------------------

/**
 * State that lives as long as one MCP server instance, i.e. one client session.
 *
 * Reason: index.ts creates one Server per stdio process, SSE connection or streamable-HTTP
 * session, and setupTools runs once per Server, so a context made there is per session and
 * is dropped with it. Nothing here is persisted; a restart starts with an empty context.
 */
export interface ToolSessionContext {
  /** IDs of schedules created by create-schedule in this session (delete-schedule's guard). */
  createdScheduleIds: Set<string>;
}

/**
 * Creates an empty context for a new session.
 */
export function createToolSessionContext(): ToolSessionContext {
  return { createdScheduleIds: new Set<string>() };
}
