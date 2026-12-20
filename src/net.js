// ===== FART FIGHTERS — online multiplayer: transports (PeerJS / BroadcastChannel) + delay-based lockstep =====
// Exposes FF.net. Classic script, no DOM needed at load time (safe in Node with a fake window).
// Load order: [vendor/peerjs.min.js] -> sim.js -> net.js  (Peer may be missing; then only the 'bc' transport works).
(function (G) {
  const FF = (G.FF = G.FF || {});
  const PREFIX = 'fartfighters-v' + FF.sim.VERSION + '-';
  const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
  const CODE_LEN = 4;
  const JOIN_TIMEOUT = 25000;
  const PING_MS = 1000, SILENCE_MS = 15000; // heartbeat: no data for 15 s after open => 'close'

  const MSG = {
    noRoom: 'No room with that code.',
    badCode: "That doesn't look like a room code. It's 4 letters or numbers.",
    full: 'That room already has two players.',
    network: "Couldn't reach the matchmaking server. Check your internet.",
    server: 'The matchmaking server is having trouble. Try again in a minute.',
    browser: "This browser can't do online play. Try Chrome, Edge or Firefox.",
    lostServer: 'Lost the connection to the matchmaking server. Check your internet.',
    timeout: "Couldn't connect to that room. Check the code and try again.",
    noCodes: "Couldn't make a room code. Try again.",
    needsRelay: 'Direct connection failed. No dedicated relay configured. Try another network.',
    noRoute: 'No WebRTC route available. Try another network or browser, then rejoin.',
    p2p: 'Room found, but the game connection failed. Retry the same code or switch networks.',
    noTransport: "Online play isn't available here.",
  };

  function rnd() {
    try { if (G.crypto && G.crypto.getRandomValues) { const a = new Uint32Array(1); G.crypto.getRandomValues(a); return a[0] / 4294967296; } } catch (e) { /* fall through */ }
    return Math.random();
  }
  function makeCode() { let s = ''; for (let i = 0; i < CODE_LEN; i++) s += ALPHA[Math.floor(rnd() * ALPHA.length)]; return s; }
  function normCode(c) { return String(c == null ? '' : c).trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function validCode(c) { if (c.length !== CODE_LEN) return false; for (let i = 0; i < c.length; i++) if (ALPHA.indexOf(c[i]) < 0) return false; return true; }
  function later(fn, ms) { return setTimeout(fn, ms || 0); }

  function peerAvailable() { return typeof G.Peer === 'function' && typeof G.RTCPeerConnection === 'function'; }
  function bcAvailable() { return typeof G.BroadcastChannel === 'function'; }

  function mergeOpts(opts) { return Object.assign({}, FF.net && FF.net.config || {}, opts || {}); }
  function peerOptions(o) {
    const p = {};
    ['host', 'port', 'path', 'secure', 'config', 'key', 'debug', 'pingInterval'].forEach(function (k) { if (o[k] !== undefined) p[k] = o[k]; });
    return p;
  }

  // ---------- common connection wrapper: event plumbing, close-once, heartbeat ----------
  function makeConn(handler, isHost) {
    const conn = { isHost: isHost, code: null, open: false, closed: false, transport: '' };
    let lastRx = 0, hb = null;
    conn._emit = function (e) { if (conn.closed && e.t !== 'close') return; try { handler && handler(e); } catch (err) { if (G.console) console.error(err); } };
    conn._error = function (message) { if (conn.closed) return; conn._emit({ t: 'error', message: message }); conn.closed = true; if (hb) clearInterval(hb); hb = null; conn._teardown(); };
    conn._opened = function () {
      if (conn.open || conn.closed) return;
      if (conn._onOpen) conn._onOpen();
      conn.open = true; lastRx = Date.now();
      if (conn.transport === 'peerjs') {
        clearTimeout(conn._handshake);
        route(conn, conn._dc.peerConnection);
      }
      hb = setInterval(function () {
        if (conn.closed) return;
        conn._raw({ __ff: 'ping' });
        if (Date.now() - lastRx > SILENCE_MS) conn._lost();
      }, PING_MS);
      conn._emit({ t: 'open' });
    };
    conn._rx = function (d) {
      if (conn.closed) return;
      lastRx = Date.now();
      if (d && typeof d === 'object' && d.__ff) { if (d.__ff === 'bye') conn._lost(); else if (d.__ff === 'full') conn._error(MSG.full); else if (d.__ff === 'hi') conn._opened(); return; }
      conn._emit({ t: 'msg', data: d });
    };
    conn._lost = function () { // remote gone: fire 'close' exactly once
      if (conn.closed) return;
      conn.closed = true; if (hb) clearInterval(hb); hb = null;
      conn._teardown();
      if (conn.open) conn._emit({ t: 'close' }); else handler && handler({ t: 'error', message: MSG.p2p });
    };
    conn.send = function (obj) { if (conn.open && !conn.closed) conn._raw(obj); };
    conn.close = function () { // local close: tell the peer, do not emit to our own handler
      if (conn.closed) return;
      if (conn.open) { try { conn._raw({ __ff: 'bye' }); } catch (e) { /* ignore */ } }
      conn.closed = true; if (hb) clearInterval(hb); hb = null;
      later(function () { conn._teardown(); }, 50);
    };
    conn._raw = function () {}; conn._teardown = function () {};
    return conn;
  }

  // ---------- PeerJS transport ----------
  function peerErrMsg(type, isHost) {
    switch (type) {
      case 'peer-unavailable': return MSG.noRoom;
      case 'network': return MSG.network;
      case 'server-error': case 'socket-error': case 'socket-closed': return MSG.network;
      case 'browser-incompatible': return MSG.browser;
      case 'disconnected': return MSG.lostServer;
      case 'unavailable-id': return isHost ? MSG.noCodes : MSG.server;
      case 'ssl-unavailable': case 'invalid-id': case 'invalid-key': return MSG.server;
      default: return MSG.p2p;
    }
  }

  // Keep custom/self-hosted PeerJS configs intact. When using the public
  // broker, supplement its UDP relay URLs with TURN over TCP.
  function sharedServers() {
    const servers = G.peerjs && G.peerjs.util.defaultConfig.iceServers;
    // PeerJS relay DNS has been intermittent. Include independent STUN
    // discovery, which can help direct connections but cannot relay traffic.
    return [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }].concat((servers || []).map(function (s) {
      const urls = [].concat(s.urls);
      return { ...s, urls: urls.concat(urls.filter(u => /^turn:[^?]+$/.test(u)).map(u => u + '?transport=tcp')) };
    }));
  }
  function post(conn, event, signal) {
    return G.fetch(FF.turnEndpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ event, role: conn.isHost ? 'host' : 'guest' }),
      cache: 'no-store', referrerPolicy: 'no-referrer'
    });
  }
  function report(conn, event) {
    conn.status = event;
    // Never log raw WebRTC errors, addresses, invite codes, or game messages.
    if (G.console && G.console.info) G.console.info('[multiplayer]', conn.isHost ? 'host' : 'guest', event);
    if (FF.turnEndpoint) post(conn, event).catch(() => {});
  }
  async function prepare(conn, o) {
    if (o.config) { conn.dedicated = o.config.iceServers?.some(s => [].concat(s.urls).some(u => /^turns?:/.test(u))); return; }
    conn.dedicated = false;
    let iceServers = sharedServers();
    if (FF.turnEndpoint) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      try {
        const response = await post(conn, 'credentials', ctl.signal);
        if (response.status === 200) {
          const body = await response.json();
          // Exclude port 53, blocked by some browsers. Prefer encrypted 443.
          const extra = body.iceServers.map(s => ({ ...s, urls: [].concat(s.urls)
            .filter(u => /^(stun|turn|turns):[^\s]+$/.test(u) && !/:53(\?|$)/.test(u))
            .sort((a,b) => Number(b.startsWith('turns:') && b.includes(':443')) - Number(a.startsWith('turns:') && a.includes(':443'))) }))
            .filter(s => s.urls.length);
          if (extra.some(s => s.urls.some(u => /^turns?:/.test(u)) && s.username && s.credential)) {
            iceServers = extra;
            conn.dedicated = true;
          }
        }
      } catch { /* a credential outage must not prevent direct or shared TURN play */ }
      finally { clearTimeout(timer); }
    }
    if (iceServers.length) o.config = { iceServers, iceTransportPolicy: o.relayOnly ? 'relay' : 'all' };
  }
  async function route(conn, pc) {
    let result = 'connected';
    try {
      const stats = await pc.getStats();
      let pair;
      stats.forEach(s => {
        if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
        if (!pair && s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s;
      });
      if (pair) {
        const a = stats.get(pair.localCandidateId), b = stats.get(pair.remoteCandidateId);
        if (a && b) result = a.candidateType === 'relay' || b.candidateType === 'relay' ? 'relayed' : 'direct';
      }
    } catch { /* older browsers may not report the selected pair */ }
    if (conn.open && !conn.closed) report(conn, result);
  }

  function wireData(conn, dc, timeout) {
    conn._dc = dc;
    const current = () => !conn.closed && conn._dc === dc;
    const pc = dc.peerConnection;
    let count = 0, complete = false;
    if (pc && pc.addEventListener) {
      pc.addEventListener('icecandidate', e => { if (e.candidate) count++; else complete = true; });
    }
    // A failed or abandoned join must not destroy the host's invitation.
    function fail(reason) {
      if (!current()) return;
      clearTimeout(conn._handshake);
      if (conn.open) { conn._lost(); return; }
      conn._dc = null;
      if (complete && !count) reason = 'no_candidates';
      report(conn, reason);
      if (conn.isHost) {
        try { dc.close(); } catch {}
        conn._emit({ t: 'retry' });
      } else conn._error(reason === 'no_candidates' ? MSG.noRoute : conn.dedicated ? MSG.p2p : MSG.needsRelay);
    }
    conn._failed = fail;
    conn._handshake = setTimeout(() => fail('timeout'), timeout);
    conn._raw = function (obj) { try { if (current() && dc.open) dc.send(obj); } catch {} };
    dc.on('open', function () {
      if (!current()) return;
      if (conn.isHost) { conn._raw({ __ff: 'hi' }); conn._opened(); }
    });
    dc.on('data', function (d) {
      if (!current()) return;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
      if (!conn.open && (!d || conn.isHost || !['hi', 'full'].includes(d.__ff))) return;
      conn._rx(d);
    });
    dc.on('close', () => fail('channel_closed'));
    dc.on('error', () => fail('channel_closed'));
    dc.on('iceStateChanged', s => { if (s === 'failed' || s === 'closed') fail('ice_failed'); });
  }

  function peerHost(handler, o) {
    const conn = makeConn(handler, true); conn.transport = 'peerjs';
    let peer = null, tries = 0, reconnects = 0, timer;
    conn._teardown = function () { clearTimeout(timer); clearTimeout(conn._handshake); try { peer && peer.destroy(); } catch (e) { /* ignore */ } };
    function attempt() {
      if (conn.closed) return;
      tries++;
      const code = tries === 1 && o.code && validCode(normCode(o.code)) ? normCode(o.code) : makeCode(); // opts.code: preferred code
      try { peer = new G.Peer(PREFIX + code, peerOptions(o)); } catch (e) { conn._error(MSG.browser); return; }
      const me = peer;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!conn.closed && !conn.code) { report(conn, 'signaling_failed'); conn._error(MSG.network); } }, JOIN_TIMEOUT);
      me.on('open', function () { if (me !== peer || conn.closed) return; clearTimeout(timer); reconnects = 0; if (conn.code !== code) { conn.code = code; conn._emit({ t: 'code', code: code }); } });
      me.on('connection', function (dc) {
        if (me !== peer || conn.closed || conn._dc) { // only one guest
          dc.on('open', function () { try { dc.send({ __ff: 'full' }); } catch (e) { /* ignore */ } later(function () { try { dc.close(); } catch (e) { /* ignore */ } }, 500); });
          return;
        }
        wireData(conn, dc, o.timeout || JOIN_TIMEOUT);
      });
      me.on('disconnected', function () {
        if (me !== peer || conn.closed || conn.open) return; // after the guest connected the broker is no longer needed
        if (reconnects++ < 3) later(function () { if (!conn.closed && !me.destroyed) { try { me.reconnect(); } catch (e) { /* ignore */ } } }, 1000);
        else conn._error(MSG.lostServer);
      });
      me.on('error', function (err) {
        if (me !== peer || conn.closed) return;
        const type = err && err.type;
        if (type === 'unavailable-id' && tries < 8) { try { me.destroy(); } catch (e) { /* ignore */ } later(attempt, 50); return; }
        if (type === 'peer-unavailable') return; // not relevant for the host
        // Data-channel close/ICE events are scoped to a particular guest.
        // A stale peer-level error must not evict a fresh join.
        if (type === 'webrtc' && !conn.open) return;
        if (conn.open) { if (type !== 'network' && type !== 'server-error' && type !== 'disconnected' && type !== 'socket-error' && type !== 'socket-closed') conn._lost(); return; }
        if (type === 'disconnected' && reconnects < 3) return;
        conn._error(peerErrMsg(type, true));
      });
    }
    prepare(conn, o).then(attempt);
    return conn;
  }

  function peerJoin(code, handler, o) {
    const conn = makeConn(handler, false); conn.transport = 'peerjs'; conn.code = code;
    let peer = null, timer = null;
    conn._teardown = function () { clearTimeout(conn._handshake); if (timer) clearTimeout(timer); try { peer && peer.destroy(); } catch (e) { /* ignore */ } };
    prepare(conn, o).then(function () {
      if (conn.closed) return;
      try { peer = new G.Peer(peerOptions(o)); } catch (e) { conn._error(MSG.browser); return; }
      timer = setTimeout(function () { if (!conn.open) { report(conn, 'signaling_failed'); conn._error(MSG.network); } }, o.timeout || JOIN_TIMEOUT);
      conn._onOpen = function () { if (timer) clearTimeout(timer); timer = null; };
      peer.on('open', function () {
        if (conn.closed) return;
        clearTimeout(timer);
        let dc;
        try { dc = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' }); }
        catch { conn._error(MSG.browser); return; }
        if (!dc) { conn._error(MSG.p2p); return; }
        wireData(conn, dc, o.timeout || JOIN_TIMEOUT);
      });
      peer.on('disconnected', function () { if (!conn.open && !conn.closed) conn._error(MSG.lostServer); });
      peer.on('error', function (err) {
        if (conn.closed) return;
        const type = err && err.type;
        if (conn.open) { if (type === 'webrtc' || type === 'peer-unavailable') conn._lost(); return; }
        if (type === 'webrtc' && conn._dc) { conn._failed('ice_failed'); return; }
        if (type !== 'peer-unavailable') report(conn, 'signaling_failed');
        conn._error(peerErrMsg(type, false));
      });
    });
    return conn;
  }

  // ---------- BroadcastChannel transport (same machine: two tabs / two pages; also testing) ----------
  // Handshake: guest 'hello' (repeated) -> host 'welcome' (or 'full'). opts.lag (ms one-way) / opts.loss (0..1) affect app messages.
  function bcConn(code, handler, o, isHost) {
    const conn = makeConn(handler, isHost); conn.transport = 'bc';
    const id = makeCode() + makeCode() + Date.now().toString(36);
    let ch = null, other = null, timers = [];
    const lag = +o.lag || 0, loss = +o.loss || 0;
    conn._teardown = function () { timers.forEach(clearTimeout); timers.forEach(clearInterval); timers = []; later(function () { try { ch && ch.close(); } catch (e) { /* ignore */ } }, 20); };
    function post(m) { try { if (ch) ch.postMessage(m); } catch (e) { /* ignore */ } }
    conn._raw = function (obj) {
      const isPing = obj && obj.__ff === 'ping';
      if (loss && !isPing && obj && !obj.__ff && Math.random() < loss) return;
      const m = { k: 'm', from: id, to: other, d: obj };
      if (lag) timers.push(setTimeout(function () { post(m); }, lag)); else post(m);
    };
    function open(name) {
      if (!bcAvailable()) { conn._error(MSG.noTransport); return false; }
      ch = new G.BroadcastChannel(PREFIX + 'bc-' + name);
      ch.onmessage = function (ev) {
        const m = ev.data; if (!m || conn.closed) return;
        if (isHost) {
          if (m.k === 'hostcheck' && m.from !== id && conn.code) post({ k: 'taken', to: m.from });
          else if (m.k === 'taken' && m.to === id) { probeFailed = true; }
          else if (m.k === 'hello') {
            if (other === null || other === m.from) { other = m.from; post({ k: 'welcome', to: m.from, from: id }); conn._opened(); }
            else post({ k: 'full', to: m.from });
          } else if (m.k === 'm' && m.from === other && m.to === id) conn._rx(m.d);
        } else {
          if (m.k === 'welcome' && m.to === id) { if (other === null) other = m.from; conn._opened(); }
          else if (m.k === 'full' && m.to === id && !conn.open) conn._error(MSG.full);
          else if (m.k === 'm' && m.from === other && m.to === id) conn._rx(m.d);
        }
      };
      return true;
    }
    let probeFailed = false, tries = 0;
    if (isHost) {
      const attempt = function () {
        if (conn.closed) return;
        if (tries++ > 8) { conn._error(MSG.noCodes); return; }
        const c = o.code ? normCode(o.code) : makeCode(); // opts.code: fixed code (bc only; handy for tests)
        if (ch) { try { ch.close(); } catch (e) { /* ignore */ } }
        probeFailed = false;
        if (!open(c)) return;
        post({ k: 'hostcheck', from: id });
        timers.push(setTimeout(function () {
          if (conn.closed) return;
          if (probeFailed && !o.code) { attempt(); return; }
          if (probeFailed) { conn._error(MSG.noCodes); return; }
          conn.code = c; conn._emit({ t: 'code', code: c });
        }, 120));
      };
      later(attempt);
    } else {
      conn.code = code;
      later(function () {
        if (conn.closed || !open(code)) return;
        const hello = function () { if (!conn.open && !conn.closed) post({ k: 'hello', from: id }); };
        hello();
        const iv = setInterval(hello, 400); timers.push(iv);
        timers.push(setTimeout(function () { clearInterval(iv); if (!conn.open) conn._error(MSG.noRoom); }, o.timeout || (o.bcTimeout || 4000)));
        // bc rooms are local: if no host answers within ~4 s there is no such room.
      });
    }
    return conn;
  }

  // ---------- public transport API ----------
  function host(handler, opts) {
    const o = mergeOpts(opts);
    if (o.transport === 'bc') return bcConn(null, handler, o, true);
    if (!peerAvailable()) { const c = makeConn(handler, true); later(function () { c._error(MSG.browser); }); return c; }
    return peerHost(handler, o);
  }
  function join(code, handler, opts) {
    const o = mergeOpts(opts);
    const c = normCode(code);
    if (!validCode(c)) { const k = makeConn(handler, false); k.code = c; later(function () { k._error(MSG.badCode); }); return k; }
    if (o.transport === 'bc') return bcConn(c, handler, o, false);
    if (!peerAvailable()) { const k = makeConn(handler, false); k.code = c; later(function () { k._error(MSG.browser); }); return k; }
    return peerJoin(c, handler, o);
  }

  // ---------- delay-based lockstep ----------
  // Packet 'i': {t:'i', n:newestLocalFrame, s:firstFrame, v:[bits for s..n], a:ackOfRemote(contiguous), e:epoch, c:[frame,checksum,epoch]|undefined}
  // Packet 'sync' (host -> guest): {t:'sync', f:frame, e:epoch, s:snapshot, steps?:footwork}
  function lockstep(cfg) {
    const sim = cfg.sim, S = cfg.S, conn = cfg.conn;
    const local = cfg.local ? 1 : 0, isHost = cfg.isHost != null ? !!cfg.isHost : local === 0;
    const delay = Math.max(1, cfg.delay == null ? 3 : cfg.delay | 0);
    const HIST = 300, CS_EVERY = 60, RESEND_EVERY = 4, MIN_REDUNDANT = 10, MAX_SEND = 240;
    const sample = cfg.sample || function () { return 0; };
    const onStep = cfg.onStep || function () {};
    const L = new Map(), R = new Map(); // frame -> bits
    const myCs = new Map(), theirCs = new Map(); // frame -> checksum
    for (let f = 0; f < delay; f++) { L.set(f, 0); R.set(f, 0); }
    let localNewest = delay - 1, remoteNewest = delay - 1, remoteHave = delay - 1, remoteAck = delay - 1;
    const clock = cfg.now || function () { return Date.now(); };
    let echoK = null, echoAt = 0;
    let lastCs = null, epoch = 0, remoteEpoch = 0, sinceSend = 0, highWater = 0, syncSentAt = -1, ticks = 0;

    const ls = {
      frame: 0, stalled: 0, behind: 0, stopped: false, maxFrame: Infinity,
      delay: delay, rtt: 0, desyncs: 0, syncs: 0, get epoch() { return epoch; }, get remoteFrame() { return remoteNewest - delay; },
    };

    function send(p) { try { conn.send(p); } catch (e) { /* ignore */ } }
    function packet() {
      let s = Math.min(localNewest - MIN_REDUNDANT + 1, remoteAck + 1);
      s = Math.max(0, s, localNewest - MAX_SEND + 1);
      const v = [];
      for (let f = s; f <= localNewest; f++) v.push(L.has(f) ? L.get(f) : 0);
      const p = { t: 'i', n: localNewest, s: s, v: v, a: remoteHave, e: epoch, k: clock() };
      if (echoK !== null) { p.ka = echoK; p.kd = clock() - echoAt; }
      if (lastCs) p.c = lastCs;
      send(p); sinceSend = 0;
    }
    function compare(f) {
      if (!myCs.has(f) || !theirCs.has(f)) return;
      const a = myCs.get(f), b = theirCs.get(f);
      theirCs.delete(f);
      if (a === b) return;
      ls.desyncs++;
      if (isHost) sendSync(true);
    }
    function sendSync(bump) {
      if (bump) epoch++;
      theirCs.clear();
      syncSentAt = ticks; ls.syncs++;
      send({ t: 'sync', f: ls.frame, e: epoch, s: sim.snapshot(S), steps: cfg.footwork?.() });
    }
    function applySync(m) {
      if (isHost || !(m.e > epoch) || !m.s) return;
      const snap = typeof structuredClone === 'function' ? structuredClone(m.s) : JSON.parse(JSON.stringify(m.s));
      Object.keys(S).forEach(function (k) { if (!(k in snap)) delete S[k]; });
      Object.keys(snap).forEach(function (k) { S[k] = snap[k]; });
      S.ev = [];
      epoch = m.e; ls.syncs++;
      lastCs = null; theirCs.clear();
      myCs.forEach(function (_, f) { if (f > m.f) myCs.delete(f); });
      ls.frame = m.f;
      // the host already simulated < f with our real inputs; fill any gap up to f+delay-1 with zeros (never overwrite recorded inputs)
      for (let f = localNewest + 1; f < m.f + delay; f++) L.set(f, 0);
      if (localNewest < m.f + delay - 1) localNewest = m.f + delay - 1;
      if (cfg.onSync) cfg.onSync(S, Array.isArray(m.steps) ? m.steps : undefined);
      packet();
    }

    function prune(old) {
      L.forEach(function (_, f) { if (f < old) L.delete(f); });
      R.forEach(function (_, f) { if (f < old) R.delete(f); });
      myCs.forEach(function (_, f) { if (f < old) myCs.delete(f); });
      theirCs.forEach(function (_, f) { if (f < old) theirCs.delete(f); });
    }
    ls.onMessage = function (d) {
      if (!d || (d.t !== 'i' && d.t !== 'sync')) return false;
      if (ls.stopped) return true;
      if (d.t === 'sync') { applySync(d); return true; }
      const s = d.s | 0, v = d.v || [];
      for (let k = 0; k < v.length; k++) { const f = s + k; if (f > ls.frame - HIST && !R.has(f)) R.set(f, v[k] | 0); }
      if (d.n > remoteNewest) remoteNewest = d.n;
      if (typeof d.k === 'number') { echoK = d.k; echoAt = clock(); }
      if (typeof d.ka === 'number') { const r = clock() - d.ka - (d.kd || 0); if (r >= 0) ls.rtt = ls.rtt ? ls.rtt * 0.9 + r * 0.1 : r; }
      while (R.has(remoteHave + 1)) remoteHave++;
      if (d.a > remoteAck) remoteAck = d.a;
      if (isHost && typeof d.e === 'number' && d.e > remoteEpoch) remoteEpoch = d.e;
      if (d.c && (d.c[2] | 0) === epoch && !theirCs.has(d.c[0])) {
        // host: compare guest checksums of the current epoch; guest: just counts mismatches (host decides)
        theirCs.set(d.c[0], d.c[1]); compare(d.c[0]);
      }
      ls.behind = Math.max(0, remoteNewest - delay - ls.frame);
      return true;
    };

    ls.tick = function () {
      if (ls.stopped) return false;
      ticks++;
      let sent = false;
      const want = ls.frame + delay;
      if (localNewest < want) {
        for (let f = localNewest + 1; f < want; f++) if (!L.has(f)) L.set(f, 0); // only after a sync jump
        if (!L.has(want)) L.set(want, sample() | 0);
        localNewest = want;
        packet(); sent = true;
      }
      // host: guest hasn't acknowledged the latest sync (lost?) -> send a fresh one
      if (isHost && remoteEpoch < epoch && ticks - syncSentAt > 45) sendSync(false);
      const f = ls.frame;
      if (f < ls.maxFrame && L.has(f) && R.has(f)) {
        const b = L.get(f), r = R.get(f);
        if (local === 0) sim.step(S, b, r); else sim.step(S, r, b);
        ls.frame = f + 1;
        const silent = ls.frame <= highWater;
        if (ls.frame > highWater) highWater = ls.frame;
        if (ls.frame % CS_EVERY === 0) {
          const c = sim.checksum(S);
          myCs.set(ls.frame, c); lastCs = [ls.frame, c, epoch];
        }
        // prune
        if (ls.frame % 30 === 0) prune(ls.frame - HIST);
        ls.stalled = 0;
        ls.behind = Math.max(0, remoteNewest - delay - ls.frame);
        onStep(S, silent);
        // A mismatch can send this frame immediately. Sample the fighter
        // first so any accompanying step belongs to the corrected frame.
        if (ls.frame % CS_EVERY === 0) compare(ls.frame);
        return true;
      }
      ls.stalled++;
      if (!sent && ls.stalled % RESEND_EVERY === 0) packet();
      return false;
    };
    ls.stop = function () { ls.stopped = true; };
    return ls;
  }

  FF.net = Object.assign(FF.net || {}, {
    PREFIX: PREFIX, ALPHABET: ALPHA, MSG: MSG,
    available: function (transport) { return transport === 'bc' ? bcAvailable() : peerAvailable(); },
    host: host, join: join, lockstep: lockstep,
    normCode: normCode, validCode: validCode,
    // input delay (frames) that keeps a steady 60 fps for a measured round-trip time in ms
    suggestDelay: function (rttMs) { return Math.max(2, Math.min(15, Math.ceil((rttMs || 0) / 2 / (1000 / 60)) + 2)); },
  });
  if (!('config' in FF.net)) FF.net.config = null;
})(typeof window !== 'undefined' ? window : globalThis);
