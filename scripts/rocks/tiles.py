import sys, io; from PIL import Image; from lib import *; from concurrent.futures import ThreadPoolExecutor as TP
b,top,Q=sys.argv[1],int(sys.argv[2]),[int(x) for x in sys.argv[3].split(',')]; dst=sys.argv[4] if len(sys.argv)>4 else None; T,I=512,508; tot={}; g=(T-I)/2
def one(a):
    src,f,l,x,y=a; k=src.shape[0]/(2**l*I); M=np.float32([[k,0,(x*I-g+.5)*k-.5],[0,k,(y*I-g+.5)*k-.5]]); t=cv2.warpAffine(src,M,(T,T),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE)
    B=io.BytesIO(); im=Image.fromarray(t if t.ndim==2 else t[...,::-1]); im.save(B,'WEBP',quality=Q[l],method=4)
    if dst:
        d=f'{dst}/{l}'; os.makedirs(d,exist_ok=True); open(f'{d}/{f}-{x}-{y}.webp','wb').write(B.getvalue())
    return l,len(B.getvalue())
jobs=[]
for f in range(6):
    s=np.load(f'w/{b}_ph{f}.npy'); P={}; 
    for l in range(top,-1,-1):
        want=2**l*I; 
        while s.shape[0]>=want*1.9: s=cv2.resize(s,(s.shape[1]//2,s.shape[0]//2),interpolation=cv2.INTER_AREA)
        P[l]=s
    for l in range(top+1): jobs+=[(P[l],f,l,x,y) for y in range(2**l) for x in range(2**l)]
if not dst: jobs=jobs[::7]
with TP(2) as e:
    for l,n in e.map(one,jobs): tot.setdefault(l,[]).append(n)
for l,v in sorted(tot.items()): print(b,'nivel',l,'pecas',6*4**l,'media KB',round(np.mean(v)/1e3,1),'total MB',round(np.mean(v)*6*4**l/1e6,1))
