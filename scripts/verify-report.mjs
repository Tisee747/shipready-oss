import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { realpathSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launchBrowser, closeBrowser } from '../dist/src/mvp/browser.js';
import { ensureDirectoryWithinRoot } from '../dist/src/sr001/workspace-paths.js';

const require = createRequire(import.meta.url);
const axe = require('axe-core');
const root = realpathSync(process.cwd());
const output = ensureDirectoryWithinRoot(root, path.join(root, 'artifacts/qa'));
const session = await launchBrowser();
try {
  const context = await session.browser.newContext({ acceptDownloads: false });
  await context.route('**/*', route => route.request().url().startsWith('file:') ? route.continue() : route.abort());
  const page = await context.newPage();
  for (const name of ['healthy', 'broken']) {
    const directory = path.join(root, 'artifacts/demo', name);
    const report = JSON.parse(readFileSync(path.join(directory, 'report.json'), 'utf8'));
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(pathToFileURL(path.join(directory, 'report.html')).href);
      assert.ok((await page.locator('header').innerText()).includes(`Gate: ${report.gate.status}`));
      assert.equal(await page.locator('article.check').count(), report.checks.length);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.equal(await page.locator('script').count(), 0);
      await page.evaluate(axe.source);
      const a11y = await page.evaluate(async () => {
        const result = await globalThis.axe.run(document, { resultTypes: ['violations'] });
        return result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      });
      assert.deepEqual(a11y, [], `axe violations in ${name} report at ${width}px`);
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`) });
    }
  }
  process.stdout.write('Report QA PASS: matching checks/gates, no horizontal overflow at 1280px/390px, 0 scripts, 0 axe violations.\n');
} finally { assert.equal(await closeBrowser(session.server), true); }
