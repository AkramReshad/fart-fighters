// ===== FART FIGHTERS — online play =====
// Two players meet in a named live room of this artifact (the platform's `room` capability). Everything travels in
// presence, which every signed-in viewer may set: each side publishes its unacknowledged messages plus the highest
// sequence number it has received, which gives an ordered, reliable channel even though presence is coalesced and
// only the latest copy is delivered. ?net=bc swaps the platform room for a BroadcastChannel stand-in (local testing).
(function (FF) {
  'use strict';
  const ALPHA = '0123456789';
  const CODE_LEN = 6;
  const MAX_BYTES = 3500; // presence is capped at 4 KiB of JSON

  // ---------- where rooms come from ----------
  let roomNS; // undefined: still asking, null: none here, object: the platform room
  let roomP = null;
  function platformRoom() {
    if (roomP) return roomP;
    roomP = new Promise(function (res) {
      let n = 0;
      (function look() {
        if (window.claude && typeof window.claude.use === 'function') {
          Promise.resolve().then(function () { return window.claude.use('room'); }).then(function (r) { res(r || null); }, function () { res(null); });
        } else if (++n < 30) setTimeout(look, 100);
        else res(null);
      })();
    });
    roomP.then(function (r) { roomNS = r; });
    return roomP;
  }
  platformRoom();

  // BroadcastChannel stand-in with the same shape as a named room (join, presence, peers, onPeers, leave)
  function bcRooms() {
    const lag = +(new URLSearchParams(location.search).get('lag') || 0);
    const me = Math.random().toString(36).slice(2, 12);
    return { join: function (name) {
      const ch = new BroadcastChannel('ff-room-' + name);
      const mine = {}, others = new Map(), subs = [];
      let left = false, sendT = null;
      function post(m) { if (left) return; if (lag) setTimeout(function () { try { ch.postMessage(m); } catch (e) {} }, lag * (0.7 + Math.random() * 0.6)); else ch.postMessage(m); }
      function snapshot() { return [{ peer: me, by: null, isMe: true, sameTab: true, kind: 'viewer', guest: false, presence: Object.freeze(Object.assign({}, mine)), updatedAt: Date.now() }].concat(Array.from(others.values())); }
      function emitChange(ch2) { const s = snapshot(); ch2.peers = s; for (const f of subs.slice()) f(ch2); }
      function sendNow() { sendT = null; post({ k: 'p', peer: me, p: mine }); }
      ch.onmessage = function (e) {
        const m = e.data; if (!m || m.peer === me || left) return;
        if (m.k === 'bye') { const p = others.get(m.peer); if (p) { others.delete(m.peer); emitChange({ joined: [], left: [p], updated: [] }); } return; }
        if (m.k === 'hello') sendNow();
        if (m.k === 'p' || m.k === 'hello') {
          const old = others.get(m.peer);
          const p = { peer: m.peer, by: null, isMe: false, sameTab: false, kind: 'viewer', guest: false, presence: Object.freeze(Object.assign({}, m.p || {})), updatedAt: Date.now(), seen: Date.now() };
          others.set(m.peer, p);
          emitChange(old ? { joined: [], left: [], updated: [p] } : { joined: [p], left: [], updated: [] });
        }
      };
      const keep = setInterval(function () {
        sendNow();
        const now = Date.now();
        for (const [k, p] of others) if (now - p.seen > 4000) { others.delete(k); emitChange({ joined: [], left: [p], updated: [] }); }
      }, 700);
      post({ k: 'hello', peer: me, p: mine });
      return Promise.resolve({
        name: name,
        presence: function (patch) { for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; } if (!sendT) sendT = setTimeout(sendNow, 33); return Promise.resolve(); },
        peers: snapshot,
        onPeers: function (f) { subs.push(f); setTimeout(function () { f({ peers: snapshot(), joined: snapshot(), left: [], updated: [] }); }, 0); return function () { const i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); }; },
        leave: function () { if (left) return Promise.resolve(); post({ k: 'bye', peer: me }); left = true; clearInterval(keep); setTimeout(function () { ch.close(); }, 50); return Promise.resolve(); }
      });
    } };
  }

  // ---------- one connection: pairing, then an ordered reliable channel over presence ----------
  function session(role, code, handler, opts) {
    const bc = opts && opts.transport === 'bc';
    let nr = null, closed = false, open = false, selfPeer = null, partner = null, unsub = null;
    let out = [], base = 1, recv = 0, flushT = null, missingSince = 0, timer = null, deadline = 0;
    const pre = []; // messages sent before the channel is open
    function fail(msg) { if (closed) return; finish(); handler({ t: 'error', message: msg }); }
    function finish() {
      closed = true; clearInterval(timer); if (flushT) { clearTimeout(flushT); flushT = null; }
      if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
      if (nr) { const r = nr; nr = null; if (out.length) { try { r.presence(packet()); } catch (e) {} } setTimeout(function () { try { r.leave(); } catch (e) {} }, 600); }
    }
    function packet() {
      const m = out.slice(0, 160); let p = { o: base, m: m, a: recv };
      while (m.length > 1 && JSON.stringify(p).length > MAX_BYTES) { m.length = Math.ceil(m.length / 2); p = { o: base, m: m, a: recv }; }
      return p;
    }
    function flush() { flushT = null; if (!nr || closed) return; nr.presence(packet()).catch(function () {}); }
    function dirty() { if (!flushT) flushT = setTimeout(flush, 8); }
    function findSelf(list) { for (const p of list) if (p.sameTab) return p.peer; return null; }
    function usable(p) { return p && !p.sameTab && p.kind !== 'agent' && p.presence && p.presence.ff === 1 && p.presence.code === code; }
    function onPeers(ch) {
      if (closed) return;
      const list = ch.peers || (nr && nr.peers()) || [];
      if (!selfPeer) selfPeer = findSelf(list);
      if (!selfPeer) return;
      if (!open) {
        if (role === 'host') {
          for (const p of list) {
            if (usable(p) && p.presence.role === 'guest' && p.presence.with === selfPeer && (!partner || partner === p.peer)) {
              partner = p.peer; nr.presence({ with: partner }).catch(function () {}); open = true; break;
            }
          }
        } else {
          for (const p of list) {
            if (!usable(p) || p.presence.role !== 'host') continue;
            if (p.presence.with && p.presence.with !== selfPeer) { if (!partner) { fail('THAT ROOM ALREADY HAS TWO PLAYERS.'); return; } continue; }
            if (!partner) { partner = p.peer; nr.presence({ with: partner }).catch(function () {}); deadline = Date.now() + 12000; }
            if (p.peer === partner && p.presence.with === selfPeer) open = true;
            break;
          }
        }
        if (open) { missingSince = 0; for (const d of pre) out.push(d); pre.length = 0; dirty(); handler({ t: 'open' }); }
        else return;
      }
      let pp = null;
      for (const p of list) if (p.peer === partner) pp = p;
      if (!pp) { if (!missingSince) missingSince = Date.now(); return; }
      missingSince = 0;
      const pr = pp.presence || {};
      const a = Math.floor(+pr.a) || 0;
      if (a >= base) { out.splice(0, Math.min(out.length, a - base + 1)); base = a + 1; }
      const o = Math.floor(+pr.o) || 0, m = Array.isArray(pr.m) ? pr.m : null;
      if (m && o > 0) {
        let got = false;
        for (let i = 0; i < m.length; i++) {
          const seq = o + i; if (seq !== recv + 1) continue;
          recv = seq; got = true;
          const d = m[i];
          if (d && typeof d === 'object' && !Array.isArray(d)) { try { handler({ t: 'msg', data: d }); } catch (e) { console.error(e); } }
          if (closed) return;
        }
        if (got) dirty();
      }
    }
    const conn = {
      send: function (d) { if (closed) return; if (!open) { pre.push(d); return; } out.push(d); dirty(); },
      close: function () { if (!closed) finish(); },
      get open() { return open; }
    };
    (bc ? Promise.resolve(bcRooms()) : platformRoom()).then(function (rooms) {
      if (closed) return;
      if (!rooms) { fail('ONLINE PLAY ISN\'T AVAILABLE IN THIS VIEW.'); return; }
      const tries = role === 'host' ? 4 : 1;
      (function attempt(n) {
        if (closed) return;
        if (role === 'host') { code = ''; for (let i = 0; i < CODE_LEN; i++) code += ALPHA[(Math.random() * ALPHA.length) | 0]; }
        rooms.join('ff-v' + FF.sim.VERSION + '-' + code.toLowerCase()).then(function (r) {
          if (closed) { r.leave(); return; }
          nr = r;
          if (role === 'host') {
            // look for a host already using this code before claiming it
            setTimeout(function () {
              if (closed) return;
              const clash = r.peers().some(function (p) { return usable(p) && p.presence.role === 'host'; });
              if (clash && n + 1 < tries) { nr = null; r.leave(); attempt(n + 1); return; }
              r.presence({ ff: 1, role: 'host', code: code }).catch(function () {});
              unsub = r.onPeers(onPeers, function () { fail('LOST THE CONNECTION.'); });
              handler({ t: 'code', code: code });
            }, 1200);
          } else {
            r.presence({ ff: 1, role: 'guest', code: code }).catch(function () {});
            unsub = r.onPeers(onPeers, function () { fail('LOST THE CONNECTION.'); });
            deadline = Date.now() + 15000;
          }
        }, function () { fail('COULDN\'T OPEN AN ONLINE ROOM. TRY AGAIN.'); });
      })(0);
    });
    timer = setInterval(function () {
      if (closed) return;
      if (!open && deadline && Date.now() > deadline) { fail(partner ? 'COULDN\'T CONNECT TO ROOM ' + code + '. TRY AGAIN.' : 'NO ROOM WITH CODE ' + code + '. CHECK THE CODE AND TRY AGAIN.'); return; }
      if (nr && !open && role === 'guest' && !partner) onPeers({ peers: nr.peers() });
      if (open && missingSince && Date.now() - missingSince > 6000) { finish(); handler({ t: 'close' }); }
      if (open && out.length) flush(); // re-send while anything is unacknowledged
    }, 250);
    return conn;
  }

  // ---------- deterministic lockstep: both sides run the same simulation on the same inputs ----------
  function lockstep(o) {
    const conn = o.conn, sim = o.sim, S = o.S, local = o.local, rem = 1 - local;
    const D = Math.max(1, Math.min(20, o.delay | 0 || 3));
    const inp = [new Map(), new Map()];
    for (let f = 0; f < D; f++) { inp[0].set(f, 0); inp[1].set(f, 0); }
    let frame = 0, next = D, top = D - 1, stopped = false;
    const ls = {
      behind: 0, stalled: 0,
      get frame() { return frame; },
      tick: function () {
        if (stopped) return false;
        if (next <= frame + D) { const b = (o.sample() | 0) & 255; inp[local].set(next, b); conn.send({ t: 'i', f: next, b: b }); next++; }
        const a = inp[0].get(frame), c = inp[1].get(frame);
        if (a === undefined || c === undefined) { ls.stalled++; return false; }
        inp[0].delete(frame); inp[1].delete(frame);
        sim.step(S, a, c); frame++; ls.stalled = 0;
        ls.behind = top - (next - 1);
        if (o.onStep) o.onStep(S, false);
        return true;
      },
      onMessage: function (d) {
        if (!d || d.t !== 'i') return false;
        if (stopped) return true;
        const f = Math.floor(+d.f);
        if (!(f >= frame && f < frame + 900) || inp[rem].has(f)) return true;
        inp[rem].set(f, (d.b | 0) & 255);
        if (f > top) top = f;
        return true;
      },
      stop: function () { stopped = true; }
    };
    return ls;
  }

  FF.net = {
    ALPHABET: ALPHA, CODE_LEN: CODE_LEN,
    available: function () { return roomNS !== null; },
    host: function (handler, opts) { return session('host', '', handler, opts); },
    join: function (code, handler, opts) { return session('guest', String(code || '').replace(/[^0-9]/g, '').slice(0, CODE_LEN), handler, opts); },
    lockstep: lockstep,
    suggestDelay: function (rtt) { return Math.max(3, Math.min(12, Math.ceil((rtt / 2 + 25) / (1000 / 60)) + 1)); }
  };
})(window.FF = window.FF || {});
