export type NotificationBox = Readonly<{ left: number; right: number; top: number; bottom: number }>;

// Form submits can use any button variant, including the QC footer's secondary style.
const actionSelector = [
  'button[type="submit"]:enabled', 'input[type="submit"]:enabled', 'form button:not([type]):enabled',
  'button.dx-button--primary:enabled', '.mobile-actions button:enabled',
  '.responsibility-actions button:enabled', '.process-worker-actions button:enabled',
  '.qc11-work button.qc11-transition:enabled',
  '.qc-visit .qc-visit-end > summary', '.qc-visit .qc-visit-actions', '.qc-visit .qc-visit-pair button:enabled', '.cr-review .cr-action', '.mobile-primary-navigation',
].join(', ');

export function notificationActions(notice: HTMLElement): HTMLElement[] {
  return Array.from(notice.ownerDocument.querySelectorAll<HTMLElement>(actionSelector))
    .filter(action => !notice.contains(action));
}

// Only lift a notification when it overlaps a visible business action.
// Work from the default corner position, so repeated measurements never drift.
export function notificationActionLift(base: NotificationBox, actions: readonly NotificationBox[]): number {
  let lift = 0;
  for (const action of [...actions].sort((a, b) => b.top - a.top)) {
    if (base.left >= action.right || base.right <= action.left) continue;
    if (base.top - lift >= action.bottom || base.bottom - lift <= action.top) continue;
    lift = Math.min(Math.max(0, base.top - 72), base.bottom - action.top + 8);
  }
  return Math.max(0, lift);
}
