/* global THREE, LEVELS, WORLDS */

const CELL = 1.2;
const GRAVITY = 20;
const JUMP = 7.1;
const SPEED = 5.2;
const RADIUS = 0.32;

function colOf(ch) {
  const map = {
    '#': 0x6b5344, '=': 0x8d6e4a, '2': 0x7d8b5a, '.': 0x6a8f55,
    E: 0xf0c14a, P: 0x5ec2c2, D: 0xc45c6a, L: 0xd4a017, B: 0xb07a3a,
    K: 0xffe08a, G: 0x8a6ad4, I: 0xd7eef8, W: 0x2a8fc0, Z: 0xff3355,
    T: 0x4da3ff, t: 0x4da3ff, U: 0xff7ad9, u: 0xff7ad9,
    M: 0xc4a36a, F: 0x9ad0c8, f: 0x9ad0c8, '*': 0xff6b8a, '~': 0xffb6c8,
    S: 0x6a8f55, Y: 0x6a8f55, '^': 0xaa3344,
    R: 0x7d8b5a,
    1: 0xf0d078, 3: 0xf0d078, 4: 0xf0d078, 5: 0xf0d078,
  };
  return map[ch] ?? 0x6a8f55;
}

function padGrid(grid) {
  const w = Math.max(...grid.map((r) => r.length));
  return grid.map((r) => r.padEnd(w, ' '));
}

class Game {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.solo = !!opts.solo;
    this.myRole = opts.role || 'sayed';
    this.levelIndex = opts.level || 0;
    this.onMove = opts.onMove || (() => {});
    this.onObj = opts.onObj || (() => {});
    this.onWin = opts.onWin || (() => {});
    this.onHeart = opts.onHeart || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.heartsTotal = opts.hearts || 0;

    this.scene = new THREE.Scene();
    this.clock = new THREE.Clock();
    this.cam = new THREE.PerspectiveCamera(48, 1, 0.1, 120);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setClearColor(0x0b1c24);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.input = { x: 0, z: 0, jump: false, act: false, actOnce: false, skill: false, skillOnce: false };
    this.cracks = [];
    this.narrow = new Set();
    this.dashT = 0;
    this.players = {};
    this.ctrl = this.myRole;
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
    this.solids = [];
    this.dynamic = [];
    this.state = {};
    this.won = false;
    this.paused = false;
    this.winTimer = 0;
    this.seq = [];
    this.seqFlash = [];
    this.teleCD = {};
    this.peerLerp = {};
    this.emotes = {};
    this.running = false;
    this._sendAcc = 0;
    this.decor = [];

    this._lights();
    this._bindInput();
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
  }

  _lights() {
    this.hemi = new THREE.HemisphereLight(0xfff4d8, 0x3a4a38, 1.05);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1c8, 0.95);
    this.sun.position.set(8, 16, 6);
    this.scene.add(this.sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.25));
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / Math.max(1, h);
    this.cam.updateProjectionMatrix();
  }

  setHostControl() {
    this.ctrl = 'sayed';
    this.myRole = 'sayed';
    this.peerLerp = {};
    const y = this.players && this.players.yasmin;
    if (y) { y.vx = 0; y.vz = 0; y.anim = 'idle'; }
  }

  load(index, keepRoles = true) {
    this.levelIndex = index;
    this.won = false;
    this.paused = false;
    this.winTimer = 0;
    this.peerLerp = {};
    this.dashT = 0;
    if (this.solo) this.setHostControl();
    this.seq = [];
    this.state = { levers: {}, keys: 0, hearts: {}, boxes: {} };
    this.solids = [];
    this.dynamic = [];
    while (this.worldGroup.children.length) this.worldGroup.remove(this.worldGroup.children[0]);

    const raw = LEVELS[index];
    if (!raw) return;
    const world = WORLDS[raw.world];
    this.level = raw;
    this.world = world;
    this.scene.background = new THREE.Color(world.sky);
    this.scene.fog = new THREE.Fog(world.fog, 18, 48);
    this.renderer.setClearColor(world.sky);
    this.hemi.color.setHex(world.light);
    this.hemi.groundColor.setHex(world.ground);

    const grid = padGrid(raw.grid);
    this.grid = grid;
    this.gh = grid.length;
    this.gw = grid[0].length;

    this.plates = [];
    this.doors = [];
    this.levers = [];
    this.boxes = [];
    this.keys = [];
    this.gates = [];
    this.exits = [];
    this.hearts = [];
    this.lasers = [];
    this.teles = { T: [], t: [], U: [], u: [] };
    this.fans = [];
    this.spikes = [];
    this.ice = new Set();
    this.water = new Set();
    this.loves = [];
    this.seqPads = [];
    this.movers = [];
    this.spawns = { sayed: { x: 1, z: 1 }, yasmin: { x: 1, z: 2 } };

    const walkable = new Set(['.', 'S', 'Y', 'E', 'P', 'D', 'L', 'B', 'K', 'G', 'I', 'Z', 'T', 't', 'U', 'u', 'M', 'F', 'f', '*', '~', '2', '=', '1', '2', '3', '4', '5', '^']);

    for (let z = 0; z < this.gh; z++) {
      for (let x = 0; x < this.gw; x++) {
        const ch = grid[z][x];
        const px = x * CELL;
        const pz = z * CELL;
        if (ch === ' ') continue;

        if (ch === 'W') {
          this.water.add(x + ',' + z);
          this._water(px, pz, world);
          continue;
        }

        const floorH = ch === 'R' ? 1.0 : 0.0;
        if (ch !== '#' && ch !== 'M') this._floor(px, pz, floorH, ch, world);

        if (ch === '#') this._wall(px, pz, 1.85, world.block);
        if (ch === '=') this._wall(px, pz, 0.42, 0x8d6e4a);
        if (ch === 'R') this._block(px, pz, 1.0, world.block);

        if (ch === 'S') this.spawns.sayed = { x: px, z: pz, y: floorH };
        if (ch === 'Y') this.spawns.yasmin = { x: px, z: pz, y: floorH };
        if (ch === 'E') this.exits.push({ x: px, z: pz, y: floorH });
        if (ch === 'P') {
          const id = 'P' + this.plates.length;
          const mesh = this._plate(px, pz, floorH, 0x3ecfcf);
          this.plates.push({ id, x: px, z: pz, y: floorH, mesh, on: false });
        }
        if (ch === 'D') {
          const id = 'D' + this.doors.length;
          const mesh = this._door(px, pz, floorH, 0xc45c6a);
          this.doors.push({ id, x: px, z: pz, y: floorH, mesh, open: false });
        }
        if (ch === 'G') {
          const id = 'G' + this.gates.length;
          const mesh = this._door(px, pz, floorH, 0x8a6ad4);
          this.gates.push({ id, x: px, z: pz, y: floorH, mesh, open: false });
        }
        if (ch === 'L') {
          const id = 'L' + this.levers.length;
          const mesh = this._lever(px, pz, floorH);
          this.levers.push({ id, x: px, z: pz, y: floorH, mesh, on: false, t: 0 });
        }
        if (ch === 'B') {
          const id = 'box' + this.boxes.length;
          const mesh = this._box(px, pz, floorH);
          this.boxes.push({ id, x: px, z: pz, y: floorH, mesh, vx: 0, vz: 0 });
        }
        if (ch === 'K') {
          const mesh = this._key(px, pz, floorH);
          this.keys.push({ x: px, z: pz, y: floorH, mesh, got: false });
        }
        if (ch === '*') {
          const id = 'h' + this.hearts.length;
          const mesh = this._heart(px, pz, floorH);
          this.hearts.push({ id, x: px, z: pz, y: floorH, mesh, got: false });
        }
        if (ch === 'Z') {
          const id = 'Z' + this.lasers.length;
          const mesh = this._laser(px, pz, floorH);
          const spec = (raw.lasers || []).find((l) => l.id === id) || { off: [] };
          this.lasers.push({ id, x: px, z: pz, y: floorH, mesh, offWhen: spec.off || [], on: true });
        }
        if (ch === 'T' || ch === 't' || ch === 'U' || ch === 'u') {
          const mesh = this._tele(px, pz, floorH, ch === 'T' || ch === 't' ? 0x4da3ff : 0xff7ad9);
          this.teles[ch].push({ x: px, z: pz, y: floorH, mesh, ch });
        }
        if (ch === 'F' || ch === 'f') {
          this.fans.push({ x: px, z: pz, dir: ch === 'F' ? 1 : -1, y: floorH });
          this._fan(px, pz, floorH, ch === 'F' ? 1 : -1);
        }
        if (ch === 'I') this.ice.add(x + ',' + z);
        if (ch === '^') {
          this.spikes.push({ x: px, z: pz, y: floorH });
          this._spikes(px, pz, floorH);
        }
        if (ch === '~') {
          const mesh = this._love(px, pz, floorH);
          this.loves.push({ x: px, z: pz, y: floorH, mesh, solid: false });
        }
        if ('12345'.includes(ch)) {
          const mesh = this._seqPad(px, pz, floorH, ch);
          this.seqPads.push({ ch, x: px, z: pz, y: floorH, mesh, done: false });
        }
        if (ch === 'M') {
          this.movers.push({ x: px, z: pz, y: floorH, ox: px, oz: pz });
        }
        if (ch === 'X') {
          const mesh = this._wall(px, pz, 1.35, 0x8a5a3a);
          this.cracks.push({ x: px, z: pz, y: floorH, mesh, broken: false });
        }
        if (ch === 'n') this.narrow.add(x + ',' + z);
        if (ch === 'H') {
          const id = 'box' + this.boxes.length;
          const mesh = this._box(px, pz, floorH, true);
          this.boxes.push({ id, x: px, z: pz, y: floorH, mesh, vx: 0, vz: 0, heavy: true });
        }
      }
    }

    this._buildMovers(raw);
    this._ring();
    this._decorate(world);
    this._ensurePlayers(keepRoles);
    this._placePlayers();
    this._lookNow();
  }

  _cell(x, z) {
    return Math.round(x / CELL) + ',' + Math.round(z / CELL);
  }
  _at(x, z) {
    const cx = Math.round(x / CELL);
    const cz = Math.round(z / CELL);
    if (cz < 0 || cz >= this.gh || cx < 0 || cx >= this.gw) return ' ';
    return this.grid[cz][cx];
  }
  _worldX(c) { return c * CELL; }

  _mat(color, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08, ...extra });
  }

  _floor(x, z, y, ch, world) {
    const geo = new THREE.BoxGeometry(CELL * 0.98, 0.18, CELL * 0.98);
    let color = world.ground;
    if (ch === 'I') color = 0xd8eef8;
    if (ch === 'E') color = 0xf0c14a;
    if (ch === '~') color = 0x5a3040;
    if (ch === 'M') color = 0xc4a36a;
    const m = new THREE.Mesh(geo, this._mat(color));
    m.position.set(x, y - 0.09, z);
    this.worldGroup.add(m);
    if (ch === 'E') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.04, 8, 20), this._mat(0xffe08a, { emissive: 0xaa7700, emissiveIntensity: 0.6 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y + 0.06, z);
      this.worldGroup.add(ring);
    }
  }

  _wall(x, z, h, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.98, h, CELL * 0.98), this._mat(color));
    m.position.set(x, h / 2, z);
    this.worldGroup.add(m);
    this.solids.push({ x, z, y: 0, w: CELL * 0.98, d: CELL * 0.98, h, kind: 'wall', mesh: m });
    return m;
  }
  _block(x, z, h, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.96, h, CELL * 0.96), this._mat(color));
    m.position.set(x, h / 2, z);
    this.worldGroup.add(m);
    this.solids.push({ x, z, y: 0, w: CELL * 0.96, d: CELL * 0.96, h, kind: 'block', stand: true });
  }
  _plate(x, z, y, color) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 16), this._mat(color, { emissive: color, emissiveIntensity: 0.25 }));
    m.position.set(x, y + 0.05, z);
    this.worldGroup.add(m);
    return m;
  }
  _door(x, z, y, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.95, 1.55, CELL * 0.28), this._mat(color, { metalness: 0.25 }));
    m.position.set(x, y + 0.78, z);
    this.worldGroup.add(m);
    return m;
  }
  _lever(x, z, y) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.28), this._mat(0x444444));
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), this._mat(0xd4a017));
    stick.position.y = 0.28;
    stick.rotation.z = 0.55;
    stick.name = 'stick';
    g.add(base, stick);
    g.position.set(x, y + 0.1, z);
    this.worldGroup.add(g);
    return g;
  }
  _box(x, z, y, heavy = false) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(heavy ? 0.88 : 0.72, heavy ? 0.88 : 0.72, heavy ? 0.88 : 0.72), this._mat(heavy ? 0x5a4a42 : 0xb07a3a, { metalness: heavy ? 0.35 : 0.08 }));
    m.position.set(x, y + (heavy ? 0.44 : 0.36), z);
    this.worldGroup.add(m);
    return m;
  }
  _key(x, z, y) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.05, 8, 14), this._mat(0xffe08a, { emissive: 0xaa8800, emissiveIntensity: 0.5, metalness: 0.6 }));
    m.position.set(x, y + 0.55, z);
    this.worldGroup.add(m);
    return m;
  }
  _heart(x, z, y) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), this._mat(0xff4d6d, { emissive: 0xff2a4a, emissiveIntensity: 0.45 }));
    m.position.set(x, y + 0.55, z);
    this.worldGroup.add(m);
    return m;
  }
  _laser(x, z, y) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.7, 1.4, 0.12), this._mat(0xff3355, { transparent: true, opacity: 0.55, emissive: 0xff0022, emissiveIntensity: 0.7 }));
    m.position.set(x, y + 0.75, z);
    this.worldGroup.add(m);
    return m;
  }
  _tele(x, z, y, color) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.1, 16), this._mat(color, { emissive: color, emissiveIntensity: 0.45 }));
    m.position.set(x, y + 0.06, z);
    this.worldGroup.add(m);
    return m;
  }
  _fan(x, z, y, dir) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.4, 10), this._mat(0x9ad0c8, { emissive: 0x3aa090, emissiveIntensity: 0.3 }));
    m.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    m.position.set(x, y + 0.35, z);
    this.worldGroup.add(m);
  }
  _spikes(x, z, y) {
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 6), this._mat(0x992233));
      s.position.set(x + (i % 2 ? 0.14 : -0.14), y + 0.16, z + (i < 2 ? 0.14 : -0.14));
      this.worldGroup.add(s);
    }
  }
  _love(x, z, y) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.95, 0.14, CELL * 0.95), this._mat(0xffb6c8, { transparent: true, opacity: 0.2, emissive: 0xff6b8a, emissiveIntensity: 0.2 }));
    m.position.set(x, y - 0.2, z);
    this.worldGroup.add(m);
    return m;
  }
  _seqPad(x, z, y, ch) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 12), this._mat(0x886633, { emissive: 0x553300, emissiveIntensity: 0.2 }));
    m.position.set(x, y + 0.06, z);
    this.worldGroup.add(m);
    const t = this._makeText(ch, 64);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true }));
    sp.scale.set(0.35, 0.35, 1);
    sp.position.set(x, y + 0.35, z);
    this.worldGroup.add(sp);
    return m;
  }
  _water(x, z, world) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(CELL, 0.22, CELL), this._mat(0x2a8fc0, { transparent: true, opacity: 0.7 }));
    m.position.set(x, -0.2, z);
    this.worldGroup.add(m);
  }
  _ring() {
    const g = new THREE.Mesh(
      new THREE.CircleGeometry(Math.max(this.gw, this.gh) * CELL * 0.9 + 4, 32),
      this._mat(this.world.ground, { roughness: 1 })
    );
    g.rotation.x = -Math.PI / 2;
    g.position.y = -0.35;
    g.position.set(((this.gw - 1) * CELL) / 2, -0.35, ((this.gh - 1) * CELL) / 2);
    this.worldGroup.add(g);
  }
  _decorate(world) {
    const kinds = world.id;
    const n = 14;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2;
      const r = Math.max(this.gw, this.gh) * CELL * 0.62 + 2.2 + (i % 3) * 0.6;
      const x = ((this.gw - 1) * CELL) / 2 + Math.cos(ang) * r;
      const z = ((this.gh - 1) * CELL) / 2 + Math.sin(ang) * r;
      if (kinds === 0 || kinds === 5) this._tree(x, z, world);
      else if (kinds === 1 || kinds === 6) this._palm(x, z);
      else if (kinds === 2 || kinds === 11) this._col(x, z, 0xc9a24a);
      else if (kinds === 3) this._lantern(x, z);
      else if (kinds === 4) this._ice(x, z);
      else if (kinds === 8 || kinds === 9) this._crystal(x, z, world.accent);
      else this._col(x, z, world.block);
    }
  }
  _tree(x, z, world) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.9, 6), this._mat(0x6b4423));
    t.position.set(x, 0.45, z);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), this._mat(world.block));
    l.position.set(x, 1.15, z);
    this.worldGroup.add(t, l);
  }
  _palm(x, z) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.4, 6), this._mat(0x8a6230));
    t.position.set(x, 0.7, z);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), this._mat(0x2f8f4a));
    l.scale.set(1.4, 0.45, 1.4);
    l.position.set(x, 1.45, z);
    this.worldGroup.add(t, l);
  }
  _col(x, z, c) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.8, 8), this._mat(c, { metalness: 0.2 }));
    m.position.set(x, 0.9, z);
    this.worldGroup.add(m);
  }
  _lantern(x, z) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 6), this._mat(0x333333));
    p.position.set(x, 0.65, z);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.22), this._mat(0xff7a3a, { emissive: 0xff5510, emissiveIntensity: 0.8 }));
    l.position.set(x, 1.35, z);
    this.worldGroup.add(p, l);
  }
  _ice(x, z) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.3, 6), this._mat(0xd8eef8, { transparent: true, opacity: 0.85 }));
    m.position.set(x, 0.65, z);
    this.worldGroup.add(m);
  }
  _crystal(x, z, c) {
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.38), this._mat(c, { emissive: c, emissiveIntensity: 0.35, transparent: true, opacity: 0.85 }));
    m.position.set(x, 0.7, z);
    this.worldGroup.add(m);
  }

  _buildMovers(raw) {
    const spec = (raw.movers || [])[0];
    if (!spec || !this.movers.length) {
      this.moverSys = null;
      return;
    }
    const g = new THREE.Group();
    const mats = this._mat(0xc4a36a);
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (const c of this.movers) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(CELL * 0.95, 0.2, CELL * 0.95), mats);
      m.position.set(c.x, c.y + 0.1, c.z);
      g.add(m);
      minx = Math.min(minx, c.x); maxx = Math.max(maxx, c.x);
      minz = Math.min(minz, c.z); maxz = Math.max(maxz, c.z);
    }
    this.worldGroup.add(g);
    this.moverSys = {
      mesh: g,
      axis: spec.axis || 'x',
      dist: (spec.dist || 3) * CELL,
      speed: spec.speed || 1.5,
      t: 0,
      ox: 0, oz: 0,
      cells: this.movers.slice(),
    };
  }

  _makeText(text, size = 128) {
    const c = document.createElement('canvas');
    c.width = size * 2; c.height = size;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.font = '700 ' + (size * 0.42) + 'px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,.45)';
    ctx.strokeText(text, c.width / 2, c.height / 2);
    ctx.fillStyle = '#fff7ea';
    ctx.fillText(text, c.width / 2, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _hero(role) {
    const g = new THREE.Group();
    const isS = role === 'sayed';
    const skin = 0xe0b089;
    const cloth = isS ? 0x1b4f6b : 0xc97b90;
    const cloth2 = isS ? 0x2a7a7a : 0xe8b4c4;
    const hairC = 0x2a1a12;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.38, 6, 10), this._mat(cloth));
    body.position.y = 0.55;
    const dress = new THREE.Mesh(new THREE.ConeGeometry(isS ? 0.24 : 0.36, 0.42, 10), this._mat(cloth2));
    dress.position.y = 0.38;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 12), this._mat(skin));
    head.position.y = 1.02;
    const hair = new THREE.Mesh(new THREE.SphereGeometry(isS ? 0.21 : 0.23, 12, 10), this._mat(hairC));
    hair.position.y = isS ? 1.12 : 1.08;
    hair.scale.set(1, isS ? 0.7 : 1.15, 1.05);
    if (!isS) {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.35, 4, 6), this._mat(hairC));
      lock.position.set(0.16, 0.85, 0.02);
      g.add(lock);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 6, 12), this._mat(0xe0b85c, { metalness: 0.6 }));
      band.rotation.x = Math.PI / 2;
      band.position.y = 1.18;
      g.add(band);
    }
    const eyeG = new THREE.SphereGeometry(0.035, 8, 8);
    const eyeM = this._mat(0x2a1a12);
    const e1 = new THREE.Mesh(eyeG, eyeM);
    const e2 = new THREE.Mesh(eyeG, eyeM);
    e1.position.set(0.07, 1.04, 0.17);
    e2.position.set(-0.07, 1.04, 0.17);
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    const name = isS ? 'سيد' : 'ياسمين';
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._makeText(name, 128), transparent: true }));
    sp.scale.set(1.15, 0.42, 1);
    sp.position.y = 1.55;
    g.add(shadow, dress, body, head, hair, e1, e2, sp);
    g.userData = { role, body, head, shadow, bob: 0 };
    return g;
  }

  _ensurePlayers(keep) {
    if (!this.players.sayed) {
      this.players.sayed = this._player('sayed');
      this.scene.add(this.players.sayed.mesh);
    }
    if (!this.players.yasmin) {
      this.players.yasmin = this._player('yasmin');
      this.scene.add(this.players.yasmin.mesh);
    }
  }
  _player(role) {
    return {
      role,
      mesh: this._hero(role),
      x: 0, y: 0, z: 0, vy: 0, vx: 0, vz: 0,
      rot: 0, grounded: true, alive: true, holding: false,
      anim: 'idle', flash: 0,
    };
  }
  _placePlayers() {
    for (const role of ['sayed', 'yasmin']) {
      const s = this.spawns[role];
      const p = this.players[role];
      p.x = s.x; p.y = (s.y || 0) + 0.02; p.z = s.z;
      p.vy = 0; p.vx = 0; p.vz = 0; p.alive = true;
      p.mesh.position.set(p.x, p.y, p.z);
    }
  }

  applyPeer(data) {
    if (!data) return;
    const other = data.role === 'sayed' || data.role === 'yasmin'
      ? data.role
      : (this.myRole === 'sayed' ? 'yasmin' : 'sayed');
    if (other === this.myRole) return;
    const p = this.players[other];
    if (!p) return;
    this.peerLerp = {
      role: other,
      tx: data.x, ty: data.y, tz: data.z, trot: data.rot,
      anim: data.anim, vx: data.vx, vz: data.vz, grounded: data.grounded,
    };
    p.anim = data.anim || p.anim;
    p.holding = !!data.holding;
  }

  applyObj(key, value) {
    if (key.startsWith('box')) {
      const b = this.boxes.find((x) => x.id === key);
      if (b && value) { b.x = value.x; b.z = value.z; }
    } else if (key.startsWith('L')) {
      const l = this.levers.find((x) => x.id === key);
      if (l) {
        l.on = !!value;
        l.t = l.on && this.level.timers && this.level.timers[key] ? this.level.timers[key] : 0;
      }
    } else if (key === 'keys') this.state.keys = value | 0;
    else if (key.startsWith('h') && value) {
      const h = this.hearts.find((x) => x.id === key);
      if (h) { h.got = true; h.mesh.visible = false; }
    } else if (key === 'seq' && Array.isArray(value)) this.seq = value.slice();
    else if (key === 'crack' && value) {
      for (const c of this.cracks) {
        if (Math.hypot(c.x - value.x, c.z - value.z) < 0.4) {
          c.broken = true;
          if (c.mesh) c.mesh.visible = false;
        }
      }
    } else if (key === 'restart') this.load(this.levelIndex);
  }

  applyState(state) {
    if (!state) return;
    for (const [k, v] of Object.entries(state)) this.applyObj(k, v);
  }

  showEmote(roleOrId, emote) {
    const role = roleOrId === 'sayed' || roleOrId === 'yasmin' ? roleOrId : (roleOrId === this.myId ? this.myRole : (this.myRole === 'sayed' ? 'yasmin' : 'sayed'));
    const p = this.players[role];
    if (!p) return;
    this.emotes[role] = { text: emote, t: 1.8 };
  }

  restart() {
    this.load(this.levelIndex);
  }

  switchSolo() {
    if (!this.solo) return;
    const cur = this.players[this.ctrl];
    if (cur) { cur.vx = 0; cur.vz = 0; cur.anim = 'idle'; }
    this.ctrl = this.ctrl === 'sayed' ? 'yasmin' : 'sayed';
    this.myRole = this.ctrl;
    this.onToast(this.ctrl === 'sayed' ? 'بتلعب سيد — قدرة القوة' : 'بتلعب ياسمين — قدرة الاندفاع');
  }

  _bindInput() {
    const stick = document.getElementById('stick');
    const nub = stick ? stick.querySelector('i') : null;
    const zone = document.getElementById('joy-zone');
    let pid = null, cx = 0, cy = 0;
    const setNub = (dx, dy) => {
      if (!nub) return;
      nub.style.transform = `translate(${dx * 28}px, ${dy * 28}px)`;
    };
    const read = (e) => {
      const r = stick.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      const x = e.clientX - cx;
      const y = e.clientY - cy;
      const m = Math.hypot(x, y) || 1;
      const rad = 48;
      const nx = x / Math.max(m, rad);
      const ny = y / Math.max(m, rad);
      const clamped = m > rad;
      const dx = clamped ? (x / m) : (x / rad);
      const dy = clamped ? (y / m) : (y / rad);
      // camera is isometric-ish from +x+z, map screen to world
      this.input.x = dx;
      this.input.z = dy;
      setNub(dx, dy);
    };
    const up = () => {
      pid = null;
      this.input.x = 0; this.input.z = 0;
      setNub(0, 0);
    };
    if (zone) {
      zone.addEventListener('pointerdown', (e) => {
        pid = e.pointerId;
        zone.setPointerCapture(e.pointerId);
        read(e);
      });
      zone.addEventListener('pointermove', (e) => { if (e.pointerId === pid) read(e); });
      zone.addEventListener('pointerup', up);
      zone.addEventListener('pointercancel', up);
    }
    const jump = document.getElementById('btn-jump');
    const act = document.getElementById('btn-act');
    const hold = (el, key) => {
      if (!el) return;
      const on = (v) => (e) => { e.preventDefault(); this.input[key] = v; if (key === 'act' && v) this.input.actOnce = true; };
      el.addEventListener('pointerdown', on(true));
      el.addEventListener('pointerup', on(false));
      el.addEventListener('pointerleave', on(false));
    };
    hold(jump, 'jump');
    hold(act, 'act');
    const skill = document.getElementById('btn-skill');
    if (skill) {
      skill.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.input.skill = true;
        this.input.skillOnce = true;
      });
      skill.addEventListener('pointerup', () => { this.input.skill = false; });
      skill.addEventListener('pointerleave', () => { this.input.skill = false; });
    }

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'ArrowUp' || e.code === 'KeyW') this.keysDown = { ...this.keysDown, up: 1 };
      if (e.code === 'ArrowDown' || e.code === 'KeyS') this.keysDown = { ...this.keysDown, down: 1 };
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.keysDown = { ...this.keysDown, left: 1 };
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.keysDown = { ...this.keysDown, right: 1 };
      if (e.code === 'Space') this.input.jump = true;
      if (e.code === 'KeyE' || e.code === 'Enter') { this.input.act = true; this.input.actOnce = true; }
      if (e.code === 'Tab' && this.solo) { e.preventDefault(); this.switchSolo(); }
      if (e.code === 'KeyR') this.restart();
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'ArrowUp' || e.code === 'KeyW') this.keysDown = { ...this.keysDown, up: 0 };
      if (e.code === 'ArrowDown' || e.code === 'KeyS') this.keysDown = { ...this.keysDown, down: 0 };
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.keysDown = { ...this.keysDown, left: 0 };
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.keysDown = { ...this.keysDown, right: 0 };
      if (e.code === 'Space') this.input.jump = false;
      if (e.code === 'KeyE' || e.code === 'Enter') this.input.act = false;
      if (e.code === 'KeyQ' || e.code === 'ShiftLeft') this.input.skill = false;
    });
    this.keysDown = {};
  }

  _moveVec() {
    let ix = this.input.x, iz = this.input.z;
    if (this.keysDown.up) iz -= 1;
    if (this.keysDown.down) iz += 1;
    if (this.keysDown.left) ix -= 1;
    if (this.keysDown.right) ix += 1;
    // map screen joystick to world along camera
    const camF = new THREE.Vector3();
    this.cam.getWorldDirection(camF);
    camF.y = 0; camF.normalize();
    const camR = new THREE.Vector3().crossVectors(camF, new THREE.Vector3(0, 1, 0)).normalize();
    // joystick: +x right on screen, +z down on screen
    const wx = camR.x * ix - camF.x * iz;
    const wz = camR.z * ix - camF.z * iz;
    const m = Math.hypot(wx, wz);
    if (m > 1) return { x: wx / m, z: wz / m, mag: 1 };
    return { x: wx, z: wz, mag: m };
  }

  _groundY(x, z, except) {
    let best = -99;
    const ch = this._at(x, z);
    if (ch === ' ' || ch === 'W' || ch === '~' || ch === 'M') {
      // love / mover / void handled below
    } else if (ch === 'R') best = Math.max(best, 1.0);
    else best = Math.max(best, 0.0);

    for (const b of this.boxes) {
      if (Math.hypot(b.x - x, b.z - z) < 0.55) best = Math.max(best, (b.y || 0) + 0.72);
    }
    if (this.moverSys) {
      const dx = this.moverSys.ox, dz = this.moverSys.oz;
      for (const c of this.moverSys.cells) {
        if (Math.hypot(c.x + dx - x, c.z + dz - z) < CELL * 0.55) best = Math.max(best, c.y + 0.2);
      }
    }
    for (const lv of this.loves) {
      if (lv.solid && Math.hypot(lv.x - x, lv.z - z) < CELL * 0.55) best = Math.max(best, lv.y);
    }
    return best;
  }

  _blocked(x, z, y, self) {
    const ch = this._at(x, z);
    if (ch === '#') {
      const gy = 0;
      if (y < 1.7) return true;
    }
    if (ch === '=' && y < 0.4) return true;
    if (ch === 'X') {
      const cracked = this.cracks.find((c) => Math.hypot(c.x - x, c.z - z) < CELL * 0.5);
      if (cracked && !cracked.broken && y < 1.3) return true;
    }
    if (ch === 'n') {
      const who = self && self.role;
      if (who !== 'yasmin' && y < 1.2) return true;
    }
    for (const d of this.doors) {
      if (!d.open && Math.hypot(d.x - x, d.z - z) < CELL * 0.45 && y < d.y + 1.4) return true;
    }
    for (const d of this.gates) {
      if (!d.open && Math.hypot(d.x - x, d.z - z) < CELL * 0.45 && y < d.y + 1.4) return true;
    }
    for (const b of this.boxes) {
      if (self && self.id === b.id) continue;
      if (Math.hypot(b.x - x, b.z - z) < 0.62 && y < (b.y || 0) + 0.7) return true;
    }
    return false;
  }

  _tryMove(p, nx, nz) {
    const y = p.y;
    if (!this._blocked(nx, p.z, y, p)) p.x = nx;
    else this._pushBox(p, nx, p.z);
    if (!this._blocked(p.x, nz, y, p)) p.z = nz;
    else this._pushBox(p, p.x, nz);
  }

  _pushBox(p, nx, nz) {
    for (const b of this.boxes) {
      if (Math.hypot(b.x - nx, b.z - nz) < 0.62 && p.y < (b.y || 0) + 0.7) {
        if (b.heavy && p.role !== 'sayed') {
          this.onToast('الصندوق تقيل — سيد بس يقدر يزقّه');
          return;
        }
        const dx = Math.sign(nx - p.x) || 0;
        const dz = Math.sign(nz - p.z) || 0;
        const icy = this.ice.has(this._cell(b.x, b.z));
        const step = icy ? 0.9 : 0.55;
        const bx = b.x + dx * step;
        const bz = b.z + dz * step;
        if (!this._blocked(bx, bz, b.y || 0, b) && this._at(bx, bz) !== ' ' && this._at(bx, bz) !== 'W') {
          b.x = bx; b.z = bz;
          if (icy) { b.vx = dx * 3.2; b.vz = dz * 3.2; }
          this.onObj(b.id, { x: b.x, z: b.z });
        }
      }
    }
  }

  _near(a, b, r = 0.7) {
    return Math.hypot(a.x - b.x, a.z - b.z) < r;
  }

  _updatePuzzles(dt) {
    const ps = [this.players.sayed, this.players.yasmin];
    const dist = Math.hypot(ps[0].x - ps[1].x, ps[0].z - ps[1].z);
    const close = dist < 2.9;

    for (const lv of this.loves) {
      lv.solid = close;
      lv.mesh.material.opacity = close ? 0.85 : 0.12;
      lv.mesh.position.y = close ? lv.y + 0.05 : lv.y - 0.25;
    }

    const active = new Set();
    for (const pl of this.plates) {
      pl.on = false;
      for (const p of ps) if (this._near(p, pl, 0.55)) pl.on = true;
      for (const b of this.boxes) if (this._near(b, pl, 0.55)) pl.on = true;
      pl.mesh.position.y = pl.y + (pl.on ? 0.01 : 0.05);
      pl.mesh.material.emissiveIntensity = pl.on ? 0.8 : 0.2;
      if (pl.on) active.add(pl.id);
    }
    for (const l of this.levers) {
      if (l.on && l.t > 0) {
        l.t -= dt;
        if (l.t <= 0) { l.on = false; this.onObj(l.id, false); }
      }
      const stick = l.mesh.getObjectByName('stick');
      if (stick) stick.rotation.z = l.on ? -0.55 : 0.55;
      if (l.on) active.add(l.id);
    }

    const links = this.level.links || null;
    for (const d of this.doors) {
      let open = false;
      if (links && links[d.id]) open = links[d.id].every((id) => active.has(id));
      else if (links) open = false;
      else if (this.plates.length) open = this.plates.every((p) => p.on);
      else if (this.levers.length) open = this.levers.every((l) => l.on);
      if (this.level.seqOpens === d.id || this.level.seqOpens === 'ALL') {
        const need = this.level.sequence || [];
        if (this.seq.join('') === need.join('')) open = true;
      }
      d.open = open;
      d.mesh.position.y = THREE.MathUtils.lerp(d.mesh.position.y, d.open ? d.y - 0.9 : d.y + 0.78, 1 - Math.pow(0.001, dt));
      d.mesh.visible = d.mesh.position.y > d.y - 0.7;
    }

    const needK = this.level.keysNeed || 0;
    const enough = this.state.keys >= needK && (needK > 0 || this.keys.every((k) => k.got) || needK === 0);
    for (const g of this.gates) {
      g.open = needK > 0 ? this.state.keys >= needK : this.keys.every((k) => k.got);
      if (!this.keys.length) g.open = false;
      g.mesh.position.y = THREE.MathUtils.lerp(g.mesh.position.y, g.open ? g.y - 0.9 : g.y + 0.78, 1 - Math.pow(0.001, dt));
    }

    for (const z of this.lasers) {
      const off = (z.offWhen || []).every((id) => active.has(id));
      z.on = !off;
      z.mesh.material.opacity = z.on ? 0.55 : 0.05;
      z.mesh.visible = true;
    }

    if (this.moverSys) {
      this.moverSys.t += dt * this.moverSys.speed;
      const wave = (Math.sin(this.moverSys.t) * 0.5 + 0.5) * this.moverSys.dist;
      const prevx = this.moverSys.ox, prevz = this.moverSys.oz;
      if (this.moverSys.axis === 'x') { this.moverSys.ox = wave - this.moverSys.dist * 0.15; this.moverSys.oz = 0; }
      else { this.moverSys.oz = wave - this.moverSys.dist * 0.15; this.moverSys.ox = 0; }
      this.moverSys.mesh.position.set(this.moverSys.ox, 0, this.moverSys.oz);
      this.moverSys.dx = this.moverSys.ox - prevx;
      this.moverSys.dz = this.moverSys.oz - prevz;
    }

    for (const b of this.boxes) {
      if (Math.abs(b.vx) + Math.abs(b.vz) > 0.05) {
        const icy = this.ice.has(this._cell(b.x, b.z));
        const nx = b.x + b.vx * dt;
        const nz = b.z + b.vz * dt;
        if (!this._blocked(nx, b.z, b.y || 0, b) && this._at(nx, b.z) !== ' ' && this._at(nx, b.z) !== 'W') b.x = nx; else b.vx = 0;
        if (!this._blocked(b.x, nz, b.y || 0, b) && this._at(b.x, nz) !== ' ' && this._at(b.x, nz) !== 'W') b.z = nz; else b.vz = 0;
        b.vx *= icy ? 0.985 : 0.8;
        b.vz *= icy ? 0.985 : 0.8;
      }
      b.mesh.position.set(b.x, (b.y || 0) + 0.36, b.z);
    }
    for (const k of this.keys) {
      if (k.got) continue;
      k.mesh.rotation.y += dt * 2;
      k.mesh.position.y = k.y + 0.55 + Math.sin(performance.now() / 300) * 0.08;
      for (const p of ps) if (this._near(p, k, 0.5)) {
        k.got = true; k.mesh.visible = false;
        this.state.keys += 1;
        this.onObj('keys', this.state.keys);
        this.onToast('مفتاح!');
      }
    }
    for (const h of this.hearts) {
      if (h.got) continue;
      h.mesh.position.y = h.y + 0.55 + Math.sin(performance.now() / 280) * 0.1;
      h.mesh.rotation.y += dt * 1.6;
      for (const p of ps) if (this._near(p, h, 0.5)) {
        h.got = true; h.mesh.visible = false;
        this.onHeart();
        this.onObj(h.id, true);
      }
    }

    if (this.level.sequence && this.seqPads.length) {
      const need = this.level.sequence;
      for (const pad of this.seqPads) {
        let stepped = false;
        for (const p of ps) if (this._near(p, pad, 0.48)) stepped = true;
        if (stepped && !pad._held) {
          pad._held = true;
          const next = need[this.seq.length];
          if (pad.ch === next) {
            this.seq.push(pad.ch);
            pad.mesh.material.emissiveIntensity = 0.9;
            this.onObj('seq', this.seq.slice());
          } else {
            this.seq = pad.ch === need[0] ? [pad.ch] : [];
            for (const q of this.seqPads) q.mesh.material.emissiveIntensity = 0.2;
            if (this.seq.length) pad.mesh.material.emissiveIntensity = 0.9;
            this.onObj('seq', this.seq.slice());
          }
        }
        if (!stepped) pad._held = false;
      }
    }

    if (this.input.actOnce) {
      this.input.actOnce = false;
      const me = this.players[this.solo ? this.ctrl : this.myRole];
      if (!me) return;
      for (const l of this.levers) {
        if (this._near(me, l, 0.85)) {
          l.on = !l.on;
          l.t = l.on && this.level.timers && this.level.timers[l.id] ? this.level.timers[l.id] : 0;
          this.onObj(l.id, l.on);
          this.onToast(l.on ? 'اتفتحت!' : 'اتقفلت');
        }
      }
    }

    if (this.input.skillOnce) {
      this.input.skillOnce = false;
      const me = this.players[this.solo ? this.ctrl : this.myRole];
      if (!me) return;
      if (me.role === 'sayed') {
        let hit = false;
        for (const c of this.cracks) {
          if (!c.broken && this._near(me, c, 1.05)) {
            c.broken = true;
            if (c.mesh) c.mesh.visible = false;
            this.onObj('crack', { x: c.x, z: c.z });
            this.onToast('اتكسّر!');
            hit = true;
          }
        }
        if (!hit) this.onToast('اقرب من الحيطة المتشققة وكسّرها');
      } else if (me.role === 'yasmin') {
        if (this.dashT <= 0) {
          this.dashT = 0.28;
          const dirx = Math.sin(me.rot) || 0;
          const dirz = Math.cos(me.rot) || 1;
          me.vx = dirx * 11;
          me.vz = dirz * 11;
          me.vy = Math.max(me.vy, 2.4);
          this.onToast('اندفاع!');
        }
      }
    }
    if (this.dashT > 0) this.dashT -= dt;
  }

  _hurt(p) {
    const s = this.spawns[p.role];
    p.x = s.x; p.y = (s.y || 0) + 0.05; p.z = s.z; p.vy = 0; p.vx = 0; p.vz = 0;
    p.flash = 0.4;
  }

  _simulate(p, dt, controlled) {
    const icy = this.ice.has(this._cell(p.x, p.z));
    let ix = 0, iz = 0, mag = 0;
    if (controlled) {
      const v = this._moveVec();
      ix = v.x; iz = v.z; mag = v.mag;
    }
    const acc = icy ? 3.2 : 28;
    const max = this.dashT > 0 && p.role === 'yasmin' ? 11 : (icy ? 6.2 : SPEED);
    if (mag > 0.05) {
      p.vx += ix * acc * dt;
      p.vz += iz * acc * dt;
      const sp = Math.hypot(p.vx, p.vz);
      if (sp > max) { p.vx = p.vx / sp * max; p.vz = p.vz / sp * max; }
      p.rot = Math.atan2(p.vx, p.vz);
      p.anim = p.grounded ? 'walk' : 'jump';
    } else {
      const fr = icy ? 0.4 : 10;
      p.vx *= Math.max(0, 1 - fr * dt);
      p.vz *= Math.max(0, 1 - fr * dt);
      p.anim = p.grounded ? 'idle' : 'jump';
    }
    for (const f of this.fans) {
      if (this._near(p, f, 0.7)) {
        p.vx += f.dir * 14 * dt;
      }
    }
    if (this.moverSys && p.grounded) {
      const dx = this.moverSys.ox, dz = this.moverSys.oz;
      for (const c of this.moverSys.cells) {
        if (Math.hypot(c.x + dx - p.x, c.z + dz - p.z) < CELL * 0.55) {
          p.x += this.moverSys.dx || 0;
          p.z += this.moverSys.dz || 0;
        }
      }
    }

    if (controlled && this.input.jump && p.grounded) {
      p.vy = JUMP;
      p.grounded = false;
      p.anim = 'jump';
    }

    p.vy -= GRAVITY * dt;
    p.y += p.vy * dt;
    const gy = this._groundY(p.x, p.z);
    if (p.y <= gy + 0.001 && p.vy <= 0) {
      p.y = gy;
      p.vy = 0;
      p.grounded = gy > -50;
    } else p.grounded = false;

    this._tryMove(p, p.x + p.vx * dt, p.z + p.vz * dt);

    const ch = this._at(p.x, p.z);
    if (ch === ' ' && gy < -10) this._hurt(p);
    if (ch === 'W') this._hurt(p);
    for (const s of this.spikes) if (this._near(p, s, 0.38) && p.y < s.y + 0.4) this._hurt(p);
    for (const z of this.lasers) if (z.on && this._near(p, z, 0.38) && p.y < z.y + 1.3) this._hurt(p);

    // teleports
    const pairs = [['T', 't'], ['U', 'u']];
    for (const [a, b] of pairs) {
      const A = this.teles[a] || [], B = this.teles[b] || [];
      const list = [...A, ...B];
      for (const t of list) {
        if (this._near(p, t, 0.42)) {
          const cdkey = p.role + t.ch;
          if ((this.teleCD[cdkey] || 0) > 0) continue;
          const dests = t.ch === a ? B : A;
          const dest = dests[0];
          if (dest) {
            p.x = dest.x; p.z = dest.z; p.y = dest.y + 0.05;
            this.teleCD[p.role + dest.ch] = 0.8;
            this.teleCD[cdkey] = 0.8;
          }
        }
      }
    }
    for (const k of Object.keys(this.teleCD)) this.teleCD[k] = Math.max(0, this.teleCD[k] - dt);

    p.mesh.position.set(p.x, p.y, p.z);
    p.mesh.rotation.y = THREE.MathUtils.lerp(p.mesh.rotation.y, p.rot, 1 - Math.pow(0.001, dt));
    const mine = this.solo ? p.role === this.ctrl : p.role === this.myRole;
    if (p.mesh.userData.shadow) {
      p.mesh.userData.shadow.material.opacity = mine ? 0.45 : 0.22;
      p.mesh.userData.shadow.scale.setScalar(mine ? 1.25 : 1);
    }
    const bob = p.anim === 'walk' ? Math.sin(performance.now() / 90) * 0.04 : 0;
    if (p.mesh.userData.body) p.mesh.userData.body.position.y = 0.55 + bob;
    if (p.flash > 0) {
      p.flash -= dt;
      p.mesh.visible = Math.sin(p.flash * 40) > 0;
    } else p.mesh.visible = true;
  }

  _me() {
    return this.players[this.solo ? this.ctrl : this.myRole] || this.players.sayed;
  }

  _camera(dt) {
    const me = this._me();
    const other = this.players[me.role === 'sayed' ? 'yasmin' : 'sayed'];
    const sep = other ? Math.hypot(me.x - other.x, me.z - other.z) : 0;
    const pull = sep < 5 ? 0.28 : 0.08;
    const lx = me.x * (1 - pull) + (other ? other.x * pull : 0);
    const ly = me.y * (1 - pull) + (other ? other.y * pull : 0);
    const lz = me.z * (1 - pull) + (other ? other.z * pull : 0);
    const dist = 9.2;
    const target = new THREE.Vector3(lx + dist * 0.62, ly + dist * 0.78, lz + dist * 0.62);
    this.cam.position.lerp(target, 1 - Math.pow(0.015, dt));
    this.cam.lookAt(lx, ly + 0.7, lz);
  }

  _lookNow() {
    const me = this._me();
    if (!me) return;
    this.cam.position.set(me.x + 7.2, me.y + 9.2, me.z + 7.2);
    this.cam.lookAt(me.x, me.y + 0.6, me.z);
  }

  _idleHold(p) {
    if (!p) return;
    p.vx = 0; p.vz = 0; p.vy = 0;
    p.anim = 'idle';
    if (p.mesh) {
      p.mesh.position.set(p.x, p.y, p.z);
      if (p.mesh.userData.body) p.mesh.userData.body.position.y = 0.55;
    }
  }

  _checkWin(dt) {
    if (this.won) return;
    if (this.level.sequence && this.level.seqOpens !== 'D0' && this.level.seqOpens !== 'ALL') {
      const need = this.level.sequence;
      if (this.seq.join('') !== need.join('')) {
        // still allow walking to exit only after sequence if no door
        if (!this.doors.length && this.seqPads.length && this.seq.join('') !== need.join('')) {
          // require sequence first
        }
      }
    }
    const needSeq = this.level.sequence && !this.doors.length && this.level.seqOpens !== 'D0';
    if (needSeq && this.seq.join('') !== (this.level.sequence || []).join('')) return;

    let both = true;
    for (const role of ['sayed', 'yasmin']) {
      const p = this.players[role];
      const on = this.exits.some((e) => this._near(p, e, 0.62));
      if (!on) both = false;
    }
    if (both && this.exits.length) {
      this.winTimer += dt;
      if (this.winTimer > 0.45) {
        this.won = true;
        this.onWin(this.levelIndex);
      }
    } else this.winTimer = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const dt = Math.min(0.033, this.clock.getDelta());
      this.update(dt);
      this.renderer.render(this.scene, this.cam);
    };
    requestAnimationFrame(loop);
  }
  stop() { this.running = false; }

  update(dt) {
    if (!this.players.sayed) return;
    if (this.paused) return;
    if (this.solo) {
      const active = this.ctrl === 'yasmin' ? 'yasmin' : 'sayed';
      const idle = active === 'sayed' ? 'yasmin' : 'sayed';
      this._simulate(this.players[active], dt, true);
      this._idleHold(this.players[idle]);
    } else {
      const mine = this.players[this.myRole] || this.players.sayed;
      this._simulate(mine, dt, true);
      const other = (mine && mine.role === 'sayed') ? 'yasmin' : 'sayed';
      const p = this.players[other];
      if (this.peerLerp && this.peerLerp.tx != null && this.peerLerp.role !== this.myRole) {
        p.x = THREE.MathUtils.lerp(p.x, this.peerLerp.tx, 1 - Math.pow(0.0008, dt));
        p.y = THREE.MathUtils.lerp(p.y, this.peerLerp.ty, 1 - Math.pow(0.0008, dt));
        p.z = THREE.MathUtils.lerp(p.z, this.peerLerp.tz, 1 - Math.pow(0.0008, dt));
        p.rot = this.peerLerp.trot ?? p.rot;
        p.anim = this.peerLerp.anim || p.anim;
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.y = p.rot;
      } else {
        this._idleHold(p);
      }
    }
    this._updatePuzzles(dt);
    this._camera(dt);
    this._checkWin(dt);

    this._sendAcc += dt;
    if (this._sendAcc > 0.05) {
      this._sendAcc = 0;
      if (this.won) return;
      const me = this.players[this.solo ? this.ctrl : this.myRole];
      if (!me) return;
      this.onMove({
        role: me.role,
        x: me.x, y: me.y, z: me.z, rot: me.rot,
        anim: me.anim, vx: me.vx, vz: me.vz, grounded: me.grounded,
        holding: me.holding,
      });
    }
  }

  project(p) {
    const v = new THREE.Vector3(p.x, p.y + 1.6, p.z).project(this.cam);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  }
}
