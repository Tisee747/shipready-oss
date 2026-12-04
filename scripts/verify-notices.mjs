import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const root = realpathSync(process.cwd());
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const notices = readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');

const entries = Object.entries(lock.packages ?? {}).filter(([key]) => Boolean(key));
const prodCounts = new Map();
const devCounts = new Map();
const globalCounts = new Map();

let prodTotal = 0;
let devOnlyTotal = 0;
let devOptionalTotal = 0;
let optProdTotal = 0;

for (const [key, pkg] of entries) {
  const license = String(pkg.license ?? 'UNKNOWN');
  globalCounts.set(license, (globalCounts.get(license) ?? 0) + 1);
  if (pkg.devOptional || (pkg.dev && pkg.optional)) {
    devOptionalTotal += 1;
    devCounts.set(license, (devCounts.get(license) ?? 0) + 1);
  } else if (pkg.dev) {
    devOnlyTotal += 1;
    devCounts.set(license, (devCounts.get(license) ?? 0) + 1);
  } else {
    if (pkg.optional) optProdTotal += 1;
    prodTotal += 1;
    prodCounts.set(license, (prodCounts.get(license) ?? 0) + 1);
    assert.notEqual(license, 'FSL-1.1-Apache-2.0', `Production dependency ${key} must not carry FSL-1.1-Apache-2.0`);
    assert.notEqual(license, 'UNKNOWN', `Production dependency ${key} must have a declared license`);
  }
}

const devSubtotal = devOnlyTotal + devOptionalTotal;
assert.equal(entries.length, 159, `Expected 159 lockfile entries, got ${entries.length}`);
assert.equal(prodTotal, 3, `Expected 3 production entries, got ${prodTotal}`);
assert.equal(optProdTotal, 0, `Expected 0 production optional entries, got ${optProdTotal}`);
assert.equal(devOnlyTotal, 117, `Expected 117 dev entries, got ${devOnlyTotal}`);
assert.equal(devOptionalTotal, 39, `Expected 39 devOptional entries, got ${devOptionalTotal}`);
assert.equal(devSubtotal, 156, `Expected 156 dev/devOptional entries, got ${devSubtotal}`);

const expectedSnippets = [
  `**${entries.length}** total resolved entries: **${prodTotal}** production entries and **${devSubtotal}** development/development-optional entries`,
  `Core production license subtotal (**${prodTotal}**): \`Apache-2.0\` (**${prodCounts.get('Apache-2.0') ?? 0}**), \`MPL-2.0\` (**${prodCounts.get('MPL-2.0') ?? 0}**)`,
  `**${devSubtotal}** \`dev\`/\`devOptional\` entries in \`package-lock.json\` (**${devOnlyTotal}** \`dev\` + **${devOptionalTotal}** \`devOptional\``,
  `\`MIT\`: **${devCounts.get('MIT') ?? 0}**`,
  `\`Apache-2.0\`: **${devCounts.get('Apache-2.0') ?? 0}**`,
  `\`BlueOak-1.0.0\`: **${devCounts.get('BlueOak-1.0.0') ?? 0}**`,
  `\`BSD-3-Clause\`: **${devCounts.get('BSD-3-Clause') ?? 0}**`,
  `\`ISC\`: **${devCounts.get('ISC') ?? 0}**`,
  `\`BSD-2-Clause\`: **${devCounts.get('BSD-2-Clause') ?? 0}**`,
  `\`0BSD\`: **${devCounts.get('0BSD') ?? 0}**`,
  `\`(MIT OR CC0-1.0)\`: **${devCounts.get('(MIT OR CC0-1.0)') ?? 0}**`,
  `\`FSL-1.1-Apache-2.0\`: **${devCounts.get('FSL-1.1-Apache-2.0') ?? 0}**`,
  `Global lockfile totals (all ${entries.length} resolved entries)`,
  `\`Apache-2.0\`: **${globalCounts.get('Apache-2.0') ?? 0}**`,
  `Total = **${entries.length}**`,
];

for (const snippet of expectedSnippets) {
  assert.ok(notices.includes(snippet), `THIRD_PARTY_NOTICES.md is missing reconciled snippet: ${snippet}`);
}

process.stdout.write(JSON.stringify({
  status: 'PASS',
  total: entries.length,
  prod: prodTotal,
  dev: devOnlyTotal,
  devOptional: devOptionalTotal,
  globalLicenses: Object.fromEntries([...globalCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
}) + '\n');
