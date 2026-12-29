// Corals and their soft relatives: anemone, branch (staghorn), tubes (sponge), brain, fan (gorgonian).
// Every vertex carries colour plus two free numbers in its uv, so few shaders can serve many shapes.
(() => {
  const { T, TAU, rnd, noise3, mat, pass, NOISE } = Tank;
  const V = (x, y, z) => new T.Vector3(x, y, z), C = c => new T.Color(c), lerp = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a.clone().lerp(b, Math.min(1, Math.max(0, t)));

  /* ---------- geometry: one indexed mesh, grown ring by ring ---------- */
  function builder() {
    const pos = [], col = [], uv = [], ix = [];
    const vert = (p, c, u = 0, v = 0) => { pos.push(p.x, p.y, p.z); col.push(c.r, c.g, c.b); uv.push(u, v); return pos.length / 3 - 1; };
    const tri = (a, b, c) => ix.push(a, b, c);
    const join = (a, b, n) => { for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(a + i, a + j, b + i); tri(a + j, b + j, b + i); } }; // two closed rings, a below b
    const cap = (a, tip, n) => { for (let i = 0; i < n; i++) tri(a + i, a + (i + 1) % n, tip); };
    return { vert, tri, join, cap, get tris() { return ix.length / 3; },
      done(normals) {
        const g = new T.BufferGeometry();
        for (const [n, a, k] of [['position', pos, 3], ['color', col, 3], ['uv', uv, 2]]) g.setAttribute(n, new T.Float32BufferAttribute(a, k));
        g.setIndex(ix); if (normals) g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3)); else g.computeVertexNormals(); return g;
      } };
  }
  // Sweep a ring along a path. ring(i, t) -> { r, c, u, v, wob(angle), tone(angle) }: wob scales the radius, tone the colour; the last path point becomes a closed tip.
  // From ring `lock` on the direction stays as it is, so a tube can turn back down into itself.
  function sweep(b, path, sides, ring, closed = true, lock = 1e9) {
    const n = path.length, d = V(0, 0, 0), side = V(0, 0, 0), q = V(0, 0, 0), p = V(0, 0, 0); let last = -1;
    for (let i = 0; i < n; i++) {
      if (i < lock) d.subVectors(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]).normalize();
      if (!i) side.set(Math.abs(d.x) < .8 ? 1 : 0, 0, Math.abs(d.x) < .8 ? 0 : 1);
      side.addScaledVector(d, -side.dot(d)).normalize(); q.crossVectors(d, side);
      const o = ring(i, i / (n - 1));
      if (closed && i === n - 1) { b.cap(last, b.vert(path[i], o.c, o.u, o.v), sides); break; }
      let first = -1;
      for (let k = 0; k < sides; k++) {
        const a = k / sides * TAU, r = o.r * (o.wob ? o.wob(a) : 1);
        p.copy(path[i]).addScaledVector(side, Math.cos(a) * r).addScaledVector(q, Math.sin(a) * r);
        const id = b.vert(p, o.tone ? o.c.clone().multiplyScalar(o.tone(a)) : o.c, o.u, o.v); if (!k) first = id;
      }
      if (last >= 0) b.join(last, first, sides); last = first;
    }
  }

  // One painted, repeating texture. Tank.bake compiles a pattern seven times over; painting only what is needed starts much faster.
  function paint(size, glsl, main, uniforms = {}, extra = {}) {
    const rt = new T.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 8, ...extra });
    pass(rt, `varying vec2 vUv;\n${NOISE}\n${glsl}\nvoid main(){${main}}`, uniforms); return rt.texture;
  }

  /* ---------- shading shared by all: hue per copy, and light that has wandered through flesh ---------- */
  const FLESH = /* glsl */`
    uniform vec3 uDeep,uGlow;
    vec3 hue(vec3 c,float a){vec3 k=vec3(.57735);float s=sin(a),o=cos(a);return max(c*o+cross(k,c)*s+k*dot(k,c)*(1.-o),vec3(.015));}
    vec3 cap(vec3 c){return c*min(1.,.8/max(c.r,max(c.g,c.b)));} // keeps the hue of very pale tints
    // One round spot per cell, for warts and polyps.
    float dots(vec3 p){vec3 i=floor(p);float a=h31(i);vec3 o=vec3(a,fract(a*37.3),fract(a*91.7))-.5;return smoothstep(.34,.12,length(fract(p)-.5-o*.34))*step(.22,fract(a*13.1));}
    // Settled sand and shade where the foot meets the ground.
    vec3 foot(vec3 c){float n=vnoise(vP*3.1);return mix(c*mix(.5,1.,smoothstep(-.2,1.5,vP.y)),vec3(.44,.37,.23),smoothstep(.42,-.12,vP.y+(n-.5)*.7)*.8);}
    // Light creeps past the shadow line and comes out in the deep colour of the flesh.
    #define SOFT(k) flesh(reflectedLight,diffuseColor.rgb,normal,normalize(vViewPosition),directionalLights[0].color,k);
    void flesh(inout ReflectedLight l,vec3 c,vec3 n,vec3 v,vec3 sun,float k){
      vec3 w=inverseTransformDirection(n,viewMatrix);float d=dot(w,uSunDir),wrap=max(0.,(d+.55)/1.55)-max(d,0.)*.65;
      l.directDiffuse+=c*uDeep*sun*wrap*k*.32*sunlight(vW);
      float rim=1.-saturate(dot(n,v));l.indirectDiffuse*=mix(vec3(1.),uDeep*1.7,.55*min(k,1.));l.indirectDiffuse+=l.indirectDiffuse*uDeep*rim*rim*1.2*k;}`;
  const glowers = (deep, glow) => ({ uDeep: { value: C(deep) }, uGlow: { value: C(glow) } });

  // Hard growers (staghorn, sponge). uv.x = growth, 1 at the living edge; uv.y = depth inside a hollow, 0 outside.
  const stony = (deep, glow) => mat({ vertexColors: true, roughness: 1 }, {
    tri: { set: Tank.tex.coral, size: 1.2, bump: .6, gain: 1.22 }, uniforms: glowers(deep, glow), fragHead: FLESH,
    fragColor: `diffuseColor.rgb=hue(diffuseColor.rgb,(vSeed-.62)*.26);
      float lum=dot(diffuseColor.rgb,vec3(.33)),patchy=smoothstep(.3,.62,vnoise(vP*1.15+7.)),cup=smoothstep(.42,.72,triO.a)*(1.-vUv0.y)*(.15+.85*patchy);
      diffuseColor.rgb*=mix(.94+.11*cup,1.,vUv0.x*.8)*(.72+.56*vnoise(vP*1.7));diffuseColor.rgb=mix(diffuseColor.rgb,uDeep*lum*1.6,.35*(1.-cup)*(1.-vUv0.x));
      diffuseColor.rgb=foot(diffuseColor.rgb)*(1.-.95*smoothstep(0.,.7,vUv0.y));diffuseColor.rgb=cap(diffuseColor.rgb);`,
    fragNormal: 'normal=normalize(mix(normal,normalize(vNormal),max(vUv0.x*.75,.7*(1.-patchy))));', // living edges are smoother, and polyps come in patches
    fragRough: 'roughnessFactor=clamp(roughnessFactor*.9,.3,1.);',
    fragLight: 'SOFT((1.-vUv0.y)*(1.-.75*vUv0.x))reflectedLight.directDiffuse*=1.-.8*vUv0.y;reflectedLight.indirectSpecular*=1.-vUv0.y;',
    fragEmit: 'totalEmissiveRadiance+=diffuseColor.rgb*vUv0.x*.17*(1.-uNight)*(1.-vUv0.y)+uGlow*uNight*(vUv0.x*vUv0.x*.34+cup*patchy*.10+.008)*(.35+.65*saturate(dot(normal,normalize(vViewPosition))))*(1.-.75*vUv0.y);',
  });

  /* ---------- anemone ---------- */
  function anemone() {
    Tank.reseed(311); const b = builder();
    const foot = C('#b05a78'), waist = C('#cc7c90'), lip = C('#f0b4a8'), disc = C('#b06a78'), root = C('#c0607c'), mid = C('#eaa088'), neck = C('#ffe2b8'), bulb = C('#ff6c9c'), tip = C('#ffb0b8');
    const S = 30, rows = [[-.8, 2.15, foot], [-.12, 1.98, foot], [.14, 1.68, foot], [.5, 1.42, waist], [.95, 1.44, waist], [1.3, 1.66, waist], [1.52, 1.9, lip], [1.62, 1.84, lip], [1.58, 1.5, disc], [1.52, .8, disc], [1.6, .2, lip]];
    let last = -1; // the column: soft, creased, with a wavy rim
    rows.forEach(([y, r, c], i) => {
      let first = -1;
      for (let k = 0; k < S; k++) {
        const a = k / S * TAU, crease = 1 + (i > 1 && i < 7 ? .035 * Math.sin(a * 15) : 0) + .06 * noise3(Math.cos(a) * 1.3, y, Math.sin(a) * 1.3), wave = i > 4 ? .13 * Math.sin(a * 4 + 1) * r / 1.9 : 0;
        const id = b.vert(V(Math.cos(a) * r * crease, y + wave, -Math.sin(a) * r * crease), c, 0, 0); if (!k) first = id;
      }
      if (last >= 0) b.join(last, first, S); last = first;
    });
    b.cap(last, b.vert(V(0, 1.42, 0), foot, 0, 0), S);
    const N = 54, at = [0, .16, .36, .57, .72, .8, .87, .94, .985, 1], R = [.28, .215, .175, .15, .155, .208, .25, .232, .135, 0];
    for (let i = 0; i < N; i++) { // tentacles in a sunflower spiral: inner ones stand tall, outer ones spill over the rim and curl up again
      const f = Math.sqrt((i + .6) / N), a = i * 2.39996 + rnd(-.16, .16), r = .15 + f * 1.5, len = lerp(2.55, 2.3, f) * rnd(.76, 1.14), rows = 9, path = [];
      const lean = Math.pow(f, 1.6) * 1.6 + rnd(-.12, .2), curl = -.15 - f * .85 + rnd(-.35, .35), bow = rnd(-.22, .22), twist = rnd(-1.1, 1.1), p = V(Math.cos(a) * r, 1.42 + .1 * Math.sin(-a * 4 + 1) * f, Math.sin(a) * r);
      for (let k = 0; k <= rows; k++) {
        path.push(p.clone()); if (k === rows) break;
        const l = (at[k + 1] - at[k]) * len, th = lean + curl * at[k] * at[k] + bow * Math.sin(at[k] * 5), turn = a + twist * at[k];
        p.add(V(Math.sin(th) * Math.cos(turn) * l, Math.cos(th) * l, Math.sin(th) * Math.sin(turn) * l)); p.y = Math.max(p.y, .5);
      }
      const fat = rnd(.84, 1.14), ph = rnd();
      sweep(b, path, 9, k => ({ r: R[k] * fat, c: k < 2 ? mix(root, mid, k * .4) : k < 5 ? mix(mid, neck, (k - 1) / 3.2) : k < 9 ? mix(neck, bulb, [.5, .95, 1, .9][k - 5]) : tip, u: at[k], v: ph }));
    }
    // uv.x runs along a tentacle (0 on the column), uv.y is its own phase
    const m = mat({ vertexColors: true, roughness: .36, clearcoat: .35, clearcoatRoughness: .4 }, {
      sway: .035, trans: '#ff8a78', uniforms: glowers('#ff7a80', '#ff4f9a'), fragHead: FLESH,
      vert: `{ float k=uv.x*uv.x,f=uv.y*6.283;transformed+=k*vec3(sin(uT*1.25+f+position.y*.5)*.24,sin(uT*.9+f*2.)*.09,cos(uT*1.05+f*1.7)*.24); }`,
      fragColor: `diffuseColor.rgb=hue(diffuseColor.rgb,(vSeed-.5)*.5);float tipK=smoothstep(.72,.9,vUv0.x),skin=vnoise(vP*vec3(7.,3.,7.));
        diffuseColor.rgb*=.82+.36*skin;
        float col=1.-step(.001,vUv0.x);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.8,.62,.5),col*dots(vec3(atan(vP.z,vP.x)*4.8,vP.y*3.2,.5))*.7);if(col>.5)diffuseColor.rgb*=mix(.62,1.,smoothstep(-.3,.9,vP.y));diffuseColor.rgb=cap(diffuseColor.rgb);`,
      fragRough: 'roughnessFactor+=.4*(1.-smoothstep(0.,.5,vUv0.x));',
      fragLight: 'SOFT(1.5)float deepIn=smoothstep(1.1,3.,vP.y+vUv0.x*.8+step(vP.y,1.3)*2.);reflectedLight.indirectDiffuse*=.45+.55*deepIn;',
      fragEmit: 'totalEmissiveRadiance+=diffuseColor.rgb*tipK*.05+uNight*(uGlow*tipK*.26*(.5+skin)+vec3(.10,.42,.24)*smoothstep(.25,.7,vUv0.x)*(1.-tipK)*.16)*mix(.12,1.,pow(saturate(dot(normal,normalize(vViewPosition))),1.5));',
    });
    return { parts: [{ geo: b.done(), mat: m, shadow: true }], col: [[0, 0, 2.2, 0, 2]] };
  }

  // The crust that hard growers rise from: a thin irregular sheet with a mound around every stem, so stems melt into it.
  // Its rim runs out in ragged tongues that are buried in sand. hills: [x, z, radius, height].
  function crust(b, R, hills, tint) {
    const S = 28, F = [1.34, 1.12, .95, .76, .52, .26], sand = C('#c2a878'); let last = -1;
    const put = (x, z, f) => { let y = .2 - .34 * f * f - 1.5 * ss(.42, 1.34, f) + .09 * noise3(x * 1.6, 5, z * 1.6); for (const [hx, hz, r, h] of hills) y = Math.max(y, y * .4 + h * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (r * r))); return b.vert(V(x, y, z), mix(tint(y), sand, ss(.42, .88, f + .3 * noise3(x * 1.4 + 3, 1, z * 1.4)) * (1 - ss(.25, .5, y))), 0, 0); };
    for (const f of F) {
      let first = -1;
      for (let k = 0; k < S; k++) { const a = k / S * TAU, x = Math.cos(a), z = -Math.sin(a), q = R * f * (.92 + .3 * f * noise3(x * 2 + 9, .5, z * 2) + .07 * noise3(x * 4, 3, z * 4)), id = put(x * q, z * q, f); if (!k) first = id; }
      if (last >= 0) b.join(last, first, S); last = first;
    }
    b.cap(last, put(0, 0, 0), S);
  }

  /* ---------- staghorn ---------- */
  function branch() {
    Tank.reseed(1207); const b = builder();
    const old = C('#d8602e'), body = C('#ff8448'), young = C('#ffb482'), tip = C('#ffd9bc'), ends = [], limbs = [], up = V(0, 1, 0);
    const LV = [{ l: 2.0, r: .42, n: 5, s: 10 }, { l: 2.6, r: .28, n: 6, s: 8 }, { l: 1.95, r: .18, n: 7, s: 6 }];
    // Finger ends: even steps, then short ones that close in a blunt round tip.
    const FINGER = [0, .2, .42, .64, .85, .95, .988, 1], BLUNT = [1, 1, 1, 1, 1.04, .9, .58, 0];
    function grow(p0, d0, lv, scale, from = 0) {
      const L = LV[lv], len = L.l * scale * rnd(.88, 1.12), path = [p0.clone()], r0 = from || L.r * lerp(1, scale, .5), r1 = lv < 2 ? LV[lv + 1].r * .95 : .1, p = p0.clone(), d = d0.clone(), bend = V(rnd(-.17, .17), .21, rnd(-.17, .17)), n = L.n;
      for (let i = 1; i <= n; i++) { d.add(bend).normalize(); p.addScaledVector(d, len * (lv === 2 ? FINGER[i] - FINGER[i - 1] : i < n ? .95 / (n - 1) : .05)); path.push(p.clone()); }
      const tint = t => { const g = (lv + t) / 3; return lv === 2 ? mix(mix(body, young, t), tip, ss(.3, .82, t)) : mix(old, body, g * 2.2); };
      sweep(b, path, L.s, (i, t) => { const q = lv === 2 ? FINGER[i] : t; return { r: (lerp(r0, r1, q) + r0 * .5 * Math.max(0, 1 - t * 4) * (lv ? 0 : 1)) * (lv === 2 ? BLUNT[i] : 1), c: tint(q), u: lv === 2 ? ss(.25, .9, q) : 0, v: 0, wob: a => 1 + .13 * noise3(p0.x * 9 + Math.cos(a), i * .8, p0.z * 9 + Math.sin(a)) }; });
      ends.push(p.clone());
      limbs.push({ path, r0, r1, n, lv, tint });
      if (lv === 2) return;
      const kids = lv ? 4 : 3;
      for (let k = 0; k < kids; k++) {
        const t = k ? lerp(.38, .86, (k - rnd(.2, .8)) / (kids - 1)) : .93, i = Math.min(n - 1, Math.floor(t * n)), q = path[i].clone().lerp(path[i + 1], t * n - i), l2 = LV[lv + 1].l; let best = null, far = -1e9;
        for (let c = 0; c < 9; c++) { // of a few directions take the one with the most room
          const e = d.clone().multiplyScalar(k ? .55 : 2.4).add(V(rnd(-.95, .95), rnd(.05, .6), rnd(-.95, .95))).normalize(), z = q.clone().addScaledVector(e, l2);
          const room = Math.min(3, ...ends.map(o => o.distanceTo(z))) - Math.max(0, Math.hypot(z.x, z.z) - 2.35) * 3 - Math.max(0, z.y - 6) * 2;
          if (room > far) { far = room; best = e; }
        }
        grow(q.addScaledVector(best, -.06), best, lv + 1, k ? rnd(.75, 1) : 1, lerp(r0, r1, t) * (k ? .8 : .99));
      }
    }
    const hills = [];
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5 + rnd(-.25, .25), o = i ? .95 : .1, x = Math.cos(a) * .42, z = Math.sin(a) * .42; hills.push([x * 1.25, z * 1.25, .7, .62]); grow(V(x, -.5, z), V(Math.cos(a) * o, 1, Math.sin(a) * o).normalize(), 0, i ? rnd(.75, .95) : 1.1); }
    // Corallites: small cups that lean toward the tip and roughen the outline, crowded on the young fingers.
    for (const { path, r0, r1, n, lv, tint } of limbs) for (let k = 0, cups = [10, 9, 5][lv]; k < cups; k++) {
      const t = lerp(.12, lv === 2 ? .7 : .9, (k + rnd()) / cups), i = lv === 2 ? FINGER.findIndex(f => f > t) - 1 : Math.min(n - 1, Math.floor(t * n)), f = lv === 2 ? (t - FINGER[i]) / (FINGER[i + 1] - FINGER[i]) : t * n - i, q = path[i].clone().lerp(path[i + 1], f), dir = path[i + 1].clone().sub(path[i]).normalize();
      const a = k * 2.39996 + rnd(-.5, .5), s = V(1, .1, 0).cross(dir).normalize(), o = s.clone().multiplyScalar(Math.cos(a)).addScaledVector(s.clone().cross(dir), Math.sin(a)), r = lerp(r0, r1, t), w = rnd(.055, .095);
      sweep(b, [q.clone().addScaledVector(o, r * .8), q.clone().addScaledVector(o, r + .035).addScaledVector(dir, .07)], 4, j => ({ r: w, c: j ? mix(tint(t), tip, .4) : tint(t), u: j ? .5 : .1, v: 0 }));
    }
    crust(b, 1.35, hills, y => mix(old, body, y));
    return { parts: [{ geo: b.done(), mat: stony('#ff7a52', C('#ff7a68').multiplyScalar(1.25)), shadow: true }], col: [[0, 0, 2.4, 0, 5]] };
  }

  /* ---------- tube sponge ---------- */
  function tubes() {
    Tank.reseed(77); const b = builder();
    const low = C('#6426a8'), body = C('#a04ae0'), top = C('#e08cf2'), rim = C('#ffc0f4'), inside = C('#4a1470');
    const list = [[0, -.1, 5.3, .62], [1.12, .3, 4.1, .55], [-1.0, .5, 4.5, .56], [-.45, -1.2, 3.6, .56], [.95, -1.05, 2.9, .5], [-1.6, -.55, 2.4, .46], [.2, 1.3, 2.7, .55], [1.75, -.4, 1.7, .4], [-1.15, 1.7, 1.6, .42]], hills = [];
    for (const [x, z, h, r] of list) {
      const wx = rnd(.2, .42) * (rnd() < .5 ? -1 : 1), wz = rnd(-.35, .35), id = rnd(50), S = 16, out = 8, path = [], R = [], rows = [], ribs = rnd() < .4 ? 3 : 5, belly = rnd(.2, .5);
      const at = t => V(x * lerp(.6, 1.14, t) + wx * Math.sin(t * 3.4), -.4 + (h + .4) * t, z * lerp(.6, 1.14, t) + wz * Math.sin(t * 2.6));
      hills.push([x * .64, z * .64, r * 1.7, Math.min(.55, h * .2)]);
      // a living body: narrow waist, one belly, a soft flare to the mouth
      for (let i = 0; i <= out; i++) { const t = i / out; path.push(at(t * .97)); R.push(r * (.74 + .3 * t + .2 * Math.exp(-(((t - belly) / .16) ** 2)) + .06 * Math.sin(t * 11 + id) + .5 * Math.max(0, .2 - t))); rows.push([mix(mix(low, body, t * 1.8), top, ss(.45, 1, t)), t > .9 ? .3 : 0, 0]); }
      const end = at(1), d = at(1).sub(at(.9)).normalize(), lip = r * 1.08, deep = Math.min(.95, h * .32); // thin soft lip, then down the dark inside
      for (const [rr, up, c, u, v] of [[1.06, .07, rim, .8, 0], [1.0, .13, rim, 1, 0], [.88, .07, rim, .7, .1], [.77, -.2, top, .1, .65], [.66, -deep, inside, 0, 1]]) { path.push(up < 0 ? at(1 + up / (h + .4)) : end.clone().addScaledVector(d, up)); R.push(lip * rr); rows.push([c, u, v]); }
      path.push(at(1 - (deep + .06) / (h + .4))); R.push(0); rows.push([inside, 0, 1]);
      // ribs run up the outside, wander a little and fade into a wavy mouth
      const rib = (a, i) => Math.sin(a * ribs + id + Math.min(i, 9) * .16) * (i < 9 ? .5 + .5 * ss(0, 3, i) : .85);
      sweep(b, path, S, i => ({ r: R[i], c: rows[i][0], u: rows[i][1], v: rows[i][2], wob: a => 1 + .075 * rib(a, i) + .2 * noise3(Math.cos(a) * .9 + id, path[Math.min(i, 9)].y * .8, Math.sin(a) * .9), tone: a => i > 9 ? 1 : .86 + .2 * rib(a, i) }), true, 9);
    }
    crust(b, 1.62, hills, y => mix(low, body, y * 1.3));
    return { parts: [{ geo: b.done(), mat: stony('#b040ff', C('#a05cff').multiplyScalar(.85)), shadow: true }], col: [[0, 0, 1.9, 0, 4]] };
  }

  /* ---------- brain coral ---------- */
  // A labyrinth grown on a grid: sharpening noise again and again leaves winding ridges of even width.
  const G = 176;
  function labyrinth() {
    const n = G * G, ker = s => { const r = Math.ceil(s * 2.4), k = []; let t = 0; for (let i = -r; i <= r; i++) t += k[i + r] = Math.exp(-i * i / (2 * s * s)); return k.map(v => v / t); };
    let u = new Float32Array(n), a = new Float32Array(n); const x1 = new Float32Array(n), x2 = new Float32Array(n);
    for (let i = 0; i < n; i++) u[i] = rnd(-1, 1);
    const blur = (src, dst, k) => { const r = k.length >> 1; // wraps round at the borders
      for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { let s = 0; for (let i = -r; i <= r; i++) s += src[y * G + (x + i + G) % G] * k[i + r]; a[y * G + x] = s; }
      for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { let s = 0; for (let i = -r; i <= r; i++) s += a[((y + i + G) % G) * G + x] * k[i + r]; dst[y * G + x] = s; } };
    const k1 = ker(1.7), k2 = ker(2.8);
    for (let it = 0; it < 10; it++) { blur(u, x1, k1); blur(u, x2, k2); for (let i = 0; i < n; i++) u[i] = Math.tanh((x1[i] - x2[i]) * 9); }
    blur(u, x1, ker(1.1)); return x1;
  }
  function brain() {
    Tank.reseed(5150); const b = builder(), lab = labyrinth(), nrm = [];
    const at = (u, v) => { const x = u * G - .5, y = v * G - .5, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, q = (a, c) => lab[((c + G) % G) * G + (a + G) % G]; return lerp(lerp(q(i, j), q(i + 1, j), f), lerp(q(i, j + 1), q(i + 1, j + 1), f), g); };
    const N = 31, END = 1.95, white = C('#ffffff'), ids = [];
    const dome = (th, a) => { // the smooth body under the ridges
      const x = Math.sin(th) * Math.cos(a), y = Math.cos(th), z = Math.sin(th) * Math.sin(a), k = 1 + .13 * noise3(x * 1.3 + 4, y * 1.3, z * 1.3) + .05 * noise3(x * 3, y * 3 + 7, z * 3);
      return V(x * 2.12 * k, y * 1.62 * k + .1 - Math.max(0, th - 1.6) * .9, z * 2.02 * k);
    };
    for (let i = 0; i <= N; i++) { // rings of a hexagon: even spacing all over the dome
      ids.push([]);
      for (let k = 0; k < Math.max(1, i * 6); k++) {
        const th = i / N * END, a = i ? k / (i * 6) * TAU : 0, e = .02, p = dome(th, a), n = dome(th + e, a).sub(dome(th - e, a)).cross(i ? dome(th, a + e).sub(dome(th, a - e)) : dome(e, Math.PI / 2).sub(dome(e, -Math.PI / 2))).normalize();
        if (i ? n.dot(V(p.x, p.y + .3, p.z)) < 0 : n.y < 0) n.negate();
        const u = .5 + .47 * i / N * Math.cos(a), v = .5 + .47 * i / N * Math.sin(a), h = ss(-.95, .35, at(u, v));
        p.addScaledVector(n, (h - .5) * .17); nrm.push(n.x, n.y, n.z); ids[i].push(b.vert(p, white, u, v));
      }
    }
    for (let i = 1; i <= N; i++) for (let s = 0; s < 6; s++) for (let k = 0; k < i; k++) {
      const o = (r, j) => ids[r][j % Math.max(1, r * 6)], A = o(i, s * i + k), B = o(i, s * i + k + 1), D = o(i - 1, s * (i - 1) + k);
      b.tri(A, D, B); if (k < i - 1) b.tri(D, o(i - 1, s * (i - 1) + k + 1), B);
    }
    const px = new Float32Array(G * G * 4), W = v => (v + G) % G; // height and slope, so the bake needs one lookup
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) px.set([lab[y * G + x], lab[y * G + W(x + 1)] - lab[y * G + W(x - 1)], lab[W(y + 1) * G + x] - lab[W(y - 1) * G + x], 1], (y * G + x) * 4);
    const src = new T.DataTexture(px, G, G, T.RGBAFormat, T.FloatType); src.wrapS = src.wrapT = T.RepeatWrapping; src.needsUpdate = true;
    const size = 1024, look = /* glsl */`
      uniform sampler2D uLab;uniform float uMode;
      vec3 lb(vec2 p){p=p*${G}.-.5;vec2 i=floor(p),f=p-i;vec4 sx,sy;{vec2 g=1.-f;sx=vec4(g.x*g.x*g.x,3.*f.x*f.x*f.x-6.*f.x*f.x+4.,3.*g.x*g.x*g.x-6.*g.x*g.x+4.,f.x*f.x*f.x)/6.;sy=vec4(g.y*g.y*g.y,3.*f.y*f.y*f.y-6.*f.y*f.y+4.,3.*g.y*g.y*g.y-6.*g.y*g.y+4.,f.y*f.y*f.y)/6.;}
        vec3 s=vec3(0.);for(int y=0;y<4;y++)for(int x=0;x<4;x++)s+=texture2D(uLab,(i+vec2(x,y)-.5)/${G}.).rgb*sx[x]*sy[y];return s;}
      void surf(vec2 uv,inout vec3 c,inout float h,inout float r,inout float a,inout float m){
        vec3 k=lb(uv);float l=k.x;vec2 g=k.yz*.53;float sl=length(g);g/=sl+1e-4;
        // septa: noise smeared down the slope leaves fine blades that cross each ridge
        float s=0.;for(int i=-5;i<=5;i++)s+=tnoise((uv+g*float(i)*.0026)*200.,200.);s=smoothstep(.36,.64,s/11.);
        // broad ridges with a fine groove along the crest, narrow shaded valleys
        float w=smoothstep(-.95,.3,l),steep=smoothstep(.05,.3,sl),crest=smoothstep(.7,.98,l),groove=crest*smoothstep(.10,.0,sl),fine=tnoise(uv*210.,210.);
        h=w*.8+s*steep*.13-.12*groove+.02*fine;a=mix(.3,1.,smoothstep(0.,.75,w))*(1.-.2*groove);r=.62+.2*s-.22*(1.-w);
        vec3 deep=vec3(.035,.15,.075),wall=vec3(.56,.25,.05),top=vec3(.80,.55,.16);
        c=mix(deep,wall,smoothstep(.08,.42,w));c=mix(c,top,smoothstep(.45,.98,w));c=mix(c,vec3(.52,.36,.12),groove*.6);c*=.72+.4*mix(.7,s,steep);
        // polyp mouths dotted along the valley floors; kept in the unused metal channel for the night glow
        vec3 pv=tvoro(uv*64.,64.);m=smoothstep(.42,.12,pv.x)*smoothstep(.4,.12,w)*(.4+.6*pv.z);h+=.07*m;c=mix(c,vec3(.10,.42,.20),m*.8);c=min(c,.8);
      }`;
    const run = 'vec3 c=vec3(.5);float h=.5,r=.8,a=1.,m=0.;surf(vUv,c,h,r,a,m);gl_FragColor=uMode<.5?vec4(max(c,0.),1.):vec4(a,r,m,h);', put = (mode, extra) => paint(size, look, run, { uLab: { value: src }, uMode: { value: mode } }, extra); // same source twice, so the driver compiles it once
    const colour = put(0, { colorSpace: T.SRGBColorSpace }), orm = put(1, { type: T.HalfFloatType }); // half floats: the slope is taken from h
    const relief = paint(size, 'uniform sampler2D uH;', `vec2 e=vec2(${1 / size},0.);#define H(o) textureLod(uH,vUv+o,0.).a\nvec2 g=vec2(H(-e.xy)-H(e.xy),H(-e.yx)-H(e.yx))*${(size / 28 * .42).toFixed(3)};gl_FragColor=vec4(normalize(vec3(g,1.))*.5+.5,1.);`.replace('#define', '\n#define'), { uH: { value: orm } });
    const m = mat({ map: colour, normalMap: relief, roughness: 1 }, {
      uniforms: { ...glowers('#ff9a20', '#2dff8a'), uOrm: { value: orm } }, fragHead: FLESH + 'uniform sampler2D uOrm;',
      fragColor: 'vec4 orm=texture2D(uOrm,vUv0);diffuseColor.rgb=hue(diffuseColor.rgb,(vSeed-.3)*.42);diffuseColor.rgb=cap(foot(diffuseColor.rgb));',
      fragRough: 'roughnessFactor=orm.g;',
      fragLight: 'reflectedLight.indirectDiffuse*=orm.r;reflectedLight.indirectSpecular*=orm.r;reflectedLight.directDiffuse*=mix(1.,orm.r,.6);SOFT(orm.r)',
      fragEmit: 'totalEmissiveRadiance+=uGlow*uNight*(orm.b*.6+.04*smoothstep(.4,.02,orm.a))*(.4+.6*vnoise(vP*2.3))*saturate(dot(normal,normalize(vViewPosition))+.2)*smoothstep(-.2,.6,vP.y);',
    });
    return { parts: [{ geo: b.done(nrm), mat: m, shadow: true }], col: [[0, 0, 2.2, 0, 1.6]] };
  }

  /* ---------- sea fan ---------- */
  // Delaunay triangles of points in the plane (Bowyer-Watson); their centres become the knots of the net.
  function delaunay(pts) {
    const n = pts.length, P2 = [...pts, [-99, -99], [99, -99], [0, 150]]; let tris = [];
    const make = (a, b, c) => { const [ax, ay] = P2[a], [bx, by] = P2[b], [cx, cy] = P2[c], d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)), A = ax * ax + ay * ay, B = bx * bx + by * by, D = cx * cx + cy * cy, x = (A * (by - cy) + B * (cy - ay) + D * (ay - by)) / d, y = (A * (cx - bx) + B * (ax - cx) + D * (bx - ax)) / d; return { v: [a, b, c], x, y, r: (ax - x) ** 2 + (ay - y) ** 2 }; };
    tris.push(make(n, n + 1, n + 2));
    for (let i = 0; i < n; i++) {
      const [x, y] = P2[i], edge = new Map(), keep = [];
      for (const t of tris) { if ((t.x - x) ** 2 + (t.y - y) ** 2 > t.r) { keep.push(t); continue; } for (let k = 0; k < 3; k++) { const a = t.v[k], b = t.v[(k + 1) % 3], key = Math.min(a, b) * 1e4 + Math.max(a, b); edge.has(key) ? edge.set(key, null) : edge.set(key, [a, b]); } }
      for (const e of edge.values()) if (e) keep.push(make(e[0], e[1], i)); tris = keep;
    }
    return tris.filter(t => t.v.every(v => v < n)).map(t => t.v);
  }
  function fan() {
    Tank.reseed(909); const b = builder();
    // Work in polar coordinates round the holdfast: a = angle from upright, r = distance. Cells stretch along r.
    const notch = (a, c, w) => Math.exp(-(((a - c) / w) ** 2)), reach = a => 4.8 * (1 - .15 * a * a) * (1 + .05 * Math.sin(a * 5 + .6) + .03 * Math.sin(a * 17 + 2) - .2 * notch(a, -.33, .05) - .15 * notch(a, .47, .045)), OPEN = .88, pts = []; // notches part it into lobes
    for (let tries = 0; tries < 9000 && pts.length < 460; tries++) {
      const a = rnd(-OPEN, OPEN), r = 1.05 + 3.8 * Math.sqrt(rnd()), x = Math.sin(a) * r, y = Math.cos(a) * r; if (r > reach(a)) continue;
      const gap = .165 - .002 * r; if (pts.every(p => { const dx = p[0] - x, dy = p[1] - y, al = dx * Math.sin(a) + dy * Math.cos(a), ac = dx * Math.cos(a) - dy * Math.sin(a); return al * al * .33 + ac * ac * 1.9 > gap * gap; })) pts.push([x, y]);
    }
    const tr = delaunay(pts), knot = [], seen = new Map();
    for (const v of tr) {
      const q = v.map(i => pts[i]), long = Math.max(...q.map((p, i) => Math.hypot(p[0] - q[(i + 1) % 3][0], p[1] - q[(i + 1) % 3][1]))); if (long > .95) continue;
      const id = knot.push({ x: (q[0][0] + q[1][0] + q[2][0]) / 3, y: (q[0][1] + q[1][1] + q[2][1]) / 3, near: [], cost: 1e9, load: 0, from: -1 }) - 1;
      for (let k = 0; k < 3; k++) { const e = [v[k], v[(k + 1) % 3]].sort((a, c) => a - c).join(), o = seen.get(e); if (o === undefined) seen.set(e, id); else { knot[o].near.push(id); knot[id].near.push(o); } }
    }
    // Every knot feeds from the holdfast by its shortest way; the more it carries, the thicker a strand grows.
    const base = knot.push({ x: 0, y: .75, near: [], cost: 0, load: 0, from: -1 }) - 1, open = new Set([base]);
    knot.forEach((k, i) => { if (i !== base && Math.hypot(k.x, k.y) < 1.42) { knot[base].near.push(i); k.near.push(base); } });
    const order = [];
    while (open.size) { let i = -1; for (const j of open) if (i < 0 || knot[j].cost < knot[i].cost) i = j; open.delete(i); order.push(i); const k = knot[i]; for (const j of k.near) { const o = knot[j], c = k.cost + Math.hypot(o.x - k.x, o.y - k.y) ** 1.35; if (c < o.cost) { o.cost = c; o.from = i; open.add(j); } } }
    for (const i of order.slice().reverse()) { const k = knot[i]; k.load++; if (k.from >= 0) knot[k.from].load += k.load; }
    // Straighten the main strands: each knot on them slides toward the middle of its two neighbours.
    const kids = knot.map(() => []); for (const i of order) if (knot[i].from >= 0) kids[knot[i].from].push(i);
    for (const k of kids) k.sort((a, c) => knot[c].load - knot[a].load);
    for (let it = 0; it < 7; it++) for (const i of order) {
      const k = knot[i], p = knot[k.from]; if (!p) continue;
      const g = knot[p.from], [x, y] = kids[i].length ? [(p.x + knot[kids[i][0]].x) / 2, (p.y + knot[kids[i][0]].y) / 2] : g ? [p.x * 2 - g.x, p.y * 2 - g.y] : [k.x, k.y];
      k.x += (x - k.x) * .5; k.y += (y - k.y) * .5;
    }
    const place = k => V(k.x + .05 * noise3(k.x * 2, k.y * 2, 1), k.y, .46 * Math.sin(k.x * .8 + .4) * ss(.5, 4, k.y) + .05 * k.x * k.x + .16 * noise3(k.x * .7, k.y * .7, 5) - .1);
    const thick = l => Math.min(.22, .015 + .0098 * Math.sqrt(l)), dark = C('#7a1240'), body = C('#d8246a'), edge = C('#ffa8b0'), tint = (y, x, r) => mix(mix(body, edge, ss(1.8, 4.8, Math.hypot(x, y))), dark, ss(.045, .16, r) * .85);
    // Each strand is one unbroken sweep: from its fork outward, always along the child that carries most. The lace does the finest twigs.
    const starts = kids[base].slice();
    while (starts.length) {
      const ids = []; for (let i = starts.pop(); i !== undefined; i = kids[i][0]) { ids.push(i); starts.push(...kids[i].slice(1)); }
      if (ids.length < 4) continue;
      const root = knot[knot[ids[0]].from], path = [place(root), ...ids.map(i => place(knot[i]))], R = [thick(Math.min(knot[ids[0]].load * 1.3, root.load)), ...ids.map(i => thick(knot[i].load))], n = path.length;
      path.push(path[n - 1].clone().addScaledVector(path[n - 1].clone().sub(path[n - 2]).normalize(), .05));
      sweep(b, path, R[0] > .1 ? 7 : R[0] > .05 ? 5 : 4, i => ({ r: R[i], c: tint(path[i].y, path[i].x, R[i] || .01), u: -1, v: 0, wob: a => 1 + .12 * noise3(path[i].x * 4, path[i].y * 4, a) })); // uv.x below 0 marks solid strands
    }
    // stem and foot
    const stem = [V(.1, -.8, -.05), V(.05, -.2, -.05), V(0, .1, -.08), V(-.03, .45, -.1), place(knot[base]).add(V(0, .06, 0))], sr = [.62, .5, .27, .2, .19];
    sweep(b, stem, 9, i => ({ r: sr[i], c: dark, u: -1, v: .2, wob: a => 1 + .12 * Math.sin(a * 3 + i) }), false);
    // Between the strands lies the lace: one thin curved sheet that the shader cuts into a fine net.
    const web = builder(), NU = 26, NR = 13;
    for (let j = 0; j <= NR; j++) for (let i = 0; i <= NU; i++) {
      const s = i / NU * 2 - 1, f = j / NR, a = s * OPEN * lerp(.55, .99, ss(0, .45, f)), r = lerp(1.0, reach(a) * .985, Math.pow(f, .8)), p = place({ x: Math.sin(a) * r, y: Math.cos(a) * r });
      web.vert(p, tint(p.y, p.x, .02), a * 2.6 + 4, Math.log(r) * 1.15 + 1);
      if (i < NU && j < NR) { const o = j * (NU + 1) + i, q = o + NU + 1; web.tri(o, q + 1, o + 1); web.tri(o, q, q + 1); }
    }
    const net = paint(512, '', `vec2 uv=vUv,p=uv*16.+.3*(vec2(tnoise(uv*32.,32.),tnoise(uv.yx*32.+9.,32.))-.5),i=floor(p),f=p-i;float d1=9.,d2=9.; // cells of even size: points keep to the middle
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=.5+(h22(mod(i+g,16.)+41.)-.5)*.66;float d=length(g+o-f);if(d<d1){d2=d1;d1=d;}else if(d<d2)d2=d;}
      gl_FragColor=vec4(vec3(1.-smoothstep(0.,.42,d2-d1)),1.);`);
    const m = mat({ vertexColors: true, roughness: .74, side: T.DoubleSide, alphaToCoverage: true }, {
      sway: .013, trans: '#d04c46', uniforms: { ...glowers('#ff5a78', '#ff4a96'), uNet: { value: net } }, fragHead: FLESH + 'uniform sampler2D uNet;',
      // Near: crisp threads. Far: a cell is under a pixel, so its mean cover is used and nothing shimmers.
      fragColor: `float cover=1.,web=step(0.,vUv0.x),grow=smoothstep(2.,4.9,length(vP.xy)),net=0.;
        if(web>.5){vec2 cw=fwidth(vUv0*16.);net=texture2D(uNet,vUv0).r;cover=mix(saturate((net-.52)/max(fwidth(net),.03)+.5),net*1.05,smoothstep(.22,.6,max(cw.x,cw.y)));if(cover<.06)discard;}
        diffuseColor.rgb=hue(diffuseColor.rgb,(vSeed-.5)*.55);float bead=dots(vP*vec3(9.,9.,7.)),fuzz=pow(1.-saturate(dot(normalize(vNormal),normalize(vViewPosition))),1.6)*(1.-web);
        diffuseColor.rgb*=.8+.4*vnoise(vP*2.5);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.8,.42,.36),max(bead*.5,fuzz*.8)*(.3+.7*grow));diffuseColor.rgb=cap(foot(diffuseColor.rgb));`,
      fragNormal: 'normal=bump(normal,bead*.012+net*web*.02);',
      fragLight: 'SOFT(1.2)',
      fragEmit: 'totalEmissiveRadiance+=diffuseColor.rgb*.07*(1.-uNight)+uGlow*uNight*(bead*.5*(.15+.85*grow)+.26*grow*grow+.03);',
      fragOut: 'gl_FragColor.a=cover;',
    });
    return { parts: [{ geo: b.done(), mat: m, shadow: true }, { geo: web.done(), mat: m, shadow: false }], col: [[0, 0, 1.3, 0, 3]] };
  }

  Object.assign(Tank.build, { anemone, branch, tubes, brain, fan });
})();
