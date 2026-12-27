"""Official names (IAU gazetteer, KMZ files in names/) and a check that craters fall on hollows of each shape."""
import os
import zipfile,re,json,html
from cube import *
def load(b):
    z=zipfile.ZipFile(f'names/{b}.kmz'); k=[n for n in z.namelist() if n.endswith('.kml')][0]; x=z.read(k).decode('utf8','ignore'); L=[]
    for p in re.findall(r'<Placemark.*?</Placemark>',x,re.S): L.append({m[0]:html.unescape(m[1]).strip() for m in re.findall(r'<SimpleData name="([^"]+)">(.*?)</SimpleData>',p,re.S)})
    return L
SH={'BENNU':None,'RYUGU':None,'ITOKAWA':'itokawa512.npy','EROS':'eros512.npy'}; out={}
for b in SH:
    L=load(b)
    if SH[b]: G=np.load(SH[b]).astype(np.float64)
    else: R=np.load(f'w/{b.lower()}_r.npy')[:,::2,::2].astype(np.float64); G=np.stack([grid(R,f) for f in range(6)])
    V=G.reshape(-1,3); r=np.linalg.norm(V,axis=1); U=V/r[:,None]; N=fnorm(smooth(G,3).astype(float)).reshape(-1,3); res=[]
    for s in (1,-1):
        t=[]
        for d in L:
            if d['code']!='AA': continue
            la,lo=np.radians(float(d['center_lat'])),np.radians(float(d['center_lon'])*s); u=np.array([np.cos(la)*np.cos(lo),np.cos(la)*np.sin(lo),np.sin(la)]); i=np.argmax(U@u); p=V[i]; rad=float(d['diameter'])*500; q=np.linalg.norm(V-p,axis=1); rim=(q>rad*.8)&(q<rad*1.15); cen=q<rad*.3
            if rim.sum()<8 or cen.sum()<1: continue
            n=N[q<rad].mean(0); n/=np.linalg.norm(n); t.append((((V[rim]@n).mean()-(V[cen]@n).mean())/rad))
        res.append((s,round(np.mean(t),3),round(np.median(t),3),len(t)))
    print(b,'crateras: fundura media (1 = leste, -1 = oeste)',res)
    out[b]=L
for b in out: print(b,[(d['clean_name'],d['code'],round(float(d['diameter'])*1000),round(float(d['center_lat']),1),round(float(d['center_lon']),1)) for d in sorted(out[b],key=lambda d:-float(d['diameter']))][:40])
D={}
for b in out: D[b.lower()]=[[d['clean_name'].replace('MUSES C','MUSES-C'),round(float(d['center_lat']),2),round(float(d['center_lon'])%360,2),round(float(d['diameter'])*1000),d['code'],d['origin']] for d in sorted(out[b],key=lambda d:-float(d['diameter']))]
open(os.path.join(OUT,'names.json'),'w').write(json.dumps(D,ensure_ascii=False,separators=(',',':'))); print('nomes',{k:len(v) for k,v in D.items()})
