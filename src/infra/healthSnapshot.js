import { performance } from "node:perf_hooks";

const MB = 1024 * 1024;

// State at this moment only. It says nothing about uptime or availability between snapshots.
export function getHealthSnapshot({ db = null, client = null } = {}) {
  const memory = process.memoryUsage();
  let databaseMs = null;
  if (db) {
    try {
      const startedAt = performance.now();
      db.prepare("SELECT server_id FROM players LIMIT 1").get();
      databaseMs = Math.round((performance.now() - startedAt) * 100) / 100;
    } catch {
      databaseMs = null;
    }
  }
  const ping = Number(client?.ws?.ping);
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    rssMb: Math.round(memory.rss / MB),
    heapMb: Math.round(memory.heapUsed / MB),
    databaseMs,
    gatewayReady: client?.isReady?.() === true,
    gatewayPingMs: Number.isFinite(ping) && ping >= 0 ? Math.round(ping) : null
  };
}

export function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return [days ? `${days}d` : "", days || hours ? `${hours}h` : "", `${minutes}m`].filter(Boolean).join(" ");
}
