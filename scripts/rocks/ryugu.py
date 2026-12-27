import tifffile,logging,sys; logging.disable(50)
from lib import *
from register import enu,lnorm,dis
R=np.load('w/ryugu_r.npy'); n=2048
def u8(p,lo,hi): a=tifffile.imread(p).astype(np.float32); return np.where((a>1e-5)&(a<.3),np.clip((a-lo)/(hi-lo)*250+4,4,255),0).astype(np.uint8)
b1=u8('raw/ryugu_base1.tif',0,.0245); b2=u8('raw/ryugu_base2.tif',0,.033); hi=u8('raw/ryugu_hi.tif',0,.0235); al=tifffile.imread('raw/ryugu_alb.tif').astype(np.float32)
hf=np.zeros((5000,10000),np.uint8); y0=int(round((90-28.6462)/.036)); hf[y0:y0+hi.shape[0]]=hi
am=(al>.02)&(al<.08); med=np.median(al[am]); al=np.where(am,np.clip(al/med,.5,2),1).astype(np.float32); al=cv2.medianBlur(al,3)
def one(f):
    t=time.time(); D=dirs(f,1024,n); lo,la=lonlat(D); N=up(normals(grid(R,f)),n); N/=np.linalg.norm(N,axis=2,keepdims=True); e,nn=enu(D); X=np.stack([(N*e).sum(2),(N*nn).sum(2),(N*D).sum(2)],-1); tl=np.degrees(la); yy,xx=np.mgrid[0:n,0:n].astype(np.float32)
    src=[eqr(b1,lo,la,10,interp=cv2.INTER_CUBIC),eqr(b2,lo,la,10,interp=cv2.INTER_CUBIC),eqr(hf,lo,la,1/.036,interp=cv2.INTER_LINEAR)]; Q=[]
    for i,P0 in enumerate(src):
        if (P0>8).mean()<.03: Q.append(None); continue
        fx=np.zeros((n,n),np.float32); fy=fx.copy()
        for k in range(2):
            P=cv2.remap(P0,xx+fx,yy+fy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE); C=np.zeros((19,3)); W=np.zeros(19)
            for b in range(19):
                m=(np.abs(tl-(b*10-90))<8)&(P>8)&(P<250); m[::2]=False
                if m.sum()>4000: C[b]=np.linalg.lstsq(X[m],P[m].astype(float),rcond=None)[0]; W[b]=1
            ok=np.where(W>0)[0]; u=(tl+90)/10; H=np.clip(sum(X[...,c]*np.interp(u,ok,C[ok,c]) for c in range(3)),0,255); fl=dis.calc(lnorm(H,24),lnorm(P,24),None); w=np.abs(cv2.GaussianBlur(H,(0,0),1.5)-cv2.GaussianBlur(H,(0,0),12)).astype(np.float32)+.02; w*=(np.hypot(fl[...,0],fl[...,1])<40)&(P>8)
            g=lambda a:cv2.GaussianBlur(a.astype(np.float32),(0,0),50 if k==0 else 32); d=g(w)+1e-6; fx+=g(fl[...,0]*w)/d; fy+=g(fl[...,1]*w)/d
        P=cv2.remap(P0,xx+fx,yy+fy,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE).astype(np.float32); lit=((P>10)&(H>14)).astype(np.float32); q=P/np.maximum(H,14); sm=lambda z:cv2.GaussianBlur(z,(0,0),40); q/=np.maximum(sm(q*lit)/np.maximum(sm(lit),.03),.05); nz=[C[b]/np.linalg.norm(C[b]) for b in ok]
        Q.append((np.clip(q,.1,3),lit,(ok*10-90,np.array(nz)))); print(f,i,'desvio m',round(float(np.hypot(fx,fy).mean()*.34),2),'sol',nz[len(nz)//2].round(2).tolist())
    # mais nitida onde existe, senao a global
    ar=np.abs(tl); w2=np.clip((26-ar)/5,0,1).astype(np.float32); w2=w2*Q[2][1] if Q[2] else 0*w2; q=Q[2][0]*w2+Q[0][0]*(1-w2) if Q[2] else Q[0][0]; lit=np.maximum(w2,Q[0][1]); bad=(lit<.5)
    if Q[1]: q=np.where(bad,Q[1][0],q); lit=np.where(bad,Q[1][1],lit)
    a=eqr(al,lo,la,10,interp=cv2.INTER_CUBIC); wa=np.clip((66-ar)/8,0,1); a=a*wa+(1-wa); qq=np.where(lit>.5,q,1); pole=np.clip((80-ar)/12,0,1); alb=(1+(np.clip(a,.45,2.6)-1)*pole*1.15)*np.clip(1+(qq-1)*(.60+.28*w2)*pole,.35,2.4); alb/=alb.mean(); np.save(f'w/ryugu_ph{f}.npy',np.clip(np.sqrt(np.clip(alb,0,4)/4)*255,0,255).astype(np.uint8))
    # relevo pela sombra
    g=(np.clip(np.where(lit>.5,q,.3)/np.clip(a,.6,1.8)**.8-1,-.8,.9)*pole).astype(np.float32); s=32; D64=D[::s,::s]; e,nn=enu(D64); t64=tl[::s,::s]; T=(Q[2] or Q[0])[2]; T0=Q[0][2]; I=lambda T,c:np.interp(t64,T[0],T[1][:,c]); k=(np.abs(t64)<24)&(Q[2] is not None); se,sn,su=[np.where(k,I(T,c),I(T0,c)) for c in range(3)]; S=e*se[...,None]+nn*sn[...,None]; Tu=np.gradient(D64,axis=1); Tv=np.gradient(D64,axis=0); Tu/=np.linalg.norm(Tu,axis=2,keepdims=True); Tv/=np.linalg.norm(Tv,axis=2,keepdims=True); sx=(S*Tu).sum(2)/su; sy=(S*Tv).sum(2)/su; mg=np.hypot(sx,sy); lim=np.maximum(mg,.22)/np.maximum(mg,1e-3); sx*=lim; sy*=lim
    B=256; win=np.hanning(B+1)[:B].astype(np.float32); win=np.outer(win,win); u,v=np.meshgrid(np.fft.fftfreq(B)[:B//2+1],np.fft.fftfreq(B)); u=np.abs(u) if False else u; kk=np.hypot(u,v); hp=1-np.exp(-(kk*22)**2); lp=np.exp(-(kk*1.1)**4); out=np.zeros((n+B,n+B),np.float32); gp=cv2.copyMakeBorder(g,B//2,B//2,B//2,B//2,cv2.BORDER_REFLECT)
    for j in range(0,n+1,B//2):
        for i in range(0,n+1,B//2):
            cy=min(n//s-1,j//s); cx=min(n//s-1,i//s); A,Bv=sx[cy,cx],sy[cy,cx]; Z=2j*np.pi*(u*A+v*Bv); K=np.conj(Z)/(np.abs(Z)**2+(2*np.pi*kk*np.hypot(A,Bv)*.32)**2+1e-6)*hp*lp; z=np.fft.irfft2(np.fft.rfft2(gp[j:j+B,i:i+B])*-K,s=(B,B)); out[j:j+B,i:i+B]+=z.astype(np.float32)*win
    z=out[B//2:B//2+n,B//2:B//2+n]; np.save(f'w/ryugu_h{f}.npy',z); print(f,'relevo px',z.std().round(2),np.percentile(z,[.5,99.5]).round(1),'sem foto',round(float((lit<.5).mean()),3),round(time.time()-t,1),'s',flush=True)
for f in range(6): one(f)
