/* =====================================================================
 * network.js  -  MQTT over secure WebSocket transport with broker fallback
 *
 * Topics (all under a unique random prefix so we never collide with other apps):
 *   zq7k3x/snake4/<ROOM>/state          host  -> everybody   (game state, lobby, events)
 *   zq7k3x/snake4/<ROOM>/in/<playerId>  guest -> host        (inputs, join, keepalive)
 *   zq7k3x/snake4/<ROOM>/presence       retained, host-owned (room info, dup detection)
 *
 * Last Will:
 *   host  -> retained presence {c:0}   (room closed)
 *   guest -> ["b"] on its own in/<id>  (host sees "bye" and removes the snake)
 * ===================================================================== */
(function (global) {
  'use strict';

  var APP_PREFIX = 'zq7k3x/snake4';

  // Public brokers, tried in this order. All players of one room must end up on the
  // same broker: the host uses the first one that works, guests scan the list until
  // they find the room.
  var BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081',
    'wss://mqtt.eclipseprojects.io:443/mqtt'
  ];
  var CONNECT_TIMEOUT = 6000;     // per broker, ms

  var MQTT_CDNS = [
    'https://cdn.jsdelivr.net/npm/mqtt@4.3.7/dist/mqtt.min.js',
    'https://unpkg.com/mqtt@4.3.7/dist/mqtt.min.js'
  ];

  function noop() {}

  function host(url) { return url.replace(/^wss?:\/\//, '').replace(/[:\/].*$/, ''); }

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('cannot load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // index.html already loads MQTT.js from jsDelivr; if that failed, try the other CDN.
  function ensureMqtt() {
    if (global.mqtt) return Promise.resolve();
    var p = Promise.reject(new Error('start'));
    MQTT_CDNS.forEach(function (u) {
      p = p.catch(function () { if (global.mqtt) return; return loadScript(u); });
    });
    return p.then(function () { if (!global.mqtt) throw new Error('mqtt missing'); });
  }

  function randomId() {
    var s = '';
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (var i = 0; i < 8; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
  }
  function randomCode() { return String(1000 + Math.floor(Math.random() * 9000)); }

  // Connect to a single broker; resolves with the connected client or rejects.
  function tryConnect(url, clientId, will, timeout) {
    return new Promise(function (resolve, reject) {
      var client = null, done = false;
      var timer = setTimeout(function () { fail(new Error('timeout')); }, timeout);
      function fail(err) {
        if (done) return;
        done = true; clearTimeout(timer);
        try { if (client) client.end(true); } catch (e) {}
        reject(err);
      }
      try {
        client = global.mqtt.connect(url, {
          clientId: clientId,
          clean: true,
          keepalive: 20,
          connectTimeout: timeout,
          reconnectPeriod: 0,         // we handle fallback ourselves
          protocolVersion: 4,
          will: will || undefined
        });
      } catch (e) { return fail(e); }
      client.once('connect', function () {
        if (done) { try { client.end(true); } catch (e) {} return; }
        done = true; clearTimeout(timer); resolve(client);
      });
      client.once('error', fail);
      client.once('close', function () { fail(new Error('closed')); });
    });
  }

  /* ---------------------------------------------------------------- Net */
  function Net(opts) {
    opts = opts || {};
    this.onStatus = opts.onStatus || noop;    // ({state, url, host, index, total})
    this.onMessage = opts.onMessage || noop;  // (kind, data, pid, retained)
    this.onClose = opts.onClose || noop;      // unexpected disconnect
    this.client = null;
    this.room = null;
    this.brokerIndex = -1;
    this.closing = false;
    this._presenceWaiter = null;
  }

  Net.randomId = randomId;
  Net.randomCode = randomCode;
  Net.BROKERS = BROKERS;

  Net.prototype.topic = function (suffix) { return APP_PREFIX + '/' + this.room + '/' + suffix; };

  Net.prototype._order = function (startIdx) {
    var o = [], i;
    if (startIdx >= 0) o.push(startIdx);
    for (i = 0; i < BROKERS.length; i++) if (i !== startIdx) o.push(i);
    return o;
  };

  Net.prototype._status = function (state, idx) {
    this.onStatus({ state: state, index: idx, total: BROKERS.length, url: BROKERS[idx], host: idx >= 0 ? host(BROKERS[idx]) : '' });
  };

  // Connect to the first broker that answers. Returns the broker index.
  Net.prototype._connectAny = async function (clientId, will, startIdx) {
    await ensureMqtt();
    var order = this._order(startIdx);
    for (var k = 0; k < order.length; k++) {
      var i = order[k];
      this._status('connecting', i);
      try {
        var c = await tryConnect(BROKERS[i], clientId, will, CONNECT_TIMEOUT);
        this.client = c; this.brokerIndex = i;
        this._attach(c);
        this._status('connected', i);
        return i;
      } catch (e) {
        this._status('failed', i);
      }
    }
    var err = new Error('NO_BROKER'); err.code = 'conn'; throw err;
  };

  Net.prototype._attach = function (c) {
    var self = this;
    c.on('message', function (topic, payload, packet) {
      var pre = APP_PREFIX + '/' + self.room + '/';
      if (topic.indexOf(pre) !== 0) return;
      var rest = topic.slice(pre.length), data = null, pid = null, kind;
      var txt = '';
      try { txt = new TextDecoder().decode(payload); } catch (e) { txt = String(payload); }
      if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
      if (rest === 'state') kind = 'state';
      else if (rest === 'presence') {
        kind = 'presence';
        if (!data) data = { c: 0 };        // cleared retained message == room gone
        if (self._presenceWaiter) { var w = self._presenceWaiter; self._presenceWaiter = null; w(data); }
      } else if (rest.indexOf('in/') === 0) { kind = 'in'; pid = rest.slice(3); }
      else return;
      if (data === null) return;
      self.onMessage(kind, data, pid, !!(packet && packet.retain));
    });
    c.on('close', function () { if (!self.closing && c === self.client) { self._status('closed', self.brokerIndex); self.onClose(); } });
    c.on('error', noop);
  };

  /* Host: connect (with a Last Will on the presence topic) for a candidate room code. */
  Net.prototype.connectHost = async function (room, pid) {
    this.room = room; this.closing = false;
    var will = { topic: this.topic('presence'), payload: JSON.stringify({ c: 0, h: pid }), qos: 0, retain: true };
    await this._connectAny('h-' + pid + '-' + randomId(), will, this.brokerIndex);
  };

  /* Guest: scan brokers until one has the room.  Resolves with the presence object. */
  Net.prototype.connectGuest = async function (room, pid) {
    await ensureMqtt();
    this.room = room; this.closing = false;
    var will = { topic: this.topic('in/' + pid), payload: JSON.stringify(['b']), qos: 0, retain: false };
    var sawBroker = false;
    for (var i = 0; i < BROKERS.length; i++) {
      this._status('searching', i);
      var c;
      try { c = await tryConnect(BROKERS[i], 'g-' + pid + '-' + randomId(), will, CONNECT_TIMEOUT); }
      catch (e) { this._status('failed', i); continue; }
      sawBroker = true;
      this.client = c; this.brokerIndex = i; this._attach(c);
      var p = await this.probePresence(1500);
      if (p && p.c === 1) { this._status('connected', i); return p; }
      this.closing = true;
      try { c.end(true); } catch (e) {}
      this.client = null; this.closing = false;
    }
    var err = new Error(sawBroker ? 'NO_ROOM' : 'NO_BROKER');
    err.code = sawBroker ? 'noroom' : 'conn';
    throw err;
  };

  /* Subscribe to presence and wait up to `wait` ms for the (retained) message. */
  Net.prototype.probePresence = function (wait) {
    var self = this;
    return new Promise(function (resolve) {
      var got = false;
      self._presenceWaiter = function (d) { if (!got) { got = true; resolve(d); } };
      self.client.subscribe(self.topic('presence'), { qos: 0 }, function (err) {
        if (err && !got) { got = true; resolve(null); }
      });
      setTimeout(function () { if (!got) { got = true; self._presenceWaiter = null; resolve(null); } }, wait);
    });
  };

  Net.prototype.sub = function (suffix) {
    var self = this;
    return new Promise(function (resolve, reject) {
      self.client.subscribe(self.topic(suffix), { qos: 0 }, function (err) { err ? reject(err) : resolve(); });
    });
  };

  Net.prototype.send = function (suffix, data, retain) {
    if (!this.client || this.closing) return;
    try {
      this.client.publish(this.topic(suffix), JSON.stringify(data), { qos: 0, retain: !!retain });
    } catch (e) {}
  };

  Net.prototype.close = function () {
    var c = this.client;
    this.closing = true; this.client = null;
    if (!c) return;
    // small delay so a final "bye"/"host left" publish can leave the socket;
    // end(false) sends a clean DISCONNECT so the Last Will is NOT triggered.
    setTimeout(function () { try { c.end(false); } catch (e) {} }, 250);
  };

  global.SnakeNet = { Net: Net, BROKERS: BROKERS, randomId: randomId, randomCode: randomCode };
})(window);
