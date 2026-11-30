// Browser test: two pages, same context, BroadcastChannel transport. Run: node test/net/bc.test.js
'use strict';
const assert = require('assert');
const { chromium } = require('playwright');
const serve = require('./serve');

(async function () {
  const { srv, url } = await serve();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const a = await ctx.newPage(), b = await ctx.newPage();
    for (const p of [a, b]) { p.on('pageerror', e => console.error('pageerror', e)); await p.goto(url + '/test/net/harness.html'); }
    // bad code + missing room errors
    assert.strictEqual(await b.evaluate(() => H.connect('join', 'xy', { transport: 'bc' })), "error:That doesn't look like a room code. It's 4 letters or numbers.");
    assert.strictEqual(await b.evaluate(() => H.connect('join', 'ZZZZ', { transport: 'bc', timeout: 1500 })), 'error:No room with that code.');
    const hostP = a.evaluate(() => H.connect('host', null, { transport: 'bc', lag: 30, loss: 0.05 }));
    await a.waitForFunction(() => H.code);
    const code = await a.evaluate(() => H.code);
    assert(/^[A-Z2-9]{4}$/.test(code), 'code ' + code);
    const joined = await b.evaluate(c => H.connect('join', '  ' + c.toLowerCase() + ' ', { transport: 'bc', lag: 30, loss: 0.05 }), code);
    assert.strictEqual(joined, 'open'); assert.strictEqual(await hostP, 'open');
    // a third page is rejected
    const c3 = await ctx.newPage(); await c3.goto(url + '/test/net/harness.html');
    assert.strictEqual(await c3.evaluate(c => H.connect('join', c, { transport: 'bc' }), code), 'error:That room already has two players.');
    // app messages pass through untouched (loss only applies with opts.loss, so send without loss here: use a burst)
    await a.evaluate(() => { for (let i = 0; i < 20; i++) H.conn.send({ t: 'pick', ch: 3, i: i }); });
    await b.waitForFunction(() => H.msgs.some(m => m.t === 'pick'));
    const FR = 600;
    const [ra, rb] = await Promise.all([a.evaluate(f => H.play(f, 11), FR), b.evaluate(f => H.play(f, 99), FR)]);
    console.log('host', ra, 'guest', rb);
    assert.strictEqual(ra.frame, FR); assert.strictEqual(rb.frame, FR);
    const ca = await a.evaluate(() => H.cs), cb = await b.evaluate(() => H.cs);
    let n = 0; for (let f = 1; f <= FR; f++) { assert.strictEqual(ca[f], cb[f], 'checksum frame ' + f); n++; }
    assert.strictEqual(ra.wins, rb.wins); assert.strictEqual(ra.phase, rb.phase);
    // close -> other side gets 'close' once
    await a.evaluate(() => H.conn.close());
    await b.waitForFunction(() => H.events.includes('close'));
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual((await b.evaluate(() => H.events)).filter(e => e === 'close').length, 1);
    console.log('ok  bc transport: ' + n + ' frames, checksums identical; code=' + code);
  } finally { await browser.close(); srv.close(); }
})().catch(e => { console.error(e); process.exit(1); });
