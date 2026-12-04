import assert from "node:assert/strict";
import { existsSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { withTimeout } from "../src/sr001/run-controls.js";
import { ensureDirectoryWithinRoot } from "../src/sr001/workspace-paths.js";

test("missing output directories are created inside the project root and escapes are rejected", () => {
  const root = realpathSync(process.cwd());
  const testRoot = path.join(root, ".tmp", "sr001-workspace-" + process.pid + "-" + Date.now());
  const target = path.join(testRoot, "artifacts", "sr-001");

  try {
    assert.equal(existsSync(target), false);
    const created = ensureDirectoryWithinRoot(root, target);
    assert.equal(path.resolve(created), path.resolve(target));
    assert.equal(statSync(target).isDirectory(), true);
    assert.throws(
      () => ensureDirectoryWithinRoot(root, path.join(root, "..", "sr001-outside")),
      /escapes the workspace root/,
    );
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("workspace path creation refuses symlink and junction components", (t) => {
  const root = realpathSync(process.cwd());
  const linkPath = path.join(root, ".tmp", "sr001-link-" + process.pid + "-" + Date.now());
  try {
    symlinkSync(root, linkPath, "junction");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "UNKNOWN")) {
      t.skip("The current Windows account cannot create a project-local junction.");
      return;
    }
    throw error;
  }

  try {
    assert.throws(
      () => ensureDirectoryWithinRoot(root, path.join(linkPath, "generated")),
      /symlink or junction/,
    );
  } finally {
    unlinkSync(linkPath);
  }
});

test("engine timeouts reject a stalled operation and clear their timer", async () => {
  await assert.rejects(
    withTimeout(new Promise<never>(() => undefined), 20, "unit test operation"),
    /unit test operation timed out after 20 ms/,
  );
  assert.equal(await withTimeout(Promise.resolve("done"), 100, "unit test operation"), "done");
});
