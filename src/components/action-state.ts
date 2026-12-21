export type ActionOutcome = { ok: true } | { ok: false; error: unknown };

/** Track user actions independently of settings that may stay unchanged. */
export function createActionTracker(): { begin(): () => boolean; invalidate(): void } {
  let current: symbol | undefined;
  return {
    begin() {
      const action = Symbol();
      current = action;
      return () => current === action;
    },
    invalidate() {
      current = undefined;
    },
  };
}

/** Ignore late feedback after a newer action, reset, or table change. */
export async function observeCurrentAction(
  action: () => Promise<void>,
  isCurrent: () => boolean,
): Promise<ActionOutcome | null> {
  let outcome: ActionOutcome;
  try {
    await action();
    outcome = { ok: true };
  } catch (error) {
    outcome = { ok: false, error };
  }
  return isCurrent() ? outcome : null;
}
