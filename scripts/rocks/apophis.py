import json,struct; from cube import *; from shape import enc
b=open(os.path.join(OUT,'..','models','apophis.glb'),'rb').read(); n=struct.unpack('<I',b[12:16])[0]; J=json.loads(b[20:20+n]); B=b[28+n:]; 
def acc(i):
    a=J['accessors'][i]; v=J['bufferViews'][a['bufferView']]; o=v.get('byteOffset',0)+a.get('byteOffset',0); t={5126:np.float32,5125:np.uint32,5123:np.uint16}[a['componentType']]; k={'VEC3':3,'SCALAR':1}[a['type']]; return np.frombuffer(B,t,a['count']*k,o).reshape(-1,k)
p=J['meshes'][0]['primitives'][0]; V=acc(p['attributes']['POSITION']).astype(float); T=acc(p['indices']).reshape(-1,3).astype(int) if 'indices' in p else np.arange(len(V)).reshape(-1,3); print(V.shape,T.shape,V.min(0),V.max(0),[x.get('name') for x in J['nodes']],[ {k:x[k] for k in x if k in('rotation','scale','matrix')} for x in J['nodes']])
a,c,d=V[T[:,0]],V[T[:,1]],V[T[:,2]]; vol=np.einsum('ij,ij->i',a,np.cross(c,d))/6; print('volume',vol.sum()); cm=((a+c+d)/4*vol[:,None]).sum(0)/vol.sum(); V=V-cm; a,c,d=V[T[:,0]],V[T[:,1]],V[T[:,2]]
s=a+c+d; M=(np.einsum('i,ij,ik->jk',vol,s,s)+np.einsum('i,ij,ik->jk',vol,a,a)+np.einsum('i,ij,ik->jk',vol,c,c)+np.einsum('i,ij,ik->jk',vol,d,d))/20; w,E=np.linalg.eigh(M); E=E[:,::-1]; E=E*np.sign(np.linalg.det(E)); V=V@E; Vv=abs(vol.sum()); k=340/2/((3*Vv/4/np.pi)**(1/3)); V=V*k
if vol.sum()<0: T=T[:,::-1]
I=np.trace(M)-np.sort(w)[::-1]; print('eixos m',np.ptp(V,0).round(0),'inercias',(I/I.max()).round(3)); R=radii(V,T,512); print('furos',(R==0).sum(),R.min(),R.max())
R=smooth(R,7); G=np.load('itokawa512.npy').astype(np.float64); S=smooth(G,14).astype(np.float64); N=fnorm(S); D=((G-S)*N).sum(-1); print('relevo emprestado: desvio',D.std().round(2),np.percentile(D,[.1,99.9]).round(1))
D=np.clip(D,-9,14); R2=R+D*.9; np.save('w/apophis_r.npy',R2.astype(np.float32)); e=enc(np.round(R2/.01).astype(np.int32)); os.makedirs(OUT+'/apophis',exist_ok=True); open(OUT+'/apophis/shape.bin.gz','wb').write(e); print('MB',len(e)/1e6,'raio',R2.min(),R2.max(),'medio',R2.mean())
