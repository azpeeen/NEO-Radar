#!/bin/bash
# Downloads what the missions published (2.1 GB) into raw/. Names: the KMZ of each
# asteroid in the IAU gazetteer (planetarynames.wr.usgs.gov) go into names/
mkdir -p raw names w; cd raw
N=https://naif.jpl.nasa.gov/pub/naif; U=https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/Bennu; D=https://data.darts.isas.jaxa.jp/pub
g(){ [ -s "$2" ] || { curl -s -f --retry 3 -m 1500 -o "$2.part" "$1" && mv "$2.part" "$2"; }; echo "$(date +%H:%M:%S) $(ls -la "$2" 2>/dev/null | awk '{printf "%.1f MB", $5/1e6}') $2"; }
g $N/pds/pds4/orex/orex_spice/spice_kernels/pck/bennu_v17.tpc bennu_v17.tpc &
g $N/pds/data/hay-a-spice-6-v1.0/haysp_1000/data/pck/itokawa_gaskell_n3.tpc itokawa_gaskell_n3.tpc &
g $N/pds/data/near-a-spice-6-v1.0/nearsp_1000/data/pck/pck00010.tpc pck00010.tpc &
g $N/pds/pds4/orex/orex_spice/spice_kernels/dsk/bennu_g_00880mm_alt_obj_0000n00000_v021a.bds bennu88.bds &
g $N/generic_kernels/dsk/asteroids/eros/near-a-msi-5-erosshape-v1_0_512q.bds eros512.bds &
g $N/generic_kernels/dsk/asteroids/itokawa/hay_a_amica_5_itokawashape_v1_0_512q.bds itokawa512.bds &
g $D/hayabusa2/paper/Watanabe_2019/SHAPE_SFM_3M_v20180804.obj ryugu3m.obj &
g $D/hayabusa2/map_product/01_ONC_v-band_Basemap1/hyb2_onc_Global_01_l3dm_v06.tif ryugu_base1.tif &
g $D/hayabusa2/map_product/02_ONC_v-band_Basemap2/hyb2_onc_Global_02_l3dm_v06.tif ryugu_base2.tif &
g $D/hayabusa2/map_product/03_ONC_v-band_Low-Latitude_High-Resolution_Basemap/hyb2_onc_20181003_MSC_l3dm_v06.tif ryugu_hi.tif &
g $D/hayabusa2/map_product/05_ONC_Normal_Albedo_v-band/v-band_Normal_albedo_map.tif ryugu_alb.tif &
g $D/hayabusa2/map_product/04_ONC_Normal_Albedo_RGB/JADE_Ryugu_NormAlbedoV1j_rgb_bvx.tif ryugu_rgb.tif &
g $U/Bennu_global_ShapeV20_GndControl_ROLOphase_ALBEDO_8bit_v6.tif bennu_alb.tif &
g $U/Bennu_OSIRIS-REx_OCAMS_color_mosaic_25cm.tif bennu_cor.tif &
wait
g $U/Bennu_global_FB34_FB56_ShapeV28_GndControl_MinnaertPhase30_PAN_8bit.tif bennu_pan.tif
g $N/pds/pds4/orex/orex_spice/spice_kernels/dsk/bennu_g_00400mm_alt_ptm_0000n00000_v021.bds bennu40.bds
