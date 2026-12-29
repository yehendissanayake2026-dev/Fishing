// The five bony fish: clown, tang, angel, tetra, butter. One loft + fin kit, one body shader and one fin shader;
// the species is a uniform (uKind), so the player waits for two programs only.
(() => {
  const { T, TAU, P, merge, mat, weld } = Tank;
  const KIND = { clown: 0, tang: 1, angel: 2, tetra: 3, butter: 4 };
  const FIN = { dorsal: 0, anal: 1, tail: 2, pectoral: 3, pelvic: 4, thread: 5, trail: 6 };
  const lerp = (a, b, t) => a + (b - a) * t;
  // '#hex' -> linear vec3 literal for GLSL
  const V = hex => { const c = new T.Color(hex); return `vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})`; };

  /* ---------- geometry kit ---------- */
  // Catmull-Rom through points of any dimension; t runs 0..1.
  function spline(pts, t) {
    const n = pts.length - 1, x = Math.min(t, .99999) * n, i = Math.floor(x), f = x - i;
    const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(n, i + 2)];
    return b.map((_, k) => .5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f ** 3));
  }

  // Height of the mouth line at z: it sinks toward the lips and curls up at the corner. The body shader has the same formula.
  const mouthY = ([c, y, slope], z) => y + slope * (z - c) - slope * .16 * Math.exp(-Math.max(0, z - c) / .05);

  // Body skin. prof: [z, top, bottom, half width] from nose to tail; the first and last point close to a tip.
  // uv = (0 nose .. 1 tail, -1 belly .. 1 back). lip: [height, depth, z] cuts the mouth into the silhouette along the painted line.
  function loft({ prof, rings, segs, pow = 1, lip }, mouth) {
    const S = Array.from({ length: rings + 1 }, (_, i) => { const p = spline(prof, i / rings); p[3] = Math.max(0, p[3]); return p; });
    const pos = [], uv = [], ix = [];
    S.forEach(([z, a, b, w], i) => {
      const end = i === 0 || i === rings, m = (a + b) / 2, h = (a - b) / 2;
      for (let j = 0; j < segs; j++) {
        const q = j / segs * TAU, s = Math.sin(q), c = Math.cos(q);
        const y = end ? m : m + h * c, x = end ? 0 : w * Math.sign(s) * Math.abs(s) ** pow;
        const cut = lip ? lip[1] * Math.exp(-(((y - mouthY(mouth, z)) / lip[0]) ** 2)) * Math.min(1, Math.max(0, (z - lip[2]) / (prof[0][0] - lip[2]))) : 0;
        pos.push(x, y, z - cut); uv.push(i / rings, c);
      }
      if (i) for (let j = 0; j < segs; j++) { const k = (j + 1) % segs, A = (i - 1) * segs, B = i * segs; ix.push(A + j, B + k, B + j, A + j, A + k, B + k); }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
    // The same profile as a function of z, used to root fins and eyes in the skin.
    const fine = Array.from({ length: 161 }, (_, i) => spline(prof, i / 160));
    const at = z => { let i = 1; while (i < 160 && fine[i][0] > z) i++; const A = fine[i - 1], B = fine[i], t = Math.min(1, Math.max(0, (A[0] - z) / (A[0] - B[0] || 1))); return A.map((v, k) => lerp(v, B[k], t)); };
    const side = (z, y) => { const [, a, b, w] = at(z), c = Math.min(1, Math.abs(y - (a + b) / 2) / ((a - b) / 2)); return w * Math.sqrt(1 - c * c) ** pow; };
    return { geo: P(weld(g), new T.Color(1, 1, 0)), at, side };
  }

  // Two domes set into the head. colour = (forward, up) position on the eye disc in radii, uv.x = 2 marks them for the shader.
  function eyes(body, { z, y, r, sink = .28, flat = .72, turn = .25 }, rings, segs) {
    return [-1, 1].map(s => {
      const n = new T.Vector3(s * Math.cos(turn), .1, Math.sin(turn)).normalize(), f = new T.Vector3(0, 1, 0).cross(n).multiplyScalar(s).normalize(), u = n.clone().cross(f).multiplyScalar(s);
      if (f.z < 0) f.negate(); if (u.y < 0) u.negate();
      const c = new T.Vector3(s * body.side(z, y), y, z).addScaledVector(n, -r * sink), pos = [], col = [], nor = [], ix = [];
      for (let j = 0; j <= rings; j++) for (let i = 0; i < segs; i++) {
        const a = j / rings * 1.65, q = i / segs * TAU, ex = Math.sin(a) * Math.cos(q), ey = Math.sin(a) * Math.sin(q);
        const p = c.clone().addScaledVector(n, Math.cos(a) * r * flat).addScaledVector(f, ex * r).addScaledVector(u, ey * r);
        const m = n.clone().multiplyScalar(Math.cos(a) / flat).addScaledVector(f, ex).addScaledVector(u, ey).normalize();
        pos.push(p.x, p.y, p.z); nor.push(m.x, m.y, m.z); col.push(ex, ey, 1);
        if (j) { const k = (i + 1) % segs, A = (j - 1) * segs, B = j * segs, t = s < 0 ? [[A + i, B + i, B + k], [A + i, B + k, A + k]] : [[A + i, B + k, B + i], [A + i, A + k, B + k]]; if (j > 1) ix.push(...t[0], ...t[1]); else ix.push(...t[0]); }
      }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(pos.flatMap((_, i) => i % 3 ? [] : [2, 0]), 2)); g.setIndex(ix);
      return g.toNonIndexed();
    });
  }

  // A fin: a curved sheet from root(s) to a smooth outline. uv = (kind * 2 + s, t), colour = (ray count / 50, length in cm, z of the root).
  function fin({ kind, root, tip, rays, len, cols = 18, rows = 5, bend = .1, camber = 0, map }) {
    const g = new T.PlaneGeometry(1, 1, cols, rows), a = g.attributes.position, u = g.attributes.uv, c = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      const s = u.getX(i), t = u.getY(i), r = root(s), e = map ? map(spline(tip, s), r) : [0, spline(tip, s)[1], spline(tip, s)[0]];
      // rays bow backward a little on their way out
      a.setXYZ(i, lerp(r[0], e[0], t) + camber * Math.sin(Math.PI * s) * t * (1.4 - t), lerp(r[1], e[1], t), lerp(r[2], e[2], t) + bend * Math.sin(Math.PI * t));
      u.setXY(i, kind * 2 + s, t); c.set([rays / 50, len, r[2]], i * 3);
    }
    g.computeVertexNormals(); g.setAttribute('color', new T.BufferAttribute(c, 3));
    return g.toNonIndexed();
  }
  // Fin along the back (up = 1) or the belly (up = -1), rooted a little under the skin.
  const ridge = (body, up, z0, z1, o) => fin({ ...o, root: s => { const z = lerp(z0, z1, s), p = body.at(z); return [0, p[up > 0 ? 1 : 2] - up * .07, z]; } });
  const caudal = (body, z, o) => { const [, a, b] = body.at(z), m = (a + b) / 2, h = (a - b) / 2 * .93; return fin({ kind: FIN.tail, bend: 0, camber: .05, ...o, root: s => [0, m + h * (1 - 2 * s), z] }); };
  // Side fins: tip points are [back, up] from the root, swung out from the body by `out` radians.
  const pair = (body, { z, y, h, out, tilt = 0, ...o }) => [-1, 1].map(s => fin({ kind: FIN.pectoral, bend: 0, cols: 9, rows: 4, ...o,
    camber: s * (o.camber ?? .08),
    root: q => { const yy = y + h * (.5 - q), zz = z - tilt * q; return [s * (body.side(zz, yy) - .035), yy, zz]; },
    map: ([b, v], r) => [r[0] + s * Math.sin(out) * b, y + v, z - Math.cos(out) * b] }));
  // A tapering ribbon through [x, y, z] points. kind thread hangs from the body; trail continues a fin tip and flutters on from it.
  function thread(pts, w, n = 10, kind = FIN.trail) {
    const g = new T.PlaneGeometry(1, 1, 1, n), a = g.attributes.position, u = g.attributes.uv, c = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      const s = u.getX(i), t = u.getY(i), p = spline(pts, t), k = (s - .5) * w * (1 - .62 * t) * Math.min(1, .15 + t * 5);
      a.setXYZ(i, p[0] + k * .5, p[1], p[2] + k); u.setXY(i, kind * 2 + s, t); c.set([.02, 2, 0], i * 3);
    }
    g.computeVertexNormals(); g.setAttribute('color', new T.BufferAttribute(c, 3)); return g.toNonIndexed();
  }

  /* ---------- shaders ---------- */
  // Core's fish motion only moves x by z; this tilts the normals to match, so light rolls along the swimming body.
  const BEND = /* glsl */`
    { float zz=position.z/uL,k=clamp((.5-zz)/1.7,0.,1.),b=k*k*(3.-2.*k),db=-6.*k*(1.-k)/1.7,a=aPh+zz*2.2;
      objectNormal.z-=objectNormal.x*.34*(cos(a)*2.2*b*b+sin(a)*2.*b*db);objectNormal=normalize(objectNormal); }`;
  const COMMON = /* glsl */`
    uniform int uKind;
    // 1 where d < 0, with an edge exactly one pixel soft at any distance
    float ins(float d){float w=max(fwidth(d),1e-4);return clamp(.5-d/w,0.,1.);}
    float ell(vec2 p,vec2 r){return (length(p/r)-1.)*min(r.x,r.y);}
    float cap(vec2 p,vec2 a,vec2 b,float ra,float rb){vec2 d=b-a;float h=clamp(dot(p-a,d)/dot(d,d),0.,1.);return length(p-a-d*h)-mix(ra,rb,h);}`;

  // Sun (or moon) colour at this depth, for light that has scattered through flesh or fin skin.
  const SUN = /* glsl */`
      #if NUM_DIR_LIGHTS > 0
      vec3 sun=directionalLights[0].color*exp(-uSigma*clamp(36.-vW.y,0.,40.)*.6*inTank(vW))*BRDF_Lambert(diffuseColor.rgb)*mix(1.,2.1,uNight);
      #else
      vec3 sun=vec3(0.);
      #endif`;

  const BODY = {
    vertHead: 'uniform float uL;', vertNormal: BEND,
    fragHead: COMMON + /* glsl */`
    uniform sampler2D uScN,uScO;uniform vec4 uEye,uMouth,uGill,uSkin;uniform vec3 uIris;
    float sMask,sH,gloss,metal,irid,groove,pale;vec3 glow;vec2 suv;
    // y of the mouth line at z
    float mouthY(float z){float d=z-uMouth.x;return uMouth.y+uMouth.z*(d-.16*exp(-max(0.,d)/.05));}
    vec3 skin(vec2 p,float ht){float j=vSeed-.5;vec3 c;
      float wob=.05*(vnoise(vec3(p*3.,vSeed*9.))-.5);
      if(uKind==0){ // clownfish
        c=mix(${V('#ff9226')},${V('#fb5608')},smoothstep(-.5,.9,ht+j*.5));c=mix(c,${V('#ffa53c')},smoothstep(1.05,1.45,p.x)*.55+smoothstep(-.55,-1.,ht)*.4);
        float a=abs(p.x-.56-.10*p.y*p.y+.05*p.y)-.135-.03*p.y,b=abs(p.x+.22-.27*exp(-p.y*p.y*14.)-j*.06)-.135-.05*exp(-p.y*p.y*14.),d=abs(p.x+1.10)-.085;
        d=min(min(a,b),d)+wob;float e=.045+.03*vSeed;
        c=mix(c,${V('#17100e')},ins(d-e));c=mix(c,${V('#fbf8f2')}*(.92+.08*ht),ins(d));irid*=1.-.4*ins(d);pale=ins(d);}
      else if(uKind==1){ // blue tang
        c=mix(${V('#2f86ff')},${V('#0a44e8')},smoothstep(-.8,.9,ht+j*.3));c=mix(c,${V('#4aa0ff')},smoothstep(-.55,-1.,ht)*.45);
        vec2 q=p-vec2(-.42,.30);q=vec2(q.x*.985-q.y*.17,q.y*.985+q.x*.17);
        float d1=ell(q,vec2(1.18,.52)),d2=cap(p,vec2(-.1,.56),vec2(1.42,.40),.25,.09),sm=max(.28-abs(d1-d2),0.)/.28,d=min(d1,d2)-sm*sm*.07;d=min(d,cap(p,vec2(-1.1,.12),vec2(-1.75,.0),.34,.26));
        vec2 h=p-vec2(.02,.17);h=vec2(h.x*.97-h.y*.24,h.y*.97+h.x*.24);
        d=max(d,-ell(h,vec2(.56,.23+.03*j)))+wob;float k=ins(d);c=mix(c,${V('#0a0d2c')},k);
        float y=max(p.x+1.02+j*.1,abs(p.y)-(-1.02-p.x)*.42)+wob*.5;c=mix(c,${V('#ffc90e')},ins(y));}
      else if(uKind==2){ // angelfish
        c=mix(${V('#cfe6fb')},${V('#b9c6b4')},smoothstep(.45,1.05,ht));c=mix(c,${V('#e6f3ff')},smoothstep(-.2,-.9,ht));
        c=mix(c,${V('#f2bd4c')},smoothstep(.6,1.1,p.x)*smoothstep(.1,.9,ht)*.55);pale=.4;
        float bow=.09*p.y*p.y,w=1.+.3*j;
        float d=min(abs(p.x-.86+bow*1.6)-.07*w,abs(p.x-.10+bow)-.095*w);d=min(d,abs(p.x+.62-bow*.6)-.125*w);d=min(d,abs(p.x+1.2)-.045);
        c=mix(c,${V('#191b22')},ins(d+wob*1.4)*.96);metal=.22*(1.-ins(d));}
      else if(uKind==3){ // neon tetra
        c=mix(${V('#e6efe4')},${V('#4b6a4a')},smoothstep(.35,.8,ht));
        // The silver sac of the gut shows through the clear belly wall.
        float sac=1.-smoothstep(.75,1.05,length((p-vec2(.2,-.09))/vec2(.3,.14)));c=mix(c*vec3(1.,.95,.88),${V('#fbfcf6')},sac);metal=.5*sac;
        float red=max(p.x-.12-.25*p.y,p.y-.015)+wob*.3;c=mix(c,${V('#ff1f16')},ins(red)*.96);
        float mid=.075+.03*p.x,hw=(.052*smoothstep(-.72,-.35,p.x)+.012)*smoothstep(.80,.62,p.x),s=ins(abs(p.y-mid)-hw);
        vec3 neon=mix(${V('#0f6cff')},${V('#1fe6ff')},smoothstep(-.05,.06,p.y-mid+.02*sin(p.x*9.+vSeed*6.)));c=mix(c,neon,s);
        glow=neon*s;irid=mix(irid*smoothstep(.55,.35,p.x),.35,s);metal=mix(metal,.25,s);c=mix(c,${V('#26402f')},ins(mid+hw+.012-p.y)*.55);}
      else { // butterflyfish
        c=mix(${V('#ffd410')},${V('#ffa800')},smoothstep(-.1,1.,ht+j*.3));c=mix(c,${V('#fff0a0')},smoothstep(-.45,-1.,ht)*.35);
        // Fine darker chevrons follow the scale rows.
        float ch=abs(fract((p.x*.8+abs(p.y+.05)*1.1)*4.2)-.5);c=mix(c,${V('#d97800')},(1.-smoothstep(.04,.13,ch))*.42*smoothstep(.75,.45,p.x)*smoothstep(-.95,-.7,p.x));
        c=mix(c,${V('#fbf3d6')},smoothstep(.93,1.12,p.x));float t=p.x-.86+.10*p.y*p.y-.10*p.y;
        c=mix(c,${V('#fff8e2')},ins(abs(t+.0)-.185+wob));c=mix(c,${V('#12100f')},ins(abs(t)-.115-.03*j+wob));
        c=mix(c,${V('#171310')},ins(abs(p.x+1.08)-.09+wob));}
      return c;}`,
    fragColor: /* glsl */`
    vec2 fp=vP.zy;float ht=vUv0.y;bool isEye=vUv0.x>1.5;glow=vec3(0.);gloss=.34;metal=0.;irid=uSkin.w;groove=0.;pale=0.;sMask=0.;sH=.5;
    vec3 Vv=normalize(vViewPosition),Vo=vec3(dot(Vv,vNx),dot(Vv,vNy),dot(Vv,vNz));
    if(isEye){
      // The iris lies under the clear cornea: shift it with the view so the eye has depth.
      vec2 e=vColor.xy,d=e-Vo.zy/max(abs(Vo.x),.45)*.16*(1.-dot(e,e)*.7);float r=length(d*vec2(1.,1.05)),an=atan(d.y,d.x);
      float fib=.5+.5*sin(an*23.+3.*sin(an*5.+vSeed*9.));vec3 ir=uIris*(.55+.45*fib)*mix(1.35,.55,smoothstep(.5,.82,r))*(1.-.35*d.y);
      float pu=uEye.w;vec3 c=mix(ir,uIris*1.5+.05,smoothstep(.06,.0,abs(r-pu-.05))*.8);c=mix(c,vec3(.006,.008,.012),ins(r-pu));
      c=mix(c,vec3(.02,.018,.018),smoothstep(.80,.90,length(e)));diffuseColor.rgb=c;gloss=.09;irid=0.;
    }else{
      vec3 c=skin(fp,ht);
      suv=fp/uSkin.x;float head=uGill.x-uGill.z*sqrt(max(0.,1.-pow((fp.y-uGill.y)/uGill.w,2.)));
      sMask=smoothstep(head+.12,head-.12,fp.x)*smoothstep(.25,.6,abs(vN0.x));sH=texture2D(uScO,suv).a;
      c*=1.+uSkin.z*sMask*(sH-.42)*(1.-.6*pale);
      // gill cover: a soft lip with shade behind it
      float gd=fp.x-head,gm=smoothstep(1.,.35,abs(fp.y-uGill.y)/uGill.w);groove=gm*(smoothstep(.0,.05,gd)*smoothstep(.22,.05,gd)*.5-exp(-pow((gd+.012)/.022,2.)));
      c*=1.-gm*(.34*exp(-pow((gd+.014)/.02,2.))+.22*smoothstep(-.16,-.01,gd)*step(gd,0.));
      // mouth line and lips
      float my=fp.y-mouthY(fp.x),mm=smoothstep(uMouth.x-.015,uMouth.x+.03,fp.x),ml=exp(-pow(my/uMouth.w,2.));
      c*=1.-.86*mm*ml;groove-=mm*ml*.25;c=mix(c,c*1.18+.02,mm*exp(-pow((abs(my)-uMouth.w*2.6)/(uMouth.w*1.4),2.))*.5);
      // eye socket and nostril
      float er=length(fp-uEye.xy)/uEye.z;c*=1.-.5*smoothstep(1.28,.98,er);groove+=.5*exp(-pow((er-1.3)/.16,2.));
      float no=length(fp-uEye.xy-vec2(1.75,.25)*uEye.z)/uEye.z;c*=1.-.4*smoothstep(.13,.06,no)*smoothstep(.45,.7,abs(vN0.x));
      c*=mix(.94,1.06,vSeed)*(.80+.20*smoothstep(-1.05,-.3,ht)+.06);diffuseColor.rgb=c*min(1.,.8/dot(c,vec3(.2126,.7152,.0722)));
      gloss=mix(.36,.30+.25*(1.-sH),sMask);
    }`,
    fragRough: 'roughnessFactor=gloss;metalnessFactor=metal;',
    fragNormal: /* glsl */`
    if(!isEye){vec3 o=texture2D(uScN,suv).xyz*2.-1.;normal=normalize(normal+(vNz*o.x+vNy*o.y)*uSkin.y*sMask);}vec3 nb=bump(normal,groove*.022);if(!isEye)normal=nb;`,
    fragEmit: /* glsl */`
    if(isEye){ // window reflection that stays put on the wet cornea, whatever the light does
      vec3 R=reflect(-Vv,normal);float a=smoothstep(.945,.965,dot(R,normalize(vec3(-.42,.62,.66)))),b=smoothstep(.93,1.,dot(R,normalize(vec3(.5,-.45,.74))));
      totalEmissiveRadiance+=vec3(1.,.98,.92)*(a*mix(1.05,.30,uNight)+b*mix(.10,.03,uNight));}
    totalEmissiveRadiance+=glow*mix(.10,.80,uNight);`,
    // Scales and mucus split reflected light into colours that slide with the view angle.
    fragLight: /* glsl */`
    {
      // The sun stands almost overhead, so a flank gets little of it. Flesh carries light round the curve, and bright sand throws some back up.
      ${SUN}
      float nl=dot(normal,(viewMatrix*vec4(uSunDir,0.)).xyz),wr=saturate((nl+.7)/1.7),up=dot(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz);
      reflectedLight.directDiffuse+=sun*(max(0.,wr*wr-saturate(nl))*.95+(.5-.5*up)*vec3(.17,.14,.10));
      reflectedLight.indirectDiffuse*=vec3(1.5,1.4,1.25);
      // Soft shoulder, so the submarine's lamp cannot burn a fish out.
      vec3 dd=reflectedLight.directDiffuse,ss=reflectedLight.directSpecular;
      reflectedLight.directDiffuse=dd/(1.+max(0.,max(dd.r,max(dd.g,dd.b))-.85)*.7);reflectedLight.directSpecular=ss/(1.+max(ss.r,max(ss.g,ss.b))*.5);
      #ifdef USE_CLEARCOAT
      if(!isEye)clearcoatSpecularDirect/=1.+clearcoatSpecularDirect.g*1.2;
      #endif
      float nv=saturate(dot(normal,Vv));vec3 ir=.5+.5*cos(6.2832*(nv*1.15+ht*.22+sH*.25*sMask+vSeed*.3)+vec3(.4,2.4,4.3));
      reflectedLight.directSpecular*=mix(vec3(1.),ir*2.,irid);reflectedLight.indirectSpecular*=mix(vec3(1.),ir*2.2,irid);
      // Rows of scales flash as the flank turns through one angle.
      float fl=max(0.,1.-abs(nv-.62-.45*(sH-.5))*4.);reflectedLight.directDiffuse+=sun*ir*fl*fl*irid*(.2+.55*sMask);
      reflectedLight.indirectDiffuse+=ir*irid*(1.-nv)*nv*reflectedLight.indirectDiffuse*1.6; }`,
  };

  const FINS = {
    vertHead: 'uniform float uL;', vertNormal: BEND,
    // Flutter is zero at the root, so a fin can never leave the body. Side fins row, the others ripple.
    vert: /* glsl */`
    { float kd=floor(uv.x*.5+.001),t=uv.y,sd=sign(position.x);
      if(kd==${FIN.pectoral}.){float a=sin(aPh*.8+1.);transformed.x+=sd*t*(.10+.13*a)*uL*.5;transformed.z+=t*a*.05*uL;}
      else{t+=step(5.5,kd);transformed.x+=sin(aPh*1.1+position.z/uL*3.-t*2.2)*t*t*(kd==${FIN.thread}.?.10:.05)*uL;} }`,
    fragHead: COMMON + 'float ray,fA,see;',
    fragColor: /* glsl */`
    float kd=floor(vUv0.x*.5+.001),s=vUv0.x-kd*2.,t=vUv0.y,N=floor(vColor.r*50.+.5),len=vColor.g,rz=vColor.b;vec3 c;
    // Rays: bony struts that fork toward the edge; they fade out before they get finer than a pixel.
    float x=s*N,fw=fwidth(x),a1=abs(fract(x)-.5)*2.,fk=smoothstep(.45,.75,t),a2=abs(fract(x+.22*fk)-.5)*2.,a3=abs(fract(x-.22*fk)-.5)*2.;
    ray=mix(a1,max(a2,a3),fk);ray=smoothstep(.62,.95,ray)*smoothstep(.9,.35,fw);
    // Skin between the rays is cut back a little: the scalloped edge.
    float sc=kd>4.5?0.:min(.016/len,.045)*(.6+t)*(kd<2.?.6:1.),e=1.-sc*(.5+.5*cos(3.1416*a1))*smoothstep(.9,.35,fw)-sc*.4*vnoise(vec3(s*N*.6,kd,vSeed*30.));
    float side=(kd==${FIN.tail}.||kd==${FIN.pectoral}.||kd==${FIN.pelvic}.)?min(s,1.-s)*len*.9:9.,rim=min((mix(1.-sc*.5,e,.35)-t)*len,side);float thick=1.,j=vSeed-.5;
    if(uKind==0){c=mix(${V('#ff9a2e')},${V('#ff640c')},smoothstep(.0,.7,t));
      if(kd==0.)c=mix(c,${V('#f6f2ea')},ins(max(abs(rz+.20)-.10,t-.42+.2*a1)));
      c=mix(c,${V('#17100e')},ins(rim-.115-.03*vSeed));c=mix(c,${V('#dfe9ee')},ins(max(rim,(e-t)*len)-.02)*.7);}
    else if(uKind==1){c=mix(${V('#1a4df0')},${V('#2f86ff')},t);
      if(kd<2.)c=mix(c,${V('#0a0d2c')},ins(rim-.07));
      if(kd==2.){c=mix(${V('#ffc90e')},${V('#ffe04a')},t);c=mix(c,${V('#0a0d2c')},ins(min(s,1.-s)-.10-.03*t));}
      if(kd==3.)c=mix(c,${V('#ffd21f')},smoothstep(.35,.7,t));}
    else if(uKind==2){c=mix(${V('#e6f2fa')},${V('#dcf0fb')},t);thick=.5;
      if(kd<2.){float b=min(abs(rz-.06)-.12,abs(rz+.62)-.17);float k=ins(b+.03*(ray-.5));c=mix(c,${V('#17191f')},k*.95);thick+=.5*k;c=mix(c,${V('#b98d3c')},.35*smoothstep(.6,.0,t)*step(kd,.5));}
      if(kd==2.)c=mix(c,${V('#5d6266')},.55*smoothstep(.12,.0,abs(fract(t*4.2+.12*a1)-.5)));
      if(kd>2.)thick=.5;if(kd>4.5)thick=1.;}
    else if(uKind==3){c=mix(${V('#e9f3ec')},${V('#f7fbf4')},t);thick=.5;if(kd==2.)c=mix(c,${V('#ff5a48')},.75*(1.-smoothstep(.0,.65,t)));}
    else{c=mix(${V('#ffc810')},${V('#ff9200')},smoothstep(.1,.8,t));
      if(kd<2.){c=mix(c,${V('#17120f')},ins(abs(rim-.085)-.028));c=mix(c,${V('#fff6d8')},ins(rim-.035)*.8);}
      if(kd==2.){c=mix(${V('#ffd21c')},${V('#fff3c0')},smoothstep(.35,.5,t));c=mix(c,${V('#17120f')},ins(abs(t-.55)-.045));thick=.75;}
      if(kd>2.){c=${V('#ffd040')};thick=kd==4.?1.:.5;}}
    c=mix(c*.86,min(c*1.18+.015,.82),ray);c*=.72+.28*smoothstep(0.,.22,t);c*=mix(.94,1.06,vSeed);diffuseColor.rgb=c*min(1.,.8/dot(c,vec3(.2126,.7152,.0722)));
    // The cut edge is dropped where a fin is seen edge-on or from afar; there it would only break the fin into specks.
    see=(1.-thick)*(1.-max(ray*.7,1.-smoothstep(0.,.3,t)))*smoothstep(.14,.05,fwidth(t)); // solid from afar, to keep the silhouette
    fA=max(ins(t-e),smoothstep(.05,.16,fwidth(t)));if(fA<.12)discard;`,
    fragRough: 'roughnessFactor=mix(.5,.34,ray);',
    // Rounded rays: tilt the normal along the direction in which s grows. (bump() would break such thin lines into dots.)
    fragNormal: `{ vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition);vec3 ts=px*dFdx(s)+py*dFdy(s);
      float k=mix(sin(6.2832*x),.5*(sin(6.2832*(x+.22*fk))+sin(6.2832*(x-.22*fk))),fk);normal=normalize(normal-normalize(ts+1e-9)*k*.42*smoothstep(.8,.3,fw)); }`,
    fragLight: `{ ${SUN}
      vec3 dd=reflectedLight.directDiffuse+sun*.22;reflectedLight.directDiffuse=dd/(1.+max(0.,max(dd.r,max(dd.g,dd.b))-.8)*.8);reflectedLight.indirectDiffuse*=1.3;reflectedLight.directSpecular*=.45; }`,
    // Clear skin covers only some of a pixel's samples (alpha to coverage): true see-through without blending or sorting the copies.
    // Whole quarters only: drivers dither anything between, which shows as a weave.
    fragOut: 'gl_FragColor.a=floor(fA*(1.-see)*4.+.5)*.25;',
  };

  /* ---------- putting a fish together ---------- */
  // skin: scale tile in cm, scale relief, scale shading, iridescence. gill: z, y, bulge back, half height. mouth: corner z, y, slope, width.
  function make(id, L, d) {
    Tank.reseed(900 + KIND[id]);
    const body = loft(d.loft, d.mouth), sc = Tank.tex.scales, uL = { value: L }, uKind = { value: KIND[id] }, four = a => ({ value: new T.Vector4(...a) }), e = d.eye;
    const skinGeo = merge([body.geo, ...eyes(body, e, ...(d.eyeGrid || [6, 18]))]), finGeo = merge(d.fins(body));
    // Core prints L into the motion code, which would give every species its own program. Printing a uniform's name instead shares one.
    const swim = { move: 'fish', L: { toFixed: () => 'uL' } };
    const skin = mat({ vertexColors: true, roughness: .35, clearcoat: d.wet ?? .4, clearcoatRoughness: .27 }, { ...swim, ...BODY,
      uniforms: { uL, uKind, uScN: { value: sc.normalMap }, uScO: { value: sc.ormMap }, uEye: four([e.z, e.y, e.r, e.pupil]), uMouth: four(d.mouth), uGill: four(d.gill), uSkin: four(d.skin), uIris: { value: new T.Color(e.iris) } } });
    const web = mat({ vertexColors: true, side: T.DoubleSide, roughness: .45, alphaToCoverage: true }, { ...swim, ...FINS, trans: d.trans, uniforms: { uL, uKind } });
    // The logbook frames an animal by the sphere of its first part, so that sphere must hold the fins too.
    finGeo.computeBoundingBox(); skinGeo.computeBoundingBox();
    const all = skinGeo.boundingBox.clone().union(finGeo.boundingBox).getBoundingSphere(new T.Sphere()); all.radius *= .8;
    skinGeo.computeBoundingSphere = function () { this.boundingSphere = all.clone(); };
    return { parts: [{ geo: skinGeo, mat: skin }, { geo: finGeo, mat: web }], L };
  }

  Tank.build.clown = () => make('clown', 1.5, {
    loft: { rings: 44, segs: 32, pow: .95, lip: [.035, .06, 1.24], prof: [[1.5, -.08, -.08, 0], [1.485, .05, -.21, .13], [1.41, .19, -.34, .24], [1.18, .44, -.51, .365], [.75, .64, -.64, .44], [.3, .75, -.73, .48], [-.2, .74, -.72, .45], [-.65, .58, -.58, .34], [-1.0, .39, -.4, .21], [-1.25, .3, -.31, .12], [-1.42, .29, -.3, .06], [-1.46, 0, 0, 0]] },
    eye: { z: 1.02, y: .17, r: .215, pupil: .6, iris: '#e8801c', turn: .48, sink: .2 }, mouth: [1.2, -.03, -.36, .015], gill: [.82, -.08, .24, .5], skin: [1.15, .34, .30, .28], trans: '#ff8a30',
    fins: b => [
      ridge(b, 1, .62, -1.12, { kind: 0, rays: 20, len: .5, cols: 26, tip: [[.5, .82], [.3, 1.04], [0, 1.1], [-.3, 1.0], [-.55, .95], [-.85, 1.06], [-1.2, 1.02], [-1.42, .78], [-1.36, .5]], camber: .04 }),
      ridge(b, -1, -.35, -1.12, { kind: 1, rays: 12, len: .5, cols: 14, tip: [[-.42, -.86], [-.7, -1.06], [-1.05, -1.06], [-1.34, -.84], [-1.34, -.5]], camber: -.04 }),
      caudal(b, -1.36, { rays: 14, len: .85, cols: 18, tip: [[-1.5, .4], [-1.85, .6], [-2.16, .5], [-2.3, .2], [-2.32, -.05], [-2.28, -.28], [-2.12, -.54], [-1.84, -.62], [-1.5, -.42]] }),
      ...pair(b, { z: .5, y: -.16, h: .34, out: .62, rays: 13, len: .75, cols: 12, tip: [[.12, .22], [.42, .4], [.72, .3], [.84, 0], [.74, -.3], [.44, -.42], [.14, -.24]] }),
      ...pair(b, { kind: 4, z: .42, y: -.6, h: .1, out: .3, tilt: .14, rays: 7, len: .6, cols: 7, tip: [[.1, -.2], [.4, -.56], [.66, -.56], [.62, -.24], [.3, -.05]] })],
  });

  Tank.build.tang = () => make('tang', 2, {
    loft: { rings: 46, segs: 30, pow: 1.1, lip: [.045, .022, 1.76], prof: [[2, -.17, -.17, 0], [1.985, -.08, -.27, .08], [1.91, .02, -.35, .14], [1.74, .27, -.45, .215], [1.4, .78, -.7, .34], [.87, 1.1, -.97, .42], [.3, 1.16, -1.09, .45], [-.25, 1.12, -1.06, .42], [-.8, .88, -.84, .32], [-1.25, .54, -.52, .2], [-1.55, .31, -.3, .13], [-1.8, .25, -.24, .08], [-1.95, .27, -.26, .05], [-2, 0, 0, 0]] },
    eye: { z: 1.32, y: .27, r: .205, pupil: .62, iris: '#d08a2c', turn: .4, sink: .2 }, mouth: [1.76, -.1, -.4, .013], gill: [1.12, -.04, .3, .58], skin: [.95, .22, .22, .30], trans: '#4d8cff',
    fins: b => [
      ridge(b, 1, 1.05, -1.5, { kind: 0, rays: 27, len: .5, cols: 28, tip: [[.95, 1.06], [.65, 1.36], [.2, 1.54], [-.3, 1.56], [-.8, 1.4], [-1.3, 1.12], [-1.72, .86], [-1.72, .5]], camber: .04 }),
      ridge(b, -1, .15, -1.5, { kind: 1, rays: 20, len: .45, cols: 20, tip: [[.05, -1.14], [-.2, -1.4], [-.65, -1.42], [-1.15, -1.14], [-1.66, -.82], [-1.7, -.48]], camber: -.04 }),
      caudal(b, -1.84, { rays: 16, len: 1.0, cols: 20, tip: [[-2.05, .36], [-2.5, .84], [-2.92, 1.04], [-2.74, .6], [-2.62, .2], [-2.6, 0], [-2.62, -.2], [-2.74, -.6], [-2.92, -1.04], [-2.5, -.84], [-2.05, -.36]] }),
      ...pair(b, { z: .74, y: -.12, h: .32, out: .55, rays: 14, len: .85, cols: 11, tip: [[.12, .22], [.5, .42], [.9, .34], [.92, .05], [.68, -.22], [.38, -.3], [.12, -.2]] }),
      ...pair(b, { kind: 4, z: .62, y: -.96, h: .05, out: .16, tilt: .16, rays: 6, len: .55, cols: 6, tip: [[.12, -.2], [.42, -.5], [.72, -.56], [.66, -.26], [.36, -.04]] })],
  });

  Tank.build.angel = () => make('angel', 1.4, {
    loft: { rings: 42, segs: 28, pow: 1.12, lip: [.04, .018, 1.22], prof: [[1.42, -.02, -.02, 0], [1.405, .06, -.11, .06], [1.33, .13, -.2, .11], [1.14, .32, -.37, .18], [.84, .70, -.64, .25], [.45, 1.04, -.96, .31], [.05, 1.2, -1.16, .32], [-.35, 1.12, -1.1, .27], [-.7, .8, -.82, .19], [-.98, .46, -.48, .13], [-1.18, .31, -.32, .08], [-1.33, .3, -.31, .04], [-1.37, 0, 0, 0]] },
    eye: { z: .86, y: .15, r: .18, pupil: .6, iris: '#f0941c', turn: .4, sink: .2 }, mouth: [1.23, .01, -.3, .012], gill: [.66, -.02, .24, .48], skin: [.95, .30, .30, .45], trans: '#cfe0d8',
    fins: b => [
      ridge(b, 1, .5, -1.1, { kind: 0, rays: 24, len: 1.6, cols: 32, rows: 8, bend: .16, tip: [[.42, 1.12], [.12, 1.6], [-.35, 2.2], [-.9, 2.8], [-1.55, 3.3], [-1.36, 2.6], [-1.16, 2.0], [-1.1, 1.5], [-1.22, 1.0], [-1.3, .56]], camber: .06 }),
      ridge(b, -1, .3, -1.1, { kind: 1, rays: 24, len: 1.6, cols: 32, rows: 8, bend: .16, tip: [[.22, -1.2], [-.05, -1.65], [-.45, -2.25], [-.95, -2.8], [-1.55, -3.3], [-1.36, -2.6], [-1.16, -2.0], [-1.1, -1.5], [-1.22, -1.0], [-1.3, -.56]], camber: -.06 }),
      caudal(b, -1.24, { rays: 16, len: 1.0, cols: 20, tip: [[-1.4, .4], [-1.9, .72], [-2.42, .98], [-2.3, .5], [-2.24, 0], [-2.3, -.5], [-2.42, -.98], [-1.9, -.72], [-1.4, -.4]] }),
      thread([[0, 3.0, -1.32], [.02, 3.32, -1.62], [.0, 3.55, -1.95], [-.04, 3.66, -2.3]], .11), thread([[0, -3.0, -1.32], [.02, -3.32, -1.62], [0, -3.55, -1.95], [-.04, -3.66, -2.3]], .11),
      thread([[0, .9, -2.3], [.02, 1.06, -2.6], [.0, 1.1, -3.0]], .1, 6), thread([[0, -.9, -2.3], [.02, -1.06, -2.6], [0, -1.1, -3.0]], .1, 6),
      ...[-1, 1].map(s => thread([[s * .08, -.92, .46], [s * .16, -1.5, .34], [s * .24, -2.1, .02], [s * .26, -2.6, -.42]], .11, 12, FIN.thread)),
      ...pair(b, { z: .38, y: -.14, h: .24, out: .6, rays: 11, len: .7, tip: [[.1, .17], [.42, .32], [.74, .26], [.78, .02], [.56, -.2], [.3, -.26], [.1, -.16]] })],
  });

  Tank.build.tetra = () => make('tetra', .85, {
    loft: { rings: 17, segs: 14, pow: 1, prof: [[.86, -.01, -.01, 0], [.82, .07, -.08, .06], [.68, .15, -.15, .11], [.45, .23, -.23, .155], [.15, .265, -.27, .165], [-.15, .235, -.25, .14], [-.42, .16, -.17, .09], [-.63, .105, -.11, .055], [-.78, .1, -.105, .03], [-.81, 0, 0, 0]] },
    eye: { z: .58, y: .06, r: .1, pupil: .56, iris: '#5fd0d8', turn: .15 }, eyeGrid: [3, 15], mouth: [.74, .0, -.25, .006], gill: [.44, -.02, .1, .17], skin: [.62, .2, .22, .5], wet: .5, trans: '#dff2e8',
    fins: b => [
      ridge(b, 1, .12, -.18, { kind: 0, rays: 9, len: .3, cols: 7, rows: 2, bend: .03, tip: [[.05, .34], [-.04, .54], [-.24, .5], [-.3, .3]] }),
      ridge(b, 1, -.46, -.54, { kind: 0, rays: 3, len: .1, cols: 3, rows: 1, bend: 0, tip: [[-.5, .17], [-.57, .22], [-.62, .15]] }),
      ridge(b, -1, -.08, -.56, { kind: 1, rays: 13, len: .22, cols: 8, rows: 2, bend: .03, tip: [[-.12, -.34], [-.22, -.46], [-.42, -.34], [-.62, -.24], [-.64, -.14]] }),
      caudal(b, -.73, { rays: 12, len: .4, cols: 12, rows: 2, tip: [[-.82, .14], [-1.0, .28], [-1.17, .35], [-1.07, .14], [-1.0, 0], [-1.07, -.14], [-1.17, -.35], [-1.0, -.28], [-.82, -.14]] }),
      ...pair(b, { z: .36, y: -.1, h: .08, out: .6, rays: 6, len: .25, cols: 4, rows: 2, camber: .02, tip: [[.05, .05], [.22, .08], [.28, -.03], [.16, -.1], [.05, -.06]] }),
      ...pair(b, { kind: 4, z: .12, y: -.25, h: .02, out: .2, tilt: .05, rays: 5, len: .2, cols: 3, rows: 2, camber: 0, tip: [[.05, -.06], [.16, -.19], [.24, -.17], [.12, -.02]] })],
  });

  Tank.build.butter = () => make('butter', 1.35, {
    loft: { rings: 46, segs: 28, pow: 1.1, lip: [.016, .018, 1.62], prof: [[1.72, -.12, -.12, 0], [1.71, -.07, -.17, .04], [1.63, -.035, -.2, .06], [1.46, .02, -.24, .085], [1.27, .13, -.34, .125], [1.07, .44, -.56, .185], [.74, .86, -.86, .26], [.3, 1.09, -1.06, .31], [-.15, 1.13, -1.09, .3], [-.55, 1.0, -.97, .24], [-.88, .7, -.68, .17], [-1.1, .36, -.36, .11], [-1.24, .27, -.27, .07], [-1.36, .27, -.27, .04], [-1.39, 0, 0, 0]] },
    eye: { z: .9, y: .15, r: .18, pupil: .62, iris: '#b87428', turn: .4, sink: .2 }, mouth: [1.6, -.085, -.35, .009], gill: [.66, -.08, .22, .46], skin: [.95, .32, .30, .22], trans: '#ffc21a',
    fins: b => [
      ridge(b, 1, .62, -1.12, { kind: 0, rays: 24, len: .5, cols: 28, tip: [[.56, 1.06], [.4, 1.34], [.1, 1.5], [-.3, 1.56], [-.72, 1.5], [-1.12, 1.26], [-1.4, .92], [-1.36, .48]], camber: .04 }),
      ridge(b, -1, -.05, -1.12, { kind: 1, rays: 18, len: .5, cols: 20, tip: [[-.12, -1.22], [-.38, -1.5], [-.76, -1.46], [-1.12, -1.2], [-1.38, -.88], [-1.34, -.46]], camber: -.04 }),
      caudal(b, -1.28, { rays: 14, len: .55, cols: 16, tip: [[-1.42, .34], [-1.62, .46], [-1.82, .48], [-1.84, .2], [-1.85, 0], [-1.84, -.2], [-1.82, -.48], [-1.62, -.46], [-1.42, -.34]] }),
      ...pair(b, { z: .4, y: -.16, h: .26, out: .6, rays: 12, len: .7, tip: [[.1, .18], [.42, .34], [.7, .26], [.74, 0], [.54, -.22], [.3, -.28], [.1, -.17]] }),
      ...pair(b, { kind: 4, z: .34, y: -.94, h: .05, out: .2, tilt: .14, rays: 6, len: .5, cols: 6, tip: [[.1, -.2], [.3, -.52], [.62, -.72], [.58, -.36], [.32, -.04]] })],
  });
})();
