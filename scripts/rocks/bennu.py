import tifffile,logging,sys; logging.disable(50)
from register import *
alb=np.asarray(tifffile.memmap('raw/bennu_alb.tif',mode='r')); n=4096
def pull(a,m,lv=7):                     # fills holes smoothly from what surrounds them
    a=(a*m).astype(np.float32); m=m.astype(np.float32); S=[(a,m)]
    for k in range(lv): a=cv2.pyrDown(a); m=cv2.pyrDown(m); S.append((a,m))
    o=S[-1][0]/np.maximum(S[-1][1],1e-4)
    for a,m in S[-2::-1]: o=cv2.pyrUp(o,dstsize=(a.shape[1],a.shape[0])); w=np.clip(m,0,1); o=np.where(w>1e-3,a/np.maximum(m,1e-3)*w+o*(1-w),o)
    return o
# grain to put where neither map shows the ground: borrowed from a plain part of the asteroid
D=dirs(4,1024,n); lo,la=lonlat(D); g0=eqr(alb,lo,la,69.81388)[900:1924,1200:2224].astype(np.float32); g0=np.where(g0<30,90,g0); g0/=cv2.GaussianBlur(g0,(0,0),60); grain=np.block([[g0,g0[:,::-1]],[g0[::-1],g0[::-1,::-1]]]); grain=np.block([[grain,grain],[grain,grain]])
for f in range(6):
    t=time.time(); P,H,fx,fy,_=reg(f); yy,xx=np.mgrid[0:n,0:n].astype(np.float32); D=dirs(f,1024,n); lo,la=lonlat(D); F=lambda a:cv2.resize(a,(n,n),interpolation=cv2.INTER_LINEAR)
    X=xx+F(fx)*2; Y=yy+F(fy)*2; pan4=eqr(pan,lo,la,PPD,interp=cv2.INTER_LINEAR); pan4=cv2.remap(pan4,X,Y,cv2.INTER_CUBIC).astype(np.float32); h=F(H.astype(np.float32)); hm=np.median(h)
    # photo without its light: divide by the light that fell there on that day
    q=pan4/np.maximum(h,hm*.35); shade=(pan4<6)|(pan4<h*.22); shade=cv2.dilate(shade.astype(np.uint8),np.ones((3,3),np.uint8))>0
    lit=(~shade).astype(np.float32); sm=lambda z:cv2.GaussianBlur(cv2.resize(z,(1024,1024),interpolation=cv2.INTER_AREA),(0,0),36); mq=sm(q*lit)/np.maximum(sm(lit),.03); q/=np.maximum(F(mq),.05); q=np.clip(q,.3,3)**.9
    a=eqr(alb,lo,la,69.81388,interp=cv2.INTER_LINEAR).astype(np.float32); ok=(a>16); ok=cv2.erode(ok.astype(np.uint8),np.ones((3,3),np.uint8))>0; a/=131.0
    c=cv2.GaussianBlur(cv2.resize(ok.astype(np.float32),(512,512),interpolation=cv2.INTER_AREA),(0,0),7); dist=cv2.distanceTransform((c>.45).astype(np.uint8),cv2.DIST_L2,5); w=cv2.resize(np.clip((dist-6)/16,0,1).astype(np.float32),(n,n),interpolation=cv2.INTER_LINEAR); cov=w.mean()
    wq=np.where(ok,1-w,1)*lit; w=w*ok; den=w+wq; m=den>.05; out=np.where(m,(a*w+q*wq)/np.maximum(den,.05),0)
    s=pull(np.where(m,np.minimum(out,1.6),0),m,5); s=s*.6+.4*np.float32(out[m].mean()); out=np.where(m,out,s*grain)
    enc=np.clip(np.sqrt(np.clip(out,0,4)/4)*255,0,255).astype(np.uint8); np.save(f'w/bennu_ph{f}.npy',enc); print(f,'coberto pela foto de cor',round(float(cov),2),'sem foto',round(float((~m).mean()),3),'media',out.mean().round(3),round(time.time()-t,1),'s',flush=True)
