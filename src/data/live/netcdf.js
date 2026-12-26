'use strict';
/**
 * Reading the two kinds of netCDF-4 (HDF5) file the live Earth uses.
 *
 * jsfive walks the file structure. Small variables come straight from it; the
 * 15-million-pixel satellite mosaics are unpacked here instead, chunk by chunk
 * into a typed array, because jsfive builds plain JS arrays (gigabytes).
 */

const zlib = require('zlib');
const hdf5 = require('jsfive');

function open(buf) {
  const ab = buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength ? buf.buffer
    : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return { file: new hdf5.File(ab, 'live'), buf: Buffer.from(ab) };
}

// Chunk addresses of a dataset: HDF5 version 1 B-tree, raw data nodes
function chunkList(buf, addr, dims, out) {
  if (buf.toString('latin1', addr, addr + 4) !== 'TREE' || buf[addr + 4] !== 1) throw new Error('unexpected HDF5 chunk index');
  const level = buf[addr + 5], n = buf.readUInt16LE(addr + 6);
  let o = addr + 24;
  for (let i = 0; i < n; i++) {
    const size = buf.readUInt32LE(o), mask = buf.readUInt32LE(o + 4), at = [];
    for (let k = 0; k < dims; k++) at.push(Number(buf.readBigUInt64LE(o + 8 + k * 8)));
    const child = Number(buf.readBigUInt64LE(o + 8 + dims * 8));
    if (level) chunkList(buf, child, dims, out); else out.push({ at, size, mask, addr: child });
    o += 16 + dims * 8;
  }
  return out;
}

let _scratch = null;                                       // chunks are all the same size: one buffer is enough
function unshuffle(b, w) {
  if (!_scratch || _scratch.length < b.length) _scratch = Buffer.from(new ArrayBuffer(b.length));
  const n = b.length / w | 0, out = _scratch;
  for (let k = 0; k < w; k++) for (let i = 0, s = k * n; i < n; i++) out[i * w + k] = b[s + i];
  return out;
}

/** A float32 variable of shape [1, ny, nx], rounded into bytes (0..255); fill → 255 */
function readBytes(nc, name) {
  const ds = nc.file.get(name), ob = ds._dataobjects, [, ny, nx] = ds.shape;
  if (ds.dtype !== '<f4') throw new Error(name + ': unexpected type ' + ds.dtype);
  const filters = ob.filter_pipeline.map((f) => f.get('filter_id'));
  ob._get_chunk_params();
  const [, cy, cx] = ob.chunks, dims = ob.chunks.length + 1;
  const out = new Uint8Array(ny * nx).fill(255);
  for (const c of chunkList(nc.buf, ob._chunk_address, dims, [])) {
    let raw = nc.buf.subarray(c.addr, c.addr + c.size);
    for (let i = filters.length - 1; i >= 0; i--) {
      if (c.mask & (1 << i)) continue;
      if (filters[i] === 1) raw = zlib.inflateSync(raw);
      else if (filters[i] === 2) raw = unshuffle(raw, 4);
      else throw new Error('unsupported HDF5 filter ' + filters[i]);
    }
    const f = raw.byteOffset % 4 ? new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + cy * cx * 4)) : new Float32Array(raw.buffer, raw.byteOffset, cy * cx), y0 = c.at[1], x0 = c.at[2];
    for (let y = 0; y < cy && y0 + y < ny; y++) {
      for (let x = 0, s = y * cx, d = (y0 + y) * nx + x0; x < cx && x0 + x < nx; x++) {
        const v = f[s + x]; if (v >= 0) out[d + x] = v > 255 ? 255 : v + 0.5;
      }
    }
  }
  return { data: out, ny, nx };
}

/** Values of a small variable, with scale and offset applied (unsigned shorts stay unsigned) */
function readSmall(nc, name, scale, offset) {
  const v = nc.file.get(name).value, out = new Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = scale == null ? v[i] : (v[i] & 0xffff) * scale + (offset || 0);
  return out;
}

module.exports = { open, readBytes, readSmall };
