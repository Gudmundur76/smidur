import { refundOrphanedVisualCharges } from "./db";
import { visualAssetIdFor } from "./visualKit";

/** How often each instance looks for interrupted (charged but never delivered) Visual Kit images. */
const SWEEP_EVERY_MS = 5 * 60_000;
const FIRST_SWEEP_MS = 60_000;

export async function sweepOrphanedVisualCharges(now?: Date) {
  return refundOrphanedVisualCharges({ assetIdFor: visualAssetIdFor, now });
}

/** Starts the background refund sweep; timers are unref'd so they never keep the process alive. */
export function startVisualChargeRecovery() {
  const run = () => {
    sweepOrphanedVisualCharges()
      .then(result => {
        if (result.refunded > 0) console.info(`[VisualKit] Refunded ${result.refunded} interrupted image charge(s).`);
      })
      .catch(error => console.warn("[VisualKit] Orphan sweep failed:", error instanceof Error ? error.message : "unknown"));
  };
  setTimeout(run, FIRST_SWEEP_MS).unref();
  setInterval(run, SWEEP_EVERY_MS).unref();
}
