// No external providers required. Exercise the actual credential handler,
// client setup, and a stale join followed by another guest on the same code.
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const handler = require('../../api/turn');
const tick = () => new Promise(resolve => setImmediate(resolve));
const origin = 'https://example.vercel.app';
const servers = [{ urls: ['stun:stun.example:53','stun:stun.example:3478'] },
  { urls: ['turn:turn.example:3478?transport=tcp','turns:turn.example:443?transport=tcp'], username:'temporary',credential:'temporary' }];
async function invoke(event, from = origin) {
  const req = { method: 'POST', headers: { host: 'example.vercel.app', origin: from, 'content-type': 'application/json' }, body: { role:'host', event } };
  const res = { setHeader() {}, status(n) { this.code = n; return this; }, end() {}, json(data) { this.data = data; } };
  await handler(req, res);
  return res;
}
(async () => {
  delete process.env.TURN_KEY_ID;
  assert.equal((await invoke('credentials')).code,204);
  assert.equal((await invoke('credentials','https://wrong.example')).code,403);
  assert.equal((await invoke('arbitrary')).code,400);
  process.env.TURN_KEY_ID = 'test-id';
  process.env.TURN_KEY_API_TOKEN = 'fake-secret';
  global.fetch = async (url, opts) => {
    assert.equal(opts.headers.Authorization,'Bearer fake-secret');
    assert.equal(JSON.parse(opts.body).ttl,3600);
    return {ok:true,json:async()=>({iceServers:servers})};
  };
  const result = await invoke('credentials');
  assert.equal(result.code,200);
  assert(!JSON.stringify(result.data).includes('fake-secret'));
  global.fetch = async () => { throw new Error(); };
  assert.equal((await invoke('credentials')).code,502);
  let peer, peerId, options;
  global.Peer = class extends EventEmitter {
    constructor(id,opts) { super(); peer = this; peerId = id; options = opts; }
    destroy() {}
  };
  global.RTCPeerConnection = class {};
  global.peerjs = {util:{defaultConfig:{iceServers:[{urls:'turn:shared.example:3478'}]}}};
  require('../../src/sim');
  require('../../src/net');
  FF.turnEndpoint = '/api/turn';
  global.fetch = async () => ({status:200,json:async()=>result.data});
  const events = [];
  const host = FF.net.host(e=>events.push(e.t), { relayOnly:true });
  await tick();
  assert.match(peerId, /^fartfighters-v10-[A-Z2-9]{4}$/);
  assert.equal(options.config.iceTransportPolicy,'relay');
  assert.equal(options.config.iceServers[1].urls[0],'turns:turn.example:443?transport=tcp');
  assert(!JSON.stringify(options).includes(':53'));
  peer.emit('open');
  const first = new EventEmitter(), next = new EventEmitter();
  first.close = () => first.emit('close');
  peer.emit('connection',first);
  first.emit('iceStateChanged','failed');
  assert(!host.closed);
  peer.emit('connection',next);
  first.emit('close');
  next.open = true;
  next.send = m => assert.equal(m.__ff,'hi');
  next.emit('open');
  assert.deepEqual(events,['code','retry','open']);
  host.close();
  global.fetch = async () => { throw new Error('offline'); };
  const fallback = FF.net.host(()=>{});
  await tick();
  assert(options.config.iceServers.some(s=>s.urls.includes('turn:shared.example:3478?transport=tcp')));
  assert(!fallback.dedicated);
  fallback.close();
  console.log('TURN endpoint, fallback, and room retry passed');
})().catch(e=>{console.error(e);process.exit(1)});
