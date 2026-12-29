// ----------------------------
// STDIO STREAM LIFECYCLE
// ----------------------------

import type { Readable, Writable } from 'node:stream';

interface OutputStreams {
  stdout: Writable;
  stderr: Writable;
}

interface ClientStreams {
  stdin: Readable;
  stdout: Writable;
}

/**
 * Drop write errors on stdout and stderr, such as EPIPE once the reader has gone.
 *
 * Without a listener Node raises them as uncaught exceptions. The uncaughtException
 * handler logs to stderr, so on a broken stderr each log raises the next exception and
 * the process spins at 100% CPU. There is nowhere left to report the error, so drop it.
 *
 * @param streams - The output streams, the process's own by default
 */
export function ignoreOutputErrors({ stdout, stderr }: OutputStreams = process): void {
  stdout.on('error', () => {});
  stderr.on('error', () => {});
}

/**
 * Call `handler` once when the stdio client has gone: stdin ended or closed, or stdout
 * can no longer be written. StdioServerTransport reports none of these.
 *
 * A broken stderr does not count, because the client may drop the logs and keep using
 * the server.
 *
 * @param handler - Called at most once
 * @param streams - The client's streams, the process's own by default
 */
export function onClientDisconnect(handler: () => void, { stdin, stdout }: ClientStreams = process): void {
  let called = false;
  const disconnected = (): void => {
    if (called) return;
    called = true;
    handler();
  };
  stdin.on('end', disconnected);
  stdin.on('close', disconnected);
  stdout.on('error', disconnected);
}
