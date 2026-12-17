// Work in linear sRGB. A manual temperature adjustment is not a calibration.
window.ColorBalance = (() => {
  const channels=[0,1,2];
  const linear=Array.from({length:256},(_,i)=>{
    const x=i/255;
    return x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4;
  });
  const encode=x=>Math.round(255*(x<=.0031308 ? 12.92*x : 1.055*x**(1/2.4)-.055));
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const diag=g=>channels.map(i=>channels.map(j=>i===j?g[i]:0));
  const fail=message=>{throw Error(message)};
  const transform=(m,p)=>m.map(row=>dot(row,p));
  const rgb=p=>p.map(v=>linear[v]);

  function validate(p,i) {
    if(p.length!==3 || !p.every(x=>Number.isInteger(x)&&x>=0&&x<=255))
      fail("請確認色塊數值。");
    if(i===3) {
      if(Math.min(...p)<65 || Math.max(...p)>1.85*Math.min(...p))
        fail("請選同一光源下明亮的中性白色或灰色區域。");
    } else if(p[i]<55 || p[i]-Math.max(...p.filter((_,j)=>i!==j))<24)
      fail("色塊不符，請依紅、綠、藍、白順序重新點選。");
  }
  function sample(ctx,x,y,i) {
    const {width,height}=ctx.canvas;
    if(x<2 || y<2 || x>=width-2 || y>=height-2) fail("請點在色塊中心，避開邊緣。");
    const d=ctx.getImageData(x-2,y-2,5,5).data;
    const p=channels.map(j=>{
      const values=Array.from({length:25},(_,k)=>d[4*k+j]).sort((a,b)=>a-b);
      if(values[22]-values[2]>35) fail("取樣範圍顏色不均，請改點色塊中央。");
      return values[12];
    });
    if(Math.max(...p)>=253 || Math.min(...p)<=2) fail("取樣過亮或過暗，請避開反光與陰影。");
    validate(p,i);
    return p;
  }
  function white(p) {
    validate(p,3);
    const v=rgb(p), mean=dot(v,[.2126,.7152,.0722]);
    return diag(v.map(x=>mean/x));
  }
  function warmth(value) {
    const g=2**(value/100);
    return diag([g,1,1/g]);
  }

  // Fit each output channel to all four references by least squares.
  function rgbw(samples,targets) {
    if(samples.length!==4 || targets.length!==4) fail("請完成四個色塊取樣與參考值。");
    samples.forEach(validate);
    targets.forEach(validate);
    const a=samples.map(rgb), b=targets.map(rgb);
    const system=channels.map(i=>[...channels,...channels].map((j,k)=>
      a.reduce((sum,row,n)=>sum+row[i]*(k<3?row[j]:b[n][j]),0)));
    for(const i of channels) {
      let pivot=i;
      for(let j=i+1;j<3;j++) if(Math.abs(system[j][i])>Math.abs(system[pivot][i])) pivot=j;
      [system[i],system[pivot]]=[system[pivot],system[i]];
      const div=system[i][i];
      if(Math.abs(div)<.0001) fail("色塊差異不足，請重新取樣。");
      system[i]=system[i].map(v=>v/div);
      for(const j of channels) if(j!==i) {
        const f=system[j][i];
        system[j]=system[j].map((v,k)=>v-f*system[i][k]);
      }
    }
    const matrix=channels.map(i=>system.map(row=>row[3+i]));
    if(matrix.flat().some(x=>!Number.isFinite(x)||Math.abs(x)>4) ||
       matrix.some((row,i)=>row[i]<=0) ||
       a.some((p,i)=>transform(matrix,p).some((v,j)=>Math.abs(v-b[i][j])>.12)))
      fail("取樣與參考色差異過大，請確認貼紙規格並重新取樣。");
    return matrix;
  }
  function apply(source,matrix) {
    const c=document.createElement("canvas");
    c.width=source.width;c.height=source.height;
    const ctx=c.getContext("2d");
    ctx.drawImage(source,0,0);
    const image=ctx.getImageData(0,0,c.width,c.height),d=image.data;
    for(let i=0;i<d.length;i+=4) {
      const r=linear[d[i]],g=linear[d[i+1]],b=linear[d[i+2]];
      for(let j=0;j<3;j++){
        const row=matrix[j];
        d[i+j]=encode(Math.min(1,Math.max(0,row[0]*r+row[1]*g+row[2]*b)));
      }
    }
    ctx.putImageData(image,0,0);
    return c;
  }
  return {white,warmth,rgbw,apply,sample};
})();
