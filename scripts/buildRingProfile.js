'use strict';
// Builds public/data/saturn-rings.bin: the optical depth of Saturn's rings, one
// sample per kilometre, as MEASURED by Cassini.
//
// Source: NASA PDS Ring-Moon Systems Node, volume COUVIS_8001, stellar
// occultation of Beta Centauri on 2008 day 231 (ingress), UVIS High Speed
// Photometer, 1 km bins. The star shone through the rings while Cassini
// counted photons; -ln(transmission)·sin(B) is the normal optical depth.
// This cut was picked because the star is bright and stands 66.7° above the
// ring plane, so it still sees through the dense B ring (up to tau ~5.5).
//
//   node --use-system-ca scripts/buildRingProfile.js [local .TAB file]
//
// Encoding: uint8, v = 255·sqrt(tau / TAU_MAX). The square root keeps the C
// ring (tau ~0.05 to 0.1) well resolved next to the B ring (tau > 3).
const fs = require('fs');
const path = require('path');
const { PROFILE } = require('../src/physics/rings');

const URL_TAB = 'https://pds-rings.seti.org/holdings/volumes/COUVIS_8xxx/COUVIS_8001/data/' +
  'UVIS_HSP_2008_231_BETCEN_I_TAU01KM.TAB';
const OUT = path.join(__dirname, '..', 'public', 'data', 'saturn-rings.bin');

(async () => {
  const text = process.argv[2]
    ? fs.readFileSync(process.argv[2], 'utf8')
    : await fetch(URL_TAB).then((r) => { if (!r.ok) throw new Error('PDS answered ' + r.status); return r.text(); });

  const tau = new Float32Array(PROFILE.N).fill(NaN);
  for (const line of text.split('\n')) {
    const c = line.split(',');
    if (c.length < 6) continue;
    const i = Math.round((parseFloat(c[0]) - PROFILE.R0_KM) / PROFILE.STEP_KM);
    if (i >= 0 && i < PROFILE.N) tau[i] = parseFloat(c[4]);
  }
  let missing = 0;
  const out = new Uint8Array(PROFILE.N);
  for (let i = 0; i < PROFILE.N; i++) {
    let t = tau[i];
    if (!Number.isFinite(t)) { missing++; t = 0; }
    const r = PROFILE.R0_KM + i * PROFILE.STEP_KM;
    // Photon noise: below the detection limit (0.01) there is nothing to draw.
    // Outside the main rings only the F ring core rises above it.
    const floor = r > 136785 ? 0.04 : 0.012;
    if (t < floor) t = 0;
    out[i] = Math.round(255 * Math.sqrt(Math.min(t, PROFILE.TAU_MAX) / PROFILE.TAU_MAX));
  }
  if (missing) throw new Error(missing + ' km have no sample in the source file');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out);
  console.log(`saturn-rings.bin: ${out.length} samples, ${PROFILE.R0_KM} to ${PROFILE.R0_KM + out.length - 1} km`);
})().catch((e) => { console.error(e.message); process.exit(1); });
