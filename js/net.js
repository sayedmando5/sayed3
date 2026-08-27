// اتصال ندّ لندّ — يشتغل على Vercel من غير سيرفر
const PREFIX = 'swy-v3-';
const OLD_PREFIX = 'swy-v2-';

function code4() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function errType(err) {
  return String((err && (err.type || err.message)) || '');
}

function createNet(handlers) {
  const h = handlers || {};
  const net = {
    peer: null,
    conn: null,
    code: null,
    isHost: false,
    ready: false,
    _queue: [],
    _gen: 0,
    _dead: false,
    _send(msg) {
      if (net.conn && net.conn.open) {
        try { net.conn.send(msg); return; } catch {}
      }
      net._queue.push(msg);
    },
    send(type, data) { net._send({ type, data }); },
    destroy() {
      net._dead = true;
      net._gen += 1;
      net.ready = false;
      net._queue = [];
      const conn = net.conn;
      const peer = net.peer;
      net.conn = null;
      net.peer = null;
      try { conn && conn.close(); } catch {}
      try { peer && peer.destroy(); } catch {}
    },
  };

  function flush() {
    if (!net.conn || !net.conn.open) return;
    while (net._queue.length) {
      try { net.conn.send(net._queue.shift()); } catch { break; }
    }
  }

  function wire(conn) {
    if (net.conn && net.conn !== conn) {
      try { net.conn.close(); } catch {}
    }
    net.conn = conn;
    const opened = () => {
      if (net.conn !== conn) return;
      net.ready = true;
      flush();
      if (h.onLink) h.onLink();
      if (net.isHost && h.onJoin) h.onJoin();
    };
    if (conn.open) opened();
    else conn.on('open', opened);
    conn.on('data', (msg) => {
      if (!msg || !msg.type) return;
      if (h.onMsg) h.onMsg(msg.type, msg.data);
    });
    conn.on('close', () => {
      if (net.conn !== conn) return;
      net.ready = false;
      if (h.onClose) h.onClose();
    });
    conn.on('error', () => {
      if (net.conn !== conn) return;
      if (h.onError) h.onError('الاتصال وقع، جرّبوا كود غرفة جديد');
    });
  }

  function makePeer(id) {
    const opts = {
      debug: 0,
      secure: true,
      host: '0.peerjs.com',
      port: 443,
      path: '/',
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'stun:stun.cloudflare.com:3478' },
        ],
      },
    };
    return id ? new window.Peer(id, opts) : new window.Peer(opts);
  }

  function waitOpen(peer, gen, ms) {
    return new Promise((resolve, reject) => {
      if (peer.open) return resolve();
      const t = setTimeout(() => reject(new Error('السيرفر ما ردّش. حدّث الصفحة وجرّب تاني')), ms);
      const ok = () => { clearTimeout(t); resolve(); };
      const fail = (err) => {
        const typ = errType(err);
        if (typ.includes('disconnected') || typ.includes('network') || typ.includes('socket-closed')) {
          try { peer.reconnect(); } catch {}
          return;
        }
        if (typ.includes('unavailable-id') || typ.includes('taken') || typ.includes('invalid-id')) {
          clearTimeout(t);
          reject(err);
        }
      };
      peer.on('open', ok);
      peer.on('error', fail);
      peer.on('disconnected', () => {
        if (net._dead || net._gen !== gen) return;
        try { peer.reconnect(); } catch {}
      });
    });
  }

  net.host = async () => {
    net.destroy();
    await sleep(400);
    net._dead = false;
    net.isHost = true;
    let last = null;
    for (let i = 0; i < 6; i++) {
      const gen = net._gen;
      const code = code4();
      const peer = makePeer(PREFIX + code);
      net.peer = peer;
      try {
        await waitOpen(peer, gen, 10000);
        if (net._gen !== gen) throw new Error('اتلغى');
        net.code = code;
        peer.on('connection', (conn) => wire(conn));
        return code;
      } catch (err) {
        last = err;
        try { peer.destroy(); } catch {}
        if (net.peer === peer) net.peer = null;
        await sleep(250);
      }
    }
    throw last || new Error('ما قدرناش نفتح غرفة');
  };

  net.join = async (code) => {
    net.destroy();
    await sleep(400);
    net._dead = false;
    net.isHost = false;
    net.code = String(code || '').replace(/\D/g, '').slice(0, 4);
    if (net.code.length < 4) throw new Error('الكود ناقص');

    let last = null;
    for (let i = 0; i < 3; i++) {
      const gen = net._gen;
      const joinId = PREFIX + 'j' + net.code + '-' + Math.random().toString(36).slice(2, 8);
      const peer = makePeer(joinId);
      net.peer = peer;
      try {
        await waitOpen(peer, gen, 10000);
        if (net._gen !== gen) throw new Error('اتلغى');
        const conn = peer.connect(PREFIX + net.code, { reliable: true });
        if (!conn) throw new Error('ما قدرناش نتصل');
        await new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('الغرفة مش مفتوحة. سيد يعمل غرفة جديدة ويبعت الكود الجديد')), 9000);
          const done = (fn) => (v) => { clearTimeout(t); fn(v); };
          if (conn.open) return done(resolve)();
          conn.on('open', () => done(resolve)());
          conn.on('error', (e) => {
            const typ = errType(e);
            if (typ.includes('peer-unavailable')) done(reject)(new Error('الغرفة مش مفتوحة. سيد يعمل غرفة جديدة ويبعت الكود الجديد'));
            else done(reject)(e);
          });
          peer.on('error', (e) => {
            const typ = errType(e);
            if (typ.includes('peer-unavailable')) done(reject)(new Error('الغرفة مش مفتوحة. سيد يعمل غرفة جديدة ويبعت الكود الجديد'));
          });
        });
        if (net._gen !== gen) throw new Error('اتلغى');
        wire(conn);
        return net.code;
      } catch (err) {
        last = err;
        try { peer.destroy(); } catch {}
        if (net.peer === peer) net.peer = null;
        const typ = errType(err);
        if ((typ.includes('مش مفتوحة') || typ.includes('peer-unavailable')) && i >= 1) break;
        await sleep(400);
      }
    }
    throw last || new Error('ما لقيناش الغرفة');
  };

  return net;
}
