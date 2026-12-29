'use strict';

require('dotenv').config();

const express = require('express');
const path    = require('path');
const helmet  = require('helmet');
const compression = require('compression');

const app = express();

// GLB models are not on the middleware's own list of compressible types, and shrink by half
app.use(compression({ filter: (req, res) => /\.glb$/i.test(req.path) || compression.filter(req, res) }));

if (!process.env.KO_FI_TOKEN) {
  console.warn('[Ko-fi] KO_FI_TOKEN not set — webhook will reject all requests');
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
      styleSrc:   ["'self'", "'unsafe-inline'"],
      mediaSrc:   ["'self'"],
      // blob: — three.js GLTFLoader unpacks GLB-embedded textures into blob
      // URLs and reads them via fetch/createImageBitmap; without it every
      // NASA shape model silently falls back to the procedural mesh.
      // gibs: NASA's map tiles, for the ground and clouds of the Earth up close
      connectSrc: ["'self'", "blob:", "https://gibs.earthdata.nasa.gov", "https://trek.nasa.gov"],
      imgSrc:     ["'self'", "data:", "blob:", "https://gibs.earthdata.nasa.gov"],
    }
  }
}));

app.locals.alerts = require('./routes/alerts').enabled();          // the email form shows only when there is a list behind it
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Cache busting for our own JS/CSS: views call asset('/js/x.js') and get
// '/js/x.js?v=<content hash>'. A deploy that changes a file changes its URL,
// so browsers and any CDN/host cache in front of the origin can never keep
// serving the previous version. Unchanged files keep their URL (and cache).
const crypto = require('crypto');
const fs     = require('fs');
const ASSET_FILES = {
  '/js/renderer3d.js': path.join(__dirname, 'src', 'renderer', 'threejs.js'),
  '/js/magphysics.js': path.join(__dirname, 'src', 'physics', 'magnetosphere.js'),
  '/js/saturnrings.js': path.join(__dirname, 'src', 'renderer', 'saturnRings.js'),
  '/js/ringphysics.js': path.join(__dirname, 'src', 'physics', 'rings.js'),
  '/js/sun.js': path.join(__dirname, 'src', 'renderer', 'sun.js'),
  '/js/sky.js': path.join(__dirname, 'src', 'renderer', 'sky.js'),
  '/js/shadows.js': path.join(__dirname, 'src', 'renderer', 'shadows.js'),
  '/js/shadowphysics.js': path.join(__dirname, 'src', 'physics', 'shadows.js'),
  '/js/sunphysics.js': path.join(__dirname, 'src', 'physics', 'sun.js'),
  '/js/earth.js': path.join(__dirname, 'src', 'renderer', 'earth.js'),
  '/js/satellites.js': path.join(__dirname, 'src', 'renderer', 'satellites.js'),
  '/js/earthphysics.js': path.join(__dirname, 'src', 'physics', 'earth.js'),
  '/js/moon.js': path.join(__dirname, 'src', 'renderer', 'moon.js'),
  '/js/moonphysics.js': path.join(__dirname, 'src', 'physics', 'moon.js'),
  '/js/rock.js': path.join(__dirname, 'src', 'renderer', 'rock.js'),
  '/js/rockphysics.js': path.join(__dirname, 'src', 'physics', 'rocks.js'),
  '/js/helio.js': path.join(__dirname, 'src', 'renderer', 'heliosphere.js'),
  '/js/probes.js': path.join(__dirname, 'src', 'renderer', 'probes.js'),
  '/js/heliophysics.js': path.join(__dirname, 'src', 'physics', 'heliosphere.js'),
};
const _assetCache = new Map();
app.locals.asset = function asset(url) {
  const file = ASSET_FILES[url] || path.join(__dirname, 'public', url);
  try {
    const st  = fs.statSync(file);
    const hit = _assetCache.get(url);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.out;
    const v   = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
    const out = url + '?v=' + v;
    _assetCache.set(url, { mtimeMs: st.mtimeMs, size: st.size, out });
    return out;
  } catch (e) {
    return url;                       // missing file: fall back to the bare URL
  }
};

// The newest update: version in the header, and the pop-up in partials/whatsnew
const releases = require('./src/data/releases');
app.locals.siteVersion = releases.version;
app.locals.newest      = releases.latest;

// The page's one official address, for search engines and link previews
app.use((req, res, next) => {
  res.locals.pageUrl = 'https://neoradar.space' + (req.path.replace(/\/+$/, '') || '/');
  next();
});

// SEO routes — registered before express.static so they take priority over
// the (stale) public/robots.txt and public/sitemap.xml files.
app.get('/sitemap.xml', (req, res) => {
  const pages = [
    { url: '/',              changefreq: 'weekly',  priority: '1.0' },
    { url: '/radar',         changefreq: 'daily',   priority: '0.9' },
    { url: '/asteroid/99942', changefreq: 'weekly',  priority: '0.8' },
    { url: '/methodology',   changefreq: 'monthly', priority: '0.7' },
    { url: '/updates',       changefreq: 'weekly',  priority: '0.6' },
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(p => `  <url>
    <loc>https://neoradar.space${p.url}</loc>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`).join('\n')}
</urlset>`;

  res.header('Content-Type', 'application/xml');
  res.send(xml);
});

app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send(
`User-agent: *
Allow: /

Sitemap: https://neoradar.space/sitemap.xml`
  );
});

app.get('/llms.txt', (req, res) => {
  res.type('text/plain');
  res.send(
`# NEO Radar

> Real orbital mechanics engine for Near-Earth Objects.
> Built by Davi Martins, from Barueri, Brazil.

## What is NEO Radar

NEO Radar is a browser-based orbital mechanics engine that
tracks 41,812 real near-Earth asteroids from the Minor
Planet Center catalog. It uses the same mathematical basis
employed by NASA to calculate orbital trajectories and
close approaches.

## Key facts

- 41,812 asteroids from the MPC catalog
- 47 high-fidelity objects with full RK4 N-body dynamics
- 20 moons, 2 dwarf planets, 5 comets
- 1,585 3D shape models
- Newton-Raphson solver for Kepler's equation (ε < 1e-12)
- Adaptive RK4 N-body integration
- Monte Carlo uncertainty propagation
- 412 km RMS validation against JPL Horizons over 50 years
- Free and open source (MIT License)

## URLs

- Live site: https://neoradar.space
- Radar: https://neoradar.space/radar
- Catalog: https://neoradar.space/asteroid/99942
- Methodology: https://neoradar.space/methodology
- Updates: https://neoradar.space/updates
- GitHub: https://github.com/azpeeen/NEO-Radar

## Author

Davi Martins — full-stack developer, co-founder of Inova,
olympiad medalist (6 medals including international).
Contact: contact@neoradar.space`
  );
});

// 30-day immutable cache for static assets that never change without a new
// deploy (GLB/JPG/PNG/MP4/WOFF2) — safe for a CDN in front of this origin.
// /api/* responses never pass through here since no static file matches
// those routes, so they stay uncached by construction.
const CACHEABLE_EXT = new Set(['.gz', '.glb', '.jpg', '.jpeg', '.png', '.mp4', '.woff2']);

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (CACHEABLE_EXT.has(path.extname(filePath).toLowerCase())) {
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    }
  },
}));

// The Three.js renderer lives in src/renderer/ (architecture rule: renderer
// code stays in the renderer layer) but is served as a classic script here.
app.get('/js/renderer3d.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'threejs.js'));
});
// Magnetic-field physics (pure module, UMD): the page loads it for orientation
// and HUD numbers, the field-line worker (public/js/magworker.js) imports it
app.get('/js/magphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'magnetosphere.js'));
});

// Saturn's rings: renderer module + pure physics module (UMD)
app.get('/js/saturnrings.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'saturnRings.js'));
});
app.get('/js/ringphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'rings.js'));
});

// Eclipses: renderer module + pure physics module (UMD)
app.get('/js/shadows.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'shadows.js'));
});
app.get('/js/shadowphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'shadows.js'));
});

// The night sky: stars and Milky Way (renderer only)
app.get('/js/sky.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'sky.js'));
});

// The Sun: renderer module + pure physics module (UMD)
app.get('/js/sun.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'sun.js'));
});
app.get('/js/sunphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'sun.js'));
});

// The Earth: renderer modules + pure physics module (UMD)
app.get('/js/earth.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'earth.js'));
});
app.get('/js/satellites.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'satellites.js'));
});
app.get('/js/earthphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'earth.js'));
});
// The Moon: same split
app.get('/js/moon.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'moon.js'));
});
app.get('/js/moonphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'moon.js'));
});
// The asteroids with a real shape: same split
app.get('/js/rock.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'rock.js'));
});
app.get('/js/rockphysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'rocks.js'));
});
app.get('/js/helio.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'heliosphere.js'));
});
app.get('/js/probes.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'renderer', 'probes.js'));
});
app.get('/js/heliophysics.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'src', 'physics', 'heliosphere.js'));
});

app.use('/',            require('./routes/index'));
app.use('/radar',       require('./routes/radar'));
app.use('/asteroid',    require('./routes/asteroid'));
app.use('/methodology', require('./routes/methodology'));
app.use('/about',       require('./routes/about'));
app.use('/ja',          require('./routes/ja'));
app.use('/updates',     require('./routes/updates'));
app.use('/api/updates', require('./routes/updates').api);
app.use('/api/earth',   require('./routes/earth'));
app.use('/api/moon',    require('./routes/moon'));
app.use('/api/events',  require('./routes/events'));
app.use('/api/alerts',  require('./routes/alerts'));
app.use('/api',         require('./routes/api'));

app.use((req, res) => {
  res.status(404).send('404 — page not found');
});

app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(500).send(`500 — ${err.message}`);
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
  console.log(`NEO Radar → http://localhost:${PORT}`);
});
server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n✗ Port ${PORT} already in use. Kill the existing process first:\n  npx kill-port ${PORT}\n`);
    process.exit(1);
  } else {
    throw err;
  }
});

// Non-blocking MPC asteroid seed (runs after server is ready)
require('./src/data/seedMPC')().catch(e => console.warn('[MPC] Seed error:', e.message));