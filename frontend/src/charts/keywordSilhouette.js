// Traced from the project-owned 441 master; the eyes and S-shaped channel are negative space.
export const keywordSilhouettes = [
  'M434 67Q428 60 421.5 54.5Q415 49 405.5 43.5Q396 38 387.5 35Q379 32 367 29.5Q355 27 274.5 27Q194 27 172 30Q150 33 132.5 38.5Q115 44 98.5 53Q82 62 69.5 72.5Q57 83 45 98.5Q33 114 26.5 127Q20 140 17 148.5Q14 157 10 176.5Q6 196 5.5 222Q5 248 8.5 271Q12 294 20 321Q28 348 39.5 372.5Q51 397 60 409.5Q69 422 72 422.5Q75 423 76 422Q77 421 83.5 404.5Q90 388 100.5 373Q111 358 123.5 347Q136 336 148.5 329Q161 322 173 318Q185 314 202 311.5Q219 309 277.5 310Q336 311 351.5 309Q367 307 379 303.5Q391 300 399.5 296Q408 292 416 286.5Q424 281 431 274Q438 267 445 256.5Q452 246 457 233Q462 220 465 204Q468 188 468 170.5Q468 153 465 136.5Q462 120 458 109Q454 98 447 86Q440 74 434 67ZM250.5 137.5Q255 134 258.5 134Q262 134 265 135.5Q268 137 271 142.5Q274 148 274 171.5Q274 195 272.5 198.5Q271 202 268.5 204.5Q266 207 263.5 208Q261 209 258.5 209Q256 209 253 207.5Q250 206 248 204Q246 202 244.5 198Q243 194 243 171Q243 148 244.5 144.5Q246 141 250.5 137.5ZM179.5 135Q183 134 186.5 135Q190 136 193 139Q196 142 197 144.5Q198 147 198 171.5Q198 196 196.5 199.5Q195 203 191 206Q187 209 183 209Q179 209 177 208Q175 207 172.5 204.5Q170 202 168.5 198Q167 194 167.5 170Q168 146 172 141Q176 136 179.5 135Z',
  'M472.5 272.5Q473 265 470.5 264.5Q468 264 448.5 285Q429 306 416.5 316Q404 326 389 335.5Q374 345 357 353.5Q340 362 325 367.5Q310 373 298.5 376Q287 379 266.5 382Q246 385 228 385Q210 385 187 381Q164 377 162 378.5Q160 380 160.5 385Q161 390 168.5 400.5Q176 411 188.5 422.5Q201 434 212.5 441Q224 448 236 452.5Q248 457 259 459Q270 461 283 461Q296 461 306 459.5Q316 458 329 454Q342 450 352.5 445Q363 440 375.5 431.5Q388 423 399.5 412Q411 401 420 389.5Q429 378 436.5 365.5Q444 353 453 333Q462 313 467 296.5Q472 280 472.5 272.5Z',
];

const extent = 480;

// The integral image lets every label rectangle be checked in O(1), including the two negative-space eyes.
function makeMask(path,zone) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=extent;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)return null;
  ctx.fill(new Path2D(path),'evenodd');
  const rgba=ctx.getImageData(0,0,extent,extent).data, stride=extent+1;
  const sums=new Int32Array(stride*stride), points=[];
  for(let y=0;y<extent;y++){
    let row=0;
    for(let x=0;x<extent;x++){
      const inside=rgba[4*(y*extent+x)+3]>225;
      if(inside)row++;
      sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+row;
      if(inside && y%3===0 && x%3===0)points.push([x,y]);
    }
  }
  const center=zone===0?[233,228]:[310,407];
  points.sort(([x,y],[a,b])=>Math.hypot(x-center[0],y-center[1])-Math.hypot(a-center[0],b-center[1]));
  return {points,fits(l,t,r,b){return sums[b*stride+r]-sums[b*stride+l]-sums[t*stride+r]+sums[t*stride+l]===(r-l)*(b-t)}};
}
let masks;

// Canvas rectangles are packed into a 2px occupancy grid. The integral image
// independently validates the logo outline and both negative-space eyes.
function occupancy() {
  const step=2,length=extent/step,stride=length+1,cells=new Uint8Array(length*length);
  const sums=new Int32Array(stride*stride);
  const bounds=(l,t,r,b)=>[Math.floor(l/step),Math.floor(t/step),Math.ceil(r/step),Math.ceil(b/step)];
  return {
    occupied(l,t,r,b){
      const [x0,y0,x1,y1]=bounds(l,t,r,b);
      return sums[y1*stride+x1]-sums[y1*stride+x0]-sums[y0*stride+x1]+sums[y0*stride+x0]>0;
    },
    mark(l,t,r,b){
      const [x0,y0,x1,y1]=bounds(l,t,r,b);
      for(let y=y0;y<y1;y++)cells.fill(1,y*length+x0,y*length+x1);
      for(let y=0;y<length;y++){
        let count=0;
        for(let x=0;x<length;x++){
          count+=cells[y*length+x];
          sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+count;
        }
      }
    },
  };
}
function wordTone(text) {
  let hash=0;
  for(const char of text)hash=(Math.imul(hash,31)+char.codePointAt(0))>>>0;
  return hash%8;
}
export function placeKeywords(raw) {
  if(!raw.length)return [];
  masks??=keywordSilhouettes.map(makeMask);
  const ctx=document.createElement('canvas').getContext('2d');
  if(!ctx || masks.some(m=>!m))return [];
  const words=raw.filter(w=>Number.isFinite(w.count)&&w.count>0&&w.itemText)
    .toSorted((a,b)=>b.count-a.count).slice(0,220);
  if(!words.length)return [];
  const max=Math.max(...words.map(w=>w.count)),min=Math.min(...words.map(w=>w.count));
  const slots=occupancy(),placed=[];
  for(const [index,word] of words.entries()){
    const preferred=index%5===2?1:0;
    const ideal=max===min?15:10+Math.round(22*Math.sqrt((word.count-min)/(max-min)));
    place: for(const scale of [1,.86,.73,.61]){
      for(const zone of [preferred,1-preferred]){
        const mask=masks[zone],size=Math.max(10,Math.min(zone?27:42,Math.round(ideal*scale)));
        ctx.font='650 '+size+'px system-ui, sans-serif';
        const mw=ctx.measureText(word.itemText).width,halfW=Math.ceil(mw/2+2.3),halfH=Math.ceil(size*.66+1.5);
        if(halfW*2>extent)continue;
        const seat=mask.points.find(([x,y])=>{
          const l=x-halfW,r=x+halfW,t=y-halfH,b=y+halfH;
          return l>=0&&t>=0&&r<=extent&&b<=extent&&mask.fits(l,t,r,b)&&!slots.occupied(l,t,r,b);
        });
        if(!seat)continue;
        const [x,y]=seat;
        slots.mark(x-halfW,y-halfH,x+halfW,y+halfH);
        placed.push({...word,x,y,size,zone,tone:wordTone(word.itemText)});
        break place;
      }
    }
  }
  return placed;
}
