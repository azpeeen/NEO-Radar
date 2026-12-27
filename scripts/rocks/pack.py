"""Packs a shape for the page: python3 pack.py bennu|ryugu|itokawa|eros"""
import sys; from shape import *
b=sys.argv[1]; dst=os.path.join(OUT,b); os.makedirs(dst,exist_ok=True); w=lambda n,d: open(os.path.join(dst,n),'wb').write(d)
if b in ('bennu','ryugu'):                      # radii: every other node, then what is missing between them
    R=np.load(f'w/{b}_r.npy').astype(np.float64); q=.01 if b=='bennu' else .02; A=np.round(R[:,::2,::2]/q).astype(np.int32); w('shape.bin.gz',enc(A)); w('fine.bin.gz',enc(np.round((R-mid(A*q))/q).astype(np.int32)))
else:                                           # x, y, z
    q=.25 if b=='eros' else .01; A=np.round(np.load(f'{b}512.npy').astype(np.float64)/q).astype(np.int32).transpose(0,3,1,2).reshape(18,513,513); e=enc(A)
    if np.abs(A).max()>32767: e=gzip.compress(gzip.decompress(e)+A[:,0,0].astype('<i4').tobytes(),9,mtime=0)      # too big for 16 bits: the first node of each plane goes whole at the end
    w('shape.bin.gz',e)
