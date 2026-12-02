import {
  ACESFilmicToneMapping,
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  Shape,
  Vector3,
  WebGLRenderer,
} from "three";

// Physical flagship proportions normalized to body width = 1 (71.5 × 149.6 × 8.25 mm).
const BODY_W = 1;
const BODY_H = 149.6 / 71.5;
const BODY_D = 8.25 / 71.5;
const CORNER_R = 0.165;

// Front face layers (total outer-to-screen inset = 0.024, matching CSS padding).
const RIM_W = 0.009;
const GASKET_W = 0.002;
const SIDE_Z = -BODY_D / 2;

/**
 * Continuous (squircle-like) rounded rectangle: smooth cubic-Bezier curvature
 * transition from the straight sides into a circular arc across the 45° corner,
 * keeping specular reflections seamless while staying concentric with CSS border-radius.
 */
function continuousShape(width: number, height: number, radius: number) {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw - 0.0005, hh - 0.0005);
  const s = new Shape();

  // Narrow plates (side buttons) use a smooth capsule outline.
  if (r * 1.38 >= hw || r * 1.38 >= hh) {
    s.moveTo(-hw + r, -hh);
    s.lineTo(hw - r, -hh);
    s.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
    s.lineTo(hw, hh - r);
    s.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
    s.lineTo(-hw + r, hh);
    s.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-hw, -hh + r);
    s.absarc(-hw + r, -hh + r, r, Math.PI, (3 * Math.PI) / 2, false);
    return s;
  }

  // Easing constants matching a 60%-smoothed continuous corner with a middle 45° circular arc.
  const k = 1.38 * r;
  const c1 = 1.02 * r;
  const c2x = 0.718 * r;
  const c2y = 0.034 * r;
  const ax = 0.6173 * r;
  const ay = 0.0761 * r;
  const a0 = Math.PI / 8;

  // Bottom edge -> bottom-right corner
  s.moveTo(-hw + k, -hh);
  s.lineTo(hw - k, -hh);
  s.bezierCurveTo(hw - c1, -hh, hw - c2x, -hh + c2y, hw - ax, -hh + ay);
  s.absarc(hw - r, -hh + r, r, -Math.PI / 2 + a0, -a0, false);
  s.bezierCurveTo(hw - c2y, -hh + c2x, hw, -hh + c1, hw, -hh + k);

  // Right edge -> top-right corner
  s.lineTo(hw, hh - k);
  s.bezierCurveTo(hw, hh - c1, hw - c2y, hh - c2x, hw - ay, hh - ax);
  s.absarc(hw - r, hh - r, r, a0, Math.PI / 2 - a0, false);
  s.bezierCurveTo(hw - c2x, hh - c2y, hw - c1, hh, hw - k, hh);

  // Top edge -> top-left corner
  s.lineTo(-hw + k, hh);
  s.bezierCurveTo(-hw + c1, hh, -hw + c2x, hh - c2y, -hw + ax, hh - ay);
  s.absarc(-hw + r, hh - r, r, Math.PI / 2 + a0, Math.PI - a0, false);
  s.bezierCurveTo(-hw + c2y, hh - c2x, -hw, hh - c1, -hw, hh - k);

  // Left edge -> bottom-left corner
  s.lineTo(-hw, -hh + k);
  s.bezierCurveTo(-hw, -hh + c1, -hw + c2y, -hh + c2x, -hw + ay, -hh + ax);
  s.absarc(-hw + r, -hh + r, r, Math.PI + a0, (3 * Math.PI) / 2 - a0, false);
  s.bezierCurveTo(-hw + c2x, -hh + c2y, -hw + c1, -hh, -hw + k, -hh);

  return s;
}

function roundedPlate(
  width: number,
  height: number,
  radius: number,
  depth: number,
  bevel: number,
  bevelSegments = 5,
  curveSegments = 16,
) {
  const outline = continuousShape(width - 2 * bevel, height - 2 * bevel, Math.max(0.001, radius - bevel));
  return new ExtrudeGeometry(outline, {
    depth: Math.max(0.0005, depth - 2 * bevel),
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments,
    curveSegments,
  }).translate(0, 0, bevel - depth);
}

/** Procedural fine brushed-titanium roughness/bump texture. */
function createBrushedTexture(): CanvasTexture | null {
  const size = 256;
  const texCanvas = document.createElement("canvas");
  texCanvas.width = size;
  texCanvas.height = size;
  const ctx = texCanvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#888888";
  ctx.fillRect(0, 0, size, size);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y++) {
    const shade = Math.round(118 + rand() * 34);
    ctx.fillStyle = `rgb(${shade} ${shade} ${shade})`;
    ctx.fillRect(0, y, size, 1);
  }
  for (let i = 0; i < 420; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const len = 18 + Math.floor(rand() * 72);
    const shade = Math.round(98 + rand() * 68);
    ctx.fillStyle = `rgb(${shade} ${shade} ${shade} / 32%)`;
    ctx.fillRect(x, y, len, 1);
  }

  const texture = new CanvasTexture(texCanvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(6, 12);
  return texture;
}

/**
 * Product-photography studio environment:
 * - Dark negative-fill in front (+Z) so the flat obsidian front glass bezel stays
 *   uniformly deep black on all 4 sides with a crisp subtle clearcoat sheen.
 * - Tall left/right vertical softboxes + top/bottom warm bounce strips so the
 *   brushed natural titanium edges, flat side band, and buttons gleam evenly.
 */
function createReflections(renderer: WebGLRenderer) {
  const studio = new Scene();
  const disposables: Array<{ dispose: () => void }> = [];

  const addPanel = (
    w: number,
    h: number,
    color: Color,
    pos: [number, number, number],
    rot: [number, number, number],
  ) => {
    const geo = new PlaneGeometry(w, h);
    const mat = new MeshBasicMaterial({ color });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    studio.add(mesh);
    disposables.push(geo, mat);
  };

  // Neutral dark-warm studio enclosure
  const roomGeo = new BoxGeometry(16, 16, 16);
  const roomMat = new MeshBasicMaterial({ color: 0x3f3c37, side: BackSide });
  studio.add(new Mesh(roomGeo, roomMat));
  disposables.push(roomGeo, roomMat);

  // Dark front negative-fill card (+Z) with a subtle diagonal specular highlight strip
  addPanel(14, 14, new Color(0.11, 0.11, 0.13), [0, 0, 7.6], [0, Math.PI, 0]);
  addPanel(1.8, 12, new Color(0.55, 0.54, 0.52), [3.8, 1.2, 7.2], [0, Math.PI, -0.45]);

  // Tall side softboxes for sleek vertical highlights along the brushed titanium side bands
  addPanel(5.5, 13, new Color(3.4, 3.3, 3.12), [7.4, 0.4, 1.4], [0, -Math.PI / 2, 0]);
  addPanel(4.5, 13, new Color(2.5, 2.45, 2.35), [-7.4, -0.3, 1.2], [0, Math.PI / 2, 0]);

  // Balanced top and bottom rim strips positioned behind z = 0 so they sculpt the
  // rounded titanium top/bottom rims without reflecting white onto the flat front glass
  addPanel(11, 4.5, new Color(2.7, 2.65, 2.52), [0, 7.4, -1.6], [Math.PI / 2, 0, 0]);
  addPanel(11, 4.5, new Color(2.35, 2.28, 2.16), [0, -7.4, -1.6], [-Math.PI / 2, 0, 0]);

  // Soft back fill
  addPanel(12, 12, new Color(1.5, 1.45, 1.38), [0, 0, -7.6], [0, 0, 0]);

  const pmrem = new PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(studio, 0.045);
  } finally {
    for (const item of disposables) item.dispose();
    pmrem.dispose();
  }
}

export function mountPhoneModel(canvas: HTMLCanvasElement, frame: HTMLElement, container: HTMLElement) {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!context) return null;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, 1, 4000);
  let reflections = createReflections(renderer);
  scene.environment = reflections.texture;

  // Balanced key + fill directional lights to sculpt the titanium edges and buttons.
  const keyLight = new DirectionalLight(0xfffaf2, 1.15);
  keyLight.position.set(2.4, 1.2, 2.8);
  const fillLight = new DirectionalLight(0xf3eee6, 0.85);
  fillLight.position.set(-2.2, -1.4, 2.4);
  scene.add(keyLight, fillLight);

  const brushedMap = createBrushedTexture();

  // Natural brushed titanium (grey/beige), metalness ~0.9, roughness ~0.35.
  const titanium = new MeshPhysicalMaterial({
    color: 0xbab1a4,
    metalness: 0.9,
    roughness: 0.35,
    roughnessMap: brushedMap,
    bumpMap: brushedMap,
    bumpScale: 0.0005,
    clearcoat: 0.14,
    clearcoatRoughness: 0.36,
    envMapIntensity: 1.15,
  });

  // Slightly brighter brushed titanium for machined side buttons.
  const buttonMetal = new MeshPhysicalMaterial({
    color: 0xcac1b4,
    metalness: 0.92,
    roughness: 0.28,
    roughnessMap: brushedMap,
    clearcoat: 0.16,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.2,
  });

  // Hair-thin matte dark gasket ring between metal frame and front glass.
  const gasketMat = new MeshPhysicalMaterial({
    color: 0x040405,
    metalness: 0.05,
    roughness: 0.84,
    envMapIntensity: 0.3,
  });

  // Front glass bezel with clearcoat for a subtle glossy reflection on obsidian glass.
  const glassMat = new MeshPhysicalMaterial({
    color: 0x060709,
    metalness: 0.04,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    reflectivity: 0.9,
    envMapIntensity: 0.75,
  });

  // Flush sapphire-style capacitive camera-control button + thin metallic trim.
  const cameraControlTrimMat = new MeshPhysicalMaterial({
    color: 0x8f877b,
    metalness: 0.88,
    roughness: 0.32,
    envMapIntensity: 1.05,
  });

  const cameraControlMat = new MeshPhysicalMaterial({
    color: 0x16171a,
    metalness: 0.2,
    roughness: 0.09,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 0.85,
  });

  // Subtle matte dielectric antenna breaks on the titanium side rails.
  const antennaMat = new MeshPhysicalMaterial({
    color: 0x736d64,
    metalness: 0.22,
    roughness: 0.6,
    envMapIntensity: 0.65,
  });

  const gasketW = BODY_W - 2 * RIM_W;
  const gasketH = BODY_H - 2 * RIM_W;
  const gasketR = CORNER_R - RIM_W;

  const glassW = BODY_W - 2 * (RIM_W + GASKET_W);
  const glassH = BODY_H - 2 * (RIM_W + GASKET_W);
  const glassR = CORNER_R - RIM_W - GASKET_W;

  // Main flat titanium band with softly rounded edge bevel (0.0075 < RIM_W so bevel stays inside rim).
  const chassisGeo = roundedPlate(BODY_W, BODY_H, CORNER_R, BODY_D - 0.0018, 0.0075, 6, 20);
  // Hair-thin black ring sitting between titanium rim and front glass.
  const gasketGeo = roundedPlate(gasketW, gasketH, gasketR, 0.006, 0.0006, 2, 20);
  // Front glass strictly coplanar at z = 0 so the HTML screen aligns without parallax.
  const glassGeo = roundedPlate(glassW, glassH, glassR, 0.0045, 0.0006, 2, 20);

  // Side buttons (normalized to 71.5 mm body width).
  const actionBtnGeo = roundedPlate(0.031, 0.095, 0.015, 0.022, 0.0045, 4, 10);
  const volumeBtnGeo = roundedPlate(0.031, 0.161, 0.015, 0.022, 0.0045, 4, 10);
  const powerBtnGeo = roundedPlate(0.031, 0.245, 0.015, 0.022, 0.0045, 4, 10);
  const camCtrlTrimGeo = roundedPlate(0.04, 0.194, 0.019, 0.014, 0.0018, 3, 10);
  const camCtrlPadGeo = roundedPlate(0.031, 0.183, 0.015, 0.014, 0.0012, 3, 10);
  const antennaGeo = new BoxGeometry(0.0022, 0.015, BODY_D - 0.022);

  const phone = new Group();
  phone.matrixAutoUpdate = false;

  const chassisMesh = new Mesh(chassisGeo, titanium);
  chassisMesh.position.z = -0.0018;

  const gasketMesh = new Mesh(gasketGeo, gasketMat);
  gasketMesh.position.z = -0.0007;

  const glassMesh = new Mesh(glassGeo, glassMat);
  glassMesh.position.z = 0;

  phone.add(chassisMesh, gasketMesh, glassMesh);

  // Left side: small action button near top, then volume up and volume down.
  const actionBtn = new Mesh(actionBtnGeo, buttonMetal);
  actionBtn.rotation.y = -Math.PI / 2;
  actionBtn.position.set(-0.5 - 0.0095, 0.585, SIDE_Z);
  phone.add(actionBtn);

  for (const y of [0.368, 0.162]) {
    const volBtn = new Mesh(volumeBtnGeo, buttonMetal);
    volBtn.rotation.y = -Math.PI / 2;
    volBtn.position.set(-0.5 - 0.0105, y, SIDE_Z);
    phone.add(volBtn);
  }

  // Right side: longer power button, plus flush camera-control button lower on the right.
  const powerBtn = new Mesh(powerBtnGeo, buttonMetal);
  powerBtn.rotation.y = Math.PI / 2;
  powerBtn.position.set(0.5 + 0.0105, 0.347, SIDE_Z);
  phone.add(powerBtn);

  const camCtrlTrim = new Mesh(camCtrlTrimGeo, cameraControlTrimMat);
  camCtrlTrim.rotation.y = Math.PI / 2;
  camCtrlTrim.position.set(0.5 + 0.0012, -0.436, SIDE_Z);
  phone.add(camCtrlTrim);

  const camCtrlPad = new Mesh(camCtrlPadGeo, cameraControlMat);
  camCtrlPad.rotation.y = Math.PI / 2;
  camCtrlPad.position.set(0.5 + 0.0018, -0.436, SIDE_Z);
  phone.add(camCtrlPad);

  // Subtle antenna break strips near top and bottom of left/right rails.
  const antennaY = BODY_H / 2 - 0.175;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const strip = new Mesh(antennaGeo, antennaMat);
      strip.position.set(sx * 0.4998, sy * antennaY, SIDE_Z);
      phone.add(strip);
    }
  }

  scene.add(phone);

  const cssAxes = new Matrix4().makeScale(1, -1, 1);
  const scale = new Vector3();
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  let tick = 0;
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let lastTransform = "";
  let lastFrameWidth = 0;

  function render() {
    tick = 0;
    const bounds = container.getBoundingClientRect();
    if (bounds.bottom <= -64 || bounds.top >= window.innerHeight + 64 || renderer.getContext().isContextLost()) return;

    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    const nextPixelRatio = Math.min(window.devicePixelRatio, 1.5);
    const resized = nextWidth !== width || nextHeight !== height || nextPixelRatio !== pixelRatio;
    if (resized) {
      width = nextWidth;
      height = nextHeight;
      pixelRatio = nextPixelRatio;
      const distance = Number.parseFloat(getComputedStyle(container).perspective);
      camera.position.z = distance;
      camera.aspect = width / height;
      camera.fov = MathUtils.radToDeg(2 * Math.atan(height / (2 * distance)));
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
    }

    // Use the same perspective and transform as the live HTML display.
    const transform = getComputedStyle(frame).transform;
    const frameWidth = frame.offsetWidth;
    if (!resized && transform === lastTransform && frameWidth === lastFrameWidth && container.dataset.model) return;
    lastTransform = transform;
    lastFrameWidth = frameWidth;
    phone.matrix
      .fromArray(new DOMMatrixReadOnly(transform).toFloat64Array())
      .premultiply(cssAxes)
      .multiply(cssAxes)
      .scale(scale.setScalar(frameWidth));
    phone.matrixWorldNeedsUpdate = true;
    renderer.render(scene, camera);
    container.dataset.model = "ready";
  }

  function update() {
    if (!tick) tick = requestAnimationFrame(render);
  }

  function onContextLost(event: Event) {
    event.preventDefault();
    delete container.dataset.model;
  }

  function onContextRestored() {
    reflections.dispose();
    reflections = createReflections(renderer);
    scene.environment = reflections.texture;
    update();
  }

  const resize = new ResizeObserver(update);
  resize.observe(container);
  addEventListener("scroll", update, { passive: true });
  motionPreference.addEventListener("change", update);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  update();

  return {
    update,
    dispose() {
      cancelAnimationFrame(tick);
      resize.disconnect();
      removeEventListener("scroll", update);
      motionPreference.removeEventListener("change", update);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      delete container.dataset.model;
      for (const geometry of [
        chassisGeo,
        gasketGeo,
        glassGeo,
        actionBtnGeo,
        volumeBtnGeo,
        powerBtnGeo,
        camCtrlTrimGeo,
        camCtrlPadGeo,
        antennaGeo,
      ]) {
        geometry.dispose();
      }
      for (const material of [
        titanium,
        buttonMetal,
        gasketMat,
        glassMat,
        cameraControlTrimMat,
        cameraControlMat,
        antennaMat,
      ]) {
        material.dispose();
      }
      brushedMap?.dispose();
      reflections.dispose();
      renderer.dispose();
    },
  };
}
