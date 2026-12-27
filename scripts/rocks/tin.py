import sys, numpy as np, spiceypy as sp, time
from lib import *
t=time.time(); src,out,N=sys.argv[1],sys.argv[2],int(sys.argv[3])
if src.endswith('.obj'):
    import re; b=open(src,'rb').read(); i=b.index(b'\nf ')
    v=np.array(b[:i].replace(b'v',b' ').split(),dtype=object) if False else np.fromstring(b[:i][b[:i].index(b'v '):].replace(b'v ',b' ').decode('ascii','ignore'),sep=' ')
    V=v.reshape(-1,3); P=np.fromstring(b[i:].replace(b'f ',b' ').decode('ascii','ignore'),sep=' ',dtype=np.int64).reshape(-1,3)-1; s=1000 if np.abs(V).max()<5 else 1; V=V*s
else:
    h=sp.dasopr(src); d=sp.dlabfs(h); nv,npl=sp.dskz02(h,d); V=np.vstack([np.array(sp.dskv02(h,d,k+1,min(500000,nv-k))) for k in range(0,nv,500000)])*1000; P=np.vstack([np.array(sp.dskp02(h,d,k+1,min(500000,npl-k)),np.int32) for k in range(0,npl,500000)])-1
print(V.shape,P.shape,V.min(0),V.max(0),round(time.time()-t,1)); R=radii(V,P,N); print('furos',(R==0).sum(),'raio',R[R>0].min(),R.max(),round(time.time()-t,1)); np.save(out,R)
