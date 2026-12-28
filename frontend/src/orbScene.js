import {
  Scene, OrthographicCamera, WebGLRenderer, Group, Mesh, SphereGeometry, CapsuleGeometry,
  MeshBasicMaterial, ShaderMaterial, BufferGeometry, LineLoop, LineBasicMaterial,
  Vector3, SRGBColorSpace
} from 'three';
import { trailColors, ringAngle, facePose } from './orbSpecimen.js';

// Scene and resources belong to a single specimen. The workbench orb itself
// remains its lightweight DOM component and never imports WebGL.
export function createOrbScene(canvas, gl) {
  const renderer = new WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0, 0);
  const scene = new Scene(), camera = new OrthographicCamera(-3, 3, 2, -2, .1, 20);
  camera.position.z = 6;
  const body = new Group(), eyes = new Group();
  scene.add(body);
  const sphere = new SphereGeometry(1, 48, 32);
  const pearl = new ShaderMaterial({
    vertexShader: `varying vec3 nrm;
      void main(){nrm=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec3 nrm;
      void main(){
        vec3 n=normalize(nrm);float lit=dot(n,normalize(vec3(-.6,.8,.55)));
        vec3 c=mix(vec3(.43,.43,.83),vec3(.78,.80,1.),smoothstep(-.72,.86,lit));
        c=mix(c,vec3(.93,.76,.98),.65*smoothstep(.06,.92,n.x-.48*n.y));
        c+=vec3(.20,.19,.20)*pow(max(0.,lit),5.);
        c=mix(c,vec3(.97,.96,1.),.56*pow(1.-max(0.,n.z),3.));
        gl_FragColor=vec4(c,1.);
      }`,
  });
  body.add(new Mesh(sphere, pearl));
  const eyeMaterial = new MeshBasicMaterial({ color: '#ffffff' });
  const eyeShape = new CapsuleGeometry(.068, .16, 6, 12);
  for (const side of [-1, 1]) {
    const eye = new Mesh(eyeShape, eyeMaterial);
    eye.position.set(side*.22, .03, .99);
    eyes.add(eye);
  }
  body.add(eyes);
  const spark = new SphereGeometry(.049, 12, 8), paths = [], dots = [];
  const orbitGroups = trailColors.map((color, i) => {
    const group = new Group(), radius = (20+i)/16;
    const trajectory = new BufferGeometry().setFromPoints(Array.from({length:96}, (_, k) => {
      const a = Math.PI*2*k/96;
      return new Vector3(Math.cos(a)*radius, Math.sin(a)*radius, 0);
    }));
    const line = new LineLoop(trajectory, new LineBasicMaterial({color, transparent:true, opacity:.35}));
    paths.push(line); group.add(line);
    for(let k=0;k<9;k++){
      const dot = new Mesh(spark,new MeshBasicMaterial({color, transparent:true, opacity:(k+1)/10,depthWrite:false}));
      const a=ringAngle(i,k);
      dot.scale.setScalar(i===2?.75:1); dot.position.set(Math.cos(a)*radius,Math.sin(a)*radius,0);
      dots.push(dot); group.add(dot);
    }
    scene.add(group); return group;
  });

  function resize(width, height) {
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    const ratio = width/height;
    const h = Math.max(1.82, 1.95/ratio);
    camera.left = -h*ratio; camera.right=h*ratio; camera.top=h; camera.bottom=-h;
    camera.updateProjectionMatrix();
  }

  function draw(clock, mode) {
    const split=mode.id==='layers', pose=facePose(clock.time);
    body.position.y=pose.breath*.06; body.rotation.z=pose.breath*.065;
    body.scale.setScalar(split?.8:1);
    eyes.scale.y=pose.blink; eyes.position.x=-.1*pose.glance;
    orbitGroups.forEach((group,i)=>{
      // Exploded view opens the three planes; their timing is unchanged.
      group.position.y = split?(i-1)*.28:0;
      group.scale.setScalar(split?1.17:1);
      group.rotation.set((split?[.83,-.86,1.08]:[.38,-.51,.64])[i], (i-1)*.16, [.19,-.36,.56][i]);
      // Rotate the children in their own plane, not the plane itself.
      const r=(20+i)/16;
      for(let k=0;k<9;k++){
        const a=ringAngle(i,k,clock.rings[i]);
        dots[i*9+k].position.set(Math.cos(a)*r,Math.sin(a)*r,0);
      }
      paths[i].visible=split;
    });
    renderer.render(scene, camera);
  }
  function dispose(releaseContext = false){
    [sphere,eyeShape,spark,pearl,eyeMaterial,...dots.map(d=>d.material)].forEach(resource=>resource.dispose());
    paths.forEach(path=>{path.geometry.dispose();path.material.dispose();});
    renderer.dispose();
    if (releaseContext && !gl.isContextLost()) renderer.forceContextLoss();
  }
  return {draw, resize, dispose};
}
