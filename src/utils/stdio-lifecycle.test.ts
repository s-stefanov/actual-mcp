import { PassThrough } from 'node:stream';
import { describe, it, expect, vi } from 'vitest';
import { ignoreOutputErrors, onClientDisconnect } from './stdio-lifecycle.js';

const brokenPipe = (): Error => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });

describe('ignoreOutputErrors', () => {
  it.each(['stdout', 'stderr'] as const)('should not let an error on %s escape', (name) => {
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(() => streams[name].emit('error', brokenPipe())).toThrow('write EPIPE');

    ignoreOutputErrors(streams);

    expect(() => streams[name].emit('error', brokenPipe())).not.toThrow();
  });
});

describe('onClientDisconnect', () => {
  it('should not call the handler while the client is connected', async () => {
    const streams = { stdin: new PassThrough(), stdout: new PassThrough() };
    const handler = vi.fn();
    onClientDisconnect(handler, streams);

    streams.stdin.resume();
    streams.stdin.write('{}\n');
    streams.stdout.write('{}\n');
    await new Promise((resolve) => setImmediate(resolve));

    expect(handler).not.toHaveBeenCalled();
  });

  it('should call the handler once when stdin ends and then closes', async () => {
    const streams = { stdin: new PassThrough(), stdout: new PassThrough() };
    const handler = vi.fn();
    onClientDisconnect(handler, streams);

    const closed = new Promise((resolve) => streams.stdin.once('close', resolve));
    streams.stdin.resume();
    streams.stdin.end();
    streams.stdin.destroy();
    await closed;

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('should call the handler once when writes to stdout keep failing', () => {
    const streams = { stdin: new PassThrough(), stdout: new PassThrough() };
    const handler = vi.fn();
    onClientDisconnect(handler, streams);

    streams.stdout.emit('error', brokenPipe());
    streams.stdout.emit('error', brokenPipe());

    expect(handler).toHaveBeenCalledTimes(1);
  });
});
