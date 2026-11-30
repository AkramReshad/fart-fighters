// Real PeerJS/WebRTC path against a local PeerServer. Run: node test/net/peerjs.test.js
// (needs `npm install` in test/net for the `peer` package)
'use strict';
const assert = require('assert');
const { chromium } = require('playwright');
const { PeerServer } = require('peer');
const serve = require('./serve');

(async function () {
  const { srv, url } = await serve();
  const ps = await new Promise(res => { PeerServer({ port: 0, host: '127.0.0.1', path: '/ff' }, server => res(server)); });
  const psPort = ps.address().port;
  assert(psPort, 'peer server port');
  const browser = await chromium.launch({ args: process.env.NOFLAGS ? [] : ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  try {
    const opts = { host: '127.0.0.1', port: psPort, path: '/ff', secure: false };
    if (!process.env.NOFLAGS) opts.config = { iceServers: [] };
    const pages = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext(); const p = await ctx.newPage();
      p.on('pageerror', e => console.error('pageerror', e));
      p.on('console', m => { if (m.type() === 'error') console.log('[page ' + i + ']', m.text()); });
      await p.goto(url + '/test/net/harness.html');
      await p.evaluate(o => { FF.net.config = o; }, opts); // global override path
      pages.push(p);
    }
    const [a, b, c] = pages;
    assert.strictEqual(await a.evaluate(() => FF.net.available()), true);
    assert.strictEqual(await b.evaluate(() => H.connect('join', 'ZZZZ')), 'error:No room with that code.');
    const hostP = a.evaluate(() => H.connect('host'));
    await a.waitForFunction(() => H.code, null, { timeout: 10000 });
    const code = await a.evaluate(() => H.code);
    const t0 = Date.now();
    const joined = await b.evaluate(c => H.connect('join', c.toLowerCase()), code);
    console.log('join result', joined, 'in', Date.now() - t0, 'ms; host events', await a.evaluate(() => H.events), 'guest events', await b.evaluate(() => H.events));
    assert.strictEqual(joined, 'open'); assert.strictEqual(await hostP, 'open');
    assert.strictEqual(await c.evaluate(c => H.connect('join', c), code), 'error:That room already has two players.');
    // id already taken -> host silently retries with a new code
    await c.evaluate(c => { H.code = null; H.events = []; H.connect('host', null, { code: c }); }, code);
    await c.waitForFunction(() => H.code, null, { timeout: 10000 });
    const code2 = await c.evaluate(() => H.code);
    assert(code2 !== code && /^[A-Z2-9]{4}$/.test(code2), 'retried code ' + code2);
    await c.evaluate(() => H.conn.close());
    await a.evaluate(() => H.conn.send({ t: 'pick', ch: 2 }));
    await b.evaluate(() => H.conn.send({ t: 'pick', ch: 5, nested: { a: [1, 2] } }));
    await a.waitForFunction(() => H.msgs.length); await b.waitForFunction(() => H.msgs.length);
    assert.deepStrictEqual(await a.evaluate(() => H.msgs[0]), { t: 'pick', ch: 5, nested: { a: [1, 2] } });
    const FR = 400;
    const [ra, rb] = await Promise.all([a.evaluate(f => H.play(f, 5), FR), b.evaluate(f => H.play(f, 6), FR)]);
    console.log('host', ra, 'guest', rb);
    const ca = await a.evaluate(() => H.cs), cb = await b.evaluate(() => H.cs);
    for (let f = 1; f <= FR; f++) assert.strictEqual(ca[f], cb[f], 'checksum frame ' + f);
    await b.evaluate(() => H.conn.close());
    await a.waitForFunction(() => H.events.includes('close'), null, { timeout: 10000 });
    console.log('ok  real PeerJS/WebRTC via local PeerServer: ' + FR + ' lockstep frames, checksums identical; code=' + code);
  } finally { await browser.close(); srv.close(); try { ps.close(); } catch (e) {} }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
