/* NEO Radar: the Earth up close (renderer side). Classic <script>, loaded BEFORE
   renderer3d.js, served at /js/earth.js. ZERO physics and zero fetching of
   feeds: times, wind, flashes and file names arrive from the page
   (frame.earth), which gets them from /api/earth.

   One ray-traced ellipsoid, everything per pixel:

     ground      Blue Marble (August, no snow) tinted to the month of the year;
                 snow and sea ice on top are today's, from GFS
     sea         dark water, the sky's reflection and the Sun's glitter, as wide
                 as the wind that is blowing there makes it
     clouds      two layers read from the satellites' mosaic, carried by the wind
                 from the time of the picture to the present minute; they shade
                 each other and the ground
     air         single scattering through real density profiles (Rayleigh,
                 aerosols, ozone): blue limb, orange terminator, red eclipses
     night       city lights under the clouds, moonlight from the real Moon,
                 lightning flashes, the auroral oval, airglow
     detail      up close, NASA's 500 m tiles and the satellites' own 1-2 km
                 pictures replace the global maps under the camera              */

'use strict';

var EARTH_KM = 6378.137;
var EARTH_SHELL = 1.042;                 // the proxy sphere: top of the aurora
var EARTH_FL = 24;                       // lightning flashes alive at once

var EARTH_VS = [
  'varying vec3 vP; varying float vW;',
  'void main() {',
  '  vP = position;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '  vW = gl_Position.w;',
  '  #ifdef EARTH_PLAIN_DEPTH',
  '  #else',
  '  gl_Position.z = 0.0;',                                   // never clipped: depth is written per pixel
  '  #endif',
  '}',
].join('\n');

var EARTH_FS = [
  'precision highp float;',
  'uniform vec3 uCam, uSun, uMoon, uSunC;',                          // Earth-fixed axes, Earth radii (uSun: unit)
  'uniform float uPx, uT, uExpo, uMoonE, uBlk, uFade;',
  'uniform sampler2D tDay, tMask, tSeason, tC0, tC1, tWind, tGround, tAurora, tWx, tPal, tNoise;',
  'uniform sampler2D tDet, tDetN, tDetC;',
  'uniform vec4 uDet, uDetC; uniform vec3 uDetK;',            // window: origin and 1/size in uv; weights day, night, cloud
  'uniform vec3 uMonth;',
  'uniform vec3 uDt;',                                        // s since the picture: base, incoming, detail
  'uniform float uMixC, uHasC, uHasG, uHasW, uHasA, uLayer, uLayerK;',
  'uniform vec4 uFl[' + EARTH_FL + ']; uniform int uFlN;',
  'uniform float logDepthBufFC;',
  'varying vec3 vP; varying float vW;',
  '#include <common>',
  '#define TAU 6.2831853',
  '#define FLT 1.0033640898',                                 // equatorial / polar radius
  'const vec3 BR = vec3(36.96, 86.38, 210.9), BO = vec3(4.14, 11.98, 0.54);',   // per Earth radius
  'const float BM = 25.5, HR = 0.0012556, HM = 0.00018840;',

  // ── Air ──
  // Optical depth toward cos zenith c, in units of H x surface density (Schüler, GPU Pro 3)
  'float chap(float X, float h, float c) {',
  '  float s = sqrt(X + h);',
  '  if (c >= 0.0) return s / (s * c + 1.0) * exp(-h);',
  '  float x0 = sqrt(max(0.0, 1.0 - c * c)) * (X + h);',
  '  return min(2.0 * sqrt(x0) * exp(min(X - x0, 30.0)) - s / (1.0 - s * c) * exp(-h), 1e7);',
  '}',
  'vec3 sunT(float h, float mu) {',
  '  float a = chap(1.0 / HR, h / HR, mu) * HR, m = chap(1.0 / HM, h / HM, mu) * HM;',
  '  float q = (1.0 + h) / 1.0035, oz = 0.00235 / sqrt(max(1.0 - q * q * (1.0 - mu * mu), 0.0025)) * (h > 0.0035 && mu > 0.0 ? 0.0 : 1.0);',
  '  return exp(-min(BR * a + BM * 1.11 * m + BO * oz, 60.0));',
  '}',
  // Share of the Sun the Moon leaves uncovered at point p (Earth radii)
  'float eclipse(vec3 p) {',
  '  vec3 m = uMoon - p; float d = length(m), rm = 0.2725 / d, rs = 0.0046542, s = length(cross(m / d, uSun));',
  '  if (dot(m, uSun) < 0.0 || s > rs + rm) return 1.0;',
  '  float k = min(1.0, rm * rm / (rs * rs));',
  '  return 1.0 - k * (1.0 - smoothstep(abs(rs - rm) * 0.9, rs + rm, s));',
  '}',

  // ── Noise ── (tileable texture: r soft, g billows, b fine) on three planes, so it has no poles
  'vec3 tri(vec3 n, float f) {',
  '  vec3 w = pow(abs(n), vec3(6.0)); w /= w.x + w.y + w.z;',
  '  return texture2D(tNoise, n.yz * f).rgb * w.x + texture2D(tNoise, n.zx * f + 0.37).rgb * w.y + texture2D(tNoise, n.xy * f + 0.71).rgb * w.z;',
  '}',

  // ── Weather maps ──
  'vec2 windAt(vec2 uv, float l) {',                          // m/s; l = 0: 10 m, 1: 850 hPa, 2: 300 hPa
  '  float y = (clamp(fract(uv.y), 0.004, 0.996) + 2.0 - l) / 3.0;',
  '  return (texture2D(tWind, vec2(uv.x, y)).rg * 255.0 - 128.0) / (l > 1.5 ? 1.5 : 2.0);',
  '}',
  'vec2 drift(vec2 w, float cl, float dt) { return vec2(-w.x / max(cl, 0.12) / TAU, -w.y * 2.0 / TAU) * dt / 6.371e6; }',
  'vec3 pal(float row, float x) { return texture2D(tPal, vec2(clamp(x, 0.002, 0.998), (row + 0.5) / 4.0)).rgb; }',
  'vec3 lin(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }',

  'float gA, gB, gC; vec3 gO, gD;',
  'vec2 shell(float r) { float q = gB * gB - gA * (gC + 1.0 - r * r); if (q < 0.0) return vec2(1e9, -1e9); q = sqrt(q); return vec2(-gB - q, -gB + q) / gA; }',
  'vec2 toUv(vec3 n) { return vec2(atan(n.y, n.x) / TAU + 0.5, asin(clamp(n.z, -1.0, 1.0)) / PI + 0.5); }',
  'vec3 normalAt(float t, vec3 rd) { vec3 p = uCam + rd * t; return normalize(p * vec3(1.0, 1.0, FLT * FLT)); }',

  // Low cloud, high cloud, top height (0-1 = 0-16 km)
  'vec3 cloudsAt(vec2 a, vec2 b, vec2 da, vec2 db) {',
  '  vec3 x = texture2D(tC0, a + da * uDt.x).rgb, y = texture2D(tC0, b + db * uDt.x).rgb;',
  '  vec3 c = vec3(x.r, y.g, y.g > x.r ? y.b : x.b);',
  '  if (uMixC > 0.0) { x = texture2D(tC1, a + da * uDt.y).rgb; y = texture2D(tC1, b + db * uDt.y).rgb; c = mix(c, vec3(x.r, y.g, y.g > x.r ? y.b : x.b), uMixC); }',
  '  return c * uHasC;',
  '}',
  'vec2 winQ(vec2 uv, vec4 d) { return vec2(fract(uv.x - d.x), uv.y - d.y) * d.zw; }',          // 0-1 across a window of 8 x 5 tiles
  'vec2 winT(vec2 uv, vec4 d) { return vec2(fract(uv.x), 1.0 - uv.y) * d.zw; }',                  // tiles sit in the texture modulo 8 and 5
  'float inside(vec2 q) { vec2 e = smoothstep(vec2(0.0), vec2(0.05), q) * smoothstep(vec2(0.0), vec2(0.05), 1.0 - q); return e.x * e.y; }',
  'float aur(vec3 p) {',                                       // oval intensity at a point of the sky, with curtains
  '  vec2 uv = toUv(p); float a = texture2D(tAurora, uv).r; if (a < 0.012) return 0.0;',
  // arcs run along the oval, folded; faint rays cross them
  '  float w = texture2D(tNoise, vec2(uv.x * 2.0 + uT * 0.0009, uv.y * 3.0), 2.6).r - 0.5, c = texture2D(tNoise, vec2(uv.x * 3.0 - uT * 0.0012, uv.y * 13.0 + w * 0.45 + uT * 0.0005), 2.6).r, f = texture2D(tNoise, vec2(uv.x * 24.0 - uT * 0.004, uv.y * 4.0 + c * 0.2), 1.0).r;',
  '  return a * a * (0.28 + 2.1 * smoothstep(0.42, 0.86, c)) * (0.65 + 0.70 * smoothstep(0.3, 0.8, f)) * 2.0 + a * 0.10;',
  '}',

  'void main() {',
  '  vec3 rd = normalize(vP - uCam); vec3 K = vec3(1.0, 1.0, FLT);',
  '  gO = uCam * K; gD = rd * K; gA = dot(gD, gD); gB = dot(gO, gD); gC = dot(gO, gO) - 1.0;',
  '  vec2 top = shell(1.0157), g = shell(1.0); bool hit = g.x < 1e8 && g.x > 0.0;',
  '  float tc = -gB / gA, tEnd = hit ? g.x : tc;',
  '  if (tEnd < 0.0) discard;',
  '  float cosS = dot(rd, uSun);',

  // ── Scattering along the ray ──
  '  vec3 Lr = vec3(0.0), Lm = vec3(0.0), Tv = vec3(1.0); vec3 Sc = vec3(0.0);',
  '  if (top.x < 1e8) {',
  '    float ta = max(top.x, 0.0), tb = hit ? g.x : top.y, L = tb - ta, od = 0.0, om = 0.0, tp = ta; vec3 sS = normalize(uSun * K);',
  '    for (int i = 0; i < EARTH_STEPS; i++) {',
  '      float x = float(i + 1) / float(EARTH_STEPS), tn;',
  // steps crowd where the air is densest: at the ground, or at the tangent point
  // 12.0 / 12.0 is 1.0000001 on some graphics cards, and pow() of a negative number is not a number: the globe went black
  '      if (hit) tn = ta + L * (1.0 - pow(max(1.0 - x, 0.0), 2.2)); else { float y = 2.0 * x - 1.0; tn = ta + L * 0.5 * (1.0 + sign(y) * pow(abs(y), 2.0)); }',
  '      float t = 0.5 * (tp + tn), dt = tn - tp; tp = tn;',
  '      vec3 p = gO + gD * t; float r = length(p), h = max(r - 1.0, 0.0), dR = exp(-h / HR) * dt, dM = exp(-h / HM) * dt;',
  '      od += dR * 0.5; om += dM * 0.5;',
  '      vec3 T = sunT(h, dot(p, sS) / r) * exp(-(BR * od + BM * 1.11 * om));',
  '      Lr += T * dR; Lm += T * dM; od += dR * 0.5; om += dM * 0.5;',
  '    }',
  '    Tv = exp(-(BR * od + BM * 1.11 * om));',
  '    float gg = 0.76, pm = 1.5 * (1.0 - gg * gg) * (1.0 + cosS * cosS) / ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * cosS, 1.5));',
  '    Sc = BR * Lr * 0.1875 * (1.0 + cosS * cosS) * vec3(1.05, 1.12, 1.24) + vec3(BM) * Lm * 0.25 * pm;',
  '    Sc *= eclipse(uCam + rd * (hit ? g.x : max(tc, 0.0)));',
  '  }',

  '  vec3 col = vec3(0.0); float night = 1.0;',
  '  if (hit) {',
  '    vec3 N = normalAt(g.x, rd), E = normalize(vec3(-N.y, N.x, 1e-9)), Nn = cross(N, E); float cl = length(N.xy);',
  '    vec2 uv = toUv(N); float u2 = fract(uv.x + 0.5) - 0.5; if (fwidth(uv.x) > fwidth(u2) + 1e-6) uv.x = u2;',   // no seam at 180°
  '    float mu = dot(N, uSun), nv = max(dot(N, -rd), 0.02), foot = uPx * g.x / max(nv, 0.12) * 6371.0;',            // km per pixel
  '    float ecl = eclipse(N);',
  '    night = 1.0 - smoothstep(-0.12, 0.02, mu);',

  // Clouds first: the ground needs their shadows
  '    vec2 uL = uv, uH = uv;',
  '#ifndef EARTH_LITE',
  '    vec2 q = shell(1.00022); if (q.x > 0.0 && q.x < 1e8) uL += toUv(normalAt(q.x, rd)) - toUv(N);',
  '    q = shell(1.00140); if (q.x > 0.0 && q.x < 1e8) uH += toUv(normalAt(q.x, rd)) - toUv(N);',
  '    if (abs(uL.x - uv.x) > 0.3) uL.x = uv.x; if (abs(uH.x - uv.x) > 0.3) uH.x = uv.x;',
  '#endif',
  '    vec2 dL = vec2(0.0), dH = vec2(0.0);',
  '    if (uHasW > 0.5) { dL = drift(windAt(uv, 1.0), cl, 1.0); dH = drift(windAt(uv, 2.0), cl, 1.0); }',
  '    vec3 C = cloudsAt(uL, uH, dL, dH);',
  // Direction of the Sun on the map, uv per km of ground
  '    vec2 sm = vec2(dot(uSun, E) / max(cl, 0.05) / TAU, dot(uSun, Nn) / PI); float sl = sqrt(max(1e-6, 1.0 - mu * mu)); sm /= sl * 6371.0;',
  '    float tz = sl / max(mu, 0.05), km = C.z * 16.0;',
  // 8 km cells hold hundreds of small clouds: break the average up, keeping the mean cover
  '    float fine = 1.0 - smoothstep(0.9, 6.0, foot);',
  '#ifndef EARTH_LITE',
  '    if (fine > 0.0 && C.x + C.y > 0.004) {',
  '      vec3 pn = N - E * (dL.x * uDt.x * TAU * cl) - Nn * (dL.y * uDt.x * PI);',                  // the pattern travels with its cloud
  // every octave on axes of its own, folded at two scales: no grid shows through
  '      vec3 pr = vec3(0.36 * pn.x + 0.48 * pn.y - 0.80 * pn.z, -0.80 * pn.x + 0.60 * pn.y, 0.48 * pn.x + 0.64 * pn.y + 0.60 * pn.z);',
  '      vec3 w0 = tri(pr, 23.0) - 0.5, w1 = tri(pn, 97.0) - 0.5; pn += (E * w0.r + Nn * w0.b) * 0.0060 + (E * w1.b + Nn * w1.r) * 0.0014; pr += (E * w0.b - Nn * w0.r) * 0.0050 + (E * w1.r - Nn * w1.b) * 0.0010;',
  '      vec3 a = tri(pn, 14.0), b = tri(pr, 47.0); float f2 = 1.0 - smoothstep(0.5, 3.0, foot), f3 = 1.0 - smoothstep(0.12, 0.8, foot); vec3 z = mix(vec3(0.5), tri(pn.zxy, 163.0), f2), y = mix(vec3(0.5), tri(pr.yzx, 560.0), f3);',
  '      float n1 = clamp(0.5 + ((a.r - 0.5) * 0.34 + (b.r - 0.5) * 0.34 + (z.r - 0.5) * 0.26 + (y.r - 0.5) * 0.16) * 1.75, 0.0, 1.0), n2 = clamp(0.5 + ((a.r - 0.5) * 0.52 + (b.r - 0.5) * 0.32 + (z.b - 0.5) * 0.12) * 1.6, 0.0, 1.0);',
  '      float k = fine * (1.0 - uDetK.z * inside(winQ(uL, uDetC)) * smoothstep(0.10, 0.28, dot(N, uSunC)) * 0.80);',
  '      C.x = mix(C.x, smoothstep(n1 - 0.24, n1 + 0.34, C.x + 0.02) * (0.62 + 0.38 * C.x), k * 0.80 * (1.0 - C.x * C.x));',
  '      C.y = mix(C.y, smoothstep(n2 - 0.42, n2 + 0.42, C.y) * (0.45 + 0.55 * C.y), k * 0.70 * (1.0 - C.y * C.y));',
  '    }',
  '#endif',
  // The satellite's own picture under the camera, at 1-2 km
  '    float dw = 0.0;',
  '    if (uDetK.z > 0.0) {',
  '      vec2 ud = uL + mix(dL, dH, step(C.x, C.y)) * uDt.z; dw = uDetK.z * inside(winQ(ud, uDetC)) * smoothstep(0.10, 0.28, dot(N, uSunC));',
  '      if (dw > 0.0) {',
  '        vec4 d = texture2D(tDetC, winT(ud, uDetC)); vec3 b0 = texture2D(tDay, uv).rgb; float g3 = max(min(min(b0.r, b0.g), b0.b) * 0.95, 0.10);',
  '        float v = pow(clamp((min(min(d.r, d.g), d.b) - g3) / (0.88 - g3), 0.0, 1.0), 1.35), s = C.x + C.y, hs = s > 0.02 ? C.y / s : 0.0; dw *= d.a;',
  '        C.x = mix(C.x, v * (1.0 - hs), dw); C.y = mix(C.y, v * hs, dw);',
  '      }',
  '    }',
  // Relief: a higher top toward the Sun takes the light away
  '    float shL = 1.0, shH = 1.0, onG = 0.0, onL = 0.0;',
  '    if (mu > -0.1 && uHasC > 0.5) {',
  '      vec2 o1 = sm * 14.0, o2 = sm * clamp(9.0 * tz, 0.0, 190.0), o3 = sm * clamp(1.6 * tz, 0.0, 45.0);',
  '#ifndef EARTH_LITE',
  '      vec3 c1 = cloudsAt(uL + o1, uH + o1, dL, dH);',
  '      shH = clamp(1.0 - (c1.z * c1.y - C.z * C.y) * 16.0 / 14.0 * min(tz, 6.0) * 0.40, 0.45, 1.22);',
  '      shL = clamp(1.0 - (c1.x - C.x) * min(tz, 5.0) * 0.42, 0.5, 1.25);',
  '#endif',
  '      vec3 c2 = cloudsAt(uv + o3, uv + o2, dL, dH); onG = 1.0 - (1.0 - c2.x) * (1.0 - c2.y); onL = c2.y;',
  '    }',

  // Ground
  '    vec3 day = lin(texture2D(tDay, uv).rgb), m = texture2D(tMask, uv).rgb;',
  '    float water = smoothstep(0.35, 0.65, m.g);',
  '    float wq = inside(winQ(uv, uDet)); vec2 qg = winT(uv, uDet); float wg = uDetK.x * wq;',
  '    if (wg > 0.0) {',                                        // the tiles carry their own coastline: only water is that dark and blue
  '      vec4 dt = texture2D(tDet, qg); wg *= dt.a; day = mix(day, lin(dt.rgb), wg);',
  '      float w2 = (1.0 - smoothstep(0.012, 0.050, dt.r)) * (1.0 - smoothstep(0.03, 0.11, dt.g)); water = mix(water, w2, wg * step(0.02, m.g));',
  '    }',
  '    vec2 st = vec2(fract(uv.x), clamp(uv.y, 0.006, 0.994)); st.x = clamp(st.x, 0.002, 0.998);',
  '    vec2 ca = vec2(mod(uMonth.x, 4.0), 2.0 - floor(uMonth.x / 4.0)), cb = vec2(mod(uMonth.y, 4.0), 2.0 - floor(uMonth.y / 4.0));',
  '    vec3 sa = mix(texture2D(tSeason, (ca + st) / vec2(4.0, 3.0), -8.0).rgb, texture2D(tSeason, (cb + st) / vec2(4.0, 3.0), -8.0).rgb, uMonth.z);',
  '    day *= mix(exp2((sa * 255.0 - 128.0) / 63.0), vec3(1.0), water);',
  '    float wind = 6.0, snow = 0.0, ice = 0.0;',
  '    if (uHasG > 0.5) {',
  '      vec3 gr = texture2D(tGround, uv).rgb; float nn = fine > 0.0 ? tri(N, 60.0).b : 0.5;',
  '      wind = gr.b * 255.0 / 7.0; ice = smoothstep(0.02, 0.30, gr.r + (nn - 0.5) * 0.35 * step(0.01, gr.r)) * smoothstep(0.0, 0.5, gr.r * 1.6); snow = smoothstep(0.06, 0.30, gr.g + (nn - 0.5) * 0.16 * step(0.01, gr.g));',
  '      float dark = 1.0 - smoothstep(0.02, 0.09, dot(day, vec3(0.3, 0.6, 0.1)));',       // forest hides most of its snow
  '      day = mix(day, vec3(0.80, 0.84, 0.88) * (1.0 - 0.52 * dark), snow * (1.0 - water)); ice *= water;',
  '    }',
  // Mountains: 8-bit heights, slopes exaggerated three times
  '    vec3 Nr = N; float hgt = m.b * m.b;',
  '#ifndef EARTH_LITE',
  '    if (water < 0.9 && mu > -0.05) {',
  '      vec2 e = vec2(1.0 / 4096.0, 1.0 / 2048.0) * max(1.0, foot / 9.8); float hx = texture2D(tMask, uv + vec2(e.x, 0.0)).b, hy = texture2D(tMask, uv + vec2(0.0, e.y)).b;',
  '      vec2 sp = vec2((hx * hx - hgt) / max(e.x * cl, 1e-5), (hy * hy - hgt) / (e.y * 0.5)) * 8.85 / 40075.0; Nr = normalize(N - (E * sp.x + Nn * sp.y) * 3.0);',
  '    }',
  '#endif',
  '    float mg = max(dot(Nr, uSun), 0.0) * smoothstep(-0.02, 0.05, mu);',
  '    vec3 Tg = sunT(0.0, mu), Tc = sunT(0.0012, mu), Tl = sunT(0.00022, mu);',
  '    vec3 moonD = normalize(uMoon); float mm = uMoonE * max(dot(N, moonD), 0.0); vec3 Em = vec3(0.78, 0.90, 1.10) * mm;',
  '    vec3 sky = vec3(0.045, 0.085, 0.165) * smoothstep(-0.13, 0.35, mu) * ecl + Em * 0.15;',
  '    vec3 Eg = Tg * mg * ecl * (1.0 - 0.80 * onG) + sky * (1.0 - 0.4 * onG) + Em;',
  '    vec3 land = day * Eg * 1.12;',
  '    vec3 sea = vec3(0.0);',
  '    if (water > 0.0) {',
  '      vec3 H = normalize(uSun - rd); float nh = max(dot(N, H), 0.05), vh = max(dot(-rd, H), 0.0), s2 = 0.003 + 0.00512 * wind;',
  '      float F = 0.02 + 0.98 * pow(max(1.0 - vh, 0.0), 5.0), tb = (1.0 - nh * nh) / (nh * nh);',
  '      float gl = F * exp(-tb / s2) / (4.0 * PI * s2 * nv * pow(nh, 4.0)) * PI * smoothstep(-0.02, 0.06, mu);',
  '      float Fs = 0.02 + 0.98 * pow(max(1.0 - nv, 0.0), 5.0);',
  '      vec3 Hm = normalize(moonD - rd); float hm = max(dot(N, Hm), 0.05), tm = (1.0 - hm * hm) / (hm * hm);',
  '      vec3 w = day * 0.75 + vec3(0.0018, 0.0068, 0.0150);',
  '      sea = w * Eg * 1.1 + min(gl, 2.4) * Tg * ecl * (1.0 - onG) + sky * Fs * 0.9 + Em * min(0.02 * exp(-tm / s2) / (4.0 * PI * s2 * nv) * PI, 2.0);',
  '      sea = mix(sea, vec3(0.62, 0.69, 0.76) * Eg, ice);',
  '    }',
  '    col = mix(land, sea, water);',
  '    float lum = dot(day, vec3(0.3, 0.6, 0.1));',

  // City lights, dimmed and smeared by whatever cloud is over them
  '    float on = 1.0 - smoothstep(-0.13, -0.015, mu - 0.02);',
  '    if (on > 0.0) {',
  '      float a = m.r * m.r; if (uDetK.y * wq > 0.0) { vec4 nt = texture2D(tDetN, qg); float b = max(nt.r - 0.52 * nt.b - 0.035, 0.0) * 1.28; a = mix(a, b, uDetK.y * wq * nt.a); }',
  '      float s = texture2D(tMask, uv, 3.0).r; s *= s; float c0 = (1.0 - C.x) * (1.0 - C.y); c0 *= c0;',
  '      vec3 warm = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.82, 0.58), smoothstep(0.05, 0.6, a));',
  '      col += on * (warm * a * c0 * 1.9 + vec3(1.0, 0.62, 0.30) * s * (1.0 - c0) * 0.55);',
  '    }',

  // Cloud layers over it: what they do not reflect goes through, twice
  '    float cE = max(0.0, (mu + 0.035) / 1.035);',
  '    vec3 lw = vec3(0.98, 0.99, 1.0), lit = Tl * pow(cE, 0.86) * ecl * shL * (1.0 - 0.72 * onL) + sky * 1.15 + Em;',
  '    float A = C.x; col = col * (1.0 - A) * (1.0 - A) + lw * lit * A * 0.93;',
  '    lit = Tc * pow(cE, 0.86) * ecl * shH + sky * 0.8 + Em; A = C.y; col = col * (1.0 - A) * (1.0 - A) + lw * lit * A * 0.98;',

  // Lightning: each flash lights the inside of its cloud
  '    if (uFlN > 0 && night > 0.0) {',
  '      float gl = 0.0; for (int i = 0; i < ' + EARTH_FL + '; i++) { if (i >= uFlN) break; float d = 1.0 - dot(N, uFl[i].xyz); gl += uFl[i].w * (exp(-d * 9.0e4) * 1.6 + exp(-d * 9.0e3) * 0.35); }',
  '      col += vec3(0.72, 0.84, 1.0) * gl * night * (0.25 + 0.75 * (1.0 - (1.0 - C.x) * (1.0 - C.y)));',
  '    }',

  // ── Data layers ── the picture steps back, the numbers take the colour
  '    if (uLayerK > 0.0) {',
  '      vec3 wx = texture2D(tWx, uv).rgb; vec3 base = vec3(dot(col, vec3(0.3, 0.6, 0.1))) * 0.8 + vec3(0.020, 0.024, 0.034) + lum * 0.10 * (1.0 - water); vec3 c = base;',
  '      if (uLayer < 1.5) c = lin(pal(0.0, (wx.r * 127.5 - 30.0) / 85.0 )) * (0.72 + 0.28 * smoothstep(0.0, 0.3, lum + water * 0.1)) + base * 0.20;',
  '      else if (uLayer < 2.5) { float r = wx.g * wx.g * 40.0, a = smoothstep(0.03, 0.30, r); c = mix(base, lin(pal(1.0, pow(clamp(r / 25.0, 0.0, 1.0), 0.42))), a * 0.92); if (wx.b > 0.5) c = mix(c, vec3(0.75, 0.62, 0.95), a * 0.55); }',
  '      else {',
  // Wind: noise dragged along the flow, in two phases that hide each other's reset
  '        vec2 w0 = windAt(uv, 0.0); float sp = length(w0), s = 0.0; vec2 asp = vec2(1.0 / max(cl, 0.15), 2.0); float zf = max(1.0, foot / 11.0);',
  '        for (int ph = 0; ph < 2; ph++) {',
  '          float f = fract(uT * 0.22 + float(ph) * 0.5), wt = 1.0 - abs(2.0 * f - 1.0), a = 0.0; vec2 x = uv;',
  '          x -= w0 * asp * (f - 0.5) * 0.00042 * zf;',
  '          for (int i = 0; i < 9; i++) { vec2 w = windAt(x, 0.0); a += texture2D(tNoise, x * vec2(2.0, 1.0) * vec2(max(cl, 0.15), 1.0) * 46.0 / zf + float(ph) * 0.37).b; x -= w * asp * 0.000050 * zf; }',
  '          s += wt * a / 9.0;',
  '        }',
  '        c = lin(pal(2.0, sp / 36.0)) * (0.22 + 1.75 * smoothstep(0.42, 0.62, s) * smoothstep(0.5, 6.0, sp)) + base * 0.35;',
  '      }',
  '      float gw = fwidth(m.g); c += vec3(0.30, 0.34, 0.40) * (1.0 - smoothstep(0.35, 1.15, abs(m.g - 0.5) / max(gw, 1e-4))) * step(0.02, gw);',      // coastline, one pixel wide
  '      col = mix(col, c, uLayerK); Sc *= 1.0 - 0.82 * uLayerK; Tv = mix(Tv, vec3(1.0), 0.8 * uLayerK);',
  '    }',

  // High clouds stand above most of the haze
  '    float up = (1.0 - uLayerK) * (C.y * (1.0 - exp(-max(km, 2.0) / 8.0)) + C.x * (1.0 - C.y) * 0.16);',
  '    col = col * mix(Tv, vec3(1.0), up * 0.9) + Sc * (1.0 - up * 0.9);',
  '  } else col = Sc;',

  // ── Aurora (110 km green, 240 km red) and airglow (95 km) ──
  '  if (uHasA > 0.5 && uLayerK < 0.99) {',
  '    vec3 au = vec3(0.0);',
  '    for (int k = 0; k < 2; k++) {',
  '      float R = k == 0 ? 1.0170 : 1.0340; vec2 q = shell(R); if (q.x > 1e8) continue;',
  '      for (int j = 0; j < 2; j++) {',
  '        float t = j == 0 ? q.x : q.y; if (t < 0.0 || (j == 1 && hit)) continue;',
  '        vec3 p = normalize(uCam + rd * t); float c = abs(dot(p, rd)), dk = 1.0 - smoothstep(-0.20, -0.02, dot(p, uSun)); if (dk <= 0.0) continue;',
  '        float e = aur(p) * clamp(1.0 / max(c, 0.02), 2.6, k == 0 ? 7.0 : 5.0) * dk; au += (k == 0 ? vec3(0.10, 1.0, 0.36) * 0.105 : vec3(0.85, 0.10, 0.26) * 0.020) * e;',
  '      }',
  '    }',
  '    col += au * (1.0 - uLayerK);',
  '  }',
  '#ifndef EARTH_LITE',
  '  if (!hit) {',
  '    float hm = sqrt(max(dot(gO, gO) - gB * gB / gA, 0.0)) - 1.0; vec3 p = normalize(uCam + rd * tc); float dk = 1.0 - smoothstep(-0.25, -0.05, dot(p, uSun));',
  '    float g1 = (hm - 0.0147) / 0.0011, g2 = (hm - 0.020) / 0.005;',
  '    col += dk * (vec3(0.16, 0.34, 0.12) * exp(-g1 * g1) + vec3(0.10, 0.045, 0.030) * exp(-g2 * g2)) * 0.050;',
  '  }',
  '#endif',

  // Film: a soft shoulder, so clouds keep their texture
  '  col *= uExpo * 0.62; col = col * (2.51 * col + 0.03) / (col * (2.43 * col + 0.59) + 0.14);',
  '  float a = hit ? 1.0 : clamp(1.0 - dot(Tv, vec3(0.3333)), 0.0, 1.0);',
  '  gl_FragColor = linearToOutputTexel(vec4(max(col, 0.0), 1.0)); gl_FragColor.a = a; gl_FragColor *= uFade;',
  '#ifdef USE_LOGDEPTHBUF_EXT',
  '  float w = vW * (hit ? g.x : max(tc, 1e-4)) / max(length(vP - uCam), 1e-6);',
  '  gl_FragDepthEXT = log2(1.0 + w) * logDepthBufFC * 0.5;',
  '#endif',
  '}',
].join('\n');

/* ── Colour scales, shared with the legends in the panel ─────────────────── */
var EARTH_SCALES = {
  temp: { from: -30, to: 55, stops: [[0, '#6b1fa8'], [0.12, '#3b3fd6'], [0.24, '#2f8ff0'], [0.353, '#5fe0e6'], [0.42, '#49c87a'], [0.53, '#b8dc4a'], [0.62, '#f7d23e'], [0.72, '#f58b2a'], [0.84, '#d9352b'], [1, '#6a0f2a']] },
  rain: { from: 0, to: 25, stops: [[0, '#2b6fd1'], [0.22, '#33b7e8'], [0.40, '#35d07f'], [0.55, '#f2e341'], [0.72, '#f59a23'], [0.86, '#e23a2e'], [1, '#c42bd0']] },
  wind: { from: 0, to: 36, stops: [[0, '#27407d'], [0.14, '#2f7fc2'], [0.28, '#38c3b4'], [0.42, '#8fd94f'], [0.56, '#f3d43c'], [0.72, '#f07f2c'], [0.86, '#dd3550'], [1, '#f3b6ff']] },
};

class EarthView {
  /** host: the renderer. group: the Earth's group (scaled to its radius, IAU pole along +Z) */
  constructor(host, group) {
    this.host = host; this.group = group;
    var nav = typeof navigator !== 'undefined' ? navigator : {};
    this.lite = nav.maxTouchPoints > 1 && Math.min(host.W, host.H) < 700;
    var V3 = function (x, y, z) { return new THREE.Vector3(x || 0, y || 0, z || 0); }, V4 = function () { return new THREE.Vector4(); };
    var blank = function (r, g, b) { var t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat); t.needsUpdate = true; return t; };
    this._black = blank(0, 0, 0); this._mid = blank(128, 128, 128);
    var fl = []; for (var i = 0; i < EARTH_FL; i++) fl.push(V4());
    var U = this.U = {
      uCam: { value: V3(0, 0, 9) }, uSun: { value: V3(1, 0, 0) }, uMoon: { value: V3(60, 0, 0) }, uSunC: { value: V3(1, 0, 0) }, uPx: { value: 1e-3 }, uT: { value: 0 }, uExpo: { value: 1.6 }, uMoonE: { value: 0 }, uBlk: { value: 0 }, uFade: { value: 1 },
      tDay: { value: this._black }, tMask: { value: this._black }, tSeason: { value: this._mid }, tC0: { value: this._black }, tC1: { value: this._black }, tWind: { value: this._mid }, tGround: { value: this._black },
      tAurora: { value: this._black }, tWx: { value: this._black }, tPal: { value: this._palette() }, tNoise: { value: this._noise() }, tDet: { value: this._black }, tDetN: { value: this._black }, tDetC: { value: this._black },
      uDet: { value: V4() }, uDetC: { value: V4() }, uDetK: { value: V3() }, uMonth: { value: V3(7, 7, 0) }, uDt: { value: V3() }, uMixC: { value: 0 }, uHasC: { value: 0 }, uHasG: { value: 0 }, uHasW: { value: 0 }, uHasA: { value: 0 },
      uLayer: { value: 0 }, uLayerK: { value: 0 }, uFl: { value: fl }, uFlN: { value: 0 },
    };
    var defs = { EARTH_STEPS: this.lite ? 7 : 12 }; if (this.lite) defs.EARTH_LITE = 1;
    var mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: EARTH_VS, fragmentShader: EARTH_FS, defines: defs, transparent: true, depthWrite: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, extensions: { derivatives: true, fragDepth: true, shaderTextureLOD: true } });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(EARTH_SHELL, 96, 64).rotateX(Math.PI / 2), mat);
    this.ball.frustumCulled = false; this.ball.visible = false; this.ball.renderOrder = -1;
    // Invisible twin at the true size: what the light shafts see as the Earth
    this.solid = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    this.solid.scale.z = 1 - 1 / 298.257; this.solid.visible = false;
    group.add(this.ball); group.add(this.solid);
    this.on = false; this.ready = false; this.live = null; this.layer = 0; this._k = 0; this._clock = 0; this._files = {}; this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = V3();
    this.detail = typeof EarthDetail !== 'undefined' ? new EarthDetail(this) : null;
  }

  // 512 x 512, tileable: r soft fractal noise, g billows (inverted cells), b fine grain
  _noise() {
    var S = 512, d = new Uint8Array(S * S * 4), seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    var lat = function (n) { var a = new Float32Array(n * n * 2); for (var i = 0; i < n * n; i++) { var h = rnd() * 6.2831853; a[i * 2] = Math.cos(h); a[i * 2 + 1] = Math.sin(h); } return function (x, y) { var X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y, f = u * u * u * (u * (u * 6 - 15) + 10), g = v * v * v * (v * (v * 6 - 15) + 10); var p = function (i, j) { var k = (((Y + j) % n) * n + (X + i) % n) * 2; return a[k] * (u - i) + a[k + 1] * (v - j); }; return 0.5 + 0.99 * ((p(0, 0) * (1 - f) + p(1, 0) * f) * (1 - g) + (p(0, 1) * (1 - f) + p(1, 1) * f) * g); }; };
    var cell = function (n) { var a = new Float32Array(n * n * 2); for (var i = 0; i < a.length; i++) a[i] = rnd(); return function (x, y) { var X = Math.floor(x), Y = Math.floor(y), m = 9; for (var j = -1; j <= 1; j++) for (var i = -1; i <= 1; i++) { var k = (((Y + j) % n + n) % n * n + ((X + i) % n + n) % n) * 2, dx = X + i + a[k] - x, dy = Y + j + a[k + 1] - y, q = dx * dx + dy * dy; if (q < m) m = q; } return Math.max(0, 1 - Math.sqrt(m)); }; };
    var L = [8, 16, 32, 64, 128, 256].map(lat), C = [12, 28, 60].map(cell);
    for (var y = 0; y < S; y++) for (var x = 0; x < S; x++) {
      var u = x / S, v = y / S, r = 0, w = 0.5, o = (y * S + x) * 4;
      for (var k = 0; k < 6; k++) { var n = 8 << k; r += w * L[k](u * n, v * n); w *= 0.52; }
      var g = 0.5 * C[0](u * 12, v * 12) + 0.32 * C[1](u * 28, v * 28) + 0.18 * C[2](u * 60, v * 60);
      d[o] = Math.max(0, Math.min(255, ((r - 0.49) * 2.1 + 0.5) * 255)); d[o + 1] = Math.max(0, Math.min(255, ((g - 0.47) * 2.3 + 0.5) * 255));
      d[o + 2] = Math.max(0, Math.min(255, (0.5 * L[3](u * 64 + 0.31, v * 64 + 0.17) + 0.5 * L[4](u * 128 + 0.27, v * 128 + 0.41) - 0.5) * 330 + 128)); d[o + 3] = 255;
    }
    var t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
  }
  _palette() {
    var c = document.createElement('canvas'); c.width = 256; c.height = 4; var g = c.getContext('2d');
    ['temp', 'rain', 'wind', 'wind'].forEach(function (k, row) { var q = g.createLinearGradient(0, 0, 256, 0); EARTH_SCALES[k].stops.forEach(function (s) { q.addColorStop(s[0], s[1]); }); g.fillStyle = q; g.fillRect(0, 3 - row, 256, 1); });
    var t = new THREE.CanvasTexture(c); t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; return t;
  }

  _load(url, cb, opt) {
    var H = this.host, o = opt || {};
    new THREE.TextureLoader().load(url, function (t) {
      t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = o.plain ? 1 : Math.min(8, H.renderer.capabilities.getMaxAnisotropy());
      if (o.plain) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
      if (o.rgb !== false) t.format = THREE.RGBFormat;
      cb(t);
    }, undefined, function () { if (o.fail) o.fail(); });
  }

  // The still maps. Only fetched when somebody comes near the Earth
  _start() {
    if (this._started) return; this._started = true;
    var self = this, U = this.U, B = '/assets/textures/earth/', left = 2, cap = this.host.renderer.capabilities.maxTextureSize, small = this.lite || cap < 4096;
    var ok = function () { if (--left === 0) self.ready = true; };
    this._load(B + 'day_4k.jpg', function (t) { U.tDay.value = t; ok(); });
    this._load(B + (small ? 'mask_2k.jpg' : 'mask_4k.jpg'), function (t) { U.tMask.value = t; ok(); });
    this._load(B + 'season.jpg', function (t) { U.tSeason.value = t; }, { plain: true });
  }
  _sharper() {                                                 // 5 km per pixel, big screens only
    if (this._big || this.lite || this.host.renderer.capabilities.maxTextureSize < 8192) return; this._big = true;
    var U = this.U; this._load('/assets/textures/earth/day_8k.jpg', function (t) { var o = U.tDay.value; U.tDay.value = t; o.dispose(); });
  }

  /** Newest feeds (the JSON of /api/earth/live). Loads only what changed */
  setLive(live) {
    var self = this, U = this.U, F = '/api/earth/file/', had = this._files; this.live = live;
    if (!this._started) return;
    var one = function (key, file, cb, opt) { if (!file || had[key] === file) return; had[key] = file; self._load(F + file, cb, Object.assign({ fail: function () { if (had[key] === file) had[key] = null; } }, opt)); };
    if (live.clouds) {
      var t = live.clouds.t; one('clouds', this.lite ? live.clouds.files.k2 : live.clouds.files.k4, function (tex) {
        if (!U.uHasC.value) { U.tC0.value = tex; self._t0 = t; U.uHasC.value = 1; self._in = 0; }
        else { if (self._next) self._next.tex.dispose(); self._next = { tex: tex, t: t, k: 0 }; U.tC1.value = tex; }
      });
    }
    if (live.weather) {
      one('wind', live.weather.files.wind, function (tex) { var o = U.tWind.value; U.tWind.value = tex; U.uHasW.value = 1; if (o !== self._mid) o.dispose(); }, { plain: true });
      one('ground', live.weather.files.ground, function (tex) { var o = U.tGround.value; U.tGround.value = tex; U.uHasG.value = 1; if (o !== self._black) o.dispose(); });
      if (this.layer) one('wx', live.weather.files.wx, function (tex) { var o = U.tWx.value; U.tWx.value = tex; self._wxOn = true; if (o !== self._black) o.dispose(); }, { plain: true });
    }
    if (live.aurora) one('aurora', live.aurora.file, function (tex) { var o = U.tAurora.value; U.tAurora.value = tex; U.uHasA.value = 1; if (o !== self._black) o.dispose(); }, { plain: true });
  }
  /** Fires seen from orbit in the last day: [[lat, lon, MW], ...] or null */
  setFires(list) {
    if (this.fires) { this.group.remove(this.fires); this.fires.geometry.dispose(); this.fires = null; } if (!list) return;
    var n = list.length, P = new Float32Array(n * 3), S = new Float32Array(n), D = Math.PI / 180;
    for (var i = 0; i < n; i++) { var c = Math.cos(list[i][0] * D); P[i * 3] = c * Math.cos(list[i][1] * D); P[i * 3 + 1] = c * Math.sin(list[i][1] * D); P[i * 3 + 2] = Math.sin(list[i][0] * D) * 0.99665; S[i] = Math.min(1, Math.log10(list[i][2] + 1) / 3); }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aS', new THREE.BufferAttribute(S, 1));
    this.fires = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { uCam: this.U.uCam, uSun: this.U.uSun, uDpr: { value: this.host.DPR } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float aS; uniform vec3 uCam, uSun; uniform float uDpr; varying float vK; void main() { vec4 q = projectionMatrix * modelViewMatrix * vec4(position, 1.0); float f = smoothstep(0.0, 0.25, dot(position, normalize(uCam - position))); vK = (dot(position, uCam) > 1.0 && q.w > 0.0 ? 1.0 : 0.0) * f * (1.0 - 0.55 * smoothstep(-0.1, 0.1, dot(position, uSun))); gl_PointSize = uDpr * (1.4 + 3.4 * aS); gl_Position = vec4(q.xy, vK > 0.0 ? 0.0 : 2.0, q.w); }',
      fragmentShader: 'precision highp float; varying float vK; void main() { float d = length(gl_PointCoord - 0.5) * 2.0, a = exp(-d * d * 3.0) * vK; gl_FragColor = vec4(vec3(1.0, 0.42, 0.10) * a + vec3(1.0, 0.85, 0.5) * a * a * a, 1.0); }' }));
    this.fires.frustumCulled = false; this.fires.renderOrder = 3; this.fires.visible = false; this.group.add(this.fires);
  }
  /** 0 the planet as it looks, 1 temperature, 2 rain, 3 wind */
  setLayer(n) { this.layer = n; if (n) this.U.uLayer.value = n; if (this.live) this.setLive(this.live); }

  /** A GPU that cannot keep up gets the phones' version: fewer steps through the air, no relief */
  pace(dt) {
    if (!this.on || this.lite || this.fixed) return;
    this._slow = dt > 0.038 ? (this._slow || 0) + 1 : Math.max(0, (this._slow || 0) - 2);
    if (this._slow > 70) { this.lite = true; var d = this.ball.material.defines; d.EARTH_LITE = 1; d.EARTH_STEPS = 7; this.ball.material.needsUpdate = true; }
  }

  /** Per frame, after the Earth's group is placed. r: drawn radius (AU). W: Greenwich angle (rad).
   *  e: frame.earth { t (ms), sun, moon (AU from the Earth, ecliptic), flashes [[x, y, z, i]], close, mag } */
  update(e, r, W, dt) {
    var H = this.host, U = this.U, G = this.group, d = this._v.copy(H._camPos).sub(G.position), dist = d.length(), px = r / (H._wpp1 * dist);
    var want = !!e && px > 9;
    if (want) { this._start(); if (this.live && !this._files.clouds) this.setLive(this.live); }
    this.on = want && this.ready;
    this.ball.visible = this.on; this.solid.visible = this.on; if (this.fires) { this.fires.visible = this.on; this.fires.rotation.z = W; }
    if (!this.on) return;
    if (px > 420) this._sharper();
    this.ball.rotation.z = W; this.solid.rotation.z = W;
    // Everything the shader needs, turned into Earth-fixed axes
    var q = this._q.copy(G.quaternion).invert(), c = Math.cos(W), s = Math.sin(W);
    var fix = function (v, k) { v.applyQuaternion(q); v.set((v.x * c + v.y * s) * k, (-v.x * s + v.y * c) * k, v.z * k); return v; };
    fix(U.uCam.value.copy(d), 1 / r); fix(U.uSun.value.set(e.sun[0], e.sun[1], e.sun[2]), 1).normalize(); fix(U.uMoon.value.set(e.moon[0], e.moon[1], e.moon[2]), 1 / REAL_RADIUS_AU.earth);
    U.uPx.value = H._wpp1 / H.DPR;
    var inn = U.uCam.value.length() < EARTH_SHELL * 1.004 ? THREE.BackSide : THREE.FrontSide; if (this.ball.material.side !== inn) this.ball.material.side = inn;   // flying inside the shell
    // Moonlight, by phase (full Moon = 1), as a long exposure would show it
    var ml = U.uMoon.value.length(), cp = U.uMoon.value.dot(U.uSun.value) / ml; U.uMoonE.value = 0.058 * Math.pow(Math.max(0, (1 - cp) / 2), 2.2);
    this._clock = (this._clock + dt) % 7200; U.uT.value = this._clock;
    var D = new Date(e.t), m = D.getUTCMonth() + (D.getUTCDate() - 15) / 30.4, m0 = Math.floor(m); U.uMonth.value.set((m0 + 12) % 12, (m0 + 13) % 12, m - m0);
    // Clouds are carried from their picture to now, three hours at most
    var age = function (t) { return Math.max(-10800, Math.min(10800, (e.t - t) / 1000)); };
    if (U.uHasC.value) {
      U.uDt.value.x = age(this._t0); this._in = Math.min(1, (this._in || 0) + dt / 1.6);
      if (U.uMixC.value === 0) U.uHasC.value = Math.max(0.001, this._in);
      if (this._next) {
        this._next.k = Math.min(1, this._next.k + dt / 6); U.uDt.value.y = age(this._next.t); U.uMixC.value = this._next.k;
        if (this._next.k >= 1) { U.tC0.value.dispose(); U.tC0.value = this._next.tex; this._t0 = this._next.t; U.uDt.value.x = U.uDt.value.y; U.tC1.value = this._black; U.uMixC.value = 0; this._next = null; }
      }
    }
    U.uLayerK.value += ((this.layer && this._wxOn && !e.mag ? 1 : 0) - U.uLayerK.value) * (1 - Math.exp(-dt * 5)); if (U.uLayerK.value < 0.004) U.uLayerK.value = 0;
    if (e.mag) U.uHasA.value = 0; else if (this._files.aurora && U.tAurora.value !== this._black) U.uHasA.value = 1;    // the field view draws its own ovals
    var n = Math.min(EARTH_FL, (e.flashes || []).length); U.uFlN.value = n; for (var i = 0; i < n; i++) U.uFl.value[i].set(e.flashes[i][0], e.flashes[i][1], e.flashes[i][2], e.flashes[i][3]);
    if (this.detail) this.detail.update(e, dt, px);
  }
}

/* ── Up close: NASA's map tiles under the camera ─────────────────────────── */
// GIBS serves the world cut into 512 px tiles. Each layer keeps a window of
// 4 x 4 of them in one texture, addressed modulo 4: when the camera moves only
// the tiles that enter the window are loaded, in the slots of those that left.
var GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/';
class TileWindow {
  constructor(host, url) { this.host = host; this.url = url; this.z = 0; this.k = 0; this.slots = []; this.busy = 0; this.q = []; }
  _make() {
    var t = this.tex = new THREE.DataTexture(new Uint8Array(4096 * 2560 * 4), 4096, 2560, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    this.empty = new THREE.DataTexture(new Uint8Array(512 * 512 * 4), 512, 512, THREE.RGBAFormat);
  }
  /** Window of level z around a point (degrees). uni: vec4 for the shader */
  aim(lat, lon, z, uni) {
    if (!this.tex) this._make();
    var span = 288 / Math.pow(2, z), nx = Math.round(360 / span), ny = Math.ceil(180 / span);
    var x0 = Math.round((lon + 180) / span) - 4, y0 = Math.max(0, Math.min(ny - 5, Math.floor((90 - lat) / span) - 2));
    if (z !== this.z) { this.z = z; this.slots = []; this.x0 = null; }
    if (this.x0 !== x0 || this.y0 !== y0) {
      this.x0 = x0; this.y0 = y0; this.q = [];
      for (var j = 0; j < 5; j++) for (var i = 0; i < 8; i++) {
        var x = ((x0 + i) % nx + nx) % nx, y = y0 + j, s = (y % 5) * 8 + x % 8, id = z + '/' + y + '/' + x;
        if (this.slots[s] && this.slots[s].id === id) { if (!this.slots[s].ok) this.q.push([s, id, i, j]); continue; }
        this.slots[s] = { id: id, ok: false }; this._put(s, this.empty); this.q.push([s, id, i, j]);
      }
      this.q.sort(function (a, b) { return Math.hypot(a[2] - 3.5, a[3] - 2) - Math.hypot(b[2] - 3.5, b[3] - 2); });
    }
    uni.set(x0 * span / 360, 1 - (y0 + 5) * span / 180, 45 / span, 36 / span); this._pump();
  }
  _put(s, tex) { this.host.renderer.copyTextureToTexture({ x: (s % 8) * 512, y: Math.floor(s / 8) * 512 }, tex, this.tex); }
  _pump() {
    var self = this;
    while (this.busy < 8 && this.q.length) {
      var job = this.q.shift(); this.busy++;
      (function (s, id, job) {
        var done = function () { self.busy--; self._pump(); };
        fetch(self.url(id)).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (b) { return createImageBitmap(b); }).then(function (img) {
          var S = self.slots[s]; if (S && S.id === id) { self._put(s, { image: img }); S.ok = true; self.fresh = true; }
          if (img.close) img.close(); done();
        }).catch(function () { var S = self.slots[s]; job.n = (job.n || 0) + 1; if (S && S.id === id && job.n < 4) setTimeout(function () { if (self.slots[s] === S) { self.q.push(job); self._pump(); } }, 700 * job.n); done(); });
      })(job[0], job[1], job);
    }
  }
  drop() { this.x0 = null; this.q = []; this.slots = []; if (this.tex) for (var s = 0; s < 40; s++) this._put(s, this.empty); }
}

// Which camera sees a longitude best, and where its 10 min pictures live
var EARTH_EYES = [
  { key: 'east', layer: 'GOES-East_ABI_GeoColor', lon: -75.2, reach: 57 },
  { key: 'west', layer: 'GOES-West_ABI_GeoColor', lon: -137, reach: 52 },
  { key: 'himawari', layer: 'Himawari_AHI_Band3_Red_Visible_1km', lon: 140.7, reach: 57 },
];
class EarthDetail {
  constructor(view) {
    this.view = view; var self = this, H = view.host;
    this.day = new TileWindow(H, function (id) { return GIBS + 'BlueMarble_NextGeneration/default/500m/' + id + '.jpeg'; });
    this.night = new TileWindow(H, function (id) { return GIBS + 'VIIRS_Black_Marble/default/2016-01-01/500m/' + id + '.png'; });
    this.sky = new TileWindow(H, function (id) { return GIBS + self.eye.layer + '/default/' + new Date(self.eyeT).toISOString().slice(0, 19) + 'Z/1km/' + id + '.png'; });
    this.eye = null; this.eyeT = 0; this._f = new THREE.Vector3(); this._n = new THREE.Vector3();
  }
  update(e, dt, px) {
    var V = this.view, U = V.U, K = U.uDetK.value, c = U.uCam.value, R = c.length(), alt = R - 1, H = V.host, f = this._f, n = this._n;
    var foot = U.uPx.value * alt * EARTH_KM, on = foot < 3.4 && !e.mag && typeof fetch !== 'undefined' && typeof createImageBitmap !== 'undefined';
    if (!on) { K.multiplyScalar(Math.exp(-dt * 5)); return; }
    // Middle of the window: straight down, pulled toward what the camera looks at
    var m = H.camera.matrixWorld.elements, q = V._q, W = V.ball.rotation.z, cs = Math.cos(W), sn = Math.sin(W);
    f.set(-m[8], -m[9], -m[10]).applyQuaternion(q); f.set(f.x * cs + f.y * sn, -f.x * sn + f.y * cs, f.z).normalize();
    n.copy(c).multiplyScalar(1 / R); var d = -f.dot(n), side = f.addScaledVector(n, d), L = side.length();
    if (L > 1e-4) n.addScaledVector(side, Math.min(L / Math.max(d, 0.05) * alt, alt * 1.6, 0.16) / L).normalize();
    var lat = Math.asin(n.z) * 57.29578, lon = Math.atan2(n.y, n.x) * 57.29578, mu = n.dot(U.uSun.value);
    var z = Math.max(5, Math.min(7, Math.ceil(Math.log(62.6 / foot) / Math.LN2 - 0.35)));
    if (this._z && Math.abs(Math.log(62.6 / foot) / Math.LN2 - 0.35 - this._z + 0.5) < 0.75) z = this._z; this._z = z;      // no flicker between levels
    // The window reaches 3.5 tiles to each side and two up and down: a level that would
    // leave the corners of a wide screen without picture gives way to the next
    var C0 = H.camera, tv = Math.tan(C0.fov * 0.008726646), reach = function (t) { var a = Math.atan(t), q = R * Math.sin(a); return (q >= 1 ? Math.acos(1 / R) : Math.asin(q) - a) * 57.29578; };
    var nx = reach(tv * C0.aspect) / Math.max(0.2, Math.cos(lat / 57.29578)), ny = reach(tv); while (z > 5 && (950 / Math.pow(2, z) < nx || 530 / Math.pow(2, z) < ny)) z--;
    var ease = 1 - Math.exp(-dt * 3);
    this.day.aim(lat, lon, z, U.uDet.value); U.tDet.value = this.day.tex; K.x += ((this.day.fresh ? 1 : 0) - K.x) * ease;
    if (mu < 0.16) { this.night.aim(lat, lon, z, U.uDet.value); U.tDetN.value = this.night.tex; }
    K.y += ((mu < 0.16 && this.night.fresh && this.night.z === z ? 1 : 0) - K.y) * ease;
    // The satellites' own pictures, by day, while the clock is on the present
    var best = null, T = (V.live && V.live.photos) || {};
    if (!V.lite) EARTH_EYES.forEach(function (s) { var a = Math.abs(((lon - s.lon + 540) % 360) - 180), t = T[s.key]; if (t && a < s.reach && Math.abs(lat) < 58 && Math.abs(e.t - t) < 3 * 3600e3 && (!best || a < best.a)) best = { s: s, a: a, t: t }; });
    if (best) {
      if (this.eye !== best.s || this.eyeT !== best.t) { if (this.eye) this.sky.drop(); this.eye = best.s; this.eyeT = best.t; this.sky.fresh = false; }
      this.sky.aim(lat, lon, Math.min(6, z), U.uDetC.value); U.tDetC.value = this.sky.tex; var ag = (e.t - best.t) / 1000; U.uDt.value.z = ag;
      var h = ag / 86400 * 6.2831853, s0 = U.uSun.value; U.uSunC.value.set(s0.x * Math.cos(h) - s0.y * Math.sin(h), s0.x * Math.sin(h) + s0.y * Math.cos(h), s0.z);
    }
    K.z += ((best && this.sky.fresh ? 1 : 0) - K.z) * ease;
  }
}

if (typeof window !== 'undefined') { window.EarthView = EarthView; window.EARTH_SCALES = EARTH_SCALES; }
