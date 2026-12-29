// OrbFace.vue sets three trails of nine dots (40° per dot and a 9° phase
// offset per ring). Periods, colors and blink landmarks follow insights.css.
export const orbModes = [
  { id: 'idle', label: '待机', periods: [15, 10, 15] },
  { id: 'working', label: '工作', periods: [1.6, 1, 1.6] },
  { id: 'layers', label: '轨道分解', periods: [15, 10, 15] },
];
export const trailColors = ['#8272ff', '#ffffff', '#e6acfe'];
const tau = Math.PI * 2;

export function ringAngle(trail, dot, phase = 0) {
  return tau * ((40 * (dot + 1) + (trail + 1) * 9) / 360 + phase);
}

export function advanceOrb(clock, seconds, mode) {
  clock.time = (clock.time + seconds) % 5;
  mode.periods.forEach((period, index) => {
    const direction = index === 1 ? -1 : 1;
    clock.rings[index] = (clock.rings[index] + seconds * direction / period) % 1;
  });
}

export function facePose(seconds) {
  const t = seconds / 5;
  const dip = t < .4 || t > .47 ? 0 : t <= .44 ? (t - .4) / .04 : (.47 - t) / .03;
  const glance = t < .47 ? 0 : Math.min((t - .47) / .19, 1, (1 - t) / .22);
  return { blink: 1 - .9 * dip - .15 * glance, glance, breath: Math.sin(t * tau) };
}
