// Special animals: puffer, jelly, turtle, crab. One material and one mesh each, so each animal costs one shader and one draw call.
// The shader tells the pieces of an animal apart by uv.x, a whole number per piece ("kind"). uv.y and the vertex colour carry
// whatever that kind needs: a distance along a fin, the axis of an eye, or simply a colour.
(() => {
  const { T, TAU, mat, reseed, rnd, noise3 } = Tank;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lin = hex => new T.Color(hex).toArray();                                   // '#hex' -> linear numbers
  const v3 = hex => `vec3(${lin(hex).map(x => x.toFixed(4)).join()})`;             // '#hex' -> GLSL
  const mixc = (a, b, t) => a.map((x, i) => lerp(x, b[i], t));

  /* ---------- geometry kit: smooth indexed patches joined into one mesh ---------- */
  function kit() {
    const P = [], N = [], C = [], U = [], I = [];
    // Patch of (nu x nv) quads. fn(a, b, i, j) -> [x, y, z]; a runs round (wrap) or across, b runs along, both 0..1.
    // data(a, b, i, j) -> [kind, uvY, r, g, b]. mirror adds the other side of the animal; axis = the colour is a direction, mirror it too.
    // flat = keep triangles without area (the shader spreads them).
    function patch(nu, nv, fn, data, { wrap = true, mirror = false, axis = false, flat = false } = {}) {
      const w = wrap ? nu : nu + 1, p = [], d = [], n = [], tri = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i < w; i++) { p.push(fn(i / nu, j / nv, i, j)); d.push(data(i / nu, j / nv, i, j)); n.push([0, 0, 0]); }
      const face = (a, b, c) => {
        const q = cross(add(p[b], p[a], -1), add(p[c], p[a], -1)); if (!flat && Math.hypot(...q) < 1e-10) return;
        tri.push(a, b, c); for (const k of [a, b, c]) n[k] = add(n[k], q);
      };
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * w + i, b = j * w + (i + 1) % w, c = a + w, e = b + w; face(a, b, e); face(a, e, c); }
      for (const j of [0, nv]) if (wrap) { // a row that shrinks to a point shares one normal
        const row = [...Array(w)].map((_, i) => j * w + i); if (row.some(k => Math.hypot(...add(p[k], p[row[0]], -1)) > 1e-5)) continue;
        const s = row.reduce((s, k) => add(s, n[k]), [0, 0, 0]); for (const k of row) n[k] = s;
      }
      if (flat) p.forEach((q, i) => { n[i] = [q[0], .4, q[2]]; });
      let out = 0; // turn closed shapes right side out: normals must point away from the middle of their ring
      if (wrap) for (let j = 0; j <= nv; j++) { let m = [0, 0, 0]; for (let i = 0; i < w; i++) m = add(m, p[j * w + i], 1 / w); for (let i = 0; i < w; i++) { const k = j * w + i, q = add(p[k], m, -1); out += q[0] * n[k][0] + q[1] * n[k][1] + q[2] * n[k][2]; } }
      const flip = out < 0;
      for (const s of mirror ? [1, -1] : [1]) {
        const o = P.length / 3, rev = flip !== (s < 0);
        p.forEach((q, k) => { const m = unit(n[k]), f = flip ? -1 : 1, e = d[k]; P.push(q[0] * s, q[1], q[2]); N.push(m[0] * f * s, m[1] * f, m[2] * f); U.push(e[0], e[1]); C.push(axis ? e[2] * s : e[2] ?? 1, e[3] ?? 1, e[4] ?? 1); });
        for (let k = 0; k < tri.length; k += 3) I.push(o + tri[k], o + tri[k + (rev ? 2 : 1)], o + tri[k + (rev ? 1 : 2)]);
      }
    }
    // Tube round a path. path(t) -> centre, size(t) -> [half width, half height], up = direction of the height.
    function tube(nu, nv, path, size, up, data, opt) {
      patch(nu, nv, (a, t) => {
        const c = path(t), d = unit(add(path(Math.min(1, t + .01)), path(Math.max(0, t - .01)), -1)), s = unit(cross(up, d)), h = cross(d, s), [w, y] = size(t);
        return add(add(c, s, Math.cos(a * TAU) * w), h, Math.sin(a * TAU) * y);
      }, data, opt);
    }
    // Ball with its pole on `axis`; to = how far round from the pole it reaches (1 = whole ball).
    function frame(axis, up = [0, 1, 0]) { const z = unit(axis), x = unit(cross(up, z)); return [x, cross(z, x), z]; }
    const onBall = (c, r, F, ang, psi) => { const s = Math.sin(ang) * r; return add(add(add(c, F[0], Math.cos(psi) * s), F[1], Math.sin(psi) * s), F[2], Math.cos(ang) * r); };
    function eye(c, r, axis, kind, nu = 20, nv = 9, to = .62) { const F = frame(axis); patch(nu, nv, (a, b) => onBall(c, r, F, b * Math.PI * to, a * TAU), () => [kind, 0, ...F[2]], { mirror: true, axis: true }); }
    // Fleshy lids round an eye: a rolled edge, then a skirt that runs down into the head. open(psi) = half opening angle.
    function lids(c, r, axis, open, data, nu = 24, nv = 6, thick = .1, reach = .75) {
      const F = frame(axis);
      patch(nu, nv, (a, b) => { const o = open(a * TAU), roll = Math.min(1, b * 2.5); return onBall(c, r * (.97 + (thick + .03) * Math.sin(roll * Math.PI / 2) - smooth(.45, 1, b) * thick * 1.5), F, lerp(o, Math.PI * reach, b * b * .9 + b * .1), a * TAU); }, data, { mirror: true });
    }
    function done() {
      const g = new T.BufferGeometry();
      for (const [k, a, n] of [['position', P, 3], ['normal', N, 3], ['color', C, 3], ['uv', U, 2]]) g.setAttribute(k, new T.Float32BufferAttribute(a, n));
      g.setIndex(I); return g;
    }
    return { patch, tube, eye, lids, done };
  }
  // Smooth curve through rows [x, v1, v2, ...] with falling x. Returns f(x) -> [v1, v2, ...] without overshoot.
  function curve(rows) {
    const n = rows.length, m = rows[0].length - 1, sl = rows.slice(1).map((r, i) => r.slice(1).map((v, k) => (v - rows[i][k + 1]) / (r[0] - rows[i][0])));
    const tan = rows.map((_, i) => [...Array(m)].map((_, k) => { const a = sl[Math.max(0, i - 1)][k], b = sl[Math.min(n - 2, i)][k]; return a * b <= 0 ? 0 : 2 * a * b / (a + b); }));
    return x => {
      let i = 0; while (i < n - 2 && x < rows[i + 1][0]) i++;
      const h = rows[i + 1][0] - rows[i][0], t = clamp((x - rows[i][0]) / h), t2 = t * t, t3 = t2 * t;
      return [...Array(m)].map((_, k) => rows[i][k + 1] * (2 * t3 - 3 * t2 + 1) + tan[i][k] * h * (t3 - 2 * t2 + t) + rows[i + 1][k + 1] * (3 * t2 - 2 * t3) + tan[i + 1][k] * h * (t3 - t2));
    };
  }

  /* ---------- shared GLSL ---------- */
  const PHASE = `
    #ifdef USE_INSTANCING
    #define PH aPh
    #define SIZE length(instanceMatrix[0].xyz)
    #else
    #define PH 0.
    #define SIZE 1.
    #endif\n`;
  // Thin or grazing surfaces speckle with their own shadow. In the shadow pass (no STANDARD define there) step back from the sun a little.
  const SHY = k => `
    #ifndef STANDARD
    #ifdef USE_INSTANCING
    transformed-=transpose(mat3(instanceMatrix))*uSunDir*(${k})/dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz);
    #endif
    #endif\n`;
  // Normal of a surface after moving it with vec3 defo(vec3 p, float kind): two small steps along the surface.
  const RENORMAL = `{ vec3 n_=objectNormal,t_=normalize(abs(n_.y)<.9?cross(n_,vec3(0.,1.,0.)):cross(n_,vec3(1.,0.,0.))),s_=cross(n_,t_),q_=defo(position,uv.x);
    objectNormal=normalize(cross(defo(position+t_*.02,uv.x)-q_,defo(position+s_*.02,uv.x)-q_)); }`;
  // Light through thin parts only: shrinks the material's uTrans by thin_ (the macro does not expand itself again).
  const THIN = 'float thin_=0.;\n#define uTrans (uTrans*thin_)\n';
  const EYE = /* glsl */`
    float line(float d,float w){float a=fwidth(d);return 1.-smoothstep(w,w+a+.0001,abs(d));}
    // Painted eye with depth: the view ray is bent by the cornea and meets a flat iris inside the ball.
    // n = point on the ball, a = where the eye looks, R = iris radius, pu = pupil radius (ball radius = 1).
    vec3 eyePaint(vec3 n,vec3 a,float R,float pu,vec3 inner,vec3 outer,vec3 white){
      vec3 V=normalize(vViewPosition),v=vec3(dot(V,vNx),dot(V,vNy),dot(V,vNz));float c=dot(n,a),h=sqrt(1.-R*R);vec3 q=n-a*c;
      vec3 r=refract(-v,n,.75);float d=dot(r,a);if(c>h&&d<-.1){q=n+r*((h-c)/d);q-=a*dot(q,a);}
      vec3 b=normalize(cross(vec3(0.,1.,.01),a));float rr=length(q),w=fwidth(rr)+.012,an=atan(dot(q,b),dot(q,cross(a,b)));if(c<h)rr=max(rr,R+.05);
      float fi=.5+.5*sin(an*31.+3.*sin(an*7.)),k=clamp((rr-pu)/(R-pu),0.,1.);
      vec3 i=mix(inner,outer,smoothstep(.05,.85,k))*(.72+.5*fi*(1.-k*.5));i*=1.-.75*smoothstep(.78,1.,k);
      i=mix(i,inner*1.5,exp(-pow((k-.1)*9.,2.))*.8);
      i=mix(vec3(.004,.005,.008),i,smoothstep(pu-w,pu+w,rr));
      return mix(i,white*(.55+.45*smoothstep(R,R+.3,rr)),smoothstep(R-w,R+w,rr));}
    // Window reflected in the wet cornea: always on the upper side, as an animator would place it.
    float glint(vec3 n){return smoothstep(.962,.978,dot(n,normalize(vec3(-.30,.52,.80))))+.35*smoothstep(.985,.993,dot(n,normalize(vec3(.34,-.30,.89))));}\n`;
  // Keep the brightest channel at .8 without changing the hue (a plain min() turns cream into grey).
  const PALE = 'diffuseColor.rgb=c*min(1.,.8/max(c.r,max(c.g,c.b)));';
  // Moonlit water behind and above an animal: a cool rim and a little fill, so that it never sinks into black at night.
  const MOON = `{ vec3 v_=normalize(vViewPosition);float f_=1.-saturate(dot(normal,v_)),u_=.5+.5*dot(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz);
    totalEmissiveRadiance+=uNight*(vec3(.030,.075,.17)*f_*f_*f_*(.25+.75*u_)+diffuseColor.rgb*vec3(.020,.032,.060)*(.4+.9*u_)); }`;
  const PLAIN = 'normal=normalize(vNormal)*(gl_FrontFacing?1.:-1.);'; // drops the triplanar relief again

  /* ---------- pufferfish ---------- */
  Tank.build.puffer = () => {
    reseed(77);
    const L = 1.25, k = kit(), KIND = { skin: 0, fin: 1, pec: 2, eye: 3, spine: 4, beak: 5, lip: 6 };
    //              z     top   bottom  half width
    const prof = curve([[1.24, .02, -.12, .10], [1.19, .10, -.20, .20], [1.06, .27, -.33, .36], [.86, .48, -.48, .55], [.56, .67, -.65, .71], [.16, .75, -.77, .78], [-.24, .69, -.72, .71], [-.58, .52, -.52, .52], [-.88, .35, -.32, .32], [-1.14, .24, -.20, .17], [-1.36, .21, -.17, .08]]);
    const skin = (z, a) => { const [t, b, w] = prof(z), m = (t + b) / 2, c = Math.cos(a), s = Math.sin(a), q = e => Math.sign(e) * Math.abs(e) ** .93; return [w * q(c), m + (t - b) / 2 * q(s), z]; };
    const outward = (z, a) => { const e = .02, n = unit(cross(add(skin(z, a + e), skin(z, a - e), -1), add(skin(z + e, a), skin(z - e, a), -1))), p = skin(z, a); return n[0] * p[0] + n[1] * p[1] < 0 ? n.map(x => -x) : n; };
    const nz = 32; // rings lie closer together at both ends
    k.patch(40, nz, (a, b) => { const z = lerp(1.24, -1.36, b - Math.sin(b * TAU) * .09); return skin(z, a * TAU); }, () => [KIND.skin, 0]);

    const eyeAt = [.375, .27, .67], look = unit([.76, .13, .64]), R = .29;
    k.eye(eyeAt, R, look, KIND.eye, 22, 9);
    k.lids(eyeAt, R, look, s => 1.13 - .30 * Math.max(0, Math.sin(s)) - .10 * Math.max(0, -Math.sin(s)), () => [KIND.skin, 1], 24, 5, .070, .60);

    // Mouth: two fused tooth plates (the beak) inside soft lips, with the corners turned up.
    k.patch(12, 6, (a, b) => { const s = Math.sin(b * Math.PI) * .088; return [Math.cos(a * TAU) * s * 1.55, -.040 + Math.sin(a * TAU) * s, 1.225 + Math.cos(b * Math.PI) * .075]; }, () => [KIND.beak, 0]);
    k.patch(18, 7, (a, b) => { const q = a * TAU, r = .092 + .040 * Math.cos(b * TAU), c = Math.cos(q); return [c * r * 1.5, -.045 + Math.sin(q) * r + c * c * .035, 1.225 + .042 * Math.sin(b * TAU) - c * c * .055]; }, () => [KIND.lip, 0]);

    // Fins are fans: root line to tip line, with the edge pulled in between rays for scallops.
    const fan = (rays, nv, root, tip, bulge, kind, tint, mirror) => k.patch(rays * 3, nv, (s, t, i) => {
      const A = root(s), B = tip(s), e = lerp(1, i % 3 ? 1 : .94, t), o = bulge(s, t); return add(add(A, add(B, A, -1), t * e), o);
    }, (s, t) => [kind, t, s * rays, tint, 0], { wrap: false, mirror });
    const arc = (c, r, a0, a1) => s => { const a = lerp(a0, a1, s); return [0, c[1] + Math.sin(a) * r, c[2] - Math.cos(a) * r]; };
    fan(9, 5, s => [0, lerp(.20, -.16, s), -1.31], arc([0, .02, -1.20], .74, .80, -.80), () => [0, 0, 0], KIND.fin, 0);
    fan(6, 4, s => [0, lerp(.56, .30, s), lerp(-.48, -.90, s)], s => [0, lerp(1.08, .64, s) + .12 * Math.sin(s * Math.PI), lerp(-.80, -1.34, s)], () => [0, 0, 0], KIND.fin, 1);
    fan(6, 4, s => [0, lerp(-.54, -.28, s), lerp(-.50, -.88, s)], s => [0, lerp(-1.00, -.58, s) - .10 * Math.sin(s * Math.PI), lerp(-.84, -1.28, s)], () => [0, 0, 0], KIND.fin, 1);
    fan(9, 5, s => [.735 + .015 * Math.sin(s * Math.PI), lerp(.13, -.25, s), lerp(.10, .02, s)], s => { const a = lerp(1.05, -.95, s); return [1.10 + .10 * Math.cos(a), -.08 + Math.sin(a) * .52, -.18 - Math.cos(a) * .44]; }, (s, t) => [.10 * Math.sin(t * Math.PI), 0, 0], KIND.pec, 0, true);

    for (let i = 0; i < 118; i++) { // soft spines, combed backward
      const y = 1 - 2 * (i + .5) / 118, q = i * 2.39996, r = Math.sqrt(1 - y * y), d = [Math.cos(q) * r, y, Math.sin(q) * r], z = d[2] * 1.02 - .02, a = Math.atan2(d[1], d[0]);
      const p = skin(z, a); if (z > .86 || z < -.84 || Math.hypot(Math.abs(p[0]) - .55, p[1] - .31, z - .80) < .43 || (Math.abs(p[0]) > .66 && Math.abs(p[1] + .07) < .3 && Math.abs(z - .05) < .22)) continue;
      const n = outward(z, a), dir = unit(add(n, [0, 0, -1], 1.15)), len = rnd(.13, .19), base = add(p, n, -.03);
      k.tube(5, 2, t => add(add(base, dir, t * len), n, -t * t * .03), t => { const w = [.040, .020, 0][Math.round(t * 2)]; return [w, w]; }, Math.abs(dir[1]) > .8 ? [1, 0, 0] : [0, 1, 0], (_, t) => [KIND.spine, t]);
    }

    const m = mat({ roughness: 1, side: T.DoubleSide, clearcoat: .55, clearcoatRoughness: .28, iridescence: .35, iridescenceIOR: 1.35, iridescenceThicknessRange: [180, 420], vertexColors: true }, {
      move: 'fish', L, trans: '#ffb84a', tri: { set: Tank.tex.skin, size: 1.5, bump: .5 },
      vertHead: PHASE + `float bend(float z){float b=smoothstep(.5,-1.2,z/${L});return sin(PH+z/${L}*2.2)*b*b*${L}*.34;}`,
      vertNormal: 'objectNormal.z-=(bend(position.z+.02)-bend(position.z-.02))*25.*objectNormal.x;objectNormal=normalize(objectNormal);',
      // The game swells a scared puffer by scaling it up: above the largest calm size (1.15), the slim body also becomes a ball and the spines stand up.
      vert: `{ float k=smoothstep(1.16,1.47,SIZE),z=position.z,round_=1.+.36*k*exp(-z*z*1.7);transformed.y=transformed.y*round_;transformed.x+=position.x*(round_-1.);
        if(uv.x>3.5&&uv.x<4.5)transformed+=uv.y*k*vec3(normalize(position.xy+.001)*.15,.12);
        if(uv.x>1.5&&uv.x<2.5){float f=uv.y*uv.y;transformed.x+=sign(position.x)*sin(PH*2.+position.y*4.)*f*.17;transformed.z+=cos(PH*2.+position.y*4.)*f*.10;} }` + SHY('uv.x>.5&&uv.x<2.5?.14:.03'),
      fragHead: THIN + EYE + 'int kind;float spot,see;',
      fragColor: `kind=int(vUv0.x+.5);see=1.;vec3 grain=triS(tMap,triP).rgb/.75;
        { vec3 p=vP;float up=p.y+.10*sin(p.z*5.+vSeed*9.)+.07*sin(p.x*7.+p.z*3.);
          float back=smoothstep(-.26,.20,up),aa=fwidth(p.x)+fwidth(p.y)+fwidth(p.z)+.004;
          vec3 w=vec3(p.x*.8+p.z*.6,p.y*.8-p.x*.36+p.z*.48,p.z*.64-p.y*.6-p.x*.48);float b=vnoise(w*9.+vSeed*17.+4.),a=vnoise(w*4.6+vSeed*31.+.55*vec3(b,-b,b)),reach=mix(.95,.56,smoothstep(-.02,.45,up))+.25*smoothstep(.62,1.,p.z);
          float big=smoothstep(reach-aa*2.5,reach+aa*2.5,a+.10*b),halo=smoothstep(reach-.085,reach-.02,a+.10*b),dots=smoothstep(.66-aa*6.,.66+aa*6.,b)*smoothstep(-.18,.12,up);
          vec3 top=mix(${v3('#ffc02e')},${v3('#ee8a1c')},smoothstep(.0,.8,p.y)),c=mix(${v3('#fff0d2')},top,back);thin_=.8*(1.-back);
          c=mix(c,c*1.18,halo*back);spot=max(big,dots*.8*(1.-halo))*smoothstep(-.35,-.1,up);c=mix(c,${v3('#6b3212')}*(1.+.6*b),spot*.9);
          c=mix(c,${v3('#ff8f6e')},.5*exp(-dot(p-vec3(sign(p.x)*.52,-.10,.80),p-vec3(sign(p.x)*.52,-.10,.80))*22.)); // blush on the cheek
          float gx=p.z-.30-.10*cos(p.y*5.),gill=smoothstep(.045,.0,abs(gx))*smoothstep(.27,.10,abs(p.y+.06));c*=1.-.62*gill;                  // gill slit before the fin
          if(kind==0&&vUv0.y>.5)c=mix(c,${v3('#ffc64a')},.4);
          if(kind==1||kind==2){float s=abs(fract(vColor.r)-.5)*2.,ray=smoothstep(.70,.98,s),t=vUv0.y;thin_=2.2*smoothstep(0.,.4,t);see=1.-(kind==1?.28:.08)*smoothstep(.12,.5,t)*(1.-ray);
            c=mix(${v3('#ffae2e')},${v3('#ffe6a0')},smoothstep(0.,.75,t));c=mix(c,${v3('#e88a22')},.5*ray);c=mix(c,${v3('#ff9a3c')},.55*smoothstep(.86,.97,t));}
          if(kind==4){c=mix(c,${v3('#fff0c4')},smoothstep(.15,.7,vUv0.y));thin_=.5+.9*vUv0.y;}
          if(kind==5)c=${v3('#fff4dc')}*(1.-.93*line(p.y+.045-p.x*p.x*2.2,.008));
          if(kind==6)c=mix(${v3('#f08a55')},${v3('#ffab7c')},smoothstep(.02,-.14,p.y));
          if(kind!=1&&kind!=2)c*=mix(vec3(1.),grain,.8);
          if(kind==3)c=eyePaint(normalize(vN0),normalize(vColor),.84,.50,${v3('#ffd65c')},${v3('#168a86')},${v3('#fff1d0')});
          ${PALE} }`,
      fragLight: 'if(kind==0||kind==4)reflectedLight.indirectDiffuse*=1.+1.6*thin_;', // soft light inside the pale belly
      fragRough: 'roughnessFactor=kind==3?.08:kind==5?.25:kind==1||kind==2?.5:clamp(roughnessFactor*.95+.05*spot,.35,.75);',
      fragNormal: `if(kind==3||kind==5){${PLAIN}}if(kind==1||kind==2)normal=bump(normalize(vNormal)*(gl_FrontFacing?1.:-1.),.005*cos(vColor.r*6.2832)*smoothstep(0.,.2,vUv0.y));`,
      fragEmit: 'if(kind==3)totalEmissiveRadiance+=vec3(1.,.97,.9)*glint(normalize(vNormal))*mix(1.1,.28,uNight);' + MOON,
      fragOut: 'gl_FragColor.rgb=mix(waterGlow(vW)*1.15,gl_FragColor.rgb,see);', // fin skin between the rays lets the water show through; painted in, so nothing needs sorting
    });
    return { parts: [{ geo: k.done(), mat: m }], L };
  };

  /* ---------- moon jelly ---------- */
  Tank.build.jelly = () => {
    reseed(31);
    const k = kit(), KIND = { hair: 0, arm: 1, organ: 2, under: 3, bell: 4 };
    // Drawn in this order without depth writes, so it is painter's order: threads, arms, organs, underside, then the glassy top.
    const margin = (a, b) => 1 + .045 * smooth(.7, 1, b) * (Math.abs(Math.cos(a * TAU * 8)) * 2 - 1); // 16 lappets
    const dome = (a, b) => { const q = b * 1.65, r = 1.62 * Math.sin(Math.min(q, 1.6)) * margin(a, b) - .05 * smooth(1.55, 1.65, q); return [Math.cos(a * TAU) * r, 1.16 * Math.cos(q) + .03 + .03 * smooth(.7, 1, b) * Math.cos(a * TAU * 16), Math.sin(a * TAU) * r]; };
    const hairs = 40;
    for (let i = 0; i < hairs; i++) { // threads as flat strips; the shader widens them toward the camera. colour = side, thickness, seed
      const a = (i + rnd(-.25, .25)) / hairs, long = i % 2 ? rnd(2.4, 3.3) : rnd(.9, 1.7), root = dome(a, .985), n = i % 2 ? 15 : 8, c = rnd(TAU), out = rnd(-.15, .12);
      k.patch(1, n, (s, t) => { const y = t * long, w = .06 * y * Math.sin(y * 2.2 + c); return [root[0] * (1 + out * t) + w * Math.cos(c), root[1] - y, root[2] * (1 + out * t) + w * Math.sin(c)]; }, (s, t) => [KIND.hair, t, s * 2 - 1, i % 2 ? 1 : .7, c / TAU], { wrap: false, flat: true });
    }
    for (let i = 0; i < 4; i++) { // oral arms: a strip whose borders are far longer than its middle, so they ruffle
      const q = (i + .5) * TAU / 4, D = [Math.cos(q), 0, Math.sin(q)], S = [-D[2], 0, D[0]], len = 2.5 + (i % 2) * .35;
      k.patch(6, 46, (s, t) => {
        const e = s * 2 - 1, w = .27 * Math.sin(Math.min(1, t * 3 + .25) * Math.PI / 2) * (1 - t * .72), ph = t * 31 + 2.2 * Math.sin(t * 9 + i * 2) + i * 2 + (e < 0 ? 1.3 : 0), r = .20 + .34 * Math.sin(t * 2.2) - .22 * t * t;
        const ruff = Math.sin(ph) * e * e * .13 * (1 - t * .5), lift = Math.cos(ph) * Math.abs(e) ** 2 * .06;
        return add(add([0, .22 - t * len + lift, 0], D, r + ruff + e * e * .10), S, e * w + .10 * Math.sin(t * 5 + i));
      }, (s, t) => [KIND.arm, t, Math.abs(s * 2 - 1), 0, 0], { wrap: false });
    }
    for (let i = 0; i < 4; i++) { // the clover: four horseshoe gonads, open toward the middle
      const q = i * TAU / 4 + .3, c = [Math.cos(q) * .56, .50, Math.sin(q) * .56];
      k.tube(6, 24, t => { const a = q + (t - .5) * 5.0, r = .335 + .016 * Math.sin(t * 26); return [c[0] + Math.cos(a) * r, c[1] + .10 * Math.cos(a - q) * -1, c[2] + Math.sin(a) * r]; }, t => { const w = Math.sqrt(Math.max(0, Math.sin(t * Math.PI))) ** .6; return [.088 * w, .065 * w]; }, [0, 1, 0], (_, t) => [KIND.organ, t]);
    }
    k.patch(48, 8, (a, b) => { const q = b * 1.60, r = 1.50 * Math.sin(q) * margin(a, b); return [Math.cos(a * TAU) * r, .62 * Math.cos(q) + lerp(0, -.10, b), Math.sin(a * TAU) * r]; }, (_, b) => [KIND.under, b]);
    k.patch(64, 15, dome, (_, b) => [KIND.bell, b]);

    const m = mat({ transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, roughness: .16, clearcoat: 1, clearcoatRoughness: .07, vertexColors: true }, {
      move: 'jelly', trans: '#ffd0ea', env: 1.3,
      vertHead: PHASE + 'varying float vFade;',
      // The margin closes a little later than the crown. Threads turn their flat side to the camera and never get thinner than a pixel.
      vert: `{ float y=position.y,rim=smoothstep(.55,-.25,y);transformed.xz*=1.+.10*rim*exp(min(0.,y+.2)*.5)*sin(PH-1.);vFade=1.;
        if(uv.x<.5){ mat3 im=mat3(1.);vec3 at=vec3(0.);
          #ifdef USE_INSTANCING
          im=mat3(instanceMatrix);at=instanceMatrix[3].xyz;
          #endif
          float d=max(0.,-y);transformed.x+=sin(uT*.9+y*1.7+position.x*3.)*d*.045;transformed.z+=cos(uT*.7+y*1.5+position.z*3.)*d*.045;
          vec3 toCam=transpose(im)*(cameraPosition-at)-transformed*dot(im[0],im[0]);float far=length(cameraPosition-at),w=.012*color.g*(1.-.55*uv.y),wide=max(w,far*.0007);
          transformed+=normalize(cross(vec3(0.,1.,0.),toCam))*color.r*wide;vFade=max(.35,w/wide); } }`,
      fragHead: THIN + EYE + 'int kind;float vein,glow,fold;varying float vFade;',
      fragColor: `kind=int(vUv0.x+.5);thin_=kind==0?1.8:1.1;fold=0.;{ float b=vUv0.y,an=atan(vP.z,vP.x),r=length(vP.xz);vec3 c=${v3('#f2dcf2')};vein=0.;
          if(kind==3){b=asin(min(r/1.5,1.))/1.6; // radial canals: 16 straight ones, forking toward the margin, and the ring canal
            float s=an*16./6.2832,f=abs(fract(s)-.5),fork=.25*smoothstep(.55,1.,b),w=.007/max(b,.2);
            vein=max(1.-smoothstep(w,w+.02+fwidth(f),abs(f-fork)),(1.-smoothstep(.012,.03,abs(b-.93)))*.8)*smoothstep(.24,.42,b);
            vein+=.35*(1.-smoothstep(.0,.05+fwidth(f),abs(fract(s*2.+.12*sin(b*17.))-.5)))*smoothstep(.45,.8,b);
            c=mix(c,${v3('#ff9fd2')},.65*vein); }
          if(kind==4)c=mix(${v3('#f6e2f6')},${v3('#ffa9dc')},smoothstep(.80,1.,b));
          if(kind==2)c=mix(${v3('#ff4fa6')},${v3('#ff9ccc')},.5+.5*sin(b*50.));
          if(kind==1){float e=vColor.r;float ph=b*210.+7.*sin(b*41.)+e*3.;fold=e*e*(.5+.5*sin(ph)*(1.-smoothstep(.7,2.2,fwidth(ph))));c=mix(${v3('#ff9fd0')},${v3('#ffe6f4')},e*e*(.45+.55*fold));}
          if(kind==0)c=mix(${v3('#ffc6e6')},${v3('#d9b6ff')},b);
          // Slow wave of light from the crown out to the margin and on down the threads.
          float way=kind>2?r:kind==2?.5:kind==1?.4+b*2.6:1.6+b*2.6;glow=pow(.5+.5*sin(way*2.1-uT*1.1+vSeed*6.28),3.);
          ${PALE} }`,
      fragEmit: `{ vec3 c=mix(${v3('#ff3fb0')},${v3('#8a5cff')},kind==0?.35+.6*vUv0.y:kind==1?.75*vUv0.y:kind>2?smoothstep(.2,1.,vUv0.y):0.);
          float k=kind==2?1.05:kind==0?.75:kind==1?.30-.12*vUv0.y:kind==3?.12+.9*vein:.20;
          totalEmissiveRadiance+=c*k*mix(.10,.50+1.0*glow,uNight)+c*step(3.5,float(kind))*smoothstep(.86,1.,vUv0.y)*mix(.05,.7+.8*glow,uNight); }`,
      fragLight: 'if(kind==0){reflectedLight.directSpecular*=0.;reflectedLight.indirectSpecular*=0.;}material.clearcoat*=kind<3?0.:smoothstep(.05,.45,abs(dot(normalize(vNormal),normalize(vViewPosition))));reflectedLight.indirectDiffuse*=kind==0?3.:kind==1?2.3:1.9;if(kind==1){reflectedLight.directSpecular*=.25;reflectedLight.indirectSpecular*=.3;}',
      fragNormal: 'if(kind==1)normal=normalize(normal+normalize(vViewPosition)*.9);', // no mirror glints on hairs; a clear coat seen edge-on would swallow the glow and draw dark outlines
      fragOut: `{ float f=1.-abs(dot(normalize(vNormal),normalize(vViewPosition))),fr=f*f*f,a=0.;
          float shine=dot(reflectedLight.directSpecular+reflectedLight.indirectSpecular,vec3(.33));
          if(kind==4)a=.10+.62*fr+.26*smoothstep(.90,1.,vUv0.y)+.10*glow*uNight;
          if(kind==4&&!gl_FrontFacing)a*=.6*smoothstep(.72,.95,vUv0.y); // far wall: rim only, or near and far triangles mix in stripes
          if(kind==3)a=.05+.30*fr+.42*clamp(vein,0.,1.);
          else if(kind==2)a=.80;
          else if(kind==1){float e=vColor.r;a=(.16+.16*e*e+.42*fold+.16*fr)*(1.-.45*vUv0.y)*(1.-.55*smoothstep(.93,1.,e)*smoothstep(.5,.2,fold));} // frilled skirt: pleats show as light and clear lines
          else if(kind==0)a=.72*vFade*(1.-.5*vUv0.y);
          gl_FragColor.a=clamp(max(a,kind>2&&gl_FrontFacing?shine*.9:0.),0.,1.); }`,
    });
    return { parts: [{ geo: k.done(), mat: m, shadow: false, renderOrder: 2 }], L: 1.6 };
  };

  /* ---------- green sea turtle ---------- */
  // Shields of the shell. The large ones are Voronoi cells round hand-placed centres [|x|, z], which gives the true pattern:
  // a row of six-sided shields down the middle and four broad ones on each side. A band of small shields runs round the rim.
  const SHIELDS = [[0, 2.3], [0, 1.28], [0, .18], [0, -.94], [0, -2.06], [1.30, 1.80], [1.50, .74], [1.42, -.40], [1.12, -1.50]], BAND = .845;
  let mosaic = null;
  Tank.build.turtle = () => {
    reseed(5);
    // Reptile skin: rounded dark plates in pale seams. map.r = plate mask, map.g = random tone of the plate.
    mosaic ||= Tank.bake({ size: 512, normal: .8, glsl: `void surf(vec2 uv,inout vec3 c,inout float h,inout float r,inout float a,inout float m){
      vec2 w=uv+.010*(vec2(tnoise(uv*20.,20.),tnoise(uv*20.+7.3,20.))-.5);vec3 v=tvoro(w*11.,11.);float e=v.y-v.x,p=smoothstep(.05,.17,e);
      c=vec3(p,v.z,tfbm(uv*8.,8.));c=c*.92+.04;h=.2+.55*smoothstep(.02,.34,e)+.05*tnoise(uv*64.,64.);r=mix(.75,.42,p);a=.6+.4*p;}` });
    const L = 3, k = kit(), KIND = { shell: 0, belly: 1, skin: 2, fore: 3, hind: 4, eye: 5 };

    const rim = a => { // outline of the shell, a = 0..1 round from the head, clockwise. Heart shaped, saw-toothed behind.
      const q = a * TAU, z = Math.cos(q), x = Math.sin(q), c = Math.abs(((a + .5) % 1) - .5) * 2, f = (c * 12.5 + .5) % 1, saw = 1 - .035 * smooth(.45, .8, c) * Math.cos(f * TAU);
      return [2.36 * x * (1 + .10 * z - .07 * z * z) * saw, (z > 0 ? 2.72 * z - .16 * Math.exp(-((x / .3) ** 2)) : 3.0 * z - .16 * Math.exp(-((x / .35) ** 2))) * saw + .1, c];
    };
    const shield = (x, z, r, c) => { // distance to the nearest seam; the same rule as in the shader below
      if (r > BAND) { const m = c * 12.5 + .5, f = m % 1; return Math.min(Math.min(f, 1 - f) * .62, (r - BAND) * 2.3); }
      x = Math.abs(x); let b = 0, bd = 1e9; SHIELDS.forEach((s, i) => { const d = (x - s[0]) ** 2 + (z - s[1]) ** 2; if (d < bd) { bd = d; b = i; } });
      let e = (BAND - r) * 2.3; SHIELDS.forEach((s, i) => { if (i === b) return; const dx = s[0] - SHIELDS[b][0], dz = s[1] - SHIELDS[b][1], l = Math.hypot(dx, dz); e = Math.min(e, ((SHIELDS[b][0] + s[0]) / 2 - x) * dx / l + ((SHIELDS[b][1] + s[1]) / 2 - z) * dz / l); });
      return e;
    };
    k.patch(100, 40, (a, b) => {
      const [X, Z, c] = rim(a), r = Math.min(1, b * 1.06), under = Math.max(0, b * 1.06 - 1) / .06, x = X * r, z = (Z - .1) * r + .1, e = shield(x, z, r, c);
      const y = .12 + 1.36 * (1 - r * r) ** .86 + .10 * Math.exp(-((x / .22) ** 2)) * (1 - r) + .07 * smooth(.85, 1, r) + (r > BAND ? .035 : .075) * smooth(0, .28, e);
      return [x * (1 - under * .05), y - under * .10, z * (1 - under * .05)];
    }, (a, b) => [KIND.shell, Math.min(1, b * 1.06), rim(a)[2], 0, 0]);
    k.patch(64, 9, (a, b) => { const [X, Z] = rim(a), r = b * .987; return [X * r, .19 - .81 * (1 - r ** 3.2) + .10 * Math.exp(-((X * r / .5) ** 2)) * (1 - r), (Z - .1) * r + .1]; }, (_, b) => [KIND.belly, b]);

    // Neck and head: rows of [z, top, bottom, half width]. The upper beak hooks down at the tip.
    const head = curve([[4.72, .06, -.19, .08], [4.66, .19, -.26, .20], [4.50, .37, -.33, .34], [4.25, .55, -.38, .47], [3.95, .68, -.42, .58], [3.60, .71, -.45, .63], [3.28, .60, -.46, .57], [2.95, .47, -.46, .50], [2.50, .46, -.50, .60], [2.0, .50, -.50, .72]]);
    k.patch(44, 46, (a, b) => {
      const z = lerp(4.72, 2.0, b - Math.sin(b * Math.PI) * .10), [t, o, w] = head(z), q = a * TAU, c = Math.cos(q), s = Math.sin(q), p = v => Math.sign(v) * Math.abs(v) ** .86;
      const wx = w * (s < 0 ? 1 - .22 * s * s : 1) * (b ? 1 : .01); // the jaw is narrower than the skull
      const wr = z < 3.1 ? .018 * Math.sin(z * 21 + Math.sin(q) * 1.5) * smooth(3.15, 2.8, z) : 0; // folds of the neck
      return [wx * p(c) * (1 + wr * 2), (t + o) / 2 + (t - o) / 2 * p(s) * (b ? 1 : .01) + wr, z];
    }, (_, b) => [KIND.skin, lerp(.95, 1.5, smooth(.4, .75, b))]);
    const eyeAt = [.375, .21, 4.09], look = unit([.84, .11, .54]);
    k.eye(eyeAt, .245, look, KIND.eye, 24, 11);
    k.lids(eyeAt, .245, look, s => (Math.sin(s) > 0 ? 1.02 - .42 * Math.sin(s) ** 2 : 1.02 - .16 * Math.sin(s) ** 2), () => [KIND.skin, 2.4], 28, 6, .14, .72);

    // Flippers: a flattened tube along a swept curve; thick, straight leading edge and thin trailing edge.
    const wing = (path, chord, thick, kind, nu, nv, sweep) => k.patch(nu, nv, (a, t) => {
      const c = path(t), d = unit(add(path(Math.min(1, t + .01)), path(Math.max(0, t - .01)), -1)), lead = unit([-d[2] * sweep, 0, d[0] * sweep]), q = a * TAU, s = Math.cos(q), end = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - .86) / .14) ** 2));
      const w = chord(t) * end, y = Math.sin(q) * thick(t) * end * (.62 + .38 * s);
      return add(add(c, lead, s * w), [0, 1, 0], y);
    }, (a, t) => [kind, t, .5 - .5 * Math.cos(a * TAU), 0, 0], { mirror: true });
    const fore = new T.CatmullRomCurve3([[1.2, -.05, 1.55], [2.0, -.10, 1.86], [2.9, -.10, 1.72], [3.9, -.06, 1.02], [4.8, .04, .16], [5.6, .14, -.80]].map(p => new T.Vector3(...p)));
    const fc = curve([[1, .12], [.85, .35], [.62, .62], [.40, .79], [.24, .73], [0, .55]]), ft = curve([[1, .035], [.6, .09], [.3, .19], [0, .30]]);
    wing(t => fore.getPoint(t).toArray(), t => fc(t)[0], t => ft(t)[0], KIND.fore, 24, 46, 1);
    const hind = new T.CatmullRomCurve3([[1.0, -.10, -1.9], [1.6, -.16, -2.5], [2.05, -.20, -3.15], [2.25, -.20, -3.85]].map(p => new T.Vector3(...p)));
    const hc = curve([[1, .26], [.7, .46], [.45, .46], [0, .30]]), ht = curve([[1, .03], [.5, .09], [0, .20]]);
    wing(t => hind.getPoint(t).toArray(), t => hc(t)[0], t => ht(t)[0], KIND.hind, 18, 20, 1);
    k.tube(12, 10, t => [0, -.12 - t * .1, lerp(-2.5, -3.62, t)], t => [.26 * (1 - t) ** .8, .20 * (1 - t) ** .8], [0, 1, 0], () => [KIND.skin, 1.6]);

    const seeds = SHIELDS.map((s, i) => `S[${i}]=vec2(${s[0].toFixed(2)},${s[1].toFixed(2)});`).join('');
    const m = mat({ roughness: 1, vertexColors: true, clearcoat: .45, clearcoatRoughness: .3 }, {
      tri: { set: mosaic, size: 2.6, bump: .9 },
      // Core's turtle flap with a shorter wave along the blade, for the fore flippers only (the shell must stay stiff), plus a rowing stroke and a twist of the blade.
      vertHead: PHASE + `vec3 defo(vec3 p,float kind){float x=abs(p.x),a=PH-.8-x*.26,b=smoothstep(1.5,4.2,x);
        if(kind>2.5&&kind<3.5){p.y+=sin(a)*b*1.5+(p.z-1.9+(x-1.8)*.55)*cos(a)*b*.30;p.z-=cos(a)*b*.55;}
        if(kind>3.5&&kind<4.5){float h=smoothstep(1.2,2.6,x);p.y+=sin(PH-1.4)*h*.30;}
        p.y-=sin(PH)*.10;return p;}`,
      vertNormal: RENORMAL, vert: 'transformed=defo(position,uv.x);' + SHY('.06'),
      fragHead: EYE + `int kind;float seam,rings,plate,smoothed;vec3 skinP;
        // Shield under plan position p: returns distance to the seam, sets its number and the vector from its centre.
        float shield(vec2 p,float r,float c,out float id,out vec2 v){
          if(r>${BAND}){float m=c*12.5+.5,f=fract(m);id=20.+floor(m);v=vec2((f-.5)*.62,(r-.99)*2.3);return min(min(f,1.-f)*.62,(r-${BAND})*2.3);}
          vec2 S[9];${seeds}p.x=abs(p.x);int b=0;float bd=1e9,e=(${BAND}-r)*2.3;for(int i=0;i<9;i++){vec2 d=p-S[i];float q=dot(d,d);if(q<bd){bd=q;b=i;}}
          for(int i=0;i<9;i++)if(i!=b){vec2 d=S[i]-S[b];e=min(e,dot(.5*(S[i]+S[b])-p,normalize(d)));}
          id=float(b);v=p-S[b]+vec2(b>4?.12:0.,.22);return e;}`,
      fragColor: `kind=int(vUv0.x+.5);seam=1.;rings=0.;plate=0.;smoothed=0.;skinP=vec3(0.);{ vec3 c;
          if(kind==0){float id;vec2 v;float e=shield(vP.xz,vUv0.y,vColor.r,id,v),aw=fwidth(e),d=length(v);vec2 u=v/max(d,.02);id+=step(vP.x,0.)*step(5.,id)*40.;
            float s1=vnoise(vec3(u*2.6,id*7.3+d*1.1)),s2=vnoise(vec3(u*7.,id*3.1+d*2.)),cl=vnoise(vP*2.3),far_=smoothstep(.05,.5,d);
            float st=mix(.45,smoothstep(.34,.68,s1*.62+s2*.42+.22*(cl-.5)),far_);
            c=mix(${v3('#4a2c10')},${v3('#94601f')},st);c=mix(c,${v3('#eaa83c')},smoothstep(.54,.76,s1*.50+s2*.55)*.70*far_);
            c=mix(c,${v3('#50661f')},.45*smoothstep(.35,.75,cl));c=mix(c,${v3('#4a3a16')},.45*smoothstep(.34,.0,d));
            // Growth rings: terraces that step down toward the seam, fading out near the oldest part in the middle.
            float g=fract(e*5.2+.25*s2+.4*cl),gw=min(aw*5.2,.5);rings=(smoothstep(0.,.75,g)-smoothstep(.84-gw,1.,g))*(1.-smoothstep(.04,.13,aw))*smoothstep(.02,.10,e)*smoothstep(.10,.42,d);c*=.66+.52*rings+.20*(1.-far_);
            seam=smoothstep(.006,.034+aw,e);c=mix(c,${v3('#e8bf72')},.40*smoothstep(.10,.055,e)*seam);c=mix(${v3('#33290f')},c,seam);
            c=mix(c,${v3('#e8bd6c')},smoothstep(.975,1.,vUv0.y)*.6);}
          else if(kind==1){float x=abs(vP.x),z=vP.z,q=fract(z*.92+.12*x+.3),e=min(min(q,1.-q),x);seam=mix(smoothstep(.012,.07+fwidth(z),e),1.,smoothstep(.74,.80,vUv0.y));
            c=mix(${v3('#fff0c4')},${v3('#eec574')},.7*vnoise(vP*2.)+.3*smoothstep(.12,.0,e))*(.55+.45*seam)*(1.-.35*smoothstep(.86,1.,vUv0.y));}
          else{float s=kind==2?vUv0.y:kind==3?mix(1.35,1.0,vUv0.y):1.2;vec3 p=vP*${(1 / 2.6).toFixed(5)}*s;skinP=p;vec4 t=triS(tMap,p);plate=smoothstep(.30,.62,t.r);float tone=t.g,hue=vnoise(vP*1.7);
            float lead=0.;if(kind==3){ // a row of large plates guards the leading edge
              float f=abs(fract(vUv0.y*17.)-.5),w=.17;lead=smoothstep(w+.02,w,vColor.r);plate=mix(plate,smoothstep(.49,.43,f)*smoothstep(w,w-.035,vColor.r),step(vColor.r,w+.01));tone=mix(tone,.5,lead);smoothed=lead;}
            vec3 dark=mix(${v3('#6f8a3a')},${v3('#4f7d4a')},smoothstep(.3,.7,hue));dark=mix(dark,${v3('#4a4a22')},smoothstep(.45,.95,tone)*.7);
            float pale=smoothstep(.05,-.40,vP.y)*(kind==2?1.:.0)+smoothstep(-.2,-.7,vN0.y)*.85;dark=mix(dark,${v3('#d9b36a')},clamp(pale,0.,.9));
            c=mix(${v3('#f7e2a6')},dark,plate);
            if(kind==2&&vP.z>3.7){float my=-.13-.10*smoothstep(4.35,4.72,vP.z)+.12*smoothstep(4.25,3.85,vP.z),mo=line(vP.y-my,.010)*step(abs(vN0.y),.95)*smoothstep(3.86,4.02,vP.z); // mouth line and horny beak
              float beak=smoothstep(4.44,4.60,vP.z+.10*step(vP.y,my)+.05*vnoise(vP*9.));c=mix(c,mix(${v3('#ecc87e')},${v3('#8d8240')},smoothstep(-.10,.26,vP.y))*(.88+.2*vnoise(vP*vec3(14.,3.,5.))),beak*.92);smoothed=beak;
              c*=1.-.85*mo;float no=smoothstep(.040,.028,length(vec3(abs(vP.x)-.085,vP.y-.13,(vP.z-4.64)*.7)));c*=1.-.9*no;seam=1.-max(mo,no);}}
          if(kind==5)c=eyePaint(normalize(vN0),normalize(vColor),.86,.56,${v3('#c98a34')},${v3('#4a2a12')},${v3('#e8d6ac')});
          ${PALE} }`,
      fragRough: 'roughnessFactor=kind==5?.06:kind==0?mix(.7,.36+.05*rings,seam):kind==1?.5:mix(.78,.46,plate);',
      fragNormal: `${PLAIN}if(kind==0)normal=bump(normal,.03*seam+.0045*rings);else if(kind==1)normal=bump(normal,.02*seam);else if(kind<5){ // baked plate relief at the scale the plates were painted in
          vec3 a=texture2D(tNrm,skinP.zy).xyz*2.-1.,b=texture2D(tNrm,skinP.xz).xyz*2.-1.,c=texture2D(tNrm,skinP.xy).xyz*2.-1.,o=vec3(0.,a.y,a.x)*triW.x+vec3(b.x,0.,b.y)*triW.y+vec3(c.x,c.y,0.)*triW.z;
          normal=normalize(normal+(vNx*o.x+vNy*o.y+vNz*o.z)*(1.-smoothed));}`,
      fragEmit: 'if(kind==5)totalEmissiveRadiance+=vec3(1.,.97,.9)*glint(normalize(vNormal))*mix(1.1,.28,uNight);' + MOON,
      // Core shades by the skin pattern at one fixed scale, which would not match the plates painted here: divide it out again.
      fragLight: 'reflectedLight.indirectDiffuse/=triO.r;reflectedLight.indirectSpecular/=triO.r;reflectedLight.directDiffuse/=mix(1.,triO.r,.5);if(kind>1&&kind<5)reflectedLight.indirectDiffuse*=.75+.25*plate;reflectedLight.indirectDiffuse*=(.6+.4*seam)*(1.25+1.5*smoothstep(0.,-.8,vN0.y));', // the last term is light thrown back up by the sand
    });
    return { parts: [{ geo: k.done(), mat: m }], L };
  };

  /* ---------- red crab ---------- */
  Tank.build.crab = () => {
    reseed(9);
    const k = kit(), KIND = { shell: 0, belly: 1, leg: 2, claw: 3, eye: 4, hair: 5, soft: 6 };
    const red = lin('#e8391c'), deep = lin('#a81e10'), orange = lin('#ff7a35'), cream = lin('#ffdcae'), ivory = lin('#fff0d2'), dark = lin('#3a120c');
    // Shell outline, a = 0..1 round from the front: widest ahead of the middle, five teeth on each front side, three between the eyes.
    const rim = (a, r = 1) => {
      const q = a * TAU, c = Math.abs(((a + .5) % 1) - .5) * 2, z = Math.cos(q), x = Math.sin(q);
      const teeth = c > .13 && c < .47 ? .075 * (1 - ((c - .13) / .068 % 1)) ** 1.3 : c < .075 ? .05 * (.5 + .5 * Math.cos(c / .075 * TAU * 1.5)) : 0, k = 1 + teeth * r ** 8;
      return [x * (1.24 + .10 * z - .12 * Math.max(0, -z)) * k, (z > 0 ? .84 * z ** .82 : -.80 * (-z) ** .9) * k + .02];
    };
    const bulge = (x, z, cx, cz, r, h) => h * Math.exp(-((Math.abs(x) - cx) ** 2 + (z - cz) ** 2) / (r * r));
    k.patch(88, 15, (a, b) => {
      const r = Math.min(1, b * 1.08), [X, Z] = rim(a, r), un = Math.max(0, b * 1.08 - 1) / .08, x = X * r, z = Z * r;
      let y = .80 + .60 * (1 - r ** 2.3) ** .82; // raised regions of a crab's back, split by an H-shaped groove
      y += bulge(x, z, 0, .30, .30, .085) + bulge(x, z, .36, .42, .20, .06) + bulge(x, z, 0, -.36, .26, .075) + bulge(x, z, .66, -.12, .36, .085) - bulge(x, z, .27, -.05, .13, .06);
      return [x * (1 - un * .05), y - un * .10, z * (1 - un * .05)];
    }, (_, b) => [KIND.shell, Math.min(1, b * 1.08), ...mixc(red, deep, smooth(.55, 1, b) * .35)]);
    k.patch(40, 6, (a, b) => { const [X, Z] = rim(a), r = b * .955; return [X * r, .34 + .46 * r ** 2.6, Z * r]; }, (_, b) => [KIND.belly, b, ...mixc(cream, orange, smooth(.7, 1, b) * .7)]);

    // One hard segment: swollen at both joints, pinched to a point where wanted. uv.y keeps the distance along the whole limb.
    // Rings crowd toward the ends (round) so that joints close softly.
    const round = t => (1 - Math.cos(t * Math.PI)) / 2;
    const seg = (nu, nv, A, B, w0, w1, flat, kind, t0, t1, cA, cB, bow = [0, 0, 0], point = false) => k.tube(nu, nv, u => { const t = round(u); return add(add(A, add(B, A, -1), t), bow, Math.sin(t * Math.PI)); }, u => {
      const t = round(u);
      const w = lerp(w0, w1, t) * (point ? (1 - t) ** .55 : Math.sqrt(Math.max(0, 1 - Math.abs(2 * t - 1) ** 4)) * (1 + .16 * Math.sin(t * Math.PI))); return [w * flat, w];
    }, [0, 1, .01], (_, u) => { const t = round(u); return [kind, lerp(t0, t1, t), ...mixc(cA, cB, t)]; }, { mirror: true });
    [[.42, .98], [.10, .34], [-.24, -.40], [-.54, -1.10]].forEach(([z0, z1], i) => { // four pairs of walking legs
      const id = KIND.leg + i * .1, s = [1, 1.05, 1, .86][i], hip = [.86, .66, z0], knee = [1.02 + .66 * s, 1.16 - i * .03, lerp(z0, z1, .55)], shin = [1.08 + 1.08 * s, .62, lerp(z0, z1, .88)], tip = [1.12 + 1.30 * s, .0, z1];
      seg(8, 6, hip, knee, .135, .125, .72, id, 0, .4, deep, red); seg(8, 6, add(knee, [-.03, .02, 0]), shin, .120, .095, .74, id, .4, .72, red, orange); seg(7, 6, add(shin, [-.02, .03, 0]), tip, .080, .05, .8, id, .72, 1, orange, dark, [.06, .02, 0], true);
    });
    // Claws: arm, wrist, palm with the fixed finger, and the moving finger above it.
    const el = [1.72, .84, 1.02], wr = [1.66, .92, 1.36];
    seg(9, 7, [.80, .70, .52], el, .15, .20, .85, KIND.claw, 0, .1, deep, red); seg(10, 7, add(el, [.02, 0, -.06]), add(wr, [0, .02, .06]), .21, .23, .95, KIND.claw, .1, .2, red, red);
    const palm = curve([[1, 0, 0], [.95, .045, .04], [.84, .085, .07], [.70, .13, .11], [.56, .23, .17], [.36, .36, .24], [.14, .31, .23], [.03, .17, .15], [0, .02, .02]]);
    const pp = t => [1.66 - .52 * t ** 1.7, .96 - .13 * smooth(.3, .7, t) + .19 * smooth(.72, 1, t), 1.36 + 1.16 * t];
    k.tube(14, 17, pp, t => { const [h, w] = palm(t); return [w, h]; }, [0, 1, .01], (_, t) => [KIND.claw, .2 + t * .3, ...mixc(red, t > .8 ? dark : orange, t > .8 ? smooth(.80, .92, t) : smooth(.3, .8, t) * .55)], { mirror: true });
    k.tube(9, 10, t => [1.44 - .30 * t ** 1.4, 1.16 + .16 * Math.sin(t * 2.5) - .20 * t * t, 1.86 + .72 * t], t => { const w = .13 * (1 - t ** 1.8) ** .7 * Math.min(1, .35 + t * 5); return [w * .72, w]; }, [0, 1, .01], (_, t) => [KIND.claw, .6 + t * .4, ...mixc(red, dark, smooth(.5, .72, t))], { mirror: true });
    for (const [z, y, r] of [[2.0, .955, .036], [2.12, .945, .034], [2.24, .95, .030]]) { const x = 1.66 - .52 * ((z - 1.36) / 1.16) ** 1.7; k.patch(6, 3, (a, b) => [x + Math.cos(a * TAU) * r * Math.sin(b * Math.PI), y - Math.cos(b * Math.PI) * r * 1.3, z + Math.sin(a * TAU) * r * Math.sin(b * Math.PI)], () => [KIND.claw, .5, ...ivory], { mirror: true }); } // teeth

    // Eyes on stalks, feelers, mouthparts.
    k.tube(8, 5, t => [.30 + .07 * t, 1.02 + .50 * t, .74 + .10 * t], t => { const w = .10 - .025 * Math.sin(t * Math.PI); return [w, w]; }, [0, 0, 1], (_, t) => [KIND.soft, t, ...mixc(red, orange, t)], { mirror: true });
    const ball = [.385, 1.63, .855], gaze = unit([.30, .12, .94]);
    k.eye(ball, .20, gaze, KIND.eye, 18, 8, .6);
    k.lids(ball, .20, gaze, s => 1.24 - .46 * Math.max(0, Math.sin(s + .25)), (_, b) => [KIND.soft, 1, ...mixc(orange, red, smooth(0, .3, b))], 18, 6, .10, 1); // the head of the stalk is a cup with a heavy upper lid
    k.tube(4, 6, t => [.15 - .05 * t, .96 + .30 * Math.sin(t * 2.1), .84 + .60 * t], t => [.018 * (1 - t * .8), .018 * (1 - t * .8)], [1, 0, 0], (_, t) => [KIND.soft, t, ...mixc(orange, cream, t)], { mirror: true });
    k.tube(8, 6, t => [.105 + .02 * Math.sin(t * 3), .82 - .28 * t, .83 - .16 * t * t], t => { const w = Math.sin(Math.min(1, t * .9 + .08) * Math.PI) ** .5; return [.10 * w, .05 * w]; }, [0, 0, 1], (_, t) => [KIND.soft, t, ...mixc(orange, red, smooth(.1, .8, t))], { mirror: true });

    const hair = (p, d, len, side) => k.patch(1, 1, (s, t) => add(add(p, side, (s - .5) * .020 * (1 - t)), d, t * len), (_, t) => [KIND.hair, t, ...mixc(lin('#8a3a1c'), lin('#f0b878'), t)], { wrap: false, mirror: true });
    for (let i = 0; i < 230; i++) { const a = lerp(.02, .49, (i + rnd()) / 230), [x, z] = rim(a), d = unit([x, rnd(-1.1, -.25), z + rnd(-.25, .25)]), e = rnd(.86, .96); hair([x * e, .80 - (1 - e) * .9, z * e], d, rnd(.09, .19), unit([-d[2], 0, d[0]])); }

    const m = mat({ roughness: .45, side: T.DoubleSide, clearcoat: .5, clearcoatRoughness: .24, vertexColors: true }, {
      // Legs step in turn: lift and swing grow toward the foot. Core's crab motion would bend the shell too, so it is not used.
      vertHead: PHASE,
      vert: `{ if(uv.x>1.95&&uv.x<2.4){float leg=floor((uv.x-2.)*10.+.5),a=PH*2.+leg*2.4+step(position.x,0.)*3.14159,g=uv.y*uv.y;transformed.y+=max(0.,sin(a))*g*.22;transformed.x-=cos(a)*g*.13;}
        if(uv.x>2.9&&uv.x<3.1){float o=.5+.5*sin(uT*1.3+position.x*.8);transformed.y+=smoothstep(.0,.2,uv.y)*.05*sin(uT*.9+position.x);if(uv.y>.55)transformed.y+=(uv.y-.6)*.22*o;}
        if(uv.x>3.5&&uv.x<4.5||uv.x>5.5)transformed.x+=smoothstep(1.1,1.6,position.y)*.035*sin(uT*.7+position.z); }`,
      fragHead: EYE + `int kind;float grain,groove;
        // One round grain per cell at most, of random size and place, kept clear of the cell walls so neighbours need not be searched.
        float grains(vec3 q,float share){vec3 i=floor(q),f=q-i-.5;float h=h31(i+3.),r=.20+.24*h;vec3 j=(vec3(h31(i+7.),h31(i+11.),h31(i+17.))-.5)*2.*(.5-r);return smoothstep(r,r*.15,length(f-j))*(.4+.6*h)*step(h31(i+23.),share);}`,
      fragColor: `kind=vUv0.x<2.6?int(vUv0.x+.05):int(vUv0.x+.5);grain=groove=0.;{ vec3 c=diffuseColor.rgb,w_=vec3(vP.x*.8+vP.z*.6,vP.y*.8-vP.x*.36+vP.z*.48,vP.z*.64-vP.y*.6-vP.x*.48);float n=vnoise(vP*4.3+vSeed*20.),fine=1.-smoothstep(.05,.14,length(fwidth(vP)));
          if(kind==0||kind==2||kind==3){ // grains in two sizes; the cells are turned off the axes so that no rows show
            grain=max(grains(w_*13.,.55),.55*grains(w_*27.+3.7,.8))*fine;
            c*=.78+.46*n;c=mix(c,c*vec3(1.2,1.9,1.9)+vec3(.05,.03,.01),grain*.45);}
          if(kind==0){ // grooves of the back: a curve on each side and a bar between them, like the H on a real shell
            float x=abs(vP.x),z=vP.z,g=exp(-pow((x-.30-.55*(z+.04)*(z+.04)-.12*z)*15.,2.))*smoothstep(-.62,-.35,z)*smoothstep(.62,.40,z);g=max(g,exp(-pow((z+.10+.25*x*x)*16.,2.))*smoothstep(.34,.24,x));groove=g*smoothstep(.95,.7,vUv0.y);
            float sp=smoothstep(.60,.78,vnoise(w_*8.+9.+vSeed*13.))*(1.-groove);c=mix(c,${v3('#ff9a55')},.35*sp);c*=1.-.45*groove;c=mix(c,${v3('#ffc07a')},.5*smoothstep(.94,1.,vUv0.y));}
          if(kind==1){float z=vP.z+.2*abs(vP.x);c*=1.-.35*line(abs(fract(z*4.5)-.5),.05)*step(abs(vP.x),.45);}
          if(kind==2){float t=vUv0.y,j=min(abs(t-.4),abs(t-.72));c=mix(c,${v3('#ff9a55')},.7*smoothstep(.035,.012,j));c*=1.-.35*smoothstep(-.1,-.8,vN0.y)*.4;c=mix(c,${v3('#ffb36b')},.25*smoothstep(.0,-.8,vN0.y));}
          if(kind==3)c=mix(c,${v3('#ffd3a0')},.65*smoothstep(-.1,-.9,vN0.y)*step(vUv0.y,.42));
          if(kind==4){vec3 n=normalize(vN0),a=normalize(vColor);c=eyePaint(n,a,.80,.52,${v3('#ffc64a')},${v3('#a8480f')},${v3('#fff0d0')});}
          c*=1.+.12*(vSeed-.5);${PALE} }`,
      fragRough: 'roughnessFactor=kind==4?.05:kind==5?.8:kind==1?.55:.46-.10*grain;',
      fragNormal: 'if(kind==0||kind==2||kind==3)normal=bump(normal,.012*grain-.02*groove);',
      fragEmit: 'if(kind==4)totalEmissiveRadiance+=vec3(1.,.97,.9)*glint(normalize(vNormal))*mix(1.1,.28,uNight);' + MOON,
    });
    return { parts: [{ geo: k.done(), mat: m }], L: 1 };
  };
})();
