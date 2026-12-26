// Builds public/assets/models/iss.glb from NASA 3D Resources, "International Space Station (ISS) (D) (IGOAL)"
// (JSC Integrated Graphics, Operations and Analysis Laboratory). Dev only; needs @gltf-transform/{core,extensions,
// functions}, draco3dgltf, meshoptimizer and sharp:
//   node --max-old-space-size=6000 scripts/buildISS.mjs iss_igoal.glb public/assets/models/iss.glb 0.018 0.08
// 96 MB in, about 8 MB out, with the joints of the solar arrays kept apart
import { NodeIO, Document } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import draco3d from 'draco3dgltf';
import { prune, dedup, weld, simplify, joinPrimitives, transformPrimitive, transformMesh, textureCompress, quantize, getBounds, unweld, compactPrimitive } from '@gltf-transform/functions'; import { MeshoptSimplifier } from 'meshoptimizer'; import sharp from 'sharp';
const [,, SRC, OUT, RATIO = '0.05', ERR = '0.0012'] = process.argv;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const d = await io.read(SRC), r = d.getRoot(), scene = r.listScenes()[0], root = scene.listChildren()[0];
// The file leaves NASA with a negative scale at the root, which mirrors the station. Without it, in inches: x points forward, y to the Earth, z to port
root.setScale([0.0254, 0.0254, 0.0254]);
for (const m of r.listMaterials()) { m.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null).setMetallicFactor(0).setRoughnessFactor(0.6).setDoubleSided(true); if (m.getAlphaMode() !== 'OPAQUE') m.setAlphaMode('MASK').setAlphaCutoff(0.45); }
// The radiators sample a pinkish patch of texture in this file; the real ones are white
const white = d.createMaterial('Radiator').setBaseColorFactor([0.86, 0.87, 0.88, 1]).setRoughnessFactor(0.45).setMetallicFactor(0).setDoubleSided(true);
for (const n of r.listNodes()) if (/^[PS]\d_Radiator$/.test(n.getName()) && n.getMesh()) n.getMesh().listPrimitives().forEach(p => p.setMaterial(white));
await d.transform(prune({ keepAttributes: false }), dedup());
const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let l = 0; l < 4; l++) o[c * 4 + l] = a[l] * b[c * 4] + a[4 + l] * b[c * 4 + 1] + a[8 + l] * b[c * 4 + 2] + a[12 + l] * b[c * 4 + 3]; return o; };
// Rigid parts: the body, both ends of the truss (SARJ) and eight wings (BGA)
const groups = new Map(), find = (n) => { for (let k = n; k && k.getName; k = k.getParentNode ? k.getParentNode() : null) if (/^(PORT|STBD)_(ALPHA_ROT|BETA_ROT_\w\w)$/.test(k.getName())) return k; return null; };
for (const n of r.listNodes()) { const m = n.getMesh(); if (!m) continue; const j = find(n), k = j ? j.getName() : 'BODY'; if (!groups.has(k)) groups.set(k, { j, nodes: [] }); groups.get(k).nodes.push(n); }
let before = 0, after = 0, verts = 0; const made = {};
for (const [k, g] of groups) {
  const byMat = new Map();
  // pivot of the joint, world axes (the renderer turns it)
  const pv = g.j ? g.j.getWorldTranslation() : [0, 0, 0];
  for (const n of g.nodes) {
    const b = getBounds(n), sz = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]); if (sz < 0.30) continue;
    const W = n.getWorldMatrix().slice(); W[12] -= pv[0]; W[13] -= pv[1]; W[14] -= pv[2];
    for (const p of n.getMesh().listPrimitives()) {
      if (p.getMode() !== 4) continue; const q = p.clone(); for (const s of q.listSemantics()) { q.setAttribute(s, /^(POSITION|TEXCOORD_0)$/.test(s) ? q.getAttribute(s).clone() : null); }
      if (q.getIndices()) q.setIndices(q.getIndices().clone());
      if (!q.getAttribute('TEXCOORD_0')) { const c = q.getAttribute('POSITION').getCount(); q.setAttribute('TEXCOORD_0', d.createAccessor().setType('VEC2').setArray(new Float32Array(c * 2)).setBuffer(r.listBuffers()[0])); }
      for (const s of q.listSemantics()) { const a = q.getAttribute(s); if (!(a.getArray() instanceof Float32Array)) { const f = new Float32Array(a.getCount() * a.getElementSize()), e = []; for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); f.set(e, i * a.getElementSize()); } a.setNormalized(false).setArray(f); } }
      transformPrimitive(q, W); const M = p.getMaterial(), id = M ? M.getName() : '-'; if (!byMat.has(id)) byMat.set(id, []); byMat.get(id).push(q);
    }
  }
  const mesh = d.createMesh(k);
  for (const [, list] of byMat) { const p = list.length > 1 ? joinPrimitives(list) : list[0]; before += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3; mesh.addPrimitive(p); }
  const node = d.createNode(k).setTranslation(pv); node.addChild(d.createNode(k + '_MESH').setMesh(mesh)); made[k] = node;
}
root.dispose(); for (const n of r.listNodes()) if (!Object.values(made).includes(n) && !/_MESH$/.test(n.getName())) n.dispose();
for (const k in made) scene.addChild(made[k]);
// Without normals the mesh really welds and can be simplified; they are rebuilt afterwards, with an edge from 52 degrees on
await d.transform(prune(), weld());
for (const m of r.listMeshes()) for (const p of m.listPrimitives()) {     // error in metres; parts smaller than it go away
  const P = new Float32Array(p.getAttribute('POSITION').getArray()), I = new Uint32Array(p.getIndices().getArray());
  const tA0 = p.getAttribute('TEXCOORD_0'), U = tA0 ? new Float32Array(tA0.getArray()) : null, want = Math.max(300, Math.floor(I.length * +RATIO / 3) * 3), flat = /BETA/.test(m.getName());
  let J;
  if (U) [J] = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, U, 2, [flat ? 6 : 1.6, flat ? 6 : 1.6], null, want, +ERR, flat ? ['Prune', 'ErrorAbsolute'] : ['Prune', 'ErrorAbsolute', 'Permissive']);
  else [J] = MeshoptSimplifier.simplify(I, P, 3, want, +ERR, ['Prune', 'ErrorAbsolute', 'Permissive']);
  if (J.length > 30000) console.log('  ', m.getName(), p.getMaterial() && p.getMaterial().getName(), I.length / 3 | 0, '->', J.length / 3 | 0);
  p.setIndices(d.createAccessor().setType('SCALAR').setArray(J).setBuffer(r.listBuffers()[0]));
}
await d.transform(prune());
const COS = Math.cos(52 * Math.PI / 180);
for (const m of r.listMeshes()) for (const p of m.listPrimitives()) {
  const P = p.getAttribute('POSITION').getArray(), tA = p.getAttribute('TEXCOORD_0'), T = tA ? tA.getArray() : new Float32Array(P.length / 3 * 2), I = p.getIndices().getArray(), n = I.length / 3, F = new Float32Array(n * 3), key = new Map(), at = new Int32Array(P.length / 3);
  for (let i = 0; i < at.length; i++) { const k = Math.round(P[i * 3] * 2000) + ',' + Math.round(P[i * 3 + 1] * 2000) + ',' + Math.round(P[i * 3 + 2] * 2000); let q = key.get(k); if (q === undefined) key.set(k, q = key.size); at[i] = q; }
  const around = Array.from({ length: key.size }, () => []);
  for (let f = 0; f < n; f++) { const [a, b, c] = [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]].map(i => i * 3), u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]; F.set([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], f * 3); for (let e = 0; e < 3; e++) around[at[I[f * 3 + e]]].push(f); }
  const nP = new Float32Array(n * 9), nN = new Float32Array(n * 9), nT = new Float32Array(n * 6);
  for (let f = 0; f < n; f++) { const fx = F[f * 3], fy = F[f * 3 + 1], fz = F[f * 3 + 2], fl = Math.hypot(fx, fy, fz) || 1; for (let e = 0; e < 3; e++) { const i = I[f * 3 + e]; let x = 0, y = 0, z = 0; for (const g of around[at[i]]) { const gx = F[g * 3], gy = F[g * 3 + 1], gz = F[g * 3 + 2], gl = Math.hypot(gx, gy, gz) || 1; if ((gx * fx + gy * fy + gz * fz) / (gl * fl) > COS) { x += gx; y += gy; z += gz; } } const l = Math.hypot(x, y, z) || 1, o = f * 3 + e; nP.set([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], o * 3); nN.set([x / l, y / l, z / l].map(v => Math.round(v * 100) / 100), o * 3); nT.set([T[i * 2], T[i * 2 + 1]], o * 2); } }
  const buf = r.listBuffers()[0]; p.setIndices(null); p.setAttribute('POSITION', d.createAccessor().setType('VEC3').setArray(nP).setBuffer(buf)); p.setAttribute('NORMAL', d.createAccessor().setType('VEC3').setArray(nN).setBuffer(buf)); p.setAttribute('TEXCOORD_0', tA ? d.createAccessor().setType('VEC2').setArray(nT).setBuffer(buf) : null);
}
await d.transform(prune(), weld(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 78 }), quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }), prune(), dedup());
r.listMeshes().forEach(m => m.listPrimitives().forEach(p => { after += p.getIndices().getCount() / 3; verts += p.getAttribute('POSITION').getCount(); }));
r.listExtensionsUsed().forEach(e => { if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose(); }); await io.write(OUT, d); const fs = await import('fs'); console.log('tris', before | 0, '->', after | 0, 'verts', verts, 'MB', (fs.statSync(OUT).size / 1e6).toFixed(2), 'prims', r.listMeshes().reduce((s, m) => s + m.listPrimitives().length, 0), 'tex', r.listTextures().length);
for (const k in made) console.log(k, made[k].getTranslation().map(v => v.toFixed(2)).join());
