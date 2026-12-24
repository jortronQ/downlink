import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';

const root = resolve(process.argv[2]);
const mode = process.argv[3];
assert.ok(['timing', 'storage'].includes(mode));
const evidence = join(root, 'evidence');
const state =
  mode === 'storage' ? resolve(process.argv[4]) : join(root, 'timing-state');
const auxRoot = state;
const mirrorCache = join(root, 'registry-fixtures');
const managers = ['npm', 'pnpm'];
const counts = { requests: 0, bytes: 0, misses: 0 };
let allowUpstream = false;

function digest(input) {
  return createHash('sha256').update(input).digest('hex');
}

function command(program, args, cwd = root) {
  return execFileSync(program, args, { cwd, encoding: 'utf8' }).trim();
}

function record(file, item) {
  appendFileSync(join(evidence, file), JSON.stringify(item) + '\n');
}

function clean(path) {
  rmSync(path, { recursive: true, force: true });
}

function worktree(manager) {
  return join(mode === 'timing' ? root : state, manager);
}

function pkgCache(manager) {
  return join(state, manager + '-cache');
}

const mirror = createServer(async (request, response) => {
  counts.requests++;
  try {
    const url = new URL(request.url, 'https://registry.npmjs.org');
    assert.equal(url.origin, 'https://registry.npmjs.org');
    assert.ok(['GET', 'HEAD'].includes(request.method));
    const file = join(mirrorCache, digest(url.href));
    const headerFile = file + '.json';
    if (!existsSync(headerFile)) {
      counts.misses++;
      if (!allowUpstream)
        throw Error('Unseeded registry request: ' + url.pathname);
      const fetched = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!fetched.ok)
        throw Error(
          'Registry response ' + fetched.status + ': ' + url.pathname,
        );
      await pipeline(Readable.fromWeb(fetched.body), createWriteStream(file));
      writeFileSync(
        headerFile,
        JSON.stringify({
          'content-type':
            fetched.headers.get('content-type') ?? 'application/octet-stream',
        }),
      );
    }
    const size = lstatSync(file).size;
    response.writeHead(200, {
      ...JSON.parse(readFileSync(headerFile)),
      'content-length': size,
    });
    if (request.method === 'HEAD') return response.end();
    counts.bytes += size;
    await pipeline(createReadStream(file), response);
  } catch (error) {
    console.error(error.message);
    if (!response.headersSent) response.writeHead(502);
    response.end();
  }
});
await new Promise((resolve, reject) =>
  mirror.once('error', reject).listen(0, '127.0.0.1', resolve),
);
const registry = 'http://127.0.0.1:' + mirror.address().port + '/';
const envFor = (manager) => {
  const aux = join(auxRoot, manager + '-aux');
  return {
    ...process.env,
    CI: 'true',
    npm_config_userconfig: join(evidence, 'blank-user.config'),
    npm_config_globalconfig: join(evidence, 'blank-global.config'),
    npm_config_update_notifier: 'false',
    NODE_AUTH_TOKEN: '',
    NPM_TOKEN: '',
    PNPM_HOME: join(aux, 'pnpm-home'),
    XDG_CONFIG_HOME: join(aux, 'config'),
    XDG_CACHE_HOME: join(aux, 'cache'),
    XDG_DATA_HOME: join(aux, 'data'),
    XDG_STATE_HOME: join(aux, 'state'),
    ONNXRUNTIME_NODE_INSTALL_CUDA: 'skip',
  };
};

function resetCache(manager) {
  clean(pkgCache(manager));
  clean(join(auxRoot, manager + '-aux'));
}

async function install(manager, scenario, round, sample, phase) {
  const cwd = worktree(manager);
  const offline = scenario !== 'cold';
  const normal = scenario === 'normal';
  const args =
    manager === 'npm'
      ? ['ci', '--no-audit', '--no-fund', '--cache', pkgCache(manager)]
      : [
          'install',
          '--frozen-lockfile',
          '--store-dir',
          pkgCache(manager),
          '--reporter=append-only',
        ];
  if (phase !== 'seed' && offline) args.push('--offline');
  if (!normal) args.push('--ignore-scripts');
  args.push('--registry', registry);

  const before = { ...counts };
  let output = '';
  const start = performance.now();
  await new Promise((resolve, reject) => {
    const proc = spawn(manager, args, {
      cwd,
      env: envFor(manager),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [proc.stdout, proc.stderr])
      stream.on('data', (data) => {
        output += data;
      });
    proc.once('error', reject);
    proc.once('close', (code) =>
      code === 0
        ? resolve()
        : reject(Error(manager + ' failed (' + code + ')\n' + output)),
    );
  });
  const milliseconds = performance.now() - start;
  const network = Object.fromEntries(
    Object.entries(counts).map(([key, value]) => [key, value - before[key]]),
  );
  assert.ok(allowUpstream || network.misses === 0, 'Unexpected mirror miss');
  assert.ok(
    phase === 'seed' || !offline || network.requests === 0,
    'Unexpected offline requests',
  );
  const installMethod = output.match(/Packages are (\w+) from/)?.[1];
  record(mode + '.jsonl', {
    manager,
    scenario,
    round,
    sample,
    phase,
    milliseconds,
    network,
    installMethod,
  });
  return output;
}

function fileCounts(paths) {
  const seen = new Set();
  let apparent = 0;
  let allocated = 0;
  let fileEntries = 0;
  let repeatedInodeEntries = 0;
  let links = 0;
  function scan(path) {
    const unit = lstatSync(path);
    if (unit.isDirectory()) {
      for (const name of readdirSync(path)) scan(join(path, name));
      return;
    }
    if (unit.isSymbolicLink()) links++;
    if (unit.isFile()) fileEntries++;
    const key = unit.dev + ':' + unit.ino;
    if (seen.has(key)) {
      repeatedInodeEntries++;
      return;
    }
    seen.add(key);
    apparent += unit.size;
    allocated += unit.blocks * 512;
  }
  for (const path of paths) scan(path);
  return { apparent, allocated, fileEntries, repeatedInodeEntries, links };
}

async function freeBytes() {
  command('/bin/sync', []);
  await wait(500);
  const fs = statfsSync(state, { bigint: true });
  return Number(fs.bfree * fs.bsize);
}

try {
  mkdirSync(evidence, { recursive: true });
  mkdirSync(mirrorCache, { recursive: true });
  writeFileSync(join(evidence, 'blank-user.config'), '');
  writeFileSync(join(evidence, 'blank-global.config'), '');
  if (mode === 'timing') {
    assert.equal(command('node', ['--version']), 'v24.24.0');
    assert.equal(command('npm', ['--version']), '11.21.3');
    assert.equal(command('pnpm', ['--version']), '12.30.1');
    const packageLock = JSON.parse(
      readFileSync(join(root, 'npm/package-lock.json')),
    );
    const pnpmLock = readFileSync(join(root, 'pnpm/pnpm-lock.yaml'), 'utf8');
    const old = new Map(
      Object.entries(packageLock.packages)
        .filter(([path]) => path)
        .map(([path, data]) => [
          path.split('node_modules/').at(-1) + '@' + data.version,
          data.integrity,
        ]),
    );
    const migrated = new Map(
      [
        ...pnpmLock.matchAll(
          /^ {2}['"]?([^\s'"]+@[^\s'"]+)['"]?:\n {4}resolution: \{integrity: ([^}\s]+)\}/gm,
        ),
      ].map(([, name, integrity]) => [name, integrity]),
    );
    assert.equal(
      [...old].filter(([name, integrity]) => migrated.get(name) !== integrity)
        .length,
      0,
    );
    assert.ok(
      [...migrated.keys()]
        .filter((name) => !old.has(name))
        .every((name) => /^(pnpm|@pnpm\/exe\..+)@12\.30\.1$/.test(name)),
    );
    const paths = command('git', ['ls-files', '-z'], worktree('npm'))
      .split('\0')
      .filter(Boolean);
    const changed = paths.filter(
      (path) =>
        !existsSync(join(worktree('pnpm'), path)) ||
        !readFileSync(join(worktree('npm'), path)).equals(
          readFileSync(join(worktree('pnpm'), path)),
        ),
    );
    assert.deepEqual(changed, [
      '.github/workflows/pages.yml',
      '.prettierignore',
      'AGENTS.md',
      'BRAND.md',
      'DEVELOPMENT.md',
      'README.md',
      'package-lock.json',
      'package.json',
      'vite.config.js',
    ]);
    writeFileSync(
      join(evidence, 'inputs.json'),
      JSON.stringify(
        {
          base: command('git', ['rev-parse', 'HEAD'], worktree('npm')),
          versions: old.size,
          managerEntries: migrated.size - old.size,
          changed,
          sha256: Object.fromEntries(
            [
              'npm/package.json',
              'npm/package-lock.json',
              'pnpm/package.json',
              'pnpm/pnpm-lock.yaml',
              'pnpm/pnpm-workspace.yaml',
              'pnpm/vite.config.js',
            ].map((path) => [path, digest(readFileSync(join(root, path)))]),
          ),
        },
        null,
        2,
      ) + '\n',
    );

    allowUpstream = true;
    for (const manager of managers) {
      resetCache(manager);
      clean(join(worktree(manager), 'node_modules'));
      await install(manager, 'cold', 0, 0, 'seed');
    }
    allowUpstream = false;
    console.log(
      'Mirror seeded and locked; 251 dependency versions and integrity hashes match.',
    );
    for (const scenario of ['cold', 'warm', 'repeat', 'normal']) {
      for (let round = 1; round <= 2; round++) {
        const order = round === 1 ? managers : [...managers].reverse();
        for (const manager of order) {
          resetCache(manager);
          clean(join(worktree(manager), 'node_modules'));
          if (scenario !== 'cold')
            await install(manager, scenario, round, 0, 'seed');
        }
        for (let sample = -1; sample <= 10; sample++) {
          for (const manager of order) {
            if (scenario !== 'repeat')
              clean(join(worktree(manager), 'node_modules'));
            if (scenario === 'cold') resetCache(manager);
            await install(
              manager,
              scenario,
              round,
              sample,
              sample < 1 ? 'warm-up' : 'measured',
            );
          }
          if (sample === 5 || sample === 10)
            console.log(scenario, 'batch', round, 'pair', sample, 'of 10');
        }
      }
    }
  } else {
    for (const manager of managers) {
      clean(worktree(manager));
      resetCache(manager);
      mkdirSync(worktree(manager), { recursive: true });
      for (const name of manager === 'npm'
        ? ['package.json', 'package-lock.json']
        : ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
        copyFileSync(join(root, manager, name), join(worktree(manager), name));
      }
      const empty = await freeBytes();
      const output = await install(manager, 'warm', 0, 0, 'seed');
      const seedBoth = await freeBytes();
      const deps = join(worktree(manager), 'node_modules');
      clean(deps);
      const storeOnly = await freeBytes();
      await install(manager, 'warm', 0, 1, 'storage');
      const both = await freeBytes();
      const roots = [deps, pkgCache(manager)];
      const [projectEntries, storeEntries] = roots.map((path) =>
        fileCounts([path]),
      );
      const jointEntries = fileCounts(roots);
      const auxPath = join(auxRoot, manager + '-aux');
      const auxiliaryEntries = existsSync(auxPath)
        ? fileCounts([auxPath])
        : null;
      clean(deps);
      const storeAfter = await freeBytes();
      clean(auxPath);
      const packageCacheAlone = await freeBytes();
      const stats = {
        manager,
        mountFreeBytes: {
          empty,
          seedBoth,
          storeOnly,
          both,
          storeAfter,
          packageCacheAlone,
        },
        volumeSeededBytes: empty - storeOnly,
        physicalPackageCacheBytes: empty - packageCacheAlone,
        physicalAuxiliaryBytes: packageCacheAlone - storeAfter,
        marginalProjectBytes: storeOnly - both,
        marginalProjectBytesOnRemoval: storeAfter - both,
        projectEntries,
        storeEntries,
        jointEntries,
        auxiliaryEntries,
        installMethod: output.match(/Packages are (\w+) from/)?.[1],
      };
      record('storage.jsonl', stats);
      console.log(JSON.stringify(stats));
    }
  }
} finally {
  mirror.close();
}
