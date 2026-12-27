/* NEO Radar: Saturn's rings (renderer side)
   Classic <script>, loaded BEFORE renderer3d.js, served at /js/saturnrings.js.
   ZERO physics: orbital speeds, size laws and region tables come from
   src/physics/rings.js through the page (frame.ring).

   One ring, three representations, each handing over to the next:

     disc      the whole ring system as one annulus in the main scene. Opacity
               is the optical depth Cassini measured, km by km; brightness is
               single scattering off a layer of that depth, so the lit face,
               the unlit face, the globe's shadow and the globe seen THROUGH
               the C ring all follow from the same number.
     sheet     the same surface within ~60 km of the camera, in metres, drawn in
               a second pass whose origin is the camera. Float32 in AU cannot
               hold a metre at Saturn; metres from the camera can.
     boulders  individual particles around the camera, from the largest (~10 m)
               down to a few centimetres, one octave of radius per draw call.
               How many comes from the size law and the local optical depth.

   No double counting: at any distance the sheet only carries the share of the
   optical depth whose particles are too small to be drawn there.

   Boulders are static vertex data. Each octave owns one periodic patch of
   particles, wrapped around the camera in the vertex shader, so the field is
   endless and costs the CPU nothing. Far ones are camera-facing quads that ray
   march the same shape map the near ones use as real geometry.               */

'use strict';

var RING_AU_M = 1.495978707e11;      // metres per AU
var RING_REQ_KM = 60268;             // Saturn, 1 bar equatorial radius
var RING_FLAT = 1 - 0.09796;         // polar / equatorial radius
var RING_SHEET_NEAR = 30000;         // m: closer than this only the sheet draws
var RING_SHEET_FAR = 60000;          // m: beyond this only the disc draws
var RING_OCT = 11;                   // octaves of particle radius
var RING_WAVES = 7;                  // superposed self-gravity wakes
var RING_POOL = 14000;               // particles in the shared patch

// Colour along the radius: [km, single-scattering strength, r, g, b (sRGB)].
// Strength follows the albedo fits quoted by Miller et al. 2023: ~0.55 over the
// A and B rings, falling from ~0.4 to ~0.1 inward across the C ring. Tint: A
// and B are reddish (steep drop below 0.6 um), C and the Cassini Division greyer.
var RING_TINT = [
  [74400, 0.16, 1, 0.945, 0.875], [84000, 0.24, 1, 0.945, 0.875], [91900, 0.40, 1, 0.94, 0.85],
  [92100, 0.52, 1, 0.905, 0.77], [100000, 0.58, 1, 0.90, 0.755], [110000, 0.60, 1, 0.905, 0.765],
  [117500, 0.57, 1, 0.91, 0.78], [117700, 0.40, 1, 0.945, 0.87], [121900, 0.44, 1, 0.945, 0.865],
  [122200, 0.54, 1, 0.925, 0.82], [136700, 0.55, 1, 0.93, 0.835], [140700, 0.45, 1, 0.94, 0.88],
];

/* ── Shared GLSL ─────────────────────────────────────────────────────────── */

var RING_GLSL_COMMON = [
  'precision highp float;',
  'precision highp int;',
  'uniform highp sampler2D tTau;',         // 1 km samples, 256 per row, nearest
  'uniform sampler2D tTauFar;',            // mip-mapped opacity strip for wide views
  'uniform sampler2D tTint;',
  'uniform vec3 uSun;',                    // unit vector to the Sun, ring frame of the pass
  'uniform float uExp;',
  'uniform float uShine;',                 // sunlight reflected by the globe
  'uniform float uBack;',                  // forward scattering, seen once the globe hides the Sun
  'const float R0 = 74400.0;',
  'const float TAU_MAX = 5.5;',
  // Optical depth at i whole km + f past the profile start; the split keeps the
  // metre-scale part in full float precision
  'float ringTexel(float i) {',
  '  if (i < 0.0 || i > 66303.0) return 0.0;',
  '  float row = floor(i / 256.0);',
  '  float s = texture2D(tTau, vec2((i - row * 256.0 + 0.5) / 256.0, (row + 0.5) / 259.0)).r;',
  '  return s * s * TAU_MAX;',
  '}',
  'float ringTau(float iKm, float fKm) {',
  '  float k = floor(fKm), f = fKm - k;',
  '  return mix(ringTexel(iKm + k), ringTexel(iKm + k + 1.0), f);',
  '}',
  'vec3 ringTint(float rKm) { return texture2D(tTint, vec2((rKm - R0) / 66304.0, 0.5)).rgb; }',
  // Shared shoulder: bright ice keeps its relief instead of clipping to white
  'vec3 ringTone(vec3 c) { float m = max(max(c.r, c.g), max(c.b, 1e-5)); return c * (0.94 * (1.0 - exp(-1.15 * m)) / m); }',
  // Reflected or transmitted sunlight of a layer of optical depth tau, single
  // scattering (Chandrasekhar), without the albedo factor. mu0, mu: sines of
  // the elevation of the Sun and of the viewer.
  'float ringScatter(float tau, float mu0, float mu, bool lit) {',
  '  if (lit) return mu0 / (mu0 + mu) * (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0)));',
  '  float d = mu - mu0;',
  '  if (abs(d) < 0.004) return tau / mu * exp(-tau / mu);',
  '  return mu0 / d * (exp(-tau / mu) - exp(-tau / mu0));',
  '}',
  // Ring particles scatter backwards: brightest with the Sun behind the viewer
  // (power-law phase function, exponent 3.09: Salo & French 2010, arXiv 1007.0349)
  'float ringPhase(float cosA) {',
  '  float back = 0.10 + 0.90 * pow(max(0.0, 1.0 - acos(clamp(cosA, -1.0, 1.0)) / 3.14159265), 3.09);',
  // Against the light the smallest grains take over: they bend it forward by
  // diffraction, which is what lights the rings in Cassini's eclipse mosaics
  '  return back + uBack * (0.25 + 0.75 * pow(max(0.0, -cosA), 3.0));',
  '}',
].join('\n');

// Fragment shaders only (output encoding does not exist in the vertex stage)
var RING_GLSL_LAYER = [
  // Premultiplied colour of the layer: radiance + opacity toward the viewer.
  // `part` is the share of tau this draw stands for (disc, sheet and boulders
  // split one layer between them); brightness comes from the WHOLE layer and is
  // dealt out by opacity, so the pieces add up to it and no seam shows.
  'vec4 ringLayer(float tau, float part, float rKm, vec3 V, float sunVis, float satVis) {',
  '  float mu0 = max(abs(uSun.z), 0.012), mu = max(abs(V.z), 0.012);',
  '  bool lit = uSun.z * V.z > 0.0;',
  '  float op = 1.0 - exp(-tau / mu);',
  '  vec3 tint = ringTint(rKm);',
  '  float single = ringScatter(tau, mu0, mu, lit) * ringPhase(dot(uSun, V));',
  '  float multi = 0.16 * mu0 / (mu0 + 0.5) * op * (lit ? 1.0 : exp(-tau / 1.2));',
  '  vec3 col = tint * uExp * (single + multi) * sunVis;',
  '  col += tint * vec3(1.0, 0.88, 0.66) * uShine * satVis * op * 0.5;',
  '  float opP = 1.0 - exp(-tau * part / mu);',
  // Encoded BEFORE it is dealt out: the framebuffer blends sRGB values
  '  return vec4(linearToOutputTexel(vec4(ringTone(col), 1.0)).rgb * opP / max(op, 1e-4), opP);',
  '}',
].join('\n');

// Self-gravity wakes: density factor of the layer at xy (m from the camera's
// nadir). Each wave is a trailing crest pattern; k and phase come from the CPU.
var RING_GLSL_WAKES = [
  'uniform vec4 uWake[' + RING_WAVES + '];',     // kx, ky, phase, amplitude
  // The beat between two neighbouring waves breaks each crest into finite
  // pieces: real wakes are short-lived clumps, not a ploughed field
  'float wakeDensity(vec2 p) {',
  '  float f[' + RING_WAVES + '];',
  '  for (int i = 0; i < ' + RING_WAVES + '; i++) f[i] = uWake[i].x * p.x + uWake[i].y * p.y + uWake[i].z;',
  '  float s = 0.0;',
  '  s += uWake[0].w * sin(f[0]) * (0.45 + 0.95 * sin(f[1] - f[3]));',
  '  s += uWake[1].w * sin(f[1]) * (0.45 + 0.95 * sin(f[2] - f[4]));',
  '  s += uWake[2].w * sin(f[2]) * (0.45 + 0.95 * sin(f[3] - f[5]));',
  '  s += uWake[3].w * sin(f[3]) * (0.45 + 0.95 * sin(f[4] - f[6]));',
  '  s += uWake[4].w * sin(f[4]) * (0.45 + 0.95 * sin(f[5] - f[0]));',
  '  s += uWake[5].w * sin(f[5]) * (0.45 + 0.95 * sin(f[6] - f[1]));',
  '  s += uWake[6].w * sin(f[6]) * (0.45 + 0.95 * sin(f[0] - f[2]));',
  '  return clamp(exp(s) * 0.80, 0.12, 2.6);',
  '}',
].join('\n');

/* ── Disc ────────────────────────────────────────────────────────────────── */

var RING_DISC_VS = [
  'varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vP = position;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

var RING_DISC_FS = [
  RING_GLSL_COMMON,
  RING_GLSL_LAYER,
  'uniform vec3 uCam;',                    // camera, body frame, Saturn radii
  'uniform float uHole;',                  // 1 while the sheet covers the foreground
  'uniform float uMask;',                  // 1 while drawing the shadow mask of the light shafts
  'varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_fragment>',
  // 1 in sunlight, 0 inside the globe's shadow. The Sun is a 0.056 deg disc at
  // Saturn, so the edge widens with distance behind the globe.
  'float globeShadow(vec3 P) {',
  '  vec3 p = vec3(P.xy, P.z / ' + RING_FLAT.toFixed(5) + '), s = vec3(uSun.xy, uSun.z / ' + RING_FLAT.toFixed(5) + ');',
  '  float ss = dot(s, s), b = dot(p, s) / ss;',
  '  if (b > 0.0) return 1.0;',
  '  float pen = 0.0012 - 4.9e-4 * b;',
  '  return smoothstep(1.0 - pen, 1.0 + pen, length(p - b * s));',
  '}',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  float r = length(vP.xy) * ' + RING_REQ_KM.toFixed(1) + ';',
  '  float fw = fwidth(r);',
  '  float u = (r - R0) / 66304.0;',
  '  float oFar = texture2D(tTauFar, vec2(u, 0.5)).r;',
  '  if (u < 0.0 || u > 1.0) discard;',
  '  float tau = -log(max(1.0 - oFar, 0.0041));',
  '  if (fw < 9.0) {',
  '    float x = r - R0, w = max(fw * 0.33, 0.0);',
  '    float fine = (ringTau(0.0, x - w) + ringTau(0.0, x) + ringTau(0.0, x + w)) / 3.0;',
  '    tau = mix(fine, tau, smoothstep(4.0, 9.0, fw));',
  '  }',
  '  vec3 toCam = uCam - vP;',
  '  float part = 1.0;',
  '  if (uHole > 0.5) {',
  '    float d = length(toCam) * ' + (RING_REQ_KM * 1000).toFixed(1) + ';',
  '    part = smoothstep(' + RING_SHEET_NEAR.toFixed(1) + ', ' + RING_SHEET_FAR.toFixed(1) + ', d);',
  '  }',
  '  if (uMask > 0.5) { gl_FragColor = vec4(vec3(0.0), 1.0 - exp(-tau / max(abs(normalize(toCam).z), 0.012))); return; }',
  '  if (tau * part < 0.0005) discard;',
  '  float satVis = (0.5 + 0.5 * dot(normalize(vP.xy), uSun.xy)) / (r * r / 3.632e9);',
  '  gl_FragColor = ringLayer(tau, part, r, normalize(toCam), globeShadow(vP), satVis);',
  '}',
].join('\n');

/* ── Sheet (near pass) ───────────────────────────────────────────────────── */

// The near pass keeps its own logarithmic depth, in metres. Boulders write it
// per vertex (they are small, and early depth rejection stays on); the sheet is
// one huge quad and needs it per pixel.
var RING_GLSL_DEPTH = 'uniform float uLogF;\nfloat nearDepth(float w) { return log2(max(1e-6, 1.0 + w)) * uLogF; }';

var RING_SHEET_VS = [
  'uniform mat4 uVP; uniform float uH;',
  'varying vec3 vC; varying float vW;',
  'void main() {',
  '  vC = vec3(position.xy, -uH);',
  '  gl_Position = uVP * vec4(vC, 1.0);',
  '  vW = gl_Position.w;',
  '}',
].join('\n');

var RING_SHEET_FS = [
  RING_GLSL_COMMON,
  RING_GLSL_LAYER,
  RING_GLSL_WAKES,
  RING_GLSL_DEPTH,
  'uniform float uRi; uniform float uRf; uniform float uRm; uniform float uLam;',
  'uniform vec2 uLod[' + RING_OCT + '];',        // [draw radius, share of tau]
  'uniform float uFine;',                        // share of tau below the last octave
  'uniform float uLocalSun; uniform float uLocalSat;',
  'varying vec3 vC; varying float vW;',
  // What the sheet stands for is rubble, not mist: break it into lumps a few
  // pixels wide, anchored to the ring, so the hand-over to boulders is seamless
  'uniform vec2 uAnchor;',                       // camera nadir in the ring frame, m, mod 4096
  'uniform sampler2D tRub; uniform float uSig; uniform float uHa; uniform float uH;',
  'vec3 lumps(vec2 p, float s, vec2 dx, vec2 dy) { return texture2DGradEXT(tRub, (p + uAnchor) / s, dx / s, dy / s).rgb; }',
  // Sunlight on a lump whose surface tilts by t, seen from the camera's side
  'float lumpSun(vec2 t, float side) {',
  '  vec3 n = vec3(t * 2.0 - 1.0, 0.0); n.z = side * sqrt(max(0.05, 1.0 - dot(n.xy, n.xy)));',
  '  return max(0.0, dot(n, uSun));',
  '}',
  'void main() {',
  '#ifdef GL_EXT_frag_depth',
  '  gl_FragDepthEXT = nearDepth(vW);',
  '#endif',
  '  float d = length(vC);',
  '  float share = uFine;',
  '  for (int i = 0; i < ' + RING_OCT + '; i++) share += uLod[i].y * smoothstep(uLod[i].x * 0.80, uLod[i].x, d);',
  '  float x = (vC.x + vC.y * vC.y / (2.0 * uRm)) * 0.001;',
  '  float tau = ringTau(uRi, uRf + x);',
  '  float px = max(fwidth(vC.x), fwidth(vC.y));',
  '  float wk = 1.0 - smoothstep(uLam * 0.16, uLam * 0.55, px);',
  '  if (wk > 0.0) tau *= mix(1.0, wakeDensity(vC.xy), wk);',
  '  vec2 dx = dFdx(vC.xy), dy = dFdy(vC.xy);',
  '  float ga = length(dx), gb = length(dy), gm = min(ga, gb), gM = max(ga, gb);',
  '  float lod = log2(clamp(sqrt(gm * gM) * 260.0, 1.0, 2048.0)), l0 = exp2(floor(lod));',
  // Two sheets of rubble, above and below the middle of the ring: from a few
  // metres up they slide over each other and the layer gains depth
  '  float dz = min(uSig * 0.7, uHa * 0.35), k1 = 1.0 - dz / uHa, k2 = 1.0 + dz / uHa, bl = smoothstep(0.0, 1.0, fract(lod));',
  '  vec3 r1 = mix(lumps(vC.xy * k1, l0, dx, dy), lumps(vC.xy * k1, l0 * 2.0, dx, dy), bl);',
  '  vec3 r2 = mix(lumps(vC.xy * k2 + 137.0, l0, dx, dy), lumps(vC.xy * k2 + 137.0, l0 * 2.0, dx, dy), bl);',
  '  float ga2 = 0.95 * (1.0 - smoothstep(1500.0, 9000.0, d)), side = uH >= 0.0 ? 1.0 : -1.0;',
  '  float top = smoothstep(0.25, 0.75, r1.r);',              // the upper sheet hides the lower one
  '  float shade = mix(lumpSun(r2.gb, side) * 0.8 * r2.r, lumpSun(r1.gb, side), top);',
  '  tau *= mix(1.0, 0.45 + 0.65 * (r1.r + r2.r), ga2);',
  '  share *= (1.0 - smoothstep(' + RING_SHEET_NEAR.toFixed(1) + ', ' + RING_SHEET_FAR.toFixed(1) + ', d));',
  '  if (tau * share < 0.0005) discard;',
  '  gl_FragColor = ringLayer(tau, share, uRi + uRf + R0 + x, -vC / d, uLocalSun, uLocalSat);',
  '  gl_FragColor.rgb *= pow(mix(1.0, 0.30 + 1.85 * shade, ga2), 0.4545);',
  '}',
].join('\n');

/* ── Boulders ────────────────────────────────────────────────────────────── */

var RING_GLSL_PARTICLE = [
  'attribute vec4 iA;',                    // patch x, patch y, height (sigma), radius (fraction of the octave)
  'attribute vec4 iB;',                    // rank, three random numbers
  'uniform float uL[' + RING_OCT + '];',   // patch size, m
  'uniform float uTop[' + RING_OCT + '];', // largest radius of the octave, m
  'uniform vec2 uLod[' + RING_OCT + '];',
  'uniform float uKeep[' + RING_OCT + '];',// share of the pool that exists at tau = uTauRef
  'uniform vec2 uOff[' + RING_OCT + '];',  // patch centre, in patches, mod 1
  'uniform vec2 uBox[' + RING_OCT + '];',  // patch centre from the camera nadir, m
  'uniform float uH, uSig, uShear, uOmT, uTauRef, uRi, uRf, uRm;',
  'mat3 rotOf(vec3 r, float a) {',
  '  float z = 2.0 * r.x - 1.0, p = 6.2831853 * r.y, q = sqrt(max(0.0, 1.0 - z * z));',
  '  vec3 k = vec3(q * cos(p), q * sin(p), z);',
  '  float s = sin(a), c = cos(a), t = 1.0 - c;',
  '  return mat3(t * k.x * k.x + c, t * k.x * k.y + s * k.z, t * k.x * k.z - s * k.y,',
  '              t * k.x * k.y - s * k.z, t * k.y * k.y + c, t * k.y * k.z + s * k.x,',
  '              t * k.x * k.z + s * k.y, t * k.y * k.z - s * k.x, t * k.z * k.z + c);',
  '}',
  // Position from the camera (m) in xyz, radius in w (0 = not here)
  'vec4 particle(int o) {',
  '  float L = uL[o], fo = float(o);',
  '  vec2 q = fract((mod(fo, 2.0) > 0.5 ? iA.yx : iA.xy) + vec2(0.37, 0.61) * fo);',
  '  vec2 rel;',
  '  rel.x = fract(q.x - uOff[o].x + 0.5) - 0.5;',
  '  rel.y = fract(q.y - uOff[o].y - uShear * rel.x + 0.5) - 0.5;',
  '  vec3 P = vec3(uBox[o] + rel * L, 0.0);',
  '  float a = uTop[o] * iA.w;',
  // Epicycle: every particle is on a slightly eccentric, slightly inclined
  // orbit, which seen from its neighbours is a 2:1 ellipse and a bob
  '  float ph = uOmT + 6.2831853 * iB.y, e = min(uSig * 0.8, 0.03 * L) * iB.z;',
  '  P.x += e * cos(ph); P.y -= 2.0 * e * sin(ph);',
  '  float sig = uSig * (1.0 - 0.65 * smoothstep(0.4, 4.0, a));',
  '  P.z = sig * iA.z * 1.25 * cos(uOmT + 6.2831853 * iB.w);',
  '  float x = (P.x + P.y * P.y / (2.0 * uRm)) * 0.001;',
  '  float keep = uKeep[o] * ringTau(uRi, uRf + x) / uTauRef * wakeDensity(P.xy);',
  '  a *= smoothstep(0.0, 0.06, keep - iB.x);',
  '  P.z -= uH;',
  '  float d = length(P), lim = uLod[o].x * (0.82 + 0.18 * iB.w);',
  '  a *= 1.0 - smoothstep(lim * 0.86, lim, d);',
  '  float dm = a * 1.3 + 0.35;',           // the camera nudges boulders aside instead of clipping them
  '  if (d < dm) P *= dm / max(d, 1e-3);',
  '  return vec4(P, a);',
  '}',
  'float spinOf(float a) { return 6.2831853 * iB.w + uOmT * mix(0.5, 3.0, iB.z) / max(a, 0.35); }',
  'float shapeOf() { return floor(fract(iB.y * 7.31 + iB.z * 3.17) * 8.0); }',
].join('\n');

// Octahedral shape maps (see scripts/buildRingBoulders.js)
var RING_GLSL_SHAPE = [
  'uniform sampler2D tNrm; uniform sampler2D tHgt;',
  'vec2 shapeUv(vec3 d, float s) {',
  '  d /= abs(d.x) + abs(d.y) + abs(d.z);',
  '  vec2 q = d.z >= 0.0 ? d.xy : (1.0 - abs(d.yx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.y >= 0.0 ? 1.0 : -1.0);',
  '  vec2 t = vec2(mod(s, 4.0), floor(s / 4.0));',
  '  return (t + (4.0 + (q * 0.5 + 0.5) * 248.0) / 256.0) * vec2(0.25, 0.5);',
  '}',
  'float shapeR(vec3 d, float s) { return texture2D(tHgt, shapeUv(d, s)).r; }',
  'vec3 shapeN(vec3 d, float s) { return normalize(texture2D(tNrm, shapeUv(d, s)).rgb * 2.0 - 1.0); }',
].join('\n');

var RING_GLSL_LIGHT = [
  'uniform highp sampler2D tShadow;',
  'uniform mat4 uShM; uniform vec4 uShK;',       // [on, bias, 1/w, 1/h]
  'uniform float uTauLoc, uTauCast, uSig, uLocalSun, uLocalSat, uSunE, uH;',
  'uniform vec3 uTintLoc; uniform vec3 uSat;',
  // Sunlight reaching height z through the particles above it (statistical),
  // for whatever the shadow map does not cover
  'float layerSun(float z) {',
  '  float up = uSun.z >= 0.0 ? z : -z;',
  '  float above = 0.5 - 0.5 * clamp(up / (uSig * 1.6), -1.0, 1.0);',
  '  return exp(-uTauCast * above / max(abs(uSun.z), 0.03));',
  '}',
  'float sunAt(vec3 P) {',
  '  float s = layerSun(P.z + uH);',
  '  if (uShK.x < 0.5) return s;',
  '  vec3 q = (uShM * vec4(P, 1.0)).xyz * 0.5 + 0.5;',
  '  vec2 e = abs(q.xy - 0.5) * 2.0;',
  '  float inside = 1.0 - smoothstep(0.86, 0.98, max(e.x, e.y));',
  '  if (inside <= 0.0) return s;',
  // 4x4 taps weighted like a 3-texel tent: edges slide instead of stepping
  '  vec2 t = q.xy / uShK.zw - 0.5, b = floor(t), f = t - b; float v = 0.0;',
  '  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {',
  '    vec2 k = vec2(float(i), float(j)) - 1.0, w2 = max(vec2(0.0), 1.6 - abs(k - f)) / 2.56;',
  '    v += w2.x * w2.y * step(q.z - uShK.y, texture2D(tShadow, (b + k + 0.5) * uShK.zw).r);',
  '  }',
  '  return mix(s, clamp(v, 0.0, 1.0), inside);',
  '}',
  'vec3 lightBoulder(vec3 n, vec3 sunO, vec3 satO, vec3 upO, vec3 viewO, float vis, float z, float alb) {',
  // The map tilts some facets past the limb; what the eye can see always leans its way
  '  n = normalize(n + viewO * max(0.0, 0.22 - dot(n, viewO)) * 1.6);',
  '  float nl = dot(n, sunO), nv = clamp(dot(n, viewO), 0.05, 1.0);',
  '  float lam = clamp((nl + 0.10) / 1.10, 0.0, 1.0);',        // ice lets a little light bleed past the terminator
  '  float dirc = mix(lam, 1.5 * lam / (lam + nv + 0.30), 0.30);',
  '  dirc *= 0.30 + 0.70 * ringPhase(dot(viewO, sunO));',         // brightest with the Sun behind you
  '  float side = uSun.z >= 0.0 ? 1.0 : -1.0;',
  '  float hemi = 0.55 + 0.45 * dot(n, upO) * side;',
  '  float deep = exp(-uTauLoc * 0.55 * (0.5 - 0.5 * clamp((z * side) / (uSig * 1.6), -1.0, 1.0)));',
  '  vec3 c = vec3(uSunE * dirc * vis * uLocalSun);',
  '  c += vec3(uSunE * 0.060 * hemi * deep * uLocalSun);',        // light bounced between particles
  '  c += vec3(1.0, 0.86, 0.62) * uShine * uLocalSat * (0.5 + 0.5 * dot(n, satO)) * (0.35 + 0.65 * deep);',
  '  c += vec3(0.0022, 0.0026, 0.0034);',
  '  return c * uTintLoc * alb;',
  '}',
].join('\n');

var RING_QUAD_VS = [
  RING_GLSL_COMMON, RING_GLSL_WAKES, RING_GLSL_DEPTH, RING_GLSL_PARTICLE,
  'uniform int uOct;',
  'uniform mat4 uVP; uniform vec3 uSat; uniform float uPx; uniform vec2 uLodK;',
  '#ifdef SHADOW',
  'uniform mat4 uShM; uniform float uShMin;',
  '#endif',
  'varying vec2 vQ; varying vec3 vMx, vMy, vMz, vSunO, vSatO, vUpO;',
  'varying vec4 vC; varying vec3 vBx, vBy, vBz; varying vec3 vK;',
  'void main() {',
  '  vec4 p = particle(uOct);',
  '  float d = length(p.xyz), a = p.w;',
  '#ifdef SHADOW',
  '  bool skip = a < uShMin;',
  '  vec3 bz = uSun;',
  '#else',
  '  bool skip = a <= 0.0 || d < a * uLodK.x;',             // near ones are real meshes
  '  vec3 bz = -p.xyz / max(d, 1e-3);',
  '#endif',
  '  if (skip) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  vec3 bx = normalize(cross(abs(bz.z) < 0.95 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), bz));',
  '  vec3 by = cross(bz, bx);',
  '  mat3 M = rotOf(iB.yzw, spinOf(a));',
  '  vQ = position.xy;',
  '  vMx = bx * M; vMy = by * M; vMz = bz * M;',            // v * M = transpose(M) * v
  '  vBx = bx; vBy = by; vBz = bz;',
  '  vC = p; vK = vec3(shapeOf(), 0.86 + 0.28 * fract(iB.z * 5.7 + iB.w), uPx * a / max(d, 1e-3));',
  '  vec3 P = p.xyz + (bx * position.x + by * position.y) * a;',
  '#ifdef SHADOW',
  // A flat caster set back from the centre: a boulder never shades its own lit
  // side (N.L does that), only what lies behind it
  '  gl_Position = uShM * vec4(P - bz * a * 0.45, 1.0);',
  '#else',
  '  vSunO = uSun * M; vSatO = uSat * M; vUpO = vec3(0.0, 0.0, 1.0) * M;',
  '  gl_Position = uVP * vec4(P, 1.0);',
  '  gl_Position.z = (2.0 * nearDepth(gl_Position.w) - 1.0) * gl_Position.w;',
  '#endif',
  '}',
].join('\n');

var RING_QUAD_FS = [
  RING_GLSL_COMMON, RING_GLSL_SHAPE,
  '#ifndef SHADOW',
  RING_GLSL_LIGHT,
  '#endif',
  'varying vec2 vQ; varying vec3 vMx, vMy, vMz, vSunO, vSatO, vUpO;',
  'varying vec4 vC; varying vec3 vBx, vBy, vBz; varying vec3 vK;',
  'void main() {',
  '  float r2 = dot(vQ, vQ), rq = sqrt(r2);',
  '  if (r2 > 1.0) discard;',
  '  float z = sqrt(max(0.0, 0.72 - r2)), R = 0.85, Rp = 0.85; vec3 o = vMz;',
  '  for (int i = 0; i < 3; i++) {',
  '    o = normalize(vMx * vQ.x + vMy * vQ.y + vMz * z + vec3(1e-5));',
  '    Rp = R; R = shapeR(o, vK.x);',
  '    z = sqrt(max(0.0, R * R - r2));',
  '  }',
  '  R = min(R, Rp);',                                   // near the limb the search can hop between lumps: trust both
  '#ifdef SHADOW',
  '  if (R < rq) discard;',
  '  gl_FragColor = vec4(1.0);',
  '#else',
  '  float cov = clamp((R - rq) * vK.z + 0.5, 0.0, 1.0);',
  '  if (cov < 0.08) discard;',
  '  vec3 sph = normalize(vMx * vQ.x + vMy * vQ.y + vMz * sqrt(max(0.02, 1.0 - r2)));',
  '  vec3 n = normalize(mix(sph, shapeN(o, vK.x), smoothstep(1.5, 5.0, vK.z)));',
  '  vec3 P = vC.xyz + (vBx * vQ.x + vBy * vQ.y + vBz * z) * vC.w;',
  '  vec3 col = lightBoulder(n, vSunO, vSatO, vUpO, vMz, sunAt(P), P.z + uH, vK.y);',
  '  gl_FragColor = vec4(ringTone(col), cov);',
  '  #include <encodings_fragment>',
  '#endif',
  '}',
].join('\n');

var RING_MESH_VS = [
  RING_GLSL_COMMON, RING_GLSL_WAKES, RING_GLSL_DEPTH, RING_GLSL_PARTICLE, RING_GLSL_SHAPE,
  'attribute float iO;',
  'uniform mat4 uVP; uniform vec3 uSat; uniform vec2 uLodK; uniform float uTier;',
  'varying vec3 vD, vSunO, vSatO, vUpO, vViewO, vPc; varying vec3 vK;',
  'void main() {',
  '  vec4 p = particle(int(iO + 0.5));',
  '  float d = length(p.xyz), a = p.w;',
  '  bool here = a > 0.0 && (uTier < 0.5 ? (d < a * uLodK.x && d >= a * uLodK.y) : d < a * uLodK.y);',
  '  if (!here) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  mat3 M = rotOf(iB.yzw, spinOf(a));',
  '  float s = shapeOf();',
  '  vec3 q = position * shapeR(position, s) * a;',
  '  vPc = p.xyz + M * q;',
  '  vD = position; vK = vec3(s, 0.86 + 0.28 * fract(iB.z * 5.7 + iB.w), a);',
  '  vSunO = uSun * M; vSatO = uSat * M; vUpO = vec3(0.0, 0.0, 1.0) * M; vViewO = -vPc * M;',
  '  gl_Position = uVP * vec4(vPc, 1.0);',
  '  gl_Position.z = (2.0 * nearDepth(gl_Position.w) - 1.0) * gl_Position.w;',
  '}',
].join('\n');

var RING_MESH_FS = [
  RING_GLSL_COMMON, RING_GLSL_SHAPE, RING_GLSL_LIGHT,
  'uniform sampler2D tIce;',
  'varying vec3 vD, vSunO, vSatO, vUpO, vViewO, vPc; varying vec3 vK;',
  // Triplanar regolith: tangent-normal tilt in xyz, brightness in w
  'vec4 iceAt(vec3 p, vec3 w, vec3 n) {',
  '  vec3 a = texture2D(tIce, p.yz).rgb, b = texture2D(tIce, p.zx).rgb, c = texture2D(tIce, p.xy).rgb;',
  '  vec3 t = vec3(0.0, a.xy * 2.0 - 1.0) * w.x + vec3(b.y * 2.0 - 1.0, 0.0, b.x * 2.0 - 1.0) * w.y + vec3(c.xy * 2.0 - 1.0, 0.0) * w.z;',
  '  return vec4(t, a.z * w.x + b.z * w.y + c.z * w.z);',
  '}',
  'void main() {',
  '  vec3 dir = normalize(vD), n = shapeN(dir, vK.x), v = normalize(vViewO);',
  '  float R = shapeR(dir, vK.x), dist = length(vPc);',
  '  vec3 p = dir * R * vK.z, w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;',
  // Grain at two fixed physical scales, so a pebble and a house-sized block
  // read as the same material at different sizes
  '  vec4 g1 = iceAt(p / 2.6 + vK.x * 0.37, w, n);',
  '  vec4 g2 = iceAt(p / 0.42 + vK.x * 0.71, w, n);',
  '  float f1 = 1.0 - smoothstep(60.0, 260.0, dist), f2 = 1.0 - smoothstep(9.0, 45.0, dist);',
  '  n = normalize(n + g1.xyz * 0.85 * f1 + g2.xyz * 0.60 * f2);',
  '  float alb = vK.y * (1.0 + (g1.w - 0.5) * 0.55 * f1 + (g2.w - 0.5) * 0.35 * f2);',
  '  alb *= mix(0.72, 1.08, smoothstep(0.45, 0.95, R));',      // hollows sit a little darker
  '  float vis = sunAt(vPc);',
  '  vec3 col = lightBoulder(n, vSunO, vSatO, vUpO, v, vis, vPc.z + uH, alb);',
  // Clean ice facets catch the Sun now and then
  '  float sp = pow(max(0.0, dot(n, normalize(vSunO + v))), 90.0) * step(0.80, g2.w) * f2;',
  '  col += vec3(1.0, 0.98, 0.95) * sp * vis * uLocalSun * uSunE * 0.5;',
  '  gl_FragColor = vec4(ringTone(col), 1.0);',
  '  #include <encodings_fragment>',
  '}',
].join('\n');

/* ── Globe: shadow of the rings ──────────────────────────────────────────── */

function ringPatchGlobe(mat, U) {
  mat.onBeforeCompile = function (sh) {
    sh.uniforms.tTauFar = U.tTauFar;
    sh.uniforms.uRingSun = U.uSun;
    sh.uniforms.uSpinCS = U.uSpinCS;
    sh.vertexShader = 'varying vec3 vBody;\nuniform vec2 uSpinCS;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vBody = vec3(position.x * uSpinCS.x - position.y * uSpinCS.y,' +
      ' position.x * uSpinCS.y + position.y * uSpinCS.x, position.z * ' + RING_FLAT.toFixed(5) + ');');
    sh.fragmentShader = 'varying vec3 vBody;\nuniform sampler2D tTauFar;\nuniform vec3 uRingSun;\n' + sh.fragmentShader.replace(
      '#include <lights_fragment_end>',
      ['#include <lights_fragment_end>',
        'reflectedLight.directDiffuse *= 0.66;',              // keep the cloud bands below white
        '{',
        '  float sz = abs(uRingSun.z) < 0.004 ? 0.004 : uRingSun.z;',
        '  float s = -vBody.z / sz;',                       // sunward ray to the ring plane
        '  vec2 h = vBody.xy + uRingSun.xy * s;',
        '  float u = (length(h) * ' + RING_REQ_KM.toFixed(1) + ' - 74400.0) / 66304.0;',
        '  float op = texture2D(tTauFar, vec2(clamp(u, 0.0, 1.0), 0.5)).r;',
        '  if (s > 0.0 && u > 0.0 && u < 1.0) {',
        '    float t = pow(max(1.0 - op, 0.0041), 1.0 / max(abs(sz), 0.02));',
        '    reflectedLight.directDiffuse *= t; reflectedLight.directSpecular *= t;',
        '  }',
        '}'].join('\n'));
  };
  mat.needsUpdate = true;
}

/* ── SaturnRings ─────────────────────────────────────────────────────────── */

class SaturnRings {
  /**
   * @param {ThreeJSRenderer} host
   * @param {THREE.Group} group   Saturn's group: pole along +Z, unit = 1 radius
   * @param {THREE.Material} globeMat
   */
  constructor(host, group, globeMat) {
    this.host = host;
    this.ready = false;
    this.near = false;                 // the near pass draws this frame
    this.quality = (typeof window !== 'undefined' && (window.innerWidth < 768 || 'ontouchstart' in window)) ? 0.45 : 1;
    this._slow = 0;
    this.pole = poleQuat('saturn');
    this._poleInv = this.pole.clone().invert();
    var blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    blank.needsUpdate = true;
    var V3 = function (x, y, z) { return new THREE.Vector3(x || 0, y || 0, z || 0); };
    var arr = function (n, f) { var a = []; for (var i = 0; i < n; i++) a.push(f(i)); return a; };
    this.U = {
      tTau: { value: blank }, tTauFar: { value: blank }, tTint: { value: this._tintTexture() },
      uSun: { value: V3(1, 0, 0) }, uExp: { value: 1 }, uShine: { value: 0.03 }, uSpinCS: { value: new THREE.Vector2(1, 0) },
      uCam: { value: V3() }, uHole: { value: 0 }, uBack: { value: 0 }, uMask: { value: 0 },
    };
    // Near pass: same names, own values (its Sun lives in the local frame)
    this.N = {
      tTau: this.U.tTau, tTauFar: this.U.tTauFar, tTint: this.U.tTint,
      tNrm: { value: blank }, tHgt: { value: blank }, tIce: { value: blank }, tRub: { value: blank }, tShadow: { value: blank },
      uSun: { value: V3(1, 0, 0) }, uSat: { value: V3(-1, 0, 0) }, uExp: this.U.uExp, uShine: this.U.uShine, uBack: this.U.uBack,
      uVP: { value: new THREE.Matrix4() }, uLogF: { value: 1 }, uH: { value: 1 }, uHa: { value: 1 },
      uRi: { value: 0 }, uRf: { value: 0 }, uRm: { value: 1e8 }, uLam: { value: 50 },
      uWake: { value: arr(RING_WAVES, function () { return new THREE.Vector4(); }) },
      uL: { value: arr(RING_OCT, function () { return 1; }) }, uTop: { value: arr(RING_OCT, function () { return 1; }) },
      uLod: { value: arr(RING_OCT, function () { return new THREE.Vector2(); }) },
      uKeep: { value: arr(RING_OCT, function () { return 0; }) },
      uOff: { value: arr(RING_OCT, function () { return new THREE.Vector2(); }) },
      uBox: { value: arr(RING_OCT, function () { return new THREE.Vector2(); }) },
      uFine: { value: 0 }, uAnchor: { value: new THREE.Vector2() }, uSig: { value: 3 }, uShear: { value: 0 }, uOmT: { value: 0 }, uTauRef: { value: 1 }, uTauLoc: { value: 1 }, uTauCast: { value: 0.3 },
      uLocalSun: { value: 1 }, uLocalSat: { value: 0 }, uSunE: { value: 1 }, uTintLoc: { value: V3(1, 1, 1) },
      uShM: { value: new THREE.Matrix4() }, uShK: { value: new THREE.Vector4() }, uShMin: { value: 0 },
      uPx: { value: 1000 }, uLodK: { value: new THREE.Vector2(60, 10) },
    };

    // The disc, edge to edge plus the F ring, in units of the equatorial radius
    var geo = new THREE.RingGeometry(74380 / RING_REQ_KM, 140720 / RING_REQ_KM, 720, 1);
    this.disc = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.U, vertexShader: RING_DISC_VS, fragmentShader: RING_DISC_FS,
      side: THREE.DoubleSide, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      extensions: { derivatives: true },
    }));
    this.disc.visible = false;                        // until the profile is in
    group.add(this.disc);
    ringPatchGlobe(globeMat, this.U);

    this._local = null;                               // near-pass bookkeeping (lazy)
    this._v = V3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this.labels = [];
    var self = this;
    fetch('/data/saturn-rings.bin').then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (b) {
      if (b) self.setProfile(new Uint8Array(b));
    }).catch(function () { /* offline: the globe stays, without rings */ });
  }

  _tintTexture() {
    var n = 512, d = new Uint8Array(n * 4);
    for (var i = 0; i < n; i++) {
      var c = this.tintAt(74400 + (i + 0.5) / n * 66304);
      for (var k = 0; k < 3; k++) d[i * 4 + k] = Math.round(255 * Math.min(1, c[k]));
      d[i * 4 + 3] = 255;
    }
    var t = new THREE.DataTexture(d, n, 1, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }
  // Linear RGB, scaled so 1 = the brightest ring
  tintAt(r) {
    var T = RING_TINT, i = 0;
    while (i < T.length - 2 && r > T[i + 1][0]) i++;
    var a = T[i], b = T[i + 1], f = Math.max(0, Math.min(1, (r - a[0]) / (b[0] - a[0])));
    var w = (a[1] + (b[1] - a[1]) * f) / 0.6;
    return [2, 3, 4].map(function (k) { return w * Math.pow(a[k] + (b[k] - a[k]) * f, 2.2); });
  }

  setProfile(bytes) {
    this.profile = bytes;
    var gl2 = this.host.renderer.capabilities.isWebGL2;
    // 1 km samples as a 256-wide block (a 66,304 px strip would not fit a GPU)
    var fine = new Uint8Array(256 * 259 * 4);
    for (var i = 0; i < bytes.length; i++) { fine[i * 4] = bytes[i]; fine[i * 4 + 3] = 255; }
    var t = new THREE.DataTexture(fine, 256, 259, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    this.U.tTau.value = t;
    // Wide views average OPACITY, not optical depth: a gap half a pixel wide
    // lets half the light through however thick its neighbour is
    var w = Math.min(8192, this.host.renderer.capabilities.maxTextureSize);
    if (!gl2) w = Math.min(w, 4096);
    var far = new Uint8Array(w * 4), n = bytes.length;
    for (var j = 0; j < w; j++) {
      var i0 = Math.floor(j / w * n), i1 = Math.max(i0 + 1, Math.floor((j + 1) / w * n)), s = 0;
      for (var k = i0; k < i1; k++) { var q = bytes[k] / 255; s += 1 - Math.exp(-q * q * 5.5); }
      far[j * 4] = Math.round(255 * s / (i1 - i0)); far[j * 4 + 3] = 255;
    }
    var f = new THREE.DataTexture(far, w, 1, THREE.RGBAFormat);
    f.generateMipmaps = true; f.minFilter = THREE.LinearMipmapLinearFilter; f.magFilter = THREE.LinearFilter;
    f.needsUpdate = true;
    this.U.tTauFar.value = f;
    this.disc.visible = true;
    this.ready = true;
  }

  /* ── Near pass: buffers, built the first time someone gets close ───────── */

  _build() {
    var R = _mulberry32(20081818), N = RING_POOL, self = this;
    // One periodic patch of discs that do not overlap (dart throwing), radii
    // drawn from a^-3 inside the octave. Sizes are fractions of the patch.
    var A = new Float32Array(N * 4), B = new Float32Array(N * 4);
    var G = 128, cells = []; for (var c = 0; c < G * G; c++) cells.push([]);
    var RAD = 1 / 420;                                 // typical radius / patch size
    for (var i = 0; i < N; i++) {
      var s = 1 / Math.sqrt(1 + 3 * R()), x = 0, y = 0;
      for (var tr = 0; tr < 24; tr++) {
        x = R(); y = R();
        var ok = true, cx = Math.floor(x * G), cy = Math.floor(y * G);
        for (var v = -1; v <= 1 && ok; v++) for (var u = -1; u <= 1 && ok; u++) {
          var L = cells[((cy + v + G) % G) * G + (cx + u + G) % G];
          for (var k = 0; k < L.length; k++) {
            var dx = Math.abs(L[k][0] - x), dy = Math.abs(L[k][1] - y);
            dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
            if (dx * dx + dy * dy < Math.pow((L[k][2] + s) * RAD, 2)) { ok = false; break; }
          }
        }
        if (ok) break;
      }
      cells[Math.floor(y * G) * G + Math.floor(x * G)].push([x, y, s]);
      var g = Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
      A.set([x, y, Math.max(-2.2, Math.min(2.2, g)), s], i * 4);
      B.set([(i + 0.5) / N, R(), R(), R()], i * 4);
    }
    this._A = A; this._B = B;
    var iA = new THREE.InstancedBufferAttribute(A, 4), iB = new THREE.InstancedBufferAttribute(B, 4);

    this.scene = new THREE.Scene(); this.scene.autoUpdate = false;
    this.shScene = new THREE.Scene(); this.shScene.autoUpdate = false;
    this.cam = new THREE.Camera();                     // the shaders carry their own matrix
    var add = function (scene, geoI, mat, order) {
      var m = new THREE.Mesh(geoI, mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = order;
      scene.add(m); return m;
    };
    var quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    this.quads = []; this.shQuads = [];
    for (var o = 0; o < RING_OCT; o++) {
      var gq = new THREE.InstancedBufferGeometry();
      gq.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
      gq.setIndex([0, 1, 2, 0, 2, 3]);
      gq.setAttribute('iA', iA); gq.setAttribute('iB', iB);
      gq.instanceCount = 0;
      var un = Object.assign({}, this.N, { uOct: { value: o } });
      // Big octaves first: they hide most of what the small ones would shade
      this.quads.push(add(this.scene, gq, new THREE.ShaderMaterial({
        uniforms: un, vertexShader: RING_QUAD_VS, fragmentShader: RING_QUAD_FS, alphaToCoverage: true, side: THREE.DoubleSide,
      }), 2 + o));
      this.shQuads.push(add(this.shScene, gq, new THREE.ShaderMaterial({
        uniforms: un, vertexShader: RING_QUAD_VS, fragmentShader: RING_QUAD_FS, defines: { SHADOW: 1 }, side: THREE.DoubleSide,
      }), o));
    }
    // Real geometry for everything big on screen, two tiers
    this.tiers = [{ detail: 6, max: 1400 }, { detail: 34, max: 48 }].map(function (t, k) {
      var gm = new THREE.InstancedBufferGeometry(), ico = self._ico(t.detail);
      gm.setAttribute('position', new THREE.BufferAttribute(ico.pos, 3)); gm.setIndex(new THREE.BufferAttribute(ico.idx, 1));
      var a = new THREE.InstancedBufferAttribute(new Float32Array(t.max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      var b = new THREE.InstancedBufferAttribute(new Float32Array(t.max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      var oc = new THREE.InstancedBufferAttribute(new Float32Array(t.max), 1).setUsage(THREE.DynamicDrawUsage);
      gm.setAttribute('iA', a); gm.setAttribute('iB', b); gm.setAttribute('iO', oc);
      gm.instanceCount = 0;
      add(self.scene, gm, new THREE.ShaderMaterial({
        uniforms: Object.assign({}, self.N, { uTier: { value: k } }), vertexShader: RING_MESH_VS, fragmentShader: RING_MESH_FS,
      }), k);
      return { geo: gm, a: a, b: b, o: oc, max: t.max };
    });
    this._pick = []; for (o = 0; o < RING_OCT; o++) this._pick.push([]);

    var E = RING_SHEET_FAR * 1.02, gs = new THREE.BufferGeometry();
    gs.setAttribute('position', new THREE.Float32BufferAttribute([-E, -E, 0, E, -E, 0, E, E, 0, -E, E, 0], 3));
    gs.setIndex([0, 1, 2, 0, 2, 3]);
    add(this.scene, gs, new THREE.ShaderMaterial({
      uniforms: this.N, vertexShader: RING_SHEET_VS, fragmentShader: RING_SHEET_FS,
      side: THREE.DoubleSide, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      extensions: { derivatives: true, fragDepth: true, shaderTextureLOD: true },
    }), 40);

    var load = function (file, repeat, set) {
      self.host._texLoader.load(self.host._textureBase + 'rings/' + file, function (t) {
        if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; } else { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
        t.flipY = false; t.needsUpdate = true; set(t);
      });
    };
    load('boulders_n.jpg', false, function (t) { self.N.tNrm.value = t; });
    load('boulders_h.jpg', false, function (t) { self.N.tHgt.value = t; });
    load('ice.jpg', true, function (t) { self.N.tIce.value = t; });
    load('rubble.jpg', true, function (t) { t.anisotropy = 8; self.N.tRub.value = t; });
    this._local = { X: 0, Y: 0, t: 0, lam: null, r: 0 };
  }

  // Indexed geodesic sphere (THREE's own is not indexed)
  _ico(detail) {
    var g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, map = {}, pos = [], idx = [];
    for (var i = 0; i < p.count; i++) {
      var x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = Math.round(x * 2e4) + '_' + Math.round(y * 2e4) + '_' + Math.round(z * 2e4);
      if (map[k] === undefined) { map[k] = pos.length / 3; pos.push(x, y, z); }
      idx.push(map[k]);
    }
    g.dispose();
    return { pos: new Float32Array(pos), idx: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) };
  }

  /* ── Per frame ─────────────────────────────────────────────────────────── */

  /**
   * @param {object} f      Saturn's frame slot {x, y, z} (AU, heliocentric)
   * @param {number} scale  world size of one Saturn radius this frame (AU)
   * @param {number} spin   rotation of the globe about its pole (rad)
   * @param {object|null} ring  frame.ring, page-owned:
   *   ox,oy,oz  camera offset from Saturn's centre, AU, ecliptic axes
   *   dt        seconds of ring time since the last frame
   *   local     RingPhysics.local(camera radius)
   *   octaves   [{a: top radius m, n: particles per m^2 at tau 1, share: of tau}]
   *   fine      share of tau below the last octave
   *   tau       mean optical depth around the camera
   */
  update(f, scale, spin, ring) {
    var U = this.U, cam = this.host._camPos, v = this._v;
    U.uSpinCS.value.set(Math.cos(spin), Math.sin(spin));
    U.uSun.value.set(-f.x, -f.y, -(f.z || 0)).normalize().applyQuaternion(this._poleInv);
    v.set(cam.x - f.x, cam.y - f.y, cam.z - (f.z || 0)).applyQuaternion(this._poleInv);
    U.uCam.value.copy(v).multiplyScalar(1 / scale);
    // Exposure: near equinox the Sun grazes the rings and they really are much
    // dimmer than the globe. An eye (or a camera) opens up; do most of that.
    var mu0 = Math.max(0.03, Math.abs(U.uSun.value.z));
    U.uExp.value = 1.18 * Math.pow(0.45 / (mu0 / (mu0 + 0.5)), 0.72);
    // The unlit face only gets what filters through; its photographs are long exposures
    var side = U.uCam.value.z * U.uSun.value.z / (0.05 * U.uCam.value.length());
    U.uExp.value *= 1 + 0.55 * (0.5 - 0.5 * Math.max(-1, Math.min(1, side)));
    U.uShine.value = 0.035;

    this.near = false; this.labels.length = 0;
    if (this.ready && ring) this._updateNear(ring);
    U.uHole.value = this.near ? 1 : 0;
  }

  _updateNear(ring) {
    var N = this.N, H = this.host, v = this._v;
    v.set(ring.ox, ring.oy, ring.oz).applyQuaternion(this._poleInv).multiplyScalar(RING_AU_M);
    var h = v.z, rc = Math.hypot(v.x, v.y), lam = Math.atan2(v.y, v.x), rKm = rc / 1000;
    if (Math.abs(h) > RING_SHEET_FAR || rKm < 74300 || rKm > 140800) { if (this._local) this._local.lam = null; return; }
    if (!this.scene) this._build();
    this.near = true;
    var P = ring.local, S = this._local;

    // Position in a frame that rides with the ring: X outward, Y along the
    // orbit (m). Re-anchored whenever the camera comes back or jumps.
    if (S.lam === null || Math.abs(rc - S.r) > 4e5) {
      S.X = 0; S.Y = 0; S.t = 0; S.lam = lam; S.r = rc; S.om = P.omega; S.sh = P.shear;
    }
    var dl = lam - S.lam - S.om * ring.dt;
    dl -= 2 * Math.PI * Math.round(dl / (2 * Math.PI));
    S.Y += rc * dl; S.X += rc - S.r; S.t += ring.dt; S.lam = lam; S.r = rc;

    // Local axes: radial, along the orbit, pole
    var cl = Math.cos(lam), sl = Math.sin(lam), m = this._m;
    m.set(cl, -sl, 0, 0, sl, cl, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    var toEcl = this._q.setFromRotationMatrix(m).premultiply(this.pole);
    var toLoc = toEcl.clone().invert();
    N.uSun.value.copy(this.U.uSun.value).applyQuaternion(this.pole).applyQuaternion(toLoc);
    N.uSat.value.set(-1, 0, 0);

    // Camera at the origin; only its attitude matters
    var c = H.camera, near = 0.08, far = 4e5, view = new THREE.Matrix4(), proj = new THREE.Matrix4();
    var att = toLoc.multiply(c.quaternion);
    view.makeRotationFromQuaternion(att.clone().invert());
    var top = near * Math.tan(c.fov * Math.PI / 360), right = top * c.aspect;
    proj.makePerspective(-right, right, top, -top, near, far);
    N.uVP.value.multiplyMatrices(proj, view);
    N.uLogF.value = 1 / Math.log2(far + 1);
    var fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(att);

    N.uH.value = h; N.uHa.value = Math.max(0.5, Math.abs(h));
    N.uRi.value = Math.floor(rKm) - 74400; N.uRf.value = rKm - Math.floor(rKm); N.uRm.value = rc;
    N.uAnchor.value.set(S.X - 4096 * Math.floor(S.X / 4096), S.Y - 4096 * Math.floor(S.Y / 4096));
    N.uSig.value = P.H / 2.6;
    N.uShear.value = S.sh * S.t; N.uOmT.value = (S.om * S.t) % (2 * Math.PI * 4000);
    N.uTauLoc.value = ring.tau; N.uLam.value = P.lambda;
    var tint = this.tintAt(rKm); N.uTintLoc.value.set(tint[0], tint[1], tint[2]);
    N.uLocalSun.value = this._globeShadow(cl * rKm / RING_REQ_KM, sl * rKm / RING_REQ_KM);
    N.uLocalSat.value = (0.5 + 0.5 * (cl * this.U.uSun.value.x + sl * this.U.uSun.value.y)) * 3.632e9 / (rKm * rKm);
    N.uSunE.value = this.U.uExp.value * 0.92;

    this._wakes(P, S);

    // Octaves: draw radius from the pixel size, patch just big enough for the view
    var px = H.H * H.DPR / (2 * Math.tan(c.fov * Math.PI / 360)), Q = this.quality;
    N.uPx.value = px;
    N.uLodK.value.set(px / (19 * H.DPR), px / (110 * H.DPR));
    var tauRef = Math.max(0.02, ring.tau), minPx = 0.7 + 1.9 / Q;
    N.uTauRef.value = tauRef;
    var peak = P.wakes > 0 ? 1.9 : 1.05, fh = Math.hypot(fwd.x, fwd.y), dist = Math.max(3, Math.abs(h));
    this.count = 0;
    for (var o = 0; o < RING_OCT; o++) {
      var oc = ring.octaves[o], q = this.quads[o], on = !!oc;
      N.uLod.value[o].set(0, 0); N.uKeep.value[o] = 0;
      if (!on) { q.visible = this.shQuads[o].visible = false; continue; }
      var Rv = Math.min(5200, oc.a * 0.7 * px / (minPx * H.DPR)), wide = o < 3 ? 1.75 : 1.32;
      var need = oc.n * tauRef * peak, room = RING_POOL * (0.35 + 0.65 * Q);
      if (need * Rv * wide * Rv * wide > room) Rv = Math.sqrt(room / need) / wide;
      // In steps: the patch is the ruler every particle is placed with, and one
      // that stretched with the local optical depth would slide the whole field
      Rv = Math.pow(2, Math.floor(Math.log2(Rv) * 2) / 2);
      var L = Rv * wide;
      N.uLod.value[o].set(Rv, oc.share);
      N.uTop.value[o] = oc.a; N.uL.value[o] = L;
      var bx = fwd.x * Rv * 0.6 * (o < 3 ? 0.4 : 1), by = fwd.y * Rv * 0.6 * (o < 3 ? 0.4 : 1);
      N.uBox.value[o].set(bx, by);
      var qx = (S.X + bx) / L, qy = (S.Y + by + N.uShear.value * (S.X + bx)) / L;
      N.uOff.value[o].set(qx - Math.floor(qx), qy - Math.floor(qy));
      N.uKeep.value[o] = oc.n * tauRef * L * L / RING_POOL;
      var cnt = Math.min(RING_POOL, Math.ceil(oc.n * tauRef * 1.35 * peak * L * L));
      on = Math.abs(h) - P.H < Rv;
      q.geometry.instanceCount = on ? cnt : 0; q.visible = on && cnt > 0;
      if (q.visible) this.count += cnt;
    }
    N.uFine.value = ring.fine;
    N.uTauCast.value = ring.tau * 0.30;               // measured against the shadow map's own average
    this._meshes(ring, fwd, fh);
    this._shadowFrame(ring, fwd, dist, P);
  }

  _globeShadow(x, y) {                                 // same test as the disc shader
    var s = this.U.uSun.value, sz = s.z / RING_FLAT, ss = s.x * s.x + s.y * s.y + sz * sz;
    var b = (x * s.x + y * s.y) / ss;
    if (b > 0) return 1;
    var d = Math.hypot(x - b * s.x, y - b * s.y, b * sz), pen = 0.0012 - 4.9e-4 * b;
    var t = Math.max(0, Math.min(1, (d - 1 + pen) / (2 * pen)));
    return t * t * (3 - 2 * t);
  }

  // Wakes swing: shear winds each crest from open to tightly trailing, and
  // self-gravity amplifies it on the way past ~21 deg (Hedman et al. 2007: 18
  // to 26 deg). Each wave lives one such swing, then restarts elsewhere.
  _wakes(P, S) {
    var W = this.N.uWake.value, u0 = 0.7, span = 4.6, st = S.sh * S.t;
    for (var i = 0; i < RING_WAVES; i++) {
      var c = st + (i / RING_WAVES) * span, n = Math.floor(c / span), u = u0 + c - n * span;
      var R = _mulberry32((i + 1) * 7919 + n * 104729 + (P.key.charCodeAt(0) << 8));
      var lam = P.lambda * (0.62 + 0.95 * R()), ky = 2 * Math.PI / (lam * Math.hypot(1, 2.6));
      var up = Math.min(1, (u - u0) / 1.7), dn = Math.min(1, Math.max(0, (u - 2.6) / (u0 + span - 2.6)));
      var amp = P.wakes * 0.80 * up * up * (3 - 2 * up) * (1 - dn * dn * (3 - 2 * dn));
      var kx = ky * u, ph = kx * S.X + ky * S.Y + 6.2831853 * R();
      W[i].set(kx, ky, ph % (2 * Math.PI), amp);
    }
  }

  _wakeAt(x, y) {                                      // wakeDensity() of the shaders
    var W = this.N.uWake.value, f = W.map(function (w) { return w.x * x + w.y * y + w.z; }), s = 0, n = RING_WAVES;
    for (var i = 0; i < n; i++) s += W[i].w * Math.sin(f[i]) * (0.45 + 0.95 * Math.sin(f[(i + 1) % n] - f[(i + 3) % n]));
    return Math.max(0.12, Math.min(2.6, Math.exp(s) * 0.80));
  }

  // Which particles are big enough on screen to deserve geometry. Same
  // placement as the vertex shader, only coarser; a third of the octaves per
  // frame, because the answer changes slowly.
  _meshes(ring, fwd, fh) {
    var N = this.N, A = this._A, B = this._B, K = N.uLodK.value.x * 1.2, h = N.uH.value, sg0 = N.uSig.value, om = N.uOmT.value, st = N.uShear.value;
    this._turn = ((this._turn || 0) + 1) % 3;
    var full = !this._pickKey || this._pickKey !== ring.local.key; this._pickKey = ring.local.key;
    for (var o = 0; o < RING_OCT; o++) {
      if (!full && o % 3 !== this._turn) continue;
      var out = this._pick[o]; out.length = 0;
      if (!this.quads[o].visible) continue;
      var L = N.uL.value[o], top = N.uTop.value[o], ox = N.uOff.value[o].x, oy = N.uOff.value[o].y;
      var bx = N.uBox.value[o].x, by = N.uBox.value[o].y, cnt = this.quads[o].geometry.instanceCount, slack = Math.min(0.07 * L, 2.3 * sg0) + 0.02, reach = top * K + slack;
      if (Math.abs(h) > reach + sg0 * 2.5) continue;
      var sx = 0.37 * o, sy = 0.61 * o, odd = o % 2;
      for (var i = 0, j = 0; i < cnt; i++, j += 4) {
        var qx = (odd ? A[j + 1] : A[j]) + sx, qy = (odd ? A[j] : A[j + 1]) + sy;
        var rx = qx - ox + 0.5; rx = rx - Math.floor(rx) - 0.5;
        var x = bx + rx * L; if (x > reach || x < -reach) continue;
        var ry = qy - oy - st * rx + 0.5; ry = ry - Math.floor(ry) - 0.5;
        var y = by + ry * L, d2 = x * x + y * y, a = top * A[j + 3], lim = a * K + slack;
        if (d2 > lim * lim) continue;
        var q = Math.max(0, Math.min(1, (a - 0.4) / 3.6));
        var z = sg0 * (1 - 0.65 * q * q * (3 - 2 * q)) * A[j + 2] * 1.25 * Math.cos(om + 6.2831853 * B[j + 3]) - h;
        d2 += z * z; if (d2 > lim * lim) continue;
        if (x * fwd.x + y * fwd.y + z * fwd.z < -top * 1.5 - slack) continue;   // behind the camera
        out.push(i, d2 / (A[j + 3] * A[j + 3]));
      }
    }
    // Merge, largest on screen first, into the two tiers
    var all = [];
    for (o = 0; o < RING_OCT; o++) {
      var t2 = N.uTop.value[o] * N.uTop.value[o];
      for (var p = 0; p < this._pick[o].length; p += 2) all.push([o, this._pick[o][p], this._pick[o][p + 1] / t2]);
    }
    all.sort(function (a, b) { return a[2] - b[2]; });
    // Too many for the buffer: move the hand-over closer instead of losing some
    if (all.length > this.tiers[0].max) N.uLodK.value.x *= Math.sqrt(this.tiers[0].max / all.length) * 0.97;
    for (var k = 0; k < 2; k++) {
      var T = this.tiers[k], n = Math.min(T.max, all.length);
      for (i = 0; i < n; i++) {
        var s = all[i][1] * 4;
        for (var c = 0; c < 4; c++) { T.a.array[i * 4 + c] = A[s + c]; T.b.array[i * 4 + c] = B[s + c]; }
        T.o.array[i] = all[i][0];
      }
      T.a.needsUpdate = T.b.needsUpdate = T.o.needsUpdate = true;
      T.geo.instanceCount = n;
    }
    this._big = all;
  }

  // One orthographic map along the sunbeam. With the Sun a few degrees above
  // the ring the map is a wide, flat strip, which is exactly the ring's shape.
  _shadowFrame(ring, fwd, dist, P) {
    var N = this.N, K = N.uShK.value, H = this.host;
    if (!H.renderer.capabilities.isWebGL2 || this.quality < 0.4 || dist > 1500 || N.uLocalSun.value < 0.02) { K.x = 0; return; }
    var w = this.quality > 0.8 ? 2048 : 1024, hh = w / 2;
    if (!this.shRT || this.shRT.width !== w) {
      if (this.shRT) this.shRT.dispose();
      this.shRT = new THREE.WebGLRenderTarget(w, hh, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.shRT.depthTexture = new THREE.DepthTexture(w, hh, THREE.UnsignedIntType);
      N.tShadow.value = this.shRT.depthTexture;
    }
    var s = N.uSun.value, R = Math.max(16, Math.min(900, dist * 5)), el = Math.max(0.03, Math.abs(s.z));
    var X = new THREE.Vector3(-s.y, s.x, 0).normalize(), Y = new THREE.Vector3().crossVectors(s, X);
    var halfY = R * el + P.H * 1.1, S = this._local;
    var fx = fwd.x * R * 0.62, fy = fwd.y * R * 0.62, cz = -N.uH.value;
    // Snap to whole texels of the ring frame, or shadow edges crawl
    var snap = function (axis, half, res) {
      var tx = 2 * half / res, cAbs = axis.x * (S.X + fx) + axis.y * (S.Y + fy), g = Math.round(cAbs / tx) * tx;
      return g - axis.x * S.X - axis.y * S.Y + axis.z * cz;
    };
    var cx = snap(X, R, w), cy = snap(Y, halfY, hh), cs = s.x * fx + s.y * fy + s.z * cz;
    var D = R * 1.6 + P.H / el;
    N.uShM.value.set(
      X.x / R, X.y / R, X.z / R, -cx / R,
      Y.x / halfY, Y.y / halfY, Y.z / halfY, -cy / halfY,
      -s.x / D, -s.y / D, -s.z / D, cs / D,
      0, 0, 0, 1);
    N.uShMin.value = R / w * 9;                         // 4.5 texels: finer specks only add noise
    K.set(1, 0.02 / (2 * D), 1 / w, 1 / hh);
    for (var o = 0; o < RING_OCT; o++) this.shQuads[o].visible = this.quads[o].visible && N.uTop.value[o] > N.uShMin.value;
  }

  /** Second pass. Call after the main scene; the depth buffer is reused. */
  render(renderer) {
    if (!this.near) return;
    if (this.N.uShK.value.x > 0.5) {
      renderer.setRenderTarget(this.shRT);
      renderer.clear(true, true, false);
      renderer.render(this.shScene, this.cam);
      renderer.setRenderTarget(null);
    }
    renderer.clearDepth();
    renderer.render(this.scene, this.cam);
    this._collectLabels();
  }

  // Up to four of the biggest boulders in view, for a size tag on the overlay
  _collectLabels() {
    var N = this.N, A = this._A, B = this._B, e = N.uVP.value.elements, out = this.labels, H = this.host;
    for (var i = 0; i < Math.min(60, this._big.length) && out.length < 4; i++) {
      var o = this._big[i][0], j = this._big[i][1] * 4, L = N.uL.value[o];
      var a = N.uTop.value[o] * A[j + 3]; if (a < 0.02) continue;
      var odd = o % 2, qx = (odd ? A[j + 1] : A[j]) + 0.37 * o, qy = (odd ? A[j] : A[j + 1]) + 0.61 * o;
      var rx = qx - N.uOff.value[o].x + 0.5; rx = rx - Math.floor(rx) - 0.5;
      var ry = qy - N.uOff.value[o].y - N.uShear.value * rx + 0.5; ry = ry - Math.floor(ry) - 0.5;
      var ph = N.uOmT.value + 6.2831853 * B[j + 1], ec = Math.min(N.uSig.value * 0.8, 0.03 * L) * B[j + 2];
      var x = N.uBox.value[o].x + rx * L + ec * Math.cos(ph), y = N.uBox.value[o].y + ry * L - 2 * ec * Math.sin(ph);
      var t = Math.max(0, Math.min(1, (a - 0.4) / 3.6)), sg = N.uSig.value * (1 - 0.65 * t * t * (3 - 2 * t));
      var z = sg * A[j + 2] * 1.25 * Math.cos(N.uOmT.value + 6.2831853 * B[j + 3]) - N.uH.value;
      // Same existence test as the shader
      if (N.uKeep.value[o] * this._wakeAt(x, y) - B[j] < 0.06) continue;
      var w = e[3] * x + e[7] * y + e[11] * z + e[15]; if (w <= 0) continue;
      var sx = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * H.W;
      var sy = (0.5 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5) * H.H;
      var rp = a * N.uPx.value / H.DPR / w;
      if (rp < 14 || rp > H.H * 0.45 || sx < 70 || sx > H.W - 90 || sy < 50 || sy > H.H - 40) continue;
      var clash = false; for (var k = 0; k < out.length; k++) if (Math.hypot(out[k].x - sx, out[k].y - sy) < 120) clash = true;
      if (!clash) out.push({ x: sx, y: sy, r: rp, m: 2 * a * 0.85 });
    }
  }

  drawLabels(g, keepOut) {
    if (!this.near || !this.labels.length) return;
    g.save();
    g.font = '12.5px "Archivo", sans-serif'; g.lineWidth = 1;
    this.labels.forEach(function (l) {
      var x = l.x + l.r * 0.72 + 4, y = l.y - l.r * 0.72 - 4;
      if ((keepOut || []).some(function (b) { return x < b[2] && x + 70 > b[0] && y < b[3] && y > b[1] - 8; })) return;
      g.strokeStyle = 'rgba(190,215,255,0.55)';
      g.beginPath(); g.moveTo(l.x + l.r * 0.55, l.y - l.r * 0.55); g.lineTo(x, y); g.lineTo(x + 12, y); g.stroke();
      var txt = l.m >= 1 ? l.m.toFixed(1) + ' m' : Math.round(l.m * 100) + ' cm', tw = g.measureText(txt).width;
      g.fillStyle = 'rgba(5,6,12,0.72)'; g.fillRect(x + 12, y - 8, tw + 10, 16);
      g.fillStyle = 'rgba(225,235,255,0.95)'; g.fillText(txt, x + 17, y + 3.5);
    });
    g.restore();
  }

  /** Steps the detail down when the GPU cannot keep up (dt: seconds) */
  pace(dt) {
    if (!this.near) { this._slow = 0; return; }
    this._slow = dt > 0.036 ? this._slow + 1 : Math.max(0, this._slow - 2);
    if (this._slow > 45 && this.quality > 0.22) { this.quality = Math.max(0.2, this.quality * 0.72); this._slow = 0; }
  }
}

if (typeof window !== 'undefined') window.SaturnRings = SaturnRings;
