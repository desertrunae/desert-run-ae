import * as THREE from './three.module.min.js';
import { GLTFLoader } from './gltf.js';
import { relief } from './terrain-data.js?v=fe4ce969b712';
import { loadHero, loadHeroInstance, cloneSkinned } from './hero.js?v=a2331e8f5865';
import { loadPeople, makePerson } from './people.js?v=cbe04cf4556c';
import { EffectComposer } from './pp/postprocessing/EffectComposer.js';
import { RenderPass } from './pp/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './pp/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from './pp/postprocessing/ShaderPass.js';
import { OutputPass } from './pp/postprocessing/OutputPass.js';

const $ = id => document.getElementById(id);
const nf = n => { try { return Math.floor(n).toLocaleString('ar-EG', { useGrouping: false }); } catch (e) { return String(Math.floor(n)); } };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/* ---------------- save ---------------- */
const SAVE_KEY = 'dune3d_v1';
const defSave = () => ({ pearls: 0, stage: 0, stageCount: 0, falcons: 0, owned: ['agal_black', 'bisht_none', 'ghutra_white'], eq: { agal: 'agal_black', bisht: 'bisht_none', ghutra: 'ghutra_white' }, started: false });
let save = defSave();
try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s && typeof s === 'object') save = Object.assign(defSave(), s); } catch (e) {}
const MSC = { sea: 0, dates: 0, race: 0, qahwa: 0 };
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }

/* ---------------- renderer ---------------- */
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 700);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2)), .19, .49, .93);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
{ // colour grade: richer saturation, gentle contrast, warm highlights / cool shadows, soft vignette
  const grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, sat: { value: 0.96 }, con: { value: 1.03 }, vig: { value: .07 } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform sampler2D tDiffuse;uniform float sat,con,vig;varying vec2 vUv;void main(){vec4 t=texture2D(tDiffuse,vUv);vec3 c=t.rgb;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,sat);c=(c-.5)*con+.5;c+=vec3(.0)*smoothstep(.45,1.,l);c+=vec3(.0)*(1.-smoothstep(0.,.35,l));float d=distance(vUv,vec2(.5));c*=1.-vig*smoothstep(.45,.95,d);gl_FragColor=vec4(clamp(c,0.,1.),t.a);}' });
  composer.addPass(grade);
}
function resize() { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const hemi = new THREE.HemisphereLight(0xd8e4ec, 0xd8c8a8, 0.95); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4e2, 1.05); scene.add(sun); scene.add(sun.target);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; sun.castShadow = true; sun.shadow.mapSize.set(matchMedia('(pointer:coarse)').matches ? 1024 : 2048, matchMedia('(pointer:coarse)').matches ? 1024 : 2048);
{ const sc = sun.shadow.camera; sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26; sc.near = 5; sc.far = 700; sun.shadow.bias = -.0008; sun.shadow.normalBias = .24; }
scene.fog = new THREE.Fog(0xd6dee2, 110, 460);

{ // image-based lighting: sky gradient -> PMREM so glossy/PBR models get real reflections and rim light
  const es = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: {}, vertexShader: 'varying vec3 v;void main(){v=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 v;void main(){float h=v.y;vec3 top=vec3(.28,.55,.95),hor=vec3(.99,.9,.78),gr=vec3(.58,.52,.43);vec3 c=h>0.?mix(hor,top,pow(h,.55)):mix(hor,gr,pow(-h,.4));float sunk=pow(max(dot(v,normalize(vec3(-.5,.6,-.4))),0.),64.);c+=vec3(1.,.85,.6)*sunk*6.;gl_FragColor=vec4(c,1.);}' });
  es.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(es, 0.02).texture; pm.dispose();
  scene.environmentIntensity = 0.9;
}

/* ---------------- terrain ---------------- */
const OA = { x: 72, z: -62 };           // oasis
const DR = { x: -40, z: 30, r: 16 };    // drift area
const GOLD = { x: -84, z: -78 };        // golden falcon rock
function hgt(x, z) {
  if (x > 3000) return 0;
  const r = Math.hypot(x, z);
  let h = 2.8 * Math.sin(x * .045 + 1.3) * Math.cos(z * .04) + 1.5 * Math.sin(x * .1 + z * .07 + 2) + .8 * Math.sin(z * .17 + x * .05) + 3 * Math.cos((x + z) * .025) + 2;
  const m1 = sstep(20, 42, r);
  const m2 = sstep(16, 30, Math.hypot(x - OA.x, z - OA.z));
  const m3 = sstep(DR.r + 6, DR.r + 20, Math.hypot(x - DR.x, z - DR.z));
  const m4 = sstep(5, 12, Math.hypot(x - GOLD.x, z - GOLD.z));
  const edge = 1 - sstep(125, 158, r);
  let v = h * m1 * m2 * m3 * edge * (0.35 + 0.65 * m4);
  { const sx = Math.max(-75, Math.min(20, x)), ms = 1 - sstep(9, 20, Math.hypot(x - sx, z - 85)); v = v * (1 - ms) + 1.3 * ms; }
  { const sx = Math.max(-36, Math.min(104, x)), ms = 1 - sstep(7, 16, Math.hypot(x - sx, z - 110)); v = v * (1 - ms) + 0.6 * ms; }
  { const sx = Math.max(14, Math.min(142, x)), ms = 1 - sstep(7, 16, Math.hypot(x - sx, z)); v = v * (1 - ms) + 0.95 * ms; }
  { const sz = Math.max(-52, Math.min(52, z)), ms = 1 - sstep(7, 16, Math.hypot(x - 112, z - sz)); v = v * (1 - ms) + 0.95 * ms; }
  { const sz = Math.max(-92, Math.min(-16, z)), ms = 1 - sstep(7, 16, Math.hypot(x, z - sz)); v = v * (1 - ms) + 1.1 * ms; }
  { const sx = Math.max(-52, Math.min(52, x)), ms = 1 - sstep(7, 16, Math.hypot(x - sx, z + 95)); v = v * (1 - ms) + 1.1 * ms; }
  { const ft = 1 - sstep(17, 30, Math.hypot(x + 62, z + 34)); v = v * (1 - ft) + 1.1 * ft; }
  return v - 3.4 * sstep(136, 160, x);
}
const inLane = (x, z, m = 14) => x > -75 - m && x < 20 + m && Math.abs(z - 85) < m;
const inDash = (x, z, m = 12) => x > -36 - m && x < 104 + m && Math.abs(z - 110) < m;
/* ---- triplanar PBR-ish detail from CC0 ambientCG textures ---- */
const texL = new THREE.TextureLoader();
const materialAssetVersion = {'aerial': '3b5103c27938', 'asphalt': 'c523d95267bc', 'bark': 'bfe02c46b892', 'canvascloth': '1d825b32fe01', 'canvasclothn': 'e4c419e4b9c2', 'curb': '48f029cc77b6', 'curbn': 'e0a5031d42da', 'facade': '3e5f7af00aac', 'facade1': '4e0aca5797c3', 'facade2': 'a170d5d73cd4', 'facade3': '709cc0177b55', 'facade_rough': '2deb415f89e6', 'leaf': 'c010b7925223', 'paving': '0deaea6652f7', 'pavingn': 'ad80a755a586', 'plaster': '3ed9d2707e06', 'ridge': '5f3d213fbf1a', 'ridgen': '8827a8281739', 'road': 'f875b98588aa', 'roadn': 'f4f8a6afd385', 'rock': 'd31feee295b2', 'sand': '05e3067fad04', 'sand2': '5b3735eacb5a', 'sand2n': '54da98b45f53', 'tiles': '7f6bfc1d12be'};
function loadTex(n, onLoad) { const u = './tex/' + n + '.jpg?v=' + (materialAssetVersion[n] || '2'), cb = typeof onLoad === 'function' ? onLoad : null, t = cb ? texL.load(u, cb) : texL.load(u); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; }
function triplanar(mat, map, scale, mixv, br = 1) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.tMap = { value: map }; sh.uniforms.tSc = { value: scale }; sh.uniforms.tMix = { value: mixv }; sh.uniforms.tBr = { value: br };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; uniform sampler2D tMap; uniform float tSc; uniform float tMix; uniform float tBr;').replace('#include <color_fragment>', '#include <color_fragment>\n{ vec3 n = abs(normalize(vWN)); n = n * n; n /= (n.x + n.y + n.z); vec3 t = texture2D(tMap, vWP.zy * tSc).rgb * n.x + texture2D(tMap, vWP.xz * tSc).rgb * n.y + texture2D(tMap, vWP.xy * tSc).rgb * n.z; float l = dot(t, vec3(.333)); diffuseColor.rgb *= mix(vec3(1.), t / max(l, .001) * (.55 + l * .9) * tBr, tMix); }');
  };
  mat.needsUpdate = true; return mat;
}
const TEX = { asphalt: loadTex('asphalt'), sand: loadTex('sand'), plaster: loadTex('plaster'), tiles: loadTex('tiles'), rock: loadTex('rock') };
const SAND2 = loadTex('sand2');   // Ground097: real desert wind-ripple sand (ambientCG CC0), one tile = 3.5m
const SAND2N = loadTex('sand2n'); SAND2N.colorSpace = THREE.NoColorSpace; SAND2N.repeat.set(94, 94);  // ripple normal map: 330m plane / 3.5m tile
const TEXF = ['facade1', 'facade2', 'facade3'].map(loadTex);
/* Real photo facades (ambientCG photogrammetry, CC0): world-space triplanar keeps window scale constant at any instance scale; roofs get plain concrete. */
function facadeTriplanar(mat, map, scale) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.tMap = { value: map }; sh.uniforms.tSc = { value: scale };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n{ vec4 _wp = vec4(transformed, 1.0); vec3 _wn = normal;\n#ifdef USE_INSTANCING\n _wp = instanceMatrix * _wp; _wn = mat3(instanceMatrix) * _wn;\n#endif\n vWP = (modelMatrix * _wp).xyz; vWN = normalize(mat3(modelMatrix) * _wn); }');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; uniform sampler2D tMap; uniform float tSc;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n{ vec3 n = abs(normalize(vWN)); n = n * n; n /= (n.x + n.y + n.z); vec3 tx = texture2D(tMap, vWP.zy * tSc).rgb; vec3 tz = texture2D(tMap, vWP.xy * tSc).rgb; vec3 t = tx * n.x + vec3(.70, .68, .64) * n.y + tz * n.z; float ao = .72 + .28 * smoothstep(0., 2.2, vWP.y); float fl = .96 + .04 * sin(floor(vWP.y / 3.2) * 12.9898); diffuseColor.rgb *= t * ao * fl; }');
  };
  mat.needsUpdate = true; return mat;
}
const facadeMats = TEXF.map((t, i) => { t.anisotropy = 8; return facadeTriplanar(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: [.32, .48, .55][i], metalness: [.18, .08, .05][i], envMapIntensity: [1.15, .85, .7][i] }), t, [1 / 30, 1 / 24, 1 / 36][i]); });
const matTower = facadeMats[1];
const facadeTints = [0xffffff, 0xfbf7ef, 0xf2f5f7, 0xf7f2e8].map(c => new THREE.Color(c));
const SIZE = 330, SEG = 100;
const tg = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); tg.rotateX(-Math.PI / 2);
{
  const p = tg.attributes.position, cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = hgt(x, z); p.setY(i, h);
    const sl = hgt(x + 1, z) - hgt(x - 1, z);
    const t = clamp((h + 3) / 11, 0, 1);
    let r = lerp(.72, .83, t) - sl * .035, g = lerp(.71, .84, t) - sl * .035, b = lerp(.70, .78, t) - sl * .03;
    if (h < -0.1) { const w = clamp((-0.1 - h) / 1.2, 0, 1); r = lerp(r, .16, w); g = lerp(g, .62, w); b = lerp(b, .72, w); }
    cols[i * 3] = r; cols[i * 3 + 1] = g; cols[i * 3 + 2] = b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  tg.computeVertexNormals();
}
const ground = new THREE.Mesh(tg, triplanar(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96, metalness: 0, envMapIntensity: .25, normalMap: SAND2N, normalScale: new THREE.Vector2(1.1, 1.1) }), SAND2, .286, .95, 1)); ground.receiveShadow = true;
scene.add(ground);
const farMat = new THREE.MeshLambertMaterial({ color: 0xdcc9a4 });
for (const [x0, x1, z0, z1] of [[-1264, 136, -1200, 1200], [136, 1336, 210, 1200], [136, 1336, -1200, -210]]) { const f = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), farMat); f.position.set((x0 + x1) / 2, -0.15, (z0 + z1) / 2); scene.add(f); }

/* ---------------- geometry helpers ---------------- */
function part(geom, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(m);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}
function merge(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); o += g.attributes.position.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return m;
}

const matV = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const matCity = triplanar(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: .82, metalness: 0, envMapIntensity: .8 }), TEX.plaster, .16, .75);
const matP = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x4a4540 });
const BOX = new THREE.BoxGeometry(1, 1, 1), CYL6 = new THREE.CylinderGeometry(1, 1, 1, 6), CYL8 = new THREE.CylinderGeometry(1, 1, 1, 8), CONE4 = new THREE.ConeGeometry(1, 1, 4), SPH = new THREE.SphereGeometry(1, 8, 6);
const box = (w, h, d, c, x, y, z, rx, ry, rz) => part(BOX, c, x, y, z, rx, ry, rz, w, h, d);
const cyl = (r, h, c, x, y, z, rx, ry, rz, seg6) => part(seg6 ? CYL6 : CYL8, c, x, y, z, rx, ry, rz, r, h, r);
const sph = (r, c, x, y, z, sx = 1, sy = 1, sz = 1) => part(SPH, c, x, y, z, 0, 0, 0, r * sx, r * sy, r * sz);

const colliders = []; // {x,z,r}

/* ---------------- flag texture ---------------- */
function flagTex() {
  const c = document.createElement('canvas'); c.width = 192; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = '#00732f'; g.fillRect(0, 0, 192, 32); g.fillStyle = '#fff'; g.fillRect(0, 32, 192, 32); g.fillStyle = '#000'; g.fillRect(0, 64, 192, 32);
  g.fillStyle = '#ff0000'; g.fillRect(0, 0, 48, 96);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function checkTex(c1, c2) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64); g.fillStyle = c1;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) g.fillRect(x * 8, y * 8, 8, 8);
  g.strokeStyle = c2; g.lineWidth = 2; g.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
const FLAGTEX = flagTex();

/* ---------------- village ---------------- */
const village = new THREE.Group(); scene.add(village);
const canvasCloth = loadTex('canvascloth'), canvasClothN = loadTex('canvasclothn'); canvasClothN.colorSpace = THREE.NoColorSpace;
const fabricPaint = color => new THREE.MeshStandardMaterial({ color, map: canvasCloth, normalMap: canvasClothN, normalScale: new THREE.Vector2(.54,.54), side: THREE.DoubleSide, roughness: .94, envMapIntensity: .32 });
const tentPole = facadeTriplanar(new THREE.MeshStandardMaterial({ color: 0xb68b60, roughness: .92, envMapIntensity: .3 }), loadTex('bark'), 1.6);
const darkTent = fabricPaint(0x30221c);
const shopWood = new THREE.MeshStandardMaterial({ color: 0x654633, roughness: .81, envMapIntensity: .38 });
function textileSurface(fn, nu, nv, uScale, vScale) {
  const p=[],uv=[],is=[];
  for(let j=0;j<=nv;j++) for(let i=0;i<=nu;i++) { const u=i/nu,v=j/nv; p.push(...fn(u,v)); uv.push(u*uScale,v*vScale); }
  for(let j=0;j<nv;j++) for(let i=0;i<nu;i++) { const a=j*(nu+1)+i,b=a+nu+1; is.push(a,b,a+1,a+1,b,b+1); }
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(p,3)); g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); g.setIndex(is); g.computeVertexNormals(); return g;
}
function makeTent(color, stripe, scale = 1, shop=false) {
  const g=new THREE.Group(); g.scale.setScalar(scale);
  const main=fabricPaint(color), edge=fabricPaint(stripe);
  const r=shop?3.23:2.50, E=shop?2.52:2.13, peak=shop?4.15:3.40;
  const corners=[[-r,-r],[r,-r],[r,r],[-r,r]];
  const cloth=(geo,mat)=>{const m=new THREE.Mesh(geo,mat); m.castShadow=true; m.receiveShadow=true; g.add(m); };
  const rod=(a,b,thick,mat)=>{const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b),D=B.clone().sub(A); const m=new THREE.Mesh(new THREE.CylinderGeometry(thick,thick,D.length(),8),mat); m.position.copy(A).lerp(B,.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),D.normalize()); m.castShadow=true; g.add(m);};
  corners.forEach((a,i)=>{
    const b=corners[(i+1)%4];
    const roof=(u,v)=>{const x=lerp(a[0],b[0],u),z=lerp(a[1],b[1],u),sag=Math.sin(Math.PI*u);return[x*(1-v),lerp(E,peak,v)-sag*(.13*(1-v)+.10*Math.sin(v*Math.PI))+.012*Math.sin(u*76)*(1-v),z*(1-v)];};
    cloth(textileSurface(roof,28,12,6.5,4),main);
    cloth(textileSurface((u,v)=>{const x=lerp(a[0],b[0],u),z=lerp(a[1],b[1],u);return[x*(1+.018*v),roof(u,0)[1]-.18*v-.027*Math.sin(26*u)*v,z*(1+.018*v)];},30,3,6.5,.32),edge);
    const front=i===2;
    const panels=front?[[0,.30],[.70,1]]:[[0,1]];
    for (const [lo,hi] of panels) cloth(textileSurface((s,v)=>{const u=lerp(lo,hi,s), x=lerp(a[0],b[0],u),z=lerp(a[1],b[1],u), sag=.038*Math.sin(u*57)*Math.sin(v*Math.PI)+.028*Math.sin(u*102)*v;return[x*(.992+sag),lerp(roof(u,0)[1]-.07,.14,v),z*(.992+sag)];},28,10,5*(hi-lo),3.1),i===0?darkTent:main);
    rod([a[0]*.98,.05,a[1]*.98],[a[0]*.98,E+.08,a[1]*.98],.05,tentPole);
    rod([a[0],E-.24,a[1]],[a[0]*1.13,.08,a[1]*1.13],.012,darkTent);
  });
  rod([0,.05,0],[0,peak+.15,0],.054,tentPole);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(r*1.94,r*1.94).rotateX(-Math.PI/2),fabricPaint(shop?0x5c4741:0x766252)); floor.position.y=.035; floor.receiveShadow=true; g.add(floor);
  return g;
}
const tentDefs = [
  [-14, 8, 0xe8d3a5, 0x2b7a4b, 1], [11, -9, 0xf2e3c3, 0x1a1a1a, 1.05], [14, 6, 0xe8d3a5, 0xc2571a, .95], [0, -16, 0xf4ead0, 0x2b7a4b, 1.1]
];
tentDefs.forEach(([x, z, c, s, sc], i) => {
  const t = makeTent(c, s, sc); t.position.set(x, 0, z); t.rotation.y = Math.atan2(-x, -z) + Math.PI; village.add(t);
  colliders.push({ x, z, r: 3.1 * sc });
});
// shop tent (bigger, red/green/white/black UAE accents)
const SHOP = { x: 0, z: -6 };
{
  const tent = makeTent(0xbfb294, 0x684634,1,true); tent.position.set(SHOP.x,0,SHOP.z); village.add(tent);
  const display=new THREE.Group(); display.position.set(SHOP.x,0,SHOP.z); village.add(display);
  const legs = [];
  for(const [x,z] of [[-1.38,4.07],[-1.38,4.72],[1.38,4.07],[1.38,4.72]]) legs.push(box(.10,.91,.1,0x654633,x,.455,z));
  legs.push(box(3.02,.15,.85,0x705041,0,.89,4.4),box(2.65,.16,.17,0x654633,0,.68,4.65));
  const counter = new THREE.Mesh(merge(legs),shopWood); counter.castShadow=true; counter.receiveShadow=true; display.add(counter);
  for(const [x,col] of [[-.81,0xf5e7cf],[0,0xdd9e8a],[.81,0xf1eadf]]) {
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(.13,24,16), new THREE.MeshPhysicalMaterial({ color:col, roughness:.29, metalness:.09, iridescence:.23, clearcoat:.70, envMapIntensity:1.05 }));
    pearl.position.set(x,1.14,4.38); pearl.castShadow=true; display.add(pearl);
    const tray = new THREE.Mesh(new THREE.CylinderGeometry(.30,.21,.084,28), fabricPaint(0x634f42)); tray.position.set(x,1,4.38); display.add(tray);
  }
  const signFrame = new THREE.Mesh(merge([cyl(.06,3.2,0x674d36,-2.2,1.6,4.6),cyl(.06,3.2,0x674d36,2.2,1.6,4.6),box(4.8,1,.12,0xeae1c7,0,3.4,4.6)]),shopWood);
  signFrame.castShadow=true; display.add(signFrame);
  colliders.push({ x: SHOP.x, z: SHOP.z, r: 4.0 });
  // sign text
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#cfb997'; g.fillRect(0, 0, 256, 64); g.strokeStyle='#826752'; g.lineWidth=1.5; g.strokeRect(2,2,252,60); g.fillStyle = '#4e3324'; g.font = '900 38px Tahoma,Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText('دكان اللآلئ', 128, 34);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.9), new THREE.MeshStandardMaterial({ map: tx, roughness:.90 }));
  sign.position.set(SHOP.x, 3.4, SHOP.z + 4.67); village.add(sign);
}
// UAE flag pole
const flagMesh = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.5, 6, 3), new THREE.MeshBasicMaterial({ map: FLAGTEX, side: THREE.DoubleSide }));
{
  const pole = new THREE.Mesh(merge([cyl(.1, 10, 0xdddddd, 0, 5, 0), sph(.22, 0xffd25a, 0, 10.1, 0)]), matV); pole.position.set(6, 0, 4); village.add(pole); village.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  flagMesh.position.set(6 + 1.55, 9.0, 4); village.add(flagMesh); colliders.push({ x: 6, z: 4, r: .5 });
}
// Camp hearth: irregular textured stones, charred wood and a soft animated fire.
const hearth = { time: {value:0} };
{
  const pit = new THREE.Group(); pit.position.set(2,0,9); village.add(pit);
  const stone=triplanar(new THREE.MeshStandardMaterial({color:0x7a6e5e,roughness:.95,envMapIntensity:.26}),TEX.rock,1.7,.86,1.3);
  const wood=facadeTriplanar(new THREE.MeshStandardMaterial({color:0x4c382e,roughness:.97,envMapIntensity:.22}),loadTex('bark'),2.7);
  for(let i=0;i<11;i++){
    const a=(i/11)*Math.PI*2,m=new THREE.Mesh(new THREE.IcosahedronGeometry(.25+Math.sin(i*4)*.036,2),stone);
    const q=m.geometry.attributes.position;for(let j=0;j<q.count;j++){const x=q.getX(j),y=q.getY(j),z=q.getZ(j),k=1+.10*Math.sin(14*x+20*y)*Math.cos(18*z-12*y);q.setXYZ(j,x*k,y*k,z*k);} m.geometry.computeVertexNormals();
    m.position.set(Math.cos(a)*.88,.122,Math.sin(a)*.85);m.rotation.set(i*.54,i*1.39,i*.48);m.scale.set(1,.72,.92);m.castShadow=true;m.receiveShadow=true;pit.add(m);
  }
  for(let i=0;i<4;i++){const l=new THREE.Mesh(new THREE.CylinderGeometry(.092,.136,1.12,12),wood);l.rotation.set(0,i*.87,Math.PI*.43,'YXZ');l.position.set(.19*Math.sin(i*2.1),.21+i*.055,.16*Math.cos(i*2.1));l.castShadow=true;l.receiveShadow=true;pit.add(l);}
  const flame = new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{ftime:hearth.time},
    vertexShader: 'varying vec2 vF; void main(){vF=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 vF; uniform float ftime;
    float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float n(vec2 p){vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
    void main(){ float t=ftime;float y=vF.y; float x=(vF.x-.5)*2.;
      float shift=(n(vec2(t*2.3,y*3.))-.5)*(.15+.7*y)*y;
      float gust=n(vec2(x*5.1,y*7.-t*4.)); float gl=n(vec2(10.*x,19.*y-t*6.));
      float col1=abs(x+shift + .12*sin(25.*y-4.7*t))*(1.33+y*1.4);
      float field=1.-col1-y*(.74+.55*gust)+.24*(gust-.48)+.126*(gl-.5);
      float a=smoothstep(.05,.28,field)*smoothstep(0.,.075,y)*(1.-smoothstep(.73,1.,y));
      if(a<.006)discard; vec3 c=mix(vec3(.84,.115,.014),vec3(1.65,.57,.075),smoothstep(.1,.68,field)); c=mix(c,vec3(1.9,1.28,.42),smoothstep(.52,.94,field)*(1.-.75*y)); gl_FragColor=vec4(c,a*.85);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`});
  for(let i=0;i<3;i++){const m=new THREE.Mesh(new THREE.PlaneGeometry(1.47,1.80),flame);m.position.y=1.10;m.rotation.y=i*Math.PI/3;pit.add(m);}
  hearth.light=new THREE.PointLight(0xff9b4c,3.9,7.5,2);hearth.light.position.y=.7;pit.add(hearth.light);
  colliders.push({ x: 2, z: 9, r: 1.1 });
  const potG = new THREE.LatheGeometry([[.17,0],[.205,.05],[.212,.15],[.191,.26],[.139,.38],[.090,.47],[.113,.54],[.106,.57],[.057,.615],[.025,.646],[.005,.659]].map(([x,y])=>new THREE.Vector2(x,y)),36);
  const brass=new THREE.MeshStandardMaterial({color:0x9b6a30,roughness:.32,metalness:.7,envMapIntensity:1.04});
  const pot=new THREE.Group();pot.add(new THREE.Mesh(potG,brass));
  const tube=pts=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p=>new THREE.Vector3(...p))),14,.022,8,false);
  pot.add(new THREE.Mesh(tube([[.14,.23,0],[.21,.22,0],[.31,.26,0],[.384,.354,0],[.45,.46,0]]),brass));
  pot.add(new THREE.Mesh(tube([[-.125,.44,0],[-.276,.482,0],[-.30,.35,0],[-.243,.19,0],[-.164,.17,0]]),brass));
  pot.position.set(3.2,0,8.4);village.add(pot);
  const textile=fabricPaint(0x9e4639);textile.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 vCarpet;').replace('#include <begin_vertex>','#include <begin_vertex>\nvCarpet = uv;');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vCarpet;').replace('#include <map_fragment>',`#include <map_fragment>
      vec2 p=abs(vCarpet-.5);float d=max(p.x,p.y);vec2 grid=abs(fract(vCarpet*vec2(10.,7.))-.5);float dia=grid.x+grid.y;float stripe=.5+.5*sin(d*290.);
      vec3 sand=vec3(.49,.32,.17),wine=vec3(.23,.035,.023),dark=vec3(.09,.050,.025);
      vec3 dye=mix(wine, sand,smoothstep(.21,.24,dia)*(1.-smoothstep(.259,.286,dia)));
      if(d>.411)dye=mix(dark, sand, smoothstep(.37,.61,stripe)); if(d>.47)dye=wine*.67;
      diffuseColor.rgb=mix(diffuseColor.rgb,dye,.79);`);};
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(4.5,3).rotateX(-Math.PI/2),textile);rug.position.set(2,.064,11.2);rug.receiveShadow=true;village.add(rug);
}

/* ---------------- palms (instanced) ---------------- */
const palms = [];
function addPalm(x, z, s = 1) { if (inLane(x, z) || inDash(x, z)) return; palms.push({ x, z, s: s * (0.85 + rnd() * .5), lean: (rnd() - .5) * .25, rot: rnd() * 6.28 }); colliders.push({ x, z, r: .55 }); }
[[-6, 14], [8, 16], [-20, 2], [20, -3], [-8, -22], [10, -22], [18, 14], [-18, 16]].forEach(([x, z]) => addPalm(x, z, 1.1));
for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283 + rnd() * .3, r = 9 + rnd() * 3.5; addPalm(OA.x + Math.cos(a) * r, OA.z + Math.sin(a) * r, 1.15); }
for (let i = 0; i < 38; i++) {
  let x, z, ok = false, tries = 0;
  while (!ok && tries++ < 30) { const a = rnd() * 6.283, r = 24 + rnd() * 100; x = Math.cos(a) * r; z = Math.sin(a) * r; ok = Math.hypot(x - OA.x, z - OA.z) > 20 && Math.hypot(x - DR.x, z - DR.z) > DR.r + 8 && Math.hypot(x - GOLD.x, z - GOLD.z) > 10; }
  if (ok) addPalm(x, z, .9);
}
const palmVisuals = (() => {
  const trunkG = new THREE.CylinderGeometry(.2, .36, 1, 6).translate(0, .5, 0);
  const FROND = texL.load('./tex/frond.png?v=322c8e10c564'); FROND.colorSpace = THREE.SRGBColorSpace;
  /* real-photo pinnate frond (assembled from CC0 leaf photo) on a drooping ribbon */
  const frondG = (() => {
    const seg = 10, pos = [], uv = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, y = t * 4.4, w = .75 * (1 - t * .72) + .04, z = -t * t * .9;
      pos.push(-w, y, z, w, y, z); uv.push(0, t, 1, t);            // strip A (XY plane)
      pos.push(z, y, -w, z, y, w); uv.push(0, t, 1, t);            // strip B (rotated 90°, volume)
      if (i < seg) { const a = i * 4; idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4, a + 2, a + 3, a + 6, a + 3, a + 7, a + 6); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals(); return g;
  })();
  const trunkM = facadeTriplanar(new THREE.MeshStandardMaterial({ color: 0x9c7850, roughness: .85, metalness: 0, envMapIntensity: .5 }), loadTex('bark'), 1 / 3);
  const leafM = new THREE.MeshStandardMaterial({ map: FROND, alphaTest: .43, side: THREE.DoubleSide, roughness: .86, metalness: 0, envMapIntensity: .45, emissive: 0x29451f, emissiveIntensity: .58 });
  const nutG = new THREE.IcosahedronGeometry(.28, 0), nutM = new THREE.MeshLambertMaterial({ color: 0x6b3d17 });
  return { trunkG, trunkM, frondG, leafM, nutG, nutM };
})();
function addPalmVisualBatch(palms, group = scene) {
  if (!palms.length) return;
  const a = palmVisuals;
  const trunks = new THREE.InstancedMesh(a.trunkG, a.trunkM, palms.length); trunks.castShadow = true;
  const leaves = new THREE.InstancedMesh(a.frondG, a.leafM, palms.length * 12); leaves.castShadow = true;
  const nuts = new THREE.InstancedMesh(a.nutG, a.nutM, palms.length * 2);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), E = new THREE.Euler();
  palms.forEach((p, i) => {
    const h = p.h ?? 5.5 * p.s, y = p.y ?? hgt(p.x, p.z);
    Q.setFromEuler(E.set(p.lean, p.rot, 0, 'YXZ'));
    trunks.setMatrixAt(i, M.compose(V.set(p.x, y, p.z), Q, S.set(p.s, h, p.s)));
    const top = new THREE.Vector3(0, h, 0).applyQuaternion(Q).add(new THREE.Vector3(p.x, y, p.z));
    for (let k = 0; k < 12; k++) {
      const yaw = k / 12 * 6.283 + p.rot, tilt = [.55,.86,1.16,1.43][k % 4];
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));
      leaves.setMatrixAt(i * 12 + k, M.compose(top, q, S.set(1.08 * p.s, .88 * p.s, 1.08 * p.s)));
    }
    for (let k = 0; k < 2; k++) nuts.setMatrixAt(i * 2 + k, M.compose(V.set(top.x + (k ? .25 : -.25), top.y - .35, top.z), Q.identity(), S.set(1, 1, 1)));
  });
  for (const m of [trunks, leaves, nuts]) { m.computeBoundingSphere(); group.add(m); }
}
addPalmVisualBatch(palms);

/* The ripple perturbations reflect the same photographed sky as the horizon. This is a render-only surface: no changes to walking/swimming elevations. */
const hydro = { tex: { value: null }, t: { value: 0 }, tint: { value: new THREE.Color(0xffffff) }, sun: { value: new THREE.Vector3(1, 2, 1).normalize() }, power: { value: 1 } };
function waterPaint(mode, ox, oz) {
  const m = new THREE.ShaderMaterial({ fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), photo: hydro.tex, phase: hydro.t, daylight: hydro.tint, sunDir: hydro.sun, sparkle: hydro.power, waterMode: { value: mode }, anchor: { value: new THREE.Vector2(ox, oz) } },
    vertexShader: `varying vec3 pWorld;
#include <fog_pars_vertex>
void main(){vec4 mvPosition=modelViewMatrix*vec4(position,1.);pWorld=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `varying vec3 pWorld; uniform sampler2D photo; uniform float phase,sparkle,waterMode; uniform vec3 daylight,sunDir; uniform vec2 anchor;
#include <fog_pars_fragment>
void main(){
vec2 p=pWorld.xz-anchor; float coast=waterMode<0.5?9.0-length(p):(waterMode<1.5?p.x-7.0:p.x);
vec3 view=normalize(cameraPosition-pWorld); float distanceToEye=distance(cameraPosition,pWorld);
float detail=1.0-smoothstep(36.0,170.0,distanceToEye);
float a=dot(p,vec2(.55,.91))+phase*.47, b=dot(p,vec2(1.66,-.83))-phase*.79, c=dot(p,vec2(3.61,1.35))+phase*1.32;
float warp=sin(dot(p,vec2(.111,-.23))-phase*.107);
vec2 ripple=vec2(cos(a+warp)*.057+cos(b)*.039+cos(c)*.016,sin(a+warp)*.052-cos(b)*.029+sin(c*.89)*.013)*detail;
vec3 n=normalize(vec3(ripple.x,1.,ripple.y)); vec3 r=reflect(-view,n);
vec2 eq=vec2(atan(r.z,-r.x)/6.2831853,acos(clamp(r.y,-1.,1.))/3.1415926); eq.x=fract(eq.x+1.); eq.y=1.0-min(.505,eq.y);
vec3 reflection=texture2D(photo,eq).rgb*daylight;
float fresnel=.025+.88*pow(1.-clamp(dot(n,view),0.,1.),3.8);
float depth=waterMode<.5?smoothstep(0.,5.,coast):smoothstep(-4.,38.,coast);
vec3 shallows=waterMode<.5?vec3(.109,.132,.071):vec3(.135,.198,.166);
vec3 deep=waterMode<.5?vec3(.031,.065,.049):vec3(.028,.079,.106);
vec3 body=mix(shallows,deep,depth)*daylight*(.93+.069*sin(a+sin(b)*.4)*detail);
float glint=pow(max(dot(normalize(sunDir+view),n),0.),108.)*sparkle*.62;
vec3 col=mix(body,reflection*.82,fresnel)+vec3(1.,.86,.67)*glint;
if(waterMode>.5&&waterMode<1.5){float surge=coast+sin(p.y*.126+sin(p.y*.05))*1.48-sin(phase*.68)*.72;float foam=(1.-smoothstep(.05,.42,abs(surge)))*smoothstep(.28,.86,.5+.5*sin(4.7*p.y+sin(11.8*p.y)));col=mix(col,vec3(.56,.65,.59)*daylight,foam*.78);}
gl_FragColor=vec4(col,1.);
#include <fog_fragment>
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
  return m;
}

/* ---------------- oasis ---------------- */
{
  const edge = (a, r) => [Math.cos(a)*r, Math.sin(a)*r];
  const shoreRadius = a => 9 + Math.sin(a*3+.9)*.48+Math.cos(a*5-.7)*.29+Math.sin(a*8)*.12;
  const outline = new THREE.Shape();
  const verts=[], uv=[], idx=[];
  for(let i=0;i<=80;i++){
    const a=i/80*Math.PI*2, rad=shoreRadius(a), [x,z]=edge(a,rad);
    if(i<80)i===0?outline.moveTo(x,-z):outline.lineTo(x,-z);
    for(const [d,h] of [[-.18,.085],[.34,.195],[1.16,.145],[2.31,.022]]){const [bx,bz]=edge(a,rad+d);verts.push(bx,h,bz);uv.push(bx*.86,bz*.86);}
    if(i<80)for(let k=0;k<3;k++){const j=i*4+k;idx.push(j,j+4,j+1,j+1,j+4,j+5);}
  }
  const w=new THREE.Mesh(new THREE.ShapeGeometry(outline).rotateX(-Math.PI/2),waterPaint(0,OA.x,OA.z));
  w.position.set(OA.x,.12,OA.z);scene.add(w);
  const bg=new THREE.BufferGeometry();bg.setAttribute('position',new THREE.Float32BufferAttribute(verts,3)); bg.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));bg.setIndex(idx);bg.computeVertexNormals();
  const bank=new THREE.Mesh(bg,new THREE.MeshStandardMaterial({color:0x9b8769,map:loadTex('sand2'),normalMap:loadTex('sand2n'),normalScale:new THREE.Vector2(.34,.34),roughness:.87,side:THREE.DoubleSide}));
  bank.material.normalMap.colorSpace=THREE.NoColorSpace;bank.position.set(OA.x,0,OA.z);bank.receiveShadow=true;scene.add(bank);
  const stoneMat=facadeTriplanar(new THREE.MeshStandardMaterial({color:0xbcb29c,roughness:.94}),TEX.rock,.63), stones=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,1),stoneMat,36);
  const matrix=new THREE.Matrix4(), q=new THREE.Quaternion(), axis=new THREE.Vector3(0,1,0);
  for(let i=0;i<36;i++){const a=i*2.399963,b=.22+.37*(.5+.5*Math.sin(i*13.17)),[x,z]=edge(a,shoreRadius(a)+.54+Math.sin(i*8.61)*.48);matrix.compose(new THREE.Vector3(x,.15,z),q.setFromAxisAngle(axis,i*.93),new THREE.Vector3(b,b*.52,b*.79));stones.setMatrixAt(i,matrix);}
  stones.position.set(OA.x,0,OA.z);stones.receiveShadow=true;stones.computeBoundingSphere();scene.add(stones);
  window.__water=w;
}

/* ---------------- camels ---------------- */
const camels = [];
function makeCamel() {
  const body = merge([
    box(2.3, 1.0, .95, 0xc99a5b, 0, 1.9, 0), sph(.62, 0xc99a5b, -.2, 2.55, 0, 1, 1, .9), box(1.1, .1, 1.05, 0xd9433a, 0, 2.28, 0), box(1.0, .06, 1.08, 0xffd25a, 0, 2.2, 0),
    box(.5, 1.6, .45, 0xc99a5b, 1.15, 2.7, 0, 0, 0, -.35), box(.85, .42, .4, 0xc99a5b, 1.7, 3.5, 0, 0, 0, .1), box(.2, .22, .3, 0x6b4a28, 2.1, 3.38, 0),
    box(.12, .3, .1, 0xa47a40, 1.5, 3.8, .12), box(.12, .3, .1, 0xa47a40, 1.5, 3.8, -.12), box(.1, .9, .1, 0xa47a40, -1.2, 1.7, 0, 0, 0, .25),
    sph(.07, 0x222222, 1.95, 3.6, .2), sph(.07, 0x222222, 1.95, 3.6, -.2)
  ]);
  const legA = merge([box(.26, 1.5, .26, 0xa47a40, 0, -.75, 0)]); // pivot at hip
  const g = new THREE.Group();
  const b = new THREE.Mesh(body, matV); g.add(b);
  const legs = [];
  [[-.85, .3], [.85, -.3], [-.85, -.3], [.85, .3]].forEach(([x, z], i) => { const l = new THREE.Mesh(legA, matV); l.position.set(x, 1.5, z); g.add(l); legs.push(l); });
  g.userData.legs = legs;
  // realistic camel (Microsoft MIT, see embedded model notice), the old blocky body stays only as a fallback until the model loads
  camelR().then(src => {
    if (!src) return; g.remove(b); legs.forEach(l => { g.remove(l); });
    const m = cloneSkinned(src); const S = 1.25; m.scale.setScalar(S); const w = new THREE.Group(); w.add(m);
    const rig = rigCamel(m); w.rotation.y = rig.yawFix; g.add(w); g.userData.camelW = w; // Measured the back surface of this pinned camel at x=-.12 in wrapper space.
    g.userData.seatX=-.12; g.userData.camelSeatY=2.634;
    let fixed = 0; const fb = []; m.traverse(n => { if (n.isBone && /_(Foot|Hand)$/.test(n.name)) fb.push(n); });
    m.traverse(o => { if (o.isSkinnedMesh) { o.frustumCulled = false; o.castShadow = true; o.onBeforeRender = () => {
      if (fixed < 3 && fb.length) {
        fixed++; g.updateWorldMatrix(true, true); let mn = 1e9;
        fb.forEach(n => { mn = Math.min(mn, n.getWorldPosition(tmpV).y); });
        w.position.y -= (mn - g.position.y) - .12;

      }
      const s = legs[0].rotation.z, s2 = legs[1].rotation.z; w.rotation.z = s * .05; rig.step(s, s2, T);
    }; } });
    g.userData.legsFake = legs; legs.forEach(l => g.add(l)); legs.forEach(l => { l.visible = false; });
  });
  return g;
}
let _camelR = null;
function camelR() { return _camelR || (_camelR = new Promise(res => new GLTFLoader().load('./camelr.glb?v=31', o => res(o.scene), undefined, () => res(null)))); }
// procedural pace gait for the rigged camel: calibrates each leg bone's lateral swing axis from the rest pose
function rigCamel(m) {
  m.updateMatrixWorld(true); const bones = {}; m.traverse(n => { if (n.isBone) bones[n.name] = n; });
  const legsR = []; const V = new THREE.Vector3(), Q = new THREE.Quaternion(), Qw = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  const defs = [['dromedar L Thigh', 'dromedar L Calf', 'dromedar L Foot'], ['dromedar R Thigh', 'dromedar R Calf', 'dromedar R Foot'], ['dromedar L UpperArm', 'dromedar L Forearm', 'dromedar L Hand'], ['dromedar R UpperArm', 'dromedar R Forearm', 'dromedar R Hand']];
  let minY = 1e9;
  const hd = bones.dromedar_Head, pv0 = bones.dromedar_Pelvis; const F = hd && pv0 ? hd.getWorldPosition(new THREE.Vector3()).sub(pv0.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(1, 0, 0); F.y = 0; F.normalize();
  const LAT = new THREE.Vector3(0, 1, 0).cross(F).normalize(); const yawFix = Math.atan2(F.z, F.x);
  for (const [tn, cn, fn] of defs) {
    const t = bones[tn.replace(/ /g, '_')], c = bones[cn.replace(/ /g, '_')], f = bones[fn.replace(/ /g, '_')]; if (!t || !c) continue;
    t.getWorldQuaternion(Qw); let best = null, bd = -1; for (const ax of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) { V.set(...ax).applyQuaternion(Qw); const d = Math.abs(V.dot(LAT)); if (d > bd) { bd = d; best = new THREE.Vector3(...ax); } }
    const q0 = t.quaternion.clone(), x0 = c.getWorldPosition(new THREE.Vector3()).dot(F); const side = t.getWorldPosition(new THREE.Vector3()).dot(LAT);
    t.quaternion.copy(q0).multiply(Q.setFromAxisAngle(best, .3)); t.updateMatrixWorld(true); const x1 = c.getWorldPosition(new THREE.Vector3()).dot(F); const sign = x1 > x0 ? 1 : -1;
    t.quaternion.copy(q0); t.updateMatrixWorld(true);
    const fw = f || c; minY = Math.min(minY, fw.getWorldPosition(new THREE.Vector3()).y);
    legsR.push({ t, c, ax: best, sign, q0, qc: c.quaternion.clone(), hind: /Thigh/.test(tn), side: side > 0 ? 1 : -1 });
  }
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  return { yawFix, minY: minY < 1e8 ? minY : 0, step(s, s2, T) {
    for (const L of legsR) {
      const sw = (L.side > 0 ? s : -s) * .8; const ph = L.side > 0 ? s : -s; // sw in radians, ph sign gives forward/back
      L.t.quaternion.copy(L.q0).multiply(qa.setFromAxisAngle(L.ax, L.sign * sw));
      const lift = Math.max(0, -Math.sin(Math.asin(clamp(ph, -1, 1))) ) * 0; // placeholder
      L.c.quaternion.copy(L.qc).multiply(qb.setFromAxisAngle(L.ax, L.sign * (L.hind ? -1 : 1) * Math.max(0, sw) * .7));
    }
  } };
}
let _camelHD = null;
function camelHD() { return _camelHD || (_camelHD = new Promise(res => new GLTFLoader().load('./camelhd.glb', o => res(o.scene), undefined, () => res(null)))); }
function addCamel(x, z, mode, ph) {
  const c = makeCamel(); c.position.set(x, hgt(x, z), z); scene.add(c);
  camels.push({ g: c, x, z, mode, ph, cx: x, cz: z, R: 6 + rnd() * 5, w: .12 + rnd() * .08 });
  if (mode === 'rest') colliders.push({ x, z, r: 1.6 });
}
addCamel(-8, 14, 'rest', 0); addCamel(-5, 17, 'rest', 1); addCamel(8, -14, 'rest', 2);
addCamel(-55, -30, 'walk', 0); addCamel(45, 30, 'walk', 1); addCamel(30, -75, 'walk', 2);


/* ---------------- scattered rocks + dry bushes ---------------- */
{
  const rockGeo=new THREE.IcosahedronGeometry(1,2); { const rp=rockGeo.attributes.position; for(let i=0;i<rp.count;i++){const x=rp.getX(i),y=rp.getY(i),z=rp.getZ(i), k=1+.16*Math.sin(x*7.3+y*3.1)+.11*Math.cos(z*8.7-x*2.4); rp.setXYZ(i,x*k,y*(.72+.12*Math.sin(z*5.2)),z*k);} rockGeo.computeVertexNormals(); }
  const N = 160, rm = new THREE.InstancedMesh(rockGeo, triplanar(new THREE.MeshStandardMaterial({ color: 0x9a8d7c, roughness:.96, envMapIntensity:.18 }), TEX.rock, 1.15, .9, 1.02), N); rm.castShadow = true;
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    let x, z, tries = 0; do { const a = rnd() * 6.283, r = 14 + rnd() * 135; x = Math.cos(a) * r; z = Math.sin(a) * r; } while (tries++ < 20 && (Math.hypot(x - OA.x, z - OA.z) < 12 || Math.hypot(x - DR.x, z - DR.z) < DR.r + 5 || Math.hypot(x, z - 2) < 20));
    const s = .25 + rnd() * rnd() * 1.4;
    M.compose(V.set(x, hgt(x, z) + s * .3, z), Q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 6, rnd() * 3)), S.set(s * 1.3, s * .8, s));
    rm.setMatrixAt(i, M);
  }
  scene.add(rm);
  const bl = []; for (let i = 0; i < 70; i++) { const a = rnd() * 6.283, r = 18 + rnd() * 120, x = Math.cos(a) * r, z = Math.sin(a) * r; if (Math.hypot(x - DR.x, z - DR.z) < DR.r + 5) continue; const y = hgt(x, z); for (let k = 0; k < 4; k++) bl.push(part(CONE4, 0x8f9a45, x + (rnd() - .5) * .8, y + .3, z + (rnd() - .5) * .8, (rnd() - .5) * .6, rnd() * 6, (rnd() - .5) * .6, .18, .8 + rnd() * .4, .18)); }
  scene.add(new THREE.Mesh(merge(bl), matV));
}

/* ---------------- far skyline & dunes ---------------- */
{
  const L = [];
  const bx = (x, z, w, h, d, c) => L.push(box(w, h, d, c, x, h / 2, z));
  const col = 0x9fb0c8;
  // Burj Khalifa-like
  const bX = -35, bZ = -205;
  [[7, 55, 0], [5.5, 55, 55], [4.2, 45, 110], [3, 40, 155], [2, 35, 195], [1, 25, 230]].forEach(([r, h, y]) => L.push(cyl(r, h, 0xb7c6d9, bX, y + h / 2, bZ)));
  bx(-60, -200, 12, 60, 12, col); bx(-80, -198, 14, 45, 14, col); bx(-8, -200, 14, 70, 12, col); bx(15, -203, 12, 52, 12, col); bx(38, -198, 16, 38, 14, col);
  // Burj Al Arab sail
  L.push(part(CONE4, 0xeef2f7, 70, 38, -195, 0, .8, 0, 9, 78, 9));
  // Etihad towers
  bx(100, -190, 9, 80, 9, 0xaebbd0); bx(112, -192, 9, 100, 9, 0xaebbd0); bx(124, -190, 9, 70, 9, 0xaebbd0);
  // mosque
  const mx = 175, mz = -100;
  bx(mx, mz, 50, 10, 24, 0xf6f2ea); L.push(sph(10, 0xf6f2ea, mx, 10, mz, 1, .95, 1)); L.push(sph(6, 0xf6f2ea, mx, 10, mz + 16, 1, .95, 1)); L.push(sph(6, 0xf6f2ea, mx, 10, mz - 16, 1, .95, 1));
  [[-26, -14], [26, -14], [-26, 14], [26, 14]].forEach(([a, b]) => { L.push(cyl(1.2, 34, 0xf6f2ea, mx + a, 17, mz + b)); L.push(part(CONE4, 0xd9b84a, mx + a, 35, mz + b, 0, 0, 0, 1.6, 4, 1.6)); });
  // some more towers other side
  bx(-190, -60, 12, 48, 12, col); bx(-195, -40, 10, 66, 10, col); bx(-188, -22, 14, 40, 14, col); bx(190, 60, 12, 55, 12, col); bx(196, 80, 12, 38, 12, col);
  const farFacade=facadeTriplanar(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.4,metalness:.1,envMapIntensity:.8}),TEXF[0],1/30);
  const sk = new THREE.Mesh(merge(L), farFacade); scene.add(sk);
  // big far dunes
  const dl = [], dome = new THREE.SphereGeometry(1,32,20);
  for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283 + rnd() * .2, r = 175 + rnd() * 50; dl.push(part(dome,i % 2 ? 0xdcc9a4 : 0xd0bd93,Math.cos(a)*r,-4,Math.sin(a)*r,0,a,0,28+rnd()*30,12+rnd()*14,28+rnd()*30)); }
  scene.add(new THREE.Mesh(merge(dl),triplanar(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.97,envMapIntensity:.32}),SAND2,.12,.93,1.13)));
}

/* ---------------- stars + sun ---------------- */
const starsGeo = new THREE.BufferGeometry(); {
  const a = new Float32Array(300 * 3); for (let i = 0; i < 300; i++) { const th = rnd() * 6.283, ph = Math.acos(rnd() * .95 + .05); a[i * 3] = Math.sin(ph) * Math.cos(th) * 400; a[i * 3 + 1] = Math.cos(ph) * 400; a[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 400; }
  starsGeo.setAttribute('position', new THREE.BufferAttribute(a, 3));
}
const stars = new THREE.Points(starsGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false })); scene.add(stars);
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(14, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff1b0, fog: false })); scene.add(sunMesh);
const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(9, 10, 8), new THREE.MeshBasicMaterial({ color: 0xf2f0e0, fog: false })); scene.add(moonMesh);
const KF = [
  { t: 0.0, sky: 0xffb27a, amb: .6, sun: .7, n: .2, sc: 0xffc58a },
  { t: 0.12, sky: 0x4aa3ec, amb: .96, sun: 1.88, n: 0, sc: 0xffecd0 },
  { t: 0.42, sky: 0x4aa3ec, amb: .96, sun: 1.88, n: 0, sc: 0xffecd0 },
  { t: 0.48, sky: 0xdfa05f, amb: .88, sun: 1.5, n: 0, sc: 0xffbf80 },
  { t: 0.52, sky: 0xe98a55, amb: .62, sun: .75, n: .2, sc: 0xffa860 },
  { t: 0.6, sky: 0x2e3f7a, amb: .8, sun: .55, n: 1, sc: 0xa9b6ff },
  { t: 0.9, sky: 0x2e3f7a, amb: .8, sun: .55, n: 1, sc: 0xa9b6ff },
  { t: 1.0, sky: 0xffb27a, amb: .6, sun: .7, n: .2, sc: 0xffc58a }
];
const skyRing = (() => {
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 512;
  const g2 = cv.getContext('2d');
  const gr = g2.createLinearGradient(0, 512, 0, 0);
  gr.addColorStop(0, '#ffe0b0'); gr.addColorStop(.22, '#c4e0f2'); gr.addColorStop(.55, '#82c6f0'); gr.addColorStop(1, '#4f9fe0');
  g2.fillStyle = gr; g2.fillRect(0, 0, 2048, 512);
  let ss = 7; const rr = () => (ss = (ss * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 52; i++) {
    const cx = rr() * 2048, cy = 40 + rr() * 190, n = 3 + (rr() * 4 | 0), w = 34 + rr() * 66;
    for (let k = 0; k < n; k++) {
      const px = cx + (rr() - .5) * w * 2.2, py = cy + (rr() - .5) * 20, r = w * (.45 + rr() * .55);
      const rg = g2.createRadialGradient(px, py, 0, px, py, r);
      rg.addColorStop(0, 'rgba(255,255,255,.8)'); rg.addColorStop(.7, 'rgba(255,255,255,.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
      g2.fillStyle = rg; g2.beginPath(); g2.arc(px, py, r, 0, 7); g2.fill();
    }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(2, 1); t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(460, 460, 230, 48, 1, true), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false })); m.renderOrder = -5; m.frustumCulled = false; scene.add(m); return m;
})();
/* Real photo sky dome (Poly Haven kloofendal_48d_partly_cloudy_puresky, CC0 2k): replaces the painted gradient ring; tinted by time-of-day in applyTime. */
const skyDome = (() => {
  const t = texL.load('./tex/sky.jpg?v=276311ae23ea', () => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    try { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(t).texture; pm.dispose(); } catch (e) { }
    skyRing.visible = false; sunMesh.visible = false;
  });
  t.colorSpace = THREE.SRGBColorSpace; hydro.tex.value = t;
  const m = new THREE.Mesh(new THREE.SphereGeometry(620, 40, 24), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -6; m.frustumCulled = false; scene.add(m); return m;
})();
let tod = 0.45; const DAY_LEN = 7200;
const cA = new THREE.Color(), cB = new THREE.Color();
function applyTime() {
  let i = 0; while (i < KF.length - 2 && tod > KF[i + 1].t) i++;
  const a = KF[i], b = KF[i + 1], f = clamp((tod - a.t) / (b.t - a.t), 0, 1);
  cA.set(a.sky).lerp(cB.set(b.sky), f); scene.background = scene.background || new THREE.Color(); scene.background.copy(cA); scene.fog.color.copy(cA).lerp(new THREE.Color(0xd9e2ea), .10 * (1 - lerp(a.n, b.n, f)));
  scene.environmentIntensity = .15 + .85 * clamp(lerp(a.amb, b.amb, f) / 1.15, 0, 1); hemi.intensity = lerp(a.amb, b.amb, f); sun.intensity = lerp(a.sun, b.sun, f);
  sun.color.set(a.sc).lerp(cB.set(b.sc), f); hemi.color.copy(cA).lerp(new THREE.Color(0xffffff), .55); hemi.groundColor.set(0xd5ba91).multiplyScalar(lerp(a.amb, b.amb, f) + .2);
  stars.material.opacity = lerp(a.n, b.n, f) > .5 ? (lerp(a.n, b.n, f) - .5) * 2 : 0;
  const ang = (tod - 0.0) / 0.55 * Math.PI; // sun arc from east to west over day part
  const sd = new THREE.Vector3(-Math.cos(ang) * 300, Math.sin(ang) * 260, -120);
  sun.position.copy(sd).add(player.position); sun.target.position.copy(player.position);
  sunMesh.position.copy(sd).add(camera.position); sunMesh.visible = tod < .58;
  const mang = (tod - 0.52) / 0.5 * Math.PI;
  moonMesh.position.set(-Math.cos(mang) * 300, Math.sin(mang) * 240, -140).add(camera.position); moonMesh.visible = tod > .52;
  if (tod > .58) { sun.position.set(80, 200, 60).add(player.position); }
  stars.position.copy(camera.position);
  skyRing.position.set(camera.position.x, camera.position.y + 70, camera.position.z); const sb = clamp(lerp(a.amb, b.amb, f) * .8 + .12, .18, 1); skyRing.material.color.setRGB(sb, sb * (tod > .52 ? .85 : 1), tod > .52 ? Math.min(1, sb * 1.3) : sb);
  skyDome.position.copy(camera.position);
  { const nf = lerp(a.n, b.n, f), w1 = clamp(1 - Math.abs(tod - .5) / .08, 0, 1), w2 = clamp(1 - Math.min(Math.abs(tod - 1), tod) / .08, 0, 1), wm = Math.max(w1, w2), br = 1 - nf * .93;
    skyDome.material.color.setRGB(br * (1 + wm * .12), br * (1 - wm * .3), br * (1 - wm * .5)); }
  hydro.tint.value.copy(skyDome.material.color); hydro.sun.value.copy(sun.position).sub(player.position).normalize(); hydro.power.value = Math.max(0, (1-lerp(a.n,b.n,f))*.64);
  sunMesh.visible = false;
}

/* ---------------- player ---------------- */
const player = new THREE.Group(); scene.add(player);
const model = new THREE.Group(); player.add(model);
const skin = 0xb97c47;
const pTorso = new THREE.Mesh(merge([part(new THREE.CylinderGeometry(1, 1.5, 1, 8), 0xfffdf7, 0, 1.0, 0, 0, 0, 0, .3, 1.2, .24), box(.55, .1, .5, 0xe8e0d0, 0, 1.55, 0)]), matP); model.add(pTorso);
const pHead = new THREE.Mesh(merge([sph(.27, skin, 0, 1.9, 0), sph(.045, 0x151515, -.1, 1.93, .23), sph(.045, 0x151515, .1, 1.93, .23), box(.09, .035, .02, 0x5a2d0c, 0, 1.82, .26)]), matP); model.add(pHead);
const ghutraMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
const ghutra = new THREE.Mesh(merge([part(new THREE.SphereGeometry(1, 8, 6, 0, 6.283, 0, 1.95), 0xffffff, 0, 1.93, -.02, 0, 0, 0, .33, .34, .33), box(.5, .08, .06, 0xffffff, 0, 1.78, .3), box(.6, .75, .12, 0xffffff, 0, 1.6, -.28, .25, 0, 0)]), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x4a4540 })); model.add(ghutra);
const agalMat = new THREE.MeshLambertMaterial({ color: 0x151515 });
const agal = new THREE.Mesh(new THREE.TorusGeometry(.3, .045, 5, 12), agalMat); agal.rotation.x = Math.PI / 2; agal.position.y = 2.06; model.add(agal);
const agalTail = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .35, 4), agalMat); agalTail.position.set(.08, 1.88, -.34); agalTail.rotation.x = .3; model.add(agalTail);
const bishtMat = new THREE.MeshLambertMaterial({ color: 0x1b1b1b, side: THREE.DoubleSide });
const bisht = new THREE.Group();
{
  const back = new THREE.Mesh(new THREE.BoxGeometry(.95, 1.3, .1), bishtMat); back.position.set(0, 1.0, -.28); back.rotation.x = .12; bisht.add(back);
  const shL = new THREE.Mesh(new THREE.BoxGeometry(.22, 1.2, .5), bishtMat); shL.position.set(-.5, 1.05, -.05); bisht.add(shL);
  const shR = shL.clone(); shR.position.x = .5; bisht.add(shR);
  const trimM = new THREE.MeshLambertMaterial({ color: 0xd9a21b });
  const t1 = new THREE.Mesh(new THREE.BoxGeometry(.24, 1.22, .52), trimM); t1.scale.set(.18, 1.01, 1.01); t1.position.set(-.56, 1.05, -.05); bisht.add(t1);
  const t2 = t1.clone(); t2.position.x = .56; bisht.add(t2);
  const hem = new THREE.Mesh(new THREE.BoxGeometry(.97, .08, .12), trimM); hem.position.set(0, .4, -.31); hem.rotation.x = .12; bisht.add(hem);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.2, .12, .55), bishtMat); top.position.set(0, 1.62, -.04); bisht.add(top);
}
bisht.children.forEach(ch => { ch.position.x *= .62; ch.position.z *= .62; ch.position.y = 1 + (ch.position.y - 1) * .62; ch.scale.multiplyScalar(.62); });
model.add(bisht);
const legMat = new THREE.MeshLambertMaterial({ color: 0x3b2a1a, flatShading: true });
const armMat = new THREE.MeshLambertMaterial({ color: 0xfffdf7, flatShading: true });
const handG = new THREE.SphereGeometry(.09, 6, 5);
function limb(w, h, mat, x, y) { const g = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat); m.position.y = -h / 2; g.add(m); g.position.set(x, y, 0); return g; }
const legL = limb(.16, .45, legMat, -.13, .45), legR = limb(.16, .45, legMat, .13, .45);
const armL = limb(.14, .65, armMat, -.36, 1.5), armR = limb(.14, .65, armMat, .36, 1.5);
[armL, armR].forEach(a => { const h = new THREE.Mesh(handG, new THREE.MeshLambertMaterial({ color: skin })); h.position.y = -.7; a.add(h); });
model.add(legL, legR, armL, armR);
const blob = new THREE.Mesh(new THREE.CircleGeometry(.6, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .25, depthWrite: false }));
scene.add(blob);
const shieldGlow = new THREE.Mesh(new THREE.TorusGeometry(.7, .05, 5, 16), new THREE.MeshBasicMaterial({ color: 0xffd25a })); shieldGlow.rotation.x = Math.PI / 2; shieldGlow.visible = false; model.add(shieldGlow);

/* ---------------- shop items ---------------- */
const ITEMS = {
  robe: { label: 'الثوب والعباءة', list: [
    { id: 'robe_w', g: 'boy', n: 'ثوب أبيض', en: 'White kandura', p: 0, c: 0xfffdf7 }, { id: 'robe_cream', g: 'boy', n: 'ثوب كريمي', en: 'Cream kandura', p: 15, c: 0xf0e2c0 },
    { id: 'robe_sky', g: 'boy', n: 'ثوب سماوي', en: 'Sky-blue kandura', p: 25, c: 0xbcd9ea }, { id: 'robe_grey', g: 'boy', n: 'ثوب رمادي', en: 'Grey kandura', p: 25, c: 0xb8b8b8 },
    { id: 'robe_brown', g: 'boy', n: 'ثوب بني', en: 'Brown kandura', p: 30, c: 0xa77b4b }, { id: 'robe_navy', g: 'boy', n: 'ثوب كحلي', en: 'Navy kandura', p: 40, c: 0x1f3358 },
    { id: 'robe_k', g: 'girl', n: 'عباءة سوداء', en: 'Black abaya', p: 0, c: 0x14141a }, { id: 'robe_navy_g', g: 'girl', n: 'عباءة كحلي', en: 'Navy abaya', p: 25, c: 0x1f2a4a },
    { id: 'robe_maroon', g: 'girl', n: 'عباءة عنابي', en: 'Maroon abaya', p: 30, c: 0x5a1020 }, { id: 'robe_green', g: 'girl', n: 'عباءة خضراء', en: 'Green abaya', p: 30, c: 0x0d4d33 },
    { id: 'robe_grey_g', g: 'girl', n: 'عباءة رمادي', en: 'Grey abaya', p: 25, c: 0x4a4a52 }, { id: 'robe_plum', g: 'girl', n: 'عباءة بنفسجي', en: 'Plum abaya', p: 40, c: 0x4b2a5c }] },
  head: { label: 'الغترة والشيلة', list: [
    { id: 'head_w', g: 'boy', n: 'غترة بيضاء', en: 'White ghutra', p: 0, c: 0xfffdf7 }, { id: 'head_red', g: 'boy', n: 'غترة حمراء', en: 'Red ghutra', p: 25, c: 0xc0272d },
    { id: 'head_black', g: 'boy', n: 'غترة سوداء', en: 'Black ghutra', p: 25, c: 0x222226 }, { id: 'head_cream', g: 'boy', n: 'غترة كريمية', en: 'Cream ghutra', p: 15, c: 0xf0e2c0 },
    { id: 'head_grey', g: 'boy', n: 'غترة رمادية', en: 'Grey ghutra', p: 15, c: 0xbdbdbd },
    { id: 'head_k', g: 'girl', n: 'شيلة سوداء', en: 'Black shayla', p: 0, c: 0x17171c }, { id: 'head_white', g: 'girl', n: 'شيلة بيضاء', en: 'White shayla', p: 20, c: 0xf2f0ea },
    { id: 'head_rose', g: 'girl', n: 'شيلة وردية', en: 'Rose shayla', p: 25, c: 0xc77a8e }, { id: 'head_grey_g', g: 'girl', n: 'شيلة رمادية', en: 'Grey shayla', p: 15, c: 0x66666e },
    { id: 'head_teal', g: 'girl', n: 'شيلة فيروزية', en: 'Teal shayla', p: 30, c: 0x1f7a7a }] },
  agal: { label: 'العقال', list: [
    { id: 'agal_black', g: 'boy', n: 'أسود', en: 'Black agal', p: 0, c: 0x151515 }, { id: 'agal_brown', g: 'boy', n: 'بني', en: 'Brown agal', p: 8, c: 0x6b4423 }, { id: 'agal_red', g: 'boy', n: 'أحمر', en: 'Red agal', p: 12, c: 0xc0272d },
    { id: 'agal_blue', g: 'boy', n: 'أزرق', en: 'Blue agal', p: 12, c: 0x1f4aa0 }, { id: 'agal_gold', g: 'boy', n: 'ذهبي', en: 'Gold agal', p: 40, c: 0xe3b01a }, { id: 'agal_green', g: 'boy', n: 'أخضر', en: 'Green agal', p: 15, c: 0x00873c }] },
  perk: { label: 'مزايا اللعب (دائمة)', perk: true, list: [
    { id: 'perk_sandals', n: 'نعال السرعة: تمشي أسرع ١٢٪', en: 'Speed sandals (+12% walk speed)', p: 60, c: 0xc98a2b }, { id: 'perk_magnet', n: 'مغناطيس اللآلئ: تجمع من مسافة أبعد', en: 'Pearl magnet (wider pickup)', p: 80, c: 0x9fd3ff },
    { id: 'perk_trainer', n: 'مدرب الصقور: مكافأة الصيد ضعف', en: 'Falcon trainer (double hunt reward)', p: 50, c: 0x8a5a10 }] }
};
const hasPerk = id => save.owned.includes(id);
const texCache = {};
function curItem(cat) { const gd = save.gender === 'girl' ? 'girl' : 'boy'; const L = ITEMS[cat].list.filter(i => !i.g || i.g === gd); return L.find(i => i.id === save.eq[cat]) || L[0]; }
function applyOutfit() {
  if (typeof hero === 'undefined' || !hero || !hero.mats) return;
  const M = hero.mats, girl = hero.girl;
  M.robe.color.set(curItem('robe').c);
  const hc = curItem('head').c; (girl ? M.dark : M.white).color.set(hc);
  if (girl) {
    // Low cloth bounce for the darkest dyes; keep the shop's base color untouched.
    M.robe.emissive.copy(M.robe.color).lerp(new THREE.Color(0x48424a),.64); M.robe.emissiveIntensity=.72;
    M.dark.emissive.copy(M.dark.color).lerp(new THREE.Color(0x33303a),.55); M.dark.emissiveIntensity=.50;
  }
  if (!girl) M.black.color.set(curItem('agal').c);
}


/* ---------------- pearls, falcons ---------------- */
const pearlPos = [];
{
  // curated placement: rings around village, trail to oasis, scattered
  const add = (x, z) => pearlPos.push({ x, z, y: 1.0, on: true, t: 0, ph: rnd() * 6 });
  for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283 + .3; add(Math.cos(a) * 24, Math.sin(a) * 24); }
  for (let i = 0; i < 6; i++) { const f = (i + 1) / 7; add(lerp(0, OA.x, f) + (rnd() - .5) * 8, lerp(0, OA.z, f) + (rnd() - .5) * 8); }
  for (let i = 0; i < 14; i++) { const a = rnd() * 6.283, r = 30 + rnd() * 95; add(Math.cos(a) * r, Math.sin(a) * r); }
  add(OA.x + 4, OA.z + 12); add(OA.x - 6, OA.z + 6); add(-20, -30); add(30, 10);
  add(DR.x + 22, DR.z - 8); add(DR.x - 20, DR.z + 12);
}
const PN = pearlPos.length;
const pearlMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.5, 1), new THREE.MeshBasicMaterial({ color: 0xfff4f8 }), PN);
const haloMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.85, 1), new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: .22, depthWrite: false }), PN);
scene.add(pearlMesh, haloMesh);
pearlMesh.frustumCulled = false; haloMesh.frustumCulled = false;
const falconDefs = [{ x: 28, z: -30, gold: false }, { x: -52, z: 52, gold: false }, { x: 95, z: 40, gold: false }, { x: GOLD.x, z: GOLD.z, gold: true }];
const falcons = [];
function makeFalcon(gold) {
  const g = new THREE.Group();
  const bodyC = gold ? 0xf0b81c : 0x9c6b3a, wingC = gold ? 0xd99a0a : 0x6e4521, belly = gold ? 0xfff0a8 : 0xf0dcc0;
  const s = gold ? 1.6 : 1.1;
  g.add(new THREE.Mesh(merge([sph(.35 * s, bodyC, 0, 0, 0, 1, 1, 1.5), sph(.22 * s, belly, 0, -.1 * s, .1 * s, 1, 1, 1.4), sph(.22 * s, bodyC, 0, .15 * s, .55 * s), part(CONE4, 0xffd23f, 0, .1 * s, .78 * s, Math.PI / 2, 0, 0, .1 * s, .22 * s, .1 * s), box(.3 * s, .06, .6 * s, wingC, 0, 0, -.7 * s)]), matV));
  const wm = merge([box(1.1 * s, .07, .5 * s, wingC, .55 * s, 0, 0), box(.5 * s, .07, .35 * s, 0x3d2812, 1.1 * s, 0, -.05 * s)]);
  const wL = new THREE.Mesh(wm, matV), wR = new THREE.Mesh(wm, matV); wR.scale.x = -1; wL.position.x = .15 * s; wR.position.x = -.15 * s; g.add(wL, wR);
  g.userData = { wL, wR }; return g;
}
falconDefs.forEach((d, i) => {
  const g = makeFalcon(d.gold); const y = hgt(d.x, d.z) + (d.gold ? 7.2 : 2.6); g.position.set(d.x, y, d.z); scene.add(g);
  const f = { g, x: d.x, z: d.z, y, gold: d.gold, on: true, t: 0, ph: i * 1.7 };
  if (d.gold) {
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 60, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: .26, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    beam.position.set(d.x, y + 20, d.z); scene.add(beam); f.beam = beam;
    const rock = new THREE.Mesh(merge([part(CONE4, 0x8a7a6c, 0, 3.4, 0, 0, .6, 0, 4.2, 7.2, 4.2), part(CONE4, 0xa89886, 1.6, 1.5, 1, 0, .2, 0, 2.2, 3, 2.2)]), matV);
    rock.position.set(d.x, hgt(d.x, d.z), d.z); scene.add(rock); colliders.push({ x: d.x, z: d.z, r: 2.6 });
  } else {
    const perch = new THREE.Mesh(merge([part(CONE4, 0x8a7a6c, 0, .9, 0, 0, .3, 0, 1.6, 1.8, 1.6)]), matV);
    perch.position.set(d.x, hgt(d.x, d.z), d.z); scene.add(perch);
  }
  falcons.push(f);
});

/* ---------------- drift car ---------------- */
const car = new THREE.Group(); scene.add(car);
{
  const body = merge([
    box(2.0, .75, 4.4, 0xf7f7f7, 0, .85, 0), box(1.8, .7, 2.5, 0xf7f7f7, 0, 1.55, -.2), box(1.62, .5, 2.28, 0x223344, 0, 1.58, -.2),
    box(2.04, .12, 4.45, 0xc2272d, 0, .6, 0), box(2.1, .08, .4, 0x222222, 0, 1.55, -2.3), box(.1, .35, .3, 0x222222, .8, 1.35, -2.3), box(.1, .35, .3, 0x222222, -.8, 1.35, -2.3),
    box(.5, .2, .1, 0xffe9a0, .65, .95, 2.22), box(.5, .2, .1, 0xffe9a0, -.65, .95, 2.22), box(.5, .15, .1, 0xff2a2a, .65, 1.0, -2.22), box(.5, .15, .1, 0xff2a2a, -.65, 1.0, -2.22)
  ]);
  car.add(new THREE.Mesh(body, matV));
  const wg = new THREE.CylinderGeometry(.42, .42, .3, 8).rotateZ(Math.PI / 2);
  const wm = new THREE.MeshLambertMaterial({ color: 0x1a1a1a, flatShading: true });
  [[-1, 1.4], [1, 1.4], [-1, -1.4], [1, -1.4]].forEach(([x, z]) => { const w = new THREE.Mesh(wg, wm); w.position.set(x, .42, z); car.add(w); });
}
const MARKS = 220;
const markMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(.35, 1.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x4a3418, transparent: true, opacity: .45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), MARKS);
markMesh.frustumCulled = false; scene.add(markMesh);
{ const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < MARKS; i++) markMesh.setMatrixAt(i, z); }
let markI = 0, markT = 0;
const carState = { a: 0, x: DR.x + DR.r, z: DR.z, hd: 0, honk: 0 };


/* ---------------- parked 4x4 lookalikes (generic, no badges) ---------------- */
const cars = [];
let drv = null; const dv = { speed: 0, nitro: 0, cd: 0, dust: 0, mark: 0 };
function make4x4(c, variant) {
  const L = [];
  const h = variant === 'cruiser' ? .95 : .85;
  L.push(box(2.0, h, 4.4, c, 0, .95, 0));
  L.push(box(1.9, .8, variant === 'cruiser' ? 2.3 : 2.0, c, 0, 1.75, variant === 'cruiser' ? -.5 : -.35));
  L.push(box(1.74, .55, variant === 'cruiser' ? 2.34 : 2.04, 0x25384a, 0, 1.8, variant === 'cruiser' ? -.5 : -.35));
  L.push(box(2.06, .14, 4.45, 0x222222, 0, .55, 0));          // lower trim
  L.push(box(1.7, .1, 1.1, 0x1a1a1a, 0, 1.45, 2.0));            // bonnet vents
  L.push(box(.5, .22, .1, 0xffe9a0, .7, 1.0, 2.22)); L.push(box(.5, .22, .1, 0xffe9a0, -.7, 1.0, 2.22));
  L.push(box(.4, .2, .1, 0xff3030, .75, 1.05, -2.22)); L.push(box(.4, .2, .1, 0xff3030, -.75, 1.05, -2.22));
  L.push(box(1.8, .1, 1.7, 0x333333, 0, 2.22, -.4));            // roof rack
  L.push(box(1.8, .06, .06, 0x333333, 0, 2.35, 0.3)); L.push(box(1.8, .06, .06, 0x333333, 0, 2.35, -1.1));
  if (variant === 'classic') L.push(cyl(.4, .25, 0x1a1a1a, 0, 1.2, -2.35, Math.PI / 2, 0, 0));  // spare wheel
  const m = new THREE.Mesh(merge(L), matV);
  const g = new THREE.Group(); g.add(m);
  const wg = new THREE.CylinderGeometry(.45, .45, .32, 8).rotateZ(Math.PI / 2), wm = new THREE.MeshLambertMaterial({ color: 0x1a1a1a, flatShading: true });
  const prim = [m]; [[-1, 1.4], [1, 1.4], [-1, -1.4], [1, -1.4]].forEach(([x, z]) => { const w = new THREE.Mesh(wg, wm); w.position.set(x, .45, z); g.add(w); prim.push(w); });
  g.userData.prim = prim; g.userData.v = variant; g.userData.c = c;
  return g;
}
[[27.5, -7, 0xf2f2ee, 'classic', 1.2], [-22, -14, 0xd9c7a0, 'cruiser', -.6], [-25, 13, 0x6b1f2a, 'classic', 2.4], [30, -20, 0x2f4f6f, 'cruiser', .3]].forEach(([x, z, c, v, r]) => {
  const g = make4x4(c, v); g.position.set(x, hgt(x, z), z); g.rotation.y = r; scene.add(g); const col = { x, z, r: 2.6 }; colliders.push(col); cars.push({ g, col, yaw: r });
});
/* CC0 Kenney Car Kit models replace the primitive 4x4 once loaded */
const carCache = {};
function loadCar(file) { return carCache[file] || (carCache[file] = new Promise((res, rej) => new GLTFLoader().load('./' + file + '?v=31', o => res(o.scene), undefined, rej))); }
const CARFLIP = 0;
function swapCar(g) {
  const file = g.userData.v === 'cruiser' ? 'mint/patrol.glb' : 'mint/gold.glb';
  loadCar(file).then(src => {
    const m = src.clone(true); const bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3());
    const s = 4.7 / Math.max(sz.x, sz.z); m.scale.setScalar(s); bb.setFromObject(m); const ct = bb.getCenter(new THREE.Vector3());
    m.position.set(-ct.x, -bb.min.y, -ct.z); const w = new THREE.Group(); w.add(m); w.rotation.y = (sz.x > sz.z ? Math.PI / 2 : 0) + CARFLIP; const nd = {}; m.traverse(o => { if (/^(wheel|steer)_(FL|FR|RL|RR)$/.test(o.name)) nd[o.name] = o; }); g.userData.nd = nd; g.userData.inner = w;
    const tint = new THREE.Color(g.userData.c);
    m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.material = o.material.clone(); if (/body/.test(o.material.name)) o.material.color.copy(tint).lerp(new THREE.Color(0xffffff), .35); else if (/tyre/.test(o.material.name)) o.material.color.set(0x151515); if (o.material.transmission) { o.material.transmission = 0; o.material.transparent = true; o.material.opacity = .75; } o.material.roughness = Math.min(o.material.roughness ?? .6, .5); o.material.metalness = Math.min(o.material.metalness ?? 1, .25); o.material.envMapIntensity = 1.0; } });
    g.userData.prim.forEach(p => { p.visible = false; }); g.add(w); g.userData.glb = true;
  }).catch(() => { });
}
cars.forEach(c => swapCar(c.g));
// sand track ring for the drift cameo
{
  const ring = new THREE.Mesh(new THREE.RingGeometry(DR.r - 3.2, DR.r + 3.2, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xc89a5a, transparent: true, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  ring.position.set(DR.x, .03, DR.z); scene.add(ring);
}

/* ---------------- particles ---------------- */
const PCOUNT = 120;
const pmesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(.18), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .82 }), PCOUNT);
const dustMaterial = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
  vertexShader: `varying vec2 vP; varying vec3 vC; varying float vS; void main(){vP=uv*2.-1.; vC=instanceColor; vS=length(instanceMatrix[0].xyz); vec4 c=viewMatrix*modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.); c.xy+=position.xy*vS; gl_Position=projectionMatrix*c;}`,
  fragmentShader: `varying vec2 vP; varying vec3 vC; varying float vS; void main(){float d=dot(vP,vP); float n=.74 + .12*sin(vP.x*12.+vP.y*7.) + .065*sin(vP.y*19.-vP.x*4.) + .045*cos(vP.x*21.+vP.y*16.); float a=pow(clamp(1.-d,0.,1.),2.7)*n*clamp(vS,.0,.55)*.49; if(a<.003) discard; gl_FragColor=vec4(vC,a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
const dustMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(.75,.75),dustMaterial,PCOUNT); dustMesh.frustumCulled=false; scene.add(dustMesh);
pmesh.frustumCulled = false; scene.add(pmesh);
const parts = Array.from({ length: PCOUNT }, () => ({ l: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 1, smoke: false }));
const _m = new THREE.Matrix4(), _c = new THREE.Color();
for (let i = 0; i < PCOUNT; i++) { _m.makeScale(0, 0, 0); pmesh.setMatrixAt(i, _m); pmesh.setColorAt(i, _c.set(0xffffff)); dustMesh.setMatrixAt(i,_m); dustMesh.setColorAt(i,_c); }
let pI = 0;
function burst(x, y, z, color, n, spd = 4, smoke = false) {
  for (let k = 0; k < n; k++) {
    const p = parts[pI]; pI = (pI + 1) % PCOUNT;
    const a = Math.random() * 6.283, e = Math.random() * 1.2;
    p.l = smoke ? 1.2 : .9; p.x = x; p.y = y; p.z = z; p.smoke = smoke;
    p.vx = Math.cos(a) * Math.cos(e) * spd * (smoke ? .3 : 1); p.vz = Math.sin(a) * Math.cos(e) * spd * (smoke ? .3 : 1); p.vy = smoke ? 1.2 : Math.sin(e) * spd + 2; p.s = smoke ? 1.6 : 1;
    const i = pI === 0 ? PCOUNT - 1 : pI - 1;
    pmesh.setColorAt(i, _c.set(Array.isArray(color) ? color[(Math.random() * color.length) | 0] : color)); dustMesh.setColorAt(i,_c);
  }
  pmesh.instanceColor.needsUpdate = true; dustMesh.instanceColor.needsUpdate = true;
}
function updateParticles(dt) {
  const q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (let i = 0; i < PCOUNT; i++) {
    const p = parts[i];
    if (p.l > 0) {
      p.l -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= (p.smoke ? -.5 : 9) * dt;
      const k = p.smoke ? (1.0 + (1.2 - p.l) * 1.1) * Math.max(0, p.l) : Math.max(0, p.l) * 1.2;
      _m.compose(v.set(p.x, p.y, p.z), q, s.set(k, k, k));
    } else _m.makeScale(0, 0, 0);
    if (p.smoke) { dustMesh.setMatrixAt(i,_m); pmesh.setMatrixAt(i,_m.makeScale(0,0,0)); } else { pmesh.setMatrixAt(i,_m); dustMesh.setMatrixAt(i,_m.makeScale(0,0,0)); }
  }
  pmesh.instanceMatrix.needsUpdate = true; dustMesh.instanceMatrix.needsUpdate = true;
}

/* ---------------- audio (original, WebAudio) ---------------- */
let analyser = null, silentEl = null, userMuted = false, AC = null, master = null, muted = true, audioStarted = false, carGain = null, carOsc = null, carOsc2 = null, sandG = null, sandF = null, sandSrc = null, scrG = null, scrF = null, scrSrc = null, gearT = 0, lastGear = 0, camStepT = 0, camGruntT = 5, windGain = null, groundWindGate = null;
let voiceCapturePending = false, voiceCaptureTrack = null;
function chooseGameAudioSession(wantPlayback = !muted) {
  try {
    if (!navigator.audioSession) return;
    const record = voiceCapturePending || voiceCaptureTrack?.readyState === 'live';
    const desired = record ? 'play-and-record' : (wantPlayback ? 'playback' : 'auto');
    if (navigator.audioSession.type !== desired) navigator.audioSession.type = desired;
  } catch (e) { }
}
function ensureAudio() {
  if (!AC) {
    try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return false; }
    master = AC.createGain(); master.gain.value = 0; master.connect(AC.destination);
    analyser = AC.createAnalyser(); analyser.fftSize = 512; master.connect(analyser);
  }
  if (AC.state !== 'running' && AC.state !== 'closed') AC.resume().catch(() => {});
  return true;
}
function startAmbience() {
  if (audioStarted || !AC) return; audioStarted = true;
  // wind
  const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  let last = 0; for (let i = 0; i < len; i++) { last = (last + (Math.random() * 2 - 1) * .08) * .985; d[i] = last * 3; }
  const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
  const bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = .6;
  windGain = AC.createGain(); windGain.gain.value = .35;
  const lfo = AC.createOscillator(), lg = AC.createGain(); lfo.frequency.value = .13; lg.gain.value = .22; lfo.connect(lg); lg.connect(windGain.gain); lfo.start();
  groundWindGate=AC.createGain(); groundWindGate.gain.value=introMusicHold?0:1; src.connect(bp); bp.connect(windGain); windGain.connect(groundWindGate); groundWindGate.connect(master); src.start();
  // car engine
  carOsc = AC.createOscillator(); carOsc.type = 'sawtooth'; carOsc.frequency.value = 60;
  const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
  carGain = AC.createGain(); carGain.gain.value = 0; carOsc.connect(lp); lp.connect(carGain); carGain.connect(master); carOsc.start();
  carOsc2 = AC.createOscillator(); carOsc2.type = 'square'; carOsc2.frequency.value = 30; const lp2 = AC.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 300; carOsc2.connect(lp2); lp2.connect(carGain); carOsc2.start();
  const nb = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  sandSrc = AC.createBufferSource(); sandSrc.buffer = nb; sandSrc.loop = true; sandF = AC.createBiquadFilter(); sandF.type = 'bandpass'; sandF.frequency.value = 1800; sandF.Q.value = .5; sandG = AC.createGain(); sandG.gain.value = 0; sandSrc.connect(sandF); sandF.connect(sandG); sandG.connect(master); sandSrc.start();
  scrSrc = AC.createBufferSource(); scrSrc.buffer = nb; scrSrc.loop = true; scrF = AC.createBiquadFilter(); scrF.type = 'bandpass'; scrF.frequency.value = 2600; scrF.Q.value = 6; scrG = AC.createGain(); scrG.gain.value = 0; scrSrc.connect(scrF); scrF.connect(scrG); scrG.connect(master); scrSrc.start();
  loadSamples(src, lp);
  if (!introMusicHold) startMusic();
}
// recorded samples (OpenGameArt): CC0 engine/camel/wind plus CC BY 3.0 airplane prop loop
const SMP = {}; let footSrc = null, footG = null;
function loadSamples(noiseWind, engLP) {
  const get = n => fetch('./snd/' + n + '.mp3?v=30').then(r => { if (!r.ok) throw Error('Sample unavailable'); return r.arrayBuffer(); }).then(b => AC.decodeAudioData(b)).then(x => SMP[n] = x).catch(() => 0);
  get('wind_woosh_loop').then(b => { if (!b) return; const w = AC.createBufferSource(); w.buffer = b; w.loop = true; w.connect(windGain); w.start(); try { noiseWind.stop(); } catch (e) {} windGain.gain.value = .5; });
  get('loop_0').then(b => { if (!b) return; const e = AC.createBufferSource(); e.buffer = b; e.loop = true; e.connect(carGain); e.start();
    try { carOsc.disconnect(); carOsc2.disconnect(); } catch (x) {}
    const fo = { setTargetAtTime: (v, t, k) => e.playbackRate.setTargetAtTime(Math.max(.5, Math.min(2.6, v / 60)), t, k) };
    carOsc = { frequency: fo }; carOsc2 = { frequency: { setTargetAtTime() {} } }; });
  get('plane_prop').then(b => { if (b) skyPlaneSample(); });
  get('camel_01'); get('camel_02'); get('splash1');
  get('sand_footsteps').then(b => { if (!b) return; footSrc = AC.createBufferSource(); footSrc.buffer = b; footSrc.loop = true; footG = AC.createGain(); footG.gain.value = 0; footSrc.connect(footG); footG.connect(master); footSrc.start(); });
}
function playSmp(n, v = .5, rate = 1) { if (!AC || muted || !SMP[n]) return false; const s = AC.createBufferSource(), g = AC.createGain(); s.buffer = SMP[n]; s.playbackRate.value = rate; g.gain.value = v; s.connect(g); g.connect(master); s.start(); return true; }
function engineStart() {
  return; /* engine sound removed on request */
  if (!AC || muted) return; const t = AC.currentTime;
  try { reviveAudio(); } catch (e) {}
  /* loud starter crank (4 turns), engine catches, then a rev and settle */
  for (let i = 0; i < 6; i++) { tone(70 + (i % 2) * 14, .13, 'sawtooth', .34, 1.25, i * .14); tone(210, .05, 'square', .12, .8, i * .14); }
  tone(46, .9, 'sawtooth', .42, 2.4, .86); tone(92, .8, 'square', .2, 2.2, .88); tone(140, .6, 'sawtooth', .12, 2.0, .9);
  tone(60, .35, 'sawtooth', .38, 1.9, 1.5); tone(120, .3, 'square', .16, 1.8, 1.52);
  tone(1200, .04, 'square', .1, 1, 0);
  if (sandG) { sandG.gain.setTargetAtTime(.02, t, .1); }
}
function camelGroan() { if (playSmp(Math.random() < .5 ? 'camel_01' : 'camel_02', .8)) return; tone(140, .7, 'sawtooth', .1, .55); tone(95, .8, 'square', .06, .6, .05); tone(520, .4, 'triangle', .035, .7, .12); }
function camelAudio(sp, dt) {
  if (!AC || muted || sp < .5) return;
  camStepT -= dt; const iv = clamp(.62 - sp * .028, .22, .6);
  if (camStepT <= 0) { camStepT = iv; tone(70 + Math.random() * 20, .12, 'sine', .22, .5); tone(170 + Math.random() * 60, .05, 'triangle', .05, .6); if (sp > 9) tone(90, .1, 'sine', .14, .5, iv / 2); }
  camGruntT -= dt; if (camGruntT <= 0) { camGruntT = 5 + Math.random() * 6; if (playSmp('camel_01', .5, .9 + Math.random() * .2)) return; tone(150, .5, 'sawtooth', .06, .6); tone(110, .55, 'square', .04, .7, .05); tone(400, .3, 'triangle', .03, .8, .1); }
}
function tone(f, d, type = 'sine', v = .15, slide = 0, delay = 0) {
  if (!AC || muted) return; const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f * slide), t + d);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g); g.connect(master); o.start(t); o.stop(t + d + .03);
}
const sfx = {
  pearl: () => { tone(1046, .12, 'sine', .16); tone(1568, .2, 'sine', .14, 1, .08); tone(2093, .3, 'sine', .1, 1, .17); },
  falcon: () => { tone(900, .35, 'sawtooth', .07, .45); tone(1300, .25, 'triangle', .08, .6, .1); },
  jump: () => tone(300, .2, 'square', .06, 2.2),
  buy: () => { tone(660, .1, 'triangle', .14); tone(880, .1, 'triangle', .14, 1, .09); tone(1320, .25, 'triangle', .14, 1, .18); },
  win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, .25, 'triangle', .14, 1, i * .1)),
  honk: () => { tone(392, .3, 'square', .05); tone(494, .3, 'square', .05); },
  step: () => tone(120 + Math.random() * 40, .06, 'triangle', .05, .6)
};
// khaleeji-flavoured loop: Hijaz scale on D, 6/8 feel
const DEG = [0, 1, 4, 5, 7, 8, 10, 12, 13, 16, 17, 19, 20, 22, 24];
const hz = i => 146.83 * Math.pow(2, DEG[i] / 12);
const PHR = [
  [7, -1, 8, 7, -1, 5, 4, -1, 5, -1, 4, 1], [4, -1, 5, 7, -1, 5, 4, 1, -1, 1, 0, -1], [9, -1, 8, 7, 8, -1, 7, -1, 5, 4, 5, -1],
  [7, 7, 8, -1, 7, 5, -1, 4, 5, -1, 4, 1], [10, -1, 9, 8, -1, 7, 8, -1, 7, 5, 4, -1], [5, -1, 4, 1, -1, 0, 1, -1, 4, 5, 7, -1]
];
const DRUM = ['D', '', 'T', '', 'k', 'T', 'D', '', 'k', 'T', '', 'T'];
let nextT = 0, step = 0, bar = 0, phr = PHR[0], noiseBuf = null, musicOn = false, trackOn = false, introMusicHold = false;
function drum(kind, t) {
  if (kind === 'D') { const o = AC.createOscillator(), g = AC.createGain(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(55, t + .12); g.gain.setValueAtTime(.5, t); g.gain.exponentialRampToValueAtTime(.001, t + .22); o.connect(g); g.connect(musicG); o.start(t); o.stop(t + .25); }
  else {
    const s = AC.createBufferSource(); s.buffer = noiseBuf; const f = AC.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = kind === 'T' ? 3000 : 5000; const g = AC.createGain();
    g.gain.setValueAtTime(kind === 'T' ? .22 : .1, t); g.gain.exponentialRampToValueAtTime(.001, t + (kind === 'T' ? .07 : .04)); s.connect(f); f.connect(g); g.connect(musicG); s.start(t, Math.random()); s.stop(t + .1);
  }
}
function pluck(f, t, v = .16) {
  const o = AC.createOscillator(), o2 = AC.createOscillator(), g = AC.createGain(), lp = AC.createBiquadFilter();
  o.type = 'sawtooth'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2.003; lp.type = 'lowpass'; lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(500, t + .4);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + .5); o.connect(lp); o2.connect(lp); lp.connect(g); g.connect(musicG); o.start(t); o2.start(t); o.stop(t + .55); o2.stop(t + .55);
}

function clap(t, v) { for (const dly of [0, .012, .026]) { const s = AC.createBufferSource(); s.buffer = noiseBuf; const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500 + dly * 20000; f.Q.value = 1.2; const g = AC.createGain(); g.gain.setValueAtTime(v * .7, t + dly); g.gain.exponentialRampToValueAtTime(.001, t + dly + .09); s.connect(f); f.connect(g); g.connect(musicG); s.start(t + dly, Math.random()); s.stop(t + dly + .12); } }
function tabl(t) { const o = AC.createOscillator(), g = AC.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(95, t + .1); g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + .16); o.connect(g); g.connect(musicG); o.start(t); o.stop(t + .2); }
// spoken Arabic voice lines (device voice; respects mute)
function say(text, pitch = .85) {
  try {
    if (muted || !window.speechSynthesis) return; const EN = window.LANG === 'en'; const u = new SpeechSynthesisUtterance(EN ? window.tr(text).replace(/[^A-Za-z0-9\s,.!?']/g, ' ') : text.replace(/[^\u0600-\u06FF0-9\s،.!؟?]/g, ' ')); u.lang = EN ? 'en-US' : 'ar-SA'; u.rate = .95; u.pitch = pitch; u.volume = 1;
    const v = speechSynthesis.getVoices().find(x => (EN ? /^en/i : /^ar/i).test(x.lang)); if (v) u.voice = v; u.onend = u.onerror = () => { setTimeout(reviveAudio, 80); setTimeout(reviveAudio, 600); }; speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch (e) { }
}
let musicG = null;
let musicEl = null, musicTrackGain = null, scoreModule = null;
function getLandingScore() { return scoreModule || (scoreModule = import('./score/timeline.js?v=4b12a3f14c35').catch(e=>{scoreModule=null;throw e;})); }
function warmScoreForFlight() { getLandingScore().then(m=>m.warmLandingScore(AC)).catch(()=>{}); }
function holdIntroMusic(hold) {
  introMusicHold = hold;
  if (hold) musicEl?.pause();
  if (AC && groundWindGate) groundWindGate.gain.setTargetAtTime(hold ? 0 : 1, AC.currentTime, .05);
  if (AC && musicG) musicG.gain.setTargetAtTime(hold ? 0 : .85, AC.currentTime, .035);
  if (AC && musicTrackGain) musicTrackGain.gain.setTargetAtTime(hold ? 0 : .75, AC.currentTime, .035);
  if (!hold && AC && !muted) { if (musicOn) htmlMusic(); else startMusic(); }
}
function htmlMusic() {
  if (introMusicHold || muted || !AC) return;
  chooseGameAudioSession();
  getLandingScore().then(m=> {
    if (introMusicHold || muted || !AC) return;
    if (!musicEl) musicEl=m.createLandingScore(AC,master);
    return musicEl.play();
  }).catch(()=>{});
}
function startMusic() {
  if (introMusicHold || musicOn) return; musicOn = true; htmlMusic();
  musicG = AC.createGain(); musicG.gain.value = .85; musicG.connect(master);
  noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // drone
  [73.42, 110].forEach(f => { const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.value = .07; o.connect(g); g.connect(musicG); o.start(); });
  nextT = AC.currentTime + .1;
  setInterval(() => {
    if (introMusicHold || trackOn || (musicEl && !musicEl.paused)) { if (AC) nextT = Math.max(nextT, AC.currentTime); return; }
    if (!AC || muted) { if (AC) nextT = Math.max(nextT, AC.currentTime); return; }
    const E = .15;
    while (nextT < AC.currentTime + .35) {
      const k = step % 12;
      if (DRUM[k]) drum(DRUM[k], nextT);
      if (k === 6) { const s = AC.createBufferSource(); s.buffer = noiseBuf; const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; const g = AC.createGain(); g.gain.setValueAtTime(.12, nextT); g.gain.exponentialRampToValueAtTime(.001, nextT + .1); s.connect(f); f.connect(g); g.connect(musicG); s.start(nextT); s.stop(nextT + .12); }
      if (k === 0 || k === 3 || k === 6 || k === 9 || (k === 10 && bar % 2)) clap(nextT, k === 0 ? .3 : .22);
      if (k === 0 || k === 6 || (k === 9 && bar % 2)) pluck(hz(0) / 2, nextT, .26);
      if (k === 4 || k === 10) tabl(nextT);
      const n = phr[k]; if (n >= 0) { pluck(hz(n), nextT, .2); if (bar % 4 === 3 && n > 3) pluck(hz(n) * 2, nextT + .02, .08); }
      if (k === 0 && step > 0) { bar++; phr = PHR[(Math.random() * PHR.length) | 0]; }
      step++; nextT += E;
    }
  }, 90);
}
function iosUnlock() {
  try {
    if (!silentEl) {
      const n = 4410, b = new Uint8Array(44 + n * 2), dv = new DataView(b.buffer), w = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
      w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 44100, true); dv.setUint32(28, 88200, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
      silentEl = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); silentEl.loop = true; silentEl.setAttribute('playsinline', '');
    }
    silentEl.play().catch(() => {});
  } catch (e) {}
}
function audioLevel() { if (!analyser) return -1; const d = new Uint8Array(analyser.fftSize); analyser.getByteTimeDomainData(d); let m = 0; for (const v of d) m = Math.max(m, Math.abs(v - 128)); return m; }
function refreshSndLabels() { const t = muted ? '🔇 الموسيقى: متوقفة (اضغط للتشغيل)' : '🔊 الموسيقى: تشغيل'; $('sndBig').textContent = t; $('sndPause').textContent = muted ? '🔇 الصوت: متوقف' : '🔊 الصوت: يعمل'; }
function setMuted(m) {
  muted = m; chooseGameAudioSession(); if (!m) iosUnlock(); else silentEl?.pause(); if (m) { if (musicEl) musicEl.pause(); } else htmlMusic(); refreshSndLabels(); $('mute').textContent = m ? '🔇' : '🔊';
  if (!m) { if (ensureAudio()) { master.gain.setTargetAtTime(.9, AC.currentTime, .05); startAmbience(); } }
  else if (AC) master.gain.setTargetAtTime(0, AC.currentTime, .05);
  if (m) radioAu.pause(); else if (drv && radio.want) radioResume();
}
$('mute').addEventListener('pointerdown', e => { e.stopPropagation(); userMuted = !muted; setMuted(!muted); });
$('sndBig').addEventListener('click', () => { userMuted = !muted; setMuted(!muted); });
$('sndPause').addEventListener('click', () => { userMuted = !muted; setMuted(!muted); });
addEventListener('pointerdown', () => { if (AC && AC.state !== 'running') AC.resume(); }, true);
function reviveAudio() {
  try {
    if (!AC || muted) return;
    chooseGameAudioSession();
    if (AC.state !== 'running') AC.resume().catch(() => { });
    if (!introMusicHold && musicEl && musicEl.paused) musicEl.play().catch(() => { });
    if (silentEl && silentEl.paused) silentEl.play().catch(() => { });
    if (master && master.gain.value < .5) master.gain.setTargetAtTime(.9, AC.currentTime, .05);
  } catch (e) { }
}
setInterval(reviveAudio, 600);
document.addEventListener('visibilitychange', () => { if (!document.hidden) reviveAudio(); }); addEventListener('pageshow', reviveAudio);

/* ---------------- UI / game state ---------------- */
const STAGES = [
  { t: n => `المرحلة ١: اجمع ١٠ لآلئ`, goal: 10, reward: 10 },
  { t: () => 'المرحلة ٢: اذهب إلى الواحة', goal: 1, reward: 15 },
  { t: () => 'المرحلة ٣: جد الصقر الذهبي', goal: 1, reward: 30 }
];
function toast(msg, ms = 1200) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
function updateHUD() {
  $('pc').textContent = nf(save.pearls);
  const st = STAGES[save.stage];
  if (st) {
    const prog = save.stage === 0 ? save.stageCount : 0;
    $('barf').style.width = (save.stage === 0 ? prog / st.goal * 100 : save.stage * 33) + '%';
    if (typeof updateQ === 'function') updateQ();
    $('arrowWrap').style.display = save.stage >= 1 ? 'block' : 'none';
  } else { $('objt').innerHTML = '<b>🏆 أنت بطل الصحراء!</b> اجمع اللآلئ واشترِ الزينة'; $('barf').style.width = '100%'; $('arrowWrap').style.display = 'none'; }
}
const EXC = ['ما شاء الله!', 'يا سلام!', 'الله الله!', 'حلو يا بطل!', 'هلا والله!', 'ما قصّرت!', 'يا هلا!'];
function completeStage() {
  const st = STAGES[save.stage]; save.pearls += st.reward; save.stage++; save.stageCount = 0; persist(); sfx.win();
  burst(player.position.x, player.position.y + 2, player.position.z, [0xff0000, 0x00873c, 0xffffff, 0x111111, 0xffd25a], 60, 7);
  toast(save.stage >= 3 ? '🏆 أحسنت! أنهيت كل المراحل' : `✅ أنجزت المرحلة! +${nf(st.reward)} 🦪`, 2600); updateHUD();
}
function collectPearl(i) {
  const p = pearlPos[i]; p.on = false; p.t = 70; save.pearls++; if (save.stage === 0) { save.stageCount++; } persist();
  sfx.pearl(); if (WK.on) { WK.count++; wkHud(); } storyEvent('pearl'); burst(p.x, p.y + hgt(p.x, p.z) + .5, p.z, [0xffffff, 0xbfe6ff, 0xffd1e6], 12, 4);
  if (Math.random() < .3) { const ex = EXC[(Math.random() * EXC.length) | 0]; toast(ex, 900); say(ex, 1.05); }
  updateHUD(); if (save.stage === 0 && save.stageCount >= 10) completeStage();
}

/* ---------------- shop UI ---------------- */
function renderShop() {
  $('shopPearls').textContent = nf(save.pearls);
  const gd = save.gender === 'girl' ? 'girl' : 'boy'; let h = '';
  for (const cat of Object.keys(ITEMS)) {
    const list = ITEMS[cat].list.filter(i => !i.g || i.g === gd); if (!list.length) continue;
    h += `<div class="cat">${ITEMS[cat].label}</div><div class="items">`;
    for (const it of list) {
      const owned = it.p === 0 || save.owned.includes(it.id), perk = !!ITEMS[cat].perk, eq = perk ? owned : cat === 'home' ? save.placed.includes(it.id) : curItem(cat) === it;
      const sw = it.flag ? 'background:linear-gradient(90deg,#f00 25%,transparent 25%),linear-gradient(180deg,#00732f 33.3%,#fff 33.3% 66.6%,#000 66.6%)' : `background:#${it.c.toString(16).padStart(6, '0')}`;
      h += `<div class="it ${eq ? 'eq' : ''} ${owned ? '' : 'lock'}" data-cat="${cat}" data-id="${it.id}"><span class="sw" style="${sw}"></span>${it.n}<br>${perk ? (owned ? '✓ مفعّل' : '🦪 ' + nf(it.p)) : eq ? (cat === 'home' ? '✓ في مجلسك' : '✓ يلبسه') : owned ? (cat === 'home' ? 'ضعه' : 'ألبسه') : '🦪 ' + nf(it.p)}</div>`;
    }
    h += '</div>';
  }
  $('shopBody').innerHTML = h;
}
$('shopBody').addEventListener('click', e => {
  const el = e.target.closest('.it'); if (!el) return;
  const cat = el.dataset.cat, id = el.dataset.id, it = ITEMS[cat].list.find(x => x.id === id);
  const owned = it.p === 0 || save.owned.includes(id);
  if (!owned) {
    if (save.pearls < it.p) { toast('تحتاج لآلئ أكثر 🦪', 1200); $('shop').classList.add('flash'); return; }
    save.pearls -= it.p; save.owned.push(id); acct.spend(it.p, it.en || id); sfx.buy(); updateHUD();
    if (ITEMS[cat].perk) { persist(); renderShop(); toast('✅ تم التفعيل', 1400); return; }
  } else if (ITEMS[cat].perk) return;
  if (cat === 'home') { const k = save.placed.indexOf(id); if (k >= 0) save.placed.splice(k, 1); else { save.placed.push(id); toast('🏡 وضعتها في مجلسك', 1400); } persist(); refreshPlot(); renderShop(); return; }
  save.eq[cat] = id; persist(); applyOutfit(); renderShop();
});
function openShop() { renderShop(); $('shop').classList.remove('hidden'); paused = true; clearInput(); }
$('shopClose').addEventListener('click', () => { $('shop').classList.add('hidden'); paused = false; });
$('shopHud').addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); if (!playing || (typeof sky !== 'undefined' && sky.on)) return; openShop(); });
$('shopBtn').addEventListener('pointerdown', e => { e.stopPropagation(); openShop(); });

/* ---------------- input ---------------- */
let paused = true, playing = false;
const inp = { x: 0, y: 0, jump: false, camDX: 0 };
const keys = {}; const ptrs = new Map();
const stick = $('stick'), knob = $('knob');
function clearInput() { inp.x = inp.y = 0; ptrs.clear(); stick.style.display = 'none'; }
addEventListener('pointerdown', e => {
  if (!playing || paused) return;
  if (e.target.closest('button') || e.target.closest('#mute')) return;
  const left = e.clientX < innerWidth * .5;
  ptrs.set(e.pointerId, left ? { t: 'joy', sx: e.clientX, sy: e.clientY } : { t: 'cam', lx: e.clientX });
  if (left) { stick.style.display = 'block'; stick.style.left = (e.clientX - 60) + 'px'; stick.style.top = (e.clientY - 60) + 'px'; knob.style.transform = 'translate(0,0)'; }
});
addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return;
  if (p.t === 'joy') {
    let dx = e.clientX - p.sx, dy = e.clientY - p.sy; const m = Math.hypot(dx, dy), R = 46;
    if (m > R) { dx = dx / m * R; dy = dy / m * R; }
    knob.style.transform = `translate(${dx}px,${dy}px)`; inp.x = dx / R; inp.y = -dy / R;
  } else { inp.camDX += (e.clientX - p.lx); p.lx = e.clientX; }
});
const endPtr = e => { const p = ptrs.get(e.pointerId); if (!p) return; if (p.t === 'joy') { inp.x = inp.y = 0; stick.style.display = 'none'; } ptrs.delete(e.pointerId); };
addEventListener('pointerup', endPtr); addEventListener('pointercancel', endPtr);
$('jump').addEventListener('pointerdown', e => { e.stopPropagation(); inp.jump = true; });
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'Space') { inp.jump = true; e.preventDefault(); } if (e.code === 'KeyE' && !paused && playing) { if (drv) exitCar(); else if (nearestCar()) enterCar(nearestCar()); else if (near.shop) openShop(); } });
addEventListener('keyup', e => { keys[e.code] = false; });
document.addEventListener('contextmenu', e => e.preventDefault());

/* ---------------- main state ---------------- */
let yaw = 0, pitch = .36, camDist = 11, camDistS = 11, pitchS = .36, fovS = 58; const camLook = new THREE.Vector3(), camInit = { v: false };
let bumpT = 0; const pv = { vx: 0, vz: 0, vy: 0, y: 0, grounded: true, face: 0, walk: 0, boost: 0 };
const near = { shop: false };
player.position.set(0, 0, 10);
/* push point (x,z) out of collider c with margin pad; returns [x,z] if pushed else null. Rect lots use their real rendered footprint */
const colPush = (c, x, z, pad) => {
  if (c.hw) {
    const hx = c.hw + pad, hz = c.hd + pad, dx = x - c.x, dz = z - c.z;
    if (Math.abs(dx) >= hx || Math.abs(dz) >= hz) return null;
    const px = hx - Math.abs(dx), pz = hz - Math.abs(dz);
    return px < pz ? [c.x + Math.sign(dx || 1) * hx, z] : [x, c.z + Math.sign(dz || 1) * hz];
  }
  if (c.r <= 0) return null;
  const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + pad;
  if (d < m && d > 0.001) return [c.x + dx / d * m, c.z + dz / d * m];
  return null;
};

/* road surface height: roads are drawn above terrain (village yo .45, city yo .08) */
function roadH(x, z) {
  if (x < 3000) {
    let on = false;
    if (Math.abs(z) < 4.6 && x > 16 && x < 139) on = true;
    else if (Math.abs(x - 112) < 5.1 && z > -52 && z < 52) on = true;
    else if (Math.abs(x) < 4.6 && z > -94 && z < -16) on = true;
    else if (Math.abs(z + 95) < 5.6 && x > -52 && x < 52) on = true;
    else { const seg = [[-18, -8], [-32, -18], [-45, -30], [-62, -52]];
      for (let i = 0; i < seg.length - 1; i++) { const ax = seg[i][0], az = seg[i][1], bx = seg[i + 1][0], bz = seg[i + 1][1], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; let t = ((x - ax) * dx + (z - az) * dz) / l2; t = clamp(t, 0, 1); if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < 4.1) { on = true; break; } } }
    if (on) return hgt(x, z) + .47;
  } else {
    const cx = Math.round((x - 4000) / 1000) * 1000 + 4000, lx = x - cx;
    if (Math.abs(lx) < 380 && Math.abs(z) < 380) {
      const d = Math.min(Math.abs(lx - Math.round(lx / 80) * 80), Math.abs(z - Math.round(z / 80) * 80));
      if (d < 5.2) return .10;
    }
  }
  return null;
}
function surfY(x, z) { const r = roadH(x, z); return r === null ? hgt(x, z) : r; }

/* spatial grid over colliders (cell 40): only nearby ones are tested per step */
let _cg = null, _cgN = -1; const _big = [];
const nearCols = (x, z) => {
  if (_cgN !== colliders.length) { _cg = new Map(); _big.length = 0; _cgN = colliders.length; for (const c of colliders) { const e = c.hw ? Math.max(c.hw, c.hd) : c.r; if (e > 36) { _big.push(c); continue; } const k = Math.floor(c.x / 40) * 100003 + Math.floor(c.z / 40); let a = _cg.get(k); if (!a) _cg.set(k, a = []); a.push(c); } }
  const out = _big.slice(), cx = Math.floor(x / 40), cz = Math.floor(z / 40);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = _cg.get((cx + i) * 100003 + cz + j); if (a) for (const c of a) out.push(c); }
  return out;
};
const walkCol1 = (x, z) => {
  for (let it = 0; it < 2; it++) for (const c of nearCols(x, z)) { if (c.hw ? (Math.abs(x - c.x) > c.hw + 3 || Math.abs(z - c.z) > c.hd + 3) : (Math.abs(x - c.x) > c.r + 3 || Math.abs(z - c.z) > c.r + 3)) continue; const r = colPush(c, x, z, .35 + (window.__padX || 0)); if (r) { x = r[0]; z = r[1]; } }
  if (x > 3000) { const cx = Math.round((x - 4000) / 1000) * 1000 + 4000; x = cx + clamp(x - cx, -375, 375); z = clamp(z, -375, 375); } else if (x < 128) { const r = Math.hypot(x, z); if (r > 150) { x *= 150 / r; z *= 150 / r; } } else { x = Math.min(x, 225); z = clamp(z, -140, 140); }
  return [x, z];
};
const walkCol = (x, z) => { const px = player.position.x, pz = player.position.z, dx = x - px, dz = z - pz, n = Math.min(12, Math.max(1, Math.ceil(Math.hypot(dx, dz) / .3))); let r = [px, pz]; for (let i = 1; i <= n; i++) r = walkCol1(px + dx * i / n, pz + dz * i / n); return r; };


function driveUpdate(dt, inp) {
  const c = drv, g = c.g;
  let ix = inp.x, iy = inp.y;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1; if (keys.KeyD || keys.ArrowRight) ix += 1; if (keys.KeyW || keys.ArrowUp) iy += 1; if (keys.KeyS || keys.ArrowDown) iy -= 1;
  ix = clamp(ix, -1, 1); iy = clamp(iy, -1, 1);
  yaw -= inp.camDX * .008; inp.camDX = 0;
  if (inp.jump && dv.cd <= 0) { dv.nitro = 1.6; dv.cd = 4; burst(g.position.x, g.position.y + 1, g.position.z, 0xffa030, 14, 5); toast('نيترو! 🔥', 700); sfx.falcon(); }
  inp.jump = false; dv.cd -= dt; if (dv.nitro > 0) dv.nitro -= dt;
  const maxS = dv.nitro > 0 ? 42 : 27;
  if (iy > .05) dv.speed += iy * (dv.nitro > 0 ? 34 : 17) * dt; else if (iy < -.05) dv.speed += (dv.speed > 0 ? 32 : 12) * iy * dt;
  dv.speed -= Math.sign(dv.speed) * Math.min(Math.abs(dv.speed), (3 + Math.abs(dv.speed) * .12) * dt);
  dv.speed = clamp(dv.speed, -9, maxS);
  const sp = Math.abs(dv.speed), grip = clamp(sp / 5, 0, 1);
  c.yaw -= ix * 1.9 * grip * Math.sign(dv.speed || 1) * dt * (sp > 20 ? .75 : 1);
  const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
  let nx = g.position.x + fx * dv.speed * dt, nz = g.position.z + fz * dv.speed * dt, hit = false;
  for (const o of nearCols(nx, nz)) { if (o === c.col || (o.r <= 0 && !o.hw)) continue; const ext = (o.hw || o.r) + 6; if (Math.abs(nx - o.x) > ext + 2.4 || Math.abs(nz - o.z) > ext + 2.4) continue;
    for (const so of [2.2, 0, -2.2]) { const sx = nx + fx * so, sz = nz + fz * so; if (Math.abs(sx - o.x) > ext || Math.abs(sz - o.z) > ext) continue; const r = colPush(o, sx, sz, 1.15); if (r) { nx += r[0] - sx; nz += r[1] - sz; hit = true; } } }
  const rr = Math.hypot(nx, nz); if (nx > 3000) { const cx = Math.round((nx - 4000) / 1000) * 1000 + 4000; const ex = clamp(nx - cx, -375, 375), ez = clamp(nz, -375, 375); if (ex !== nx - cx || ez !== nz) { nx = cx + ex; nz = ez; hit = true; } } else if (rr > 148) { nx *= 148 / rr; nz *= 148 / rr; hit = true; }
  if (nx > 3000 && sp > 1.2) for (const k in CLIFE) { const L = CLIFE[k]; if (Math.abs(nx - L.cx) > 400) continue;
    for (const t of L.traffic) { if (t.stun > 0) continue; const tx = t.g.position.x, tz = t.g.position.z, d = Math.hypot(tx - nx, tz - nz); if (d < 3.7) { const ux = (tx - nx) / (d || 1), uz = (tz - nz) / (d || 1); t.stun = 2.6; t.kvx = ux * (4 + sp * .5); t.kvz = uz * (4 + sp * .5); t.spin = (Math.random() - .5) * 4; nx -= ux * (3.7 - d) * .6; nz -= uz * (3.7 - d) * .6; if (sp > 5) { dv.speed *= -.3; hit = false; burst(tx, 1, tz, 0xffd070, 14, 5); sfx.jump(); toast('💥 تصادم!', 700); } else dv.speed *= .5; } }
    for (const t of L.peds) { if (t.kn > 0) continue; const px2 = t.g.position.x, pz2 = t.g.position.z, d = Math.hypot(px2 - nx, pz2 - nz); if (d >= 2.1 && d < 9 && sp > 7) { const ux = (px2 - nx) / (d || 1), uz = (pz2 - nz) / (d || 1); t.kn = 1.1; t.kvx = ux * 7; t.kvz = uz * 7; burst(px2, 1.2, pz2, 0xfff2a8, 4, 2); sfx.jump(); continue; } if (d < 2.1) { const ux = (px2 - nx) / (d || 1), uz = (pz2 - nz) / (d || 1); t.kn = 2.4; t.kvx = ux * (5 + sp * .6); t.kvz = uz * (5 + sp * .6); dv.speed *= .88; burst(px2, 1, pz2, 0xffffff, 6, 3); sfx.jump(); } } }
  if (hit && sp > 6) { dv.speed = sp > 11 ? -dv.speed * .35 : dv.speed * .45; yaw += (Math.random() - .5) * .08; burst(nx, hgt(nx, nz) + 1, nz, 0xe9c58a, 12, 4); sfx.jump(); if (sp > 11) toast('💥 اصطدام!', 700); }
  if (hgt(nx, nz) < WL - .25 || hgt(nx + fx * 2.4, nz + fz * 2.4) < WL - .6) { nx = g.position.x; nz = g.position.z; if (sp > 3) { dv.speed *= -.25; toast('الماي عميق! 🌊', 700); } else dv.speed = 0; }
  const rx2 = Math.cos(c.yaw), rz2 = -Math.sin(c.yaw), gy = surfY(nx, nz);
  const hFL = surfY(nx + fx * 1.55 + rx2, nz + fz * 1.55 + rz2), hFR = surfY(nx + fx * 1.55 - rx2, nz + fz * 1.55 - rz2), hBL = surfY(nx - fx * 1.55 + rx2, nz - fz * 1.55 + rz2), hBR = surfY(nx - fx * 1.55 - rx2, nz - fz * 1.55 - rz2);
  const gyFit = (hFL + hFR + hBL + hBR) / 4, pitchFit = -Math.atan2((hFL + hFR) / 2 - (hBL + hBR) / 2, 3.1), rollFit = Math.atan2((hFL + hBL) / 2 - (hFR + hBR) / 2, 2);
  g.position.set(nx, Math.max(gy, gyFit), nz); g.rotation.set(pitchFit, c.yaw, rollFit - ix * grip * .06 * sp / 20, 'YXZ');
  { const u = g.userData, nd = u.nd; if (nd) { const spin = dv.speed * dt / .46; for (const k of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) if (nd[k]) nd[k].rotation.x += spin; for (const k of ['steer_FL', 'steer_FR']) if (nd[k]) nd[k].rotation.y += (-ix * .5 - nd[k].rotation.y) * Math.min(1, dt * 10);
      const acc = (dv.speed - (u.ls || 0)) / Math.max(dt, .001); u.ls = dv.speed; u.pit = (u.pit || 0) + ((-clamp(acc, -14, 14) * .004) - (u.pit || 0)) * Math.min(1, dt * 6);
      u.inner.rotation.x = u.pit + Math.sin(T * 13) * .006 * Math.min(1, sp / 10); u.inner.rotation.z = (u.inner.rotation.z || 0) + ((-ix * grip * .05 * sp / 14) - (u.inner.rotation.z || 0)) * Math.min(1, dt * 5); u.inner.position.y = Math.sin(T * 17) * .018 * Math.min(1, sp / 12); } }
  player.position.set(nx, gy + .5, nz); model.visible = false; blob.visible = false;
  dv.dust -= dt; if (sp > 7 && dv.dust <= 0 && !(nx>3000 && roadH(nx,nz)!==null)) { dv.dust = .1; burst(nx - fx * 2, gy + .3, nz - fz * 2, 0xd8c9a8, 1, 1.1, true); }
  dv.mark -= dt; if (sp > 11 && Math.abs(ix) > .55 && dv.mark <= 0) {
    dv.mark = .06; for (const sd of [-1, 1]) { const x = nx - fx * 1.4 + Math.cos(c.yaw) * sd, z = nz - fz * 1.4 - Math.sin(c.yaw) * sd; markMesh.setMatrixAt(markI, new THREE.Matrix4().compose(new THREE.Vector3(x, hgt(x, z) + .04, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw), new THREE.Vector3(1, 1, 1))); markI = (markI + 1) % MARKS; }
    markMesh.instanceMatrix.needsUpdate = true;
  }
  // camera swings behind the car
  if (!Array.from(ptrs.values()).some(p => p.t === 'cam')) { let d = (c.yaw + Math.PI) - yaw; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; yaw += d * Math.min(1, dt * 2.2); }
  pv.vx = fx * dv.speed; pv.vz = fz * dv.speed;
  if (carGain && !muted) {
    const t0 = AC.currentTime, gear = Math.min(4, Math.floor(sp / 7)), frac = (sp - gear * 7) / 7;
    if (gear !== lastGear) { if (gear > lastGear) { gearT = .18;  } lastGear = gear; }
    gearT = Math.max(0, gearT - dt);
    const rpm = 42 + frac * 62 + gear * 10 + (iy > .05 ? 8 : 0) + (dv.nitro > 0 ? 24 : 0) - (gearT > 0 ? 18 : 0);
    carOsc.frequency.setTargetAtTime(rpm, t0, .04); carOsc2.frequency.setTargetAtTime(rpm * .5, t0, .04);
    carGain.gain.setTargetAtTime(0, t0, .05);
    sandG.gain.setTargetAtTime(clamp(sp / 26, 0, 1) * .11, t0, .08); sandF.frequency.setTargetAtTime(900 + sp * 60, t0, .1);
    const slip = sp > 9 && Math.abs(ix) > .5 ? clamp((sp - 9) / 12, 0, 1) : 0;
    scrG.gain.setTargetAtTime(slip * .13, t0, .04); scrF.frequency.setTargetAtTime(2200 + sp * 25 + Math.sin(T * 40) * 150, t0, .05);
  }
  $('arrowWrap').dataset.speed = Math.round(sp * 3.6);
  { const se = $('spd'); if (se) { se.style.display = 'block'; se.textContent = nf(Math.round(sp * 3.6)) + ' كم/س'; } }
}
/* ---------------- licensed local car radio ---------------- */
const radio = { li: 0, failed: 0, want: false, vol: 60, mode: 'local' };
const RADIO_LOCAL = [
  { f: 'emirati-joy', t: 'فرحة الإمارات 🎉' }, { f: 'shalibah', t: 'شاليبة الفرح' }, { f: 'arabian-princess', t: 'فرحة الخليج' },
  { f: 'caravan', t: 'قافلة الفرح' }, { f: 'hyoshi', t: 'ليالي الإمارات' }, { f: 'desert', t: 'لحن الصحراء' }, { f: 'synth', t: 'إيقاع الخليج' }
];
const radioAu = new Audio('./music/emirati-joy.mp3?v=95'); radioAu.preload = 'auto'; radioAu.setAttribute('playsinline', ''); radioAu.volume = .6; radioAu.load();
function radioResume() {
  if (!radio.want || muted) return;
  const p=radioAu.play(); if (p?.catch) p.catch(()=>{$('radioPlay').style.display='block';});
}
radioAu.addEventListener('ended',()=>{if(radio.want)radioPlay(radio.li+1);});
radioAu.addEventListener('playing',()=>{$('radioPlay').style.display='none';});
radioAu.addEventListener('error',()=>{if(radio.want && ++radio.failed<RADIO_LOCAL.length)radioPlay(radio.li+1);});
function radioPlay(i){
  radio.li=(i+RADIO_LOCAL.length)%RADIO_LOCAL.length; const tr=RADIO_LOCAL[radio.li];
  $('radioTitle').textContent='🎵 '+tr.t;
  const url='./music/'+tr.f+'.mp3?v=95'; radioAu.volume=radio.vol/100;
  if (!radioAu.src.endsWith(url) || radioAu.ended) { radioAu.src=url; radioAu.load(); }
  radioResume(); radioAu.addEventListener('canplay',()=>radioResume(),{once:true}); radioAu.addEventListener('canplaythrough',()=>radioResume(),{once:true});
}
function radioStart(){radio.want=true;radio.failed=0;$('radio').style.display='flex';radioPlay(radio.li);}
function radioStop(){radio.want=false;$('radio').style.display='none';radioAu.pause();}
$('radioPrev').addEventListener('pointerdown',e=>{e.stopPropagation();radioPlay(radio.li-1);});
$('radioNext').addEventListener('pointerdown',e=>{e.stopPropagation();radioPlay(radio.li+1);});
$('radioPlay').addEventListener('pointerdown',e=>{e.stopPropagation();radioResume();});
$('radioVol').addEventListener('input',e=>{radio.vol=+e.target.value;radioAu.volume=radio.vol/100;});

function enterCar(c) { engineStart();
  drv = c; dv.speed = 0; c.col.r = 0; $('jump').textContent = '🔥 نيترو'; $('carBtn').style.display = 'none'; $('exitBtn').style.display = 'block'; $('shopBtn').style.display = 'none';
  camDist = 12.5; pitch = .2; toast('اركب وانطلق! 🚙', 900); radioStart();
}
function exitCar() { const se0 = $('spd'); if (se0) se0.style.display = 'none';
  const c = drv; const g = c.g; drv = null; c.col.x = g.position.x; c.col.z = g.position.z; c.col.r = 2.6; dv.speed = 0;
  const sx = g.position.x + Math.cos(c.yaw) * 3, sz = g.position.z - Math.sin(c.yaw) * 3;
  player.position.set(sx, hgt(sx, sz), sz); pv.vx = pv.vz = 0; pv.y = 0; pv.grounded = true; model.visible = true; blob.visible = true;
  $('jump').textContent = 'قفز'; $('exitBtn').style.display = 'none'; camDist = 9.5; pitch = .4; g.rotation.set(0, c.yaw, 0);
  { yaw += Math.PI; camDistS = 9.5; pitchS = .4; camInit.v = false; const ecx = player.position.x + Math.sin(yaw) * Math.cos(.4) * 9.5, ecz = player.position.z + Math.cos(yaw) * Math.cos(.4) * 9.5; let ecy = player.position.y + 1.8 + Math.sin(.4) * 9.5; ecy = Math.max(ecy, hgt(ecx, ecz) + .9); camera.position.set(ecx, ecy, ecz); camLook.set(player.position.x, player.position.y + 1.5, player.position.z); }
  if (carGain) carGain.gain.setTargetAtTime(0, AC.currentTime, .1); if (sandG) { sandG.gain.setTargetAtTime(0, AC.currentTime, .1); scrG.gain.setTargetAtTime(0, AC.currentTime, .05); } radioStop();
}
$('carBtn').addEventListener('pointerdown', e => { e.stopPropagation(); const c = nearestCar(); if (c) enterCar(c); });
$('exitBtn').addEventListener('pointerdown', e => { e.stopPropagation(); if (drv) exitCar(); });
function nearestCar() { let b = null, bd = 8.5; for (const c of cars) { const d = Math.hypot(c.g.position.x - player.position.x, c.g.position.z - player.position.z); if (d < bd) { bd = d; b = c; } } return b; }

let swimWas = false, rid = null, raceCD = 0; let last = performance.now(), T = 0, stepT = 0, hintT = 0;
const tmpV = new THREE.Vector3();
function update(dt) {
  T += dt;
  if (typeof sky !== 'undefined' && sky.on) { skyUpdate(dt); applyTime(); return; }
  if (playing && !paused) {
    if (drv) driveUpdate(dt, inp);
    else {
    // camera yaw
    yaw -= inp.camDX * .008; inp.camDX = 0;
    if (keys.KeyQ) yaw += 1.8 * dt; if (keys.KeyZ) yaw -= 1.8 * dt;
    let ix = inp.x, iy = inp.y;
    if (keys.KeyA || keys.ArrowLeft) ix -= 1; if (keys.KeyD || keys.ArrowRight) ix += 1; if (keys.KeyW || keys.ArrowUp) iy += 1; if (keys.KeyS || keys.ArrowDown) iy -= 1;
    const mag = Math.min(1, Math.hypot(ix, iy)); if (mag > .01) { ix /= Math.max(1, Math.hypot(ix, iy)); iy /= Math.max(1, Math.hypot(ix, iy)); }
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const swimNow = Math.max(hgt(player.position.x, player.position.z), platTop(player.position.x, player.position.z, player.position.y)) < -0.9;
    if (rid && swimNow && player.position.x > 130) dismount();
    const speed = rid ? (raceCD > 0 ? 0 : (rid.horse ? 17 : 13)) : (pv.boost > 0 ? 15 : 11.5) * (hasPerk('perk_sandals') ? 1.12 : 1) * (swimNow ? .55 : 1);
    const tvx = (fx * iy + rx * ix) * speed, tvz = (fz * iy + rz * ix) * speed;
    const k = 1 - Math.pow(.00012, dt); pv.vx = lerp(pv.vx, tvx, k); pv.vz = lerp(pv.vz, tvz, k);
    let [nx, nz] = walkCol(player.position.x + pv.vx * dt, player.position.z + pv.vz * dt);
    if (nx > 3000) for (const k in CLIFE) { const L = CLIFE[k]; if (Math.abs(nx - L.cx) > 400) continue;
      for (const t of L.traffic) { const tx = t.g.position.x, tz = t.g.position.z, d = Math.hypot(tx - nx, tz - nz); if (d < 2.9) { const ux = (nx - tx) / (d || 1), uz = (nz - tz) / (d || 1); nx = tx + ux * 2.9; nz = tz + uz * 2.9; pv.vx = ux * 4; pv.vz = uz * 4; if (!(bumpT > T)) { bumpT = T + 2.2; toast('🚗 انتبه للسيارة!', 900); sfx.jump(); } } }
      for (const t of L.peds) { if (t.dead || !t.g.visible) continue; const px2 = t.g.position.x, pz2 = t.g.position.z, d = Math.hypot(px2 - nx, pz2 - nz); if (d < 1.05) { const ux = (px2 - nx) / (d || 1), uz = (pz2 - nz) / (d || 1); nx = px2 - ux * 1.05; nz = pz2 - uz * 1.05; if (!(t.kn > 0)) { t.kn = 1.3; t.kvx = ux * 3.2; t.kvz = uz * 3.2; burst(px2, 1.1, pz2, 0xfff2a8, 4, 2); sfx.jump(); if (!(bumpT > T)) { bumpT = T + 2.4; toast(['🙋 حاسب يا ولدي!', '😮 على مهلك!', '🙄 ما تشوف؟'][Math.floor(Math.random() * 3)], 1100); } } } } }
    player.position.x = nx; player.position.z = nz; [nx, nz] = walkCol(nx, nz);
    player.position.x = nx; player.position.z = nz;
    let gy = Math.max(hgt(nx, nz), roadH(nx, nz) || -1e9, platTop(nx, nz, player.position.y)); const swim = gy < -0.9 && Math.hypot(nx + 62, nz + 34) > 30; if (swim) { gy = -1.05 + Math.sin(T * 2.6) * .07; if (!swimWas) { playSmp('splash1', .8); burst(nx, 0, nz, 0xbfefff, 14, 3); try { sfx.jump(); } catch (e) { } } } swimWas = swim;
    if (pv.grounded && gy < player.position.y - .6) { pv.grounded = false; pv.y = player.position.y - gy; pv.vy = 0; }
    if (inp.jump && pv.grounded) { pv.vy = 8.5; pv.grounded = false; sfx.jump(); burst(nx, gy + .1, nz, 0xe9c58a, 6, 2); }
    inp.jump = false;
    pv.vy -= 24 * dt; pv.y += pv.vy * dt;
    if (pv.y <= 0) { if (!pv.grounded && pv.vy < -3) burst(nx, gy + .1, nz, 0xe9c58a, 6, 2); pv.y = 0; pv.vy = 0; pv.grounded = true; }
    player.position.y = lerp(player.position.y, gy + pv.y, pv.grounded ? Math.min(1, dt * 20) : 1);
    if (pv.grounded) player.position.y = gy;
    const sp = Math.hypot(pv.vx, pv.vz);
    if (sp > .4) { const ta = Math.atan2(pv.vx, pv.vz); let d = ta - pv.face; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; pv.face += d * Math.min(1, dt * 12); }
    model.rotation.y = pv.face;
    pv.walk += dt * sp * 1.1;
    const sw = Math.sin(pv.walk) * Math.min(1, sp / 5) * .8;
    legL.rotation.x = sw; legR.rotation.x = -sw; armL.rotation.x = -sw * .9; armR.rotation.x = sw * .9;
    if (!pv.grounded) { armL.rotation.x = armR.rotation.x = -2.6; legL.rotation.x = .5; legR.rotation.x = -.3; }
    if (swimWas) { const st = Math.sin(T * 6) * 1.1; armL.rotation.x = -2.2 + st; armR.rotation.x = -2.2 - st; legL.rotation.x = Math.sin(T * 8) * .5; legR.rotation.x = -Math.sin(T * 8) * .5; }
    model.position.set(0, pv.grounded ? Math.abs(Math.sin(pv.walk)) * .06 * Math.min(1, sp / 5) : 0, 0);
    heroTick(dt); followBone(ghutra, 'Head', _offG); followBone(agal, 'Head', _offA); followBone(agalTail, 'Head', _offT); followBone(bisht, 'spine_03', _offB);
    // cloth life: robe drag + sway with speed, agal tail swing
    if (hero && hero.skirt) { hero.skirt.rotation.x = -sp * .014 + Math.sin(T * 2.2) * .018; hero.skirt.rotation.z = Math.sin(T * 1.7) * .013; }
    if (agalTail.visible) { agalTail.rotation.x += Math.sin(T * 3.1) * .16 + Math.min(.5, sp * .05); agalTail.rotation.z += Math.sin(T * 2.3) * .1; }
    if (ghutra.visible) { ghutra.rotation.z += Math.sin(T * 1.9) * .02; }
    if (rid) { model.position.y += rid.horse ? (.8) : -.25; armL.rotation.x = armR.rotation.x = -.9; legL.rotation.x = legR.rotation.x = -1.2; rid.g.position.set(nx, hgt(nx, nz), nz); rid.x = nx; rid.z = nz; rid.g.rotation.y = pv.face - Math.PI / 2; if (rid.horse) { const an = rid.g.userData.an; if (an) { an.play(sp > 12 ? 'Gallop' : sp > .5 ? 'Walk' : 'Idle', sp > 12 ? 1.2 : 1); an.update(dt); } } const cs = Math.sin(T * Math.min(14, sp * 1.1)) * .6 * Math.min(1, sp / 6); rid.g.userData.legs.forEach((l, i) => l.rotation.z = (i % 2 ? cs : -cs)); rid.g.position.y += Math.abs(Math.sin(T * sp * .6)) * .08;
      if (!rid.horse && hero?.bones?.mixamorigHips) {
        const info=rid.g.userData, x=info.seatX ?? -.12;
        const y=info.camelW&&Number.isFinite(info.camelSeatY) ? info.camelW.position.y+info.camelSeatY : 2.34;
        const hipY=hero.bones.mixamorigHips.getWorldPosition(_seatProbe).y-player.position.y-model.position.y;
        model.position.set(x*Math.cos(rid.g.rotation.y),rid.g.position.y-player.position.y+y+.16-hipY,-x*Math.sin(rid.g.rotation.y));
      }
      camelAudio(sp, dt); }
    if (footG) { footG.gain.setTargetAtTime(pv.grounded && sp > .6 && !rid && !muted && !swimWas ? Math.min(1, sp / 6) : 0, AC.currentTime, .08); footSrc.playbackRate.setTargetAtTime(clamp(.7 + sp / 9, .8, 1.5), AC.currentTime, .1); } else { stepT += dt * sp; if (stepT > 5.5 && pv.grounded) { stepT = 0; sfx.step(); } }
    if (pv.boost > 0) { pv.boost -= dt; shieldGlow.visible = true; shieldGlow.position.y = .25; shieldGlow.rotation.z += dt * 6; if (Math.random() < .5) burst(nx, gy + .3, nz, 0xffd25a, 1, 1); if (pv.boost <= 0) shieldGlow.visible = false; }
    }
    // pickups
    const px = player.position.x, pz = player.position.z, py = player.position.y + 1;
    for (let i = 0; i < PN; i++) {
      const p = pearlPos[i];
      if (!p.on) { p.t -= dt; if (p.t <= 0) p.on = true; continue; }
      const dx = p.x - px, dz = p.z - pz;
      if (dx * dx + dz * dz < (hasPerk('perk_magnet') ? 12 : 2.4) && Math.abs(hgt(p.x, p.z) + p.y - py) < (hasPerk('perk_magnet') ? 4 : 2.6)) collectPearl(i);
    }
    for (const f of falcons) {
      if (!f.on) { f.t -= dt; if (f.t <= 0 && !f.gold) f.on = true; continue; }
      const dx = f.x - px, dz = f.z - pz;
      if (dx * dx + dz * dz < (f.gold ? 9 : 5) && Math.abs(f.y + Math.sin(T * 2 + f.ph) * .4 - py) < (f.gold ? 6.2 : 2.8)) {
        f.on = false; f.t = 90; sfx.falcon(); burst(f.x, f.y, f.z, f.gold ? [0xffe066, 0xffffff] : [0xc88a4a, 0xffd25a], 24, 6);
        if (f.gold) { if (save.stage === 2) completeStage(); else { save.pearls += 30; toast('الصقر الذهبي! +٣٠ 🦪', 2000); } }
        else { save.falcons++; storyEvent('falcon'); pv.boost = 9; toast('طِر يا بطل! سرعة 🦅', 1500); save.pearls += 3; }
        persist(); updateHUD();
      }
    }
    // stage 2 oasis
    if (save.stage === 1 && Math.hypot(px - OA.x, pz - OA.z) < 9) completeStage();
    try { storyUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { qahwaUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { missionUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { cityMissionUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { cityLifeUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { combatUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { seaUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { raceUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { dashUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { dateUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { lifeUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { pkUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { mpUpdate(dt) } catch (e) { window.__err = e; } try { ambUpdate(dt, px, pz) } catch (e) { window.__err = e; } try { fliersUpdate(dt) } catch (e) { window.__err = e; }
    // shop proximity
    near.shop = Math.hypot(px - SHOP.x, pz - (SHOP.z + 5)) < 6.5;
    $('shopBtn').style.display = near.shop && !drv ? 'block' : 'none';
    if (!drv) $('carBtn').style.display = nearestCar() ? 'block' : 'none';
    // objective arrow
    if (save.stage === 1 || save.stage === 2) {
      const tx = save.stage === 1 ? OA.x : GOLD.x, tz = save.stage === 1 ? OA.z : GOLD.z;
      const ang = Math.atan2(tx - px, -(tz - pz)); // world bearing, 0 = -z
      const rel = ang - (-yaw) ; // camera looks along bearing -yaw... derive: forward bearing = atan2(fx, -fz) = atan2(-sin,cos)... = -yaw
      let r = ang + yaw; while (r > Math.PI) r -= 6.283; while (r < -Math.PI) r += 6.283;
      $('arrow').style.transform = `rotate(${r - Math.PI / 2}rad)`;
      $('dist').textContent = nf(Math.hypot(tx - px, tz - pz)) + ' م';
    }
    tod = (tod + dt / DAY_LEN) % 1;
  }
  // camera
  const pp = player.position;
  if (!sky.on) { const ci = pp.x > 3000; const fr = ci ? 2400 : 700; if (camera.far !== fr) { camera.far = fr; camera.updateProjectionMatrix(); } scene.fog.near += ((ci ? 380 : 90) - scene.fog.near) * .1; scene.fog.far += ((ci ? 1900 : 450) - scene.fog.far) * .1; }
  if (!isFinite(camDistS)) camDistS = camDist; if (!isFinite(pitchS)) pitchS = pitch; const kD = 1 - Math.exp(-dt * 5); camDistS += (camDist - camDistS) * kD; pitchS += (pitch - pitchS) * (1 - Math.exp(-dt * 9));
  const cx = pp.x + Math.sin(yaw) * Math.cos(pitchS) * camDistS, cz = pp.z + Math.cos(yaw) * Math.cos(pitchS) * camDistS;
  let cy = pp.y + 1.8 + Math.sin(pitchS) * camDistS;
  cy = Math.max(cy, hgt(cx, cz) + 1.3);
  let cxx = cx, czz = cz;
  for (const c of colliders) { if (c.hw) continue; const dx = cxx - c.x, dz = czz - c.z, d = Math.hypot(dx, dz), m = c.r + 1.2; if (d < m && cy < (c.r > 2 ? 6.2 : 3.2) && d > .01) { cxx = c.x + dx / d * m; czz = c.z + dz / d * m; } }
  if (!playing) { // title orbit
    const a = T * .12; camera.position.set(Math.sin(a) * 22, 6.5 + Math.sin(T * .3), 10 + Math.cos(a) * 22); camera.lookAt(0, 3, 0);
  } else {
    // keep the player in view: pull the camera in if terrain blocks the line to the head
    const hx = pp.x, hy = pp.y + 1.7, hz = pp.z; let f = 1;
    for (let k = 1; k <= 10; k++) { const t = k / 10, x = lerp(hx, cxx, t), z = lerp(hz, czz, t), y = lerp(hy, cy, t); if (hgt(x, z) + .5 > y) { f = Math.max(.62, (k - 1) / 10); break; } }
    const fx2 = lerp(hx, cxx, f), fz2 = lerp(hz, czz, f); let fy2 = lerp(hy, cy, f); fy2 = Math.max(fy2, hgt(fx2, fz2) + .9) + (f < 1 ? 1.6 : 0);
    camera.position.lerp(tmpV.set(fx2, fy2, fz2), 1 - Math.exp(-dt * (f < 1 ? 16 : 9)));
    const lt = drv ? tmpV.set(pp.x - Math.sin(yaw) * 10, pp.y + 2.4, pp.z - Math.cos(yaw) * 10) : tmpV.set(pp.x, pp.y + 1.5, pp.z); if (!camInit.v) { camLook.copy(lt); camInit.v = true; } else camLook.lerp(lt, 1 - Math.exp(-dt * 12));
    camera.lookAt(camLook);
    { const spd = drv ? Math.abs(dv.speed) : Math.hypot(pv.vx, pv.vz); const tf = (pp.x > 3000 ? 62 : 58) + clamp(spd, 0, 30) * .5; fovS += (tf - fovS) * (1 - Math.exp(-dt * 3)); if (Math.abs(camera.fov - fovS) > .05) { camera.fov = fovS; camera.updateProjectionMatrix(); } }
    // gentle auto-follow while moving forward so the camera swings behind
    if (Math.hypot(pv.vx, pv.vz) > 3 && inp.y > .3 && !Array.from(ptrs.values()).some(p => p.t === 'cam')) { let d = (Math.atan2(-pv.vx, -pv.vz)) - yaw; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; yaw += d * Math.min(1, dt * .8); }
  }
  blob.position.set(pp.x, surfY(pp.x, pp.z) + .025, pp.z); blob.scale.setScalar(Math.max(.4, 1 - pv.y * .12));
  // world anim
  const wy = Math.sin(T * 3) * .5;
  hearth.time.value=T; if(hearth.light) hearth.light.intensity=3.2+.58*Math.sin(T*10)+.28*Math.sin(T*23);
  { const p = flagMesh.geometry.attributes.position; if (!flagMesh.userData.o) flagMesh.userData.o = p.array.slice(); const o = flagMesh.userData.o; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(T * 4 + o[i * 3] * 2) * .12 * (o[i * 3] + 1.5) / 3); p.needsUpdate = true; }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 0);
  for (let i = 0; i < PN; i++) {
    const p = pearlPos[i];
    if (p.on) { const y = hgt(p.x, p.z) + p.y + Math.sin(T * 2.4 + p.ph) * .18; M.compose(V.set(p.x, y, p.z), Q.identity(), S.set(1, 1, 1)); pearlMesh.setMatrixAt(i, M); M.compose(V, Q, S.setScalar(1 + Math.sin(T * 3 + p.ph) * .12)); haloMesh.setMatrixAt(i, M); }
    else { M.compose(V.set(0, -50, 0), Q, Z); pearlMesh.setMatrixAt(i, M); haloMesh.setMatrixAt(i, M); }
  }
  pearlMesh.instanceMatrix.needsUpdate = true; haloMesh.instanceMatrix.needsUpdate = true;
  for (const f of falcons) {
    f.g.visible = f.on; if (f.beam) f.beam.visible = f.on;
    if (f.on) { const t = T * 1.2 + f.ph; f.g.position.y = f.y + Math.sin(T * 2 + f.ph) * .4; f.g.rotation.y = f.gold ? T * .8 : Math.sin(t) * .6; const fl = Math.sin(T * 9 + f.ph) * .4 + .1; f.g.userData.wL.rotation.z = fl; f.g.userData.wR.rotation.z = -fl; if (f.beam) f.beam.material.opacity = .2 + Math.sin(T * 3) * .06; }
  }
  for (const c of camels) {
    if (c === rid) continue;
    if (c.horse) { const an = c.g.userData.an; if (an) an.update(dt); c.g.position.set(c.x, hgt(c.x, c.z), c.z); c.g.rotation.y = c.ph * 1.7 + .5; continue; }
    if (c.mode === 'walk') {
      const a = T * c.w + c.ph * 2; c.x = c.cx + Math.cos(a) * c.R * 3; c.z = c.cz + Math.sin(a) * c.R * 3;
      c.g.position.set(c.x, hgt(c.x, c.z), c.z); c.g.rotation.y = -a - Math.PI / 2 + Math.PI; 
      const sw = Math.sin(T * 3 + c.ph) * .5; c.g.userData.legs.forEach((l, i) => l.rotation.z = (i % 2 ? sw : -sw));
      c.g.rotation.y = Math.atan2(-Math.sin(a), Math.cos(a)) * 0 + (Math.PI / 2 - a - Math.PI / 2) ; // face along tangent
      c.g.rotation.y = -(a + Math.PI / 2) + Math.PI / 2;
    } else { c.g.userData.legs.forEach(l => l.rotation.z = 0); c.g.position.y = hgt(c.x, c.z) - .5 + Math.sin(T + c.ph) * .02; c.g.rotation.y = c.ph * 1.7 + .5; }
  }
  // drift car
  carState.a += dt * .55;
  const a = carState.a, cxp = DR.x + Math.cos(a) * DR.r, czp = DR.z + Math.sin(a) * DR.r;
  const tangent = Math.atan2(-Math.sin(a), Math.cos(a)) * 0; // placeholder
  // travel direction (counter-clockwise): (-sin a, cos a); heading = travel dir rotated for drift
  const travel = Math.atan2(-Math.sin(a), Math.cos(a));       // atan2(x,z) uses x first
  const headTravel = Math.atan2(-Math.sin(a), Math.cos(a));
  car.position.set(cxp, hgt(cxp, czp), czp);
  car.rotation.y = headTravel + .75 + Math.sin(T * 2) * .08; car.rotation.z = Math.sin(T * 2) * .03;
  car.children.forEach((c, i) => { if (i > 0) c.rotation.y = 0; });
  markT -= dt; if (markT <= 0) {
    markT = .1; for (const s of [-1, 1]) {
      const rx = Math.cos(car.rotation.y), rz = -Math.sin(car.rotation.y), bx = -Math.sin(car.rotation.y), bz = -Math.cos(car.rotation.y);
      const x = cxp + rx * s * 1 + bx * 1.4 * -1 * -1, z = czp + rz * s * 1 + bz * 1.4 * -1 * -1;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), headTravel + .3);
      markMesh.setMatrixAt(markI, new THREE.Matrix4().compose(new THREE.Vector3(x, hgt(x, z) + .04, z), q, new THREE.Vector3(1, 1, 1))); markI = (markI + 1) % MARKS;
    }
    markMesh.instanceMatrix.needsUpdate = true;
    burst(cxp - Math.sin(car.rotation.y) * -1.6, hgt(cxp, czp) + .4, czp - Math.cos(car.rotation.y) * -1.6, 0xe8d9b8, 2, 1.5, true);
  }
  const dCar = Math.hypot(player.position.x - cxp, player.position.z - czp);
  if (carGain && !muted) { carGain.gain.setTargetAtTime(0, AC.currentTime, .1); carOsc.frequency.setTargetAtTime(55 + Math.sin(T * 3) * 10 + 20 * Math.abs(Math.sin(T * .9)), AC.currentTime, .1); }
  if (playing && dCar < 15 && T - hintT > 25) { hintT = T; toast('هجولة! 🚙💨', 1500); sfx.honk(); }
  updateParticles(dt);
  applyTime();
}
let _pf={n:0,t:0,lvl:0};
function perfGuard(dt){ _pf.n++; _pf.t+=dt; if(_pf.t<3) return; const fps=_pf.n/_pf.t; _pf.n=0; _pf.t=0;
 if(fps<24 && _pf.lvl<3){ _pf.lvl++; if(_pf.lvl==1){ sun.shadow.mapSize.set(512,512); if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null;} }
  else if(_pf.lvl==2){ renderer.setPixelRatio(1); composer.setPixelRatio(1); bloomPass.enabled=false; resize(); } else { bloomPass.enabled=false; renderer.shadowMap.enabled=false; scene.traverse(o=>{if(o.material)o.material.needsUpdate=true;}); } } }
function loop(now) {
  const raw = (now - last) / 1000, dt = Math.min(.05, raw); last = now;
  if (raw > 0 && raw < 1) perfGuard(raw);
  try { update(dt); } catch (e) { window.__err = e; }
  try { composer.render(); } catch (e) { }
  requestAnimationFrame(loop);
}

/* ---------------- start ---------------- */
function begin() {
  const willSky = !mp.room && !/nosky/.test(location.search);
  if (willSky) holdIntroMusic(true);
  if (!userMuted) setMuted(false);
  playing = true; paused = false; $('start').classList.add('hidden'); $('hud').style.display = 'block';
  yaw = 0; player.position.set(0, 0, 10); updateHUD();
  if (mp.room) { save.started = true; toast('🔗 غرفة ' + mp.room + ': ننقلك لصديقك...', 2600); } else if (!/nosky/.test(location.search)) startSkydive(); else if (!save.started) { save.started = true; persist(); toast('هلا بك! اجمع اللآلئ 🦪', 2200); }
  if (save.stage === 0 && save.stageCount === 0) setTimeout(() => toast('اسحب يمين الشاشة لتدوير الكاميرا', 2600), 2600);
}
$('playBtn').addEventListener('click', begin);
{ const hp = document.createElement('div'); hp.className = 'pill'; hp.textContent = '🏠'; hp.style.cssText = 'pointer-events:auto;cursor:pointer'; $('menuBtn').parentNode.insertBefore(hp, $('menuBtn')); hp.addEventListener('pointerdown', e => { e.stopPropagation(); $('homeBtn').click(); }); }
$('menuBtn').addEventListener('pointerdown', e => { e.stopPropagation(); paused = true; clearInput(); $('pause').classList.remove('hidden'); });
$('resumeBtn').addEventListener('click', () => { $('pause').classList.add('hidden'); paused = false; });
$('homeBtn').addEventListener('click', () => { $('pause').classList.add('hidden'); playing = false; paused = true; clearInput(); $('hud').style.display = 'none'; $('start').classList.remove('hidden'); $('playBtn').textContent = 'تابع المغامرة'; });
if (save.stage > 0 || save.pearls > 0) $('resume').textContent = `تقدمك محفوظ: 🦪 ${nf(save.pearls)}`;
/* ---------------- story: elder, quests, heritage ---------------- */
const MJ = { x: -12, z: -4 };
const elder = new THREE.Group();
{
  const body = new THREE.Mesh(merge([part(new THREE.CylinderGeometry(1, 1.5, 1, 8), 0xf6f1e6, 0, 1.0, 0, 0, 0, 0, .3, 1.2, .26), box(1.0, 1.3, .12, 0x2a2118, 0, 1.0, -.28), box(.3, 1.2, .5, 0x2a2118, -.5, 1.05, -.05), box(.3, 1.2, .5, 0x2a2118, .5, 1.05, -.05),
    sph(.27, 0xa66d3d, 0, 1.9, 0), sph(.05, 0x151515, -.1, 1.93, .23), sph(.05, 0x151515, .1, 1.93, .23), box(.34, .3, .12, 0xe8e8e8, 0, 1.68, .22),
    part(new THREE.SphereGeometry(1, 8, 6, 0, 6.283, 0, 1.95), 0xffffff, 0, 1.93, -.02, 0, 0, 0, .34, .35, .34), box(.55, .75, .06, 0xffffff, 0, 1.55, -.3)]), matP);
  elder.add(body);
  const ag = new THREE.Mesh(new THREE.TorusGeometry(.3, .045, 5, 12), new THREE.MeshLambertMaterial({ color: 0x151515 })); ag.rotation.x = Math.PI / 2; ag.position.y = 2.06; elder.add(ag);
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 1.9, 5), new THREE.MeshLambertMaterial({ color: 0x6b4423 })); stick.position.set(.5, .95, .25); elder.add(stick);
}
{ // majlis: rug, cushions, canopy, dallah, coffee cups
  const L = [box(7, .06, 5, 0x9c2b2b, 0, .03, 0), box(6.4, .07, .5, 0xe8c45a, 0, .05, -2.1), box(6.4, .07, .5, 0xe8c45a, 0, .05, 2.1)];
  for (let i = -2; i <= 2; i++) { L.push(box(1.1, .5, .8, i % 2 ? 0x2f6f8f : 0x1f5a45, i * 1.3, .3, -1.9)); L.push(box(1.1, .5, .8, i % 2 ? 0x2f6f8f : 0x1f5a45, i * 1.3, .3, 1.9)); }
  for (const [x, z] of [[-3.4, -2.6], [3.4, -2.6], [-3.4, 2.6], [3.4, 2.6]]) L.push(box(.18, 3.2, .18, 0x6b4423, x, 1.6, z));
  L.push(box(7.2, .14, .3, 0xc0392b, 0, 3.2, -2.6), box(7.2, .14, .3, 0x1b6b3a, 0, 3.2, 2.6), box(.3, .14, 5.2, 0xf2e6c9, -3.4, 3.2, 0), box(.3, .14, 5.2, 0xf2e6c9, 3.4, 3.2, 0));
  L.push(part(new THREE.CylinderGeometry(.18, .3, .5, 8), 0xd9a21b, 0, .3, 0), part(new THREE.CylinderGeometry(.08, .12, .3, 8), 0xd9a21b, 0, .7, 0), box(.5, .06, .06, 0xd9a21b, .3, .6, 0));
  const m = new THREE.Mesh(merge(L), matV); m.position.set(MJ.x, hgt(MJ.x, MJ.z), MJ.z); scene.add(m);
  elder.position.set(MJ.x + 1.2, hgt(MJ.x, MJ.z) + .06, MJ.z + .3); elder.rotation.y = .5; scene.add(elder);
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.fillStyle = 'rgba(30,20,10,.75)'; x.beginPath(); x.roundRect(4, 4, 248, 56, 22); x.fill(); x.fillStyle = '#ffe9a8'; x.font = 'bold 34px sans-serif'; x.textAlign = 'center'; x.fillText('العم سالم 👴', 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(3.2, .8, 1); sp.position.set(0, 3.0, 0); sp.renderOrder = 9; elder.add(sp);
  const ex = new THREE.Mesh(new THREE.ConeGeometry(.25, .6, 4), new THREE.MeshBasicMaterial({ color: 0xffd25a })); ex.rotation.x = Math.PI; ex.position.y = 2.5; elder.add(ex); elder.userData.ex = ex;
}
colliders.push({ x: MJ.x + 1.2, z: MJ.z + .3, r: .8 });
// crown on player
const crown = new THREE.Mesh(merge([part(new THREE.CylinderGeometry(1, .8, 1, 8, 1, true), 0xffd23a, 0, 0, 0, 0, 0, 0, .3, .16, .3), ...[0, 1, 2, 3, 4].map(i => part(new THREE.ConeGeometry(1, 1, 4), 0xffe066, Math.cos(i * 1.2566) * .27, .17, Math.sin(i * 1.2566) * .27, 0, 0, 0, .08, .2, .08)), sph(.05, 0xd2222d, 0, .1, .3)]), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x6a5000, side: THREE.DoubleSide }));
crown.position.y = 2.28; crown.visible = !!save.crown; model.add(crown);
if (save.q == null) { save.q = 0; save.qp = 0; save.qs = 0; save.heritage = []; }
const ELDER = 'العم سالم';
const Q = [
  { t: 'تحدث مع العم سالم في المجلس', tgt: () => MJ },
  { t: 'اجمع ٨ لآلئ', goal: 8, reward: 10, h: ['🦪 الغوص على اللؤلؤ', 'كان أهل الخليج يغوصون على اللؤلؤ قبل النفط، وكان من أغلى كنوز البحر. الغواص يحبس نفسه ويجمع المحار بيده.'] },
  { t: 'اذهب إلى الواحة', tgt: () => OA, reward: 12, h: ['🌴 الواحة والنخيل', 'النخلة شجرة الخير في الإمارات. التمر والقهوة العربية أول ما يقدّم للضيف في المجلس.'] },
  { t: 'أمسك صقراً', goal: 1, tgt: () => { let b = null, bd = 1e9; for (const f of falcons) if (f.on && !f.gold) { const d = Math.hypot(f.x - player.position.x, f.z - player.position.z); if (d < bd) { bd = d; b = f; } } return b; }, reward: 15, h: ['🦅 الصقارة', 'الصقارة رياضة عريقة في الإمارات، والصقر يعامل كفرد من العائلة وله جواز سفر خاص.'] },
  { t: 'قُد الهجولة ٢٠ ثانية', goal: 20, tgt: () => { let b = null, bd = 1e9; for (const c of cars) { const d = Math.hypot(c.g.position.x - player.position.x, c.g.position.z - player.position.z); if (d < bd) { bd = d; b = c.g.position; } } return b; }, reward: 20, h: ['🚙 التطعيس', 'التطعيس هو القيادة على الكثبان الرملية. يحب شباب الخليج رحلات البر والكشتة في الصحراء.'] },
  { t: 'ارجع إلى العم سالم', tgt: () => MJ }
];
const dlgEl = document.createElement('div'); dlgEl.id = 'dlg'; dlgEl.className = 'hidden';
dlgEl.innerHTML = '<div class="box"><div class="who" id="dlgWho"></div><div class="tx" id="dlgTx"></div><button class="big" id="dlgNext">التالي ◀</button></div>';
document.body.appendChild(dlgEl);
const qpEl = document.createElement('div'); qpEl.id = 'qp'; qpEl.className = 'pill'; $('hud').appendChild(qpEl);
const talkBtn = document.createElement('button'); talkBtn.className = 'btn'; talkBtn.id = 'talkBtn'; talkBtn.textContent = '💬 تحدث'; $('hud').appendChild(talkBtn);
let dlgQ = [], dlgDone = null;
function showDlg(who, lines, done) { dlgQ = lines.slice(); dlgDone = done || null; paused = true; clearInput(); $('dlgWho').textContent = who; dlgEl.classList.remove('hidden'); dlgAdv(true); }
function dlgAdv(first) {
  if (!first && !dlgQ.length) { dlgEl.classList.add('hidden'); paused = false; const d = dlgDone; dlgDone = null; if (d) d(); return; }
  { const ln = dlgQ.shift(); $('dlgTx').textContent = ln; try { say(ln); } catch (e) { } } $('dlgNext').textContent = dlgQ.length ? 'التالي ◀' : 'حسناً ✓'; try { sfx.pearl && sfx.pearl(); } catch (e) { }
}
$('dlgNext').addEventListener('click', () => dlgAdv(false));
function nextQuestIntro() { if (Q[save.q]) { toast('📜 مهمة جديدة: ' + Q[save.q].t, 2800); } updateQ(); }
function questDone() {
  const q = Q[save.q]; save.pearls += q.reward || 0; save.heritage.push(save.q); persist(); updateHUD(); sfx.win();
  burst(player.position.x, player.position.y + 2, player.position.z, [0xffd25a, 0xffffff, 0x00873c, 0xff0000], 40, 6);
  save.q++; save.qp = 0; persist();
  showDlg('🏺 اكتشفت التراث: ' + q.h[0], [q.h[1], `+${q.reward} 🦪`], nextQuestIntro);
}
function storyEvent(kind) {
  const q = Q[save.q]; if (!q || !playing) return;
  if (kind === 'pearl' && save.q === 1) { save.qp++; if (save.qp >= q.goal) questDone(); }
  if (kind === 'falcon' && save.q === 3) questDone();
  updateQ();
}
function updateQ() {
  const q = Q[save.q]; const st = STAGES[save.stage];
  const stT = st ? st.t() + (save.stage === 0 ? ` (${nf(save.stageCount)}/${nf(st.goal)})` : '') : '';
  let qT;
  if (!q) { const m = MS[save.ms]; qT = m ? `🎯 ${nf((save.ms || 0) + 1)}/${nf(MS.length)} ${m.t}${m.prog ? ' ' + m.prog() : ''}` : '👑 قائد رحلة الاتحاد'; }
  else qT = `📜 ${nf(save.q + 1)}/٦ ${q.t}` + (save.q === 1 ? ` (${nf(save.qp)}/${nf(q.goal)})` : save.q === 4 ? ` (${nf(Math.floor(save.qp))}/${nf(q.goal)})` : '');
  const mob = matchMedia('(max-width:700px)').matches;
  qpEl.textContent = mob ? qT : (stT ? stT + ' · ' + qT : qT);
}
talkBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); talkElder(); });
talkBtn.addEventListener('click', e => { e.stopPropagation(); if (!paused) talkElder(); });
function talkElder() {
  if (save.q === 0) showDlg(ELDER, ['السلام عليكم يا ولدي! هلا والله فيك في مجلسنا.', 'هذي الصحراء فيها تراث وخير كثير، وأنا أبيك تصير بطل الصحراء.', 'أول مهمة: اجمع ٨ لآلئ، وبعدها زر الواحة، وأمسك صقراً، وجرّب الهجولة. ثم ارجع لي!'], () => { save.q = 1; persist(); nextQuestIntro(); });
  else if (save.q === 5) showDlg(ELDER, ['ما شاء الله عليك! أنجزت كل المهمات.', 'تعرف الآن اللؤلؤ والنخيل والصقارة والتطعيس. هذا تراث أجدادنا يا بطل.', '👑 نتوجك بطل الصحراء! وهذي ٥٠ لؤلؤة هدية.'], () => { save.q = 6; save.crown = true; save.pearls += 50; crown.visible = true; persist(); updateHUD(); updateQ(); sfx.win(); burst(player.position.x, player.position.y + 2, player.position.z, [0xffd25a, 0xffffff, 0xff0000, 0x00873c, 0x000000], 80, 8); toast('👑 بطل الصحراء!', 3500); });
  else if (save.q > 5) showDlg(ELDER, ['أهلاً بطل الصحراء! مجلسي مفتوح لك دائماً. اجمع اللآلئ وزيّن مظهرك من الدكان.']);
  else showDlg(ELDER, ['أنت في الطريق الصحيح يا بطل! ' + Q[save.q].t + '.']);
}

/* ---------------- majlis qahwa interaction ---------------- */
const QH = { on: false, t: 0, cool: 0, ate: false, sip: false, sx: MJ.x - 1.6, sz: MJ.z + .4 };
const qBtn = document.createElement('button'); qBtn.className = 'btn'; qBtn.id = 'qBtn'; qBtn.textContent = '☕ اجلس واشرب قهوة'; qBtn.style.cssText = 'left:50%;transform:translateX(-50%);bottom:calc(170px + env(safe-area-inset-bottom));border-radius:30px;padding:12px 20px;font-size:19px;background:linear-gradient(#8a5a2b,#5e3a18);display:none'; $('hud').appendChild(qBtn);
const dallah = new THREE.Group(); {
  const gm = new THREE.MeshLambertMaterial({ color: 0xd8a836 });
  const b = new THREE.Mesh(new THREE.CylinderGeometry(.1, .2, .42, 10), gm); b.position.y = .21; dallah.add(b);
  const nk = new THREE.Mesh(new THREE.CylinderGeometry(.05, .1, .22, 8), gm); nk.position.y = .52; dallah.add(nk);
  const lid = new THREE.Mesh(new THREE.SphereGeometry(.06, 8, 6), gm); lid.position.y = .66; dallah.add(lid);
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(.02, .04, .4, 6), gm); sp.position.set(.28, .42, 0); sp.rotation.z = -.9; dallah.add(sp);
  const hd = new THREE.Mesh(new THREE.TorusGeometry(.2, .025, 5, 10, Math.PI), gm); hd.position.set(-.1, .4, 0); hd.rotation.z = Math.PI / 2; dallah.add(hd);
}
dallah.visible = false; scene.add(dallah);
const stream = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .5, 5), new THREE.MeshBasicMaterial({ color: 0x6b3a14 })); stream.visible = false; scene.add(stream);
const cup = new THREE.Mesh(new THREE.CylinderGeometry(.07, .05, .1, 8), new THREE.MeshLambertMaterial({ color: 0xf4efe4 })); cup.visible = false; scene.add(cup);
const dateDish = new THREE.Group(); { const pl = new THREE.Mesh(new THREE.CylinderGeometry(.35, .3, .05, 12), new THREE.MeshLambertMaterial({ color: 0xc9b27a })); dateDish.add(pl); for (let i = 0; i < 9; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(.07, 6, 5), new THREE.MeshLambertMaterial({ color: 0x4a2a12 })); d.scale.y = .7; const a = i * 2.4, r = .08 + (i % 3) * .07; d.position.set(Math.cos(a) * r, .07 + (i > 5 ? .06 : 0), Math.sin(a) * r); dateDish.add(d); } }
dateDish.position.set(MJ.x - .2, hgt(MJ.x, MJ.z) + .45, MJ.z + 1.2); scene.add(dateDish);
function slurp() { if (!AC || muted) return; const t = AC.currentTime; for (let i = 0; i < 3; i++) tone(700 + i * 120, .12, 'sine', .04, .6, i * .09); }
function pourSnd() { if (!AC || muted) return; tone(900, .9, 'sine', .03, .5); tone(1300, .8, 'triangle', .02, .6, .05); const s = AC.createBufferSource(); s.buffer = noiseBuf || AC.createBuffer(1, 4410, 44100); const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3000; const g = AC.createGain(); g.gain.setValueAtTime(.05, AC.currentTime); g.gain.exponentialRampToValueAtTime(.001, AC.currentTime + .9); s.connect(f); f.connect(g); g.connect(master); s.start(); }
function crunch() { if (!AC || muted) return; tone(180, .05, 'square', .06, .7); tone(140, .06, 'square', .05, .7, .06); }
function qahwaStart() {
  if (QH.on || QH.cool > 0 || drv || rid) return; QH.on = true; QH.t = 0; QH.ate = false; QH.sip = false; QH.pour = false; QH.cl = false; QH.drank = false;
  toast('☕ تفضل يا ولدي، قهوة الضيف', 1800); say('تفضل', .8);
}
qBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); qahwaStart(); });
function qahwaUpdate(dt, px, pz) {
  QH.cool -= dt;
  const near = Math.hypot(px - MJ.x, pz - MJ.z) < 6 && !drv && !rid && !QH.on && QH.cool <= 0;
  qBtn.style.display = near ? 'block' : 'none';
  if (!QH.on) { dallah.visible = stream.visible = cup.visible = false; return; }
  QH.t += dt; const t = QH.t, gy = hgt(MJ.x, MJ.z);
  // freeze and sit the player facing the elder
  player.position.set(QH.sx, gy, QH.sz); pv.vx = pv.vz = 0; pv.face = Math.atan2(elder.position.x - QH.sx, elder.position.z - QH.sz); model.rotation.y = pv.face;
  model.position.y = -.38; legL.rotation.x = legR.rotation.x = -1.45; model.visible = true;
  const ex = elder.position.x, ez = elder.position.z;
  const hold = t > 1 && t < 5.2;
  // dallah in the elder hand, tilts to pour into the cup held out by the player
  dallah.visible = hold; stream.visible = false; cup.visible = t > 1.4 && t < 7.2;
  const cx = QH.sx + (ex - QH.sx) * .35, cz = QH.sz + (ez - QH.sz) * .35;
  const tilt = t > 2 && t < 4.2 ? Math.min(1, (t - 2) * 2) * .9 : t > 4.2 ? Math.max(0, 1 - (t - 4.2) * 3) * .9 : 0;
  dallah.position.set(ex - (ex - cx) * .5, gy + 1.3 + Math.sin(T * 2) * .02, ez - (ez - cz) * .5); dallah.rotation.set(0, Math.atan2(cx - ex, cz - ez) - Math.PI / 2, -tilt);
  cup.position.set(cx, gy + (t < 5.4 ? 1.05 : 1.05 + Math.min(1, (t - 5.4) * .5) * .35), cz);
  if (t > 2.2 && t < 4.1) { stream.visible = true; stream.position.set(cx, gy + 1.25, cz); stream.scale.y = 1; }
  if (t > 2.2 && !QH.pour) { QH.pour = true; pourSnd(); }
  armR.rotation.x = t > 1.2 && t < 5.4 ? -1.5 : t > 5.4 && t < 7 ? -2.4 : 0; armL.rotation.x = t > 3.5 && t < 4.6 ? -.9 : 0;
  if (t > 5.4 && !QH.sip) { QH.sip = true; slurp(); toast('بسم الله... 😋', 1200); }
  if (t > 6.6 && !QH.ate) { QH.ate = true; crunch(); toast('🌴 تمر مع القهوة', 1100); armL.rotation.x = -2.4; burst(QH.sx, gy + 1.2, QH.sz, 0x4a2a12, 4, 1.2); }
  if (t > 7.4 && !QH.drank) { QH.drank = true; MSC.qahwa++; save.pearls += 3; persist(); updateHUD(); sfx.pearl(); toast('الله يعطيك العافية! +٣ لؤلؤات 🦪', 1800); say('الحمد لله', .8); }
  if (t > 8.2) { QH.on = false; QH.cool = 40; armR.rotation.x = armL.rotation.x = 0; model.position.y = 0; legL.rotation.x = legR.rotation.x = 0; player.position.set(QH.sx + 1.2, gy, QH.sz + .6); }
}

/* ---------------- chapter 2: رحلة الاتحاد missions ---------------- */
if (save.ms == null) save.ms = 0;
let MSB = null, msShown = -1;
const MS = [
  { t: 'قد الدفع الرباعي إلى ميناء الصيادين', tgt: () => ({ x: 146, z: 0 }), ok: (px, pz) => drv && Math.hypot(px - 146, pz) < 16, r: 25 },
  { t: 'اسبح والتقط ٥ لآلئ من البحر', tgt: () => ({ x: 175, z: 0 }), prog: () => `(${nf(Math.min(5, MSC.sea - MSB.sea))}/٥)`, ok: () => MSC.sea - MSB.sea >= 5, r: 30 },
  { t: 'اقفز واقطف ٦ تمرات من النخيل', tgt: () => OA, prog: () => `(${nf(Math.min(6, MSC.dates - MSB.dates))}/٦)`, ok: () => MSC.dates - MSB.dates >= 6, r: 25 },
  { t: 'اركب هجيناً وصل إلى قلعة الجاهلي في العين', tgt: () => FORT, ok: (px, pz) => !!rid && Math.hypot(px - FORT.x, pz - FORT.z) < 16, r: 30 },
  { t: 'اجلس في المجلس واشرب قهوة الضيافة', tgt: () => MJ, ok: () => MSC.qahwa - MSB.qahwa >= 1, r: 20 },
  { t: 'فز بسباق الهجن عند البوابة', tgt: () => ({ x: RS.x, z: RS.z }), ok: () => MSC.race - MSB.race >= 1, r: 60 }
];
const AR = ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة'];
const mbEl = document.createElement('div'); mbEl.id = 'mbanner'; mbEl.style.cssText = 'position:fixed;left:50%;top:26%;transform:translateX(-50%) scale(.9);z-index:60;pointer-events:none;text-align:center;opacity:0;transition:opacity .5s,transform .5s;direction:rtl;font-family:inherit;background:linear-gradient(rgba(20,14,6,.78),rgba(20,14,6,.55));border-top:2px solid #e8c15a;border-bottom:2px solid #e8c15a;padding:10px 26px;min-width:240px'; document.body.appendChild(mbEl);
function banner(a, b, ms = 3600) { mbEl.innerHTML = `<div style="color:#e8c15a;font-size:15px;letter-spacing:1px">${a}</div><div style="color:#fff;font-size:22px;font-weight:700;margin-top:2px">${b}</div>`; mbEl.style.opacity = 1; mbEl.style.transform = 'translateX(-50%) scale(1)'; clearTimeout(banner.h); banner.h = setTimeout(() => { mbEl.style.opacity = 0; mbEl.style.transform = 'translateX(-50%) scale(.9)'; }, ms); }
function missionUpdate(dt, px, pz) {
  if (save.q < 6 || !playing || paused) return; const m = MS[save.ms];
  if (!m) { if (msShown !== 99) { msShown = 99; if (!save.crown2) { save.crown2 = 1; persist(); banner('🏆 اكتملت الرحلة', 'قائد رحلة الاتحاد', 5000); save.pearls += 100; persist(); updateHUD(); sfx.win(); burst(px, player.position.y + 2, pz, [0xffd25a, 0xffffff, 0x00873c, 0xff0000], 50, 7); say('ما شاء الله! أنت قائد الرحلة'); } updateQ(); } return; }
  if (msShown !== save.ms) { msShown = save.ms; MSB = Object.assign({}, MSC); banner('المهمة ' + AR[save.ms], m.t); say(m.t, .9); updateQ(); }
  else if (!MSB) MSB = Object.assign({}, MSC);
  if (m.prog) updateQ();
  if (m.ok(px, pz)) { save.pearls += m.r; save.ms++; persist(); updateHUD(); sfx.win(); burst(px, player.position.y + 2, pz, [0xffd25a, 0xffffff, 0x00873c], 26, 5); toast('✅ أنجزت المهمة +' + nf(m.r) + ' 🦪', 2200); updateQ(); }
}

/* ---------------- chapter 3: الرماية + حمارة القايلة (boss) ---------------- */
MSC.range = 0; MSC.boss = 0;
const RNG = { x: -62, z: -8 }, BOSSP = { x: -40, z: -108 };
let bossHP = 10, myHP = 3, bossCD = 0, bossHit = 0;
const rngT = [];
for (let i = 0; i < 5; i++) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(merge([box(.18, 2.2, .18, 0x6b4423, 0, 1.1, 0)]), matP);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, .16, 20), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  disc.rotation.x = Math.PI / 2; disc.position.y = 2.4;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(.75, .75, .18, 20), new THREE.MeshLambertMaterial({ color: 0xc0272d })); ring.rotation.x = Math.PI / 2; ring.position.set(0, 2.4, 0);
  const eye = new THREE.Mesh(new THREE.CylinderGeometry(.32, .32, .2, 16), new THREE.MeshLambertMaterial({ color: 0xffd23a })); eye.rotation.x = Math.PI / 2; eye.position.set(0, 2.4, 0);
  g.add(pole, disc, ring, eye); g.scale.setScalar(1.5); g.visible = false; scene.add(g);
  rngT.push({ g, bx: RNG.x + (i - 2) * 6, bz: RNG.z - 14 - (i % 2) * 4, ph: i * 1.3, t: 0, on: true });
}
// boss: حمارة القايلة (folklore creature, original low-poly)
const boss = new THREE.Group();
{
  const fur = 0x3b2a24;
  const body = new THREE.Mesh(merge([box(2.4, 1.7, 4.2, fur, 0, 2.5, 0), box(1.5, 1.6, 1.8, 0x4a342b, 0, 3.0, 2.6), box(1.0, .9, 1.4, 0x5a4034, 0, 2.7, 4.0), box(.35, 1.6, .3, fur, -.6, 4.4, 2.4, 0, 0, -.3), box(.35, 1.6, .3, fur, .6, 4.4, 2.4, 0, 0, .3), sph(.2, 0xff2a1a, -.5, 3.4, 3.4), sph(.2, 0xff2a1a, .5, 3.4, 3.4), box(.25, .25, 2.2, 0xff7a1a, 0, 3.0, -2.8)]), matP); boss.add(body);
  boss.userData.body = body; boss.userData.legs = [];
  for (const [lx, lz] of [[-.8, 1.4], [.8, 1.4], [-.8, -1.4], [.8, -1.4]]) { const l = new THREE.Mesh(merge([box(.5, 1.9, .5, 0x2a1d19, 0, -.95, 0)]), matP); l.position.set(lx, 1.9, lz); boss.add(l); boss.userData.legs.push(l); }
  const glow = new THREE.PointLight(0xff4a1a, 1.4, 22); glow.position.set(0, 3.5, 3); boss.add(glow);
  boss.scale.setScalar(1.35); boss.visible = false; scene.add(boss);
}
const bossUI = document.createElement('div'); bossUI.style.cssText = 'position:fixed;bottom:calc(150px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);z-index:55;pointer-events:none;display:none;text-align:center;direction:rtl;font-weight:800;color:#fff;text-shadow:0 2px 4px #000;font-size:15px';
bossUI.innerHTML = '<div id="bossN">👹 حمارة القايلة</div><div style="width:220px;height:12px;background:rgba(0,0,0,.55);border-radius:8px;overflow:hidden;margin:3px auto;border:1px solid #e8c15a"><i id="bossBar" style="display:block;height:100%;width:100%;background:linear-gradient(90deg,#c0272d,#ff7a1a)"></i></div><div id="myHP" style="font-size:20px"></div>';
document.body.appendChild(bossUI);
const throwBtn = document.createElement('button'); throwBtn.className = 'btn'; throwBtn.id = 'throwBtn'; throwBtn.textContent = '🎯 ارمِ';
throwBtn.style.cssText = 'right:18px;bottom:calc(138px + env(safe-area-inset-bottom));width:84px;height:84px;font-size:18px;background:linear-gradient(#e0483a,#a32018);display:none;z-index:50';
$('hud').appendChild(throwBtn);
const shots = [];
const shotMat = new THREE.MeshBasicMaterial({ color: 0xffd25a }), shotGeo = new THREE.SphereGeometry(.28, 8, 6);
const _dir = new THREE.Vector3();
function throwNow() {
  if (!playing || paused || drv || (save.ms !== 6 && save.ms !== 7)) return;
  camera.getWorldDirection(_dir); _dir.y = 0; _dir.normalize();
  const px = player.position.x, pz = player.position.z, py = player.position.y + 1.6;
  let best = null, bd = 1e9; const cands = save.ms === 6 ? rngT.filter(t => t.on && t.g.visible).map(t => ({ x: t.g.position.x, y: 3.6 + t.g.position.y, z: t.g.position.z })) : (boss.visible ? [{ x: boss.position.x, y: boss.position.y + 3, z: boss.position.z }] : []);
  for (const c of cands) { const dx = c.x - px, dz = c.z - pz, d = Math.hypot(dx, dz); const dot = (dx * _dir.x + dz * _dir.z) / (d || 1); if (dot > .82 && d < bd) { bd = d; best = c; } }
  const m = new THREE.Mesh(shotGeo, shotMat); m.position.set(px, py, pz); scene.add(m);
  let vx = _dir.x, vy = 0, vz = _dir.z;
  if (best) { const dx = best.x - px, dy = best.y - py, dz = best.z - pz, d = Math.hypot(dx, dy, dz); vx = dx / d; vy = dy / d; vz = dz / d; }
  shots.push({ m, vx: vx * 42, vy: vy * 42, vz: vz * 42, t: 0 }); try { sfx.jump(); } catch (e) { }
}
throwBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); throwNow(); });
addEventListener('keydown', e => { if (e.code === 'KeyF') throwNow(); });
function bossReset() { bossHP = 10; myHP = 3; bossCD = 1.5; boss.position.set(BOSSP.x, hgt(BOSSP.x, BOSSP.z), BOSSP.z); }
function hudHearts() { const hp = $('myHP'); if (hp) hp.textContent = '❤️'.repeat(Math.max(0, myHP)) + '🖤'.repeat(Math.max(0, 3 - myHP)); const b = $('bossBar'); if (b) b.style.width = (bossHP * 10) + '%'; }
function combatUpdate(dt, px, pz) {
  const inR = playing && save.q >= 6 && save.ms === 6, inB = playing && save.q >= 6 && save.ms === 7;
  throwBtn.style.display = ((inR || inB) && !drv) ? 'block' : 'none';
  bossUI.style.display = inB ? 'block' : 'none';
  for (const t of rngT) { t.g.visible = inR && t.on; if (inR) { t.g.position.set(t.bx + Math.sin(T * .8 + t.ph) * 4, hgt(t.bx, t.bz), t.bz); t.g.rotation.y = 0; } }
  if (inR && !rngT.some(t => t.on)) rngT.forEach(t => t.on = true);
  if (inB && !boss.visible) { boss.visible = true; bossReset(); banner('👹 المواجهة الأخيرة', 'اهزم حمارة القايلة بالرمي! 🎯', 4200); hudHearts(); }
  if (!inB && boss.visible) boss.visible = false;
  if (inB && boss.visible) {
    const dx = px - boss.position.x, dz = pz - boss.position.z, d = Math.hypot(dx, dz) || 1;
    const sp = bossHP > 5 ? 4.2 : 5.8;
    if (d > 3.6) { boss.position.x += dx / d * sp * dt; boss.position.z += dz / d * sp * dt; }
    boss.position.y = hgt(boss.position.x, boss.position.z);
    boss.rotation.y = Math.atan2(dx, dz);
    boss.userData.legs.forEach((l, i) => l.rotation.x = Math.sin(T * 7 + (i % 2) * Math.PI) * .5);
    boss.scale.setScalar(1.35 + (bossHit > 0 ? .12 : 0)); bossHit = Math.max(0, bossHit - dt);
    bossCD -= dt;
    if (d < 5.2 && bossCD <= 0) {
      bossCD = 1.6; myHP--; hudHearts(); toast('💥 ضربة! ' + '❤️'.repeat(Math.max(0, myHP)), 900);
      player.position.x += -dx / d * 7; player.position.z += -dz / d * 7; pv.vy = 7; pv.grounded = false;
      if (myHP <= 0) { toast('خسرت الجولة! حاول مرة ثانية 💪', 2200); bossReset(); hudHearts(); player.position.set(BOSSP.x, hgt(BOSSP.x, BOSSP.z + 40), BOSSP.z + 40); }
    }
  }
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i]; s.t += dt; s.m.position.x += s.vx * dt; s.m.position.y += s.vy * dt; s.m.position.z += s.vz * dt; let dead = s.t > 1.4;
    if (inR) for (const t of rngT) { if (!t.on) continue; const p = t.g.position; if (Math.hypot(s.m.position.x - p.x, s.m.position.z - p.z) < 2.3 && Math.abs(s.m.position.y - (p.y + 3.6)) < 2.6) { t.on = false; t.g.visible = false; MSC.range++; dead = true; save.pearls += 2; persist(); updateHUD(); try { sfx.pearl(); } catch (e) { } burst(p.x, p.y + 2.4, p.z, [0xffd25a, 0xc0272d, 0xffffff], 14, 4); toast('🎯 إصابة! ' + nf(Math.min(5, MSC.range - (MSB ? MSB.range : 0))) + '/٥', 900); break; } }
    if (inB && boss.visible && Math.hypot(s.m.position.x - boss.position.x, s.m.position.z - boss.position.z) < 3.2 && s.m.position.y < boss.position.y + 6.5) {
      dead = true; bossHP--; bossHit = .2; hudHearts(); burst(s.m.position.x, s.m.position.y, s.m.position.z, [0xff7a1a, 0xffd25a], 12, 4); try { sfx.pearl(); } catch (e) { }
      if (bossHP <= 0) { MSC.boss++; boss.visible = false; burst(boss.position.x, boss.position.y + 3, boss.position.z, [0xffd25a, 0xffffff, 0xff7a1a, 0x00873c], 60, 9); toast('🏆 هزمت حمارة القايلة!', 2600); }
    }
    if (dead) { scene.remove(s.m); shots.splice(i, 1); }
  }
}
if (!MSB) MSB = Object.assign({}, MSC);
MS.push(
  { t: 'ميدان الرماية: أصب ٥ أهداف (زر 🎯)', tgt: () => RNG, prog: () => `(${nf(Math.min(5, MSC.range - MSB.range))}/٥)`, ok: () => MSC.range - MSB.range >= 5, r: 40 },
  { t: 'المواجهة الأخيرة: اهزم حمارة القايلة بالرمي 🎯', tgt: () => (boss.visible ? boss.position : BOSSP), prog: () => `(👹 ${nf(bossHP)}/١٠)`, ok: () => MSC.boss - MSB.boss >= 1, r: 100 }
);
AR.push('السابعة', 'الثامنة');
let navT = null;
function storyUpdate(dt, px, pz) {
  const nearE = Math.hypot(px - elder.position.x, pz - elder.position.z) < 9 && !drv;
  talkBtn.style.display = nearE ? 'block' : 'none';
  { const d4 = Math.hypot(px - elder.position.x, pz - elder.position.z); if (d4 > 12) elder.userData.said = false; else if (d4 < 4.5 && !drv && !paused && !elder.userData.said && (save.q === 0 || save.q === 5)) { elder.userData.said = true; talkElder(); } }
  elder.userData.ex.visible = save.q === 0 || save.q === 5; elder.userData.ex.position.y = 2.5 + Math.sin(T * 3) * .12; elder.userData.ex.rotation.y += dt * 2;
  const ang = Math.atan2(player.position.x - elder.position.x, player.position.z - elder.position.z); elder.rotation.y += (((ang - elder.rotation.y + 9.42) % 6.283) - 3.14) * Math.min(1, dt * 4);
  if (save.q === 2 && Math.hypot(px - OA.x, pz - OA.z) < 9) questDone();
  if (save.q === 4 && drv && dv.speed > 3) { save.qp += dt; updateQ(); if (save.qp >= Q[4].goal) questDone(); }
  const q = Q[save.q];
  const msq = (!q && MS[save.ms]) ? MS[save.ms] : null; const t = navT || (q && q.tgt ? q.tgt() : (msq ? msq.tgt() : null));
  if (t && ((px > 3000) !== (t.x > 3000) || (px > 3000 && Math.abs(Math.round(px / 1000) - Math.round(t.x / 1000)) > 0))) {
    // target is in another world (desert vs a city): a straight arrow would cross open sea/void, so say how to get there instead
    $('arrow').style.transform = 'rotate(0rad)'; $('dist').textContent = '🗺️ ' + (px > 3000 ? 'المهمة في الصحراء: افتح 🗺️ وسافر إليها' : 'الهدف في إمارة أخرى: افتح 🗺️'); $('arrowWrap').style.display = 'block'; $('arrow').style.display = 'none';
  } else if (t) { $('arrow').style.display = ''; const tx = t.x, tz = t.z; let r = Math.atan2(tx - px, -(tz - pz)) + yaw; while (r > Math.PI) r -= 6.283; while (r < -Math.PI) r += 6.283; $('arrow').style.transform = `rotate(${r - Math.PI / 2}rad)`; const dd = Math.hypot(tx - px, tz - pz); $('dist').textContent = (navT ? navT.l : (msq ? '🎯' : '📜')) + ' ' + nf(dd) + ' م'; $('arrowWrap').style.display = 'block'; if (navT && dd < 9) { toast('وصلت! ' + navT.l, 1600); navT = null; } }
  else if (!q && save.stage < 1 && !msq) $('arrowWrap').style.display = 'none';
}
updateQ();

/* ---------------- R4: parkour + majlis plot ---------------- */
if (!save.placed) save.placed = [];
ITEMS.home = { label: 'مجلسك (ضعها في مجلسك)', list: [
  { id: 'home_dallah', n: 'دلة قهوة', p: 25, c: 0xd9a21b }, { id: 'home_rug', n: 'سجادة', p: 30, c: 0x9c2b2b },
  { id: 'home_flag', n: 'علم الإمارات', p: 20, c: 0x00732f, flag: true }, { id: 'home_lamp', n: 'فانوس', p: 18, c: 0xffa63a }] };
const PLOT = { x: 16, z: -14 };
const plot = new THREE.Group(); plot.position.set(PLOT.x, hgt(PLOT.x, PLOT.z), PLOT.z); scene.add(plot);
{
  const L = [];
  for (const [x, z, w, d] of [[0, -3.2, 6.4, .14], [0, 3.2, 6.4, .14], [-3.2, 0, .14, 6.4], [3.2, 0, .14, 6.4]]) L.push(box(w, .45, d, 0x8a5a1c, x, .25, z));
  for (const [x, z] of [[-3.2, -3.2], [3.2, -3.2], [-3.2, 3.2], [3.2, 3.2]]) L.push(box(.3, .9, .3, 0xd9a21b, x, .45, z));
  L.push(box(6, .04, 6, 0xe6c98a, 0, .02, 0));
  plot.add(new THREE.Mesh(merge(L), matV));
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.fillStyle = 'rgba(30,20,10,.75)'; x.beginPath(); x.roundRect(4, 4, 248, 56, 22); x.fill(); x.fillStyle = '#ffe9a8'; x.font = 'bold 34px sans-serif'; x.textAlign = 'center'; x.fillText('🏡 مجلسك', 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(3.2, .8, 1); sp.position.set(0, 2.6, 3.4); sp.renderOrder = 9; plot.add(sp);
}
const plotItems = {
  home_rug: new THREE.Mesh(merge([box(4.2, .06, 3, 0xb02a2a, 0, .06, 0), box(3.8, .07, .35, 0xf0d070, 0, .07, -1.2), box(3.8, .07, .35, 0xf0d070, 0, .07, 1.2), box(.4, .08, 2.4, 0x1b6b3a, 0, .08, 0)]), matV),
  home_dallah: new THREE.Mesh(merge([part(new THREE.CylinderGeometry(.22, .38, .6, 8), 0xe3b01a, 0, .4, 0), part(new THREE.CylinderGeometry(.1, .16, .35, 8), 0xe3b01a, 0, .88, 0), box(.5, .07, .07, 0xe3b01a, .38, .75, 0, 0, 0, .5), sph(.08, 0xe3b01a, 0, 1.1, 0), box(.1, .5, .1, 0xc99a14, -.34, .6, 0, 0, 0, -.3)]), matV),
  home_flag: new THREE.Mesh(merge([box(.1, 4.2, .1, 0xdddddd, 0, 2.1, 0), box(1.5, .3, .04, 0x00732f, .8, 3.9, 0), box(1.5, .3, .04, 0xffffff, .8, 3.6, 0), box(1.5, .3, .04, 0x000000, .8, 3.3, 0), box(.4, .9, .04, 0xff0000, .2, 3.6, .01)]), matV),
  home_lamp: new THREE.Mesh(merge([box(.3, .45, .3, 0xffa63a, 0, .5, 0), box(.36, .06, .36, 0x333333, 0, .75, 0), box(.36, .06, .36, 0x333333, 0, .27, 0), box(.05, .4, .05, 0x333333, 0, 1.0, 0)]), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0xaa5a00 }))
};
const plotPos = { home_rug: [0, 0, 0], home_dallah: [.4, .07, .2], home_flag: [-2.6, 0, -2.4], home_lamp: [1.8, .07, 1.0] };
for (const k in plotItems) { plotItems[k].position.set(...plotPos[k]); plot.add(plotItems[k]); }
function refreshPlot() { for (const k in plotItems) plotItems[k].visible = save.placed.includes(k); }
refreshPlot();
// parkour course
const PK = { x: -20, z: 75 }, PKY = hgt(PK.x, PK.z);
const plats = [], coins = [], hazards = [];
const platMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
for (let i = 0; i < 9; i++) {
  const w = i === 8 ? 5 : 3.2, d = i % 3 === 2 ? 4.4 : 3.2, x = PK.x + i * 4.6, z = PK.z + (i % 2 ? 1.6 : -1.6) * (i % 4 === 3 ? -1 : 1), top = PKY + 1.1 + i * 1.15;
  const L = [box(w, 1.0, d, i === 8 ? 0xe3b01a : 0xc9a06a, 0, -.5, 0), box(w + .1, .12, d + .1, i % 2 ? 0x2f9ec4 : 0xe8742c, 0, -.06, 0)];
  const m = new THREE.Mesh(merge(L), matV); m.position.set(x, top, z); scene.add(m);
  plats.push({ x, z, hw: w / 2, hd: d / 2, top });
  if (i > 0 && i < 8) { const cm = new THREE.Mesh(new THREE.CylinderGeometry(.42, .42, .1, 14), new THREE.MeshLambertMaterial({ color: 0xffc42a, emissive: 0x805a00 })); cm.rotation.x = Math.PI / 2; cm.position.set(x, top + 1.1, z); scene.add(cm); coins.push({ m: cm, on: true, x, y: top + 1.1, z }); }
}
// moving hazards: sweeping logs on platforms 3, 5, 7
for (const i of [3, 5, 7]) {
  const p = plats[i]; const h = new THREE.Mesh(new THREE.CylinderGeometry(.38, .38, 2.2, 8).rotateZ(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x7a3b1d, emissive: 0x2a1000 })); h.position.set(p.x, p.top + .45, p.z); scene.add(h);
  hazards.push({ m: h, p, ph: i, ax: i % 2 ? 'x' : 'z' });
}
{ const g = plats[8]; const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.fillStyle = 'rgba(30,20,10,.75)'; x.beginPath(); x.roundRect(4, 4, 248, 56, 22); x.fill(); x.fillStyle = '#ffe9a8'; x.font = 'bold 32px sans-serif'; x.textAlign = 'center'; x.fillText('🏆 ساحة الباركور', 128, 42);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(4, 1, 1); sp.position.set(PK.x - 4, PKY + 4, PK.z); scene.add(sp);
  const tr = new THREE.Mesh(merge([part(new THREE.CylinderGeometry(.3, .5, .3, 8), 0xffd23a, 0, .15, 0), part(new THREE.CylinderGeometry(.08, .08, .5, 6), 0xffd23a, 0, .5, 0), part(new THREE.CylinderGeometry(.5, .2, .55, 8), 0xffd23a, 0, 1.0, 0)]), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x6a5000 })); tr.position.set(g.x, g.top + .1, g.z); scene.add(tr); g.trophy = tr; }
const pkS = { cd: 0, got: 0 };
function platTop(x, z, feet) { let b = -1e9; for (const p of plats) if (Math.abs(x - p.x) < p.hw && Math.abs(z - p.z) < p.hd && feet >= p.top - .7) b = Math.max(b, p.top); return b; }
function pkReset() { player.position.set(PK.x - 4, hgt(PK.x - 4, PK.z) + .1, PK.z); pv.y = 0; pv.vy = 0; pv.vx = pv.vz = 0; pv.grounded = true; toast('😅 حاول مرة ثانية!', 1100); burst(player.position.x, player.position.y + 1, player.position.z, 0xe9c58a, 10, 3); }
function pkUpdate(dt, px, pz) {
  for (const c of coins) { if (c.on) { c.m.rotation.z += dt * 3; c.m.position.y = c.y + Math.sin(T * 3 + c.x) * .12; } }
  for (const h of hazards) { const s = Math.sin(T * 1.8 + h.ph) * (h.ax === 'x' ? h.p.hw - .4 : h.p.hd - .4); h.m.position.x = h.p.x + (h.ax === 'x' ? s : 0); h.m.position.z = h.p.z + (h.ax === 'z' ? s : 0); h.m.rotation.x += dt * 4; }
  if (drv) return;
  const py = player.position.y;
  if (Math.hypot(px - PK.x - 18, pz - PK.z) > 40) return;
  for (const c of coins) if (c.on && Math.hypot(px - c.x, pz - c.z) < 1.1 && Math.abs(py + 1 - c.y) < 2) { c.on = false; c.m.visible = false; save.pearls += 2; persist(); updateHUD(); sfx.pearl(); burst(c.x, c.y, c.z, [0xffd25a, 0xffffff], 10, 3); }
  for (const h of hazards) { const hp = h.m.position; if (Math.hypot(px - hp.x, pz - hp.z) < 1.2 && Math.abs(py + .7 - hp.y) < 1.1) { pkReset(); for (const c of coins) { c.on = true; c.m.visible = true; } return; } }
  const fin = plats[8]; pkS.cd -= dt;
  if (pkS.cd <= 0 && Math.hypot(px - fin.x, pz - fin.z) < 2 && py > fin.top - .5) { pkS.cd = 60; save.pearls += 25; persist(); updateHUD(); sfx.win(); toast('🏆 أنهيت الباركور! +٢٥ 🦪', 2600); burst(fin.x, fin.top + 1, fin.z, [0xffd25a, 0xffffff, 0xff0000, 0x00873c], 50, 7); for (const c of coins) { c.on = true; c.m.visible = true; } }
  if (py < PKY - .5 && Math.hypot(px - PK.x - 18, pz - PK.z) < 16) { /* standing on sand near the course */ }
}

/* ---------------- multiplayer (canned phrases only) ---------------- */
const MP_URL = 'wss://desert-mp.ashraf-ismailco.workers.dev/ws';
const PHRASES = ['هلا والله! 👋', 'يا هلا ومرحبا', 'ما شاء الله!', 'الله يعطيك العافية', 'تعال نلعب! 🎮', 'سباق؟ 🏎️', 'شكراً 🙏', 'حلو يا بطل! 💪', 'يالله نروح 🏃', 'ههههه 😂', 'بسم الله', 'مع السلامة 👋'];
const mp = { room: '', ws: null, id: 0, shard: 0, remotes: new Map(), t: 0, on: false, count: 1 };
const rBody = merge([part(new THREE.CylinderGeometry(1, 1.5, 1, 8), 0xfffdf7, 0, 1.0, 0, 0, 0, 0, .3, 1.2, .24), sph(.27, 0xb97c47, 0, 1.9, 0), sph(.045, 0x151515, -.1, 1.93, .23), sph(.045, 0x151515, .1, 1.93, .23), part(new THREE.SphereGeometry(1, 8, 6, 0, 6.283, 0, 1.95), 0xffffff, 0, 1.93, -.02, 0, 0, 0, .33, .34, .33), box(.55, .75, .06, 0xffffff, 0, 1.55, -.3)]);
function tagSprite(text, bg) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 72; const x = c.getContext('2d'); x.fillStyle = bg; x.beginPath(); x.roundRect(4, 4, 312, 64, 24); x.fill(); x.fillStyle = '#fff'; x.font = 'bold 34px sans-serif'; x.textAlign = 'center'; x.fillText(text, 160, 49);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true })); sp.scale.set(2.4, .54, 1); sp.renderOrder = 10; return sp;
}
function makeRemote(p) {
  const g = new THREE.Group(); const body = new THREE.Mesh(rBody, matP); g.add(body);
  const bm = matP.clone(); body.material = bm;
  const ag = new THREE.Mesh(new THREE.TorusGeometry(.3, .045, 5, 12), new THREE.MeshLambertMaterial({ color: 0x151515 })); ag.rotation.x = Math.PI / 2; ag.position.y = 2.06; g.add(ag);
  const cape = new THREE.Mesh(new THREE.BoxGeometry(.7, 1.3, .08), new THREE.MeshLambertMaterial({ color: 0x1b1b1b })); cape.position.set(0, 1.25, -.3); cape.visible = false; g.add(cape);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8, 0, 6.283, 0, 2.1), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x333333 })); cap.scale.set(.31, .3, .33); cap.position.set(0, 1.97, -.02); cap.visible = false; g.add(cap);
  g.userData = { body, ag, cape, cap };
  const tag = tagSprite(p.n, 'rgba(0,115,47,.85)'); tag.position.y = 2.75; g.add(tag);
  scene.add(g); return { g, tag, tx: p.x, ty: p.y, tz: p.z, tr: p.r, bub: null, bubE: -1, bubT: 0, n: p.n };
}
function setBubble(r, i) {
  if (r.bub) { r.g.remove(r.bub); r.bub.material.map.dispose(); r.bub.material.dispose(); r.bub = null; }
  if (i < 0) return;
  const c = document.createElement('canvas'); c.width = 400; c.height = 90; const x = c.getContext('2d'); x.fillStyle = 'rgba(255,255,255,.95)'; x.beginPath(); x.roundRect(4, 4, 392, 74, 28); x.fill(); x.fillStyle = '#3a2410'; x.font = 'bold 36px sans-serif'; x.textAlign = 'center'; x.fillText(PHRASES[i], 200, 56);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true })); sp.scale.set(3.6, .81, 1); sp.position.y = 3.5; sp.renderOrder = 11; r.g.add(sp); r.bub = sp;
}
const idxOf = (cat) => { try { const c = ITEMS[cat]; if (!c || !c.list) return 0; return Math.min(9, Math.max(0, c.list.findIndex(i => i.id === save.eq[cat]))); } catch (e) { return 0; } };
function encOutfit(sp) { const f = ((save.gender === 'girl' ? 1 : 0) * 1000 + idxOf('agal') * 100 + idxOf('head') * 10 + idxOf('robe')) / 10000; return Math.min(30, Math.floor(sp)) + f; }
function applyRemoteLook(r, s) {
  const n = Math.round((s - Math.floor(s)) * 10000); if (r.look === n) return; r.look = n;
  const girl = n >= 1000, a = ((n / 100) | 0) % 10, h = ((n / 10) | 0) % 10, b = n % 10, u = r.g.userData; if (!u || !u.body) return;
  u.body.material.color.set(girl ? 0xffa9c9 : 0xffffff);
  if (u.hk !== girl) { u.hk = girl; loadHeroInstance(girl ? 'girl' : 'boy').then(h => { if (u.hk !== girl) return; if (u.hero) r.g.remove(u.hero.root); u.hero = h; r.g.add(h.root); u.body.visible = false; u.cap.visible = true; u.cap.material.color.set(girl ? 0x111114 : 0xffffff); u.cap.material.emissive.set(girl ? 0x000000 : 0x333333); }); }
  const A = ITEMS.agal && ITEMS.agal.list[a], B = null;
  if (A) u.ag.material.color.set(A.c); u.ag.visible = !girl;
  u.cape.visible = !girl && !!(B && B.c); if (B && B.c) u.cape.material.color.set(B.c);
}
function mpConnect(shard) {
  if (mp.ws) return; mp.shard = shard;
  if (mp.room && !acct.token && !acct.offline) { if (!mp.w0) mp.w0 = Date.now(); if (Date.now() - mp.w0 < 20000) { setTimeout(() => { if (!mp.ws) mpConnect(shard); }, 700); return; } }
  mp.w0 = 0;
  let ws; try { ws = new WebSocket(mp.room && acct.token ? 'wss://darb-api.ashraf-ismailco.workers.dev/api/room?r=' + mp.room + '&token=' + encodeURIComponent(acct.token) : MP_URL + (mp.room ? '?r=' + mp.room : '?s=' + shard)); } catch (e) { return; }
  mp.ws = ws;
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'hi') { mp.id = m.id; mp.on = true; toast(mp.room ? '🔗 دخلت غرفة ' + mp.room : '🌐 انضممت للقرية: ' + m.n, 1800); }
    else if (m.t === 'sig' || m.t === 'ch' || m.t === 'chr' || m.t === 'win') { try { mpExtra(m); } catch (e) { window.__err = e; } }
    else if (m.t === 's') {
      const seen = new Set(); mp.count = m.p.length; try { voiceSync(m.p); } catch (e) { window.__err = e; } try { mpPlace(m.p); } catch (e) { window.__err = e; }
      for (const p of m.p) {
        if (p.i === mp.id) continue; seen.add(p.i);
        let r = mp.remotes.get(p.i); if (!r) { r = makeRemote(p); r.g.position.set(p.x, p.y, p.z); mp.remotes.set(p.i, r); }
        r.tx = p.x; r.ty = p.y; r.tz = p.z; r.tr = p.r; r.g.visible = !p.v; r.sp = Math.floor(p.s); try { remoteCar(r, p.c); } catch (x) { } applyRemoteLook(r, p.s);
        if (p.e !== r.bubE) { r.bubE = p.e; setBubble(r, p.e); }
      }
      for (const [id, r] of mp.remotes) if (!seen.has(id)) { scene.remove(r.g); mp.remotes.delete(id); }
      $('mpc').textContent = '🌐 ' + nf(mp.count);
    }
  };
  ws.onclose = ev => { mp.ws = null; mp.on = false; mp.placed = false; try { voiceClose(); } catch (e) { } for (const [, r] of mp.remotes) scene.remove(r.g); mp.remotes.clear(); $('mpc').textContent = '';
    if (ev.code === 4000 && mp.room) toast('الغرفة ممتلئة (٢٠ لاعب)', 2200); else if (ev.code === 4000 && shard < 40) mpConnect(shard + 1); else if (playing) setTimeout(() => { if (playing && !mp.ws) mpConnect(0); }, 4000); };
  ws.onerror = () => { };
}
function mpSend(o) { if (mp.ws && mp.ws.readyState === 1) mp.ws.send(JSON.stringify(o)); }
function mpUpdate(dt) {
  if (!mp.ws && playing && !mp.tried) { mp.tried = true; mpConnect(0); }
  mp.t += dt;
  if (mp.t > .12) { mp.t = 0; const pp = drv ? drv.g.position : player.position; mpSend({ t: 'p', x: +pp.x.toFixed(2), y: +pp.y.toFixed(2), z: +pp.z.toFixed(2), r: +(drv ? drv.yaw : pv.face).toFixed(2), s: encOutfit(Math.hypot(pv.vx, pv.vz)), v: 0, c: drv ? 1 : 0 }); }
  const k = 1 - Math.pow(.001, dt);
  for (const [, r] of mp.remotes) {
    r.g.position.x += (r.tx - r.g.position.x) * k; r.g.position.y += (r.ty - r.g.position.y) * k; r.g.position.z += (r.tz - r.g.position.z) * k;
    let d = r.tr - r.g.rotation.y; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; r.g.rotation.y += d * k;
    const rh = r.g.userData && r.g.userData.hero; if (rh) { const mv = Math.hypot(r.tx - r.g.position.x, r.tz - r.g.position.z) > .15 || (r.sp || 0) > 1; const sp2 = r.sp || 0; rh.play(!mv ? 'Idle_Loop' : sp2 > 10 ? 'Sprint_Loop' : sp2 > 5.5 ? 'Jog_Fwd_Loop' : 'Walk_Loop', clamp(sp2 / 2.8, .8, 1.5)); rh.update(dt); }
  }
}
const mpUI = document.createElement('div'); mpUI.id = 'phr'; mpUI.className = 'hidden';
mpUI.innerHTML = PHRASES.map((p, i) => `<button data-i="${i}">${p}</button>`).join('');
document.body.appendChild(mpUI);
const chatBtn = document.createElement('button'); chatBtn.className = 'btn'; chatBtn.id = 'chatBtn'; chatBtn.textContent = '💬'; $('hud').appendChild(chatBtn);
const mpc = document.createElement('div'); mpc.id = 'mpc'; mpc.className = 'pill'; $('hud').appendChild(mpc);
chatBtn.addEventListener('pointerdown', e => { e.stopPropagation(); mpUI.classList.toggle('hidden'); });
mpUI.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mpSend({ t: 'e', i: +b.dataset.i }); mpUI.classList.add('hidden'); toast(PHRASES[+b.dataset.i], 900); });

/* ---------------- positional ambience: water, birds, drums ---------------- */
const AMBZ = [{ x: OA.x, z: OA.z, r: 42, w: .8, b: 1 }];
let waveG = null, birdT = 0;
function ambInit() {
  if (waveG || !AC || !noiseBuf) return;
  const s = AC.createBufferSource(); s.buffer = noiseBuf; s.loop = true; const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; waveG = AC.createGain(); waveG.gain.value = 0;
  const lfo = AC.createOscillator(), lg = AC.createGain(); lfo.frequency.value = .16; lg.gain.value = .5; lfo.connect(lg); const amp = AC.createGain(); amp.gain.value = .5; lg.connect(amp.gain); s.connect(lp); lp.connect(amp); amp.connect(waveG); waveG.connect(master); s.start(); lfo.start();
}
function chirp() { const f = 2400 + Math.random() * 1800; tone(f, .07, 'sine', .05, 1.3); tone(f * 1.2, .06, 'sine', .045, .8, .09); if (Math.random() < .6) tone(f * 1.1, .06, 'sine', .04, 1.2, .18); }
function ambUpdate(dt, px, pz) {
  if (!AC || muted) { if (waveG) waveG.gain.value = 0; return; }
  ambInit(); let wv = 0, bd = 0;
  for (const z of AMBZ) { const d = Math.hypot(px - z.x, pz - z.z); const f = Math.max(0, 1 - d / z.r); wv = Math.max(wv, f * z.w); bd = Math.max(bd, f * z.b); }
  if (waveG) waveG.gain.setTargetAtTime(wv * .7, AC.currentTime, .3);
  if (musicG) musicG.gain.setTargetAtTime(.85 + wv * .35, AC.currentTime, .5);
  birdT -= dt; if (bd > .05 && birdT <= 0) { chirp(); birdT = .5 + Math.random() * 1.6 / (bd + .3); }
}

/* ---------------- sea: water, jetty, dhow, fishing, sea pearls ---------------- */
const WL = -0.35;
const water = new THREE.Mesh(new THREE.PlaneGeometry(1200, 420).rotateX(-Math.PI / 2), waterPaint(1,136,0));
water.position.set(136 + 600, WL, 0); scene.add(water);
{ // jetty
  const L = [];
  L.push(box(28, .22, 3.4, 0x8a5a2b, 0, 0, 0));
  for (let i = -13; i <= 13; i += 2) { L.push(box(.16, .06, 3.5, 0x6e451f, i, .13, 0)); }
  for (let i = -13; i <= 13; i += 6.5) { L.push(box(.3, 2.4, .3, 0x5a3a18, i, -.8, 1.6), box(.3, 2.4, .3, 0x5a3a18, i, -.8, -1.6)); }
  const jm = new THREE.Mesh(merge(L), matV); jm.position.set(158, .25, 0); scene.add(jm);
  plats.push({ x: 158, z: 0, hw: 14, hd: 1.7, top: .36, jetty: true });
}
const dhow = new THREE.Group();
{
  const L = [box(2.4, .5, 9, 0x7a4a22, 0, .1, 0), box(2.8, .25, 8.4, 0x9a6a32, 0, .52, 0), box(1.6, .5, 2.2, 0x7a4a22, 0, .5, 4.6), box(.18, 6.5, .18, 0x4a3018, 0, 3.4, .5), box(.18, .18, 6.5, 0x4a3018, 0, 5.3, .8)];
  L.push(part(new THREE.ConeGeometry(1, 1, 3), 0xf5efe0, 0, 3.2, .8, Math.PI / 2, 0, 0, 3.0, 4.6, .12), box(.4, .5, 1, 0xc0392b, 0, 1, -3.8));
  const dm = new THREE.Mesh(merge(L), matV); dhow.add(dm);
}
dhow.position.set(190, WL, -34); dhow.rotation.y = .5; scene.add(dhow);
const seaPearls = [];
{ const pg = new THREE.SphereGeometry(.42, 10, 8), pm = new THREE.MeshLambertMaterial({ color: 0xfff5e0, emissive: 0x887755 });
  for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(pg, pm); const x = 156 + Math.random() * 56, z = (Math.random() - .5) * 150; m.position.set(x, WL + .4, z); scene.add(m); seaPearls.push({ m, on: true, t: 0, x, z }); } }
AMBZ.push({ x: 175, z: 0, r: 85, w: 1, b: .5 });
const fishBtn = document.createElement('button'); fishBtn.className = 'btn'; fishBtn.id = 'fishBtn'; fishBtn.textContent = '🎣 اصطد'; $('hud').appendChild(fishBtn);
const bang = document.createElement('div'); bang.id = 'bang'; bang.textContent = '❗ اسحب!'; $('hud').appendChild(bang);
let fish = { s: 'idle', t: 0 };
function fishPress() {
  if (fish.s === 'idle') { fish.s = 'wait'; fish.t = 1.8 + Math.random() * 3.2; fishBtn.textContent = '🎣 ...انتظر'; toast('🎣 رميت الصنارة', 1200); }
  else if (fish.s === 'bite') { const r = Math.random(); let gain = 2, msg = '🐟 سمكة! +٢'; if (r > .9) { gain = 8; msg = '✨ لؤلؤة ذهبية! +٨'; } else if (r > .65) { gain = 4; msg = '🐠 هامور كبير! +٤'; } save.pearls += gain; persist(); updateHUD(); toast(msg, 1800); try { sfx.win(); } catch (e) { } burst(player.position.x + 2, 0, player.position.z, [0xffffff, 0x7fd8ff, 0xffd25a], 24, 5); fish.s = 'idle'; fishBtn.textContent = '🎣 اصطد'; bang.style.display = 'none'; say('ما شاء الله'); }
  else if (fish.s === 'wait') { toast('بدري! استنى', 900); fish.s = 'idle'; fishBtn.textContent = '🎣 اصطد'; }
}
fishBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); fishPress(); });
function seaUpdate(dt, px, pz) {
  hydro.t.value = T;
  dhow.position.y = WL + Math.sin(T * 1.3) * .12; dhow.rotation.z = Math.sin(T * 1.1) * .035; dhow.rotation.x = Math.sin(T * .9) * .02;
  const onShore = px > 138 && px < 3000 && player.position.y > -0.5 && !drv;
  fishBtn.style.display = onShore && px > 140 ? 'block' : 'none';
  if (!onShore && fish.s !== 'idle') { fish.s = 'idle'; fishBtn.textContent = '🎣 اصطد'; bang.style.display = 'none'; }
  if (fish.s === 'wait') { fish.t -= dt; if (fish.t <= 0) { fish.s = 'bite'; fish.t = 2.2; bang.style.display = 'block'; fishBtn.textContent = '🎣 اسحب!'; try { sfx.pearl(); } catch (e) { } } }
  else if (fish.s === 'bite') { fish.t -= dt; if (fish.t <= 0) { fish.s = 'idle'; bang.style.display = 'none'; fishBtn.textContent = '🎣 اصطد'; toast('فلتت السمكة 😅', 1200); } }
  for (const p of seaPearls) {
    if (!p.on) { p.t -= dt; if (p.t <= 0) { p.on = true; p.m.visible = true; } continue; }
    p.m.position.y = WL + .35 + Math.sin(T * 2 + p.x) * .12; p.m.rotation.y += dt;
    if (Math.hypot(px - p.x, pz - p.z) < 1.8 && player.position.y < -0.3) { p.on = false; p.m.visible = false; p.t = 60; MSC.sea++; save.pearls += 4; persist(); updateHUD(); try { sfx.pearl(); } catch (e) { } toast('🦪 لؤلؤة بحرية +٤', 1200); burst(p.x, WL, p.z, [0xffffff, 0x7fd8ff], 14, 3); }
  }
}

/* ---------------- camel riding + race ---------------- */
const camelBtn = document.createElement('button'); camelBtn.className = 'btn'; camelBtn.id = 'camelBtn'; camelBtn.textContent = '🐪 اركب'; $('hud').appendChild(camelBtn);
function nearestCamel() { let b = null, bd = 6.5; for (const c of camels) { if (c.race) continue; const d = Math.hypot(c.g.position.x - player.position.x, c.g.position.z - player.position.z); if (d < bd) { bd = d; b = c; } } return b; }
function mount(c) { window.__padX = 1.1; rid = c; if (c.horse) { tone(900, .5, 'sawtooth', .1, .5); tone(1400, .35, 'triangle', .08, .6, .1); tone(500, .3, 'sawtooth', .06, 1.4, .3); } else camelGroan(); c.mode = 'ridden'; for (const k of colliders) if (Math.hypot(k.x - c.x, k.z - c.z) < .1 && k.r === 1.6) k.r = 0; toast(c.horse ? '🐎 على ظهر الحصان! اركض!' : '🐪 على ظهر الهجين! اركض!', 1400); say('يا هلا'); camDist = 11; camelBtn.textContent = '🐪 نزول'; }
function dismount() { window.__padX = 0; if (!rid) return; const c = rid; rid = null; c.mode = 'rest'; c.cx = c.x; c.cz = c.z; camDist = 9.5; camelBtn.textContent = '🐪 اركب'; model.position.y = 0; if (race.on) { race.on = false; race.cd = 0; toast('انسحبت من السباق', 1200); } }
camelBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); if (rid) dismount(); else { const c = nearestCamel(); if (c) mount(c); } });
const RS = { x: -75, z: 85 }, RL = 95, race = { on: false, cd: 0, t: 0, cool: 0, fin: false, ai: [] };
{
  const L = [];
  for (const x of [0, RL]) for (const z of [-7, 7]) L.push(box(.6, 7, .6, 0xf2e6c9, x, 3.5, z));
  L.push(box(.5, 1.2, 15, 0xc0392b, 0, 7, 0), box(.5, 1.2, 15, 0x1b6b3a, RL, 7, 0));
  L.push(...[...Array(47).keys()].map(i => box(.25, 1.0, .25, i % 2 ? 0xc0392b : 0xffffff, i * 2.05, .5, -8.5)), ...[...Array(47).keys()].map(i => box(.25, 1.0, .25, i % 2 ? 0x1b6b3a : 0xffffff, i * 2.05, .5, 8.5)));
  for (let i = 0; i < 10; i++) for (const z of [-7.5, 7.5]) L.push(box(.3, .08, .3, i % 2 ? 0x111111 : 0xffffff, RL, .1, z));
  const m = new THREE.Mesh(merge(L), matV); m.position.set(RS.x, hgt(RS.x, RS.z) + .1, RS.z); scene.add(m);
  const mk = (txt, col) => { const c = document.createElement('canvas'); c.width = 512; c.height = 96; const x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, 512, 96); x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.textAlign = 'center'; x.fillText(txt, 256, 68); const s = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), side: THREE.DoubleSide })); return s; };
  const s1 = mk('🏁 سباق الهجن - ابدأ', '#a8301f'); s1.position.set(RS.x + .4, 9.5 + hgt(RS.x, RS.z), RS.z); s1.rotation.y = Math.PI / 2; scene.add(s1);
  const s2 = mk('🏆 النهاية', '#1b6b3a'); s2.position.set(RS.x + RL + .4, 9.5 + hgt(RS.x, RS.z), RS.z); s2.rotation.y = Math.PI / 2; scene.add(s2);
  for (const [i, z] of [-4.5, 0, 4.5].entries()) { const c = makeCamel(); c.position.set(RS.x + 3, hgt(RS.x, RS.z + z), RS.z + z); scene.add(c); c.traverse(o => { if (o.isMesh && o.material === matV) { } }); race.ai.push({ g: c, x: RS.x + 3, z: RS.z + z, sp: 9 + i * .7, d: 3 }); }
}
addCamel(RS.x - 5, RS.z + 3, 'rest', 2); addCamel(RS.x - 6, RS.z - 5, 'rest', 3);
function raceStart() { race.on = true; race.cd = 3.2; race.t = 0; race.fin = false; raceCD = 3.2; race.ai.forEach((a, i) => { a.d = 3; a.sp = 9.3 + i * .45 + Math.random() * .5; }); player.position.x = RS.x + 1; player.position.z = RS.z; toast('🏁 استعد...', 1000); }
function raceUpdate(dt, px, pz) {
  race.cool -= dt;
  for (const a of race.ai) { if (!race.on || race.cd > 0) { a.g.userData.legs.forEach(l => l.rotation.z = 0); } }
  const nearStart = Math.abs(px - RS.x) < 7 && Math.abs(pz - RS.z) < 9;
  if (rid && !race.on && nearStart && race.cool <= 0 && px < RS.x + 15) raceStart();
  if (!race.on) { if (!rid || !nearStart) camelBtn.style.display = rid ? 'block' : (nearestCamel() && !drv ? 'block' : 'none'); return; }
  camelBtn.style.display = 'block';
  if (race.cd > 0) { const n = Math.ceil(race.cd); race.cd -= dt; raceCD = race.cd; if (Math.ceil(race.cd) !== n) { toast(race.cd > 0 ? '🏁 ' + nf(Math.ceil(race.cd)) : '🏁 انطلق!!', 700); try { race.cd > 0 ? sfx.pearl() : sfx.win(); } catch (e) { } } return; }
  raceCD = 0; race.t += dt; let rank = 1;
  for (const a of race.ai) { a.d += a.sp * dt * (1 + Math.sin(race.t * 1.3 + a.sp) * .08); a.x = RS.x + a.d; a.g.position.set(a.x, hgt(a.x, a.z), a.z); a.g.rotation.y = 0; const cs = Math.sin(T * 9) * .6; a.g.userData.legs.forEach((l, i) => l.rotation.z = (i % 2 ? cs : -cs)); if (a.x > px) rank++; }
  if (px > RS.x + RL || race.t > 40) {
    const win = rank === 1 && px > RS.x + RL; if (win) MSC.race++; race.on = false; race.cool = 6; const rw = win ? 40 : (rank === 2 ? 15 : 5);
    save.pearls += rw; persist(); updateHUD(); toast(win ? '🏆 فزت بالسباق! +' + nf(rw) : 'المركز ' + nf(rank) + ' +' + nf(rw), 2600); try { sfx.win(); } catch (e) { } say(win ? 'ما شاء الله! مبروك' : 'حظ أوفر'); burst(px, player.position.y + 2, pz, [0xffd25a, 0xffffff, 0x00873c, 0xff0000], 40, 6);
    race.ai.forEach(a => { a.d = 3; a.x = RS.x + 3; a.g.position.set(a.x, hgt(a.x, a.z), a.z); });
  }
}

/* ---------------- dune dash: obstacle run challenge ---------------- */
const DASH = { x0: -30, z: 110, len: 130, on: false, cd: 0, t: 0, cool: 0, fin: false, obs: [] };
{
  const fl = [];
  for (let d = 0; d <= DASH.len; d += 10) for (const s of [-4.5, 4.5]) {
    const x = DASH.x0 + d, z = DASH.z + s, y = hgt(x, z);
    fl.push(box(.12, 2.4, .12, 0x8a6a3a, x, y + 1.2, z), box(.9, .55, .06, (d / 10) % 2 ? 0x00873c : 0xff3020, x + .45, y + 2.15, z));
  }
  const rail = new THREE.Mesh(merge(fl), matV); scene.add(rail);
  const mkGate = (x, txt, col) => { const y = hgt(x, DASH.z); const g = merge([box(.3, 6, .3, 0x8a6a3a, x, y + 3, DASH.z - 5), box(.3, 6, .3, 0x8a6a3a, x, y + 3, DASH.z + 5), box(.4, 1.1, 10.6, col, x, y + 6.1, DASH.z)]); const m = new THREE.Mesh(g, matV); scene.add(m); labelSprite(txt, x, y + 8, DASH.z, 12); };
  mkGate(DASH.x0 - 4, '🏃 تحدي الكثبان - ابدأ', '#a8301f'); mkGate(DASH.x0 + DASH.len, '🏆 النهاية', '#1b6b3a');
  const kinds = ['crate', 'pipe', 'crates', 'wall', 'pipe', 'crate', 'wall', 'crates', 'pipe', 'crate'];
  for (let i = 0; i < kinds.length; i++) {
    const d = 15 + i * 11, x = DASH.x0 + d, z = DASH.z + (i % 2 ? -1.5 : 1.5), y = hgt(x, z), k = kinds[i], L = [];
    let w = 1.5, dep = 1.5, top = 1.1;
    if (k === 'crate') { L.push(box(1.5, 1.1, 1.5, 0xb08040, 0, .55, 0), box(1.6, .12, 1.6, 0x8a5f28, 0, 1.14, 0)); w = dep = 1.6; top = 1.2; }
    else if (k === 'crates') { L.push(box(1.5, 1.1, 1.5, 0xb08040, 0, .55, 0), box(1.1, 1, 1.1, 0xc08a48, .15, 1.6, 0)); w = dep = 1.6; top = 1.35; }
    else if (k === 'pipe') { L.push(part(new THREE.CylinderGeometry(.45, .45, 5.4, 10), 0xd8b018, 0, .45, 0, Math.PI / 2, 0, 0)); w = 5.4; dep = .9; top = .9; }
    else { L.push(box(.5, .95, 4.4, 0xc9b18a, 0, .48, 0), box(.7, .14, 4.6, 0xa8906a, 0, .99, 0)); w = .7; dep = 4.6; top = 1.0; }
    const g = new THREE.Mesh(merge(L), matV); g.position.set(x, y, z); g.castShadow = true; scene.add(g);
    DASH.obs.push({ x, z, y, w, dep, top, hit: false });
  }
}
function dashUpdate(dt, px, pz) {
  if (DASH.cool > 0) DASH.cool -= dt;
  if (!DASH.on) {
    if (DASH.cool <= 0 && Math.hypot(px - (DASH.x0 - 4), pz - DASH.z) < 7 && !drv) { DASH.on = true; DASH.cd = 3.2; DASH.t = 0; DASH.fin = false; DASH.obs.forEach(o => o.hit = false); toast('🏃 استعد لتحدي الكثبان...', 1200); }
    return;
  }
  if (DASH.cd > 0) { DASH.cd -= dt; if (DASH.cd <= 0) { toast('انطلق! 🏃💨', 900); sfx.jump(); } return; }
  DASH.t += dt;
  if (Math.hypot(px - DASH.x0 - DASH.len / 2, pz - DASH.z) > DASH.len / 2 + 30) { DASH.on = false; DASH.cool = 6; toast('خرجت من التحدي', 1200); return; }
  const py = player.position.y;
  for (const o of DASH.obs) {
    if (o.hit) continue;
    if (Math.abs(px - o.x) < o.w / 2 + .7 && Math.abs(pz - o.z) < o.dep / 2 + .6 && py < o.y + o.top - .15) {
      o.hit = true; pv.vx = -Math.sign(pv.vx || 1) * 5; pv.vz += (pz - o.z) * 2; burst(px, py + 1, pz, 0xd8b018, 10, 4); sfx.jump(); toast('تعثّرت! 🪵', 800);
    }
  }
  if (px >= DASH.x0 + DASH.len) {
    DASH.on = false; DASH.fin = true; DASH.cool = 18;
    const t = DASH.t, rw = t < 22 ? 30 : t < 30 ? 20 : 10;
    const best = save.dashBest || 0; let nb = '';
    if (!best || t < best) { save.dashBest = Math.round(t * 10) / 10; nb = ' 🏅 رقم جديد!'; }
    save.pearls += rw; persist(); updateHUD();
    toast('🏆 أنهيت التحدي في ' + nf(Math.round(t)) + ' ثانية +' + nf(rw) + ' 🦪' + nb, 3400);
    say('ما شاء الله يا بطل!'); sfx.win();
    burst(px, py + 2, pz, [0xffd25a, 0xffffff, 0x00873c, 0xff0000], 40, 6);
  }
}

/* ---------------- date picking: jump to reach the bunches ---------------- */
const dateB = [];
{
  const geo = merge([...[[0,0,0],[.18,-.2,.1],[-.18,-.2,-.1],[.08,-.4,-.15],[-.12,-.42,.12],[.2,-.45,0]].map(([x, y, z]) => part(new THREE.SphereGeometry(1, 6, 5), 0x8a3a12, x, y, z, 0, 0, 0, .17, .24, .17)), part(new THREE.BoxGeometry(1, 1, 1), 0x3e7a2a, 0, .2, 0, 0, 0, 0, .1, .3, .1)]);
  for (const p of palms) { if (Math.hypot(p.x - OA.x, p.z - OA.z) > 16 && Math.hypot(p.x, p.z) > 30) continue; if (dateB.length >= 24) break;
    const a = rnd() * 6.283, m = new THREE.Mesh(geo, matV), bx = p.x + Math.cos(a) * .75, bz = p.z + Math.sin(a) * .75, by = hgt(p.x, p.z) + 2.7; m.position.set(bx, by, bz); m.scale.setScalar(1.4); scene.add(m); dateB.push({ m, on: true, t: 0, x: bx, z: bz, y: by, ph: rnd() * 6 }); }
}
let dateHint = false, dateCount = 0;
function dateUpdate(dt, px, pz) {
  for (const d of dateB) {
    if (!d.on) { d.t -= dt; if (d.t <= 0) { d.on = true; d.m.visible = true; } continue; }
    d.m.rotation.y += dt * .8; d.m.position.y = d.y + Math.sin(T * 2 + d.ph) * .05;
    const dh = Math.hypot(px - d.x, pz - d.z);
    if (!dateHint && dh < 5) { dateHint = true; toast('🌴 اقفز لتقطف التمر!', 2400); say('اقفز واقطف التمر'); }
    if (dh < 2.4 && player.position.y + 2.3 > d.y && !drv) { d.on = false; d.m.visible = false; d.t = 45; save.pearls += 2; dateCount++; MSC.dates++; persist(); updateHUD(); try { sfx.pearl(); } catch (e) { } toast('🌴 تمر! +٢', 900); burst(d.x, d.y, d.z, [0x8a3a12, 0xd9a21b], 10, 3); }
  }
}

/* ---------------- destinations panel ---------------- */
{
  const nb = document.createElement('button'); nb.className = 'btn'; nb.id = 'navBtn'; nb.textContent = '🧭'; $('hud').appendChild(nb);
  const pn = document.createElement('div'); pn.className = 'screen hidden'; pn.id = 'navPanel';
  pn.innerHTML = '<div class="card"><h2>🧭 وين تبي تروح؟</h2><div id="navList"></div><button class="big" id="navClose" style="font-size:18px;margin-top:10px">إغلاق</button></div>'; document.body.appendChild(pn);
  const D = [['🚙 أقرب سيارة دفع رباعي', () => { let b = null, bd = 1e9; for (const c of cars) { const d = Math.hypot(c.g.position.x - player.position.x, c.g.position.z - player.position.z); if (d < bd) { bd = d; b = c.g.position; } } return b ? { x: b.x, z: b.z } : { x: 0, z: 0 }; }], ['🌊 البحر والصيد', () => ({ x: 146, z: 0 })], ['🏁 سباق الهجن', () => ({ x: RS.x, z: RS.z })], ['🏃 تحدي الكثبان', () => ({ x: DASH.x0 - 4, z: DASH.z })], ['🏰 قلعة الجاهلي (العين)', () => FORT], ['🌴 واحة العين والتمر', () => OA], ['⛰️ جبل حفيت', () => JH], ['🏡 مجلس العم سالم', () => MJ], ['🛒 الدكان', () => SHOP], ['🏡 مجلسك', () => PLOT], ['❌ بدون وجهة', null]];
  const list = pn.querySelector('#navList');
  for (const [l, f] of D) { const b = document.createElement('button'); b.className = 'big'; b.style.cssText = 'display:block;width:100%;font-size:18px;margin:6px 0'; b.textContent = l; b.addEventListener('click', () => { pn.classList.add('hidden'); paused = false; if (f) { const p = f(); navT = { x: p.x, z: p.z, l }; toast('اتبع السهم ➤', 1400); } else navT = null; }); list.appendChild(b); }
  nb.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); paused = true; clearInput(); pn.classList.remove('hidden'); });
  pn.querySelector('#navClose').addEventListener('click', () => { pn.classList.add('hidden'); paused = false; });
}

/* ---------------- vibrancy pass: gulls, gazelles, villagers, fish, flowers, kites, animal sounds ---------------- */
function makeGull() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(merge([sph(.28, 0xffffff, 0, 0, 0, 1, 1, 1.6), sph(.17, 0xffffff, 0, .1, .5), part(CONE4, 0xffb020, 0, .08, .72, Math.PI / 2, 0, 0, .06, .2, .06)]), matV));
  const wm = merge([box(.9, .05, .38, 0xffffff, .5, 0, 0), box(.3, .05, .3, 0x333333, 1.0, 0, 0)]);
  const wL = new THREE.Mesh(wm, matV), wR = new THREE.Mesh(wm, matV); wR.scale.x = -1; wL.position.x = .12; wR.position.x = -.12; g.add(wL, wR); g.userData = { wL, wR }; return g;
}
const gulls = [];
for (let i = 0; i < 7; i++) { const g = makeGull(); g.scale.setScalar(1.5); scene.add(g); gulls.push({ g, cx: 175 + (i % 3) * 14, cz: (i - 3) * 22, r: 10 + (i % 4) * 5, a: i * 1.3, sp: (.5 + (i % 3) * .1) * (i % 2 ? -1 : 1), h: 9 + (i % 3) * 2.5 }); }
function makeGazelle() {
  const g = new THREE.Group(), tan = 0xd6a468, wh = 0xfff2dc;
  g.add(new THREE.Mesh(merge([box(1.5, .55, .5, tan, 0, 1.15, 0), box(1.1, .22, .52, wh, 0, .95, 0), box(.28, .8, .26, tan, .85, 1.55, 0, 0, 0, -.5), box(.46, .26, .26, tan, 1.25, 1.95, 0), box(.1, .1, .1, 0x222222, 1.5, 1.95, 0), box(.05, .5, .05, 0x2a2a2a, 1.12, 2.3, .09, 0, 0, .25), box(.05, .5, .05, 0x2a2a2a, 1.12, 2.3, -.09, 0, 0, .25), box(.12, .2, .05, tan, -.78, 1.4, 0, 0, 0, .5)]), matV));
  const legA = merge([box(.1, 1.0, .1, 0xb88850, 0, -.5, 0)]); const legs = [];
  [[.55, .17], [-.55, .17], [.55, -.17], [-.55, -.17]].forEach(([x, z]) => { const l = new THREE.Mesh(legA, matV); l.position.set(x, 1.0, z); g.add(l); legs.push(l); });
  g.userData.legs = legs; return g;
}
const gazelles = [];
for (let i = 0; i < 0; i++) { const a = i * .9 + rnd(), r = 30 + rnd() * 70, hx = Math.cos(a) * r, hz = Math.sin(a) * r; if (hx > 120 || inLane(hx, hz, 6) || hgt(hx, hz) < .2) continue; const g = makeGazelle(); g.position.set(hx, hgt(hx, hz), hz); g.scale.setScalar(1.15); scene.add(g); gazelles.push({ g, hx, hz, x: hx, z: hz, tx: hx, tz: hz, st: 'graze', t: rnd() * 3, face: rnd() * 6 }); }
// rigged animals (Quaternius Ultimate Animated Animals, CC0): real Idle / Walk / Gallop / Eating clips
const animalRaw = {};
function loadAnimalRaw(k) {
  if (!animalRaw[k]) {
    const asset=f=>new Promise((res,rej)=>new GLTFLoader().load('./'+f,o=>res(o),undefined,rej));
    animalRaw[k]=(k==='horse' ? asset('horse-arabian.glb?v=1').catch(()=>asset('horse.glb?v=33')) : asset(k+'.glb?v=33')).catch(()=>null);
  }
  return animalRaw[k];
}
function makeAnimal(kind, scale) {
  const g = new THREE.Group(); g.userData.legs = [0, 1, 2, 3].map(() => new THREE.Object3D());
  loadAnimalRaw(kind).then(o => {
    if (!o) return; const m = cloneSkinned(o.scene); m.scale.setScalar(scale); const w = new THREE.Group(); w.rotation.y = Math.PI / 2; w.add(m); g.add(w);
    m.traverse(n => { if (n.isMesh) { n.castShadow = true; n.frustumCulled = false; n.material = n.material.clone(); n.material.roughness = kind==='horse' ? .71 : .9; n.material.metalness = 0; } });
    const mixer = new THREE.AnimationMixer(m), acts = {}; let cur = null;
    const clips = {}; o.animations.forEach(c => { clips[c.name] = c; });
    if (kind==='horse' && clips.idle) { clips.Idle=clips.idle; clips.Walk=clips.walk; clips.Gallop=clips.run||clips.canter; clips.Eating=clips.idle; g.userData.arabian = true; }
    g.userData.an = { play(name, ts = 1) { const c = clips[name]; if (!c) return; const a = acts[name] || (acts[name] = mixer.clipAction(c)); a.timeScale = ts; if (cur === name) return; a.reset().play(); if (cur) a.crossFadeFrom(acts[cur], .3, false); cur = name; }, update: dt => mixer.update(dt) };
    g.userData.an.play('Idle');
  });
  return g;
}
for (const [kind, n, sc, r0] of [['deer', 6, 1.05, 40], ['horse', 3, 1.0, 22], ['donkey', 3, .95, 18]]) {
  for (let i = 0; i < n; i++) { const a = i * 2.1 + rnd() * 1.5 + (kind === 'horse' ? 1 : kind === 'donkey' ? 3 : 0), r = r0 + rnd() * 55, hx = Math.cos(a) * r, hz = Math.sin(a) * r; if (hx > 120 || inLane(hx, hz, 6) || inDash(hx, hz, 6) || hgt(hx, hz) < .3) continue; const g = makeAnimal(kind, sc); g.position.set(hx, hgt(hx, hz), hz); scene.add(g); gazelles.push({ g, hx, hz, x: hx, z: hz, tx: hx, tz: hz, st: 'graze', t: rnd() * 3, face: rnd() * 6, rig: kind }); }
}
function addHorse(x, z, ph) {
  const g = makeAnimal('horse', 1); g.position.set(x, hgt(x, z), z); scene.add(g);
  camels.push({ g, x, z, mode: 'rest', ph, cx: x, cz: z, R: 6, w: .1, horse: true });
  colliders.push({ x, z, r: 1.6 });
}
addHorse(16, -9, 1); addHorse(9, -16, 2); addHorse(-22, 24, 3);
const villagers = [];
{
  const tints = [0xffeecc, 0xcfe6ff, 0xe8f5d0, 0xffd9d9, 0xf2e0ff, 0xd9fff3];
  for (let i = 0; i < 6; i++) { const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, color: tints[i], emissive: 0x3a3530 }); const b = new THREE.Mesh(rBody, m); const g = new THREE.Group(); g.add(b); g.scale.setScalar(.92 + (i % 3) * .05); if (typeof loadHeroInstance === 'function') { const gl = i % 3 === 2, cols = [0xfffdf7, 0xf0e6d0, 0x14141a, 0xe8efe4, 0xfffdf7, 0x14141a]; loadHeroInstance(gl ? 'girl' : 'boy', cols[i]).then(h => { b.visible = false; g.userData.h = h; h.play('Walk_Loop', .75 + (i % 3) * .1); h.update(i * .3); g.add(h.root); }).catch(() => {}); }
  scene.add(g); villagers.push({ g, cx: (i % 2 ? 4 : -6), cz: -2 + i, r: 12 + i * 3.2, a: i * 1.1, sp: (.1 + i * .015) * (i % 2 ? -1 : 1) }); }
}
const flowerMesh = (() => { const N = 140, im = new THREE.InstancedMesh(new THREE.SphereGeometry(.22, 6, 5), new THREE.MeshLambertMaterial({ color: 0xffffff }), N), M = new THREE.Matrix4(), cl = [0xff4d6d, 0xffd23a, 0xb967ff, 0xff8c42, 0xffffff, 0x4dd0e1], C = new THREE.Color(); let k = 0;
  for (let i = 0; i < N * 3 && k < N; i++) { const a = rnd() * 6.283, r = 6 + rnd() * 17, x = OA.x + Math.cos(a) * r, z = OA.z + Math.sin(a) * r; if (hgt(x, z) < .3 || Math.hypot(x - OA.x, z - OA.z) < 7) continue; M.makeTranslation(x, hgt(x, z) + .25, z); im.setMatrixAt(k, M); im.setColorAt(k, C.set(cl[k % cl.length])); k++; }
  im.count = k; scene.add(im); return im; })();
const kites = [];
for (let i = 0; i < 5; i++) { const cl = [0xff3b3b, 0xffd23a, 0x28c76f, 0x3b8bff, 0xff7bd5][i], m = new THREE.Mesh(merge([part(new THREE.BoxGeometry(1, 1, 1), cl, 0, 0, 0, 0, 0, .785, .9, .9, .03), part(new THREE.BoxGeometry(1, 1, 1), 0xffffff, 0, -.9, 0, 0, 0, 0, .05, .9, .02)]), matV); scene.add(m); kites.push({ m, cx: -12 + i * 8, cz: 8 + (i % 2) * 12, ph: i * 1.7 }); }
const jumpers = []; for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(merge([sph(.2, 0x9ad8ff, 0, 0, 0, 2, 1, 1), part(CONE4, 0x6bb8e8, -.5, 0, 0, 0, 0, 1.57, .12, .3, .12)]), matV); m.visible = false; scene.add(m); jumpers.push({ m, t: -rnd() * 4, x: 175, z: (i - 1) * 25 }); }
let campT = 4, gullT = 2;
function lifeUpdate(dt, px, pz) {
  for (const b of gulls) { b.a += b.sp * dt; const x = b.cx + Math.cos(b.a) * b.r, z = b.cz + Math.sin(b.a) * b.r; b.g.position.set(x, b.h + Math.sin(T * 1.3 + b.a * 2) * 1.2, z); b.g.rotation.y = Math.atan2(-Math.sin(b.a) * Math.sign(b.sp), Math.cos(b.a) * Math.sign(b.sp)); b.g.rotation.z = -.3 * Math.sign(b.sp); const fl = Math.sin(T * 6 + b.a * 4) * .5; b.g.userData.wL.rotation.z = fl + .1; b.g.userData.wR.rotation.z = -fl - .1; }
  for (const z of gazelles) {
    const dpl = Math.hypot(px - z.x, pz - z.z); let sp = 0;
    if (dpl < 9 && z.st !== 'flee') { z.st = 'flee'; z.t = 3; const a = Math.atan2(z.z - pz, z.x - px); z.tx = z.x + Math.cos(a) * 24; z.tz = z.z + Math.sin(a) * 24; }
    z.t -= dt;
    if (z.st === 'graze') { if (z.t <= 0) { z.st = 'walk'; z.t = 4 + rnd() * 4; const a = rnd() * 6.283, r = rnd() * 14; z.tx = z.hx + Math.cos(a) * r; z.tz = z.hz + Math.sin(a) * r; } }
    else { sp = z.st === 'flee' ? 8.5 : 1.8; const dx = z.tx - z.x, dz = z.tz - z.z, d = Math.hypot(dx, dz); if (d < 1 || z.t <= 0) { z.st = 'graze'; z.t = 2 + rnd() * 4; sp = 0; } else { const nx = z.x + dx / d * sp * dt, nz = z.z + dz / d * sp * dt; if (hgt(nx, nz) > .2 && nx < 125 && !inLane(nx, nz, 4) && !inDash(nx, nz, 4)) { z.x = nx; z.z = nz; const ta = Math.atan2(-dz, dx); let df = ta - z.face; while (df > Math.PI) df -= 6.283; while (df < -Math.PI) df += 6.283; z.face += df * Math.min(1, dt * 6); } else { z.st = 'graze'; z.t = 1.5; sp = 0; } } }
    z.g.position.set(z.x, hgt(z.x, z.z) + (z.st === 'flee' ? Math.abs(Math.sin(T * 12 + z.hx)) * .5 : 0), z.z); z.g.rotation.y = z.face;
    const sw = sp > 0 ? Math.sin(T * (z.st === 'flee' ? 16 : 7) + z.hx) * (z.st === 'flee' ? .9 : .5) : 0; z.g.userData.legs.forEach((l, i) => l.rotation.z = (i % 2 ? sw : -sw)); const an = z.g.userData.an; if (an) { an.play(sp > 5 ? 'Gallop' : sp > 0 ? 'Walk' : (z.t % 7 < 3.5 ? 'Idle' : 'Eating'), sp > 5 ? clamp(sp / 8, .8, 1.3) : sp > 0 ? clamp(sp / 1.6, .7, 1.2) : 1); an.update(dt); }
  }
  for (const v of villagers) { if (v.g.userData.h) v.g.userData.h.update(dt); v.a += v.sp * dt; const x = v.cx + Math.cos(v.a) * v.r, zz = v.cz + Math.sin(v.a) * v.r; v.g.position.set(x, hgt(x, zz) + Math.abs(Math.sin(T * 5 + v.a * 9)) * .05, zz); v.g.rotation.y = Math.atan2(-Math.sin(v.a) * Math.sign(v.sp), Math.cos(v.a) * Math.sign(v.sp)); }
  for (const k of kites) { const x = k.cx + Math.sin(T * .4 + k.ph) * 5, z = k.cz + Math.cos(T * .3 + k.ph) * 5, y = 22 + Math.sin(T * .7 + k.ph) * 4; k.m.position.set(x, y, z); k.m.rotation.set(Math.sin(T + k.ph) * .3, T * .3 + k.ph, Math.sin(T * 1.3 + k.ph) * .4); }
  for (const j of jumpers) { j.t += dt; if (j.t < 0) continue; const u = j.t / 1.1; if (u >= 1) { burst(j.x + 2.2, WL, j.z, [0xffffff, 0x9ad8ff], 6, 2); j.t = -2 - rnd() * 5; j.m.visible = false; for (let k = 0; k < 12; k++) { j.x = 152 + rnd() * 40; j.z = (rnd() - .5) * 80; if (hgt(j.x, j.z) < WL - 1 && hgt(j.x + 2.2, j.z) < WL - 1) break; } continue; } if (hgt(j.x, j.z) > WL - .8 || hgt(j.x + 2.2, j.z) > WL - .8) { j.t = -1; j.m.visible = false; j.x = 160 + rnd() * 40; j.z = (rnd() - .5) * 80; continue; } j.m.visible = true; j.m.position.set(j.x + u * 2.2, WL + Math.sin(u * 3.14) * 1.5, j.z); j.m.rotation.z = Math.cos(u * 3.14) * .8; }
  campT -= dt; if (campT <= 0 && AC && !muted) { campT = 7 + rnd() * 6; let nd = 99; for (const c of camels) nd = Math.min(nd, Math.hypot(c.g.position.x - px, c.g.position.z - pz)); if (nd < 20) { tone(150, .45, 'sawtooth', .05, -50); tone(170, .4, 'sawtooth', .04, -60, .1); } }
  gullT -= dt; if (gullT <= 0 && AC && !muted) { gullT = 2 + rnd() * 3.5; if (px > 100) { tone(1900, .18, 'triangle', .05, -500); tone(1500, .2, 'triangle', .04, -300, .15); } }
}
/* ---------------- visual pass: girl, soaring falcons, fort, bunting ---------------- */
const girlG = new THREE.Group(); model.add(girlG);
{
  const dress = new THREE.Mesh(merge([part(new THREE.CylinderGeometry(1, 1.6, 1, 10), 0xe8709a, 0, .85, 0, 0, 0, 0, .3, 1.4, .26), box(.9, .09, .5, 0xffd23a, 0, .2, 0), part(new THREE.CylinderGeometry(1, 1, 1, 10), 0xffd23a, 0, 1.35, 0, 0, 0, 0, .27, .07, .23)]), matP); girlG.add(dress);
  const sheila = new THREE.Mesh(merge([part(new THREE.SphereGeometry(1, 10, 7, 0, 6.283, 0, 2.0), 0xfdfdfd, 0, 1.93, -.02, 0, 0, 0, .34, .35, .34), box(.62, .95, .07, 0xfdfdfd, 0, 1.45, -.3), box(.62, .06, .08, 0xffd23a, 0, 1.0, -.3), part(new THREE.TorusGeometry(1, .1, 5, 14), 0xffd23a, 0, 2.03, .01, Math.PI / 2, 0, 0, .3, .3, .3)]), matP); girlG.add(sheila);
  girlG.visible = false;
}
let hero = null, heroKey = '';
function refreshHero() {
  const k = save.gender === 'girl' ? 'girl' : 'boy'; if (k === heroKey) return; heroKey = k;
  loadHero(k).then(h => { if (heroKey !== k) return; if (hero) model.remove(hero.root); hero = h; model.add(h.root); applyOutfit(); });
}
const _offG = {}, _offA = {}, _offT = {}, _offB = {};
const _fm = new THREE.Matrix4(), _fm2 = new THREE.Matrix4();
function followBone(obj, boneName, store) {
  if (!obj.visible || typeof hero === 'undefined' || !hero || !hero.bones) return;
  const b = hero.bones[boneName]; if (!b) return;
  if (!store.m) { model.updateMatrixWorld(true); store.m = b.matrixWorld.clone().invert().multiply(obj.matrixWorld); }
  model.updateMatrixWorld(true);
  _fm.copy(b.matrixWorld).multiply(store.m);
  _fm2.copy(model.matrixWorld).invert().multiply(_fm);
  _fm2.decompose(obj.position, obj.quaternion, obj.scale);
}
function resetFollow() { _offG.m = _offA.m = _offT.m = _offB.m = null; }
const _seatProbe = new THREE.Vector3();
const _sp = new THREE.Quaternion(), _sb = new THREE.Quaternion(), _mq = new THREE.Quaternion();
const SIT = { thigh: [.68,-.66,.35], calf: [-.20,-.95,-.30], arm: [.16,-.85,.51], forearm: [-.18,-.17,.95] };
const _rA=new THREE.Vector3(), _rB=new THREE.Vector3(), _rD=new THREE.Vector3(), _rQ=new THREE.Quaternion();
function aimRiderBone(b, child, x, y, z) {
  if(!b||!child) return;
  b.getWorldPosition(_rA); child.getWorldPosition(_rB);
  _rB.sub(_rA).normalize(); _rD.set(x,y,z).normalize().applyQuaternion(_mq);
  b.getWorldQuaternion(_sb);
  _rQ.setFromUnitVectors(_rB,_rD).multiply(_sb);
  b.parent.getWorldQuaternion(_sp);
  b.quaternion.copy(_sp.invert().multiply(_rQ));
  b.updateMatrixWorld(true);
}
function sitPose() {
  const B=hero.bones;
  model.getWorldQuaternion(_mq);
  for(const [side,sign] of [['Left',1],['Right',-1]]) {
    const bone=k=>B['mixamorig'+side+k];
    const aim=(from,to,v)=>aimRiderBone(bone(from),bone(to),sign*v[0],v[1],v[2]);
    aim('Arm','ForeArm',SIT.arm); aim('ForeArm','Hand',SIT.forearm);
    aim('UpLeg','Leg',SIT.thigh); aim('Leg','Foot',SIT.calf);
  }
}

function heroTick(dt) {
  if (!hero) return;
  pTorso.visible = false; pHead.visible = false; armL.visible = armR.visible = legL.visible = legR.visible = false;
  ghutra.visible = agal.visible = agalTail.visible = bisht.visible = girlG.visible = false; /* HD hero replaces procedural headwear */
  if (girlG.children[0]) girlG.children[0].visible = false;
  if (!girlG.userData.dark) { girlG.userData.dark = 1; const sh = girlG.children[1]; if (sh) { sh.material = sh.material.clone(); sh.material.color.set(0x2a2a30); } }
  const hs = Math.hypot(pv.vx, pv.vz);
  if (swimWas) hero.play(hs > .5 ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop', 1);
  else if (!pv.grounded) hero.play('Jump_Loop', .35);
  else if (hs > 10) hero.play('Sprint_Loop', clamp(hs / 12, .8, 1.5));
  else if (hs > 5.5) hero.play('Jog_Fwd_Loop', clamp(hs / 7, .8, 1.4));
  else if (hs > .4) hero.play('Walk_Loop', clamp(hs / 2.8, .6, 1.8));
  else hero.play('Idle_Loop', 1);
  if (rid && !swimWas) hero.play('Idle_Loop', 1);
  hero.update(dt || 0.016);
  if (rid) sitPose();
  hero.root.visible = !(girlG.visible && false);
}
function applyGender() {
  refreshHero();
  const girl = save.gender === 'girl';
  resetFollow(); girlG.visible = false; pTorso.visible = false; ghutra.visible = false; agal.visible = false; agalTail.visible = false; bisht.visible = false;
  armMat.color.set(girl ? 0xe8709a : 0xfffdf7); legMat.color.set(girl ? 0x5a2d4a : 0x3b2a1a);
  $('gBoy').classList.toggle('sel', !girl); $('gGirl').classList.toggle('sel', girl);
}
$('gBoy').addEventListener('click', () => { save.gender = 'boy'; persist(); applyGender(); });
$('gGirl').addEventListener('click', () => { save.gender = 'girl'; persist(); applyGender(); });
applyGender();
// soaring falcons
const fliers = [];
for (let i = 0; i < 3; i++) { const g = makeFalcon(i === 0); g.scale.setScalar(i === 0 ? 1.7 : 1.4); scene.add(g); fliers.push({ g, r: 26 + i * 14, h: 17 + i * 3, sp: (.28 - i * .05) * (i % 2 ? -1 : 1), a: i * 2.1, cx: i === 2 ? 40 : 0, cz: i === 2 ? -20 : -6 }); }
function fliersUpdate(dt) {
  for (const f of fliers) {
    f.a += f.sp * dt; const x = f.cx + Math.cos(f.a) * f.r, z = f.cz + Math.sin(f.a) * f.r, y = f.h + Math.sin(T * .7 + f.a * 3) * 1.5;
    f.g.position.set(x, y + hgt(x, z) * .3, z);
    const dx = -Math.sin(f.a) * Math.sign(f.sp), dz = Math.cos(f.a) * Math.sign(f.sp); f.g.rotation.y = Math.atan2(dx, dz); f.g.rotation.z = -.35 * Math.sign(f.sp);
    const fl = Math.sin(T * 7 + f.a * 5) * .55, u = f.g.userData; u.wL.rotation.z = fl + .1; u.wR.rotation.z = -fl - .1;
  }
}
// fort (قلعة)
const FORT = { x: -62, z: -34 };
{
  const L = [], sand = [0xd9b27a, 0xcfa468, 0xe2bd88]; let ci = 0; const sc = () => sand[ci++ % 3];
  const H = 7, W = 15, T2 = 1.5;
  const wall = (cx, cz, w, d) => { L.push(box(w, H, d, sc(), cx, H / 2, cz)); const n = Math.floor((w > d ? w : d) / 1.5); for (let i = 0; i < n; i++) { const t = (i + .5) / n - .5; if (i % 2 === 0) L.push(box(w > d ? .9 : d, 1.0, w > d ? d : .9, sc(), w > d ? cx + t * w : cx, H + .5, w > d ? cz : cz + t * d)); } };
  wall(0, -W / 2, W, T2); wall(0, W / 2, W, T2); wall(-W / 2, 0, T2, W);
  wall(W / 2, -W / 4 - 1.5, T2, W / 2 - 3); wall(W / 2, W / 4 + 1.5, T2, W / 2 - 3);
  L.push(box(T2 + .4, 1.4, 3.4, 0x8a5a1c, W / 2, 5.2, 0));
  for (const [x, z] of [[-W / 2, -W / 2], [W / 2, -W / 2], [-W / 2, W / 2], [W / 2, W / 2]]) {
    L.push(part(new THREE.CylinderGeometry(1, 1.15, 1, 12), sc(), x, 5, z, 0, 0, 0, 2.3, 10, 2.3));
    L.push(part(new THREE.CylinderGeometry(1, 1, 1, 12), 0xb88c52, x, 10.3, z, 0, 0, 0, 2.7, .6, 2.7));
    for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283; L.push(box(.8, .9, .8, sc(), x + Math.cos(a) * 2.5, 11.0, z + Math.sin(a) * 2.5)); }
    L.push(box(.5, 1.2, .1, 0x2a1a0c, x, 7.5, z + 2.1));
  }
  L.push(box(.2, 8, .2, 0xdddddd, -2, 4, 0), box(2.2, .5, .05, 0x00732f, -.9, 7.6, 0), box(2.2, .5, .05, 0xffffff, -.9, 7.1, 0), box(2.2, .5, .05, 0x000000, -.9, 6.6, 0), box(.7, 1.5, .05, 0xff0000, -1.95, 7.1, .01));
  L.push(box(4, .15, 4, 0x9c2b2b, 2.5, .08, 0)); // rug inside
  const m = new THREE.Mesh(merge(L), matV); m.position.set(FORT.x, hgt(FORT.x, FORT.z), FORT.z); scene.add(m);
  for (let i = -5; i <= 5; i++) { for (const [x, z] of [[i * 1.5, -W / 2], [i * 1.5, W / 2], [-W / 2, i * 1.5]]) colliders.push({ x: FORT.x + x, z: FORT.z + z, r: 1.1 }); if (Math.abs(i) > 2) colliders.push({ x: FORT.x + W / 2, z: FORT.z + i * 1.5, r: 1.1 }); }
  for (const [x, z] of [[-W / 2, -W / 2], [W / 2, -W / 2], [-W / 2, W / 2], [W / 2, W / 2]]) colliders.push({ x: FORT.x + x, z: FORT.z + z, r: 2.6 });
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); x.fillStyle = 'rgba(30,20,10,.75)'; x.beginPath(); x.roundRect(4, 4, 248, 56, 22); x.fill(); x.fillStyle = '#ffe9a8'; x.font = 'bold 34px sans-serif'; x.textAlign = 'center'; x.font = 'bold 30px sans-serif'; x.fillText('🏰 قلعة الجاهلي', 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(5, 1.25, 1); sp.position.set(FORT.x + 10, hgt(FORT.x, FORT.z) + 8.5, FORT.z); sp.renderOrder = 9; scene.add(sp);
}

const ridgePic=loadTex('ridge'), ridgeN=loadTex('ridgen');ridgeN.colorSpace=THREE.NoColorSpace;
const ridgeMat=triplanar(new THREE.MeshStandardMaterial({color:0x8d8271,roughness:.99,envMapIntensity:.18,normalMap:ridgeN,normalScale:new THREE.Vector2(.88,.88)}),ridgePic,.18,.96,1.05);
{ const baseRidgePaint=ridgeMat.onBeforeCompile; ridgeMat.onBeforeCompile=sh=>{ baseRidgePaint(sh); sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
{ vec3 rn=normalize(vWN); float slope=1.-clamp(rn.y,0.,1.);
float strata=.5+.5*sin(vWP.y*.47+sin(vWP.x*.071+vWP.z*.053)*1.9);
float band=smoothstep(.38,.72,strata)*(.18+slope*.55);
diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.60,.56,.50),band);
diffuseColor.rgb*= .79+.27*smoothstep(.08,.72,slope);
}`); }; }
const reliefCache={};
function ridgeLandform(key,w,d,h,attenuate=()=>1){
  if(!reliefCache[key]){const a=atob(relief[key]),len=a.length/2, n=Math.round(Math.sqrt(len)),u=new Float32Array(len);for(let i=0;i<len;i++)u[i]=(a.charCodeAt(i*2)+256*a.charCodeAt(i*2+1))/65535;reliefCache[key]={n,u};}
  const {n,u}=reliefCache[key]; const g=new THREE.PlaneGeometry(w,d,n-1,n-1).rotateX(-Math.PI/2), p=g.attributes.position, uv=g.attributes.uv;
  for(let i=0;i<p.count;i++){p.setY(i,u[i]*h*attenuate(p.getX(i),p.getZ(i)));uv.setXY(i,uv.getX(i)*w*.32,uv.getY(i)*d*.32);}
  g.computeVertexNormals(); const m=new THREE.Mesh(g,ridgeMat);m.receiveShadow=true;return m;
}
/* ---------------- Al Ain naming layer: Jebel Hafeet ---------------- */
const JH = { x: -108, z: -98 };
{
  const rot=-.5, cs=Math.cos(rot), sn=Math.sin(rot);const g=ridgeLandform('hafeet',170,215,36,(x,z)=>1-sstep(-100,-72,Math.max(JH.x+x*cs+z*sn,JH.z+z*cs-x*sn)));g.rotation.y=rot;g.position.set(JH.x,-2,JH.z);scene.add(g);
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const x = cv.getContext('2d'); x.fillStyle = 'rgba(30,20,10,.75)'; x.beginPath(); x.roundRect(4, 4, 248, 56, 22); x.fill(); x.fillStyle = '#ffe9a8'; x.font = 'bold 32px sans-serif'; x.textAlign = 'center'; x.fillText('⛰️ جبل حفيت', 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, fog: false })); sp.scale.set(14, 3.5, 1); sp.position.set(JH.x + 30, 30, JH.z + 30); sp.renderOrder = 9; scene.add(sp);
}
// Woven pennants hung from a sagging rope; asymmetric creases rather than cone silhouettes.
const pennantMats=[0x9c3231,0x386247,0xe3dbc8,0x343230,0xb88642,0x57798b].map(fabricPaint);
const ropeM=new THREE.MeshStandardMaterial({color:0x4f4134,roughness:.96});
function bunting(a,b) {
  const n=Math.max(4,Math.round(Math.hypot(b[0]-a[0],b[2]-a[2])*1.10));
  const pt=t=>new THREE.Vector3(lerp(a[0],b[0],t),lerp(a[1],b[1],t)-Math.sin(t*Math.PI)*.9,lerp(a[2],b[2],t));
  const path = new THREE.CatmullRomCurve3(Array.from({length:11},(_,i)=>pt(i/10)));
  const rope = new THREE.Mesh(new THREE.TubeGeometry(path,32,.013,5,false),ropeM); scene.add(rope);
  const dx=b[0]-a[0],dz=b[2]-a[2],len=Math.hypot(dx,dz)||1;
  for(let i=0;i<n;i++) {
    const m = new THREE.Mesh(textileSurface((u,v)=>{ const along=(u-.5)*.37*(1-v*.93); return [along+.08*v*v,-.39*v,.056*Math.sin(u*6.2+i*.31)*v+.041*v*v]; },9,7,.9,.85),pennantMats[i%pennantMats.length]);
    m.position.copy(pt((i+.5)/n)); m.rotation.y=Math.atan2(-dz,dx); scene.add(m);
  }
}
{ const sy = hgt(0, -6); bunting([MJ.x + 3.4, hgt(MJ.x, MJ.z) + 3.2, MJ.z - 2.6], [SHOP.x - 2.2, sy + 3.4, SHOP.z + 4.6], 0); bunting([SHOP.x + 2.2, sy + 3.4, SHOP.z + 4.6], [PLOT.x - 3.2, hgt(PLOT.x, PLOT.z) + .9 + 2.6, PLOT.z + 3.2]); bunting([MJ.x - 3.4, hgt(MJ.x, MJ.z) + 3.2, MJ.z - 2.6], [MJ.x - 3.4, hgt(MJ.x, MJ.z) + 3.2, MJ.z + 2.6]); }

/* friend rooms (share a code or link) */
const RC = /^[A-Z0-9]{4,8}$/;
function newCode() { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += a[(Math.random() * a.length) | 0]; return s; }
function roomLink() { return location.origin + location.pathname + '?room=' + mp.room; }
function joinRoom(code) { code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!RC.test(code)) { toast('الرمز غير صحيح', 1400); return; } mp.room = code; if (mp.ws) { mp.ws.onclose = null; mp.ws.close(); mp.ws = null; for (const [, r] of mp.remotes) scene.remove(r.g); mp.remotes.clear(); } mp.tried = true; mpConnect(0); refreshRoom(); }
function refreshRoom() { $('roomCode').textContent = mp.room || 'القرية العامة'; $('roomShare').style.display = mp.room ? 'block' : 'none'; }
{ const q = new URLSearchParams(location.search).get('room'); if (q && RC.test(q.toUpperCase())) mp.room = q.toUpperCase(); }
$('roomBtn').addEventListener('click', () => { refreshRoom(); $('room').classList.remove('hidden'); });
$('roomClose').addEventListener('click', () => $('room').classList.add('hidden'));
$('roomNew').addEventListener('click', () => joinRoom(newCode()));
$('roomJoin').addEventListener('click', () => { joinRoom($('roomIn').value); $('roomIn').value = ''; });
$('roomPublic').addEventListener('click', () => { mp.room = ''; if (mp.ws) { mp.ws.onclose = null; mp.ws.close(); mp.ws = null; for (const [, r] of mp.remotes) scene.remove(r.g); mp.remotes.clear(); } mp.tried = true; mpConnect(0); refreshRoom(); });
$('roomWa').addEventListener('click', () => { window.open('https://wa.me/?text=' + encodeURIComponent('تعال العب معي في مغامرة الصحراء! الرمز: ' + mp.room + '\n' + roomLink()), '_blank'); });
$('roomCopy').addEventListener('click', async () => { try { if (navigator.share) await navigator.share({ title: 'مغامرة الصحراء', text: 'الرمز: ' + mp.room, url: roomLink() }); else { await navigator.clipboard.writeText(roomLink()); toast('تم نسخ الرابط ✓', 1400); } } catch (e) { } });
refreshRoom();

requestAnimationFrame(loop);
/* ---------------- emirates: roads + landmarks + selector ---------------- */
const EMIRATES = {
  ad: { name: 'أبوظبي', icon: '🕌', x: 104, z: 0 },
  dx: { name: 'دبي', icon: '🏙️', x: 0, z: -92 },
  ain: { name: 'العين', icon: '🏰', x: -44, z: -27 }
};
function labelSprite(txt, x, y, z, w = 7) {
  const c = document.createElement('canvas'); c.width = 384; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = 'rgba(20,40,60,.8)'; g.beginPath(); g.roundRect(4, 4, 376, 88, 30); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 50px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText(txt, 192, 50);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(w, w / 4, 1); sp.position.set(x, y, z); scene.add(sp); return sp;
}
const makeCountrySurface=(key,scale,color)=>{const n=loadTex(key+'n');n.colorSpace=THREE.NoColorSpace;return new THREE.MeshStandardMaterial({map:loadTex(key),normalMap:n,normalScale:new THREE.Vector2(scale,scale),color,roughness:.94,envMapIntensity:.26,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});};
const countryAsphalt=makeCountrySurface('road',.9,0xcecbc5),countryShoulder=makeCountrySurface('curb',.45,0xd3caba);
function buildRoad(pts, width = 8, yo = .45, sc = scene, noLamp = false, skipAt = null) {
  // densify
  const P = [];
  for (let i = 0; i < pts.length - 1; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3)); for (let k = 0; k < n; k++) P.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); }
  P.push(pts[pts.length - 1]);
  const pos=[], uv=[], lanes=[[],[]]; let span=0;
  const push=(x,z,off,laneU)=>{pos.push(x,hgt(x,z)+yo+off,z);uv.push(laneU/2.5,span/2.5);};
  for (let i=0;i<P.length;i++) {
    if(i)span+=Math.hypot(P[i][0]-P[i-1][0],P[i][1]-P[i-1][1]);
    const a=P[Math.max(0,i-1)],b=P[Math.min(P.length-1,i+1)], [x,z]=P[i],h=width/2;
    const dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz)||1,nx=-dz/len,nz=dx/len;
    const at=(s,off)=>push(x+nx*s,z+nz*s,off,s);
    at(h+1.4,-.4);at(h,0);at(h,.02);at(-h,.02);at(-h,0);at(-h-1.4,-.4);
  }
  for(let i=0;i<P.length-1;i++)for(const k of [0,2,4]){const a=i*6+k,b=(i+1)*6+k;lanes[k===2?0:1].push(a,b,a+1,a+1,b,b+1);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(lanes[0].concat(lanes[1]));g.addGroup(0,lanes[0].length,0);g.addGroup(lanes[0].length,lanes[1].length,1);g.computeVertexNormals();
  const m=new THREE.Mesh(g,[countryAsphalt,countryShoulder]);m.receiveShadow=true;sc.add(m);
  // dashed centre line + lamp posts
  const L = []; let acc = 0, lamp = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, az] = P[i], [bx, bz] = P[i + 1], sl = Math.hypot(bx - ax, bz - az), ang = Math.atan2(bx - ax, bz - az); acc += sl;
    if (i % 2 === 0) L.push(box(.35, .03, 2.2, 0xf2f2f2, (ax + bx) / 2, hgt((ax + bx) / 2, (az + bz) / 2) + yo + .07, (az + bz) / 2, 0, ang, 0));
    if (!noLamp && i % 8 === 4 && !(skipAt && skipAt.some(q => Math.hypot(ax - q[0], az - q[1]) < 12))) { const s = (lamp++ % 2 ? 1 : -1), nx = -Math.cos(ang) * -1, nz = Math.sin(ang) * -1; const px = ax + Math.cos(ang) * s * (width / 2 + 2.6), pz = az - Math.sin(ang) * s * (width / 2 + 2.6), y = hgt(px, pz); const lax = -Math.cos(ang) * s * 1.1, laz = Math.sin(ang) * s * 1.1; L.push(box(.18, 5.4, .18, 0x3a3a3a, px, y + 2.7, pz), box(.14, .14, 1.9, 0x3a3a3a, px + lax * .9, y + 5.4, pz + laz * .9, 0, ang + Math.PI / 2, 0), box(.5, .16, .5, 0xffe9a8, px + lax * 1.8, y + 5.28, pz + laz * 1.8)); }
  }
  if (L.length) sc.add(new THREE.Mesh(merge(L), matV));
}
{
  buildRoad([[18, 0], [60, 0], [110, 0], [138, 0]], 8, .45, scene, false, [[111, 0], [110, -3], [110, 3]]);              // الدائرة -> أبوظبي
  buildRoad([[110, -50], [112, -20], [112, 0], [112, 25], [110, 50]], 9, .45, scene, false, [[111, 0]]); // كورنيش أبوظبي
  buildRoad([[0, -18], [0, -50], [0, -92]], 8);            // الدائرة -> دبي
  buildRoad([[-50, -96], [-20, -95], [20, -95], [50, -96]], 10); // شارع الشيخ زايد
  buildRoad([[-18, -8], [-32, -18], [-45, -30], [-62, -52]], 7);   // العين
  // Abu Dhabi: mosque + towers
  { const L = [], w = 0xf4f1ea, gold = 0xd8b45a;
    L.push(box(22, 6, 22, w, 0, 3, 0), part(new THREE.SphereGeometry(1, 16, 10, 0, 6.283, 0, 1.571), w, 0, 6, 0, 0, 0, 0, 7, 7, 7), part(new THREE.SphereGeometry(1, 10, 8), gold, 0, 13.4, 0, 0, 0, 0, .35, .8, .35));
    for (const [x, z] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) L.push(part(new THREE.CylinderGeometry(1, 1, 1, 10), w, x, 8, z, 0, 0, 0, 1.2, 16, 1.2), part(new THREE.ConeGeometry(1, 1, 10), gold, x, 17.5, z, 0, 0, 0, 1.4, 3, 1.4));
    for (const x of [-6, 0, 6]) L.push(box(2.2, 3.4, .3, 0x2c5f7a, x, 2.6, 11.1));
    const mm = new THREE.Mesh(merge(L), matV); mm.position.set(86, hgt(86, 20), 20); mm.rotation.y = -.3; scene.add(mm); colliders.push({ x: 86, z: 20, r: 12 }); labelSprite('أبوظبي 🕌', 86, hgt(86, 20) + 22, 20, 9);
    const T = []; for (const [x, z, h, c] of [[0, 0, 26, 0x6fa5c8], [8, 4, 20, 0x8fb8d0], [-8, 3, 22, 0x5d93b5]]) T.push(box(6, h, 6, c, x, h / 2, z));
    const tt = new THREE.Mesh(merge(T), matTower); tt.position.set(96, hgt(96, -34), -34); scene.add(tt); colliders.push({ x: 96, z: -34, r: 9 }); }
  // Dubai: skyline
  { const L = [], gl = [0x7fb4d8, 0x9cc6e0, 0x6aa0c4, 0xb5d5e6];
    // برج خليفة (تدرج)
    for (let i = 0; i < 6; i++) L.push(part(new THREE.CylinderGeometry(1, 1.25, 1, 8), 0xcfd9e2, 0, 6 + i * 9, 0, 0, 0, 0, 5.5 - i * .75, 12, 5.5 - i * .75));
    L.push(part(new THREE.CylinderGeometry(.08, .3, 1, 6), 0xdddddd, 0, 66, 0, 0, 0, 0, 1, 14, 1));
    const bm = new THREE.Mesh(merge(L), matTower); bm.position.set(-8, hgt(-8, -112), -112); scene.add(bm); colliders.push({ x: -8, z: -112, r: 5 });
    const S = []; [[-32, -108, 30], [-22, -110, 42], [10, -110, 36], [22, -108, 28], [34, -112, 48], [-44, -112, 24]].forEach(([x, z, h], i) => S.push(box(8, h, 8, gl[i % 4], x, h / 2, z)));
    const sm = new THREE.Mesh(merge(S), facadeMats[0]); sm.position.y = 0; scene.add(sm); for (const [x, z] of [[-32, -108], [-22, -110], [10, -110], [22, -108], [34, -112], [-44, -112]]) colliders.push({ x, z, r: 5.5 });
    // برج العرب (شراع) على الشاطئ الشرقي
    labelSprite('دبي 🏙️', -8, 74, -112, 10);
  }
  // Al Ain: سور + نخيل + لافتة
  labelSprite('العين 🏰', -44, hgt(-44, -27) + 7, -27, 8);
  labelSprite('أبوظبي: كورنيش', 112, hgt(112, 0) + 9, 0, 9);
}
/* ---------------- emirate worlds (own city each) ---------------- */
// City road surface, line paint, and sidewalk are visual only. Road heights and collision use roadH as before.
const roadMaps = ['road', 'roadn', 'paving', 'pavingn', 'curb', 'curbn'].map(loadTex);
for (const i of [1,3,5]) roadMaps[i].colorSpace = THREE.NoColorSpace;
const [roadPic, roadN, pavingPic, pavingN, curbPic, curbN] = roadMaps;
const roadSurface = new THREE.MeshStandardMaterial({ map: roadPic, normalMap: roadN, normalScale: new THREE.Vector2(1.03, 1.03), roughness: .92, envMapIntensity: .35 });
roadSurface.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vLane;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane = vec2(uv.x * 2.5, uv.y * 2.5);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLane;').replace('#include <map_fragment>', `#include <map_fragment>
  float crossPos = abs(vLane.x);
  float along = vLane.y;
  float grit = dot(diffuseColor.rgb, vec3(.2126,.7152,.0722));
  float mt = .89 + .11 * sin(along*.09 + cos(along*.025)*2.) + .07 * sin(along*.41 + vLane.x*2.3);
  float track = exp(-pow((crossPos-1.44 + .12*sin(along*.12))*4.5,2.)) + exp(-pow((crossPos-3.04 + .09*sin(along*.17))*5.,2.));
  diffuseColor.rgb *= mt * (1. - .13*track) * (1. + .24*smoothstep(3.6,4.5,crossPos));
  float nearCross = abs(mod(along,80.)-40.);
  float ea = max(fwidth(vLane.x)*.75, .015);
  float eb = max(fwidth(along)*.75, .015);
  float dash = 1. - smoothstep(1.15-eb,1.15+eb,abs(mod(along+3.,6.)-3.));
  float wear = .60 + .36*smoothstep(.055,.125,grit);
  float live = smoothstep(7.55,8.2,nearCross);
  float centerPaint = (1. - smoothstep(.058-ea,.058+ea,crossPos)) * dash * live;
  float edgePaint = (1. - smoothstep(.062-ea,.062+ea,abs(crossPos-4.17))) * live;
  float stopPaint = (1. - smoothstep(.14-eb,.14+eb,abs(nearCross-7.32))) * smoothstep(.09,.21,crossPos) * (1.-smoothstep(4.0,4.18,crossPos));
  float crossPaint = (1. - smoothstep(.26-ea,.26+ea,abs(mod(vLane.x+.45,.9)-.45))) * smoothstep(4.75,4.93,nearCross) * (1.-smoothstep(6.63,6.81,nearCross)) * (1.-smoothstep(3.8,4.,crossPos));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.57,.55,.50) * (.87 + grit*.9), clamp(max(max(centerPaint,edgePaint),max(stopPaint,crossPaint))*wear,0.,1.));
  `);
};
const cityPaving = new THREE.MeshStandardMaterial({ map: pavingPic, normalMap: pavingN, normalScale: new THREE.Vector2(.55,.55), roughness: .91, envMapIntensity: .28 });
const cityCurb = new THREE.MeshStandardMaterial({ map: curbPic, normalMap: curbN, normalScale: new THREE.Vector2(.53,.53), roughness: .89, envMapIntensity: .25 });
function cityRoads(cx, group) {
  const buckets = [[], [], []];
  function add(k, axis, line, n0, n1, a, b, y0, y1, tile) {
    const q = (n, t, y) => axis ? [cx+line+n,y,t] : [cx+t,y,line-n];
    const p0=q(n0,a,y0), p1=q(n1,a,y1), p2=q(n1,b,y1), p3=q(n0,b,y0);
    const v0=[n0/tile,a/tile], v1=[(n1===n0?n1+y1-y0:n1)/tile,a/tile], v2=[v1[0],b/tile], v3=[v0[0],b/tile];
    const geo=buckets[k], dz=y1-y0, dw=n1-n0, l=Math.hypot(dz,dw)||1;
    const nor=axis ? [-dz/l,dw/l,0] : [0,dw/l,dz/l];
    for (const [p,uv] of [[p0,v0],[p3,v3],[p1,v1],[p1,v1],[p3,v3],[p2,v2]]) geo.push(...p,...nor,...uv);
  }
  for (const axis of [0,1]) for (let line=-360;line<=360;line+=80) {
    // 2.5mm makes the horizontal axis win depth testing at shared intersections without z-fighting.
    add(0,axis,line,-4.5,4.5,-378,378,axis?.1:.1025,axis?.1:.1025,2.5);
    for (let k=-440;k<=360;k+=80) {
      const a=Math.max(-378,k+5.8), b=Math.min(378,k+74.2); if (b<=a) continue;
      for (const j of [-1,1]) {
        const ort=(lo,hi)=>j<0?[-hi,-lo]:[lo,hi];
        add(1,axis,line,...ort(4.80,9.55),a,b,.112,.112,1.75);
        add(2,axis,line,...ort(4.50,4.80),a,b,.125,.125,1.18);
        add(2,axis,line,j*4.50,j*4.50,a,b,j<0?.125:.099,j<0?.099:.125,1.18);
      }
    }
  }
  for (let k=0;k<3;k++) {
    const ps=[],ns=[],uv=[]; const a=buckets[k];
    for (let i=0;i<a.length;i+=8) { ps.push(a[i],a[i+1],a[i+2]); ns.push(a[i+3],a[i+4],a[i+5]); uv.push(a[i+6],a[i+7]); }
    const geo=new THREE.BufferGeometry(); geo.setAttribute('position',new THREE.Float32BufferAttribute(ps,3)); geo.setAttribute('normal',new THREE.Float32BufferAttribute(ns,3)); geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    const mesh=new THREE.Mesh(geo,[roadSurface,cityPaving,cityCurb][k]); mesh.receiveShadow=true; group.add(mesh);
  }
}
const CITY = {};
const PLACE = [], FLM = {};
function cityWorld(key, cfg) {
  const CX = cfg.cx, G = new THREE.Group(); scene.add(G); CITY[key] = G;
  const pave = new THREE.Mesh(new THREE.PlaneGeometry(760, 760).rotateX(-Math.PI / 2), triplanar(new THREE.MeshLambertMaterial({ color: cfg.ground }), TEX.tiles, .22, .9)); pave.position.set(CX, -.02, 0); pave.receiveShadow = true; G.add(pave);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(cfg.sea?1200:2400,2400).rotateX(-Math.PI/2),triplanar(new THREE.MeshLambertMaterial({color:cfg.far}),TEX.sand,.037,.42)); far.position.set(CX+(cfg.sea?-220:0),-.23,0); G.add(far);
  const occ = [];
  const add = (L, x, z, ry = 0, r = 0, material = matCity) => { occ.push([x, z]); const m = new THREE.Mesh(merge(L), material); m.position.set(CX + x, 0, z); m.rotation.y = ry; m.castShadow = true; G.add(m); if (r) colliders.push({ x: CX + x, z, r }); };
  const W = 0xf4f1ea, GOLD = 0xd8b45a;
  const landscapePalms = [];
  const P = {
    mosque(x, z, s = 1) { const L = [box(22 * s, 6 * s, 22 * s, W, 0, 3 * s, 0), part(new THREE.SphereGeometry(1, 16, 10, 0, 6.283, 0, 1.571), W, 0, 6 * s, 0, 0, 0, 0, 7 * s, 7 * s, 7 * s), part(new THREE.SphereGeometry(1, 10, 8), GOLD, 0, 13.4 * s, 0, 0, 0, 0, .35 * s, .8 * s, .35 * s)];
      for (const [a, b] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) L.push(part(new THREE.CylinderGeometry(1, 1, 1, 10), W, a * s, 8 * s, b * s, 0, 0, 0, 1.2 * s, 16 * s, 1.2 * s), part(new THREE.ConeGeometry(1, 1, 10), GOLD, a * s, 17.5 * s, b * s, 0, 0, 0, 1.4 * s, 3 * s, 1.4 * s));
      for (const [a, b] of [[-8, -8], [8, -8], [-8, 8], [8, 8]]) L.push(part(new THREE.SphereGeometry(1, 12, 8, 0, 6.283, 0, 1.571), W, a * s, 6 * s, b * s, 0, 0, 0, 3 * s, 3 * s, 3 * s));
      add(L, x, z, 0, 13 * s); },
    tower(x, z, h, c = 0xaec0c6, w = 8) { add([box(w, h, w, c, 0, h / 2, 0)], x, z, 0, w * .7, matTower); },
    burj(x, z) { const L = []; for (let i = 0; i < 8; i++) L.push(part(new THREE.CylinderGeometry(1, 1.25, 1, 8), 0xcfd9e2, 0, 8 + i * 15, 0, 0, 0, 0, 8.5 - i * .95, 18, 8.5 - i * .95)); L.push(part(new THREE.CylinderGeometry(.08, .35, 1, 6), 0xeeeeee, 0, 138, 0, 0, 0, 0, 1, 26, 1)); for (const [bx, bz, bh] of [[-16, 6, 42], [14, 10, 34], [4, -16, 50], [-10, -12, 28]]) L.push(box(7, bh, 7, 0xb2c2c8, bx, bh / 2, bz)); add(L, x, z, 0, 12, matTower); },
    sail(x, z) { const L = [part(new THREE.CylinderGeometry(1, 1, 1, 10), 0xf4f1ea, 0, 40, 0, 0, 0, 0, 3, 80, 3), box(.6, 70, 22, 0xffffff, 0, 40, 5)]; L.push(box(30, 4, 30, 0xd8c9a0, 0, 2, 0)); add(L, x, z, 0, 14); },
    fort(x, z, c = 0xd9b27a, s = 1) { const L = [], H = 8 * s, Wd = 16 * s; for (const [a, b, w, d] of [[0, -Wd / 2, Wd, 1.6], [0, Wd / 2, Wd, 1.6], [-Wd / 2, 0, 1.6, Wd], [Wd / 2, 0, 1.6, Wd]]) L.push(box(w, H, d, c, a, H / 2, b));
      for (const [a, b] of [[-Wd / 2, -Wd / 2], [Wd / 2, -Wd / 2], [-Wd / 2, Wd / 2], [Wd / 2, Wd / 2]]) L.push(part(new THREE.CylinderGeometry(1, 1.15, 1, 12), c, a, 6 * s, b, 0, 0, 0, 2.4 * s, 12 * s, 2.4 * s), part(new THREE.CylinderGeometry(1, 1, 1, 12), 0xb88c52, a, 12.4 * s, b, 0, 0, 0, 2.8 * s, .6, 2.8 * s));
      L.push(box(4, 6, 1.8, 0x5a3a1c, 0, 3, Wd / 2 + .1)); add(L, x, z, 0, Wd * .75); },
    mountain(x, z, r, h) { occ.push([x,z]); colliders.push({x:CX+x,z,r:r*.6}); const rot=x*.013+z*.018, cs=Math.cos(rot), sn=Math.sin(rot); const m=ridgeLandform(key==='ain'?'hafeet':key==='rak'?'jais':'hajar',r*2.9,r*2.5,h*.42,(a,b)=>1-sstep(-433,-382,x+a*cs+b*sn));m.position.set(CX+x,-.25,z);m.rotation.y=rot;G.add(m); },
    palace(x, z) { const L = [box(60, 10, 18, 0xe4c98e, 0, 5, 0)]; for (let i = -2; i <= 2; i++) L.push(part(new THREE.SphereGeometry(1, 14, 8, 0, 6.283, 0, 1.571), GOLD, i * 11, 10, 0, 0, 0, 0, 5, 5, 5)); L.push(part(new THREE.SphereGeometry(1, 14, 8, 0, 6.283, 0, 1.571), 0xe4c98e, 0, 10, 0, 0, 0, 0, 9, 11, 9)); add(L, x, z, 0, 30); },
    qasr(x, z) { const L = [box(44, 8, 30, W, 0, 4, 0), box(16, 14, 16, W, 0, 11, 0), part(new THREE.SphereGeometry(1, 16, 10, 0, 6.283, 0, 1.571), 0xd9c27a, 0, 18, 0, 0, 0, 0, 10, 10, 10)]; add(L, x, z, 0, 24); },
    palm(x, z) { occ.push([x, z]); colliders.push({ x: CX + x, z, r: .8 }); landscapePalms.push({ x: CX + x, z, y: 0, h: 6, s: 1.12, lean: 0, rot: x * .137 + z * .197 }); },
    block(x, z, w, h, c) { add([box(w, h, w, c, 0, h / 2, 0), box(w + .6, .5, w + .6, 0xdddddd, 0, h + .25, 0)], x, z, 0, w * .7, matTower); },
    fountain(x, z) { add([part(new THREE.CylinderGeometry(1, 1, 1, 20), 0x6fc3d6, 0, .4, 0, 0, 0, 0, 9, .8, 9), part(new THREE.CylinderGeometry(.3, .5, 1, 8), 0xdddddd, 0, 4, 0, 0, 0, 0, 1, 7, 1)], x, z, 0, 9); },
    frame(x, z) { add([box(5, 60, 6, GOLD, -14, 30, 0), box(5, 60, 6, GOLD, 14, 30, 0), box(36, 6, 7, GOLD, 0, 62, 0), box(34, 1, 6, 0x6fc3d6, 0, 55, 0)], x, z, 0, 18); },
    wheel(x, z, s = 1) { const L = [part(new THREE.TorusGeometry(1, .05, 8, 40), 0xdfe6ea, 0, 30 * s, 0, 0, 0, 0, 28 * s, 28 * s, 28 * s), box(1, 30 * s, 1, 0xbfc7cc, -5 * s, 15 * s, 0, 0, 0, .2), box(1, 30 * s, 1, 0xbfc7cc, 5 * s, 15 * s, 0, 0, 0, -.2)]; for (let i = 0; i < 8; i++) L.push(box(.6, 28 * s, .4, 0xdfe6ea, 0, 30 * s, 0, 0, 0, i * Math.PI / 8)); add(L, x, z, 0, 8); },
    future(x, z) { add([part(new THREE.TorusGeometry(1, .28, 12, 36), 0xe9eef2, 0, 16, 0, 0, 0, 0, 14, 22, 14), box(8, 4, 10, 0x222a30, 0, 2, 0)], x, z, 0, 14); },
    louvre(x, z) { const L = [part(new THREE.SphereGeometry(1, 28, 10, 0, 6.283, 0, 1.2), 0xd8d2c0, 0, 9, 0, 0, 0, 0, 28, 9, 28), box(40, 5, 40, 0xe9e3d3, 0, 2.5, 0)]; add(L, x, z, 0, 22); },
    etihad(x, z) { const L = []; for (let i = 0; i < 5; i++) L.push(box(7, 55 + i * 12 - (i === 4 ? 0 : 0), 7, i % 2 ? 0xbfd6e4 : 0xd6e4ee, (i - 2) * 9, (55 + i * 12) / 2, i * 3, 0, 0, (i - 2) * .018)); add(L, x, z, 0, 28, matTower); },
    arab(x, z) { const L = [box(26, 4, 26, 0xe9dcb8, 0, 2, 0), part(new THREE.ConeGeometry(1, 1, 4), 0xffffff, 0, 36, 0, 0, .785, 0, 10, 64, 18), box(2, 70, 2, 0xd0d0d0, 0, 35, 0)]; add(L, x, z, 0, 14); },
    watch(x, z) { add([part(new THREE.CylinderGeometry(1, 1.3, 1, 10), 0xe0c892, 0, 10, 0, 0, 0, 0, 3.5, 20, 3.5), part(new THREE.ConeGeometry(1, 1, 10), 0xc9a566, 0, 22, 0, 0, 0, 0, 4.5, 4, 4.5)], x, z, 0, 5); },
    dhow(x, z) { add([part(new THREE.BoxGeometry(1, 1, 1), 0x7a4a22, 0, .8, 0, 0, 0, 0, 3, 1.6, 14), box(.3, 9, .3, 0x5a3a1c, 0, 5, 1), box(.2, 6, 7, 0xf4efe0, 0, 6, 4)], x, z, .3, 0); }
  };
  cityRoads(CX, G);
  const SN = cfg.streets || [];
  SN.forEach((nm, i) => {
    const rz = [-40, 40, 120, -120, 200, -200, 280, -280][i % 8], sx = (i % 2 ? -200 : 200) + (i % 3) * 30;
    const c = document.createElement('canvas'); c.width = 512; c.height = 96; const x2 = c.getContext('2d');
    x2.fillStyle = '#0b5fa5'; x2.fillRect(0, 0, 512, 96); x2.strokeStyle = '#ffffff'; x2.lineWidth = 8; x2.strokeRect(6, 6, 500, 84);
    x2.fillStyle = '#ffffff'; x2.font = 'bold 50px sans-serif'; x2.textAlign = 'center'; x2.fillText(nm, 256, 66);
    const sg = new THREE.Group();
    const bd = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.35), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), side: THREE.DoubleSide })); bd.position.y = 4.7; sg.add(bd);
    sg.add(new THREE.Mesh(merge([box(.14, 4.1, .14, 0x878d92, -3.1, 2.05, 0), box(.14, 4.1, .14, 0x878d92, 3.1, 2.05, 0)]), matV));
    sg.position.set(CX + sx, 0, rz + (rz > 0 ? 7.8 : -7.8)); sg.rotation.y = rz > 0 ? Math.PI : 0; G.add(sg);
  });
  cfg.build(P, add);
  if (cfg.lm) for (const l of cfg.lm) { if (l[0]) { P[l[0]](l[1], l[2], l[5]); } occ.push([l[1], l[2]]); labelSprite(l[3], CX + l[1], l[4] + 6, l[2], 26); }
  // filler buildings in blocks (seeded)
  let seed = cfg.cx; const rn = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  occ.push([80, 80]);
  const FL = [[], [], []];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const bx = i * 80, bz = j * 80;
    if (i === 0 && j === 0) continue;
    if (occ.some(o => Math.hypot(o[0] - bx, o[1] - bz) < 30)) continue;
    const fall = clamp(1.25 - Math.hypot(bx, bz) / 520, .3, 1);
    // perimeter lots: buildings line the street edges so roads read as real streets
    const lots = [], seenLot = new Set();
    for (const t of [-23, 0, 23]) lots.push([bx + t, bz - 23], [bx + t, bz + 23], [bx - 23, bz + t], [bx + 23, bz + t]);
    for (const [lx, lz] of lots) {
      const lotKey = lx + ',' + lz; if (seenLot.has(lotKey)) continue; seenLot.add(lotKey); // corner lots shared by row+column
      if (rn() < .15) continue; // a few open lots for variety
      const w = 9 + rn() * 6, d = 8 + rn() * 5, h = (cfg.low ? 5 + rn() * 9 : 9 + rn() * 40) * fall + 3, c = cfg.cols[Math.floor(rn() * cfg.cols.length)];
      const fb = FL[Math.floor(rn() * 3)];
      fb.push(box(w, h, d, c, lx, h / 2, lz));
      fb.push(box(w + .5, 1.1, d + .5, 0x8f8a80, lx, .55, lz)); // stone plinth / ground floor
      fb.push(box(w + .55, .45, d + .55, 0xcfcbc2, lx, h + .22, lz)); // parapet cornice
      if (h > 9) fb.push(box(w * .34, 1.1, d * .3, 0xb9b6ae, lx + (rn() - .5) * w * .4, h + .95, lz + (rn() - .5) * d * .4)); // rooftop plant/AC
      if (h > 16) fb.push(box(w * .2, .8, d * .22, 0xa9a69e, lx - (rn() - .5) * w * .5, h + .8, lz - (rn() - .5) * d * .5));
      PLACE.push({ k: cfg.k, x: lx, z: lz, w: w + 4, d: d + 4, h: h * (1.1 + rn() * .3) + 4 });
      colliders.push({ x: CX + lx, z: lz, hw: (w + 4) / 2, hd: (d + 4) / 2, r: Math.max(w, d) * .62 });
    }
  }
  FL.forEach((bucket, bi) => { for (let q = 0; q < bucket.length; q += 600) { const m = new THREE.Mesh(merge(bucket.slice(q, q + 600)), facadeMats[bi]); m.position.set(CX, 0, 0); m.castShadow = true; m.receiveShadow = true; G.add(m); (FLM[cfg.k] = FLM[cfg.k] || []).push(m); } });
  for (let i = 0; i < 60; i++) P.palm(-370 + rn() * 740, i % 2 ? 372 : -372);
  if (cfg.sea) { const sea = new THREE.Mesh(new THREE.PlaneGeometry(240, 1600).rotateX(-Math.PI/2),waterPaint(2,CX+380,0)); sea.position.set(CX+500,-.3,0); G.add(sea); }
  labelSprite(cfg.title, CX, 40, -330, 30);
  addPalmVisualBatch(landscapePalms, G);
  return G;
}
const CITIES = [
  { k: 'ad', streets: ['شارع الكورنيش','شارع حمدان','شارع خليفة','شارع الشيخ زايد الأول','شارع السلام','طريق المطار'], lm: [['louvre', -80, 0, 'اللوفر أبوظبي', 26], ['etihad', 80, 0, 'أبراج الاتحاد', 80], [null, 0, 0, 'مسجد الشيخ زايد الكبير', 34], [null, -80, -80, 'قصر الحصن', 16]], name: 'أبوظبي', icon: '🕌', cx: 4000, ground: 0xb9b5a8, far: 0xcfc6a8, sea: true, cols: [0xe6e0d2, 0xc9d2d6, 0xd8c9a8, 0xdcd6c8], keep: [[1, 1]], title: 'أبوظبي', build(P) { P.mosque(0, 0, 2.3); P.qasr(-80, -80); P.palace(80, -80); P.tower(90, 60, 60, 0xa9bcc2); P.tower(105, 64, 48, 0xbccdd0); P.fountain(-80, 80); } },
  { k: 'dx', streets: ['شارع الشيخ زايد','شارع الخليج','شارع الوصل','شارع جميرا','شارع الخيل','شارع الشاطئ'], lm: [['frame', -80, 0, 'إطار دبي', 72], ['future', 0, -80, 'متحف المستقبل', 34], ['wheel', 80, 0, 'عين دبي', 50], ['arab', 150, 60, 'برج العرب', 80], [null, 0, 0, 'برج خليفة', 100], [null, 190, -100, 'شراع', 90]], name: 'دبي', icon: '🏙️', cx: 5000, ground: 0xaaa79e, far: 0xcdbf9c, sea: true, cols: [0xa8bcc4, 0xbccdd2, 0x93aab4, 0xc6d2d4, 0xd8d2c2], keep: [[1, 1]], title: 'دبي', build(P) { P.burj(0, 0); P.sail(250 - 60, -100); P.dhow(100, 100); P.dhow(112, 96); P.tower(-80, -80, 70, 0xb4c6cc); P.tower(80, -80, 55, 0xa4b8c0); P.fountain(-80, 80); } },
  { k: 'shj', streets: ['شارع الوحدة','شارع الملك فيصل','شارع الخان','شارع التعاون','شارع الاتحاد','شارع المجاز'], lm: [['wheel', 80, 0, 'عجلة القصباء', 40, .7], ['watch', 0, -80, 'برج المراقبة', 28], [null, 0, 0, 'مسجد الشارقة', 26], [null, -80, -80, 'حصن الشارقة', 16]], name: 'الشارقة', icon: '🕍', cx: 6000, ground: 0xbdb59f, far: 0xd2c29c, sea: true, cols: [0xe4d6b8, 0xd6c096, 0xede4d0, 0xdccfae], low: true, keep: [[1, 1]], title: 'الشارقة', build(P) { P.mosque(0, 0, 1.5); P.fort(-80, -80, 0xe0c892, 1.6); P.fountain(80, -80); P.dhow(105, 100); } },
  { k: 'ajm', streets: ['شارع الشيخ خليفة','شارع الاتحاد','كورنيش عجمان','شارع الشيخ حميد','شارع النخيل','شارع الجرف'], lm: [['watch', 0, -80, 'برج المراقبة', 28], ['fountain', 80, 0, 'نافورة الكورنيش', 12], [null, 0, 0, 'حصن ومتحف عجمان', 22], [null, 100, 60, 'مرسى الدهو', 14]], name: 'عجمان', icon: '⛵', cx: 7000, ground: 0xc4bca6, far: 0xd8c8a2, sea: true, cols: [0xf0e6cf, 0xd7c29a], low: true, keep: [[1, 1]], title: 'عجمان', build(P) { P.fort(0, 0, 0xe0c892, 1.7); P.dhow(100, 60); P.dhow(112, 70); P.mosque(-80, 80, .8); } },
  { k: 'uaq', streets: ['شارع الشيخ راشد','شارع الميدان','كورنيش أم القيوين','شارع الحصن','شارع الخور','شارع السلمة'], lm: [['watch', 0, -80, 'برج الدفاع', 28], [null, 0, 0, 'حصن أم القيوين', 22], [null, 100, -60, 'مرسى الدهو', 14]], name: 'أم القيوين', icon: '🏯', cx: 8000, ground: 0xc9bfa5, far: 0xdac9a0, sea: true, cols: [0xe9dcc0, 0xd3b98a], low: true, keep: [[1, 1]], title: 'أم القيوين', build(P) { P.fort(0, 0, 0xd9b27a, 1.8); P.dhow(100, -60); P.mosque(80, 80, .7); } },
  { k: 'rak', streets: ['شارع الحصن','شارع النخيل','شارع الشيخ محمد بن سالم','كورنيش رأس الخيمة','طريق جبل جيس','شارع الدفان'], lm: [['watch', 0, -80, 'برج دايا', 28], [null, -490, -80, 'جبل جيس', 145], [null, 0, 0, 'قلعة دايا', 22], [null, 105, -80, 'الواجهة البحرية', 14]], name: 'رأس الخيمة', icon: '⛰️', cx: 9000, ground: 0xb7b09a, far: 0xcdbc98, sea: true, cols: [0xe6dcc2, 0xcdbd9a], low: true, keep: [[1, 1]], title: 'رأس الخيمة', build(P) { P.mountain(-490, -80, 90, 130); P.mountain(-440, 120, 70, 90); P.fort(0, 0, 0xd2aa6c, 1.7); P.mosque(80, 80, .8); P.dhow(105, -80); } },
  { k: 'fuj', streets: ['شارع حمد بن عبدالله','كورنيش الفجيرة','شارع الشيخ زايد','شارع الصفاة','شارع البدية','شارع دبا'], lm: [['mosque', -80, 0, 'مسجد البدية', 20, .4], [null, 0, 0, 'قلعة الفجيرة', 22], [null, -440, -120, 'جبال الحجر', 110], [null, 80, -80, 'مسجد الشيخ زايد', 24]], name: 'الفجيرة', icon: '🏖️', cx: 10000, ground: 0xbdb7a2, far: 0xcdbc98, sea: true, cols: [0xeadfc4, 0xd9c29a], low: true, keep: [[1, 1]], title: 'الفجيرة', build(P) { P.mountain(-490, 60, 100, 140, 0x8a7a64); P.mountain(-440, -120, 80, 100, 0x8a7a64); P.fort(0, 0, 0xcfa468, 1.8); P.mosque(80, -80, .9); P.dhow(105, 80); } },
  { k: 'ain', streets: ['شارع خليفة','شارع زايد بن سلطان','شارع الجيمي','شارع المطاوعة','شارع الهيلي','شارع القطارة'], lm: [['qasr', 80, 0, 'قصر المويجعي', 32], [null, 0, 0, 'قلعة الجاهلي', 22], [null, -490, -160, 'جبل حفيت', 200], [null, 80, 160, 'واحة العين', 18]], name: 'العين', icon: '🏰', cx: 11000, ground: 0xb8a97c, far: 0xd2bd8a, sea: false, cols: [0xe2d2a8, 0xd6c096, 0xeadfbc], low: true, keep: [[1, 1]], title: 'العين', build(P) { P.fort(0, 0, 0xd9b27a, 2.1); P.mountain(-490, -160, 110, 180, 0x9c8468); for (let i = 0; i < 42; i++) P.palm(56 + (i % 7) * 10, 134 + Math.floor(i / 7) * 11); P.mosque(-80, 80, .8); } }
];
for (const c of CITIES) cityWorld(c.k, c);

/* ---------------- city life: parked drivable cars, traffic, pedestrians ---------------- */

/* ---------------- street furniture + seated clusters (liveliness pass; palette-neutral props) ---------------- */
function benchAt(L, x, z, ry) { L.push(box(2.2, .12, .6, 0x8a5a2a, x, .48, z, 0, ry, 0), box(.15, .48, .5, 0x6e4520, x - Math.cos(ry) * .9, .24, z + Math.sin(ry) * .9, 0, ry, 0), box(.15, .48, .5, 0x6e4520, x + Math.cos(ry) * .9, .24, z - Math.sin(ry) * .9, 0, ry, 0)); colliders.push({ x, z, r: 1.2 }); }
function planterAt(L, x, z) { L.push(box(1.6, .5, .6, 0x9a6a3a, x, .25, z), sph(.34, 0x4a7a3a, x - .45, .68, z), sph(.4, 0x557f40, x + .1, .72, z), sph(.32, 0x4a7a3a, x + .55, .66, z)); colliders.push({ x, z, r: 1.1 }); }
function lanternAt(L, x, z) { L.push(box(.12, 2.7, .12, 0x2a2a2e, x, 1.35, z), box(.5, .08, .5, 0x2a2a2e, x, 2.72, z), sph(.2, 0xffd98a, x, 2.5, z)); colliders.push({ x, z, r: .5 }); }
function binAt(L, x, z) { L.push(box(.55, .75, .55, 0x3b6e4a, x, .38, z), box(.6, .08, .6, 0x2d5238, x, .78, z)); colliders.push({ x, z, r: .6 }); }
function crateAt(L, x, z, s2) { L.push(box(.7, .7, .7, 0xa97c46, x, .35, z, 0, s2 || 0, 0), box(.74, .1, .74, 0x8a6134, x, .72, z, 0, s2 || 0, 0)); colliders.push({ x, z, r: .7 }); }
function potAt(L, x, z) { L.push(sph(.42, 0xb3653a, x, .34, z, 1, .85, 1), part(new THREE.CylinderGeometry(.16, .2, .18, 8), 0x8a4a28, x, .72, z)); colliders.push({ x, z, r: .6 }); }
function rugAt(L, x, z, w, d, c1, c2) { L.push(box(w, .06, d, c1, x, .05, z), box(w - .5, .07, d - .5, c2, x, .06, z)); }
function seatedFigure(x, z, ry, fem) { const m = matP.clone(); m.color = new THREE.Color(fem ? 0x222228 : 0xfffdf7); const f = new THREE.Mesh(rBody, m); f.scale.set(.95, .62, .95); f.position.set(x, .02, z); f.rotation.y = ry; scene.add(f); }
function cafeCluster(L, x, z) {
  rugAt(L, x, z, 4.2, 3.2, 0x8e1b1b, 0xd9b27a);
  L.push(box(1.3, .3, .8, 0x5a3a1c, x, .22, z), sph(.07, 0xffffff, x - .35, .42, z + .1), sph(.07, 0xffffff, x + .3, .42, z - .15), sph(.07, 0xffffff, x + .05, .42, z + .22));
  L.push(box(.09, 2.5, .09, 0x6e4520, x + 1.6, 1.25, z - 1.1), part(new THREE.ConeGeometry(1.7, .8, 8), 0xd9c7a0, x + 1.6, 2.7, z - 1.1));
  seatedFigure(x - 1.2, z + .9, .8, false); seatedFigure(x + 1.1, z + 1.0, -.7, true); seatedFigure(x + .1, z - 1.2, 3.14, false);
  colliders.push({ x, z, r: 2.4 });
}
function streetFurniture(CX) {
  const L = [];
  const skip = (x, z) => (Math.abs(x - CX) < 30 && Math.abs(z) < 30) || (Math.abs(x - (CX + 80)) < 20 && Math.abs(z - 80) < 15);
  for (const line of [40, 120]) {
    for (let p = -240; p <= 240; p += 80) {
      const side = ((p / 80) % 2 === 0) ? 9.5 : -9.5, x = CX + p, z = line + side;
      if (skip(x, z)) continue;
      lanternAt(L, x, z);
      if (((p / 80) + 8) % 3 === 0) benchAt(L, x + 6, z, 0); else if (((p / 80) + 8) % 3 === 1) planterAt(L, x + 6, z); else binAt(L, x + 6, z);
    }
  }
  for (const p of [-160, 0, 160]) { const x = CX + 40 + p * 0 + 0, z2 = 0; } // noop keep
  const m = new THREE.Mesh(merge(L), matV); m.position.set(0, 0, 0); scene.add(m);
  cafeCluster2(CX);
}
function cafeCluster2(CX) { const L = []; cafeCluster(L, CX + 56, 104); const m = new THREE.Mesh(merge(L), matV); scene.add(m); }

const CLIFE = {};
const CAR_COLS = [0xf2f2ee, 0x2f4f6f, 0x6b1f2a, 0xd9c7a0, 0x222222, 0xb8b8b8, 0x3b6e4a];
function cityLife(cfg) {
  const CX = cfg.cx, L = { traffic: [], peds: [], cx: CX }; streetFurniture(CX);
  const park = [[30, 100], [50, 100], [-30, 98], [-50, 98]];
  park.forEach(([x, z], i) => { const g = make4x4(CAR_COLS[i % CAR_COLS.length], i % 2 ? 'cruiser' : 'classic'); const X = CX + x; g.position.set(X, 0, z); g.rotation.y = Math.PI; scene.add(g); const col = { x: X, z, r: 2.6 }; colliders.push(col); cars.push({ g, col, yaw: Math.PI }); swapCar(g); });
  addHorse(CX + 64, 82, 1); addHorse(CX + 64, 90, 2); addHorse(CX + 70, 98, 3);
  const rd = [-360, -280, -200, -120, -40, 40, 120, 200, 280, 360];
  for (let i = 0; i < 34; i++) {
    const horiz = i % 2 === 0, tcl = [40, 120, -40, 80, -120], line = i % 3 === 1 ? tcl[(i / 3 | 0) % 5] : rd[(i * 3) % 10], dir = (i % 3 === 0) ? -1 : 1, g = make4x4(CAR_COLS[i % CAR_COLS.length], i % 2 ? 'cruiser' : 'classic'); scene.add(g); swapCar(g);
    L.traffic.push({ g, horiz, line, dir, p: -360 + (i * 71) % 720, v: 7 + (i % 4) * 2 });
  }
  const thobe = [0xfffdf7, 0xf1ece0, 0xe9e2d0], abaya = [0x1b1b1b, 0x222228];
  for (let i = 0; i < 40; i++) {
    const fem = i % 3 === 0, m = matP.clone(); m.color = new THREE.Color((fem ? abaya : thobe)[i % 2]); const b = new THREE.Mesh(rBody, m); const g = new THREE.Group(); g.add(b); g.scale.setScalar(.95); scene.add(g);
    const horiz = i % 2 === 0, wcl = [120, 80, 120, 40, 80, 160, 120, 40], line = (i < 8 ? wcl[i] : rd[(i * 3) % 10]) + (i % 2 ? 6.2 : -6.2);
    L.peds.push({ g, cap: b, fem, horiz, line, dir: i % 5 < 2 ? -1 : 1, p: -360 + (i * 53) % 720, v: 1.2 + (i % 3) * .4, ph: i });
  }
  { // majlis plaza: Uncle Salem + rideable camels
    const X = CX + 80, Z = 80, G2 = new THREE.Group(); scene.add(G2);
    const carpet = new THREE.Mesh(merge([box(16, .12, 12, 0x8e1b1b, 0, .08, 0), box(14, .13, 10, 0xd9b27a, 0, .1, 0), box(.6, 5.2, .6, 0x5a3a1c, -7.4, 2.6, -5.4), box(.6, 5.2, .6, 0x5a3a1c, 7.4, 2.6, -5.4), box(.6, 5.2, .6, 0x5a3a1c, -7.4, 2.6, 5.4), box(.6, 5.2, .6, 0x5a3a1c, 7.4, 2.6, 5.4), box(16.5, .3, 12.5, 0xb88a3c, 0, 5.3, 0), box(2.4, .7, 1.2, 0x2a6a4a, -4, .5, -3.6), box(2.4, .7, 1.2, 0x2a6a4a, 0, .5, -3.6), box(2.4, .7, 1.2, 0x2a6a4a, 4, .5, -3.6)]), matV); carpet.position.set(X, 0, Z); G2.add(carpet);
    const m = matP.clone(); m.color = new THREE.Color(0xfffdf7); const sal = new THREE.Mesh(rBody, m); sal.position.set(X + 1, .1, Z + 1); sal.rotation.y = 3.6; sal.scale.setScalar(1.05); G2.add(sal);
    const bd = new THREE.Mesh(new THREE.SphereGeometry(.2, 8, 6), new THREE.MeshLambertMaterial({ color: 0xdddddd })); bd.position.set(X + 1, 1.62, Z + 1.18); bd.scale.set(1, 1.3, .8); G2.add(bd);
    labelSprite('العم سالم ☕', X + 1, 4.2, Z + 1, 9);
    addCamel(X - 14, Z + 22, 'rest', 0); addCamel(X - 9, Z + 24, 'rest', 1); addCamel(X + 14, Z + 20, 'rest', 2);
    L.salem = { x: X + 1, z: Z + 1, key: cfg.k, name: cfg.name };
  }
  CLIFE[cfg.k] = L;
}
function cityLifeUpdate(dt, px, pz) {
  for (const k in CLIFE) {
    const L = CLIFE[k], near = Math.abs(px - L.cx) < 420;
    if (near && L.salem && !(save.salem && save.salem[k]) && Math.hypot(px - L.salem.x, pz - L.salem.z) < 9) { save.salem = save.salem || {}; save.salem[k] = 1; save.pearls += 20; persist(); updateHUD(); sfx.win(); toast('☕ العم سالم قدّم لك قهوة الضيافة +٢٠ 🦪', 3000); say('حيّاك الله في ' + L.salem.name + ' يا ولدي، تفضل اشرب القهوة', .8); }
    for (const t of L.traffic) { t.g.visible = near; if (!near) continue; if (t.stun > 0) { t.stun -= dt; t.g.position.x += t.kvx * dt; t.g.position.z += t.kvz * dt; t.kvx *= .93; t.kvz *= .93; t.g.rotation.y += t.spin * dt; t.spin *= .96; if (t.stun <= 0) { const ln = t.dir > 0 ? 2.4 : -2.4; if (t.horiz) { t.p = clamp(t.g.position.x - L.cx, -365, 365); t.line = clamp(t.g.position.z - ln, -365, 365); } else { t.p = clamp(t.g.position.z, -365, 365); t.line = clamp(t.g.position.x - L.cx - ln, -365, 365); } } continue; } t.p += t.dir * t.v * dt; if (t.p > 370) t.p = -370; if (t.p < -370) t.p = 370; const lane = t.dir > 0 ? 2.4 : -2.4; if (t.horiz) { t.g.position.set(L.cx + t.p, .10, t.line + lane); t.g.rotation.y = t.dir > 0 ? Math.PI / 2 : -Math.PI / 2; } else { t.g.position.set(L.cx + t.line + lane, .10, t.p); t.g.rotation.y = t.dir > 0 ? 0 : Math.PI; } }
    for (const t of L.peds) { t.g.visible = near && !t.dead; if (!near || t.dead) continue; if (t.npc) t.npc.update(dt); if (t.talk) continue; if (t.kn > 0) { t.kn -= dt; t.g.position.x += t.kvx * dt; t.g.position.z += t.kvz * dt; t.kvx *= .9; t.kvz *= .9; t.g.rotation.z = Math.min(1.5, t.g.rotation.z + dt * 6); t.g.position.y = .25; if (t.kn <= 0) { t.g.rotation.z = 0; if (t.horiz) { t.p = clamp(t.g.position.x - L.cx, -365, 365); t.line = t.g.position.z; } else { t.p = clamp(t.g.position.z, -365, 365); t.line = t.g.position.x - L.cx; } } continue; } t.p += t.dir * t.v * dt; if (t.p > 370 || t.p < -370) t.dir *= -1; t.ph += dt * 7; const y = t.npc ? 0 : Math.abs(Math.sin(t.ph)) * .08; if (t.horiz) { t.g.position.set(L.cx + t.p, y, t.line); t.g.rotation.y = t.dir > 0 ? Math.PI / 2 : -Math.PI / 2; } else { t.g.position.set(L.cx + t.line, y, t.p); t.g.rotation.y = t.dir > 0 ? 0 : Math.PI; } }
  }
}
for (const c of CITIES) cityLife(c);

{ /* village prop clusters (liveliness pass): south side between majlis/shop/plot, clear of road z=0 +/-8.5 and car spawn (27.5,-7) */
  const VL = [];
  lanternAt(VL, -24, -8.5); lanternAt(VL, -8, -8.5); lanternAt(VL, 8, -8.5); lanternAt(VL, 20, -9.5);
  benchAt(VL, -28, -9, 0); benchAt(VL, 14, -10, 0);
  planterAt(VL, -16, -9.5); planterAt(VL, 4, -9.5);
  crateAt(VL, 5.5, -12.2, .4); crateAt(VL, 6.4, -12.6, .9); potAt(VL, -5.5, -11.6); potAt(VL, -6.4, -12.0); potAt(VL, 22.5, -11.5);
  lanternAt(VL, -14, 8.5); benchAt(VL, -24, 9, 0); planterAt(VL, 10, 9.5);
  { const L2 = []; cafeCluster(L2, -18, -11); const m2 = new THREE.Mesh(merge(L2), matV); scene.add(m2); }
  const vm = new THREE.Mesh(merge(VL), matV); scene.add(vm);
}


/* animated Mixamo people replace the capsule pedestrians */
loadPeople().then(PP => {
  window.__people = 'ok';
  for (const k in CLIFE) {
    const talkers = [];
    CLIFE[k].peds.forEach((t, i) => {
      if (i >= 14) { t.cap.visible = false; t.dead = true; t.g.visible = false; return; }
      const p = makePerson(PP, t.fem ? 'female' : 'male');
      if (t.cap) t.cap.visible = false;
      t.g.add(p.root); t.npc = p;
      if (i >= 8) talkers.push(t); else p.play('walk', (t.v / 1.4) * .95);
    });
    /* pair up talkers (same gender) chatting near the majlis plaza for street life */
    const spots = [[70, 70], [92, 66], [68, 94]]; let si = 0;
    [talkers.filter(t => !t.fem), talkers.filter(t => t.fem)].forEach((list, gi) => {
      let a = 0;
      if (gi === 0 && list.length >= 2) { // two men seated on the majlis cushions, chatting
        const A = list[0], B = list[1];
        [A, B].forEach((t, q) => { t.talk = true; t.v = 0; t.g.position.set(CLIFE[k].cx + 78 + q * 4, -0.2, 76.4); t.g.rotation.y = 0; t.npc.play('talk', .85 + q * .15); });
        a = 2;
      }
      for (; a + 1 < list.length; a += 2) {
        const s = spots[si++ % spots.length], A = list[a], B = list[a + 1];
        [A, B].forEach((t, q) => { t.talk = true; t.v = 0; t.g.position.set(CLIFE[k].cx + s[0] + q * 1.7, 0, s[1]); t.g.rotation.y = q ? -Math.PI / 2 : Math.PI / 2; t.npc.play('idle', .9 + ((a + q) % 3) * .1); });
      }
    });
    talkers.filter(t => !t.talk).forEach(t => t.npc.play('walk', (t.v / 1.4) * .95));
  }
}).catch(e => { window.__people = 'err ' + (e && e.message || e); console.warn('people failed', e); });

/* ---- real glTF buildings: KayKit City Builder Bits (CC0, Kay Lousberg) ---- */
(async function loadKK() {
  window.__kkP = 'start';
  try {
    const mgr = new THREE.LoadingManager();
    mgr.onError = u => { window.__kkErr = 'mgr error: ' + u; };
    mgr.onProgress = (u, l, t) => { window.__kkL = u + ' ' + l + '/' + t; };
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], loader = new GLTFLoader(mgr), types = [];
    const scenes = await Promise.all(names.map(n => new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('timeout loading ' + n)), 120000);
      loader.load('./kk/building_' + n + '.glb?v=2', g => { clearTimeout(to); window.__kkP = 'loaded ' + n; res(g.scene); }, undefined, e => { clearTimeout(to); rej(e); });
    })));
    for (const o of scenes) {
      let mesh = null; o.traverse(c => { if (c.isMesh && !mesh) mesh = c; });
      if (!mesh) continue; mesh.geometry.computeBoundingBox(); const bb = mesh.geometry.boundingBox; mesh.updateWorldMatrix(true, false);
      types.push({ geo: mesh.geometry, mat: mesh.material, H: bb.max.y - bb.min.y || 2, W: 2 });
    }
    window.__kkN = types.length; if (!types.length) return;
    const verEl = document.getElementById('ver'); if (verEl) verEl.textContent = (verEl.textContent || '').split(' ')[0] + ' · buildings:' + types.length;
    const by = {}; PLACE.forEach((p, i) => { p.t = i % types.length; (by[p.k] = by[p.k] || []).push(p); });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const c of CITIES) {
      const arr = by[c.k]; if (!arr) continue; const G = CITY[c.k];
      for (let t = 0; t < types.length; t++) {
        const list = arr.filter(p => p.t === t); if (!list.length) continue; const T = types[t];
        if (!T.geo.attributes.color) { const n = T.geo.attributes.position.count; T.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3)); } const im = new THREE.InstancedMesh(T.geo, facadeMats[t % facadeMats.length], list.length); im.castShadow = true; im.receiveShadow = true;
        list.forEach((p, i) => { q.setFromAxisAngle(up, (i % 2) * Math.PI); sc.set(p.w / T.W, p.h / T.H, (p.d || p.w) / T.W); ps.set(c.cx + p.x, 0, p.z); m4.compose(ps, q, sc); im.setMatrixAt(i, m4); });
        list.forEach((p, i) => im.setColorAt(i, facadeTints[(i + t) % facadeTints.length])); if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.instanceMatrix.needsUpdate = true; im.frustumCulled = false; G.add(im);
      }
      (FLM[c.k] || []).forEach(m => { m.visible = false; });
    }
    /* KK street props: streetlights, benches, traffic lights, hydrants */
    const props = await Promise.all(['streetlight', 'bench', 'trafficlight_A', 'firehydrant'].map(f => new Promise(res => loader.load('./kk/' + f + '.glb?v=2', g => res(g.scene), undefined, () => res(null)))));
    const PM = props.map(o => {
      if (!o) return null;
      o.updateWorldMatrix(true, true);
      const geos = []; let mat = null;
      o.traverse(cc => { if (cc.isMesh) { mat = mat || cc.material; const g = cc.geometry.clone(); g.applyMatrix4(cc.matrixWorld); geos.push(g); } });
      if (!geos.length || !mat) return null;
      const hasUv = geos.every(g => g.attributes.uv), hasN = geos.every(g => g.attributes.normal);
      const acc = { position: [] }, idx = []; let off = 0;
      if (hasN) acc.normal = []; if (hasUv) acc.uv = [];
      geos.forEach(g => { const n = g.attributes.position.count;
        acc.position.push(...g.attributes.position.array);
        if (hasN) acc.normal.push(...g.attributes.normal.array);
        if (hasUv) acc.uv.push(...g.attributes.uv.array);
        if (g.index) for (let i = 0; i < g.index.array.length; i++) idx.push(g.index.array[i] + off); else for (let i = 0; i < n; i++) idx.push(i + off);
        off += n; });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.position, 3));
      if (hasN) geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normal, 3));
      if (hasUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
      geo.setIndex(idx);
      geo.computeBoundingBox(); let bb = geo.boundingBox, sz = new THREE.Vector3(); bb.getSize(sz);
      if (sz.z > sz.y * 1.25) { geo.rotateX(-Math.PI / 2); geo.computeBoundingBox(); bb = geo.boundingBox; bb.getSize(sz); }
      else if (sz.x > sz.y * 1.25) { geo.rotateZ(Math.PI / 2); geo.computeBoundingBox(); bb = geo.boundingBox; bb.getSize(sz); }
      const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
      geo.translate(-cx, -bb.min.y, -cz);
      geo.computeBoundingBox(); bb = geo.boundingBox;
      return { geo, mat, H: bb.max.y - bb.min.y || 1, W: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) || 1 };
    });
    const rd2 = [-360, -280, -200, -120, -40, 40, 120, 200, 280, 360];
    function putProp(P, spots, targetH) {
      if (!P || !spots.length) return; const s = targetH / P.H;
      const im = new THREE.InstancedMesh(P.geo, P.mat, spots.length); im.frustumCulled = false;
      spots.forEach((sp, i) => { q.setFromAxisAngle(up, sp[2] || 0); sc.set(s, s, s); ps.set(sp[0], 0, sp[1]); m4.compose(ps, q, sc); im.setMatrixAt(i, m4); });
      im.instanceMatrix.needsUpdate = true; scene.add(im);
    }
    for (const c of CITIES) {
      const sl = [], bn = [], tl = [], hy = [];
      const nearX = p => rd2.some(l2 => Math.abs(p - l2) < 12); // keep lamps off crossing roads
      rd2.forEach(ln => { for (let p = -336; p <= 336; p += 48) { if (nearX(p)) continue; const side = (Math.round(p / 48) % 2) ? 7.6 : -7.6; sl.push([c.cx + p, ln + side, Math.PI / 2]); sl.push([c.cx + ln + side, p, 0]); colliders.push({ x: c.cx + p, z: ln + side, r: .4 }, { x: c.cx + ln + side, z: p, r: .4 }); } });
      for (let i = 0; i < 6; i++) bn.push([c.cx + 66 + i * 5, 70, Math.PI], [c.cx + 66 + i * 5, 90, 0]);
      [-40, 40].forEach(a => [-40, 40].forEach(b => { const sa = a > 0 ? 1 : -1, sb = b > 0 ? 1 : -1; tl.push([c.cx + a + sa * 7.8, b + sb * 7.8, sb > 0 ? Math.PI : 0]); tl.push([c.cx + a - sa * 7.8, b - sb * 7.8, sb > 0 ? 0 : Math.PI]); }));
      for (let i = 0; i < 4; i++) hy.push([c.cx - 320 + i * 210, 46.4, 0], [c.cx - 210 + i * 210, -33.6, 0]);
      putProp(PM[0], sl, 4.4); putProp(PM[1], bn, 1.0); putProp(PM[2], tl, 3.6); putProp(PM[3], hy, 0.9);
      const pp2 = []; rd2.forEach(ln => { for (let p = -320; p <= 320; p += 128) { if (nearX(p)) continue; pp2.push([c.cx + p, ln + 7.3], [c.cx + p, ln - 7.3]); colliders.push({ x: c.cx + p, z: ln + 7.3, r: .55 }, { x: c.cx + p, z: ln - 7.3, r: .55 }); } });
      addPalmVisualBatch(pp2.map(([x, z], i) => ({ x, z, y: 0, h: 3.3, s: .58, lean: 0, rot: (i % 7) * .9 })));
    }
  } catch (e) { window.__kkErr = String(e && e.message || e); const verEl = document.getElementById('ver'); console.warn('KK buildings failed', e); }
})();


{
  const ov = document.createElement('div'); ov.className = 'screen hidden'; ov.id = 'emirates';
  ov.innerHTML = '<div class="card" style="text-align:center"><h2>🗺️ اختر الإمارة</h2><div id="emBtns"></div><button class="big" id="emClose" style="font-size:18px;margin-top:12px">إغلاق</button></div>';
  document.body.appendChild(ov);
  const close = () => { ov.classList.add('hidden'); paused = false; };
  for (const e of CITIES.concat([{ name: 'الصحراء', icon: '🏜️', cx: 0 }])) {
    const b = document.createElement('button'); b.className = 'big'; b.style.cssText = 'font-size:20px;display:inline-block;margin:6px;min-width:150px'; b.textContent = e.icon + ' ' + e.name;
    b.addEventListener('click', () => {
      if (drv) { close(); toast('انزل من السيارة أولاً 🚪', 1600); return; }
      const x = e.cx ? e.cx + 40 : 0, z = e.cx ? 120 : 10; player.position.set(x, hgt(x, z) + .3, z); pv.vx = pv.vz = 0; pv.y = 0; pv.grounded = true; yaw = e.cx ? Math.atan2(40, 120) : Math.PI; pitch = pitchS = e.cx ? .34 : .38; camDist = camDistS = e.cx ? 15 : 11; camInit.v = false; camera.position.set(x, 9, z + 12); close(); toast('وصلت إلى ' + e.name + ' ' + e.icon, 2200);
    });
    ov.querySelector('#emBtns').appendChild(b);
  }
  ov.querySelector('#emClose').addEventListener('click', close);
  const open = () => { $('pause').classList.add('hidden'); ov.classList.remove('hidden'); paused = true; clearInput(); };
  const hp = document.createElement('div'); hp.className = 'pill'; hp.textContent = '🗺️'; hp.style.cssText = 'pointer-events:auto;cursor:pointer'; $('menuBtn').parentNode.insertBefore(hp, $('menuBtn'));
  hp.addEventListener('pointerdown', e => { e.stopPropagation(); open(); });
  window.__em = { open, EMIRATES };
}


/* ---------------- intro: plane -> parachute -> pick area -> land ---------------- */
const SKX = -8000, SKW = 900, SKH = 560;
const SKY_AREAS = [
  { k: 'ad', name: 'أبوظبي', px: 250, py: 395 }, { k: 'dx', name: 'دبي', px: 470, py: 262 }, { k: 'shj', name: 'الشارقة', px: 520, py: 232 },
  { k: 'ajm', name: 'عجمان', px: 548, py: 212 }, { k: 'uaq', name: 'أم القيوين', px: 575, py: 192 }, { k: 'rak', name: 'رأس الخيمة', px: 625, py: 150 },
  { k: 'fuj', name: 'الفجيرة', px: 735, py: 235 }, { k: 'ain', name: 'العين', px: 575, py: 440 }, { k: 'des', name: 'الصحراء', px: 330, py: 515 }
];
const skyMapCanvas = (() => {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 640; const g = c.getContext('2d');
  g.fillStyle = '#1fa9c6'; g.fillRect(0, 0, 1024, 640);
  const gr = g.createLinearGradient(0, 0, 0, 640); gr.addColorStop(0, 'rgba(255,255,255,.18)'); gr.addColorStop(1, 'rgba(0,40,80,.25)'); g.fillStyle = gr; g.fillRect(0, 0, 1024, 640);
  const poly = (pts, col) => { g.fillStyle = col; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill(); };
  poly([[0, 470], [60, 420], [130, 395], [200, 380], [260, 360], [330, 330], [380, 300], [430, 270], [470, 245], [520, 220], [575, 185], [610, 140], [640, 120], [690, 160], [720, 200], [760, 215], [790, 270], [780, 330], [740, 400], [690, 470], [640, 560], [600, 640], [0, 640]], '#d9b878');
  poly([[640, 120], [690, 160], [720, 200], [760, 215], [790, 270], [820, 250], [860, 300], [1024, 330], [1024, 640], [700, 640], [740, 520], [790, 380], [780, 270], [760, 215], [720, 200], [690, 160]], '#b9ab8c');
  poly([[560, 130], [640, 100], [660, 130], [640, 170], [610, 200], [580, 190]], '#8a7a62');
  poly([[690, 200], [770, 215], [790, 290], [740, 330], [720, 260]], '#7a6a54');
  g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 3; g.stroke();
  return c;
})();
const skyTex = loadTex('aerial', t => { const g = skyMapCanvas.getContext('2d'); g.drawImage(t.image, 0, 0, 1024, 640); }); skyTex.anisotropy = 4;
const skyMap = new THREE.Mesh(new THREE.PlaneGeometry(SKW, SKH).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: skyTex })); skyMap.position.set(SKX, 0, 0); scene.add(skyMap);
const areaW = a => ({ x: SKX + (a.px / 1024 - .5) * SKW, z: (a.py / 640 - .5) * SKH });
const chute = new THREE.Group();
{
  const chuteN=loadTex('canvasclothn'); chuteN.colorSpace=THREE.NoColorSpace;
  const chuteM=new THREE.MeshStandardMaterial({vertexColors:true,map:loadTex('canvascloth'),normalMap:chuteN,normalScale:new THREE.Vector2(.42,.42),roughness:.93,envMapIntensity:.24,side:THREE.DoubleSide});
  function skin(drop){
    const sx=28,sz=8,pos=[],col=[],uv=[],idx=[],palette=[new THREE.Color(0x9f1f24),new THREE.Color(0xe8e2d4),new THREE.Color(0x1f6842),new THREE.Color(0x3a3834)];
    for(let iz=0;iz<=sz;iz++){const vz=iz/sz*2-1; for(let ix=0;ix<=sx;ix++){const ux=ix/sx*2-1,x=ux*4.2,z=vz*1.55+.18*ux*ux*(vz>0?1:-1),y=3.45+1.05*(1-ux*ux)-.18*vz*vz-drop-.06*Math.cos(vz*Math.PI);pos.push(x,y,z);uv.push(x*.28,z*.72);const c=palette[Math.min(3,Math.floor(ix/(sx+1)*4))];col.push(c.r,c.g,c.b);}}
    for(let iz=0;iz<sz;iz++)for(let ix=0;ix<sx;ix++){const q=iz*(sx+1)+ix;idx.push(q,q+1,q+sx+1,q+1,q+sx+2,q+sx+1);}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
  }
  const top=new THREE.Mesh(skin(0),chuteM), lower=new THREE.Mesh(skin(.22),chuteM); top.castShadow=lower.castShadow=true; chute.add(top,lower);
  const ribs=[]; for(let x=-3.6;x<=3.61;x+=.9){const y=3.42+1.05*(1-(x/4.2)**2); ribs.push(box(.052,.06,3.12,0x5d1a1d,x,y,0));}
  chute.add(new THREE.Mesh(merge(ribs),matV));
  const lineM=new THREE.MeshStandardMaterial({color:0x292823,roughness:.82});
  const strap=(a,b)=>{const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b),D=B.clone().sub(A),m=new THREE.Mesh(new THREE.CylinderGeometry(.018,.018,D.length(),6),lineM);m.position.copy(A).addScaledVector(D,.5);m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),D.normalize());chute.add(m);};
  for(const x of [-3.45,-1.15,1.15,3.45]) for(const z of [-1.28,1.28]) strap([x,3.25+1.05*(1-(x/4.2)**2),z],[x*.12,.68,z*.14]);
  chute.position.y=.3; chute.visible=false; player.add(chute);
}
const planeG = new THREE.Group();
{ const L = [part(new THREE.CylinderGeometry(1, .8, 1, 10), 0xf4f4f4, 0, 0, 0, 0, 0, Math.PI / 2, 2.2, 22, 2.2), box(28, .4, 5, 0xe8e8e8, 0, 0, -1), box(9, .3, 3, 0xe8e8e8, -10, .3, 0), box(.4, 4, 3.5, 0x00732f, -10.5, 2.2, 0), box(5, .1, 1.2, 0xd8332a, 0, .9, 4)]; planeG.add(new THREE.Mesh(merge(L), matV)); planeG.visible = false; scene.add(planeG); }
{ const rp = new THREE.Mesh(merge([box(3.6, .18, 3, 0x9aa2a8, -15.9, -1.3, 0), box(.12, .9, 3, 0x6b7176, -17.6, -.75, 0), box(3.6, .9, .12, 0x6b7176, -15.9, -.75, 1.45), box(3.6, .9, .12, 0x6b7176, -15.9, -.75, -1.45), box(.34, 2.4, 1.9, 0x222831, -14.05, .1, 0)]), matV); planeG.add(rp); }
{ const tr = new THREE.Mesh(merge([box(30, .16, .16, 0xffffff, -20, 1.0, 5.5), box(30, .16, .16, 0xffffff, -20, 1.0, -5.5)]), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .38 })); planeG.add(tr); }
const cloudG = new THREE.Group(); cloudG.visible = false; scene.add(cloudG);
/* Aircraft interior: keep the original aisle, floor, opening and flight logic. */
const cabinG = new THREE.Group(); cabinG.visible = false; planeG.add(cabinG);
{
  const pm=(color,roughness=.73,metalness=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness,envMapIntensity:.55,side:THREE.DoubleSide});
  const shell=new THREE.MeshStandardMaterial({color:0xa2967b,map:canvasCloth,normalMap:canvasClothN,normalScale:new THREE.Vector2(.13,.13),roughness:.65,metalness:.17,envMapIntensity:.5,side:THREE.DoubleSide});
  const trim=pm(0x777462,.59,.3), lip=pm(0xa59c83,.52,.35), rail=pm(0x97958c,.62,.46), darkRail=pm(0x464a47,.62,.36);
  const seat=fabricPaint(0x943934), strap=fabricPaint(0x58342d), floorMat=pm(0x62635c,.68,.26);
  const warm=pm(0xffe8c6,.44); warm.emissive.set(0xffdeac); warm.emissiveIntensity=.9;
  const pane=new THREE.MeshPhysicalMaterial({color:0xcce7ff,roughness:.17,transparent:true,opacity:.12,depthWrite:false,side:THREE.DoubleSide});
  const m=(g,mat,x=0,y=0,z=0)=>{const o=new THREE.Mesh(g,mat);o.position.set(x,y,z);cabinG.add(o);return o;};
  const b=(w,h,d,mat,x,y,z)=>m(new THREE.BoxGeometry(w,h,d),mat,x,y,z);
  const outline=(w,h,r)=>{const s=new THREE.Shape();s.moveTo(-w+r,-h);s.lineTo(w-r,-h);s.quadraticCurveTo(w,-h,w,-h+r);s.lineTo(w,h-r);s.quadraticCurveTo(w,h,w-r,h);s.lineTo(-w+r,h);s.quadraticCurveTo(-w,h,-w,h-r);s.lineTo(-w,-h+r);s.quadraticCurveTo(-w,-h,-w+r,-h);return s;};
  const aperture=(shape,x,y,r)=>{const p=new THREE.Path(), v=outline(x,y,r).getPoints(5).reverse();p.moveTo(v[0].x,v[0].y);for(let i=1;i<v.length;i++)p.lineTo(v[i].x,v[i].y);shape.holes.push(p);};
  m(textileSurface((u,v)=>{const x=-15+26*u,a=v*Math.PI;return[x,.62+1.28*Math.sin(a),2.30*Math.cos(a)];},30,28,20,7),shell);
  const ribG=textileSurface((u,v)=>{const a=v*Math.PI;return[(u-.5)*.105,.62+1.21*Math.sin(a),2.22*Math.cos(a)];},1,24,1,4);
  const wall=outline(1.09,.395,.025); aperture(wall,.40,.27,.085);
  const frame=outline(.447,.315,.099); aperture(frame,.339,.209,.056);
  const wallG=new THREE.ShapeGeometry(wall,6), frameG=new THREE.ShapeGeometry(frame,6), paneG=new THREE.ShapeGeometry(outline(.383,.249,.055),5);
  const rodG=new THREE.CylinderGeometry(.019,.019,1,7), rodZ=new THREE.Vector3(0,1,0);
  const rod=(p,q,mat)=>{const a=new THREE.Vector3(...p), d=new THREE.Vector3(...q).sub(a), o=m(rodG,mat);o.position.copy(a).addScaledVector(d,.5);o.quaternion.setFromUnitVectors(rodZ,d.clone().normalize());o.scale.y=d.length();};
  for(const sg of [-1,1]) {
    m(textileSurface((u,v)=>{const x=-15+26*u;return[x,-.22-1.16*v,sg*(2.31-.22*v*v)];},22,9,20,3),shell);
    for (const q of [[.07,2.27],[-.23,2.27],[-.57,2.25],[-.94,2.19],[1.23,1.94],[1.61,1.38]]) b(25.8,.052,.075,trim,-2,q[0],sg*q[1]);
    for(let j=0;j<12;j++) {
      const x=-13.917+j*2.166;
      m(wallG,shell,x,.23,sg*2.309);
      m(frameG,lip,x,.23,sg*2.25);
      m(paneG,pane,x,.23,sg*2.33);
      rod([x-1.04,-1.389,sg*2.07],[x-1.04,.62,sg*2.23],lip);
      if(sg===1)m(ribG,lip,x-1.04,0,0);
      if(j%2===0) {
        b(.79,.06,.32,darkRail,x,1.69,sg*.75);
        b(.68,.015,.23,warm,x,1.652,sg*.75);
      }
    }
    for(const z of [.59,1.18,1.92]) b(25.75,.041,.079,rail,-2,-1.369,sg*z);
    for(let j=0;j<21;j++) b(.06,.024,.037,darkRail,-14.45+j*1.22,-1.34,sg*.59);
  }
  const floorGeo=new THREE.PlaneGeometry(26,4.28).rotateX(-Math.PI/2), uv=floorGeo.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*25,uv.getY(i)*4.2);
  m(floorGeo,floorMat,-2,-1.396,0);
  for(let j=0;j<15;j++) b(.021,.016,4.15,darkRail,-14.6+j*1.78,-1.383,0);
  const ramp=b(3.2,.09,3.72,floorMat,-16.54,-1.563,0);ramp.rotation.z=.106;
  for(const z of [-1.8,-1.14,-.60,.60,1.14,1.8]) { const r=b(3.18,.029,.038,rail,-16.54,-1.504,z);r.rotation.z=.106; }
  for(const z of [-2.10,2.10]) b(.23,2.93,.23,lip,-14.97,.12,z);
  b(.24,.19,4.15,lip,-14.97,1.64,0);
  const rearLight=new THREE.PointLight(0xffe9cb,2.8,11,1.5); rearLight.position.set(-11.4,1.15,.05); cabinG.add(rearLight);
  const frontLight=new THREE.PointLight(0xffecd4,1.8,11,1.5); frontLight.position.set(1.9,1.11,0); cabinG.add(frontLight);
  const heroFill=new THREE.PointLight(0xffefd7,1.65,6,1.45); heroFill.position.set(-9.8,.44,.77); cabinG.add(heroFill);
  const sc=document.createElement('canvas');sc.width=256;sc.height=80;const sx=sc.getContext('2d');sx.fillStyle='#073f2b';sx.fillRect(0,0,256,80);sx.fillStyle='#dff7e8';sx.font='bold 34px sans-serif';sx.textAlign='center';sx.fillText('EXIT',128,34);sx.font='bold 28px sans-serif';sx.fillText('خروج',128,66);const st=new THREE.CanvasTexture(sc);st.colorSpace=THREE.SRGBColorSpace;
  const exitSign=m(new THREE.PlaneGeometry(1.08,.34),new THREE.MeshBasicMaterial({map:st,side:THREE.DoubleSide}),10.74,1.18,0);exitSign.rotation.y=-Math.PI/2;
  b(.19,3.19,4.39,shell,10.94,.20,0);b(.17,2.32,1,trim,10.83,-.19,0);b(.29,.045,.13,lip,10.63,-.31,.40);
  const padG=textileSurface((u,v)=>[(u-.5)*.69,-.034*Math.sin(u*Math.PI)*Math.sin(v*Math.PI),(v-.5)*.53],8,7,1.2,1);
  const backG=textileSurface((u,v)=>[(u-.5)*.69,(v-.5)*.72,.045*Math.sin(u*Math.PI)*Math.sin(v*Math.PI)],8,8,1.2,1.2);
  for(let j=0;j<20;j++)for(const sg of [-1,1]) {
    const x=-13.94+j*1.22;
    m(padG,seat,x,-.915,sg*1.69);
    m(backG,seat,x,-.555,sg*1.96).rotation.x=sg*.11;
    for(const d of [-.341,.341]) {
      const X=x+d, foot=[X,-1.372,sg*1.90], front=[X,-.925,sg*1.41], back=[X,-.925,sg*1.98];
      rod(front,back,rail);rod(front,foot,darkRail);rod(back,[X,-1.372,sg*1.48],darkRail);rod(back,[X,-.19,sg*2.01],rail);
      b(.026,.65,.019,strap,X,-.545,sg*1.934).rotation.x=sg*.11;
    }
    rod([x-.34,-.18,sg*2.01],[x+.34,-.18,sg*2.01],rail);
  }
  /* Repeated fittings share geometry/material and draw in batches. */
  const boxes=new Map();
  for(const o of [...cabinG.children]) if(o.isMesh&&o.geometry.type==='BoxGeometry') {
    const {width,height,depth}=o.geometry.parameters;
    if(!boxes.has(o.material))boxes.set(o.material,[]);o.updateMatrix();
    boxes.get(o.material).push(o.matrix.clone().scale(new THREE.Vector3(width,height,depth)));cabinG.remove(o);o.geometry.dispose();
  }
  const unit=new THREE.BoxGeometry(1,1,1);
  for(const [mat,ms] of boxes){const o=new THREE.InstancedMesh(unit,mat,ms.length);ms.forEach((mx,i)=>o.setMatrixAt(i,mx));cabinG.add(o);}
  for(const geom of [rodG,padG,backG,ribG,wallG,frameG,paneG]) for(const mat of new Set(cabinG.children.filter(o=>o.geometry===geom).map(o=>o.material))) {
    const items=cabinG.children.filter(o=>o.geometry===geom&&o.material===mat);if(items.length<2)continue;
    const inst=new THREE.InstancedMesh(geom,mat,items.length);
    items.forEach((o,i)=>{o.updateMatrix();inst.setMatrixAt(i,o.matrix);cabinG.remove(o);});cabinG.add(inst);
  }
}
new GLTFLoader().load('./mint/transport.glb?v=71041658596f', o => { const m = o.scene, bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3()), k = 28 / Math.max(sz.x, sz.z), c = bb.getCenter(new THREE.Vector3()); m.scale.setScalar(k); m.position.set(-c.x * k, -c.y * k, -c.z * k);
  /* CC0 four-engine transport (tevy.dev), sand-tan skin baked from its own texture; nose +Z in the model, +X in the game. */
  const props = []; let ramp = null;
  m.traverse(n => { if (/^gear/.test(n.name)) n.visible = false; if (/^propeller_/.test(n.name) && !/_mesh$/.test(n.name)) props.push(n); if (n.name === 'ramp') ramp = n; if (n.isMesh && n.material) { n.castShadow = true; n.material.envMapIntensity = .9; if (n.material.name === 'skin') { n.material.roughness = Math.max(n.material.roughness, .55); } } });
  const w = new THREE.Group(); w.add(m); w.rotation.y = Math.PI / 2; w.position.y = -0.1; planeG.children.forEach(ch => { if (ch !== cabinG) ch.visible = false; }); w.visible = !cabinG.visible; planeG.add(w); planeG.userData.glb = w; planeG.userData.props = props; planeG.userData.ramp = ramp; }, undefined, () => { });

const skyAudio = { n: null, g: null, f: null, o: null, og: null, ps: null };
function skyAudioStart() {
  if (!AC || skyAudio.n) return; try {
    const len = AC.sampleRate * 2, b = AC.createBuffer(1, len, AC.sampleRate), d = b.getChannelData(0); let l = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; l = (l + .06 * w) / 1.06; d[i] = l * 6; }
    const n = AC.createBufferSource(); n.buffer = b; n.loop = true; const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = .6; const g = AC.createGain(); g.gain.value = 0; n.connect(f); f.connect(g); g.connect(master || AC.destination); n.start();
    const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 62; const og = AC.createGain(); og.gain.value = 0; const of = AC.createBiquadFilter(); of.type = 'lowpass'; of.frequency.value = 220; o.connect(of); of.connect(og); og.connect(master || AC.destination); o.start();
    Object.assign(skyAudio, { n, g, f, o, og }); skyPlaneSample();
  } catch (e) {}
}
function skyPlaneSample() {
  if (!AC || !SMP.plane_prop || !skyAudio.og || skyAudio.ps) return; try {
    const s = AC.createBufferSource(); s.buffer = SMP.plane_prop; s.loop = true; s.connect(skyAudio.og); s.start(); skyAudio.ps = s; if (skyAudio.o) skyAudio.o.disconnect();
  } catch (e) {}
}
function skyAudioSet(wind, freq, engine) { if (!skyAudio.g || !AC) return; const t = AC.currentTime, m = muted ? 0 : 1; skyAudio.g.gain.setTargetAtTime(wind * m, t, .25); skyAudio.f.frequency.setTargetAtTime(freq, t, .3); skyAudio.og.gain.setTargetAtTime(engine * m, t, .3); }
function skyAudioStop() {
  if (!skyAudio.g) return;
  skyAudioSet(0,400,0);
  const { n, o, ps, g, og } = skyAudio;
  Object.assign(skyAudio,{n:null,g:null,f:null,o:null,og:null,ps:null});
  setTimeout(() => {
    for(const src of [n,o,ps]) if(src) try { src.stop(); src.disconnect(); } catch(e) {}
    g.disconnect(); og.disconnect();
  },1500);
}
const sky = { on: false, ph: '', vy: 0, pick: null, t: 0 };
const skyUI = document.createElement('div'); skyUI.id = 'skyUI'; skyUI.style.cssText = 'position:fixed;inset:0;z-index:25;pointer-events:none;display:none;font-family:inherit;direction:rtl';
skyUI.innerHTML = '<div id="skyMsg" style="position:absolute;top:calc(150px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);background:rgba(20,40,60,.8);color:#fff;border-radius:16px;padding:8px 16px;font-weight:900;font-size:16px;white-space:nowrap">✈️ جاهز للقفز؟</div><canvas id="skyMini" width="320" height="200" style="position:absolute;left:8px;bottom:8px;width:min(66vw,380px);border-radius:12px;border:3px solid #fff;pointer-events:auto;touch-action:none"></canvas><button id="skyJump" style="position:absolute;top:calc(280px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);pointer-events:auto;border:0;border-radius:30px;font:inherit;font-weight:900;font-size:26px;padding:14px 34px;color:#fff;background:linear-gradient(#35b86b,#1e8f50);box-shadow:0 6px 0 #14653a">🪂 اقفز!</button><div id="skyPick" style="position:absolute;bottom:8px;right:8px;color:#fff;background:rgba(20,40,60,.8);border-radius:12px;padding:6px 10px;font-size:14px;font-weight:900;max-width:44vw;text-align:center">المس منطقة على الخريطة</div>';
document.body.appendChild(skyUI);
const skyMini = skyUI.querySelector('#skyMini'), skyJump = skyUI.querySelector('#skyJump'), skyMsg = skyUI.querySelector('#skyMsg'), skyPickEl = skyUI.querySelector('#skyPick');
function skyDrawMini() {
  const g = skyMini.getContext('2d'), W = 320, H = 200, sx = W / 1024, sy = H / 640; g.drawImage(skyMapCanvas, 0, 0, W, H);
  g.font = 'bold 11px sans-serif'; g.textAlign = 'center';
  for (const a of SKY_AREAS) { const x = a.px * sx, y = a.py * sy, sel = sky.pick === a; g.fillStyle = sel ? '#ffd25a' : '#d8332a'; g.beginPath(); g.arc(x, y, sel ? 6 : 4, 0, 6.283); g.fill(); g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(a.name, x, y - 8); g.fillStyle = '#fff'; g.fillText(a.name, x, y - 8); }
  const px = ((player.position.x - SKX) / SKW + .5) * W, py = (player.position.z / SKH + .5) * H; g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.moveTo(px, py - 7); g.lineTo(px + 5, py + 5); g.lineTo(px - 5, py + 5); g.closePath(); g.fill(); g.stroke();
}
function skyChoose(a) { sky.pick = a; skyPickEl.textContent = '✅ ' + a.name + ' (يمكنك التغيير)'; }
skyMini.addEventListener('pointerdown', e => {
  const r = skyMini.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 1024, y = (e.clientY - r.top) / r.height * 640; let best = null, bd = 1e9;
  for (const a of SKY_AREAS) { const d = Math.hypot(a.px - x, a.py - y); if (d < bd) { bd = d; best = a; } } if (best && bd < 160) skyChoose(best);
});
const skyFade = document.createElement('div'); skyFade.style.cssText = 'position:fixed;inset:0;z-index:24;background:#000;opacity:0;pointer-events:none;transition:opacity .12s'; document.body.appendChild(skyFade);
function skyEndOrbit() {
  if (sky.ph !== 'orbit') return; sky.ct=sky.ot>=6.4 ? 0 : 1.55; sky.ph = 'plane'; cabinG.visible = true; if (planeG.userData.glb) planeG.userData.glb.visible = false; model.visible = true; skyJump.style.display = 'block'; skyFade.style.opacity = 0; skyMsg.textContent = '✈️ أنت في الطائرة فوق الإمارات';
}
addEventListener('pointerdown', e => { if (sky.ph === 'orbit' && sky.ot > .6) skyEndOrbit(); }, true);
function startSkydive() {
  warmScoreForFlight();
  model.rotation.x = 0; model.rotation.z = 0; model.position.set(0,0,0); chute.visible = false;
  sky.on = true; sky.ph = 'orbit'; sky.ot = 0; sky.pick = null; sky.t = 0; sky.vy = 0; skyUI.style.display = 'block'; skyJump.style.display = 'none'; skyMsg.textContent = '✈️ أنت في الطائرة فوق الإمارات'; skyPickEl.textContent = 'المس منطقة على الخريطة';
  if (planeG.userData.ramp) planeG.userData.ramp.rotation.x = 0; skyAudioStart(); skyAudioSet(0, 350, .06); planeG.visible = true; planeG.position.set(SKX - 420, 520, -60); planeG.rotation.set(0, 0, 0); cloudG.visible = true; cloudG.position.x = 0; cabinG.visible = false; sky.cab = { x: -12.5, z: 0 }; if (planeG.userData.glb) planeG.userData.glb.visible = true; player.position.set(planeG.position.x + sky.cab.x, planeG.position.y - 1.4, planeG.position.z); model.visible = false; blob.visible = false; chute.visible = false; pv.vx = pv.vz = 0; pv.y = 0; pv.grounded = true; yaw = 0;
  $('hud').style.display = 'block'; scene.fog.near = 2500; scene.fog.far = 9000;
}
skyJump.addEventListener('click', () => { if (sky.ph === 'plane') { sky.ph = 'fall'; sky.t = 0; sky.vy = 0; skyAudioSet(.35,700,0); if (planeG.userData.glb) planeG.userData.glb.visible = true; if (planeG.userData.ramp) planeG.userData.ramp.rotation.x = -0.55; cabinG.visible = false; player.position.set(planeG.position.x - 17.5, planeG.position.y - 1.3, planeG.position.z); skyJump.style.display = 'none'; try { tone(300, .5, 'sawtooth', .05, -200); } catch (e) {} skyMsg.textContent = '🌍 سقوط حر... اختر المنطقة'; } });
function skyLand(a) {
  const e = a.k === 'des' ? { x: 0, z: 10 } : (() => { const c = CITIES.find(c => c.k === a.k); return { x: c.cx + 40, z: 120 }; })();
  player.position.set(e.x, 150, e.z); sky.ph = 'land'; sky.vy = -10; planeG.visible = false; cloudG.visible = false; skyMsg.textContent = '🪂 الهبوط في ' + a.name; scene.fog.near = e.x > 3000 ? 380 : 90; scene.fog.far = e.x > 3000 ? 1900 : 420; skyPickEl.style.display = 'none'; skyMini.style.display = 'none'; sky.dest = e; sky.area = a;
}
function skyUpdate(dt) {
  sky.t += dt; if (planeG.userData.props) for (const pr of planeG.userData.props) pr.rotation.z -= dt * 40; const pp = player.position; model.rotation.y = pv.face = 0;
  pv.grounded = sky.ph !== 'fall'; try { heroTick(dt); } catch (e) { window.__err = e; }
  if (sky.ph === 'orbit') {
    sky.ot += dt; const T1 = 4.2, T2 = 6.4, T = sky.ot; const planeAdv = 38 * dt;
    planeG.position.x += planeAdv; planeG.position.y = 520 + Math.sin(sky.t * .8) * 2.5; planeG.rotation.z = Math.sin(sky.t * .55) * .04; planeG.rotation.x = Math.sin(sky.t * .4) * .02; if (planeG.position.x > SKX + 420) planeG.position.x = SKX - 420;
    cloudG.position.x -= 30 * dt; if (cloudG.position.x < -480) cloudG.position.x += 960;
    pp.set(planeG.position.x + sky.cab.x, planeG.position.y - 1.4, planeG.position.z + sky.cab.z); pv.vx = pv.vz = 0;
    const e = k => k * k * (3 - 2 * k), c = planeG.position;
    if (T < T1) { const k = e(T / T1), a = Math.PI * .5 + k * Math.PI * .5, r = 46 - 14 * k, h = 9 - 4.5 * k; camera.position.set(c.x + Math.cos(a) * r, c.y + h, c.z + Math.sin(a) * r); camera.lookAt(c.x - 2 + k * -6, c.y + 1.5, c.z); }
    else { const k = e(Math.min(1, (T - T1) / (T2 - T1))); camera.position.set(c.x - 32 + k * 14.5, c.y + 4.5 - k * 4.45, c.z); camera.lookAt(c.x - 18 + k * 8, c.y + .16, c.z); }
    if (camera.fov !== 58) { camera.fov = 58; camera.updateProjectionMatrix(); }
    if (planeG.userData.ramp) planeG.userData.ramp.rotation.x = -0.55 * e(clamp((T - 3.4) / 1.8, 0, 1));
    const fade = T > T2 - .45 ? clamp((T - (T2 - .45)) / .45, 0, 1) : (T < .35 ? 1 - T / .35 : 0); skyFade.style.opacity = fade;
    skyAudioSet(0, 380, .09); skyDrawMini();
    if (T >= T2) skyEndOrbit();
  }
  else if (sky.ph === 'plane') { planeG.position.x += 38 * dt; planeG.position.y = 520 + Math.sin(sky.t * .8) * 2.5; planeG.rotation.z = Math.sin(sky.t * .55) * .04; planeG.rotation.x = Math.sin(sky.t * .4) * .02; if (planeG.position.x > SKX + 420) planeG.position.x = SKX - 420;
    cloudG.position.x -= 30 * dt; if (cloudG.position.x < -480) cloudG.position.x += 960;
    let cx = 0, cz = 0; if (keys.KeyA || keys.ArrowLeft) cx -= 1; if (keys.KeyD || keys.ArrowRight) cx += 1; if (keys.KeyW || keys.ArrowUp) cz -= 1; if (keys.KeyS || keys.ArrowDown) cz += 1; cx += inp.x; cz -= inp.y;
    sky.cab.x = clamp(sky.cab.x + cx * 6 * dt, -16.8, 9.6); sky.cab.z = clamp(sky.cab.z + cz * 4 * dt, -1.8, 1.8);
    pv.vx = cx * 6; pv.vz = cz * 4;
    pp.set(planeG.position.x + sky.cab.x, planeG.position.y - 1.4, planeG.position.z + sky.cab.z);
    model.rotation.y = pv.face = (Math.abs(cx) + Math.abs(cz) > .1) ? Math.atan2(-cz, cx) : Math.PI / 2;
    sky.ct=Math.min(1.55,(sky.ct ?? 1.55)+dt);
    if (sky.ct < 1.55) {
      // Continue along the ramp line, move around the player, then turn to reveal their face.
      const t=sky.ct, smooth=q=>{q=clamp(q,0,1);return q*q*(3-2*q);};
      const q=smooth(t/1.55), turn=smooth((t-.63)/.82), side=Math.sin(Math.PI*q);
      const c=planeG.position, x=lerp(c.x-17.5,pp.x+4.5,q), y=lerp(c.y+.05,pp.y+2.24,q), z=lerp(c.z,pp.z+.23,q)+side*1.13;
      camera.position.set(x,y,z);
      camera.lookAt(x+Math.cos(turn*Math.PI)*8, y+lerp(.11,-1.37,turn),z-Math.sin(turn*Math.PI)*8-.35*turn);
    } else { camera.position.set(pp.x + 4.5, pp.y + 2.24, pp.z + .23); camera.lookAt(pp.x - 3.5, pp.y + .87, pp.z - .12); }
    { const asp = innerWidth / Math.max(1, innerHeight), tf = asp < 1 ? Math.min(92, 58 + (1 / asp - 1) * 34) : 58; if (Math.abs(camera.fov - tf) > .5) { camera.fov = tf; camera.updateProjectionMatrix(); } } skyAudioSet(0, 430, .13); skyDrawMini(); }
  else if (sky.ph === 'fall' || sky.ph === 'chute') { if (camera.fov !== 58) { camera.fov = 58; camera.updateProjectionMatrix(); }
    if (planeG.visible) { planeG.position.x += 95 * dt; planeG.position.y += 7 * dt; planeG.rotation.z += (.3 - planeG.rotation.z) * Math.min(1, dt * 2); if (planeG.position.x > SKX + 720) planeG.visible = false; }
    cloudG.position.x -= 12 * dt; if (cloudG.position.x < -480) cloudG.position.x += 960;
    if (sky.ph === 'fall') { sky.vy = Math.max(-46, sky.vy - 40 * dt); if (sky.t > 3.2) { sky.ph = 'chute'; chute.visible = true; try { tone(90, .15, 'square', .12, -40); tone(1500, .06, 'square', .05); } catch (e) {} skyMsg.textContent = '🪂 المظلة مفتوحة، وجّه نحو المنطقة'; } } else sky.vy += (-14 - sky.vy) * (1 - Math.exp(-dt * 3));
    const sp = sky.ph === 'chute' ? 42 : 22; let ix = inp.x, iy = inp.y; if (keys.KeyA || keys.ArrowLeft) ix -= 1; if (keys.KeyD || keys.ArrowRight) ix += 1; if (keys.KeyW || keys.ArrowUp) iy += 1; if (keys.KeyS || keys.ArrowDown) iy -= 1;
    if (sky.pick && !(Math.abs(ix) + Math.abs(iy) > .1) && sky.ph === 'chute') { const t = areaW(sky.pick), dx = t.x - pp.x, dz = t.z - pp.z, d = Math.hypot(dx, dz) || 1; ix = dx / d * Math.min(1, d / 30); iy = -dz / d * Math.min(1, d / 30); }
    pp.x = clamp(pp.x + ix * sp * dt, SKX - SKW / 2, SKX + SKW / 2); pp.z = clamp(pp.z - iy * sp * dt, -SKH / 2, SKH / 2); pp.y += sky.vy * dt;
    camera.position.set(pp.x, pp.y + 9, pp.z + 17); camera.lookAt(pp.x, pp.y - 8, pp.z - 5); model.rotation.x = sky.ph === 'fall' ? 1.35 : 0; model.position.y = sky.ph === 'fall' ? 0 : -.4;
    if (pp.y < 140 || (sky.ph === 'chute' && sky.pick && Math.hypot(areaW(sky.pick).x - pp.x, areaW(sky.pick).z - pp.z) < 14 && pp.y < 260)) {
      let a = sky.pick; if (!a) { let bd = 1e9; for (const q of SKY_AREAS) { const w = areaW(q), d = Math.hypot(w.x - pp.x, w.z - pp.z); if (d < bd) { bd = d; a = q; } } }
      model.rotation.x = 0; skyLand(a); }
    { const v = Math.abs(sky.vy); skyAudioSet(sky.ph === 'fall' ? .35 + v / 46 * .55 : .16, sky.ph === 'fall' ? 700 + v * 30 : 420, 0); }
    skyDrawMini();
  } else if (sky.ph === 'land') {
    const pp = player.position; sky.vy += (-11 - sky.vy) * (1 - Math.exp(-dt * 3)); pp.y += sky.vy * dt; const gy = hgt(pp.x, pp.z);
    camera.position.set(pp.x, pp.y + 7, pp.z + 15); camera.lookAt(pp.x, pp.y - 3, pp.z - 4); model.position.y = -.4;
    if (pp.y <= gy + .05) { pp.y = gy; chute.visible = false; model.position.y = 0; model.rotation.x = 0; sky.on = false; skyAudioStop(); holdIntroMusic(false); try { tone(120, .12, 'sine', .25, .4); tone(200, .08, 'triangle', .08, .5); } catch (e) {} skyUI.style.display = 'none'; skyPickEl.style.display = ''; skyMini.style.display = ''; pv.y = 0; pv.vy = 0; pv.grounded = true; blob.visible = true; yaw = sky.area && sky.area.k !== 'des' ? 0 : Math.PI; pitch = pitchS = sky.area && sky.area.k !== 'des' ? .3 : .38; camDist = camDistS = sky.area && sky.area.k !== 'des' ? 15 : 12.5; fovS = 58; camera.fov = 58; camera.updateProjectionMatrix(); camera.position.set(pp.x, pp.y + 9, pp.z + 12); camInit.v = false; toast('وصلت إلى ' + sky.area.name + '! 🎉', 2600); persist && persist(); }
  }
}
window.__sky = { sky, startSkydive, skyUpdate, skyLand, skyEndOrbit, SKY_AREAS };

/* ---------------- city missions (inside each emirate world) ---------------- */
if (!save.cm) save.cm = {};
const CMX = {
  ad: ['مسجد الشيخ زايد', 'قصر الوطن'], dx: ['برج خليفة', 'شراع العرب'], shj: ['مسجد الشارقة', 'حصن الشارقة'], ajm: ['حصن عجمان', 'المرسى'],
  uaq: ['حصن أم القيوين', 'الشاطئ'], rak: ['جبل جيس', 'الواجهة البحرية'], fuj: ['مسجد الفجيرة', 'الشاطئ الشرقي'], ain: ['قلعة الجاهلي', 'الواحة']
};
const cmBeam = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 60, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false }));
cmBeam.visible = false; cmBeam.position.y = 30; scene.add(cmBeam);
const cmFlags = []; for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(merge([box(.2, 5, .2, 0xeeeeee, 0, 2.5, 0), box(2.4, .5, .1, 0x00732f, 1.3, 4.7, 0), box(2.4, .5, .1, 0xffffff, 1.3, 4.2, 0), box(2.4, .5, .1, 0x000000, 1.3, 3.7, 0), box(.6, 1.5, .12, 0xff0000, .4, 4.2, 0)]), matV); m.visible = false; scene.add(m); cmFlags.push(m); }
const cmUI = document.createElement('div'); cmUI.style.cssText = 'position:fixed;left:50%;top:calc(92px + env(safe-area-inset-top));transform:translateX(-50%);z-index:45;pointer-events:none;display:none;direction:rtl;font-weight:800;font-size:14px;color:#fff;background:rgba(10,20,30,.62);padding:6px 14px;border-radius:16px;border:1px solid #e8c15a;text-align:center;max-width:86vw';
document.body.appendChild(cmUI);
const cmS = { key: null, step: -1, got: 0, t: 0, cp: 0, taken: [] };
function cmSteps(k, cx, cfg) {
  const nm = CMX[k] || [cfg.name, 'الواجهة'];
  const RDL = [-120, -40, 40, 120], snap = v => RDL.reduce((m, r) => Math.abs(r - v) < Math.abs(m - v) ? r : m, RDL[0]);
  const lms = (cfg.lm || []).filter(l => Math.abs(l[1]) < 150 && Math.abs(l[2]) < 150 && l[3]).map(l => { const dx = Math.abs(l[1] - snap(l[1])), dz = Math.abs(l[2] - snap(l[2])); return { n: l[3], p: dx < dz ? [snap(l[1]), Math.max(-120, Math.min(120, l[2]))] : [Math.max(-120, Math.min(120, l[1])), snap(l[2])] }; }).slice(0, 4);
  const mid = [
    { t: 'اجمع ٥ أعلام الإمارات', pts: [[-100, -100], [100, -100], [100, 100], [-100, 100], [0, -80]], kind: 'collect' },
    { t: 'سباق الشوارع على الأقدام: مرّ بالنقاط خلال ٢.٥ دقيقة', pts: [[-40, -40], [40, -40], [40, 40], [-40, 40], [0, 0]], kind: 'race', lim: 150 },
    { t: 'اركب سيارة من السيارات الواقفة وقدها إلى تقاطع السوق', pts: [[-40, -40]], kind: 'goto', car: true },
    { t: 'خذ الطرد من السوق ووصّله إلى ' + nm[1], pts: [[-100, 40], [100, -40]], kind: 'goto' },
    { t: 'جولة سياحية: زر ' + lms.map(l => l.n).join(' ثم '), pts: lms.map(l => l.p), kind: 'goto' },
    { t: 'سباق السيارات: مرّ بالنقاط بسيارتك خلال ٢.٥ دقيقة', pts: [[-100, -40], [100, -40], [100, 40], [-100, 40]], kind: 'race', lim: 150, car: true },
    { t: 'قابل العم سالم في المجلس واشرب قهوة الضيافة', pts: [[80, 96]], kind: 'goto' },
    { t: 'قف أمام ' + nm[0] + ' والتقط صورة تذكارية', pts: [[0, 38]], kind: 'goto' }
  ];
  let h = 0; for (const ch of k) h += ch.charCodeAt(0); const r = h % mid.length; const order = mid.slice(r).concat(mid.slice(0, r)).filter(m => m.kind !== 'goto' || m.pts.length);
  return order.concat([{ t: 'اذهب إلى ' + (cfg.sea ? 'الواجهة البحرية' : 'الواحة') + ' ونل وسام ' + cfg.name, pts: [[cfg.sea ? 330 : 200, 40]], kind: 'goto' }]);
}
function cmCfg(px) { for (const c of CITIES) if (Math.abs(px - c.cx) < 420) return c; return null; }
function cmClear() { cmBeam.visible = false; for (const f of cmFlags) f.visible = false; cmUI.style.display = 'none'; cmS.key = null; cmS.step = -1; }
function cmPlace() { const r = $('radio'); const rv = r && r.style.display !== 'none'; cmUI.style.top = rv ? (Math.round(r.getBoundingClientRect().bottom) + 8) + 'px' : 'calc(92px + env(safe-area-inset-top))'; }
function cityMissionUpdate(dt, px, pz) {
  if (!playing || paused || sky.on) return;
  const cfg = px > 3000 ? cmCfg(px) : null;
  if (!cfg) { if (cmS.key) cmClear(); return; }
  const k = cfg.k, st = cmSteps(k, cfg.cx, cfg), done = save.cm[k] || 0;
  if (done >= st.length) { if (cmS.key !== k) { cmClear(); cmS.key = k; } cmBeam.visible = false; cmUI.style.display = 'block'; cmPlace(); cmUI.textContent = '🏅 أكملت مهمات ' + cfg.name; return; }
  if (cmS.key !== k || cmS.step !== done) {
    cmS.key = k; cmS.step = done; cmS.got = 0; cmS.t = 0; cmS.cp = 0; cmS.taken = [];
    banner('مهمة في ' + cfg.name + ' ' + nf(done + 1) + '/' + nf(st.length), st[done].t); say(st[done].t, .9);
    for (const f of cmFlags) f.visible = false;
    if (st[done].kind === 'collect') st[done].pts.forEach((p, i) => { cmFlags[i].position.set(cfg.cx + p[0], 0, p[1]); cmFlags[i].visible = true; });
  }
  const m = st[done]; let msg = m.t, tgt = null, hit = 0;
  if (m.kind === 'goto') { const i = Math.min(m.pts.length - 1, cmS.cp); tgt = m.pts[i]; if (m.pts.length > 1) msg += ' (' + nf(cmS.cp + 1) + '/' + nf(m.pts.length) + ')'; if (Math.hypot(px - cfg.cx - tgt[0], pz - tgt[1]) < 7 && (!m.car || drv)) { cmS.cp++; if (cmS.cp >= m.pts.length) hit = 1; else sfx.win && 0; } }
  else if (m.kind === 'collect') {
    msg += ' (' + nf(cmS.got) + '/٥)'; let best = 1e9;
    m.pts.forEach((p, i) => { if (cmS.taken[i]) return; const d = Math.hypot(px - cfg.cx - p[0], pz - p[1]); if (d < best) { best = d; tgt = p; } if (d < 6) { cmS.taken[i] = 1; cmFlags[i].visible = false; cmS.got++; toast('🇦🇪 ' + nf(cmS.got) + '/٥', 900); burst(px, 2, pz, [0x00873c, 0xffffff, 0xce1126], 14, 4); } });
    if (cmS.got >= m.pts.length) hit = 1;
  } else if (m.kind === 'race') {
    cmS.t += dt; const left = Math.max(0, m.lim - cmS.t); tgt = m.pts[cmS.cp]; msg += ' ⏱ ' + nf(left) + ' (' + nf(cmS.cp) + '/' + nf(m.pts.length) + ')';
    if (Math.hypot(px - cfg.cx - tgt[0], pz - tgt[1]) < (m.car ? 18 : 14) && (!m.car || drv)) { cmS.cp++; sfx.win(); if (cmS.cp >= m.pts.length) hit = 1; }
    if (left <= 0) { cmS.t = 0; toast('انتهى الوقت، نعطيك وقت إضافي، كمّل من نقطتك ⏱', 2200); }
  }
  if (tgt) { cmBeam.visible = true; cmBeam.position.set(cfg.cx + tgt[0], 30, tgt[1]); }
  if (tgt) { const tx = cfg.cx + tgt[0], tz = tgt[1]; let r = Math.atan2(tx - px, -(tz - pz)) + yaw; while (r > Math.PI) r -= 6.283; while (r < -Math.PI) r += 6.283; $('arrow').style.display = ''; $('arrow').style.transform = `rotate(${r - Math.PI / 2}rad)`; $('dist').textContent = '🎯 ' + nf(Math.hypot(tx - px, tz - pz)) + ' م'; $('arrowWrap').style.display = 'block'; }
  cmUI.style.display = 'block'; cmPlace(); cmUI.textContent = '🎯 ' + msg;
  if (hit) { save.cm[k] = done + 1; const r = done + 1 >= st.length ? 150 : 40; save.pearls += r; persist(); updateHUD(); sfx.win(); burst(px, player.position.y + 2, pz, [0xffd25a, 0xffffff, 0x00873c], 26, 5); toast('✅ أنجزت المهمة +' + nf(r) + ' 🦪', 2200); if (done + 1 >= st.length) banner('🏅 وسام ' + cfg.name, 'أكملت كل مهمات الإمارة', 5000); cmS.step = -1; }
}


/* ---------------- photography: viewfinder, landmark souvenirs per emirate ---------------- */
const photoBtn = document.createElement('button'); photoBtn.className = 'btn'; photoBtn.id = 'photoBtn'; photoBtn.textContent = '📸'; $('hud').appendChild(photoBtn);
const photoFlash = document.createElement('div'); photoFlash.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:60;transition:opacity .35s'; document.body.appendChild(photoFlash);
const photoCard = document.createElement('div'); photoCard.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:70;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:inherit;direction:rtl'; document.body.appendChild(photoCard);
function photoLandmarks(px) {
  const c = CITIES.find(k => Math.abs(px - k.cx) < 420);
  if (c) return { key: c.k, name: c.name, list: (c.lm || []).map(l => ({ n: l[3], x: c.cx + l[1], z: l[2], y: Math.max(4, (l[4] || 20) * .5) })) };
  return { key: 'des', name: 'الصحراء', list: [{ n: 'الواحة', x: OA.x, z: OA.z, y: 3 }, { n: 'قلعة الحصن', x: FORT.x, z: FORT.z, y: 5 }, { n: 'صخرة الصقر الذهبي', x: GOLD.x, z: GOLD.z, y: 4 }] };
}
function takePhoto() {
  if (typeof sky !== 'undefined' && sky.on) return;
  const px = player.position.x, area = photoLandmarks(px), v = new THREE.Vector3();
  let hit = null, hd = 1e9;
  camera.updateMatrixWorld(true);
  const fw = camera.getWorldDirection(new THREE.Vector3()); fw.y = 0; fw.normalize();
  for (const l of area.list) { const dx = l.x - camera.position.x, dz = l.z - camera.position.z, d = Math.hypot(dx, dz); if (d > 260 || d < 3) continue; const ang = Math.acos(clamp((dx * fw.x + dz * fw.z) / d, -1, 1)); if (ang < .95 && d < hd) { hd = d; hit = l; } }
  photoFlash.style.transition = 'none'; photoFlash.style.opacity = '.9'; requestAnimationFrame(() => { photoFlash.style.transition = 'opacity .45s'; photoFlash.style.opacity = '0'; });
  try { tone(1800, .03, 'square', .12, 1, 0); tone(900, .05, 'square', .12, 1, .06); } catch (e) {}
  const q0 = camera.quaternion.clone(); if (hit) { camera.lookAt(hit.x, hit.y * 1.15, hit.z); camera.updateMatrixWorld(true); }
  composer.render();
  let url = '';
  try { url = canvas.toDataURL('image/jpeg', .88); } catch (e) {}
  camera.quaternion.copy(q0); camera.updateMatrixWorld(true);
  const img = new Image();
  img.onload = () => {
    const W = 720, pad = 28, H = Math.round(W * img.height / img.width), c = document.createElement('canvas'); c.width = W + pad * 2; c.height = H + pad * 2 + 120; const g = c.getContext('2d');
    g.fillStyle = '#fbf7ee'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, pad, pad, W, H);
    g.fillStyle = '#7a5a2a'; g.textAlign = 'center'; g.font = 'bold 40px sans-serif';
    g.fillText('ذكرى من ' + area.name + (hit ? ' · ' + hit.n : ''), c.width / 2, H + pad + 58);
    g.font = '28px sans-serif'; g.fillStyle = '#9a8a6a'; g.fillText('درب الإمارات 🇦🇪 · ' + (d => '\u202A' + d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear() + '\u202C')(new Date()), c.width / 2, H + pad + 100);
    const out = c.toDataURL('image/jpeg', .9);
    photoCard.innerHTML = ''; photoCard.style.display = 'flex';
    const im = document.createElement('img'); im.src = out; im.style.cssText = 'max-width:86vw;max-height:62vh;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.5);transform:rotate(-1.5deg)'; photoCard.appendChild(im);
    const msg = document.createElement('div'); msg.style.cssText = 'color:#fff;font-weight:900;font-size:18px;text-align:center'; photoCard.appendChild(msg);
    save.photos = save.photos || {}; const key = area.key + ':' + (hit ? hit.n : '-');
    if (hit && !save.photos[key]) { save.photos[key] = 1; save.pearls += 25; persist(); updateHUD(); sfx.win(); msg.textContent = 'صورة جديدة! ' + hit.n + ' +٢٥ 🦪'; const got = area.list.filter(l => save.photos[area.key + ':' + l.n]).length; if (got === area.list.length) { save.pearls += 50; persist(); updateHUD(); msg.textContent += ' · ألبوم ' + area.name + ' مكتمل +٥٠ 🦪'; } }
    else msg.textContent = hit ? 'صورة حلوة! (' + hit.n + ')' : 'صوّر معلماً (' + area.list.map(l => l.n).join('، ') + ') لتكسب لآلئ';
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:12px'; photoCard.appendChild(row);
    const a = document.createElement('a'); a.textContent = '⬇️ حفظ الصورة'; a.href = out; a.download = 'darb-al-emarat.jpg'; a.style.cssText = 'background:#35b86b;color:#fff;padding:12px 20px;border-radius:24px;font-weight:900;text-decoration:none;font-size:17px'; row.appendChild(a);
    const x = document.createElement('button'); x.textContent = 'إغلاق'; x.style.cssText = 'background:#e0533b;color:#fff;padding:12px 24px;border-radius:24px;font-weight:900;border:0;font-size:17px;font-family:inherit'; x.onclick = () => { photoCard.style.display = 'none'; }; row.appendChild(x);
    window.__lastPhoto = { area: area.key, hit: hit && hit.n, w: c.width, h: c.height };
  };
  img.src = url;
}
photoBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); takePhoto(); });
photoCard.addEventListener('pointerdown', e => e.stopPropagation());

// ===== Falcon hunting (all emirates) =====
const huntBtn = document.createElement('button'); huntBtn.className = 'btn'; huntBtn.id = 'huntBtn'; huntBtn.textContent = '🦅'; $('hud').appendChild(huntBtn);
let HUNT = null;
function huntStart() {
  if (HUNT || (typeof sky !== 'undefined' && sky.on) || (typeof drv !== 'undefined' && drv)) { if (!HUNT) toast('انزل من السيارة للصيد 🦅'); return; }
  const fw = camera.getWorldDirection(new THREE.Vector3()); fw.y = 0; fw.normalize();
  const p = player.position, d = 28 + Math.random() * 12, side = (Math.random() - .5) * 14;
  const pr = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0xc9a77a, roughness: 1 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(.45, 10, 8), m); body.scale.set(1, .9, 1.4); body.position.y = .55;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(.09, .13, .6, 6), m); neck.position.set(0, 1, .45);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.14, 8, 6), m); head.position.set(0, 1.32, .5);
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, .5, 4), new THREE.MeshStandardMaterial({ color: 0x8a6a40 })); legs.position.y = .25;
  pr.add(body, neck, head, legs);
  pr.position.set(p.x + fw.x * d - fw.z * side, p.y, p.z + fw.z * d + fw.x * side); pr.rotation.y = Math.atan2(fw.x, fw.z);
  scene.add(pr);
  const f = makeFalcon(false); f.scale.setScalar(1.3); f.position.set(p.x, p.y + 3.2, p.z); scene.add(f);
  HUNT = { pr, f, t: 0, dir: fw.clone(), hit: false, key: 0 };
  sfx.win && tone(900, .25, 'sawtooth', .08, 600);
  toast('🦅 الصقر انطلق!', 1500);
}
function huntTick(dt) {
  const H = HUNT; if (!H) return; H.t += dt;
  const pp = H.pr.position, fp = H.f.position;
  pp.x += H.dir.x * 3 * dt; pp.z += H.dir.z * 3 * dt;
  const tx = pp.x, ty = pp.y + .9, tz = pp.z, dx = tx - fp.x, dy = ty - fp.y, dz = tz - fp.z, dist = Math.hypot(dx, dy, dz);
  const sp = (H.t < .6 ? 12 : 34) * dt;
  if (dist < 1.2 && !H.hit) {
    H.hit = true; H.t = 0; burst(pp.x, pp.y + .8, pp.z, 0xf5e6c8, 18, 5); tone(200, .2, 'square', .12, -120); tone(440, .3, 'triangle', .1, 200, .12);
    scene.remove(H.pr);
    save.hunts = (save.hunts || 0) + 1; let r = hasPerk('perk_trainer') ? 30 : 15; if (save.hunts % 5 === 0) r += 50;
    save.pearls += r; persist(); updateHUD(); toast('صيد موفق! 🦅 +' + r + ' 🦪  (' + save.hunts + ')', 2200);
  }
  if (!H.hit) { fp.x += dx / dist * sp; fp.y += dy / dist * sp; fp.z += dz / dist * sp; H.f.rotation.y = Math.atan2(dx, dz); }
  else { fp.y += 6 * dt; fp.x += H.dir.x * 8 * dt; fp.z += H.dir.z * 8 * dt; if (H.t > 1.6) { scene.remove(H.f); HUNT = null; return; } }
  const u = H.f.userData, w = Math.sin(performance.now() * .03) * .6; u.wL.rotation.z = w; u.wR.rotation.z = -w;
  if (!H.hit && H.t > 9) { scene.remove(H.pr); scene.remove(H.f); HUNT = null; toast('الحبارى هربت، حاول مرة ثانية'); }
}
(function huntLoop() { let last = performance.now(); (function f(t) { const dt = Math.min(.1, (t - last) / 1000); last = t; try { huntTick(dt); } catch (e) { HUNT = null; } requestAnimationFrame(f); })(last); })();
huntBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); huntStart(); });

// ===== Archery range (all emirates) =====
const shootBtn = document.createElement('button'); shootBtn.className = 'btn'; shootBtn.id = 'shootBtn'; shootBtn.textContent = '🏹'; $('hud').appendChild(shootBtn);
let ARC = null, ARW = [];
function arcSpawn() {
  const fw = camera.getWorldDirection(new THREE.Vector3()); fw.y = 0; fw.normalize();
  const p = player.position, ts = [];
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * .32, c = Math.cos(a), s = Math.sin(a), dx = fw.x * c - fw.z * s, dz = fw.x * s + fw.z * c, d = 16 + (i % 2) * 6;
    const g = new THREE.Group();
    [[1.1, 0xffffff], [.85, 0xd62828], [.55, 0xffffff], [.28, 0xd62828]].forEach(([r, col], k) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .12, 20), new THREE.MeshBasicMaterial({ color: col })); m.rotation.x = Math.PI / 2; m.position.z = k * .02; g.add(m); });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 2, 6), new THREE.MeshStandardMaterial({ color: 0x6b4a2a })); post.position.y = -1.2; g.add(post);
    g.position.set(p.x + dx * d, p.y + 2.4 + (i % 2) * .5, p.z + dz * d); g.rotation.y = Math.atan2(-dx, -dz) + Math.PI; scene.add(g);
    ts.push({ g, on: true });
  }
  ARC = { ts, hits: 0, shots: 0 }; toast('🎯 ميدان الرماية: أصب ٥ أهداف بزر 🏹', 2200);
}
function arcFire() {
  if (typeof sky !== 'undefined' && sky.on) return;
  if (!ARC) { arcSpawn(); return; }
  const o = camera.position.clone(), dir = camera.getWorldDirection(new THREE.Vector3());
  ARC.shots++; tone(300, .12, 'triangle', .12, -150); tone(900, .08, 'sine', .05, 300, .05);
  const ar = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 1.4, 5), new THREE.MeshBasicMaterial({ color: 0xffe9a0 }));
  ar.position.copy(o).addScaledVector(dir, 2); ar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); scene.add(ar); ARW.push({ m: ar, dir, t: 0 });
  let best = null, bd = 1e9;
  for (const t of ARC.ts) { if (!t.on) continue; const v = t.g.position.clone().sub(o), al = v.dot(dir); if (al < 2 || al > 90) continue; const off = v.addScaledVector(dir, -al).length(); if (off < 1.3 && al < bd) { bd = al; best = t; } }
  if (best) {
    best.on = false; setTimeout(() => scene.remove(best.g), 150); burst(best.g.position.x, best.g.position.y, best.g.position.z, 0xff5050, 14, 5); tone(660, .15, 'square', .1, 200, .1);
    ARC.hits++; if (ARC.hits >= 5) { const r = 30; save.pearls += r; save.ranges = (save.ranges || 0) + 1; persist(); updateHUD(); toast('أحسنت! ٥/٥ أهداف 🎯 +' + r + ' 🦪 (' + ARC.shots + ' سهم)', 2500); ARC = null; } else toast('🎯 إصابة ' + ARC.hits + '/٥', 900);
  } else toast('أخطأت! صوّب نحو الهدف', 700);
}
(function arcLoop() { let last = performance.now(); (function f(t) { const dt = Math.min(.1, (t - last) / 1000); last = t; for (let i = ARW.length - 1; i >= 0; i--) { const a = ARW[i]; a.t += dt; a.m.position.addScaledVector(a.dir, 80 * dt); if (a.t > .5) { scene.remove(a.m); ARW.splice(i, 1); } } requestAnimationFrame(f); })(last); })();
shootBtn.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); arcFire(); });

/* ===== Player account, server sync, analytics, ads ===== */
const API = 'https://darb-api.ashraf-ismailco.workers.dev';
const ACK = 'darb_acct_v1';
const acct = { ok: false, token: null, name: '', phone: '', session: null, offline: false, t0: Date.now(), q: [], lastPearls: save.pearls, dirty: false, ad: null, adShown: 0, lastReason: '', lastReasonT: 0, area: '' };
function reasonOf(txt) {
  const t = txt || '';
  const R = [[/صيد|الصقر انطلق|Hunt/i, 'hunting'], [/صورة|ذكرى|photo/i, 'photography'], [/الرماية|أهداف|Archery|targets/i, 'archery'], [/الباركور|Parkour/i, 'parkour'], [/الكثبان|التحدي|Dune Dash|challenge/i, 'dune dash'], [/سباق|فزت|race/i, 'races'], [/سمكة|هامور|ذهبية|بحرية|fish|grouper/i, 'fishing'], [/تمر|dates/i, 'dates'], [/قهوة|لؤلؤات|coffee/i, 'majlis coffee'], [/مهمة|أنجزت|mission|medal|وسام/i, 'missions'], [/المرحلة|المراحل|stage/i, 'stages'], [/الصقر|falcon/i, 'falcon'], [/ركوب|هجين|horse|camel/i, 'riding']];
  for (const [re, n] of R) if (re.test(t)) return n;
  return 'pearl pickup';
}
acct.act = k => { if (acct.ok || acct.token) acct.q.push({ t: 'act', k, ts: Date.now() }); };
acct.spend = (a, item) => { acct.q.push({ t: 'spend', a, r: item, ts: Date.now() }); acct.lastPearls -= a; };
function acctDiff() {
  const d = save.pearls - acct.lastPearls; acct.lastPearls = save.pearls;
  if (d > 0) acct.q.push({ t: 'earn', a: d, r: Date.now() - acct.lastReasonT < 4000 ? reasonOf(acct.lastReason) : 'pearl pickup', ts: Date.now() });
  else if (d < 0) acct.q.push({ t: 'spend', a: -d, r: 'other', ts: Date.now() });
}
const _persist = persist;
persist = function () { _persist(); if (acct.token) { acctDiff(); acct.dirty = true; } };
const _toast = toast;
toast = function (m, ms) { acct.lastReason = String(m); acct.lastReasonT = Date.now(); return _toast(m, ms); };
async function api(path, body) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 12000); const r = await fetch(API + path, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); clearTimeout(to);
  const j = await r.json().catch(() => ({})); j._status = r.status; return j;
}
// anonymous visit counter (one ping per page load, a random id kept in this browser)
setTimeout(() => { try { if (navigator.webdriver) return; let v = localStorage.getItem('darb_vid'); if (!v) { v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => (x % 36).toString(36)).join(''); localStorage.setItem('darb_vid', v); } fetch(API + '/api/visit', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vid: v, token: acct.token || '' }) }).catch(() => {}); } catch (e) {} }, 4000);
async function acctSync(force) {
  if (!acct.token) return;
  if (!force && !acct.dirty && !acct.q.length && document.hidden) return;
  const ev = acct.q.splice(0, 100);
  try {
    const j = await api('/api/sync', { token: acct.token, save, events: ev, session: acct.session, secs: Math.round((Date.now() - acct.t0) / 1000) });
    if (j.ok) { acct.dirty = false; acct.offline = false; if (j.ad !== undefined) setAd(j.ad); } else if (j._status === 401) { acct.token = null; await acctSilent(); } else acct.q.unshift(...ev);
  } catch (e) { acct.q.unshift(...ev); acct.offline = true; }
}
function ageAreas() {
  const px = player.position.x; let k = 'desert';
  if (px > 3000) { const c = CITIES.find(c => Math.abs(px - c.cx) < 420); k = c ? c.k : 'city'; }
  if (k !== acct.area) { acct.area = k; acct.act('area:' + k); }
}
setInterval(() => { if (playing && !paused) ageAreas(); acctSync(false); }, 20000);
document.addEventListener('visibilitychange', () => { if (document.hidden) acctSync(true); });
window.addEventListener('pagehide', () => { if (acct.token) { acctDiff(); try { navigator.sendBeacon(API + '/api/sync', new Blob([JSON.stringify({ token: acct.token, save, events: acct.q.splice(0, 100), session: acct.session, secs: Math.round((Date.now() - acct.t0) / 1000) })], { type: 'text/plain' })); } catch (e) { } } });
function adopt(j, creds) {
  acct.token = j.token; acct.session = j.session; acct.ok = true; acct.name = j.name || creds.name; acct.phone = creds.phone; acct.t0 = Date.now();
  if (j.save && typeof j.save === 'object') { const keep = Object.keys(save); for (const k of keep) delete save[k]; Object.assign(save, defSave(), j.save); try { _persist(); } catch (e) { } }
  acct.lastPearls = save.pearls; acct.dirty = !j.save; if (typeof updateHUD === 'function') try { updateHUD(); } catch (e) { }
  try { localStorage.setItem(ACK, JSON.stringify({ name: acct.name, phone: creds.phone })); } catch (e) { }
  setAd(j.ad); acct.act('session_start'); renderAcct();
}
async function acctLogin(name, phone) {
  const lang = window.LANG === 'en' ? 'en' : 'ar';
  const j = await api('/api/login', { name, phone, consent: true, lang });
  if (j.token) { adopt(j, { name, phone }); acctSync(true); }
  return j;
}
async function acctSilent() {
  let c = null; try { c = JSON.parse(localStorage.getItem(ACK)); } catch (e) { }
  if (!c) { renderAcct(); return; }
  try { const j = await Promise.race([api('/api/login', { name: c.name, phone: c.phone, consent: true, lang: window.LANG === 'en' ? 'en' : 'ar' }), new Promise((_, r) => setTimeout(r, 8000))]); if (j.token) adopt(j, c); else if (j._status === 403 || j._status === 400) { localStorage.removeItem(ACK); renderAcct(); } } catch (e) { acct.offline = true; acct.name = c.name; acct.ok = true; renderAcct(); }
}
function renderAcct() {
  const f = $('acForm'), w = $('acWho'); if (!f) return;
  f.style.display = acct.ok ? 'none' : 'block'; w.style.display = acct.ok ? 'block' : 'none';
  if (acct.ok) $('acNm').textContent = acct.name;
}
$('acOut').addEventListener('click', () => { try { localStorage.removeItem(ACK); } catch (e) { } acctSync(true).finally(() => location.reload()); });
$('acPrivBtn').addEventListener('click', () => { const p = $('acPriv'); p.style.display = p.style.display === 'block' ? 'none' : 'block'; });
async function playClick() {
  if (acct.ok) { begin(); return; }
  const err = $('acErr'); err.textContent = '';
  const name = $('acName').value.trim(), phone = $('acPhone').value.trim();
  const needForm = msg => { err.textContent = msg; if (window.__openMore) window.__openMore(); $('acForm').scrollIntoView({ block: 'center' }); };
  if (name.length < 2) { needForm('اكتب اسمك'); return; }
  if (!/^\+?[\d\s\-()]{7,18}$/.test(phone)) { needForm('رقم الهاتف غير صحيح'); return; }
  if (!$('acOk').checked) { needForm('يجب الموافقة على إشعار الخصوصية'); return; }
  if (!userMuted) { chooseGameAudioSession(true); iosUnlock(); ensureAudio(); }
  $('playBtn').disabled = true; const j = await acctLogin(name, phone.replace(/[^\d+]/g, '')).catch(() => ({ _status: 0 }));
  $('playBtn').disabled = false;
  if (j.token) { begin(); return; }
  if (muted) { chooseGameAudioSession(); silentEl?.pause(); }
  if (window.__openMore) window.__openMore(); err.textContent = j.error === 'mismatch' ? 'هذا الرقم مسجّل باسم آخر' : j._status === 0 ? 'تعذّر الاتصال، حاول مرة ثانية' : 'تحقق من البيانات';
}
{ const b = $('playBtn'); const nb = b.cloneNode(true); b.parentNode.replaceChild(nb, b); nb.addEventListener('click', playClick); }
for (const [id, k] of [['photoBtn', 'photo'], ['huntBtn', 'hunt'], ['shootBtn', 'archery'], ['carBtn', 'enter_car'], ['camelBtn', 'ride_animal'], ['fishBtn', 'fishing'], ['menuBtn', 'menu']]) { const e = $(id); if (e) e.addEventListener('pointerdown', () => acct.act(k)); }
acctSilent();
{ // guest play (no phone, nothing saved to the server)
  const pb = $('playBtn'); const gb = document.createElement('button'); gb.id = 'guestBtn'; gb.type = 'button';
  gb.textContent = 'العب كضيف (بدون رقم وبدون حفظ التقدم)';
  gb.style.cssText = 'display:block;margin:10px auto 0;background:none;border:2px solid #c9a46a;color:#6b4318;border-radius:22px;padding:8px 16px;font:inherit;font-size:15px;font-weight:700;cursor:pointer';
  gb.addEventListener('click', () => { if (acct.ok) { begin(); return; } begin(); });
  const mw = $('moreWrap'); if (mw) mw.insertBefore(gb, mw.firstChild); else pb.parentNode.insertBefore(gb, pb.nextSibling);
}
/* ---- ads: non-blocking banner or interstitial at natural pauses ---- */
const adBox = document.createElement('div'); adBox.id = 'adBox';
adBox.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(8px + env(safe-area-inset-bottom));z-index:40;display:none;max-width:min(92vw,420px);background:rgba(255,255,255,.96);border-radius:14px;box-shadow:0 4px 16px rgba(0,0,0,.35);padding:6px 30px 6px 8px;align-items:center;gap:8px;font-family:inherit;direction:rtl;color:#3a2410';
document.body.appendChild(adBox);
const adCard = document.createElement('div'); adCard.id = 'adCard';
adCard.style.cssText = 'position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.6)';
document.body.appendChild(adCard);
function setAd(ad) { acct.ad = ad && ad.enabled ? ad : null; if (!acct.ad) { adBox.style.display = 'none'; } }
function adHtml(ad, big) {
  const e = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return (ad.image ? `<img src="${e(ad.image)}" style="${big ? 'width:100%;max-height:200px;object-fit:cover;border-radius:10px' : 'width:48px;height:48px;object-fit:cover;border-radius:8px'}" alt="">` : '') + `<div style="flex:1;font-size:${big ? 16 : 13}px;line-height:1.35"><b>${e(ad.title)}</b><br>${e(ad.text)}</div>`;
}
function adClick(ad) { api('/api/ad/event', { token: acct.token, ad: ad.id, kind: 'click' }).catch(() => { }); if (ad.link) window.open(ad.link, '_blank', 'noopener'); }
function showBanner(ad) {
  adBox.innerHTML = `<a style="display:flex;align-items:center;gap:8px;text-decoration:none;color:inherit;flex:1" id="adLnk">${adHtml(ad, false)}</a><span id="adX" style="position:absolute;top:2px;right:8px;font-size:16px;cursor:pointer;padding:4px">✕</span><span style="position:absolute;bottom:1px;right:8px;font-size:9px;opacity:.5">إعلان</span>`;
  adBox.style.display = 'flex'; acct.adShown = Date.now(); api('/api/ad/event', { token: acct.token, ad: ad.id, kind: 'view' }).catch(() => { });
  $('adLnk').addEventListener('click', e => { e.preventDefault(); adClick(ad); }); $('adX').addEventListener('click', () => { adBox.style.display = 'none'; });
  setTimeout(() => { adBox.style.display = 'none'; }, 12000);
}
function showInterstitial(ad) {
  adCard.innerHTML = `<div style="background:#fff8e8;border-radius:18px;padding:14px;max-width:min(88vw,360px);text-align:center;direction:rtl;color:#3a2410;font-family:inherit">${adHtml(ad, true)}<div style="font-size:10px;opacity:.5;margin:4px 0">إعلان</div><button id="adGo" style="margin:4px;padding:8px 18px;border:0;border-radius:12px;background:#d6882a;color:#fff;font:inherit;font-weight:700;${ad.link ? '' : 'display:none'}">فتح</button><button id="adCl" disabled style="margin:4px;padding:8px 18px;border:0;border-radius:12px;background:#999;color:#fff;font:inherit;font-weight:700">إغلاق (3)</button></div>`;
  adCard.style.display = 'flex'; acct.adShown = Date.now(); api('/api/ad/event', { token: acct.token, ad: ad.id, kind: 'view' }).catch(() => { });
  let n = 3; const cl = $('adCl'); const iv = setInterval(() => { n--; if (n <= 0) { clearInterval(iv); cl.disabled = false; cl.style.background = '#555'; cl.textContent = 'إغلاق'; } else cl.textContent = 'إغلاق (' + n + ')'; }, 1000);
  cl.addEventListener('click', () => { adCard.style.display = 'none'; }); $('adGo').addEventListener('click', () => adClick(ad));
}
function adDue() { const ad = acct.ad; return ad && Date.now() - acct.adShown > ad.everySec * 1000 && Date.now() - acct.t0 > 45000; }
setInterval(() => { if (!playing || paused || !adDue() || acct.ad.mode !== 'banner') return; if (typeof sky !== 'undefined' && sky.on) return; showBanner(acct.ad); }, 5000);
{ const pb = $('menuBtn'); const natural = () => { if (adDue() && acct.ad.mode === 'interstitial') setTimeout(() => showInterstitial(acct.ad), 400); };
  pb.addEventListener('pointerdown', natural); const sc = $('shopClose'); if (sc) sc.addEventListener('click', natural); }


/* extra solids: landmark footprints found by QA scan (towers, plaza blocks) */
try { const XR={"ad":[[-28.5,-28.5,4.0,4.0],[-28.5,28.5,4.0,4.0],[28.5,-28.5,4.0,4.0],[28.5,28.5,4.0,4.0]],"dx":[[0.0,0.0,2.5,2.5],[57.0,0.0,8.5,2.5],[103.5,0.0,7.0,2.5]],"shj":[[-94.5,-94.5,4.0,4.0],[-94.5,-64.5,4.0,4.0],[-66.0,-66.0,2.5,2.5],[-64.5,-94.5,4.0,4.0],[-18.0,-18.0,2.5,2.5],[-18.0,18.0,2.5,2.5],[18.0,-18.0,2.5,2.5],[18.0,18.0,2.5,2.5],[61.5,0.0,4.0,2.5],[97.5,0.0,4.0,2.5]],"ajm":[[-90.0,90.0,2.5,2.5],[-15.0,-15.0,2.5,2.5],[-15.0,15.0,2.5,2.5],[15.0,-15.0,2.5,2.5],[15.0,15.0,2.5,2.5]],"uaq":[[-16.5,-16.5,4.0,4.0],[-16.5,16.5,4.0,4.0],[16.5,-16.5,4.0,4.0],[16.5,16.5,4.0,4.0],[72.0,72.0,2.5,2.5]],"rak":[[-15.0,-15.0,2.5,2.5],[-15.0,15.0,2.5,2.5],[15.0,-15.0,2.5,2.5],[15.0,15.0,2.5,2.5],[90.0,90.0,2.5,2.5]],"fuj":[[-16.5,-16.5,4.0,4.0],[-16.5,16.5,4.0,4.0],[16.5,-16.5,4.0,4.0],[16.5,16.5,4.0,4.0],[69.0,-90.0,2.5,2.5],[69.0,-69.0,2.5,2.5],[90.0,-90.0,2.5,2.5],[90.0,-69.0,2.5,2.5]],"ain":[[-90.0,90.0,2.5,2.5],[-18.0,-18.0,5.5,5.5],[-18.0,18.0,5.5,5.5],[18.0,-18.0,5.5,5.5],[18.0,18.0,5.5,5.5],[85.5,162.0,34.0,32.5]]}; for (const k in XR) { const L = CLIFE[k]; if (!L) continue; for (const [x, z, hw, hd] of XR[k]) colliders.push({ x: L.cx + x, z, hw, hd, r: Math.max(hw, hd) }); } } catch (e) {}
window.__g = { get paused(){return paused}, get playing(){return playing}, get drvv(){return drv}, inp, openShop, renderShop, applyOutfit, hasPerk, ITEMS, acct, acctSync, arcFire, get ARC(){return ARC}, huntStart, huntTick, takePhoto, walkCol, colPush, planeG, CLIFE, DASH, SIT, sitPose, radio, radioPlay, radioAu, gazelles, camera, camels, cars, enterCar, player, makeRemote, applyRemoteLook, SMP, heroTick, pTorso, get hero() { return hero }, get heroKey() { return heroKey }, loadHero, combatUpdate, throwNow, rngT, boss, shots, get bossHP() { return bossHP }, MS, MSC, get ms() { return save.ms }, set ms(v) { save.ms = v }, banner, QH, qahwaStart, gazelles, gulls, villagers, kites, jumpers, reviveAudio, navT: () => navT, dateB, mount, dismount, nearestCamel, camels, race, RS, RL, rider: () => rid, seaPearls, fishPress, fish, water, dhow, swimming: () => swimWas, swapCar, loadCar, colliders, joinRoom,  FORT, fliers, applyGender,  AMBZ,  say,  mp, mpSend, PHRASES,  PK, plats, coins, hazards, plot, plotItems, refreshPlot, PLOT,  get Q() { return Q }, talkElder, MJ, elder,  cars, enterCar, exitCar, get drv() { return drv }, dv, nearestCar, save, player, pv, inp, begin, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, hgt, pearlPos, falcons, camera, scene, renderer, tele: (x, z) => { player.position.set(x, hgt(x, z), z); }, openShop, setMuted, sfx, get tod() { return tod; }, set tod(v) { tod = v; }, OA, GOLD, SHOP, collectPearl, draw: () => renderer.info.render, audioLevel, get musicOn() { return musicOn }, get introMusicHold() { return introMusicHold }, get muted() { return muted } };
setInterval(() => { const b = $('shopHud'); if (b) b.style.display = (playing && !(typeof sky !== 'undefined' && sky.on)) ? '' : 'none'; }, 300);

/* ---------------- friends room: voice (WebRTC), challenge race, names ---------------- */
const VOICE = { lv: 0, duck: 1, pcs: new Map(), mic: null, track: null, on: false, ice: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] } };
function voiceEnsurePc(id, initiator) {
  let e = VOICE.pcs.get(id); if (e) return e;
  const pc = new RTCPeerConnection(VOICE.ice); e = { pc, au: null, st: '', q: [] }; VOICE.pcs.set(id, e);
  if (initiator) { const tr = pc.addTransceiver('audio', { direction: 'sendrecv' }); e.tr = tr; if (VOICE.track) tr.sender.replaceTrack(VOICE.track).catch(() => { }); }
  pc.onicecandidate = ev => { if (ev.candidate) mpSend({ t: 'sig', to: id, d: { c: ev.candidate } }); };
  pc.ontrack = ev => { if (!e.au) { e.au = document.createElement('audio'); e.au.autoplay = true; e.au.setAttribute('playsinline', ''); document.body.appendChild(e.au); } e.au.srcObject = ev.streams[0] || new MediaStream([ev.track]); try { voiceMeter(e, e.au.srcObject); } catch (x) { } const p = e.au.play(); if (p && p.catch) p.catch(() => { }); };
  pc.onconnectionstatechange = () => { e.st = pc.connectionState; voiceUI(); };
  if (initiator) pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => mpSend({ t: 'sig', to: id, d: { s: pc.localDescription } })).catch(() => { });
  return e;
}
async function voiceSig(m) {
  const id = m.from, d = m.d || {}; const e = voiceEnsurePc(id, false), pc = e.pc;
  if (d.s) {
    await pc.setRemoteDescription(d.s);
    for (const c of e.q.splice(0)) { try { await pc.addIceCandidate(c); } catch (x) { } }
    if (d.s.type === 'offer') { if (!e.tr) { const t = pc.getTransceivers().find(x => x.receiver && x.receiver.track && x.receiver.track.kind === 'audio'); if (t) { e.tr = t; try { t.direction = 'sendrecv'; } catch (x) { } if (VOICE.track) t.sender.replaceTrack(VOICE.track).catch(() => { }); } } const a = await pc.createAnswer(); await pc.setLocalDescription(a); mpSend({ t: 'sig', to: id, d: { s: pc.localDescription } }); }
  } else if (d.c) { if (pc.remoteDescription) { try { await pc.addIceCandidate(d.c); } catch (x) { } } else e.q.push(d.c); }
}
function voiceMeter(e, stream) {
  const AC2 = window.AudioContext || window.webkitAudioContext; if (!AC2) return; if (!VOICE.ac) VOICE.ac = new AC2();
  const src = VOICE.ac.createMediaStreamSource(stream), an = VOICE.ac.createAnalyser(); an.fftSize = 512; src.connect(an); e.an = an; e.buf = new Uint8Array(an.fftSize);
}
function voiceLevel(e) { if (!e || !e.an) return 0; e.an.getByteTimeDomainData(e.buf); let m = 0; for (let i = 0; i < e.buf.length; i++) m = Math.max(m, Math.abs(e.buf[i] - 128)); return m / 128; }
function voiceDuck() {
  let lv = 0; for (const [, e] of VOICE.pcs) lv = Math.max(lv, voiceLevel(e)); if (VOICE.on && VOICE.me) lv = Math.max(lv, voiceLevel(VOICE.me));
  const talking = lv > .06; VOICE.duck = talking ? .2 : 1; VOICE.talking = talking;
  try { radioAu.volume = Math.max(0, Math.min(1, radio.vol / 100 * VOICE.duck)); } catch (x) { }
}
setInterval(voiceDuck, 150);
function voiceSync(list) {
  if (!mp.room || !window.RTCPeerConnection) return;
  const ids = new Set(list.filter(p => p.i !== mp.id).map(p => p.i));
  for (const i of ids) if (!VOICE.pcs.has(i) && mp.id < i) voiceEnsurePc(i, true);
  for (const [i, e] of VOICE.pcs) if (!ids.has(i)) { try { e.pc.close(); } catch (x) { } if (e.au) e.au.remove(); VOICE.pcs.delete(i); }
  voiceUI();
}
function voiceClose() { for (const [, e] of VOICE.pcs) { try { e.pc.close(); } catch (x) { } if (e.au) e.au.remove(); } VOICE.pcs.clear(); voiceUI(); }
async function voiceToggle() {
  if (!mp.room) { toast('افتح غرفة أصدقاء أولاً 🔗', 1800); return; }
  if (!VOICE.on) {
    const hearOnly = () => { for (const [, e] of VOICE.pcs) if (e.au) { const p = e.au.play(); if (p && p.catch) p.catch(() => { }); } };
    const gum = navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? (c) => navigator.mediaDevices.getUserMedia(c) : (navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia) ? (c) => new Promise((ok, no) => (navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia).call(navigator, c, ok, no)) : null;
    if (IN_APP) { hearOnly(); micCard('🎤 الميك ما يشتغل داخل هذا المتصفح (تطبيق مثل واتساب أو إنستغرام أو تيليجرام).<br>افتح اللعبة من <b>Safari</b> أو <b>Chrome</b>: اضغط ⋯ ثم «فتح في المتصفح»، أو انسخ الرابط والصقه هناك.<br><small>تقدر تسمع أصدقاءك الحين بدون ميك.</small>', false, 'app'); return; }
    if (!window.isSecureContext) { hearOnly(); micCard('🔒 الميك يحتاج رابط آمن (https).<br>افتح اللعبة من الرابط الرسمي.', false); return; }
    if (IN_FRAME && micPolicyBlocked()) { hearOnly(); micCard('🎤 الصفحة اللي فيها اللعبة ما تسمح بالميك.<br>افتح اللعبة في صفحة كاملة ليشتغل الميك.', false, 'full'); return; }
    if (!gum) { hearOnly(); micCard('🎤 هذا المتصفح ما يدعم الميك.<br>جرّب Safari أو Chrome أو Edge أو Firefox بنسخة حديثة.', false); return; }
    try { if (navigator.permissions && navigator.permissions.query) { const ps = await navigator.permissions.query({ name: 'microphone' }); if (ps && ps.state === 'denied') { hearOnly(); micCard('🚫 الميك محظور لهذا الموقع في إعدادات المتصفح.<br>' + (_IOS ? '<small>iPhone: اضغط <b>AA</b> في شريط العنوان ← إعدادات الموقع ← الميكروفون ← سماح، ثم أعد تحميل الصفحة.</small>' : _AND ? '<small>اضغط 🔒 بجانب الرابط ← الأذونات ← الميكروفون ← سماح، ثم أعد تحميل الصفحة.</small>' : '<small>اضغط 🔒 بجانب الرابط ← الميكروفون ← سماح، ثم أعد تحميل الصفحة.</small>'), false); return; } } } catch (x) { }
    toast('🎤 سيظهر مربع يسأل عن الميكروفون، اضغط «سماح» 👆', 4500);
    voiceCapturePending = true; chooseGameAudioSession();
    try {
      try { VOICE.mic = await gum({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
      catch (e1) { if (e1 && (e1.name === 'OverconstrainedError' || e1.name === 'TypeError' || e1.name === 'ConstraintNotSatisfiedError')) VOICE.mic = await gum({ audio: true }); else throw e1; }
    }
    catch (e) {
      voiceCapturePending = false; chooseGameAudioSession();
      const n = e && e.name; hearOnly();
      let msg;
      if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') msg = '😅 ما قدرنا نشغّل الميك لأن الإذن انرفض أو انقفل المربع.<br>اضغط «حاول مرة ثانية» ثم اختر «سماح».<br><small>إذا ما طلع المربع: ' + (_IOS ? 'اضغط AA في شريط العنوان ← إعدادات الموقع ← الميكروفون ← سماح.' : 'اضغط 🔒 بجانب الرابط ← الأذونات ← الميكروفون ← سماح، أو إعدادات الجوال ← المتصفح ← الميكروفون.') + '</small>' + (IN_FRAME ? '<br><small>إذا اللعبة داخل صفحة أخرى، افتحها في صفحة كاملة.</small>' : '');
      else if (n === 'NotFoundError' || n === 'DevicesNotFoundError') msg = '😅 ما لقينا ميكروفون في الجهاز.<br>وصّل ميكروفون أو سماعة بميك ثم حاول مرة ثانية.';
      else if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') msg = '😅 الميك مشغول في تطبيق ثاني (مثل مكالمة أو Zoom).<br>سكّر التطبيق الثاني ثم حاول مرة ثانية.';
      else msg = '😅 تعذّر فتح الميك (' + (n || 'خطأ') + ').<br>جرّب تعيد تحميل الصفحة أو تستخدم متصفح ثاني.';
      micCard(msg + '<br><small>تقدر تسمع أصدقاءك حتى بدون ميك.</small>', true, IN_FRAME ? 'full' : '');
      voiceUI(); return;
    }
    VOICE.track = VOICE.mic.getAudioTracks()[0]; voiceCaptureTrack = VOICE.track; voiceCapturePending = false; chooseGameAudioSession();
    VOICE.track?.addEventListener('ended', () => chooseGameAudioSession(), { once:true }); VOICE.on = true; VOICE.me = {}; try { voiceMeter(VOICE.me, VOICE.mic); } catch (x) { }
    for (const [, e] of VOICE.pcs) if (e.tr) e.tr.sender.replaceTrack(VOICE.track).catch(() => { });
    for (const [, e] of VOICE.pcs) if (e.au) { const p = e.au.play(); if (p && p.catch) p.catch(() => { }); }
    toast('✅ الميك شغال! صديقك يسمعك', 2200);
  } else { VOICE.on = false; if (VOICE.track) VOICE.track.enabled = false; }
  if (VOICE.on && VOICE.track) VOICE.track.enabled = true;
  voiceUI();
}
function voiceUI() {
  const b = $('voiceBtn'); if (!b) return;
  const inRoom = !!(mp.room && mp.on); b.style.display = inRoom && playing ? '' : 'none';
  const linked = [...VOICE.pcs.values()].filter(e => e.st === 'connected').length;
  b.textContent = (VOICE.on ? '🎤 مفتوح' : '🔇 الميك مقفل') + (VOICE.pcs.size ? (linked ? ' · ' + nf(linked) + ' 🔗' : ' · …') : '');
  b.style.background = VOICE.on ? 'linear-gradient(#3aa655,#1f7a3a)' : 'linear-gradient(#777,#444)';
}
/* challenge race */
const CHAL = { on: false, rid: 0, gx: 0, gz: 0, mesh: null, pend: null, t0: 0 };
function chMarker(x, z) {
  if (!CHAL.mesh) { CHAL.mesh = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 80, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0x2bff7a, transparent: true, opacity: .45, side: THREE.DoubleSide, depthWrite: false })); scene.add(CHAL.mesh); }
  CHAL.mesh.position.set(x, hgt(x, z) + 40, z); CHAL.mesh.visible = true;
}
function chStart(rid, gx, gz) { CHAL.on = true; CHAL.rid = rid; CHAL.gx = gx; CHAL.gz = gz; CHAL.t0 = Date.now(); chMarker(gx, gz); $('raceInfo').style.display = 'block'; try { banner('🏁 انطلق!', 'أول من يصل للعمود الأخضر يفوز', 2500); } catch (e) { } }
function chEnd() { CHAL.on = false; if (CHAL.mesh) CHAL.mesh.visible = false; $('raceInfo').style.display = 'none'; }
function mpExtra(m) {
  if (m.t === 'sig') voiceSig(m);
  else if (m.t === 'ch') { CHAL.pend = m; $('raceAsk').style.display = 'block'; $('raceAskT').textContent = '🏁 ' + m.n + ' يتحداك بسباق!'; }
  else if (m.t === 'chr') { toast(m.ok ? '✅ ' + m.n + ' قبل التحدي' : '❌ ' + m.n + ' رفض التحدي', 2000); if (m.ok && CHAL.mine && !CHAL.on) { chStart(m.rid, CHAL.mine.gx, CHAL.mine.gz); CHAL.mine = null; } }
  else if (m.t === 'win') { if (CHAL.on && CHAL.rid === m.rid) { chEnd(); try { banner(m.i === mp.id ? '🏆 فزت!' : '🏁 فاز ' + m.n, m.i === mp.id ? 'مبروك يا بطل' : 'حظ أوفر المرة الجاية', 4500); } catch (e) { } } }
}
function chChallenge() {
  if (!mp.room || !mp.on || mp.remotes.size < 1) { toast('ادعُ صديقاً أولاً (غرفة الأصدقاء)', 2000); return; }
  const pp = player.position, f = pv.face || 0, gx = pp.x + Math.sin(f) * 140, gz = pp.z + Math.cos(f) * 140;
  mpSend({ t: 'ch', gx, gz }); toast('📨 أرسلت التحدي، بانتظار الصديق...', 2200);
  CHAL.mine = { gx, gz };
}
$('raceBtn').addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); chChallenge(); });
$('raceYes').addEventListener('pointerdown', e => { e.stopPropagation(); const m = CHAL.pend; $('raceAsk').style.display = 'none'; if (!m) return; mpSend({ t: 'chr', to: m.from, ok: true }); chStart(m.rid, m.gx, m.gz); });
$('raceNo').addEventListener('pointerdown', e => { e.stopPropagation(); const m = CHAL.pend; $('raceAsk').style.display = 'none'; if (m) mpSend({ t: 'chr', to: m.from, ok: false }); CHAL.pend = null; });
$('voiceBtn').addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); });
$('voiceBtn').addEventListener('click', e => { e.stopPropagation(); voiceToggle(); });
let myTag = null;
setInterval(() => {
  const b = $('raceBtn'); const inRoom = !!(mp.room && mp.on && playing); if (b) b.style.display = inRoom && !CHAL.on ? '' : 'none'; voiceUI();
  if (inRoom && acct.name && (!myTag || myTag.userData.n !== acct.name)) { if (myTag) model.remove(myTag); myTag = tagSprite(acct.name, 'rgba(200,120,20,.9)'); myTag.userData.n = acct.name; myTag.position.y = 2.9; model.add(myTag); }
  if (myTag) myTag.visible = inRoom;
  if (CHAL.on) { const pp = drv ? drv.g.position : player.position, d = Math.hypot(pp.x - CHAL.gx, pp.z - CHAL.gz); $('raceInfo').textContent = '🏁 ' + nf(Math.round(d)) + ' م'; if (d < 7) { mpSend({ t: 'fin', rid: CHAL.rid }); CHAL.on = false; } }
}, 400);
window.__v = VOICE; window.__mp = mp; window.__race = CHAL;

function remoteCar(r, on) {
  if (on && !r.car && cars && cars[0]) { r.car = cars[0].g.clone(true); r.car.position.set(0, 0, 0); r.car.rotation.set(0, 0, 0); r.g.add(r.car); }
  if (r.car) r.car.visible = !!on;
  const u = r.g.userData; if (u) { if (u.body) u.body.visible = !on && !(u.hero); if (u.hero && u.hero.root) u.hero.root.visible = !on; }
}

function mpAbortSky() {
  if (typeof sky === 'undefined' || !sky.on) return;
  sky.on = false; sky.ph = 'done'; try { skyAudioStop(); holdIntroMusic(false); } catch (e) { } skyUI.style.display = 'none'; skyPickEl.style.display = ''; skyMini.style.display = '';
  try { planeG.visible = false; cloudG.visible = false; cabinG.visible = false; chute.visible = false; } catch (e) { }
  model.position.y = 0; model.rotation.x = 0; blob.visible = true; pv.y = 0; pv.vy = 0; pv.grounded = true; camera.fov = 58; camera.updateProjectionMatrix(); scene.fog.near = 90; scene.fog.far = 420; camInit.v = false;
}
function mpPlace(list) {
  if (mp.placed || !mp.room) return;
  const me = list.find(p => p.i === mp.id); const others = list.filter(p => p.i !== mp.id); if (!others.length || !me) return;
  others.sort((x, y) => (y.a || 0) - (x.a || 0)); const h = others[0];
  if ((h.a || 0) <= (me.a || 0)) { mp.placed = true; return; } /* I am the oldest member of the room = host, stay put */
  if (h.y > 200 || Math.abs(h.x) > 20000) return; /* host still in the plane: try next snapshot */
  mpAbortSky();
  const gy = hgt(h.x + 2.5, h.z + 1.5); player.position.set(h.x + 2.5, Math.max(gy, h.y), h.z + 1.5); pv.vx = pv.vz = 0; pv.y = 0; pv.vy = 0; pv.grounded = true; yaw = 0; pitch = pitchS = .3; camInit.v = false;
  mp.placed = true; save.started = true; toast('✅ أنت الآن بجانب صديقك ' + h.n, 2600);
}
/* mic: friendly flow */
const _UA = navigator.userAgent, _IOS = /iPhone|iPad|iPod/i.test(_UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), _AND = /Android/i.test(_UA);
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|MicroMessenger|Snapchat|TikTok|musical_ly|; wv\)|GSA\/|Telegram|LinkedInApp|Pinterest|Twitter|Discord|Viber|Weibo|QQ\//i.test(_UA) || (_IOS && !/Safari\//.test(_UA) && !/CriOS|FxiOS|EdgiOS/.test(_UA));
const IN_FRAME = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
function micPolicyBlocked() { try { const p = document.permissionsPolicy || document.featurePolicy; if (p && p.allowsFeature) return p.allowsFeature('microphone') === false; } catch (e) { } return false; }
function micCard(html, retry, extra) {
  let c = $('micCard'); if (!c) { c = document.createElement('div'); c.id = 'micCard'; c.style.cssText = 'position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:60;background:#fff8e8;color:#3a2410;border-radius:18px;padding:16px;width:min(86vw,340px);text-align:center;direction:rtl;font-size:16px;box-shadow:0 8px 30px rgba(0,0,0,.5);pointer-events:auto;font-family:inherit'; document.body.appendChild(c); }
  c.innerHTML = html + '<div style="margin-top:12px">' + (retry ? '<button id="micRetry" style="background:#2c9a4a;color:#fff;border:0;border-radius:12px;font-size:17px;padding:9px 16px;margin:3px">🎤 حاول مرة ثانية</button>' : '') + '<button id="micCopy" style="background:#3a8fd9;color:#fff;border:0;border-radius:12px;font-size:15px;padding:9px 14px;margin:3px;display:' + (IN_APP || !navigator.mediaDevices || extra === 'app' ? 'inline-block' : 'none') + '">📋 انسخ الرابط</button><button id="micOk" style="background:#777;color:#fff;border:0;border-radius:12px;font-size:15px;padding:9px 14px;margin:3px">كمّل بدون ميك</button></div>';
  c.style.display = 'block';
  $('micOk').onclick = () => { c.style.display = 'none'; };
  const cp = $('micCopy'); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(location.href); toast('تم نسخ الرابط. الصقه في Safari أو Chrome', 2600); } catch (e) { toast(location.href, 5000); } };
  const fu = $('micFull'); if (fu) fu.onclick = () => { try { window.open(location.href, '_blank', 'noopener'); } catch (e) { location.href = location.href; } };
  const ch = $('micChrome'); if (ch) ch.onclick = () => { try { location.href = 'intent://' + location.host + location.pathname + location.search + '#Intent;scheme=https;package=com.android.chrome;end'; } catch (e) { } };
  const r = $('micRetry'); if (r) r.onclick = () => { c.style.display = 'none'; voiceToggle(); };
}

/* ---------------- تحدي الأسبوع: تحدي اللؤلؤ (darb-champs) ---------------- */
const WK = { armed: /[?&]challenge=1/.test(location.search), phase: 0, on: false, count: 0, t: 0, cd: 0, t0: 0, secs: 60 };
const CHAMPS_API = 'https://darb-champs.ashraf-ismailco.workers.dev';
const CHAMPS_HUB = 'https://darb-champs.pages.dev/';
const wkPill = document.createElement('div');
wkPill.className = 'pill'; wkPill.id = 'wkPill';
wkPill.style.cssText = 'display:none;position:fixed;left:50%;transform:translateX(-50%);top:calc(120px + env(safe-area-inset-top));z-index:25;font-size:20px;font-weight:900;border:2px solid #ffd25a;color:#ffd25a;pointer-events:none';
$('hud').appendChild(wkPill);
const wkWrap = document.createElement('div');
wkWrap.id = 'wkWrap';
wkWrap.style.cssText = 'display:none;position:fixed;inset:0;z-index:70;background:rgba(10,6,2,.74);align-items:center;justify-content:center;padding:16px';
wkWrap.innerHTML = '<div dir="rtl" style="background:linear-gradient(#241a10,#171008);border:2px solid #ffd25a;border-radius:18px;max-width:430px;width:100%;padding:20px;text-align:center;color:#fff;box-shadow:0 18px 60px rgba(0,0,0,.6);max-height:92vh;overflow-y:auto">'
  + '<div style="font-size:25px;font-weight:900;color:#ffd25a">🏆 انتهى التحدي!</div>'
  + '<div id="wkScoreLine" style="font-size:19px;margin:10px 0;line-height:1.8"></div>'
  + '<div id="wkForm">'
  + '<div style="font-size:14px;opacity:.85;margin-bottom:8px">سجّل نتيجتك في لوحة أبطال درب الإمارات — أفضل نتيجة في الأسبوع تدخل صفحة الأبطال</div>'
  + '<input id="wkName" placeholder="الاسم" style="display:block;width:100%;box-sizing:border-box;margin:6px 0;padding:10px;border-radius:10px;border:1px solid #8a6a3a;background:#0f0a05;color:#fff;font:inherit;font-size:16px;text-align:right">'
  + '<input id="wkPhone" placeholder="رقم الهاتف" style="display:block;width:100%;box-sizing:border-box;margin:6px 0;padding:10px;border-radius:10px;border:1px solid #8a6a3a;background:#0f0a05;color:#fff;font:inherit;font-size:16px;text-align:right">'
  + '<label style="display:flex;gap:8px;align-items:flex-start;text-align:right;font-size:13px;margin:8px 0;cursor:pointer"><input type="checkbox" id="wkConsent" style="width:18px;height:18px;margin:0;flex:none"><span>أوافق على نشر اسمي ونتيجتي في لوحة الأبطال العامة</span></label>'
  + '<button id="wkSubmit" class="big" style="font-size:18px;padding:9px 22px;background:linear-gradient(#ffd25a,#e8a94e);color:#3a2703;box-shadow:0 4px 0 #a97b1f">سجّل نتيجتك 🏆</button>'
  + '<div id="wkStatus" style="font-size:13px;min-height:18px;margin-top:6px;color:#ffb0a0"></div>'
  + '</div>'
  + '<div id="wkResult" style="display:none;font-size:17px;margin:10px 0;line-height:2"></div>'
  + '<div style="display:flex;gap:10px;justify-content:center;margin-top:12px;flex-wrap:wrap;align-items:center">'
  + '<button id="wkAgain" class="big" style="font-size:16px;padding:8px 18px">🔁 العب مرة ثانية</button>'
  + '<a href="' + CHAMPS_HUB + '" target="_blank" rel="noopener" style="display:inline-block;background:none;border:2px solid #ffd25a;color:#ffd25a;border-radius:24px;padding:8px 18px;font-size:16px;font-weight:900;text-decoration:none">🏆 لوحة الأبطال</a>'
  + '<button id="wkClose" style="background:none;border:0;color:#fff;opacity:.7;font-size:15px;cursor:pointer;font:inherit">✕ إغلاق</button>'
  + '</div></div>';
document.body.appendChild(wkWrap);
function wkCached() { try { return JSON.parse(localStorage.getItem('darb_champs_v1')) || null; } catch (e) { return null; } }
function wkHud() {
  if (WK.phase === 1) wkPill.textContent = '🏆 ' + nf(Math.max(1, Math.ceil(WK.cd)));
  else if (WK.phase === 2) wkPill.textContent = '⏱ ' + nf(Math.max(0, Math.ceil(WK.t))) + '  •  🦪 ' + nf(WK.count);
}
function wkShowCard() {
  $('wkScoreLine').innerHTML = 'جمعت <b style="color:#ffd25a">' + nf(WK.count) + '</b> 🦪 من اللآلئ في ٦٠ ثانية';
  const c = wkCached();
  $('wkName').value = acct.name || (($('acName') && $('acName').value.trim()) || (c && c.name) || '');
  $('wkPhone').value = acct.phone || (($('acPhone') && $('acPhone').value.trim().replace(/[\s\-()]/g, '')) || (c && c.phone) || '');
  $('wkForm').style.display = 'block'; $('wkResult').style.display = 'none'; $('wkStatus').textContent = '';
  $('wkSubmit').disabled = false; wkWrap.style.display = 'flex';
  paused = true; clearInput();
}
async function wkSubmit() {
  const st = $('wkStatus');
  const name = $('wkName').value.trim(), phone = $('wkPhone').value.replace(/[\s\-()]/g, '');
  if (name.length < 2) { st.textContent = 'اكتب اسمك'; return; }
  if (!/^\+?\d{7,15}$/.test(phone)) { st.textContent = 'اكتب رقم هاتف صحيح'; return; }
  if (!$('wkConsent').checked) { st.textContent = 'لازم توافق على نشر اسمك ونتيجتك في اللوحة'; return; }
  $('wkSubmit').disabled = true; st.textContent = 'جاري التسجيل...';
  try {
    let tok = wkCached();
    if (!tok || !tok.token || tok.phone !== phone) {
      const j = await fetch(CHAMPS_API + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, phone: phone, consent: true, lang: 'ar' }) }).then(r => r.json());
      if (j.error === 'mismatch') { st.textContent = 'هذا الرقم مسجّل باسم آخر — اكتب نفس الاسم المسجل'; $('wkSubmit').disabled = false; return; }
      if (!j.token) { st.textContent = 'تعذّر التسجيل، حاول مرة ثانية'; $('wkSubmit').disabled = false; return; }
      tok = { token: j.token, id: j.id, name: name, phone: phone };
      try { localStorage.setItem('darb_champs_v1', JSON.stringify(tok)); } catch (e) { }
    }
    const r = await fetch(CHAMPS_API + '/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tok.token, score: WK.count, secs: WK.secs }) }).then(r => r.json());
    if (r.ok) {
      $('wkForm').style.display = 'none';
      const rr = $('wkResult'); rr.style.display = 'block';
      rr.innerHTML = (r.improved ? '🎉 نتيجة قياسية جديدة لك!' : '📌 نتيجتك مسجلة.') + '<br>أفضل نتيجة لك هذا الأسبوع: <b style="color:#ffd25a">' + nf(r.best) + '</b> 🦪<br>ترتيبك الحالي: <b style="color:#ffd25a">#' + nf(r.rank) + '</b>';
    } else { st.textContent = 'تعذّر حفظ النتيجة، حاول مرة ثانية'; $('wkSubmit').disabled = false; }
  } catch (e) { st.textContent = 'مشكلة في الاتصال، حاول مرة ثانية'; $('wkSubmit').disabled = false; }
}
function wkTick(dt) {
  if (WK.phase === 0) {
    if (WK.armed && playing && !paused && !sky.on) {
      WK.phase = 1; WK.cd = 3.2; wkPill.style.display = 'block'; wkHud();
      toast('🏆 تحدي اللؤلؤ: اجمع أكبر عدد من اللآلئ خلال ٦٠ ثانية!', 3200);
    }
    return;
  }
  if (!playing) { WK.phase = 0; WK.on = false; WK.armed = false; wkPill.style.display = 'none'; return; }
  if (WK.phase === 1) {
    WK.cd -= dt; wkHud();
    if (WK.cd <= 0) { WK.phase = 2; WK.on = true; WK.count = 0; WK.t = 60; WK.t0 = performance.now(); toast('انطلق! 🦪', 1200); wkHud(); }
    return;
  }
  if (WK.phase === 2) {
    WK.t -= dt; wkHud();
    if (WK.t <= 0) {
      WK.on = false; WK.phase = 3;
      WK.secs = Math.max(55, Math.min(70, Math.round((performance.now() - WK.t0) / 1000)));
      wkShowCard();
    }
  }
}
(function wkLoop() { let last = performance.now(); (function f(t) { const dt = Math.min(.05, (t - last) / 1000); last = t; try { wkTick(dt); } catch (e) { } requestAnimationFrame(f); })(last); })();
$('wkSubmit').addEventListener('click', wkSubmit);
$('wkAgain').addEventListener('click', () => { wkWrap.style.display = 'none'; paused = false; WK.phase = 1; WK.cd = 3.2; wkPill.style.display = 'block'; wkHud(); });
$('wkClose').addEventListener('click', () => { wkWrap.style.display = 'none'; paused = false; WK.phase = 0; WK.armed = false; wkPill.style.display = 'none'; });
{ const cb = $('chBtn'); if (cb) cb.addEventListener('click', () => {
  WK.armed = true;
  if (acct.ok) { begin(); return; }
  toast('🏆 بتبدأ التحدي الحين — وبعد الجولة سجّل نتيجتك بالاسم والرقم', 3400);
  begin();
}); }

window.__wk = { st: WK, pp: pearlPos, pl: player, get yaw() { return yaw; }, set yaw(v) { yaw = v; } };
