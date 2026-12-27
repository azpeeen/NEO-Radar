import spiceypy as sp, numpy as np, sys, time
f,out=sys.argv[1:3]
h=sp.dasopr(f); d=sp.dlabfs(h); nv,npl=sp.dskz02(h,d); t=time.time()
V=np.empty((nv,3),np.float64); k=0
while k<nv: m=min(200000,nv-k); V[k:k+m]=np.array(sp.dskv02(h,d,k+1,m)); k+=m
P=np.array(sp.dskp02(h,d,1,8))-1
q=int(round((nv/6)**.5))-1; print(f,nv,npl,'q',q,'resto',nv-6*(q+1)**2,P[:4].tolist(),round(time.time()-t,1),'s')
G=V.reshape(6,q+1,q+1,3); 
# vizinhanca: os cantos das faces
for F in range(6): print(F,[ (G[F,j,i]*1000).round(1).tolist() for j,i in ((0,0),(0,q),(q,0),(q,q),(q//2,q//2))])
np.save(out,(V*1000).astype(np.float32).reshape(6,q+1,q+1,3))
