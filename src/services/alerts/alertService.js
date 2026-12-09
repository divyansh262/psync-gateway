// Alert service: thin wrapper around the alert repo with metric updates.
import { metrics } from "../../metrics/registry.js";

export function createAlertService({ alertRepo }) {
  async function refreshGauge() {
    const rows = await alertRepo.countOpen();
    const bySev = Object.fromEntries(rows.map((r) => [r.severity, r.n]));
    for (const sev of ["info", "warning", "critical"]) {
      metrics.alertsOpen.set({ severity: sev }, bySev[sev] || 0);
    }
  }
  return {
    open: async (a) => {
      const row = await alertRepo.open(a);
      await refreshGauge();
      return row;
    },
    resolve: async (type, deviceId) => {
      await alertRepo.resolve(type, deviceId);
      await refreshGauge();
    },
    list: (opts) => alertRepo.list(opts),
    refreshGauge,
  };
}
