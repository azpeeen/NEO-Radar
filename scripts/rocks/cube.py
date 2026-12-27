from lib import *
def _edges():
    c=lambda f,r,d: tuple((FN[f]+r*FR[f]+d*FD[f]).astype(int)); E=[((-1,-1),(1,-1)),((-1,1),(1,1)),((-1,-1),(-1,1)),((1,-1),(1,1))]; o={}
    for f in range(6):
        for e in range(4):
            a,b=c(f,*E[e][0]),c(f,*E[e][1])
            for g in range(6):
                if g==f: continue
                for h in range(4):
                    p,q=c(g,*E[h][0]),c(g,*E[h][1])
                    if a==p and b==q: o[f,e]=(g,h,0)
                    if a==q and b==p: o[f,e]=(g,h,1)
    return o
EDGE=_edges()
def halo(A):                      # A [6,S,S,(c)] -> [6,S+2,S+2,(c)], the ring comes from the next faces
    S=A.shape[1]; B=np.pad(A,((0,0),(1,1),(1,1))+((0,0),)*(A.ndim-3),mode='edge')
    for (f,e),(g,h,rev) in EDGE.items():
        r=A[g,1] if h==0 else A[g,S-2] if h==1 else A[g,:,1] if h==2 else A[g,:,S-2]
        if rev: r=r[::-1]
        if e==0: B[f,0,1:-1]=r
        elif e==1: B[f,-1,1:-1]=r
        elif e==2: B[f,1:-1,0]=r
        else: B[f,1:-1,-1]=r
    return B
def smooth(A,sig):                # gaussian blur that walks across the edges of the cube, sigma in nodes
    n=int(round(2*sig*sig)); A=A.astype(np.float32); step=1
    for _ in range(n): B=halo(A); A=np.stack([cv2.sepFilter2D(B[f],-1,np.float32([.25,.5,.25]),np.float32([.25,.5,.25]))[1:-1,1:-1] for f in range(6)])
    return A
def fnorm(P):                     # normals, reading across the edges
    B=halo(P); u=B[:,1:-1,2:]-B[:,1:-1,:-2]; v=B[:,2:,1:-1]-B[:,:-2,1:-1]; n=np.cross(v,u); return n/(np.linalg.norm(n,axis=-1,keepdims=True)+1e-30)
