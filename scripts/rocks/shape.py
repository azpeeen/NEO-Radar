import gzip, zlib, sys; from lib import *
def enc(a):                # int32 planes [k][h][w] -> gradient predictor -> low bytes, high bytes -> gzip
    a=a.astype(np.int32); p=np.zeros_like(a); p[:,1:,1:]=a[:,:-1,1:]+a[:,1:,:-1]-a[:,:-1,:-1]; p[:,0,1:]=a[:,0,:-1]; p[:,1:,0]=a[:,:-1,0]; d=((a-p+32768)&65535)-32768; z=((d<<1)^(d>>31)).astype(np.uint16)
    return gzip.compress((z&255).astype(np.uint8).tobytes()+(z>>8).astype(np.uint8).tobytes(),9,mtime=0)
def dec(b,shape):
    raw=np.frombuffer(gzip.decompress(b),np.uint8); n=len(raw)//2; z=raw[:n].astype(np.int32)|(raw[n:].astype(np.int32)<<8); d=((z>>1)^-(z&1)).reshape(shape); a=d.copy().astype(np.int64); a[:,0,:]=np.cumsum(d[:,0,:],1); a[:,:,0]=np.cumsum(d[:,:,0],1)
    for j in range(1,shape[1]): a[:,j,:]=a[:,j,:]; row=d[:,j,1:]-a[:,j-1,:-1]+a[:,j-1,1:]; a[:,j,1:]=a[:,j,:1]+np.cumsum(row,1)
    return a
def mid(R):                # radii at twice the nodes, straight interpolation
    k,h,w=R.shape; o=np.zeros((k,2*h-1,2*w-1)); o[:,::2,::2]=R; o[:,1::2,::2]=(R[:,:-1]+R[:,1:])/2; o[:,:,1::2]=(o[:,:,:-1:2]+o[:,:,2::2])/2; return o
if __name__=='__main__':
    R=np.load('w/bennu_r.npy').astype(np.float64)
    for q in (.01,.02):
        A=np.round(R[:,::2,::2]/q).astype(np.int32); e=enc(A); assert (dec(e,A.shape)==A).all(); B=np.round((R-mid(A*q))/q).astype(np.int32); print('passo',q,'N512',len(e)/1e6,'detalhe N1024',len(enc(B))/1e6, 'max',np.abs(B).max(), 'base N128',len(enc(np.round(R[:,::8,::8]/q)))/1e6)
    for b in ('eros','itokawa'):
        G=np.load(b+'512.npy').astype(np.float64); q=.01 if b=='itokawa' else .25; A=np.round(G/q).astype(np.int32).transpose(0,3,1,2).reshape(18,513,513); e=enc(A); print(b,len(e)/1e6,np.abs(A).max())
