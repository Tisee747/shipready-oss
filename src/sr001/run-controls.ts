import type { ChildProcess } from "node:child_process";

export function withTimeout<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new RangeError("timeoutMs must be a finite positive number"));
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function waitForChildClose(child: ChildProcess, timeoutMs: number, label: string): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;

  let onClose: (() => void) | undefined;
  let onError: ((error: Error) => void) | undefined;
  const closed = new Promise<void>((resolve, reject) => {
    onClose = () => resolve();
    onError = (error) => reject(error);
    child.once("close", onClose);
    child.once("error", onError);
  });
  try {
    await withTimeout(closed, timeoutMs, label);
  } finally {
    if (onClose) child.off("close", onClose);
    if (onError) child.off("error", onError);
  }
}

export async function settlesWithin(operation: Promise<unknown>, timeoutMs: number, label: string): Promise<boolean> {
  try {
    await withTimeout(operation.then(() => undefined, () => undefined), timeoutMs, label);
    return true;
  } catch {
    return false;
  }
}
