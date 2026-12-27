# relief tiles: python3 rtiles.py <corpo> <niveis> <qualidade> <faixa px> [destino]
import sys, io; from PIL import Image; from lib import *; from concurrent.futures import ThreadPoolExecutor as TP
b,L,Q,R=sys.argv[1],[int(x) for x in sys.argv[2].split(',')],[int(x) for x in sys.argv[3].split(',')],float(sys.argv[4]); dst=sys.argv[5] if len(sys.argv)>5 else None; T,I=512,508; g=(T-I)/2; tot={}
def one(a):
    src,f,l,x,y,q=a; k=src.shape[0]/(2**l*I); M=np.float32([[k,0,(x*I-g+.5)*k-.5],[0,k,(y*I-g+.5)*k-.5]]); t=cv2.warpAffine(src,M,(T,T),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE); t=np.clip((t/R+.5)*255,0,255).astype(np.uint8); B=io.BytesIO(); Image.fromarray(t).save(B,'WEBP',quality=q,method=4)
    if dst: d=f'{dst}/{l}'; os.makedirs(d,exist_ok=True); open(f'{d}/r{f}-{x}-{y}.webp','wb').write(B.getvalue())
    return l,len(B.getvalue())
for f in range(6):
    s=np.load(f'w/{b}_h{f}.npy').astype(np.float32); jobs=[]
    for l,q in sorted(zip(L,Q),reverse=True):
        while s.shape[0]>=2**l*I*1.9: s=cv2.resize(s,(s.shape[1]//2,s.shape[0]//2),interpolation=cv2.INTER_AREA)
        jobs+=[(s,f,l,x,y,q) for y in range(2**l) for x in range(2**l)]
    if not dst: jobs=jobs[::9]
    with TP(2) as e:
        for l,n in e.map(one,jobs): tot.setdefault(l,[]).append(n)
for l,v in sorted(tot.items()): print(b,'relevo nivel',l,'media KB',round(np.mean(v)/1e3,1),'total MB',round(np.mean(v)*6*4**l/1e6,1))
