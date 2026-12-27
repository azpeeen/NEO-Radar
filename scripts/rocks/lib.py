"""Shared by every script here: the six faces of the cube, reading a map in latitude and longitude, normals."""
import numpy as np, ctypes, cv2, time, os
L=ctypes.CDLL(os.path.join(os.path.dirname(os.path.abspath(__file__)),'rocks.so'))
FR=np.array([[1,0,0],[1,0,0],[0,-1,0],[-1,0,0],[0,1,0],[1,0,0]],float);FD=np.array([[0,-1,0],[0,0,-1],[0,0,-1],[0,0,-1],[0,0,-1],[0,1,0]],float);FN=np.array([[0,0,1],[0,-1,0],[-1,0,0],[0,1,0],[1,0,0],[0,0,-1]],float)
def p(a,t): return a.ctypes.data_as(ctypes.POINTER(t))
def radii(V,P,N):
    V=np.ascontiguousarray(V,np.float64);P=np.ascontiguousarray(P,np.int32);R=np.empty((6,N+1,N+1),np.float32); L.radii(p(V,ctypes.c_double),p(P,ctypes.c_int32),ctypes.c_long(len(P)),N,p(R,ctypes.c_float)); return R
def dirs(f,N,n=None,o=0.0):            # node directions; with n texels: centres of n x n texels
    if n is None: a=np.tan((2*np.arange(N+1)/N-1)*np.pi/4)
    else: a=np.tan((2*(np.arange(n)+.5)/n-1)*np.pi/4)
    A,B=np.meshgrid(a,a); D=FN[f]+A[...,None]*FR[f]+B[...,None]*FD[f]; return D/np.linalg.norm(D,axis=2,keepdims=True)
def grid(R,f):                          # node positions from a map of radii
    N=R.shape[1]-1; return dirs(f,N)*R[f][...,None]
def normals(G):                         # outward normals at the nodes of one face (one sided at the edge)
    dj=np.gradient(G,axis=0); di=np.gradient(G,axis=1); n=np.cross(dj,di); n/=np.linalg.norm(n,axis=2,keepdims=True)+1e-30
    return n
def up(a,n):                            # node map (N+1) to n x n texel centres
    N=a.shape[0]-1; c=((np.arange(n)+.5)/n*N).astype(np.float32); X,Y=np.meshgrid(c,c); return cv2.remap(a.astype(np.float32),X,Y,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
def lonlat(D): return np.arctan2(D[...,1],D[...,0]),np.arcsin(np.clip(D[...,2]/np.linalg.norm(D,axis=-1),-1,1))
def eqr(img,lon,lat,ppd,lon0=0.0,interp=cv2.INTER_LINEAR):        # simple cylindrical map, lon0 at the left edge (degrees)
    H,W=img.shape[:2]; x=(np.degrees(lon)-lon0)%360*ppd-.5; y=(90-np.degrees(lat))*ppd-.5
    return cv2.remap(img,x.astype(np.float32),y.astype(np.float32),interp,borderMode=cv2.BORDER_REPLICATE)
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','public','assets','ast')      # where the page reads them from
