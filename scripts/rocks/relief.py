# Relief from the photograph: how much brighter or darker a stone is than its colour says how its
# face is tilted toward the Sun of that day. Undone with a Fourier filter, block by block.
import tifffile,logging,sys; logging.disable(50); import os
from register import *
alb=np.asarray(tifffile.memmap('raw/bennu_alb.tif',mode='r')); n=4096; B=512; fl2=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
def run(f):
    t=time.time(); P,H,fx,fy,la0=reg(f); yy,xx=np.mgrid[0:n,0:n].astype(np.float32); D=dirs(f,1024,n); lo,la=lonlat(D); F=lambda a:cv2.resize(a.astype(np.float32),(n,n),interpolation=cv2.INTER_LINEAR)
    D64=D[::64,::64].copy(); del D; pan4=eqr(pan,lo,la,PPD); X=xx+F(fx)*2; Y=yy+F(fy)*2; a4=eqr(alb,lo,la,69.81388)
    p=cv2.remap(pan4,X,Y,cv2.INTER_LINEAR); ok=(a4>16)&(np.abs(np.degrees(la))<50)
    if f not in (0,5):      # pin the two photos to each other, stone by stone
        A=np.where(a4>16,a4,60).astype(np.uint8); d=fl2.calc(lnorm(A,16),lnorm(p,16),None); d=np.dstack([cv2.GaussianBlur(cv2.medianBlur(np.clip(d[...,i],-12,12),5),(0,0),10) for i in (0,1)]); print(f,'ajuste fino px',np.abs(d).mean().round(2)); X+=d[...,0]; Y+=d[...,1]
    p=cv2.remap(pan4,X,Y,cv2.INTER_CUBIC).astype(np.float32); h=np.maximum(F(H),12); q=p/h; lit=(p>5).astype(np.float32); sm=lambda z,s:F(cv2.GaussianBlur(cv2.resize(z,(1024,1024),interpolation=cv2.INTER_AREA),(0,0),s))
    q/=np.maximum(sm(q*lit,20)/np.maximum(sm(lit,20),.05),.03); am=np.where(ok,a4,0).astype(np.float32); m=ok.astype(np.float32); am=am/np.maximum(sm(am,20)/np.maximum(sm(m,20),.05),1); w=F(cv2.GaussianBlur(cv2.resize(m,(1024,1024),interpolation=cv2.INTER_AREA),(0,0),12)); r=np.where(ok,q/np.maximum(am,.25)**.8,q); r=np.clip(np.where(p>5,r,.12),.05,2.6); g=np.clip(r-1,-.9,1.1)      # what is left once the colour is taken out
    # that day's Sun in the plane of the face, pixel axes
    e,nn=enu(D64); lat=la[::64,::64]; tl=np.degrees(lat); 
    C=reg.C; se=np.interp(tl,C[0],C[1]); sn=np.interp(tl,C[0],C[2]); su=np.interp(tl,C[0],C[3]); S=e*se[...,None]+nn*sn[...,None]; G=D64; Tu=np.gradient(G,axis=1); Tv=np.gradient(G,axis=0); Tu/=np.linalg.norm(Tu,axis=2,keepdims=True); Tv/=np.linalg.norm(Tv,axis=2,keepdims=True); sx=(S*Tu).sum(2)/su; sy=(S*Tv).sum(2)/su
    win=np.hanning(B+1)[:B].astype(np.float32); win=np.outer(win,win); fr=np.fft.fftfreq(B); u,v=np.meshgrid(fr[:B//2+1],fr); k=np.hypot(u,v); hp=1-np.exp(-(k*26)**2); lp=np.exp(-(k*1.1)**4); out=np.zeros((n+B,n+B),np.float32); gp=cv2.copyMakeBorder(g,B//2,B//2,B//2,B//2,cv2.BORDER_REFLECT)
    for j in range(0,n+1,B//2):
        for i in range(0,n+1,B//2):
            cy=min(63,j//64); cx=min(63,i//64); a,b=sx[cy,cx],sy[cy,cx]; T=2j*np.pi*(u*a+v*b); K=np.conj(T)/(np.abs(T)**2+(2*np.pi*k*np.hypot(a,b)*.32)**2+1e-6)*hp*lp; z=np.fft.irfft2(np.fft.rfft2(gp[j:j+B,i:i+B])*-K,s=(B,B)); out[j:j+B,i:i+B]+=z.astype(np.float32)*win
    z=out[B//2:B//2+n,B//2:B//2+n]; print(f,'relevo px: desvio',z.std().round(3),'p1/p99',np.percentile(z,[.5,99.5]).round(2),round(time.time()-t,1),'s',flush=True); np.save(f'w/bennu_h{f}.npy',z); return z
if __name__=='__main__':
    for f in ([int(x) for x in sys.argv[1]] if len(sys.argv)>1 else range(6)): z=run(f)
