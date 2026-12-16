'use strict';

const { Router } = require('express');
const { getCatalog } = require('../src/data/catalog');
const { findUpcomingAlignments, SIM_EPOCH_J2000 } = require('../src/physics/alignments');

const router = Router();

router.get('/', (req, res) => {
  const catalog = getCatalog();

  // Deep-link query params: ?focus=99942&date=2029-04-13
  const focus = req.query.focus || null;
  const date  = req.query.date  || null;

  // Validate focus id
  const focusObj = focus ? catalog.find(n => n.id === focus) : null;
  const focusId  = focusObj ? focusObj.id : '99942';

  // Heliocentric planetary conjunctions in the next 365 days, from today
  let alignments = [];
  try {
    const today = Math.floor((Date.now() - Date.UTC(2000, 0, 1, 12)) / 86400000);
    alignments = findUpcomingAlignments(Math.max(SIM_EPOCH_J2000, today), 365, 15);
  } catch (e) {
    // Non-fatal: alignment detection is cosmetic
  }

  res.render('radar', {
    page:    'radar',
    title:   'NEO Radar — Orbital Visualizer',
    neos:    catalog,
    focusId,
    focusDate:  date || null,
    alignments,
  });
});

module.exports = router;
