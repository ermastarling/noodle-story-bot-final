// Public, unauthenticated counts for the website widget. Requests only ever read the snapshot, so they
// never reach the database or Discord.
export const PUBLIC_STATS_PATH = "/public/noodle-stats";
const ALLOWED_ORIGIN = "https://noodlestory.lol";
const CACHE_SECONDS = 60;

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

export function createPublicStats({ env = process.env, now = Date.now } = {}) {
  const enabled = String(env.NOODLE_PUBLIC_STATS_ENABLED ?? "1").trim() !== "0";
  let snapshot = null;

  return {
    // Keeps the previous snapshot when a count is unknown: the site shows its age instead of a wrong number.
    update({ servers, shops, members }) {
      if (![servers, shops, members].every(isCount)) return false;
      snapshot = JSON.stringify({ servers, shops, members, updated_at: new Date(now()).toISOString() });
      return true;
    },

    // Returns false when the request is for another route, or this one is switched off.
    handle(req, res, urlPath) {
      if (!enabled || urlPath !== PUBLIC_STATS_PATH) return false;
      const headers = {
        "content-type": "application/json",
        "access-control-allow-origin": ALLOWED_ORIGIN,
        "x-content-type-options": "nosniff"
      };
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { ...headers, allow: "GET, HEAD" });
        res.end(JSON.stringify({ error: "method not allowed" }));
      } else if (!snapshot) {
        res.writeHead(503, { ...headers, "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "stats unavailable" }));
      } else {
        res.writeHead(200, { ...headers, "cache-control": `public, max-age=${CACHE_SECONDS}` });
        res.end(req.method === "HEAD" ? undefined : snapshot);
      }
      return true;
    }
  };
}
