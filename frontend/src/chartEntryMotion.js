/** Entry is presentation, never a data transformation. A chart enters at most once per mount. */
export function chartEntryPhase({enabled,entered,intersecting,reduced,pageVisible,measurable}){
  if(!measurable)return 'wait'
  if(!enabled || entered || reduced)return 'static'
  return intersecting && pageVisible ? 'animate' : 'wait'
}
