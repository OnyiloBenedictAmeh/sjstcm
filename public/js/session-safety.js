export function sessionCountdown(expiresAt, now = Date.now(), warningWindowMs = 120000) {
  const expiry = Number(expiresAt);
  if (!Number.isFinite(expiry)) return { known: false, expired: false, warning: false, remainingMs: null, label: "" };
  const remainingMs = Math.max(0, expiry - now);
  const seconds = Math.ceil(remainingMs / 1000);
  return {
    known: true,
    expired: remainingMs === 0,
    warning: remainingMs > 0 && remainingMs <= warningWindowMs,
    remainingMs,
    label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
  };
}

export function sameDraft(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function shouldWarnBeforeNavigation(saved, current) {
  return !sameDraft(saved, current);
}

export function shouldPreserveScoreEntryOn401(hasOpenRoster) {
  return Boolean(hasOpenRoster);
}

export function createSingleFlight() {
  let pending = null;
  return task => {
    if (pending) return pending;
    pending = Promise.resolve().then(task).finally(() => { pending = null; });
    return pending;
  };
}
