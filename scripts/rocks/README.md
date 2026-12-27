# Asteroids with a real shape

These scripts turn what the missions published into the files in `public/assets/ast`. Nothing here runs with the site.

| Asteroid | Shape | Photographs |
|---|---|---|
| Bennu | OSIRIS-REx laser altimeter, 40 cm model (`bennu_g_00400mm_alt_ptm_v021`, NAIF) | OCAMS mosaic and normal albedo (USGS Astrogeology) |
| Ryugu | Structure from motion, 3 million faces (Watanabe et al. 2019, JAXA DARTS) | ONC-T mosaics and normal albedo (JAXA DARTS) |
| Itokawa | Gaskell model from AMICA pictures, 512 nodes per side (NASA PDS) | none in map form |
| Eros | Gaskell model from MSI pictures, 512 nodes per side (NASA PDS) | none in map form |
| Apophis | Radar model already in `public/assets/models/apophis.glb`, with relief drawn on it | none: no probe has been there |

Names come from the IAU gazetteer. Rotation is in `src/physics/rocks.js`.

Needs Python with numpy, opencv, tifffile, pillow and spiceypy, gcc, about 8 GB of memory and an hour. From this folder:

```
bash get.sh
gcc -O3 -march=native -ffast-math -fopenmp -shared -fPIC -o rocks.so rocks.c -lm
python3 tin.py raw/bennu40.bds w/bennu_r.npy 1024     # radii on six grids
python3 tin.py raw/ryugu3m.obj w/ryugu_r.npy 1024
python3 grid.py raw/itokawa512.bds itokawa512.npy
python3 grid.py raw/eros512.bds eros512.npy
python3 bennu.py && python3 relief.py                 # photo without its light, then relief read from it
python3 ryugu.py                                      # the same in one step
python3 apophis.py
for b in bennu ryugu itokawa eros; do python3 pack.py $b; done
python3 tiles.py bennu 3 <quality per level> ../../public/assets/ast
python3 rtiles.py bennu <levels> <quality> <range px> ../../public/assets/ast
python3 names.py
```
