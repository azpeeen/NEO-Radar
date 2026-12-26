// One satellite's elements (columns of /api/earth, CelesTrak GP data) → SGP4
// record. Shared by the page and the worker; needs /js/vendor/satellite.min.js.
function satRecord(S, i) {
  try {
    var r = Sat.json2satrec({ OBJECT_NAME: S.name[i], OBJECT_ID: S.cospar[i], EPOCH: new Date(S.epoch[i]).toISOString().replace('Z', ''), MEAN_MOTION: S.n[i], ECCENTRICITY: S.e[i],
      INCLINATION: S.i[i], RA_OF_ASC_NODE: S.node[i], ARG_OF_PERICENTER: S.w[i], MEAN_ANOMALY: S.m[i], EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: 'U',
      NORAD_CAT_ID: S.id[i], ELEMENT_SET_NO: 999, REV_AT_EPOCH: 0, BSTAR: S.b[i], MEAN_MOTION_DOT: S.nd[i], MEAN_MOTION_DDOT: 0 });
    return r && !r.error ? r : null;
  } catch (x) { return null; }
}
// Position and velocity (TEME, km and km/s) at t (ms), or null. Elements more
// than a month from their epoch say nothing useful.
function satAt(rec, t) {
  if (!rec) return null;
  var m = (t / 864e5 + 2440587.5 - rec.jdsatepoch) * 1440; if (Math.abs(m) > 43200) return null;
  try {
    var s = Sat.sgp4(rec, m), p = s && s.position;
    return p && p.x * p.x + p.y * p.y + p.z * p.z > 4.1e7 ? s : null;
  } catch (x) { return null; }
}
