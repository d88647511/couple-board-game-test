const BOARD_IMG_PTS=(()=>{
  const pts=[],cx=1200,cy=825,rx=980,ry=620,n=30,samples=2400,start=210*Math.PI/180;
  const arc=[0],xy=[];
  for(let i=0;i<=samples;i++){const a=i*Math.PI*2/samples;xy.push([cx+rx*Math.cos(a),cy+ry*Math.sin(a)]);if(i)arc.push(arc[i-1]+Math.hypot(xy[i][0]-xy[i-1][0],xy[i][1]-xy[i-1][1]));}
  const total=arc[samples],base=(start/(Math.PI*2))*total;
  for(let k=0;k<n;k++){
    const target=(base+k*total/n)%total;let lo=0,hi=samples;
    while(lo<hi){const mid=(lo+hi)>>1;if(arc[mid]<target)lo=mid+1;else hi=mid;}
    const a=(lo/samples)*Math.PI*2,dx=-rx*Math.sin(a),dy=ry*Math.cos(a);
    pts.push({x:Math.round(cx+rx*Math.cos(a)),y:Math.round(cy+ry*Math.sin(a)),rot:Math.round(Math.atan2(dy,dx)*1800/Math.PI)/10});
  }
  pts.push({x:cx,y:cy,rot:0});
  return pts;
})();
