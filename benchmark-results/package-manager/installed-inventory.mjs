import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
function json(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
const npm = new Set();
for (const path of Object.keys(
  json(join(root, 'npm/package-lock.json')).packages,
).filter(Boolean)) {
  const manifest = join(root, 'npm', path, 'package.json');
  if (!existsSync(manifest)) continue;
  const { name, version } = json(manifest);
  npm.add(name + '@' + version);
}
const pnpm = new Set();
const virtual = join(root, 'pnpm/node_modules/.pnpm');
for (const node of readdirSync(virtual, { withFileTypes: true })) {
  const depRoot = join(virtual, node.name, 'node_modules');
  if (!node.isDirectory() || !existsSync(depRoot)) continue;
  for (const dep of readdirSync(depRoot, { withFileTypes: true })) {
    if (!dep.isDirectory()) continue;
    const absolute = join(depRoot, dep.name);
    const paths = dep.name.startsWith('@')
      ? readdirSync(absolute, { withFileTypes: true })
          .filter((child) => child.isDirectory())
          .map((child) => join(absolute, child.name))
      : [absolute];
    for (const path of paths) {
      const manifest = join(path, 'package.json');
      if (!existsSync(manifest)) continue;
      const { name, version } = json(manifest);
      pnpm.add(name + '@' + version);
    }
  }
}
const npmOnly = [...npm].filter((pkg) => !pnpm.has(pkg));
const pnpmOnly = [...pnpm].filter((pkg) => !npm.has(pkg));
console.log(
  JSON.stringify(
    { npm: npm.size, pnpm: pnpm.size, npmOnly, pnpmOnly },
    null,
    2,
  ),
);
assert.deepEqual(npmOnly, []);
assert.deepEqual(pnpmOnly, []);
