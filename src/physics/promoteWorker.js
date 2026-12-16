'use strict';
/**
 * promoteWorker.js  Runs promoteAsteroid() on a worker thread.
 *
 * The RK4 promotion with Monte Carlo clones is ~70 s of pure CPU. Called
 * inline it blocked the event loop, so every other request on the server
 * stalled until it finished. The route hands the work here instead and
 * awaits the message, leaving the main thread free to serve pages.
 */
const { parentPort, workerData } = require('worker_threads');
const { promoteAsteroid } = require('./promote');

try {
  const { ast, jd, opts } = workerData;
  parentPort.postMessage({ ok: true, result: promoteAsteroid(ast, jd, opts) });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.message });
}
