#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
typedef double d; 
static const d Fr[6][3]={{1,0,0},{1,0,0},{0,-1,0},{-1,0,0},{0,1,0},{1,0,0}},Fd[6][3]={{0,-1,0},{0,0,-1},{0,0,-1},{0,0,-1},{0,0,-1},{0,1,0}},Fn[6][3]={{0,0,1},{0,-1,0},{-1,0,0},{0,1,0},{1,0,0},{0,0,-1}};
static inline d dot(const d*a,const d*b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
// outermost distance from the centre along every node of six equiangular cube faces
void radii(const double*V,const int32_t*P,long np,int N,float*R){
  long S=(long)(N+1)*(N+1); for(long i=0;i<6*S;i++)R[i]=0;
  #pragma omp parallel for num_threads(2) schedule(static)
  for(int f=0;f<6;f++) for(long t=0;t<np;t++){
    const d*A=V+3L*P[3*t],*B=V+3L*P[3*t+1],*C=V+3L*P[3*t+2]; d zA=dot(A,Fn[f]),zB=dot(B,Fn[f]),zC=dot(C,Fn[f]); if(zA<=0||zB<=0||zC<=0)continue;
    d x[3],y[3]; const d*Q[3]={A,B,C}; d z[3]={zA,zB,zC}; int far=0; for(int k=0;k<3;k++){x[k]=(atan(dot(Q[k],Fr[f])/z[k])*4/M_PI+1)*N/2;y[k]=(atan(dot(Q[k],Fd[f])/z[k])*4/M_PI+1)*N/2; } if(far)continue;
    int i0=ceil(fmin(x[0],fmin(x[1],x[2]))-0.02),i1=floor(fmax(x[0],fmax(x[1],x[2]))+0.02),j0=ceil(fmin(y[0],fmin(y[1],y[2]))-0.02),j1=floor(fmax(y[0],fmax(y[1],y[2]))+0.02);
    if(i0<0)i0=0;if(j0<0)j0=0;if(i1>N)i1=N;if(j1>N)j1=N; if(i0>i1||j0>j1)continue;
    d e1[3],e2[3]; for(int k=0;k<3;k++){e1[k]=B[k]-A[k];e2[k]=C[k]-A[k];}
    for(int j=j0;j<=j1;j++)for(int i=i0;i<=i1;i++){
      d a=tan((2.0*i/N-1)*M_PI/4),b=tan((2.0*j/N-1)*M_PI/4),D[3]; for(int k=0;k<3;k++)D[k]=Fn[f][k]+a*Fr[f][k]+b*Fd[f][k]; d L=sqrt(dot(D,D)); for(int k=0;k<3;k++)D[k]/=L;
      d p[3]={D[1]*e2[2]-D[2]*e2[1],D[2]*e2[0]-D[0]*e2[2],D[0]*e2[1]-D[1]*e2[0]},det=dot(e1,p); if(fabs(det)<1e-14)continue; d T[3]={-A[0],-A[1],-A[2]},u=dot(T,p)/det; if(u<-1e-3||u>1.001)continue;
      d q[3]={T[1]*e1[2]-T[2]*e1[1],T[2]*e1[0]-T[0]*e1[2],T[0]*e1[1]-T[1]*e1[0]},v=dot(D,q)/det; if(v<-1e-3||u+v>1.001)continue; d r=dot(e2,q)/det; float*o=R+f*S+(long)j*(N+1)+i; if(r>*o)*o=r; }
  }
}
