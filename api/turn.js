// Vercel Node function. Only temporary ICE credentials cross the server boundary.
const attempts = new Map();
function limited(ip) {
  const now = Date.now();
  // Best effort per warm instance. Use a Vercel Firewall rule for a global limit.
  if (attempts.size >= 4096) {
    for (const [key, item] of attempts) if (item.until <= now) attempts.delete(key);
    if (attempts.size >= 4096 && !attempts.has(ip)) return true;
  }
  let entry = attempts.get(ip);
  if (!entry || entry.until <= now) {
    entry = { count: 0, until: now + 60000 };
    attempts.set(ip, entry);
  }
  return ++entry.count > 24;
}

module.exports = async function turn(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (!req.headers.host || req.headers.origin !== 'https://' + req.headers.host ||
      req.headers['content-type'] !== 'application/json') return res.status(403).end();
  if (limited(req.headers['x-real-ip'] || 'unknown')) return res.status(429).end();
  const { event, role } = req.body || {};
  if (!['host', 'guest'].includes(role)) return res.status(400).end();
  if (['direct', 'relayed', 'connected', 'no_candidates', 'ice_failed', 'timeout', 'signaling_failed', 'channel_closed'].includes(event)) {
    console.info('multiplayer', role, event);
    return res.status(204).end();
  }
  if (event !== 'credentials') return res.status(400).end();
  const { TURN_KEY_ID: key, TURN_KEY_API_TOKEN: token } = process.env;
  if (!key || !token) {
    console.info('multiplayer', role, 'shared_turn');
    return res.status(204).end();
  }
  try {
    const response = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(key) + '/credentials/generate-ice-servers', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 3600 }), signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) throw new Error();
    const { iceServers } = await response.json();
    if (!Array.isArray(iceServers) || !iceServers.length) throw new Error();
    console.info('multiplayer', role, 'turn_issued');
    return res.status(200).json({ iceServers });
  } catch {
    console.warn('multiplayer', role, 'turn_unavailable');
    return res.status(502).end();
  }
};
