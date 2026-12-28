// Builds public/assets/models/probes/*.glb from NASA/JPL-Caltech VTAD's own models. Dev only; needs
// @gltf-transform/{core,extensions,functions}, draco3dgltf and sharp:
//   node scripts/buildProbes.mjs <folder with voyager.glb, pioneer10.glb and newhorizons.glb>
//   voyager, newhorizons   https://science.nasa.gov/resource/voyager-3d-model/ and .../new-horizons-3d-model/
//   pioneer10              https://github.com/nasa/NASA-3D-Resources ("Pioneer 10")
// Out: metres, antenna pointing along +z, middle of the bus at the origin
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import draco3d from 'draco3dgltf'; import sharp from 'sharp';
import { getBounds, textureCompress, prune, dedup, quantize, weld } from '@gltf-transform/functions'; import fs from 'fs'; import path from 'path';
const SRC = process.argv[2] || '.', OUT = path.join(import.meta.dirname, '..', 'public', 'assets', 'models', 'probes'), h = Math.SQRT1_2; fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
// scale: real width of the dish over its width in the file. turn: takes the antenna to +z. mid: middle of the bus, file units
const P = { voyager: { scale: 3.66 / 3.81, turn: [h, 0, 0, h], mid: [0, 0, 0] }, pioneer10: { scale: 2.74 / 2.74, turn: [1, 0, 0, 0], mid: [0, 0, 0.55] }, newhorizons: { scale: 2.1 / 1.88, turn: [h, 0, 0, h], mid: [0, 0, 0] } };
for (const [id, p] of Object.entries(P)) {
  const d = await io.read(path.join(SRC, id + '.glb')), r = d.getRoot(), scene = r.listScenes()[0]; r.listExtensionsUsed().forEach(e => { if (/draco/i.test(e.extensionName)) e.dispose(); });
  for (const n of r.listNodes()) if (n.getName() === '_root' && n.getMesh()) n.setMesh(null);                        // an invisible box around the whole model
  const c = d.createNode('mid').setTranslation(p.mid.map(x => -x)), t = d.createNode(id).setRotation(p.turn).setScale([p.scale, p.scale, p.scale]).addChild(c);
  scene.listChildren().forEach(n => { scene.removeChild(n); c.addChild(n); }); scene.addChild(t);
  for (const m of r.listMaterials()) if (m.getAlphaMode() === 'BLEND') m.setAlphaMode('OPAQUE');
  await d.transform(dedup(), weld(), textureCompress({ encoder: sharp, targetFormat: 'jpeg', quality: 88, resize: [1024, 1024] }), prune(), quantize({ quantizePosition: 14 }));
  const f = path.join(OUT, id + '.glb'); await io.write(f, d); const b = getBounds(scene); console.log(id, Math.round(fs.statSync(f).size / 1024) + ' KB', b.min.map(x => x.toFixed(2)).join(' '), '|', b.max.map(x => x.toFixed(2)).join(' '), r.listMaterials().map(m => m.getName() + ' m' + m.getMetallicFactor() + ' r' + m.getRoughnessFactor()).join(', '));
}
