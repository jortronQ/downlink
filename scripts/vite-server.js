import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const vite = fileURLToPath(
  new URL('../node_modules/vite/bin/vite.js', import.meta.url),
);
const loopback = '127.0.0.1';
const commands = {
  dev: { args: [], port: 5173, entry: '' },
  preview: { args: ['preview'], port: 4173, entry: '' },
  benchmark: {
    args: ['preview', '--mode', 'benchmark'],
    port: 4174,
    entry: 'benchmark.html',
  },
};

export function serverOptions(command, argv) {
  const config = commands[command];
  const separator = argv.indexOf('--');
  const flags = separator === -1 ? argv : argv.slice(0, separator);
  const remaining = separator === -1 ? [] : argv.slice(separator);
  const args = flags.filter((arg) => arg !== '--tunnel');
  const tunnel =
    flags.includes('--tunnel') &&
    !args.some((arg) => ['--help', '-h', '--version', '-v'].includes(arg));
  if (!tunnel) return { args: [...config.args, ...args, ...remaining], tunnel };

  let port = config.port;
  for (const [index, arg] of args.entries()) {
    if (arg !== '--port' && !arg.startsWith('--port=')) continue;
    const value =
      arg === '--port' ? args[index + 1] : arg.slice('--port='.length);
    if (
      !/^\d+$/.test(value ?? '') ||
      Number(value) < 1 ||
      Number(value) > 65535
    ) {
      throw new Error(
        'Use --port with a number from 1 to 65535 when tunnelling.',
      );
    }
    port = Number(value);
  }

  // Vite 7 uses the last occurrence of repeated options. Enforce the tunnel
  // binding even when forwarded arguments specify a different host.
  return {
    args: [
      ...config.args,
      ...args,
      '--host',
      loopback,
      '--port',
      String(port),
      '--strictPort',
      ...remaining,
    ],
    tunnel,
    port,
    entry: config.entry,
    origin: new URL('http://' + loopback + ':' + port),
  };
}

export function tunnelUrl(line) {
  const candidates = line.match(/https:\/\/[^\s"'<>|]+/g) ?? [];
  for (const candidate of candidates) {
    if (
      /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com\/?$/.test(
        candidate,
      )
    ) {
      return new URL(candidate);
    }
  }
  return undefined;
}

function tunnelEnvironment(hostname) {
  const env = {
    ...process.env,
    __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: hostname,
  };
  // Cloudflare terminates TLS. The built-in LAN HTTPS settings are for
  // direct access and would skip Vite's HTTP host validation in tunnel mode.
  delete env.DOWNLINK_BENCHMARK_TLS_KEY;
  delete env.DOWNLINK_BENCHMARK_TLS_CERT;
  return env;
}

function reservePort(port) {
  // Do not point a public tunnel at a port already serving another program.
  const reservation = createServer((socket) => socket.destroy());
  return new Promise((resolve, reject) => {
    reservation.once('error', (error) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(
              'Port ' +
                port +
                ' is in use. Stop that server or choose another with --port.',
            )
          : error,
      );
    });
    reservation.listen(port, loopback, () => {
      resolve(() => new Promise((closed) => reservation.close(closed)));
    });
  });
}

function startProcess(spawnProcess, command, args, options) {
  const child = spawnProcess(command, args, options);
  const done = new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  return { child, done };
}

async function stopProcesses(processes, signal) {
  const stop = ({ child }, killSignal) => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill(killSignal);
  };
  for (const proc of processes) stop(proc, signal);
  const timer = setTimeout(() => {
    for (const proc of processes) stop(proc, 'SIGKILL');
  }, 2000);
  try {
    await Promise.all(processes.map(({ done }) => done));
  } finally {
    clearTimeout(timer);
  }
}

function waitForAbort(signal) {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(signal.reason);
    else
      signal.addEventListener('abort', () => resolve(signal.reason), {
        once: true,
      });
  });
}

function watchTunnel(child, logTail) {
  const announced = Promise.withResolvers();
  const connected = Promise.withResolvers();
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      const url = tunnelUrl(line);
      if (url) announced.resolve(url);
      else {
        logTail.push(line.slice(0, 500));
        if (logTail.length > 8) logTail.shift();
      }
      if (/\bRegistered tunnel connection\b/.test(line)) connected.resolve();
    });
  }
  return { announced: announced.promise, connected: connected.promise };
}

function localBase(response, origin) {
  if (response.ok || response.status === 404) return '/';
  const location = response.headers.get('location');
  if (response.status !== 302 || !location) return undefined;
  const target = new URL(location, origin);
  if (target.origin === origin.origin && !target.search && !target.hash) {
    return target.pathname;
  }
  return undefined;
}

function headPage(url, { headers, signal }) {
  // Use node:http so the probe sends an explicit Host header unchanged.
  return new Promise((resolve, reject) => {
    const probe = request(
      url,
      { method: 'HEAD', headers, signal },
      (response) => {
        response.resume();
        resolve(
          new Response(null, {
            status: response.statusCode,
            headers: response.headers,
          }),
        );
      },
    );
    probe.on('error', reject);
    probe.end();
  });
}

async function waitForPage(fetchPage, url, inspect, signal, observe, hostname) {
  while (!signal.aborted) {
    try {
      const response = await fetchPage(url, {
        method: 'HEAD',
        headers: hostname ? { host: hostname } : undefined,
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      });
      const result = inspect(response);
      if (result) return result;
      observe('HTTP ' + response.status);
    } catch (error) {
      observe(error.cause?.code ?? error.message);
    }
    await delay(200, undefined, { signal });
  }
  signal.throwIfAborted();
}

export async function runServer(
  options,
  {
    signal,
    spawnProcess = spawn,
    holdPort = reservePort,
    fetchPage = headPage,
    log = console.log,
    startupTimeoutMs = 45_000,
  } = {},
) {
  const processes = [];
  const stopped = new AbortController();
  const active = stopped.signal;
  let releasePort;
  let timer;
  let stage = 'reserving the loopback port';
  let lastResponse;
  const observe = (detail) => (lastResponse = detail);
  const cloudLogs = [];
  const interrupt = () => stopped.abort(signal.reason);
  if (signal?.aborted) interrupt();
  else signal?.addEventListener('abort', interrupt, { once: true });
  const stop = waitForAbort(active);

  async function untilStopped(task) {
    return Promise.race([
      task,
      stop.then((reason) => {
        throw reason;
      }),
    ]);
  }

  function start(executable, args, childOptions, name) {
    const proc = startProcess(spawnProcess, executable, args, childOptions);
    processes.push(proc);
    if (options.tunnel) {
      proc.done.then(({ error, code, signal: childSignal }) => {
        if (active.aborted) return;
        if (name === 'Vite' && code === 0 && stage === 'serving Downlink') {
          stopped.abort(null);
          return;
        }
        if (name === 'cloudflared' && error?.code === 'ENOENT') {
          stopped.abort(
            new Error(
              'cloudflared was not found on PATH. Install it yourself or rerun without --tunnel.',
            ),
          );
          return;
        }
        const detail = error?.message ?? (childSignal || 'exit ' + code);
        const tail =
          name === 'cloudflared' && cloudLogs.length
            ? '\n' + cloudLogs.join('\n')
            : '';
        let hint = '';
        if (name === 'Vite')
          hint = ' Check Vite’s output, build directory and port.';
        else if (cloudLogs.some((line) => line.includes('status 429'))) {
          hint =
            ' Cloudflare rate-limited provisioning. Wait and try again, or use the local preview.';
        }
        stopped.abort(
          new Error(
            name +
              ' stopped while ' +
              stage +
              ' (' +
              detail +
              ').' +
              hint +
              tail,
          ),
        );
      });
    }
    return proc;
  }

  try {
    active.throwIfAborted();
    if (!options.tunnel) {
      const { done } = start(
        process.execPath,
        [vite, ...options.args],
        { stdio: 'inherit' },
        'Vite',
      );
      const result = await untilStopped(done);
      if (result.error) throw result.error;
      return result.code ?? signalExitCode(result.signal);
    }

    timer = setTimeout(() => {
      stopped.abort(
        new Error(
          'Timed out while ' +
            stage +
            '. Check cloudflared connectivity and Vite’s build, port and HTTP settings.' +
            (lastResponse ? ' Last probe: ' + lastResponse + '.' : '') +
            (cloudLogs.length ? '\n' + cloudLogs.join('\n') : ''),
        ),
      );
    }, startupTimeoutMs);
    releasePort = await holdPort(options.port);
    active.throwIfAborted();

    stage = 'waiting for the Cloudflare Quick Tunnel URL';
    log(
      'Starting Cloudflare Quick Tunnel… Anyone with its temporary URL can access this server.',
    );
    const tunnel = start(
      'cloudflared',
      ['tunnel', '--url', options.origin.origin],
      { stdio: ['ignore', 'pipe', 'pipe'] },
      'cloudflared',
    );
    const { announced, connected } = watchTunnel(tunnel.child, cloudLogs);
    const remoteOrigin = await untilStopped(announced);

    stage = 'waiting for Vite on port ' + options.port;
    await releasePort();
    releasePort = undefined;
    active.throwIfAborted();
    start(
      process.execPath,
      [vite, ...options.args],
      { stdio: 'inherit', env: tunnelEnvironment(remoteOrigin.hostname) },
      'Vite',
    );

    // Ask Vite for its actual base redirect rather than guessing a base from
    // the CLI/config. This also works with quiet Vite logging.
    const base = await untilStopped(
      waitForPage(
        fetchPage,
        options.origin,
        (response) => localBase(response, options.origin),
        active,
        observe,
      ),
    );
    const path = base + options.entry;
    const local = new URL(options.origin);
    const remote = new URL(remoteOrigin);
    local.pathname = path;
    remote.pathname = path;
    const isHtml = (response) =>
      response.ok &&
      response.headers.get('content-type')?.includes('text/html');
    stage = 'waiting for Vite to serve ' + local.pathname;
    await untilStopped(waitForPage(fetchPage, local, isHtml, active, observe));
    stage = 'checking Vite accepts the Quick Tunnel hostname';
    await untilStopped(
      waitForPage(
        fetchPage,
        local,
        isHtml,
        active,
        observe,
        remoteOrigin.hostname,
      ),
    );
    // Confirm cloudflared registered with the edge without requiring the Mac
    // to resolve the temporary public hostname from its own network.
    lastResponse = undefined;
    stage = 'waiting for cloudflared to register a tunnel connection';
    await untilStopped(connected);
    clearTimeout(timer);
    stage = 'serving Downlink';
    log('Local URL:  ' + local.href);
    log('Remote URL: ' + remote.href + ' (temporary and public)');
    const reason = await stop;
    if (reason === null) return 0;
    throw reason;
  } catch (error) {
    if (signal?.aborted) return signalExitCode(signal.reason);
    throw active.reason ?? error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', interrupt);
    stopped.abort();
    await releasePort?.();
    await stopProcesses(processes, signal?.aborted ? signal.reason : 'SIGTERM');
  }
}

function signalExitCode(signal) {
  return signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const controller = new AbortController();
  const interrupt = () => controller.abort('SIGINT');
  const terminate = () => controller.abort('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    process.exitCode = await runServer(serverOptions(command, args), {
      signal: controller.signal,
    });
  } catch (error) {
    console.error('Downlink: ' + error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
