// Three.js WebGL Shadow Orb renderer (exact scene from shadow-orb.html, rendered offscreen
// and composited onto the Jarvis 2D stage canvas at the exact position & size of the sidekick).
import * as THREE from 'three';
import { EffectComposer } from '../vendor/three/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from '../vendor/three/three/examples/jsm/postprocessing/ShaderPass.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function initScene() {
  const size = 320;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
  camera.position.set(0, 0.35, 7.6);
  camera.lookAt(0, 0, 0);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(size, size, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  renderer.setClearColor(0x000000, 0);
  renderer.setClearAlpha(0);

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  renderPass.clearAlpha = 0;
  composer.addPass(renderPass);

  const bloom = new UnrealBloomPass(new THREE.Vector2(size, size), 0.14, 0.18, 0.55);
  composer.addPass(bloom);

  const chromaticShader = {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uIntensity: { value: 0.003 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vec2 dir = vUv - vec2(0.5);
        float d = length(dir);
        float offset = uIntensity * d;
        float flicker = 1.0 + 0.02 * sin(uTime * 30.0) * sin(uTime * 7.3);
        vec4 cr = texture2D(tDiffuse, vUv + dir * offset);
        vec4 cg = texture2D(tDiffuse, vUv);
        vec4 cb = texture2D(tDiffuse, vUv - dir * offset * 0.5);
        vec3 color = vec3(cr.r * 0.85, cg.g * 1.02, cb.b * 1.08) * flicker;
        float energy = max(color.r, max(color.g, color.b));
        float edgeFade = smoothstep(0.49, 0.38, d);
        float alpha = smoothstep(0.10, 0.42, energy) * edgeFade;
        gl_FragColor = vec4(color * edgeFade, alpha);
      }
    `,
  };
  const chromaticPass = new ShaderPass(chromaticShader);
  composer.addPass(chromaticPass);

  // ——— COLORS ———
  const C_BRIGHT = 0x18e4e8;
  const C_MID = 0x0aa8bd;
  const C_DIM = 0x07566b;
  const C_HOT = 0xa8ffff;

  const orbGroup = new THREE.Group();
  scene.add(orbGroup);

  function lineMat(color, opacity = 1) {
    return new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: opacity * 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  const R1 = 2.0;

  // 1. OUTER LATITUDE & MERIDIAN LATTICE
  const outerShell = new THREE.Group();
  for (let i = -8; i <= 8; i++) {
    const lat = (i / 9) * (Math.PI / 2) * 0.92;
    const r = R1 * Math.cos(lat);
    const y = R1 * Math.sin(lat);
    const pts = [];
    for (let s = 0; s <= 96; s++) {
      const a = (s / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)));
    }
    outerShell.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat(i % 2 === 0 ? C_MID : C_DIM, i % 2 === 0 ? 0.42 : 0.18),
      ),
    );
  }
  for (let i = 0; i < 16; i++) {
    const lon = (i / 16) * Math.PI * 2;
    const pts = [];
    for (let s = 0; s <= 96; s++) {
      const lat = (s / 96) * Math.PI - Math.PI / 2;
      pts.push(
        new THREE.Vector3(
          R1 * Math.cos(lat) * Math.cos(lon),
          R1 * Math.sin(lat),
          R1 * Math.cos(lat) * Math.sin(lon),
        ),
      );
    }
    const isMajor = i % 4 === 0;
    outerShell.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat(isMajor ? C_BRIGHT : C_DIM, isMajor ? 0.55 : 0.16),
      ),
    );
  }
  orbGroup.add(outerShell);

  // 2. CURVED SPHERE PANELS
  const panelGroup = new THREE.Group();
  function createSpherePanel(latCenter, lonCenter, latSpan, lonSpan, radius, divisions) {
    const group = new THREE.Group();
    const mat = lineMat(C_BRIGHT, 0.38);
    for (let i = 0; i <= divisions; i++) {
      const lat = latCenter - latSpan / 2 + (i / divisions) * latSpan;
      const pts = [];
      for (let j = 0; j <= divisions * 3; j++) {
        const lon = lonCenter - lonSpan / 2 + (j / (divisions * 3)) * lonSpan;
        pts.push(
          new THREE.Vector3(
            radius * Math.cos(lat) * Math.cos(lon),
            radius * Math.sin(lat),
            radius * Math.cos(lat) * Math.sin(lon),
          ),
        );
      }
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }
    for (let j = 0; j <= divisions; j++) {
      const lon = lonCenter - lonSpan / 2 + (j / divisions) * lonSpan;
      const pts = [];
      for (let i = 0; i <= divisions * 3; i++) {
        const lat = latCenter - latSpan / 2 + (i / (divisions * 3)) * latSpan;
        pts.push(
          new THREE.Vector3(
            radius * Math.cos(lat) * Math.cos(lon),
            radius * Math.sin(lat),
            radius * Math.cos(lat) * Math.sin(lon),
          ),
        );
      }
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }
    return group;
  }

  for (let i = 0; i < 28; i++) {
    const lat = (Math.random() - 0.5) * Math.PI * 0.8;
    const lon = Math.random() * Math.PI * 2;
    const sz = 0.16 + Math.random() * 0.24;
    panelGroup.add(createSpherePanel(lat, lon, sz, sz, R1 + 0.015, 3 + Math.floor(Math.random() * 3)));
  }
  orbGroup.add(panelGroup);

  // 3. FRAGMENTED MECHANICAL CIRCUIT SHELL (520 3D PIECES)
  const fragmentShell = new THREE.Group();
  for (let i = 0; i < 520; i++) {
    const phi = Math.acos(2 * Math.random() - 1);
    const theta = Math.random() * Math.PI * 2;
    const radius = R1 + 0.03 + Math.random() * 0.22;
    const normal = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
    );
    const bit = new THREE.Group();
    const w = 0.04 + Math.random() * 0.36;
    const h = 0.012 + Math.random() * 0.075;
    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, 0.012));
    bit.add(
      new THREE.LineSegments(edges, lineMat(Math.random() > 0.45 ? C_BRIGHT : C_MID, 0.24 + Math.random() * 0.6)),
    );
    if (Math.random() > 0.35) {
      const route = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-w * 0.5, 0, 0),
        new THREE.Vector3(-w * 0.5 - (0.04 + Math.random() * 0.13), h * (Math.random() > 0.5 ? 2 : -2), 0),
      ]);
      bit.add(new THREE.Line(route, lineMat(C_HOT, 0.35)));
    }
    bit.position.copy(normal.clone().multiplyScalar(radius));
    bit.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    bit.rotateZ(Math.random() * Math.PI * 2);
    bit.userData = {
      drift: (Math.random() - 0.5) * 0.0025,
      homePosition: bit.position.clone(),
      shatterDirection: normal.clone(),
    };
    fragmentShell.add(bit);
  }
  orbGroup.add(fragmentShell);

  // 4. INNER GEODESIC CORE & WIREFRAME
  const innerCore = new THREE.Group();
  const coreGeo = new THREE.IcosahedronGeometry(1.12, 2);
  innerCore.add(new THREE.LineSegments(new THREE.WireframeGeometry(coreGeo), lineMat(C_BRIGHT, 0.7)));

  const icoWire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.76, 1)),
    lineMat(C_HOT, 0.9),
  );
  innerCore.add(icoWire);

  const plasmaCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 32, 32),
    new THREE.MeshBasicMaterial({
      color: C_BRIGHT,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
    }),
  );
  innerCore.add(plasmaCore);
  orbGroup.add(innerCore);

  // 5. ORBITAL MACHINERY RINGS, CIRCUIT CRYSTALS ("SW") & PRISM SHARDS
  function createSwCrystalPlane(pw, ph, offset) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(10, 168, 189, 0.14)';
    ctx.fillRect(6, 6, canvas.width - 12, canvas.height - 12);

    ctx.font = "700 84px 'JetBrains Mono', monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#c8ffff';
    ctx.shadowColor = '#18e4e8';
    ctx.shadowBlur = 16;
    ctx.fillText('SW', canvas.width / 2, canvas.height / 2 + 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(pw * 0.86, ph * 0.82),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    plane.position.set(0, 0, 0);
    plane.userData = { swOffset: offset };
    return plane;
  }

  const machinery = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const ringPts = [];
    const r = 2.35 + i * 0.16;
    for (let s = 0; s <= 120; s++) {
      const a = (s / 120) * Math.PI * 2;
      if (s % 16 < 11) ringPts.push(new THREE.Vector3(r * Math.cos(a), 0, r * Math.sin(a)));
    }
    const ring = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      lineMat(i % 2 === 0 ? C_BRIGHT : C_MID, 0.45),
    );
    ring.rotation.x = (Math.random() - 0.5) * 1.4;
    ring.rotation.y = (Math.random() - 0.5) * 1.4;
    ring.userData.speed = (Math.random() - 0.5) * 0.008;
    machinery.add(ring);
  }

  const circuitPanels = new THREE.Group();
  for (let i = 0; i < 40; i++) {
    const phi = Math.acos(2 * Math.random() - 1);
    const theta = Math.random() * Math.PI * 2;
    const radius = 0.75 + Math.random() * 1.65;
    const normal = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
    );
    const panel = new THREE.Group();
    const pw = 0.24 + Math.random() * 0.28;
    const ph = 0.15 + Math.random() * 0.18;
    panel.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(pw, ph, 0.02)),
        lineMat(i % 2 === 0 ? C_HOT : C_BRIGHT, 0.5 + Math.random() * 0.4),
      ),
    );
    if (i % 2 === 0) {
      const swPlane = createSwCrystalPlane(pw, ph, i * 0.45);
      if (swPlane) panel.add(swPlane);
    }
    panel.position.copy(normal.clone().multiplyScalar(radius));
    panel.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    panel.userData = {
      speed: (Math.random() - 0.5) * 0.004,
      homePosition: panel.position.clone(),
      shatterDirection: normal.clone(),
    };
    circuitPanels.add(panel);
  }
  orbGroup.add(circuitPanels);
  orbGroup.add(machinery);

  const prismShardField = new THREE.Group();
  for (let i = 0; i < 48; i++) {
    const phi = Math.acos(2 * Math.random() - 1);
    const theta = Math.random() * Math.PI * 2;
    const rad = 2.45 + Math.random() * 0.9;
    const shardGroup = new THREE.Group();
    const shard = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.045 + Math.random() * 0.055, 0)),
      lineMat(C_HOT, 0.65),
    );
    shardGroup.add(shard);
    shardGroup.position.set(
      rad * Math.sin(phi) * Math.cos(theta),
      rad * Math.cos(phi),
      rad * Math.sin(phi) * Math.sin(theta),
    );
    shardGroup.userData = { spin: (Math.random() - 0.5) * 0.03, tilt: (Math.random() - 0.5) * 0.03 };
    prismShardField.add(shardGroup);
  }
  orbGroup.add(prismShardField);

  let curSize = size;
  let lastT = -1;
  let responsePulse = 0;
  let shatterAmount = 0;

  return function render(ctx, cx, cy, rad, st, env) {
    const dpr = env?.dpr || window.devicePixelRatio || 1;
    const targetSize = clamp(Math.round(rad * 3.2 * Math.min(dpr, 2)), 96, 512);
    if (Math.abs(targetSize - curSize) >= 24) {
      curSize = targetSize;
      renderer.setSize(curSize, curSize, false);
      composer.setSize(curSize, curSize);
      bloom.setSize(curSize, curSize);
    }

    const t = st.t ?? 0;
    const mode = st.mode, A = st.act;
    const sleepy = (st.sleepy ?? 0) > 0.5;

    // Only advance simulation once per time step (multiple callers like panel tiles share smoothly)
    if (Math.abs(t - lastT) > 1e-4) {
      const dt = lastT < 0 ? 0.016 : clamp(t - lastT, 0.001, 0.05);
      lastT = t;
      const step = dt * 60 * (mode === 'think' ? 2.4 : A === 'hype' ? 2.8 : sleepy ? 0.3 : 1.0);
      chromaticPass.uniforms.uTime.value = t;

      const activePulse = mode === 'talk' || mode === 'listen' || A === 'hype';
      const v = window.Jarvis?.jarvis?.level?.(st) ?? 0.2;
      const targetPulse = activePulse ? clamp(0.35 + v * 0.85, 0.35, 1) : 0;
      responsePulse += (targetPulse - responsePulse) * Math.min(1, dt * 8);

      const targetShatter = A === 'hype' ? 0.35 : 0;
      shatterAmount += (targetShatter - shatterAmount) * Math.min(1, dt * 5);
      const shatterWave = shatterAmount * 1.35;

      const cycle = (t % 0.8) / 0.8;
      const peak = (c, w) => Math.exp(-Math.pow((cycle - c) / w, 2));
      const beat = responsePulse * Math.min(1, peak(0.075, 0.032) + peak(0.2625, 0.045) * 0.58);

      outerShell.rotation.y += 0.0016 * step;
      outerShell.rotation.x = Math.sin(t * 0.1) * 0.05;
      outerShell.scale.setScalar(1 + beat * 0.16);

      panelGroup.rotation.y += 0.002 * step;
      panelGroup.rotation.x = Math.sin(t * 0.1 + 0.5) * 0.04;

      fragmentShell.rotation.y -= 0.0024 * step;
      fragmentShell.rotation.x = Math.sin(t * 0.16) * 0.12;
      fragmentShell.children.forEach((piece) => {
        piece.rotation.z += piece.userData.drift * step;
        piece.position
          .copy(piece.userData.homePosition)
          .addScaledVector(piece.userData.shatterDirection, shatterWave);
        piece.scale.setScalar(1 + shatterAmount * 0.55);
      });

      innerCore.rotation.y -= 0.0055 * step;
      innerCore.rotation.z += 0.0022 * step;
      innerCore.scale.setScalar(1 + beat * 0.34);

      icoWire.rotation.x += 0.008 * step;
      icoWire.rotation.y += 0.012 * step;
      plasmaCore.material.opacity = (0.10 + Math.sin(t * 2.2) * 0.04 + beat * 0.22) * (sleepy ? 0.45 : 1);

      machinery.rotation.y += 0.003 * step;
      machinery.children.forEach((r) => {
        r.rotation.z += r.userData.speed * step;
      });

      circuitPanels.rotation.y += 0.0032 * step;
      circuitPanels.rotation.z = Math.sin(t * 0.45) * 0.14;
      circuitPanels.children.forEach((piece) => {
        piece.rotation.z += piece.userData.speed * step;
        piece.position
          .copy(piece.userData.homePosition)
          .addScaledVector(piece.userData.shatterDirection, shatterWave * 1.2);
        piece.scale.setScalar(1 + shatterAmount * 0.75);
        piece.children.forEach((child) => {
          if (typeof child.userData?.swOffset !== 'number') return;
          const phase = t * 1.65 + child.userData.swOffset;
          child.material.opacity = 0.55 + (Math.sin(phase * 1.3) + 1) * 0.22;
        });
      });

      prismShardField.rotation.y -= 0.0018 * step;
      prismShardField.scale.setScalar(1 + beat * 0.25);
      prismShardField.children.forEach((shardGroup) => {
        const mesh = shardGroup.children[0];
        if (mesh) {
          mesh.rotation.x += shardGroup.userData.spin * step;
          mesh.rotation.y += shardGroup.userData.tilt * step;
        }
      });
    }

    // Subtle gaze tilt & squash from Jarvis state
    orbGroup.rotation.y = (st.look?.[0] ?? 0) * 0.25;
    orbGroup.rotation.x = (st.look?.[1] ?? 0) * 0.18 + (st.dizzy > 0.5 ? Math.sin(t * 9) * 0.25 : 0);
    const sx = 1 + (st.sq ?? 0) * 0.05;
    const sy = 1 - (st.sq ?? 0) * 0.04;
    orbGroup.scale.set(sx, sy, 1);
    renderer.toneMappingExposure = sleepy ? 0.38 : 0.72;

    composer.render();

    const drawSize = rad * 2.85;
    const shake = (A === 'upset' && (st.actA ?? 0) % 0.9 < 0.32) || st.feel === 'angry' || st.feel === 'shout'
      ? Math.sin(t * 48) * (rad * 0.04) : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(renderer.domElement, cx + shake - drawSize / 2, cy - drawSize / 2, drawSize, drawSize);
    ctx.restore();
  };
}

let renderFn = null;
try {
  renderFn = initScene();
} catch (err) {
  console.warn('Shadow Orb WebGL init failed:', err);
}

if (window.Jarvis?.jarvis && renderFn) {
  window.Jarvis.jarvis._glRender = renderFn;
}
export default renderFn;
