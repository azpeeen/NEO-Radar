import tifffile,logging; logging.disable(50)
from lib import *
R=np.load('w/bennu_r.npy'); pan=np.asarray(tifffile.memmap('raw/bennu_pan.tif',mode='r')); PPD=87.266462599716462
def enu(D):
    lon,lat=lonlat(D); e=np.stack([-np.sin(lon),np.cos(lon),0*lon],-1); n=np.cross(D,e); return e,n
def lnorm(a,s):
    a=a.astype(np.float32); m=cv2.GaussianBlur(a,(0,0),s); v=cv2.GaussianBlur((a-m)**2,(0,0),s); return np.clip((a-m)/np.sqrt(v+4)*40+128,0,255).astype(np.uint8)
dis=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); dis.setFinestScale(1); dis.setPatchSize(16); dis.setPatchStride(5)
def reg(f,n=2048,it=2):
    D=dirs(f,1024,n); lon,lat=lonlat(D); N=up(normals(grid(R,f)),n); N/=np.linalg.norm(N,axis=2,keepdims=True); e,nn=enu(D); X=np.stack([(N*e).sum(2),(N*nn).sum(2),(N*D).sum(2)],-1)
    fx=np.zeros((n,n),np.float32); fy=fx.copy(); yy,xx=np.mgrid[0:n,0:n].astype(np.float32); P0=eqr(pan,lon,lat,PPD)
    for k in range(it):
        P=cv2.remap(P0,xx+fx,yy+fy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE); la=np.degrees(lat); C=np.zeros((19,3)); W=np.zeros(19)
        for b in range(19):
            m=(np.abs(la-(b*10-90))<8)&(P>6)&(P<200); m[::2]=False
            if m.sum()>5000: C[b]=np.linalg.lstsq(X[m],P[m].astype(float),rcond=None)[0]; W[b]=1
        ok=np.where(W>0)[0]; t=(la+90)/10; C3=np.stack([np.interp(t,ok,C[ok,i]) for i in range(3)],-1); H=np.clip((X*C3).sum(2),0,255)
        fl=dis.calc(lnorm(H,24),lnorm(P,24),None); w=np.abs(cv2.GaussianBlur(H,(0,0),1.5)-cv2.GaussianBlur(H,(0,0),12)).astype(np.float32)+.02; w*=(np.hypot(fl[...,0],fl[...,1])<60)
        g=lambda a:cv2.GaussianBlur(a.astype(np.float32),(0,0),60 if k==0 else 36); d=g(w)+1e-6; dx,dy=g(fl[...,0]*w)/d,g(fl[...,1]*w)/d; fx+=dx; fy+=dy
        print('face',f,'it',k,'desvio medio px',np.hypot(dx,dy).mean().round(2),'m',(np.hypot(fx,fy).mean()*.21).round(2)); 
    P=cv2.remap(P0,xx+fx,yy+fy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE); reg.C=(ok*10-90,)+tuple(np.array([C[b]/np.linalg.norm(C[b]) for b in ok]).T); return P,H,fx,fy,la
if __name__=='__main__':
    for f in (4,0):
        t=time.time(); P,H,fx,fy,la=reg(f); print(round(time.time()-t,1),'s'); c=slice(700,1500); cv2.imwrite(f'w/r{f}.jpg',np.hstack([H[c,c]*1.6,P[c,c]]).clip(0,255).astype(np.uint8))
