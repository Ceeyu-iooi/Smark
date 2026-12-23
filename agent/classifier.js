// Sparse character and shape features, with a shared nonlinear projection.
export function features(text){
  const chars=Array.from(text.toLowerCase())
  return [...new Set([...chars, ...chars.slice(1).map((c,i)=>chars[i]+c),
    '$'+chars.at(-1), text.replace(/\d+(?:\.\d+)?/g,'#').replace(/[a-zA-Z]+/g,'A').replace(/\p{Script=Han}+/gu,'中')])]
}
export function forward(model,text){
  const inputs=features(text).map(key=>model.embedding[key]).filter(Array.isArray)
  const scale=1/Math.sqrt(inputs.length||1)
  const hidden=model.output[0].map((_,i)=>Math.tanh(inputs.reduce((sum,row)=>sum+row[i],0)*scale))
  const scores=model.output.map(row=>Math.exp(row.reduce((sum,w,i)=>sum+w*hidden[i],0)))
  const total=scores.reduce((a,b)=>a+b,0)
  const index=scores.indexOf(Math.max(...scores))
  return {inputs,scale,hidden,scores:scores.map(x=>x/total),label:model.labels[index],confidence:scores[index]/total}
}
