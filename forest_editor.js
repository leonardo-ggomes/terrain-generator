import * as THREE from "three";
import { Water } from "three/examples/jsm/objects/Water.js";
// ================================================================
// ALL GLOBALS -- declared after Three.js loads
// ================================================================
var TSIZE = 200, TSEGS = 128;
var scene, camera, renderer, clock;
var terrain, tGeo, tMat, terrainWire;
var waterMesh, waterU;
var sunLight, ambLight, hemiLight;
var treeGrp, rockInst, grassInst, gridHelper;
var raycaster, mouse;

var tool = 'up', activeTex = 0;
var BR = 10, BS = 8, flatTarget = 0;
var waterLevel = 5, camMode = 'orbit';
var isDown = false, texPendingSlot = -1;
var userTex = [null,null,null,null,null,null];
// Per-layer PBR maps: [diff, normal, spec, ao] x 6 layers
var userNorm = [null,null,null,null,null,null];
var userSpec = [null,null,null,null,null,null];
var userAO   = [null,null,null,null,null,null];
var activeTexLayer = 0;
var texPendingMap = 'diff';  // which map type is being uploaded

var orb = { theta:0.6, phi:0.6, r:90, tx:0, ty:0, tz:0 };
var fly_ = null; // init after THREE loads
var thi = null;
var drag = { on:false, btn:-1, x:0, y:0 };
var keys = {};

var MAX_TREES=1500, MAX_ROCKS=800, MAX_GRASS=5000;
var treeData = { pine:[], oak:[], palm:[], birch:[] };
var rockData = [], grassData = [];
var undoStack = [], redoStack = [];
var MAX_UNDO = 20;
var fpsArr = [], fpsPrev = 0;
var _perm = null;
var _D = null; // Object3D dummy for instancing

// ================================================================
// PERLIN NOISE
// ================================================================
function mkPerm(seed) {
  var p = [];
  for(var i=0;i<256;i++) p[i]=i;
  var s = seed % 2147483647; if(s<=0) s+=2147483646;
  var rn = function(){ s=(s*16807)%2147483647; return (s-1)/2147483646; };
  for(var i=255;i>0;i--){var j=Math.floor(rn()*(i+1));var t=p[i];p[i]=p[j];p[j]=t;}
  _perm = new Int32Array(p.concat(p));
}
function fade(t){return t*t*t*(t*(t*6-15)+10);}
function lrp(a,b,t){return a+t*(b-a);}
function pnoise(x,y){
  var X=Math.floor(x)&255, Y=Math.floor(y)&255;
  var xf=x-Math.floor(x), yf=y-Math.floor(y);
  var u=fade(xf), v=fade(yf);
  var p=_perm;
  function g(h,dx,dy){var a=(h&255)/256*Math.PI*2;return Math.cos(a)*dx+Math.sin(a)*dy;}
  return lrp(lrp(g(p[p[X]+Y],xf,yf),g(p[p[X+1]+Y],xf-1,yf),u),
             lrp(g(p[p[X]+Y+1],xf,yf-1),g(p[p[X+1]+Y+1],xf-1,yf-1),u),v);
}
function fbm(x,y,oct,lac,gain){
  oct=oct||7; lac=lac||2; gain=gain||0.5;
  var v=0,a=0.5,f=1;
  for(var i=0;i<oct;i++){v+=a*pnoise(x*f,y*f);a*=gain;f*=lac;}
  return v;
}
function lcg(seed){
  var s=seed%2147483647; if(s<=0)s+=2147483646;
  return function(){s=(s*16807)%2147483647;return(s-1)/2147483646;};
}

// ================================================================
// INIT
// ================================================================
function init() {
  // init THREE-dependent objects
  raycaster = new THREE.Raycaster();
  mouse = new THREE.Vector2();
  fly_ = { pos:new THREE.Vector3(0,30,60), yaw:0, pitch:-0.2 };
  thi = { tgt:new THREE.Vector3(0,5,0), yaw:0, pitch:0.3, dist:20 };
  _D = new THREE.Object3D();

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8dc8f0);
  scene.fog = new THREE.Fog(0x8dc8f0, 80, 400);

  var cvs = document.getElementById('c');
  renderer = new THREE.WebGLRenderer({canvas:cvs, antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  resizeRenderer();

  camera = new THREE.PerspectiveCamera(65, 1, 0.1, 1000);

  clock = new THREE.Clock();

  ambLight = new THREE.AmbientLight(0x90aac8, 0.7); scene.add(ambLight);
  sunLight = new THREE.DirectionalLight(0xfff4d0, 1.5);
  sunLight.position.set(80, 120, 60);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 600;
  sunLight.shadow.camera.left = -180; sunLight.shadow.camera.right = 180;
  sunLight.shadow.camera.top = 180; sunLight.shadow.camera.bottom = -180;
  sunLight.shadow.bias = -0.0006;
  scene.add(sunLight);
  scene.add(new THREE.HemisphereLight(0x8dc8f0, 0x2a4a18, 0.45));

  gridHelper = new THREE.GridHelper(TSIZE, 32, 0x2a3a2a, 0x1a2a1a);
  gridHelper.visible = false;
  scene.add(gridHelper);

  lp(20);
  // Build default atlases first, THEN terrain shader (avoids circular call)
  mkPerm(42);
  rebuildAllAtlases();   // atlasD/N/S/A now ready
  buildTerrain(128, 42, 30, 3.5);  // makeSplatShader reads atlases
  lp(55);
  buildWater();
  lp(65);

  treeGrp = new THREE.Group(); scene.add(treeGrp);
  initRocks();
  initGrass();
  lp(80);

  setupEvents();
  applyOrbit();
  setFog(25);
  setTOD(10);
  lp(100);

  setTimeout(function(){
    var ld = document.getElementById('loading');
    ld.style.opacity = '0';
    setTimeout(function(){ ld.remove(); }, 600);
  }, 400);

  updateStats();
  animate();
}

function lp(p){ document.getElementById('lb').style.width = p + '%'; }

function resizeRenderer(){
  var vp = document.getElementById('viewport');
  var w = vp.clientWidth, h = vp.clientHeight;
  if(w===0||h===0) return;
  renderer.setSize(w, h, false);
  if(camera){ camera.aspect = w/h; camera.updateProjectionMatrix(); }
}

// ================================================================
// TERRAIN
// ================================================================
function buildTerrain(segs, seed, maxH, rough) {
  segs = segs||128; seed = seed||42; maxH = maxH||30; rough = rough||3.5;
  if(terrain){ scene.remove(terrain); tGeo.dispose(); tMat.dispose(); terrain=null; }
  if(terrainWire){ scene.remove(terrainWire); terrainWire=null; }

  TSEGS = segs;
  mkPerm(seed);

  tGeo = new THREE.PlaneGeometry(TSIZE, TSIZE, TSEGS, TSEGS);
  tGeo.rotateX(-Math.PI / 2);

  var pos = tGeo.attributes.position;
  var N = pos.count;
  var heights = new Float32Array(N);
  var splat = new Float32Array(N * 4);
  var road = new Float32Array(N);

  for(var i=0; i<N; i++){
    var x = pos.getX(i) / TSIZE;
    var z = pos.getZ(i) / TSIZE;
    var h = fbm(x*rough + seed*0.01, z*rough + seed*0.01, 8, 2.0, 0.52);
    var dist = Math.sqrt(x*x + z*z) * 2.3;
    h *= Math.max(0, 1 - Math.pow(dist, 1.7));
    h *= maxH;
    pos.setY(i, h);
    heights[i] = h;
  }

  tGeo.setAttribute('height', new THREE.BufferAttribute(heights, 1));
  tGeo.setAttribute('road',   new THREE.BufferAttribute(road,    1));
  tGeo.setAttribute('splat',  new THREE.BufferAttribute(splat,   4));
  tGeo.computeVertexNormals();
  computeSplatAuto(maxH);

  tMat = makeSplatShader();
  terrain = new THREE.Mesh(tGeo, tMat);
  terrain.receiveShadow = true;
  scene.add(terrain);

  updateStats();
}

function computeSplatAuto(maxH) {
  var pos = tGeo.attributes.position;
  var splat = tGeo.attributes.splat;
  var norm = tGeo.attributes.normal;
  var N = pos.count;
  var wl = waterLevel;
  for(var i=0; i<N; i++){
    var h = pos.getY(i);
    var ny = norm.getY(i);
    var slope = 1 - Math.max(0, ny);
    var g=0, d=0, r=0, s=0;
    if     (h < wl+0.3)    { s=1; }
    else if(h < wl+3)      { s=0.4; d=0.6; }
    else if(slope > 0.55)  { r=1; }
    else if(slope > 0.28)  { r=0.5; d=0.5; }
    else if(h > maxH*0.72) { r=0.35; g=0.35; d=0.3; }
    else                   { g=0.72; d=0.18; r=0.1; }
    splat.setXYZW(i, g, d, r, s);
  }
  splat.needsUpdate = true;
}

// ================================================================
// TEXTURE ATLAS SYSTEM
// WebGL limit = 16 texture units max.
// Strategy: pack all 6 layers into ONE atlas per map type.
// Atlas layout: 3x2 grid (3 cols, 2 rows) = 6 layers.
// Sampler count: uAtlasD + uAtlasN + uAtlasS + uAtlasA = 4 units only.
// ================================================================

var ATLAS_COLS = 3;
var ATLAS_ROWS = 2;
var atlasD = null;   // diffuse  atlas texture (CanvasTexture rebuilt on upload)
var atlasN = null;   // normal   atlas
var atlasS = null;   // specular atlas
var atlasA = null;   // ao       atlas
var ATLAS_SIZE = 512;  // resolution of each tile inside atlas

function buildAtlas(userArr, defaultFn) {
  // defaultFn(col, row, ctx, tw, th) draws fallback into ctx
  var tw = ATLAS_SIZE, th = ATLAS_SIZE;
  var cvs = document.createElement('canvas');
  cvs.width  = tw * ATLAS_COLS;
  cvs.height = th * ATLAS_ROWS;
  var ctx = cvs.getContext('2d');

  for(var layer = 0; layer < 6; layer++) {
    var col = layer % ATLAS_COLS;
    var row = Math.floor(layer / ATLAS_COLS);
    var dx = col * tw, dy = row * th;

    if(userArr[layer] && userArr[layer].image) {
      ctx.drawImage(userArr[layer].image, dx, dy, tw, th);
    } else {
      // draw procedural fallback
      defaultFn(layer, col, row, ctx, dx, dy, tw, th);
    }
  }

  var tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Fallback colors per layer: grass, dirt, rock, sand, moss, snow
var LAYER_COLORS = [
  ['#286418','#3a8a28'],  // grass
  ['#5a3c18','#7a5a2a'],  // dirt
  ['#4a4840','#686460'],  // rock
  ['#a08840','#c0aa60'],  // sand
  ['#1e4a14','#2a6420'],  // moss
  ['#d0d8e8','#e8f0f8'],  // snow
];

function buildAtlasDiff() {
  return buildAtlas(userTex, function(layer, col, row, ctx, dx, dy, tw, th) {
    var c = LAYER_COLORS[layer];
    var grad = ctx.createLinearGradient(dx, dy, dx+tw, dy+th);
    grad.addColorStop(0, c[0]); grad.addColorStop(1, c[1]);
    ctx.fillStyle = grad; ctx.fillRect(dx, dy, tw, th);
    // Lightweight noise overlay (just fill rects, no arc calls)
    ctx.globalAlpha = 0.12;
    for(var i=0; i<80; i++) {
      var px=dx+Math.random()*tw, py=dy+Math.random()*th;
      var ps=2+Math.random()*4;
      ctx.fillStyle = Math.random()>0.5?'#ffffff':'#000000';
      ctx.fillRect(px,py,ps,ps);
    }
    ctx.globalAlpha = 1.0;
  });
}

function buildAtlasNorm() {
  return buildAtlas(userNorm, function(layer, col, row, ctx, dx, dy, tw, th) {
    // flat normal = (0.5, 0.5, 1.0) -> rgb(128, 128, 255)
    ctx.fillStyle = 'rgb(128,128,255)'; ctx.fillRect(dx, dy, tw, th);
  });
}

function buildAtlasSpec() {
  return buildAtlas(userSpec, function(layer, col, row, ctx, dx, dy, tw, th) {
    // default specular: low for grass/dirt/moss, medium for rock/sand, high for snow
    var brightness = [40, 30, 80, 70, 25, 200][layer];
    var v = brightness.toString(16).padStart(2,'0');
    ctx.fillStyle = '#'+v+v+v; ctx.fillRect(dx, dy, tw, th);
  });
}

function buildAtlasAO() {
  return buildAtlas(userAO, function(layer, col, row, ctx, dx, dy, tw, th) {
    // default AO = white (no occlusion)
    ctx.fillStyle = '#ffffff'; ctx.fillRect(dx, dy, tw, th);
  });
}

function rebuildAllAtlases() {
  // Just rebuild the atlas textures -- no shader/uniform calls here
  if(atlasD) atlasD.dispose();
  if(atlasN) atlasN.dispose();
  if(atlasS) atlasS.dispose();
  if(atlasA) atlasA.dispose();
  atlasD = buildAtlasDiff();
  atlasN = buildAtlasNorm();
  atlasS = buildAtlasSpec();
  atlasA = buildAtlasAO();
}

// ================================================================
// SPLAT SHADER  -- 4 atlas samplers (fits in 16 unit limit)
// ================================================================
function makeSplatShader() {
  var uvs     = +(document.getElementById('sl-uvs').value)     || 25;
  var nrmInt  = +(document.getElementById('sl-nrmint')  ? document.getElementById('sl-nrmint').value  : 10) / 10 || 1.0;
  var specPow = +(document.getElementById('sl-specpow') ? document.getElementById('sl-specpow').value : 32) || 32;
  var aoStr   = +(document.getElementById('sl-aostr')   ? document.getElementById('sl-aostr').value   : 5)  / 10 || 0.5;
  var bumpInt = +(document.getElementById('sl-bumpint') ? document.getElementById('sl-bumpint').value : 4)  / 10 || 0.4;

  return new THREE.ShaderMaterial({
    uniforms: {
      uAtlasD: { value: atlasD },   // diffuse  atlas  (unit 0)
      uAtlasN: { value: atlasN },   // normal   atlas  (unit 1)
      uAtlasS: { value: atlasS },   // specular atlas  (unit 2)
      uAtlasA: { value: atlasA },   // ao       atlas  (unit 3)
      // Which layers have user textures (for normal blend weight)
      uHasUserD: { value: new THREE.Vector4(userTex[0]?1:0,  userTex[1]?1:0,  userTex[2]?1:0,  userTex[3]?1:0) },
      uHasUserN: { value: new THREE.Vector4(userNorm[0]?1:0, userNorm[1]?1:0, userNorm[2]?1:0, userNorm[3]?1:0) },
      // Controls
      uUVS:     { value: uvs },
      uNrmInt:  { value: nrmInt },
      uSpecPow: { value: specPow },
      uAOStr:   { value: aoStr },
      uBumpInt: { value: bumpInt },
      uCamPos:  { value: new THREE.Vector3() },
      // Atlas layout constants
      uACols:   { value: ATLAS_COLS },
      uARows:   { value: ATLAS_ROWS },
    },

    vertexShader: [
      'attribute vec4 splat;',
      'attribute float road;',
      'varying vec4 vSP;',
      'varying float vRD;',
      'varying vec3 vN;',
      'varying vec3 vW;',
      'varying vec3 vTangent;',
      'varying vec3 vBitangent;',
      'void main(){',
      '  vSP=splat; vRD=road;',
      '  vN=normalize(normalMatrix*normal);',
      '  vec3 worldN=normalize((modelMatrix*vec4(normal,0.0)).xyz);',
      '  vec3 up=abs(worldN.y)>0.9?vec3(1,0,0):vec3(0,1,0);',
      '  vTangent=normalize(cross(up,worldN));',
      '  vBitangent=normalize(cross(worldN,vTangent));',
      '  vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz;',
      '  gl_Position=projectionMatrix*viewMatrix*wp;',
      '}'
    ].join(''),

    fragmentShader: [
      'uniform sampler2D uAtlasD, uAtlasN, uAtlasS, uAtlasA;',
      'uniform vec4 uHasUserD, uHasUserN;',
      'uniform float uUVS, uNrmInt, uSpecPow, uAOStr, uBumpInt;',
      'uniform vec3 uCamPos;',
      'uniform float uACols, uARows;',
      'varying vec4 vSP; varying float vRD;',
      'varying vec3 vN, vTangent, vBitangent, vW;',

      // ?? Atlas UV lookup ??????????????????????????????????????
      // layer 0..5 -> col=layer%3, row=floor(layer/3)
      // UV within tile scaled to atlas fraction
      'vec2 atlasUV(vec2 tileUV, float layer){',
      '  float col=mod(layer, uACols);',
      '  float row=floor(layer / uACols);',
      '  vec2 frac=vec2(1.0/uACols, 1.0/uARows);',
      '  vec2 base=vec2(col*frac.x, row*frac.y);',
      // clamp tileUV to 0..1 with small inset to avoid bleeding
      '  vec2 clamped=clamp(fract(tileUV), 0.001, 0.999);',
      '  return base + clamped*frac;',
      '}',

      // ?? Noise ????????????????????????????????????????????????
      'float h21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);}',
      'float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);',
      '  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}',
      'float fbm2(vec2 p){float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=a*n2(p);p*=2.1;a*=0.48;}return v;}',

      // ?? Sample atlas layer ???????????????????????????????????
      'vec4 smpLayer(sampler2D atlas, float layer, vec2 tileUV){',
      '  return texture2D(atlas, atlasUV(tileUV, layer));',
      '}',

      // ?? Splat-weighted atlas sample ??????????????????????????
      // Sample 4 dominant layers and blend by splat weights
      // layers 0=grass 1=dirt 2=rock 3=sand  (splat.rgba)
      // layers 4=moss  5=snow  (overlay)
      'vec3 splatBlendD(vec2 u, vec4 sp){',
      '  vec3 c0=smpLayer(uAtlasD,0.0,u).rgb;',
      '  vec3 c1=smpLayer(uAtlasD,1.0,u).rgb;',
      '  vec3 c2=smpLayer(uAtlasD,2.0,u).rgb;',
      '  vec3 c3=smpLayer(uAtlasD,3.0,u).rgb;',
      '  return c0*sp.r + c1*sp.g + c2*sp.b + c3*sp.a;',
      '}',
      'vec3 splatBlendN(vec2 u, vec4 sp){',
      '  vec3 n0=smpLayer(uAtlasN,0.0,u).rgb;',
      '  vec3 n1=smpLayer(uAtlasN,1.0,u).rgb;',
      '  vec3 n2=smpLayer(uAtlasN,2.0,u).rgb;',
      '  vec3 n3=smpLayer(uAtlasN,3.0,u).rgb;',
      '  return normalize(n0*sp.r + n1*sp.g + n2*sp.b + n3*sp.a);',
      '}',
      'float splatBlendS(vec2 u, vec4 sp){',
      '  float s0=smpLayer(uAtlasS,0.0,u).r;',
      '  float s1=smpLayer(uAtlasS,1.0,u).r;',
      '  float s2=smpLayer(uAtlasS,2.0,u).r;',
      '  float s3=smpLayer(uAtlasS,3.0,u).r;',
      '  return s0*sp.r + s1*sp.g + s2*sp.b + s3*sp.a;',
      '}',
      'float splatBlendA(vec2 u, vec4 sp){',
      '  float a0=smpLayer(uAtlasA,0.0,u).r;',
      '  float a1=smpLayer(uAtlasA,1.0,u).r;',
      '  float a2=smpLayer(uAtlasA,2.0,u).r;',
      '  float a3=smpLayer(uAtlasA,3.0,u).r;',
      '  return a0*sp.r + a1*sp.g + a2*sp.b + a3*sp.a;',
      '}',

      'void main(){',
      '  vec2 u = vW.xz / uUVS;',
      '  vec2 uYZ = vW.yz / uUVS;',

      // Normalize splat
      '  vec4 sp = vSP;',
      '  float tot = sp.r+sp.g+sp.b+sp.a + 0.0001; sp /= tot;',

      // Diffuse
      '  vec3 col = splatBlendD(u, sp);',

      // Moss overlay on flat grass areas
      '  float mf = sp.r * clamp(fbm2(u*12.0+1.7)-0.38, 0.0, 1.0) * 0.55;',
      '  vec3 moss = smpLayer(uAtlasD, 4.0, u).rgb;',
      '  col = mix(col, moss, mf);',

      // Snow overlay at altitude
      '  float sf = clamp((vW.y-22.0)/8.0, 0.0, 1.0) * clamp(vN.y-0.6, 0.0, 1.0) * 2.0;',
      '  vec3 snowCol = smpLayer(uAtlasD, 5.0, u).rgb;',
      '  col = mix(col, snowCol, clamp(sf, 0.0, 1.0));',

      // Road
      '  float roadBrightness = n2(u*40.0)*0.1 + 0.44;',
      '  col = mix(col, vec3(roadBrightness, roadBrightness*0.85, roadBrightness*0.6), clamp(vRD,0.0,1.0));',

      // ?? Normal map ??????????????????????????????????????????
      '  vec3 rawN = splatBlendN(u, sp);',
      '  vec3 tsN  = rawN * 2.0 - 1.0;',
      '  tsN.xy   *= uNrmInt;',
      '  tsN       = normalize(tsN);',
      '  mat3 TBN  = mat3(normalize(vTangent), normalize(vBitangent), normalize(vN));',
      '  vec3 N    = normalize(TBN * tsN);',
      // Blend: when no user normal maps loaded, rely on proc bump
      '  float hasN = max(max(uHasUserN.x, uHasUserN.y), max(uHasUserN.z, uHasUserN.w));',
      '  N = mix(vN, N, hasN);',

      // Procedural bump (active when no normal maps loaded)
      '  float bx = fbm2(u*20.0+vec2(0.1,0.0)) - fbm2(u*20.0-vec2(0.1,0.0));',
      '  float bz = fbm2(u*20.0+vec2(0.0,0.1)) - fbm2(u*20.0-vec2(0.0,0.1));',
      '  vec3 procN = normalize(vN + vec3(bx, 0.0, bz) * uBumpInt);',
      '  N = normalize(mix(N, procN, 1.0-hasN));',

      // ?? Lighting ????????????????????????????????????????????
      '  vec3 L = normalize(vec3(0.65, 1.0, 0.45));',
      '  float diff = max(dot(N, L), 0.0);',
      '  float halfL = diff * 0.5 + 0.5;',

      // AO
      '  float aoVal = splatBlendA(u, sp);',
      '  aoVal = mix(0.5+0.5*vN.y, aoVal, uAOStr);',

      // Specular Blinn-Phong
      '  vec3 V = normalize(uCamPos - vW);',
      '  vec3 H = normalize(L + V);',
      '  float specVal = splatBlendS(u, sp);',
      '  float specLight = pow(max(dot(N,H), 0.0), max(1.0,uSpecPow)) * specVal;',

      // Final
      '  vec3 ambient  = col * 0.22;',
      '  vec3 diffuse  = col * halfL * 0.78;',
      '  vec3 specular = vec3(specLight) * 0.45;',
      '  vec3 final    = (ambient + diffuse + specular) * aoVal;',
      '  gl_FragColor  = vec4(clamp(final, 0.0, 1.0), 1.0);',
      '}'
    ].join(''),
  });
}
// ================================================================
// WATER -- normal map generator + full param control
// ================================================================
function makeWaterNormalTexture() {
  var res   = +(document.getElementById('sel-wnres') ? document.getElementById('sel-wnres').value : 128);
  var oct   = +(document.getElementById('sl-woct')   ? document.getElementById('sl-woct').value   : 4);
  var rough = +(document.getElementById('sl-wrough') ? document.getElementById('sl-wrough').value  : 8) / 10;

  var cvs = document.createElement('canvas');
  cvs.width = res; cvs.height = res;
  var ctx = cvs.getContext('2d');
  var id  = ctx.createImageData(res, res);
  var freq = rough * 4.0;
  for(var y=0; y<res; y++) {
    for(var x=0; x<res; x++) {
      var fx = x / res * freq, fy = y / res * freq;
      var eps = 1.0 / res * freq;
      var hC  = fbm(fx,       fy,       oct, 2.1, 0.52);
      var hPX = fbm(fx + eps, fy,       oct, 2.1, 0.52);
      var hPY = fbm(fx,       fy + eps, oct, 2.1, 0.52);
      var dX = (hPX - hC) / eps;
      var dY = (hPY - hC) / eps;
      var nx = Math.round((-dX * 0.5 + 0.5) * 255);
      var ny2 = Math.round((-dY * 0.5 + 0.5) * 255);
      var i2 = (y * res + x) * 4;
      id.data[i2  ] = Math.max(0, Math.min(255, nx));
      id.data[i2+1] = Math.max(0, Math.min(255, ny2));
      id.data[i2+2] = 255;
      id.data[i2+3] = 255;
    }
  }
  ctx.putImageData(id, 0, 0);
  var tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildWater() {
  if(waterMesh){ scene.remove(waterMesh); waterMesh = null; }

  var waterGeo = new THREE.PlaneGeometry(TSIZE * 1.5, TSIZE * 1.5);
  var alpha      = +(document.getElementById('sl-walpha') ? document.getElementById('sl-walpha').value : 88) / 100;
  var dist       = +(document.getElementById('sl-wdist')  ? document.getElementById('sl-wdist').value  : 35) / 10;
  var wsize      = +(document.getElementById('sl-wsize')  ? document.getElementById('sl-wsize').value  : 15) / 10;
  var shallowHex = document.getElementById('col-wshallow') ? document.getElementById('col-wshallow').value : '#1a6a8a';
  var deepHex    = document.getElementById('col-wdeep')    ? document.getElementById('col-wdeep').value    : '#0a2a4a';
  var sunHex     = document.getElementById('col-wsun')     ? document.getElementById('col-wsun').value     : '#ffffff';

  waterMesh = new Water(waterGeo, {
    textureWidth:    512,
    textureHeight:   512,
    waterNormals:    makeWaterNormalTexture(),
    alpha:           alpha,
    sunDirection:    sunLight.position.clone().normalize(),
    sunColor:        new THREE.Color(sunHex).getHex(),
    waterColor:      new THREE.Color(deepHex).getHex(),
    distortionScale: dist,
    size:            wsize,
    fog:             !!scene.fog,
  });

  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = waterLevel;
  scene.add(waterMesh);
  waterU = waterMesh.material.uniforms;
}

function rebuildWaterNormals() {
  if(!waterU || !waterU.normalSampler) { buildWater(); return; }
  if(waterU.normalSampler.value) waterU.normalSampler.value.dispose();
  waterU.normalSampler.value = makeWaterNormalTexture();
  applyWaterParams();
}

function setWaterLevel(v) {
  waterLevel = v;
  if(waterMesh) waterMesh.position.y = v;
}

function applyWaterParams() {
  if(!waterU) return;
  var alpha  = +(document.getElementById('sl-walpha').value)  / 100;
  var dist   = +(document.getElementById('sl-wdist').value)   / 10;
  var wsize  = +(document.getElementById('sl-wsize').value)   / 10;
  var deepHex    = document.getElementById('col-wdeep').value;
  var sunHex     = document.getElementById('col-wsun').value;
  if(waterU.alpha)           waterU.alpha.value           = alpha;
  if(waterU.waterColor)      waterU.waterColor.value      = new THREE.Color(deepHex);
  if(waterU.distortionScale) waterU.distortionScale.value = dist;
  if(waterU.size)            waterU.size.value            = wsize;
  if(waterU.sunColor)        waterU.sunColor.value        = new THREE.Color(sunHex);
  if(waterU.sunDirection)    waterU.sunDirection.value.copy(sunLight.position).normalize();
  if(waterMesh && waterMesh.material) {
    waterMesh.material.opacity = alpha;
    waterMesh.material.transparent = true;
  }
}

function updateWaterColor(){ applyWaterParams(); }

// ================================================================
// INSTANCING
// ================================================================
function initRocks(){
  var rg = buildRockGeo();
  rockInst = new THREE.InstancedMesh(rg, new THREE.MeshLambertMaterial({color:0x7a7870}), MAX_ROCKS);
  rockInst.castShadow = true; rockInst.receiveShadow = true; rockInst.count = 0;
  scene.add(rockInst);
}
function buildRockGeo(){
  var g = new THREE.IcosahedronGeometry(1, 1);
  var p = g.attributes.position;
  var rng = lcg(777);
  for(var i=0; i<p.count; i++){
    p.setX(i, p.getX(i)*(0.6+rng()*0.8));
    p.setY(i, p.getY(i)*(0.38+rng()*0.5));
    p.setZ(i, p.getZ(i)*(0.6+rng()*0.8));
  }
  g.computeVertexNormals();
  return g;
}
function initGrass(){
  var gg = buildGrassGeo();
  grassInst = new THREE.InstancedMesh(gg, new THREE.MeshBasicMaterial({color:0x386818, side:THREE.DoubleSide}), MAX_GRASS);
  grassInst.count = 0;
  scene.add(grassInst);
}
function buildGrassGeo(){
  var g = new THREE.BufferGeometry();
  var v=[], uv=[], W=0.32, H=0.6;
  for(var a=0;a<3;a++){
    var ang=a*Math.PI/3, cx=Math.cos(ang)*W, cz=Math.sin(ang)*W;
    v.push(-cx,0,-cz, cx,0,cz, cx,H,cz, -cx,0,-cz, cx,H,cz, -cx,H,-cz);
    uv.push(0,0,1,0,1,1, 0,0,1,1,0,1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv',       new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function spawnTree(x, y, z, type, scale){
  if(treeData[type].length >= MAX_TREES/4) return;
  treeData[type].push({x:x, y:y, z:z, scale:scale, rot:Math.random()*Math.PI*2});
  rebuildTreeType(type);
  updateStats();
}
function rebuildTreeType(type){
  var toRemove = [];
  for(var i=0;i<treeGrp.children.length;i++){
    if(treeGrp.children[i].userData.tt===type) toRemove.push(treeGrp.children[i]);
  }
  toRemove.forEach(function(c){treeGrp.remove(c);});

  var data = treeData[type];
  if(!data.length) return;

  function addInst(geo, mat, setFn){
    var inst = new THREE.InstancedMesh(geo, mat, data.length);
    inst.castShadow = true; inst.userData.tt = type;
    for(var i=0;i<data.length;i++){
      setFn(data[i], i);
      _D.updateMatrix();
      inst.setMatrixAt(i, _D.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    treeGrp.add(inst);
  }

  if(type==='pine'){
    var cones = [
      {r:1.55,h:3.4,col:0x174917,oy:3.8},
      {r:1.1, h:2.4,col:0x1a5a1a,oy:5.5},
      {r:0.7, h:1.8,col:0x1e641e,oy:6.9},
    ];
    cones.forEach(function(c){
      addInst(
        new THREE.ConeGeometry(c.r, c.h, 8),
        new THREE.MeshLambertMaterial({color:c.col}),
        function(d){ _D.position.set(d.x, d.y+c.oy*d.scale, d.z); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
      );
    });
    addInst(
      new THREE.CylinderGeometry(0.11, 0.22, 2.8, 6),
      new THREE.MeshLambertMaterial({color:0x3d2810}),
      function(d){ _D.position.set(d.x, d.y+1.4*d.scale, d.z); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
    );
  } else if(type==='oak'){
    var clusters = [[0,4.2,0,2.2],[1.2,3.6,0.9,1.4],[-1.0,3.8,-0.7,1.3],[0.5,5.0,-0.9,1.5],[-0.5,4.4,0.8,1.2]];
    var cols = [0x1e641e,0x226e22,0x1a5e18,0x247224,0x1c621c];
    clusters.forEach(function(c, ci){
      var ox=c[0],oy=c[1],oz=c[2],r=c[3];
      addInst(
        new THREE.SphereGeometry(r, 7, 6),
        new THREE.MeshLambertMaterial({color:cols[ci]}),
        function(d){ _D.position.set(d.x+ox*d.scale, d.y+oy*d.scale, d.z+oz*d.scale); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
      );
    });
    addInst(
      new THREE.CylinderGeometry(0.15, 0.28, 3.2, 7),
      new THREE.MeshLambertMaterial({color:0x4a3018}),
      function(d){ _D.position.set(d.x, d.y+1.6*d.scale, d.z); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
    );
  } else if(type==='palm'){
    addInst(
      new THREE.CylinderGeometry(0.1, 0.18, 6.5, 6),
      new THREE.MeshLambertMaterial({color:0x7a6040}),
      function(d){ _D.position.set(d.x, d.y+3.25*d.scale, d.z); _D.rotation.set(0.08,d.rot,0.04); _D.scale.setScalar(d.scale); }
    );
    for(var fi=0;fi<8;fi++){
      (function(fa){
        addInst(
          new THREE.ConeGeometry(0.12, 2.4, 4),
          new THREE.MeshLambertMaterial({color:0x1a5a14}),
          function(d){ _D.position.set(d.x+Math.cos(fa+d.rot)*1.8*d.scale, d.y+6.8*d.scale, d.z+Math.sin(fa+d.rot)*1.8*d.scale); _D.rotation.set(Math.PI/2.3,fa+d.rot,0); _D.scale.setScalar(d.scale*0.9); }
        );
      })(fi/8*Math.PI*2);
    }
  } else if(type==='birch'){
    addInst(
      new THREE.CylinderGeometry(0.09, 0.16, 4.5, 6),
      new THREE.MeshLambertMaterial({color:0xd0c8b8}),
      function(d){ _D.position.set(d.x, d.y+2.25*d.scale, d.z); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
    );
    [[0,4.8,0,1.4],[0.7,4.2,0.5,1.0],[-0.6,4.4,-0.4,0.9],[0,5.8,0,1.1]].forEach(function(c){
      var ox=c[0],oy=c[1],oz=c[2],r=c[3];
      addInst(
        new THREE.SphereGeometry(r, 6, 5),
        new THREE.MeshLambertMaterial({color:0xc8e8a0}),
        function(d){ _D.position.set(d.x+ox*d.scale, d.y+oy*d.scale, d.z+oz*d.scale); _D.rotation.set(0,d.rot,0); _D.scale.setScalar(d.scale); }
      );
    });
  }
}

function spawnRock(x, y, z, scale){
  if(rockData.length >= MAX_ROCKS) return;
  var i = rockData.length;
  rockData.push({x:x, y:y, z:z, scale:scale});
  _D.position.set(x, y+scale*0.3, z);
  _D.rotation.set(Math.random()*0.5, Math.random()*Math.PI*2, Math.random()*0.4);
  _D.scale.set(scale, scale*(0.38+Math.random()*0.42), scale*(0.6+Math.random()*0.55));
  _D.updateMatrix();
  rockInst.setMatrixAt(i, _D.matrix);
  rockInst.count = rockData.length;
  rockInst.instanceMatrix.needsUpdate = true;
  updateStats();
}

function spawnGrass(x, y, z){
  if(grassData.length >= MAX_GRASS) return;
  var i = grassData.length;
  grassData.push({x:x, y:y, z:z});
  var s = 0.45 + Math.random()*0.85;
  _D.position.set(x, y, z);
  _D.rotation.y = Math.random()*Math.PI*2;
  _D.scale.setScalar(s);
  _D.updateMatrix();
  grassInst.setMatrixAt(i, _D.matrix);
  grassInst.count = grassData.length;
  grassInst.instanceMatrix.needsUpdate = true;
}

// ================================================================
// SCULPT
// ================================================================
function saveUndo(){
  var pos = tGeo.attributes.position;
  undoStack.push(new Float32Array(pos.array));
  if(undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack = [];
}
function undo(){
  if(!undoStack.length) return;
  redoStack.push(new Float32Array(tGeo.attributes.position.array));
  tGeo.attributes.position.array.set(undoStack.pop());
  tGeo.attributes.position.needsUpdate = true;
  tGeo.computeVertexNormals();
}
function redo(){
  if(!redoStack.length) return;
  undoStack.push(new Float32Array(tGeo.attributes.position.array));
  tGeo.attributes.position.array.set(redoStack.pop());
  tGeo.attributes.position.needsUpdate = true;
  tGeo.computeVertexNormals();
}

function brushFalloff(t, shape) {
  var f;
  switch(shape) {
    case 'smooth':  f=Math.pow(1-t,2.5); break;
    case 'linear':  f=1-t; break;
    case 'sharp':   f=Math.pow(1-t,0.5); break;
    case 'flat':    f=t<0.7?1.0:Math.pow(1-(t-0.7)/0.3,2); break;
    case 'sphere':  f=Math.sqrt(Math.max(0,1-t*t)); break;
    case 'pyramid': f=1-t; break;
    case 'cliff':   f=t<0.5?1.0:0.0; break;
    case 'noise':   f=Math.pow(1-t,2)*(0.6+0.4*Math.sin(t*12.0+Date.now()*0.003)); break;
    case 'crater':  f=t<0.15?-0.8:(t<0.4?Math.pow((t-0.15)/0.25,1.5):Math.pow(1-t,2.5)*0.6); break;
    default:        f=Math.pow(1-t,2);
  }
  return Math.max(-1, f);
}

function sculpt(hit){
  var pos = tGeo.attributes.position;
  var splat = tGeo.attributes.splat;
  var road = tGeo.attributes.road;
  var N = pos.count;
  var r2 = BR*BR;
  var str = BS*0.06;
  var bShape = document.getElementById('sel-brush').value;

  for(var i=0; i<N; i++){
    var x=pos.getX(i), z=pos.getZ(i);
    var d2=(x-hit.x)*(x-hit.x)+(z-hit.z)*(z-hit.z);
    if(d2>r2) continue;
    var t=d2/r2;
    var fall;
    if(bShape==='smooth')     fall = Math.pow(1-t, 2.5);
    else if(bShape==='sharp') fall = 1-t;
    else                      fall = t<0.7 ? 1 : 0;
    fall = Math.max(0, fall);

    var y = pos.getY(i);
    if     (tool==='up')     pos.setY(i, y + str*fall);
    else if(tool==='down')   pos.setY(i, y - str*fall);
    else if(tool==='smooth') pos.setY(i, y + (avgH(i,pos)-y)*0.3*fall);
    else if(tool==='flat')   pos.setY(i, y + (flatTarget-y)*0.25*fall);
    else if(tool==='road'){
      road.setX(i, Math.min(1, road.getX(i)+fall*0.2));
      pos.setY(i, y + (avgH(i,pos)-y)*0.08*fall);
    }
    else if(tool==='paint')  paintSplat(i, splat, fall);
    else if(tool==='stamp'){
      var n = fbm(x*0.08, z*0.08, 4);
      pos.setY(i, y + n*str*fall*2);
    }
  }
  pos.needsUpdate=true; splat.needsUpdate=true; road.needsUpdate=true;
  tGeo.computeVertexNormals();
}

function avgH(idx, pos){
  var w=TSEGS+1, r=Math.floor(idx/w), c=idx%w;
  var sum=0, cnt=0;
  [[-1,0],[1,0],[0,-1],[0,1]].forEach(function(d){
    var r2=r+d[0], c2=c+d[1];
    if(r2>=0&&r2<=TSEGS&&c2>=0&&c2<=TSEGS){ sum+=pos.getY(r2*w+c2); cnt++; }
  });
  return cnt ? sum/cnt : pos.getY(idx);
}

function paintSplat(i, sp, fall){
  var str2 = 0.08*fall;
  var g=sp.getX(i), d=sp.getY(i), r=sp.getZ(i), s=sp.getW(i);
  if(activeTex===0){ var v=Math.min(1,g+str2),df=v-g; g=v; d=Math.max(0,d-df*0.4); r=Math.max(0,r-df*0.3); s=Math.max(0,s-df*0.3); }
  else if(activeTex===1){ var v=Math.min(1,d+str2),df=v-d; d=v; g=Math.max(0,g-df*0.4); r=Math.max(0,r-df*0.3); s=Math.max(0,s-df*0.3); }
  else if(activeTex===2){ var v=Math.min(1,r+str2),df=v-r; r=v; g=Math.max(0,g-df*0.35); d=Math.max(0,d-df*0.35); s=Math.max(0,s-df*0.3); }
  else if(activeTex===3){ var v=Math.min(1,s+str2),df=v-s; s=v; g=Math.max(0,g-df*0.35); d=Math.max(0,d-df*0.35); r=Math.max(0,r-df*0.3); }
  else                  { var v=Math.min(1,g+str2),df=v-g; g=v; d=Math.max(0,d-df*0.5); r=Math.max(0,r-df*0.3); s=Math.max(0,s-df*0.2); }
  sp.setXYZW(i, g, d, r, s);
}

function getH(wx, wz){
  if(!tGeo) return 0;
  var p=tGeo.attributes.position, half=TSIZE/2;
  var gx=Math.max(0,Math.min(TSEGS,Math.round((wx+half)/TSIZE*TSEGS)));
  var gz=Math.max(0,Math.min(TSEGS,Math.round((wz+half)/TSIZE*TSEGS)));
  return p.getY(gz*(TSEGS+1)+gx)||0;
}

// ================================================================
// TOOL RAYCAST
// ================================================================
function castTool(e){
  var vp=document.getElementById('viewport');
  var rect=vp.getBoundingClientRect();
  mouse.x=((e.clientX-rect.left)/rect.width)*2-1;
  mouse.y=-((e.clientY-rect.top)/rect.height)*2+1;
  raycaster.setFromCamera(mouse, camera);
  var hits=raycaster.intersectObject(terrain);
  if(!hits.length) return;
  var pt=hits[0].point;

  document.getElementById('sb-pos').textContent=pt.x.toFixed(1)+', '+pt.y.toFixed(1)+', '+pt.z.toFixed(1);
  document.getElementById('sb-h').textContent=pt.y.toFixed(2);

  if(['up','down','smooth','flat','road','paint','stamp'].includes(tool)){
    sculpt(pt);
  } else if(tool==='tree'){
    var type=document.getElementById('sel-tree').value;
    var sc=+document.getElementById('sl-ts').value/10;
    var vr=+document.getElementById('sl-tv').value/10;
    spawnTree(pt.x, getH(pt.x,pt.z), pt.z, type, Math.max(0.3, sc+(Math.random()-0.5)*vr));
  } else if(tool==='rock'){
    var sz=+document.getElementById('sl-rs2').value/5;
    spawnRock(pt.x, getH(pt.x,pt.z), pt.z, sz);
  } else if(tool==='grass'){
    var cnt=Math.max(1, Math.round(BR*0.8));
    for(var i=0;i<cnt;i++){
      var ox=(Math.random()-0.5)*BR*2, oz=(Math.random()-0.5)*BR*2;
      spawnGrass(pt.x+ox, getH(pt.x+ox,pt.z+oz), pt.z+oz);
    }
  } else if(tool==='erase'){
    eraseAt(pt, BR);
  }
}

function eraseAt(pt, r){
  var r2=r*r;
  function filt(a){ return a.filter(function(d){return (d.x-pt.x)*(d.x-pt.x)+(d.z-pt.z)*(d.z-pt.z)>r2;}); }
  rockData=filt(rockData); rockInst.count=0;
  rockData.forEach(function(d,i){
    _D.position.set(d.x,d.y+d.scale*0.3,d.z); _D.rotation.y=0;
    _D.scale.set(d.scale,d.scale*0.4,d.scale*0.7); _D.updateMatrix();
    rockInst.setMatrixAt(i,_D.matrix); rockInst.count=i+1;
  });
  rockInst.instanceMatrix.needsUpdate=true;
  grassData=filt(grassData); grassInst.count=0;
  grassData.forEach(function(d,i){
    _D.position.set(d.x,d.y,d.z); _D.scale.setScalar(0.6); _D.updateMatrix();
    grassInst.setMatrixAt(i,_D.matrix); grassInst.count=i+1;
  });
  grassInst.instanceMatrix.needsUpdate=true;
  ['pine','oak','palm','birch'].forEach(function(t){
    var b=treeData[t].length; treeData[t]=filt(treeData[t]);
    if(treeData[t].length!==b) rebuildTreeType(t);
  });
  updateStats();
}

// ================================================================
// EVENTS
// ================================================================
function setupEvents(){
  var vp=document.getElementById('viewport');

  vp.addEventListener('mousedown', function(e){
    if(e.button===2){ drag.on=true; drag.btn=2; drag.x=e.clientX; drag.y=e.clientY; return; }
    if(e.button===1){ drag.on=true; drag.btn=1; drag.x=e.clientX; drag.y=e.clientY; return; }
    if(e.button===0){
      if(camMode==='orbit'){
        if(['up','down','smooth','flat','road','stamp'].includes(tool)) saveUndo();
        isDown=true; castTool(e);
      } else {
        vp.requestPointerLock();
      }
    }
  });

  vp.addEventListener('mousemove', function(e){
    var rect=vp.getBoundingClientRect();
    var br=document.getElementById('brush-ring');
    br.style.display='block';
    br.style.left=(e.clientX-rect.left)+'px';
    br.style.top=(e.clientY-rect.top)+'px';
    var bpx=Math.max(8, BR*3.5);
    br.style.width=bpx+'px'; br.style.height=bpx+'px';

    if(drag.on && drag.btn===2 && camMode==='orbit'){
      orb.theta -= (e.clientX-drag.x)*0.005;
      orb.phi = Math.max(0.05, Math.min(1.48, orb.phi+(e.clientY-drag.y)*0.004));
      drag.x=e.clientX; drag.y=e.clientY; applyOrbit();
    }
    if(drag.on && drag.btn===1 && camMode==='orbit'){
      var dx=(e.clientX-drag.x)*0.08, dz=(e.clientY-drag.y)*0.08;
      var cos_=Math.cos(orb.theta), sin_=Math.sin(orb.theta);
      orb.tx -= cos_*dx - sin_*dz; orb.tz -= sin_*dx + cos_*dz;
      drag.x=e.clientX; drag.y=e.clientY; applyOrbit();
    }
    if(document.pointerLockElement===vp){
      var dx=e.movementX, dy=e.movementY;
      if(camMode==='fly'){
        fly_.yaw -= dx*0.002;
        fly_.pitch = Math.max(-1.4, Math.min(1.4, fly_.pitch-dy*0.002));
      } else if(camMode==='third'){
        thi.yaw -= dx*0.003;
        thi.pitch = Math.max(0.05, Math.min(1.45, thi.pitch+dy*0.002));
      }
    }
    if(isDown && camMode==='orbit') castTool(e);
  });

  vp.addEventListener('mouseleave', function(){ document.getElementById('brush-ring').style.display='none'; });
  vp.addEventListener('mouseup', function(e){ if(e.button===2||e.button===1) drag.on=false; if(e.button===0) isDown=false; });
  vp.addEventListener('wheel', function(e){
    if(camMode==='orbit'){ orb.r=Math.max(5,Math.min(350,orb.r+e.deltaY*0.08)); applyOrbit(); }
    e.preventDefault();
  }, {passive:false});
  vp.addEventListener('contextmenu', function(e){ e.preventDefault(); });

  document.addEventListener('pointerlockchange', function(){
    var locked = document.pointerLockElement === vp;
    document.getElementById('xhair').style.display = locked?'block':'none';
  });

  window.addEventListener('keydown', function(e){
    keys[e.code]=true;
    if(e.code==='KeyF' && !e.ctrlKey) setCam('fly');
    if(e.code==='KeyT' && !e.ctrlKey) setCam('third');
    if(e.code==='KeyO') setCam('orbit');
    if(e.code==='Escape'){ if(document.pointerLockElement) document.exitPointerLock(); closeModal(); }
    if((e.ctrlKey||e.metaKey) && e.code==='KeyZ'){ e.preventDefault(); undo(); }
    if((e.ctrlKey||e.metaKey) && e.code==='KeyY'){ e.preventDefault(); redo(); }
    var tmap={'Digit1':'up','Digit2':'down','Digit3':'smooth','Digit4':'flat','Digit5':'road','Digit6':'tree','Digit7':'rock','Digit8':'grass','Digit9':'erase'};
    if(tmap[e.code]) setTool(tmap[e.code]);
  });
  window.addEventListener('keyup', function(e){ keys[e.code]=false; });
  window.addEventListener('resize', resizeRenderer);
}

// ================================================================
// CAMERA
// ================================================================
function applyOrbit(){
  if(camMode!=='orbit') return;
  camera.position.set(
    orb.tx + orb.r*Math.sin(orb.phi)*Math.sin(orb.theta),
    orb.ty + orb.r*Math.cos(orb.phi),
    orb.tz + orb.r*Math.sin(orb.phi)*Math.cos(orb.theta)
  );
  camera.lookAt(orb.tx, orb.ty, orb.tz);
  document.getElementById('inf-cam').textContent=camera.position.x.toFixed(0)+','+camera.position.y.toFixed(0)+','+camera.position.z.toFixed(0);
}

function updateFly(dt){
  var spd=keys['ShiftLeft']?40:16;
  var cy=Math.cos(fly_.yaw), sy=Math.sin(fly_.yaw);
  var cp=Math.cos(fly_.pitch), sp=Math.sin(fly_.pitch);
  var fwd=new THREE.Vector3(-sy*cp, sp, -cy*cp).normalize();
  var right=new THREE.Vector3(cy, 0, -sy).normalize();
  if(keys['KeyW']) fly_.pos.addScaledVector(fwd,  spd*dt);
  if(keys['KeyS']) fly_.pos.addScaledVector(fwd, -spd*dt);
  if(keys['KeyA']) fly_.pos.addScaledVector(right,-spd*dt);
  if(keys['KeyD']) fly_.pos.addScaledVector(right, spd*dt);
  if(keys['KeyE']||keys['Space']) fly_.pos.y += spd*dt;
  if(keys['KeyQ']) fly_.pos.y -= spd*dt;
  camera.position.copy(fly_.pos);
  camera.lookAt(fly_.pos.clone().add(fwd));
}

function updateThird(dt){
  var spd=12;
  var cy=Math.cos(thi.yaw), sy=Math.sin(thi.yaw);
  var fwd=new THREE.Vector3(-sy,0,-cy).normalize();
  var right=new THREE.Vector3(cy,0,-sy).normalize();
  if(keys['KeyW']) thi.tgt.addScaledVector(fwd,  spd*dt);
  if(keys['KeyS']) thi.tgt.addScaledVector(fwd, -spd*dt);
  if(keys['KeyA']) thi.tgt.addScaledVector(right,-spd*dt);
  if(keys['KeyD']) thi.tgt.addScaledVector(right, spd*dt);
  thi.tgt.y = getH(thi.tgt.x, thi.tgt.z) + 2;
  camera.position.set(
    thi.tgt.x + Math.sin(thi.yaw)*Math.cos(thi.pitch)*thi.dist,
    thi.tgt.y + Math.sin(thi.pitch)*thi.dist,
    thi.tgt.z + Math.cos(thi.yaw)*Math.cos(thi.pitch)*thi.dist
  );
  camera.lookAt(thi.tgt);
}

function setCam(m){
  camMode=m;
  document.querySelectorAll('.ttb').forEach(function(b){b.classList.remove('on');});
  var el=document.getElementById('tb-'+m); if(el) el.classList.add('on');
  document.getElementById('sb-cam') && (document.getElementById('sb-cam').textContent=m);
  var hints={orbit:'RMB: rotar | MMB: pan | Scroll: zoom | LMB: ferramenta',
    fly:'LMB ativar | WASD mover | E/Q subir/descer | O: orbita',
    third:'LMB ativar | WASD mover | Mouse rotar | O: orbita'};
  document.getElementById('caminfo').innerHTML='CAM: '+m.toUpperCase()+'<br>'+hints[m];
  if(m==='orbit'){ if(document.pointerLockElement) document.exitPointerLock(); applyOrbit(); }
  if(m==='fly') fly_.pos.copy(camera.position);
  document.getElementById('xhair').style.display='none';
}

// ================================================================
// ENVIRONMENT
// ================================================================
function setTOD(h){
  document.getElementById('vtod').textContent=Math.floor(h)+'h';
  var ang=(h/24)*Math.PI*2-Math.PI/2;
  sunLight.position.set(Math.cos(ang)*150, Math.sin(ang)*150, 70);
  sunLight.intensity = Math.max(0,Math.sin(ang))*1.8;
  var day=new THREE.Color(0x8dc8f0), sunset=new THREE.Color(0xff7030), night=new THREE.Color(0x07091a);
  var sky;
  if(h<5||h>21) sky=night;
  else if(h<7)  sky=night.clone().lerp(sunset,(h-5)/2);
  else if(h<9)  sky=sunset.clone().lerp(day,(h-7)/2);
  else if(h<18) sky=day;
  else if(h<20) sky=day.clone().lerp(sunset,(h-18)/2);
  else           sky=sunset.clone().lerp(night,(h-20)/2);
  scene.background=sky; scene.fog.color=sky;
  ambLight.intensity=0.15+Math.max(0,Math.sin(ang))*0.6;
}
function setFog(v){
  document.getElementById('vfog').textContent=v;
  scene.fog.near=60+(100-v)*1.8; scene.fog.far=200+(100-v)*3;
}

// ================================================================
// TEXTURE UPLOAD
// ================================================================
function uploadTex(e, slot){ e.stopPropagation(); texPendingSlot=slot; document.getElementById('fi-tex').click(); }
function onTexFile(input){
  if(!input.files[0]) return;
  var slot=texPendingSlot, mapType=texPendingMap||'diff';
  var reader=new FileReader();
  reader.onload=function(ev){
    var img=new Image();
    img.onload=function(){
      var tex=new THREE.Texture(img);
      tex.wrapS=tex.wrapT=THREE.RepeatWrapping; tex.needsUpdate=true;
      if(mapType==='diff')      userTex[slot]=tex;
      else if(mapType==='norm') userNorm[slot]=tex;
      else if(mapType==='spec') userSpec[slot]=tex;
      else if(mapType==='ao')   userAO[slot]=tex;
      applyTexUniforms();
      updateLayerThumbs(activeTexLayer);
    };
    img.src=ev.target.result;
  };
  reader.readAsDataURL(input.files[0]); input.value='';
}
function applyTexUniforms(){
  // Rebuild atlases then push new textures to shader uniforms
  rebuildAllAtlases();
  pushAtlasUniforms();
}
function pushAtlasUniforms(){
  if(!tMat||!tMat.uniforms) return;
  var u=tMat.uniforms;
  if(u.uAtlasD) u.uAtlasD.value = atlasD;
  if(u.uAtlasN) u.uAtlasN.value = atlasN;
  if(u.uAtlasS) u.uAtlasS.value = atlasS;
  if(u.uAtlasA) u.uAtlasA.value = atlasA;
  if(u.uHasUserD) u.uHasUserD.value.set(userTex[0]?1:0, userTex[1]?1:0, userTex[2]?1:0, userTex[3]?1:0);
  if(u.uHasUserN) u.uHasUserN.value.set(userNorm[0]?1:0,userNorm[1]?1:0,userNorm[2]?1:0,userNorm[3]?1:0);
  tMat.needsUpdate=true;
}
function updateTexScale(){
  var v=+document.getElementById('sl-uvs').value;
  document.getElementById('vuv').textContent=v;
  if(tMat&&tMat.uniforms&&tMat.uniforms.uUVS) tMat.uniforms.uUVS.value=v;
  updateShaderQuality();
}

// ================================================================
// HEIGHTMAP
// ================================================================
function importHeightmap(){ document.getElementById('fi-hmap').click(); }
function onHmapFile(input){
  if(!input.files[0]) return;
  var reader=new FileReader();
  reader.onload=function(ev){
    var img=new Image();
    img.onload=function(){
      var cvs=document.createElement('canvas'); cvs.width=img.width; cvs.height=img.height;
      var ctx=cvs.getContext('2d'); ctx.drawImage(img,0,0);
      var px=ctx.getImageData(0,0,img.width,img.height).data;
      var pos=tGeo.attributes.position; var N=pos.count; var maxH=30;
      for(var i=0;i<N;i++){
        var gx=Math.floor((i%(TSEGS+1))/TSEGS*img.width);
        var gz=Math.floor(Math.floor(i/(TSEGS+1))/TSEGS*img.height);
        var idx=(gz*img.width+gx)*4;
        pos.setY(i, (px[idx]/255)*maxH);
      }
      pos.needsUpdate=true; tGeo.computeVertexNormals(); computeSplatAuto(maxH);
    };
    img.src=ev.target.result;
  };
  reader.readAsDataURL(input.files[0]); input.value='';
}
function exportHeightmap(){
  var pos=tGeo.attributes.position; var R=TSEGS+1;
  var cvs=document.createElement('canvas'); cvs.width=R; cvs.height=R;
  var ctx=cvs.getContext('2d'); var id=ctx.createImageData(R,R);
  var maxH=0;
  for(var i=0;i<pos.count;i++) maxH=Math.max(maxH,pos.getY(i));
  for(var i=0;i<pos.count;i++){
    var v=Math.round((pos.getY(i)/maxH)*255);
    id.data[i*4]=v; id.data[i*4+1]=v; id.data[i*4+2]=v; id.data[i*4+3]=255;
  }
  ctx.putImageData(id,0,0);
  var a=document.createElement('a'); a.href=cvs.toDataURL('image/png'); a.download='heightmap.png'; a.click();
}

// ================================================================
// GLB EXPORT  -- GLTF 2.0 spec compliant
// ================================================================
function exportGLB(){
  if(!tGeo){ alert('Nenhum terreno.'); return; }

  var posAttr   = tGeo.attributes.position;
  var nrmAttr   = tGeo.attributes.normal;
  var splatAttr = tGeo.attributes.splat;
  var N = posAttr.count;

  var positions = new Float32Array(N * 3);
  var normals   = new Float32Array(N * 3);
  var colors    = new Float32Array(N * 4);

  for(var i=0; i<N; i++){
    positions[i*3  ] = posAttr.getX(i);
    positions[i*3+1] = posAttr.getY(i);
    positions[i*3+2] = posAttr.getZ(i);
    normals[i*3  ] = nrmAttr.getX(i);
    normals[i*3+1] = nrmAttr.getY(i);
    normals[i*3+2] = nrmAttr.getZ(i);
    var g=splatAttr.getX(i), d=splatAttr.getY(i), r=splatAttr.getZ(i), s=splatAttr.getW(i);
    colors[i*4  ] = Math.min(1, g*0.22 + d*0.40 + r*0.45 + s*0.75);
    colors[i*4+1] = Math.min(1, g*0.54 + d*0.30 + r*0.40 + s*0.62);
    colors[i*4+2] = Math.min(1, g*0.14 + d*0.14 + r*0.32 + s*0.40);
    colors[i*4+3] = 1.0;
  }

  // Build Uint32 index array
  var indices;
  if(tGeo.index){
    var src=tGeo.index.array;
    indices=new Uint32Array(src.length);
    for(var i=0;i<src.length;i++) indices[i]=src[i];
  } else {
    var R2=TSEGS+1, arr=[];
    for(var r=0;r<TSEGS;r++) for(var c=0;c<TSEGS;c++){
      var i0=r*R2+c;
      arr.push(i0, i0+R2, i0+1,  i0+1, i0+R2, i0+R2+1);
    }
    indices=new Uint32Array(arr);
  }

  // min/max for POSITION
  var pMin=[Infinity,Infinity,Infinity], pMax=[-Infinity,-Infinity,-Infinity];
  for(var i=0;i<N;i++){
    pMin[0]=Math.min(pMin[0],positions[i*3  ]); pMax[0]=Math.max(pMax[0],positions[i*3  ]);
    pMin[1]=Math.min(pMin[1],positions[i*3+1]); pMax[1]=Math.max(pMax[1],positions[i*3+1]);
    pMin[2]=Math.min(pMin[2],positions[i*3+2]); pMax[2]=Math.max(pMax[2],positions[i*3+2]);
  }

  // Align to 4 bytes
  function align4(n){ return Math.ceil(n/4)*4; }

  var posLen = align4(positions.byteLength);
  var nrmLen = align4(normals.byteLength);
  var colLen = align4(colors.byteLength);
  var idxLen = align4(indices.byteLength);

  var o0=0, o1=posLen, o2=posLen+nrmLen, o3=posLen+nrmLen+colLen;
  var totalBin = o3 + idxLen;

  var bin = new Uint8Array(totalBin);
  bin.set(new Uint8Array(positions.buffer), o0);
  bin.set(new Uint8Array(normals.buffer),   o1);
  bin.set(new Uint8Array(colors.buffer),    o2);
  bin.set(new Uint8Array(indices.buffer),   o3);

  var gltf = {
    asset:  { version:"2.0", generator:"ForestEditor" },
    scene:  0,
    scenes: [{ nodes:[0] }],
    nodes:  [{ mesh:0, name:"Terrain" }],
    meshes: [{
      name: "ForestTerrain",
      primitives: [{
        attributes: { POSITION:0, NORMAL:1, COLOR_0:2 },
        indices:  3,
        mode:     4,
        material: 0
      }]
    }],
    materials: [{
      name: "TerrainMaterial",
      pbrMetallicRoughness: { baseColorFactor:[1,1,1,1], metallicFactor:0.0, roughnessFactor:0.88 },
      doubleSided: false
    }],
    accessors: [
      { bufferView:0, byteOffset:0, componentType:5126, count:N,               type:"VEC3",   min:pMin, max:pMax },
      { bufferView:1, byteOffset:0, componentType:5126, count:N,               type:"VEC3" },
      { bufferView:2, byteOffset:0, componentType:5126, count:N,               type:"VEC4" },
      { bufferView:3, byteOffset:0, componentType:5125, count:indices.length,  type:"SCALAR" }
    ],
    bufferViews: [
      { buffer:0, byteOffset:o0, byteLength:positions.byteLength, target:34962 },
      { buffer:0, byteOffset:o1, byteLength:normals.byteLength,   target:34962 },
      { buffer:0, byteOffset:o2, byteLength:colors.byteLength,    target:34962 },
      { buffer:0, byteOffset:o3, byteLength:indices.byteLength,   target:34963 }
    ],
    buffers: [{ byteLength: totalBin }]
  };

  var jsonRaw  = new TextEncoder().encode(JSON.stringify(gltf));
  var jsonPad  = (4 - (jsonRaw.length % 4)) % 4;
  var jsonCLen = jsonRaw.length + jsonPad;

  var totalGLB = 12 + 8 + jsonCLen + 8 + totalBin;
  var glb = new ArrayBuffer(totalGLB);
  var dv  = new DataView(glb);
  var u8  = new Uint8Array(glb);
  var p   = 0;

  dv.setUint32(p, 0x46546C67, true); p+=4;  // "glTF"
  dv.setUint32(p, 2,          true); p+=4;  // version
  dv.setUint32(p, totalGLB,   true); p+=4;

  dv.setUint32(p, jsonCLen,   true); p+=4;
  dv.setUint32(p, 0x4E4F534A, true); p+=4;  // JSON
  u8.set(jsonRaw, p);
  for(var i=jsonRaw.length; i<jsonCLen; i++) u8[p+i]=0x20;
  p += jsonCLen;

  dv.setUint32(p, totalBin,   true); p+=4;
  dv.setUint32(p, 0x004E4942, true); p+=4;  // BIN
  u8.set(bin, p);

  var blob = new Blob([glb], {type:'model/gltf-binary'});
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'forest_terrain.glb';
  document.body.appendChild(a);
  a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1000);

  console.log('GLB exported: '+(totalGLB/1024/1024).toFixed(2)+' MB | '+N+' verts | '+(indices.length/3)+' tris');
}

// ================================================================
// UI
// ================================================================
var TOOL_NAMES = {up:'ELEVAR',down:'BAIXAR',smooth:'SUAVIZAR',flat:'PLANAR',road:'ESTRADA',
  water:'AGUA',tree:'ARVORE',rock:'ROCHA',grass:'GRAMA',erase:'APAGAR',stamp:'STAMP',
  paint:'PINTAR',ridge:'CRISTA'};
function setTool(t){
  tool=t;
  document.querySelectorAll('.tool').forEach(function(b){b.classList.remove('on');});
  var el=document.getElementById('tl-'+t); if(el) el.classList.add('on');
  document.getElementById('sb-tool').textContent=TOOL_NAMES[t]||t.toUpperCase();
  document.getElementById('sec-tree-opts').style.display=t==='tree'?'block':'none';
  document.getElementById('sec-rock-opts').style.display=t==='rock'?'block':'none';
  document.getElementById('sec-water-opts').style.display=t==='water'?'block':'none';
  document.getElementById('flat-row').style.display=t==='flat'?'flex':'none';
  var bestShape={up:'smooth',down:'smooth',smooth:'smooth',flat:'flat',road:'flat',water:'smooth',stamp:'noise',ridge:'sharp',erase:'flat'};
  if(bestShape[t]&&document.getElementById('sel-brush')) document.getElementById('sel-brush').value=bestShape[t];
}
function setTex(idx){
  activeTex=idx; activeTexLayer=idx; tool='paint';
  document.querySelectorAll('.tool').forEach(function(b){b.classList.remove('on');});
  document.getElementById('sb-tool').textContent='PINTAR';
}
var TEX_LAYER_NAMES=['GRAMA','TERRA','ROCHA','AREIA','MUSGO','NEVE'];
function selectTexLayer(idx){
  activeTexLayer=idx; activeTex=idx; tool='paint';
  for(var i=0;i<6;i++){var b=document.getElementById('tlb'+i);if(b)b.classList.toggle('on',i===idx);}
  var ln=document.getElementById('tex-layer-name');
  if(ln) ln.textContent='CAMADA: '+TEX_LAYER_NAMES[idx];
  document.getElementById('sb-tool').textContent='PINTAR';
  document.querySelectorAll('.tool').forEach(function(b){b.classList.remove('on');});
  updateLayerThumbs(idx);
}
function updateLayerThumbs(idx){
  var maps={diff:userTex[idx],norm:userNorm[idx],spec:userSpec[idx],ao:userAO[idx]};
  var ids={diff:'tt-diff',norm:'tt-norm',spec:'tt-spec',ao:'tt-ao'};
  var defs={diff:'linear-gradient(135deg,#1a4a0a,#2a6a18)',norm:'linear-gradient(135deg,#7878cc,#8888ff)',spec:'linear-gradient(135deg,#222,#444)',ao:'linear-gradient(135deg,#111,#333)'};
  var lbls={diff:'DIFF',norm:'NRM',spec:'SPEC',ao:'AO'};
  Object.keys(maps).forEach(function(key){
    var th=document.getElementById(ids[key]); if(!th) return;
    var up=th.querySelector('.tupload');
    th.innerHTML='';
    if(maps[key]&&maps[key].image&&maps[key].image.src){
      var im=document.createElement('img'); im.src=maps[key].image.src; th.appendChild(im);
      th.style.background='none';
    } else {
      th.style.background=defs[key];
      var sp=document.createElement('span'); sp.textContent=lbls[key]; th.appendChild(sp);
    }
    var u2=document.createElement('div'); u2.className='tupload'; u2.textContent='+';
    (function(k){u2.onclick=function(e){uploadTexMap(e,k);};})(key);
    th.appendChild(u2);
  });
}
function uploadTexMap(e,mapType){
  e.stopPropagation(); texPendingMap=mapType; texPendingSlot=activeTexLayer;
  document.getElementById('fi-tex').click();
}
function updateShaderQuality(){
  if(!tMat||!tMat.uniforms) return;
  var u=tMat.uniforms;
  var g=function(id,def){var el=document.getElementById(id);return el?+el.value:def;};
  if(u.uUVS)     u.uUVS.value     = g('sl-uvs',25)||25;
  if(u.uNrmInt)  u.uNrmInt.value  = g('sl-nrmint',10)/10;
  if(u.uSpecPow) u.uSpecPow.value = g('sl-specpow',32)||32;
  if(u.uAOStr)   u.uAOStr.value   = g('sl-aostr',5)/10;
  if(u.uBumpInt) u.uBumpInt.value = g('sl-bumpint',4)/10;
}
function rebuildShader(){
  if(!tGeo) return;
  rebuildAllAtlases();
  var old=tMat;
  tMat=makeSplatShader();
  terrain.material=tMat;
  if(old) old.dispose();
  pushAtlasUniforms();
}
function toggleWireframe(on){
  if(!terrain) return;
  if(on){
    if(!terrainWire){
      terrainWire=new THREE.LineSegments(new THREE.WireframeGeometry(tGeo), new THREE.LineBasicMaterial({color:0x2a4a2a,transparent:true,opacity:0.4}));
      scene.add(terrainWire);
    } else terrainWire.visible=true;
  } else if(terrainWire) terrainWire.visible=false;
}
function updateStats(){
  if(!tGeo) return;
  var v=(TSEGS+1)*(TSEGS+1), t2=TSEGS*TSEGS*2;
  document.getElementById('st-v').textContent=v.toLocaleString();
  document.getElementById('st-t').textContent=t2.toLocaleString();
  var trees=Object.values(treeData).reduce(function(s,a){return s+a.length;},0);
  document.getElementById('inf-trees').textContent=trees;
  document.getElementById('inf-rocks').textContent=rockData.length;
  document.getElementById('inf-grass').textContent=grassData.length;
}
function clearAll(){
  ['pine','oak','palm','birch'].forEach(function(t){ treeData[t]=[]; });
  while(treeGrp.children.length) treeGrp.remove(treeGrp.children[0]);
  rockData=[]; rockInst.count=0; rockInst.instanceMatrix.needsUpdate=true;
  grassData=[]; grassInst.count=0; grassInst.instanceMatrix.needsUpdate=true;
  updateStats();
}

// ================================================================
// MODAL
// ================================================================
function openModal(type){
  var m=document.getElementById('modal');
  var title=document.getElementById('modal-title');
  var body=document.getElementById('modal-body');
  m.style.display='flex'; m._type=type;
  var sel = function(id,opts){ return '<select id="'+id+'" style="flex:2;background:#0a120a;border:1px solid var(--border);color:var(--text);font-size:9px;padding:2px 4px;border-radius:3px;">'+opts+'</select>'; };
  if(type==='new'){
    title.textContent='NOVO TERRENO';
    body.innerHTML=
      '<div class="row"><label>Resolucao</label>'+sel('m-res','<option value="64">64x64</option><option value="128" selected>128x128</option><option value="256">256x256</option><option value="512">512x512</option>')+'</div>'+
      '<div class="row"><label>Seed</label><input type="number" id="m-seed" value="42" style="flex:2;background:#0a120a;border:1px solid var(--border);color:var(--text);font-size:9px;padding:2px 4px;"></div>'+
      '<div class="row"><label>Altura max</label><input type="range" id="m-h" min="5" max="80" value="30" oninput="document.getElementById(\'m-hv\').textContent=this.value"><span class="v" id="m-hv">30</span></div>'+
      '<div class="row"><label>Rugosidade</label><input type="range" id="m-rg" min="10" max="80" value="35" oninput="document.getElementById(\'m-rv\').textContent=(this.value/10).toFixed(1)"><span class="v" id="m-rv">3.5</span></div>';
  } else if(type==='gen'){
    title.textContent='AUTO GERAR MUNDO';
    body.innerHTML=
      '<div class="row"><label>Seed</label><input type="number" id="m-gseed" value="42" style="flex:2;background:#0a120a;border:1px solid var(--border);color:var(--text);font-size:9px;padding:2px 4px;"></div>'+
      '<div class="row"><label>Arvores</label><input type="range" id="m-gt" min="0" max="500" value="250" oninput="document.getElementById(\'m-gtv\').textContent=this.value"><span class="v" id="m-gtv">250</span></div>'+
      '<div class="row"><label>Rochas</label><input type="range" id="m-gr" min="0" max="300" value="120" oninput="document.getElementById(\'m-grv\').textContent=this.value"><span class="v" id="m-grv">120</span></div>'+
      '<div class="row"><label>Grama</label><input type="range" id="m-gg" min="0" max="3000" value="1500" oninput="document.getElementById(\'m-ggv\').textContent=this.value"><span class="v" id="m-ggv">1500</span></div>';
  }
}
function closeModal(){ document.getElementById('modal').style.display='none'; }
function modalOk(){
  var m=document.getElementById('modal');
  if(m._type==='new'){
    var res=+document.getElementById('m-res').value;
    var seed=+document.getElementById('m-seed').value;
    var maxH=+document.getElementById('m-h').value;
    var rough=+document.getElementById('m-rg').value/10;
    clearAll(); buildTerrain(res,seed,maxH,rough); buildWater(); closeModal();
  } else if(m._type==='gen'){
    autoGenerate(+document.getElementById('m-gseed').value,
      +document.getElementById('m-gt').value,
      +document.getElementById('m-gr').value,
      +document.getElementById('m-gg').value);
    closeModal();
  }
}

function autoGenerate(seed, nT, nR, nG){
  var rng=lcg(seed+1);
  var types=['pine','pine','pine','oak','oak','palm','birch'];
  for(var i=0;i<nT;i++){
    var x=(rng()-0.5)*TSIZE*0.88, z=(rng()-0.5)*TSIZE*0.88;
    var y=getH(x,z); if(y<waterLevel+1.2||y>28) continue;
    spawnTree(x,y,z,types[Math.floor(rng()*types.length)],0.6+rng()*0.9);
  }
  for(var i=0;i<nR;i++){
    var x=(rng()-0.5)*TSIZE*0.88, z=(rng()-0.5)*TSIZE*0.88;
    var y=getH(x,z); if(y<waterLevel) continue;
    spawnRock(x,y,z,0.5+rng()*2.2);
  }
  for(var i=0;i<nG;i++){
    var x=(rng()-0.5)*TSIZE*0.88, z=(rng()-0.5)*TSIZE*0.88;
    var y=getH(x,z); if(y<waterLevel+0.3) continue;
    spawnGrass(x,y,z);
  }
  updateStats();
}

// ================================================================
// ANIMATE
// ================================================================
function animate(){
  requestAnimationFrame(animate);
  var dt = Math.min(clock.getDelta(), 0.05);

  // Animate Three.js Water -- speed-controlled time
  if(waterMesh && waterU && waterU.time) {
    var wspeed = document.getElementById('sl-wspeed') ? +document.getElementById('sl-wspeed').value / 10 : 1.0;
    waterU.time.value += dt * wspeed;
    // Keep sun direction in sync as TOD changes
    if(waterU.sunDirection) waterU.sunDirection.value.copy(sunLight.position).normalize();
  }
  if(camMode==='fly')   updateFly(dt);
  if(camMode==='third') updateThird(dt);
  if(grassInst) grassInst.visible = (document.querySelector('#right input[onchange*="grassInst"]') && document.querySelector('#right input[onchange*="grassInst"]').checked) && camera.position.y < 80;

  if(tMat&&tMat.uniforms&&tMat.uniforms.uCamPos) tMat.uniforms.uCamPos.value.copy(camera.position);
  renderer.render(scene, camera);

  // FPS
  var now = performance.now();
  fpsArr.push(1000/(now-fpsPrev+0.001)); fpsPrev=now;
  if(fpsArr.length>30) fpsArr.shift();
  if(Math.random()<0.05){
    var fps=Math.round(fpsArr.reduce(function(a,b){return a+b;},0)/fpsArr.length);
    document.getElementById('fps-display').textContent=fps+' FPS';
  }
}

// ================================================================
// BOOT
// ================================================================
window.addEventListener('load', function(){ init(); });

// Expose functions to global scope for inline HTML handlers
window.setTool=setTool; window.setTex=setTex; window.setCam=setCam;
window.openModal=openModal; window.closeModal=closeModal; window.modalOk=modalOk;
window.exportGLB=exportGLB; window.exportHeightmap=exportHeightmap;
window.importHeightmap=importHeightmap; window.onHmapFile=onHmapFile;
window.uploadTex=uploadTex; window.onTexFile=onTexFile;
window.updateWaterColor=updateWaterColor; window.applyWaterParams=applyWaterParams; window.rebuildWaterNormals=rebuildWaterNormals; window.updateTexScale=updateTexScale; window.selectTexLayer=selectTexLayer; window.uploadTexMap=uploadTexMap; window.updateShaderQuality=updateShaderQuality; window.rebuildShader=rebuildShader; window.rebuildAllAtlases=rebuildAllAtlases; window.pushAtlasUniforms=pushAtlasUniforms;
window.setWaterLevel=setWaterLevel; window.undo=undo; window.redo=redo;
window.toggleWireframe=toggleWireframe; window.setTOD=setTOD; window.setFog=setFog;
window.clearAll=clearAll; window.autoGenerate=autoGenerate;
