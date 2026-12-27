// Builds the still maps of the Moon, once, from NASA's originals (about 95 MB of downloads):
//   color_8k.jpg, color_4k.jpg   LROC WAC color with the light and shadow of the photos removed (SVS 4720)
//   relief_16.bin.gz             LOLA heights, 16 samples per degree, int16 in steps of 4 m, each row as differences
//   relief_8.bin.gz              the same at 8 per degree, for phones
//   src/data/moon/names.json     IAU names of the Moon's features (USGS)
// The apollo*.jpg are 1.3 km squares cut from the LRO mosaics of NASA's Moon Trek
// (level 15, 65 cm per pixel), centred on each lander, divided by their own local
// average so only the detail stays: 128 means as bright as the surroundings.
// node scripts/buildMoon.mjs [folder with the downloads]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import sharp from 'sharp';
const DIR = process.argv[2] || '.cache/moon-src', OUT = 'public/assets/textures/moon'; fs.mkdirSync(DIR, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const get = async (name, url) => { const f = path.join(DIR, name); if (!fs.existsSync(f)) { console.log('downloading', name); const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); } return f; };
const SVS = 'https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/';

const color = await get('lroc_color_poles_8k.tif', SVS + 'lroc_color_poles_8k.tif');
for (const [w, q] of [[8192, 86], [4096, 88]]) await sharp(color, { limitInputPixels: false }).resize(w, w / 2).jpeg({ quality: q, chromaSubsampling: '4:2:0', progressive: true }).toFile(`${OUT}/color_${w / 1024}k.jpg`);

const raw = fs.readFileSync(await get('ldem_16.img', 'https://imbrium.mit.edu/DATA/LOLA_GDR/CYLINDRICAL/IMG/LDEM_16.IMG')), W = 5760, H = 2880, src = new Int16Array(raw.buffer, raw.byteOffset, W * H);
const pack = (a, w, h, file) => {                              // a: DN of 0.5 m, longitude from 0 E
  const o = new Int16Array(w * h); let p = 0;
  for (let y = 0; y < h; y++) { let was = 0; for (let x = 0; x < w; x++) { const v = Math.round(a[y * w + x] / 8); o[p++] = v - was; was = v; } }
  const b = Buffer.from(o.buffer), split = Buffer.alloc(b.length); for (let i = 0; i < o.length; i++) { split[i] = b[2 * i]; split[o.length + i] = b[2 * i + 1]; }
  fs.writeFileSync(file, zlib.gzipSync(split, { level: 9 })); console.log(file, fs.statSync(file).size);
};
pack(src, W, H, `${OUT}/relief_16.bin.gz`);
const half = new Float32Array(W * H / 4); for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) { const i = 2 * y * W + 2 * x; half[y * W / 2 + x] = (src[i] + src[i + 1] + src[i + W] + src[i + W + 1]) / 4; }
pack(half, W / 2, H / 2, `${OUT}/relief_8.bin.gz`);

const zip = fs.readFileSync(await get('names.kmz', 'https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/MOON_nomenclature_center_pts.kmz')), e = zip.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));      // a KMZ is a zip with one KML: its size is in the central directory
const h = zip.readUInt32LE(e + 42), at = h + 30 + zip.readUInt16LE(h + 26) + zip.readUInt16LE(h + 28), body = zip.subarray(at, at + zip.readUInt32LE(e + 20)), kml = (zip.readUInt16LE(e + 10) ? zlib.inflateRawSync(body) : body).toString('utf8'), names = [];
for (const m of kml.split('<Placemark').slice(1)) {
  const f = (k) => ((m.match(new RegExp('name="' + k + '">([^<]*)<')) || [])[1] || '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'), code = f('code'); if (code === 'SF' || !f('diameter')) continue;
  let lon = +f('center_lon'); if (lon > 180) lon -= 360; names.push([(m.match(/<name>([^<]*)</) || [])[1].replace(/&apos;/g, "'"), +(+f('center_lat')).toFixed(3), +lon.toFixed(3), +(+f('diameter')).toFixed(1), code, f('origin').slice(0, 140)]);
}
names.sort((a, b) => b[3] - a[3]); fs.mkdirSync('src/data/moon', { recursive: true }); fs.writeFileSync('src/data/moon/names.json', JSON.stringify(names)); console.log('names', names.length);
