import assert from "node:assert/strict";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

function assertWithinRoot(root: string, target: string): void {
  const relative = path.relative(root, target);
  const escapesRoot = path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`);
  assert.ok(!escapesRoot, `project path escapes the workspace root: ${target}`);
}

/** Check lexical containment before any filesystem operation on a target path. */
export function assertPathWithinRoot(rootInput: string, targetInput: string): string {
  const root = realpathSync(rootInput);
  const target = path.resolve(targetInput);
  assertWithinRoot(root, target);
  return target;
}

function inspectDirectory(root: string, directory: string): string {
  const stats = lstatSync(directory);
  assert.ok(!stats.isSymbolicLink(), `refusing symlink or junction in project path: ${directory}`);
  assert.ok(stats.isDirectory(), `project path component is not a directory: ${directory}`);
  const canonical = realpathSync(directory);
  assertWithinRoot(root, canonical);
  return canonical;
}

/** Resolve an existing directory only after checking each path component for links. */
export function verifyDirectoryWithinRoot(rootInput: string, targetInput: string): string {
  const root = realpathSync(rootInput);
  const target = path.resolve(targetInput);
  assertWithinRoot(root, target);

  let current = root;
  for (const segment of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = inspectDirectory(root, path.join(current, segment));
  }
  return current;
}

/** Create a project-local directory one component at a time, rejecting reparse points. */
export function ensureDirectoryWithinRoot(rootInput: string, targetInput: string): string {
  const root = realpathSync(rootInput);
  const target = path.resolve(targetInput);
  assertWithinRoot(root, target);

  const relative = path.relative(root, target);
  if (!relative) return root;

  let current = root;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    assert.notEqual(segment, ".");
    assert.notEqual(segment, "..");
    current = path.join(current, segment);
    try {
      inspectDirectory(root, current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      try {
        mkdirSync(current);
      } catch (mkdirError) {
        if ((mkdirError as NodeJS.ErrnoException).code !== "EEXIST") throw mkdirError;
      }
      inspectDirectory(root, current);
    }
    current = realpathSync(current);
    assertWithinRoot(root, current);
  }
  return current;
}

/** Validate the report destination and create its parent without following links. */
export function ensureFileDestinationWithinRoot(rootInput: string, fileInput: string): string {
  const root = realpathSync(rootInput);
  const file = path.resolve(fileInput);
  assertWithinRoot(root, file);
  ensureDirectoryWithinRoot(root, path.dirname(file));
  try {
    const stats = lstatSync(file);
    assert.ok(!stats.isSymbolicLink(), `refusing symlink report destination: ${file}`);
    assert.ok(stats.isFile(), `report destination is not a regular file: ${file}`);
    assert.equal(stats.nlink, 1, `refusing hard-linked report destination: ${file}`);
    assertWithinRoot(root, realpathSync(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return file;
}
