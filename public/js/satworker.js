// SGP4 off the main thread: positions of every active satellite at one instant.
// The renderer carries them forward on the GPU for a few seconds, then the page
// asks again. satellite.js (MIT) is the propagator; TEME frame, km and km/s.
importScripts('/js/vendor/satellite.min.js', '/js/satrec.js');

var recs = [], N = 0;

onmessage = function (e) {
  var m = e.data;
  if (m.sats) {
    N = m.sats.id.length; recs = new Array(N);
    for (var i = 0; i < N; i++) recs[i] = satRecord(m.sats, i);
    postMessage({ ready: N });
  } else if (m.t && N) {
    var P = new Float32Array(N * 3), V = new Float32Array(N * 3);
    for (var k = 0; k < N; k++) {
      var s = satAt(recs[k], m.t); if (!s) continue;                 // (0, 0, 0): not drawn
      P[k * 3] = s.position.x; P[k * 3 + 1] = s.position.y; P[k * 3 + 2] = s.position.z;
      V[k * 3] = s.velocity.x; V[k * 3 + 1] = s.velocity.y; V[k * 3 + 2] = s.velocity.z;
    }
    postMessage({ t: m.t, P: P, V: V }, [P.buffer, V.buffer]);
  }
};
