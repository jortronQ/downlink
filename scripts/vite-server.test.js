import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { runServer, serverOptions, tunnelUrl } from './vite-server.js';

const hostname = 'one-quick-tunnel.trycloudflare.com';
const announcement = '| https://' + hostname + ' |\n';

describe('Vite arguments and tunnel URL', () => {
  it('passes ordinary arguments through without changing default Vite ports', () => {
    expect(serverOptions('dev', ['--port', '6123', '--host'])).toEqual({
      args: ['--port', '6123', '--host'],
      tunnel: false,
    });
    expect(serverOptions('preview', [])).toEqual({
      args: ['preview'],
      tunnel: false,
    });
    expect(serverOptions('benchmark', [])).toEqual({
      args: ['preview', '--mode', 'benchmark'],
      tunnel: false,
    });
    expect(serverOptions('dev', ['--', '--tunnel']).args).toEqual([
      '--',
      '--tunnel',
    ]);
    expect(serverOptions('dev', ['--tunnel', '--help'])).toEqual({
      args: ['--help'],
      tunnel: false,
    });
  });

  it.each([
    ['dev', 5173],
    ['preview', 4173],
    ['benchmark', 4174],
  ])(
    'binds %s to its default loopback port only with --tunnel',
    (command, port) => {
      const result = serverOptions(command, ['--tunnel']);
      expect(result.origin.href).toBe('http://127.0.0.1:' + port + '/');
      expect(result.args).toEqual(
        expect.arrayContaining([
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--strictPort',
        ]),
      );
    },
  );

  it('uses the final custom port and keeps Vite mode, base and other arguments', () => {
    const config = serverOptions('benchmark', [
      '--port=7271',
      '--tunnel',
      '--port',
      '7272',
      '--base',
      '/another/',
      '--outDir',
      'local-build',
      '--host',
      '0.0.0.0',
      '--',
      'extra',
    ]);
    expect(config.port).toBe(7272);
    expect(config.entry).toBe('benchmark.html');
    expect(config.args).toEqual([
      'preview',
      '--mode',
      'benchmark',
      '--port=7271',
      '--port',
      '7272',
      '--base',
      '/another/',
      '--outDir',
      'local-build',
      '--host',
      '0.0.0.0',
      '--host',
      '127.0.0.1',
      '--port',
      '7272',
      '--strictPort',
      '--',
      'extra',
    ]);
  });

  it.each(['--port=0', '--port=65536', '--port=abc', '--port'])(
    'rejects unusable custom ports: %s',
    (argument) =>
      expect(() => serverOptions('preview', ['--tunnel', argument])).toThrow(
        /1 to 65535/,
      ),
  );

  it('extracts only a canonical HTTPS Quick Tunnel hostname', () => {
    expect(tunnelUrl(announcement)?.origin).toBe('https://' + hostname);
    for (const candidate of [
      'http://' + hostname,
      'https://' + hostname + '.example.com',
      'https://' + hostname + '@evil.test',
      'https://' + hostname + ':8888',
      'https://' + hostname + '/path',
      'https://' + hostname + '?query',
      'https://nested.' + hostname,
      'https://trycloudflare.com',
    ]) {
      expect(tunnelUrl('| ' + candidate + ' |')).toBeUndefined();
    }
  });
});

class FakeProcess extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode = null;
  signalCode = null;
  kill = vi.fn((signal) => this.finish(null, signal));

  finish(code, signal) {
    this.exitCode = code;
    this.signalCode = signal ?? null;
    this.stdout.end();
    this.stderr.end();
    this.emit('close', code, signal);
  }
}

function fakeServices({
  announce = true,
  connect = true,
  tunnelFirst,
  viteFirst,
} = {}) {
  const cloud = new FakeProcess();
  const vite = new FakeProcess();
  const controller = new AbortController();
  const log = vi.fn((message) => {
    if (message.startsWith('Remote URL:')) controller.abort('SIGINT');
  });
  const release = vi.fn().mockResolvedValue(undefined);
  const spawnProcess = vi.fn((program) => {
    if (program === 'cloudflared') {
      queueMicrotask(() => {
        if (tunnelFirst) tunnelFirst(cloud);
        else if (announce) {
          cloud.stderr.write(announcement.slice(0, 15));
          cloud.stderr.write(announcement.slice(15));
          if (connect)
            cloud.stderr.write(
              'INF Registered tunnel connection connIndex=0\n',
            );
        }
      });
      return cloud;
    }
    if (viteFirst) queueMicrotask(() => viteFirst(vite));
    return vite;
  });
  const fetchPage = vi.fn(async (url) =>
    url.pathname === '/'
      ? new Response(null, {
          status: 302,
          headers: { location: '/configured/' },
        })
      : new Response(null, { headers: { 'content-type': 'text/html' } }),
  );
  return {
    cloud,
    vite,
    release,
    controller,
    dependencies: {
      spawnProcess,
      fetchPage,
      log,
      holdPort: vi.fn().mockResolvedValue(release),
      signal: controller.signal,
      startupTimeoutMs: 200,
    },
  };
}

describe('server lifecycle', () => {
  it('runs only Vite without --tunnel and preserves its exit code', async () => {
    const { dependencies } = fakeServices({
      viteFirst: (vite) => vite.finish(7),
    });
    expect(await runServer(serverOptions('preview', []), dependencies)).toBe(7);
    expect(dependencies.holdPort).not.toHaveBeenCalled();
    expect(dependencies.spawnProcess).toHaveBeenCalledOnce();
    expect(dependencies.fetchPage).not.toHaveBeenCalled();
  });

  it('checks the public hostname locally, waits for registration and stops both on Ctrl+C', async () => {
    const { dependencies, cloud, vite, release } = fakeServices();
    const options = serverOptions('benchmark', ['--port=7290', '--tunnel']);
    expect(await runServer(options, dependencies)).toBe(130);
    expect(dependencies.holdPort).toHaveBeenCalledWith(7290);
    expect(release).toHaveBeenCalledOnce();
    expect(dependencies.spawnProcess.mock.calls[0].slice(0, 2)).toEqual([
      'cloudflared',
      ['tunnel', '--url', 'http://127.0.0.1:7290'],
    ]);
    expect(dependencies.spawnProcess.mock.calls[1][2].env).toHaveProperty(
      '__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS',
      hostname,
    );
    const local = 'http://127.0.0.1:7290/configured/benchmark.html';
    const remote = 'https://' + hostname + '/configured/benchmark.html';
    expect(dependencies.fetchPage.mock.calls.map(([url]) => url.href)).toEqual([
      'http://127.0.0.1:7290/',
      local,
      local,
    ]);
    expect(dependencies.fetchPage.mock.lastCall[1].headers).toEqual({
      host: hostname,
    });
    expect(dependencies.log).toHaveBeenCalledWith('Local URL:  ' + local);
    expect(dependencies.log).toHaveBeenCalledWith(
      'Remote URL: ' + remote + ' (temporary and public)',
    );
    expect(cloud.kill).toHaveBeenCalledWith('SIGINT');
    expect(vite.kill).toHaveBeenCalledWith('SIGINT');
  });

  it('never exposes an already occupied port', async () => {
    const { dependencies } = fakeServices();
    dependencies.holdPort.mockRejectedValue(new Error('Port is in use'));
    await expect(
      runServer(serverOptions('dev', ['--tunnel']), dependencies),
    ).rejects.toThrow('Port is in use');
    expect(dependencies.spawnProcess).not.toHaveBeenCalled();
  });

  it('reports a missing binary and releases the reserved port before returning', async () => {
    const { dependencies, release } = fakeServices({
      tunnelFirst: (cloud) =>
        cloud.emit(
          'error',
          Object.assign(new Error('spawn'), { code: 'ENOENT' }),
        ),
    });
    await expect(
      runServer(serverOptions('dev', ['--tunnel']), dependencies),
    ).rejects.toThrow(/cloudflared was not found on PATH/);
    expect(release).toHaveBeenCalledOnce();
    expect(dependencies.spawnProcess).toHaveBeenCalledOnce();
  });

  it('terminates cloudflared if Vite exits during startup', async () => {
    const { dependencies, cloud } = fakeServices({
      viteFirst: (vite) => vite.finish(1),
    });
    await expect(
      runServer(serverOptions('preview', ['--tunnel']), dependencies),
    ).rejects.toThrow(/Vite stopped while waiting/);
    expect(cloud.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('cleans up a tunnel that never announces a URL', async () => {
    const { dependencies, cloud, release } = fakeServices({ announce: false });
    dependencies.startupTimeoutMs = 10;
    await expect(
      runServer(serverOptions('dev', ['--tunnel']), dependencies),
    ).rejects.toThrow(
      /Timed out while waiting for the Cloudflare Quick Tunnel URL/,
    );
    expect(release).toHaveBeenCalledOnce();
    expect(cloud.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('does not advertise an allocated URL before cloudflared registers the connection', async () => {
    const { dependencies, cloud, vite } = fakeServices({ connect: false });
    dependencies.startupTimeoutMs = 50;
    await expect(
      runServer(serverOptions('dev', ['--tunnel']), dependencies),
    ).rejects.toThrow(/Timed out while waiting for cloudflared to register/);
    expect(dependencies.log.mock.calls.flat().join('\n')).not.toContain(
      'Remote URL:',
    );
    expect(cloud.kill).toHaveBeenCalledWith('SIGTERM');
    expect(vite.kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('stops in-progress startup on SIGTERM', async () => {
    const services = fakeServices({ announce: false });
    const { dependencies, controller, cloud } = services;
    const running = runServer(serverOptions('dev', ['--tunnel']), dependencies);
    await Promise.resolve();
    controller.abort('SIGTERM');
    expect(await running).toBe(143);
    expect(cloud.kill).toHaveBeenCalledWith('SIGTERM');
  });
});
