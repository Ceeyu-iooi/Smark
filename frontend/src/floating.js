import {autoUpdate,computePosition,flip,offset,shift,size} from "@floating-ui/dom";

// Discard stale measurements after a scroll, reflow, or dismissal.
export function anchorPanel(anchor, panel, placement="bottom-start",{gap=7,onPlaced}={}){
  let generation=0;
  const cleanup=autoUpdate(anchor,panel,async()=>{
    const ticket=++generation;
    const result=await computePosition(anchor,panel,{
      strategy:"fixed",placement,
      middleware:[offset(gap),flip({padding:10}),shift({padding:10}),
        size({padding:10,apply({availableHeight}) {
          if(ticket===generation)panel.style.setProperty("--available",Math.max(0,availableHeight)+"px");
        }})]
    });
    if(ticket!==generation)return;
    const {x,y}=result;
    Object.assign(panel.style,{position:"fixed",inset:"auto",margin:"0",left:x+"px",top:y+"px"});
    onPlaced?.(result);
  });
  return ()=>{generation++;cleanup();};
}
