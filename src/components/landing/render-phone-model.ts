import {
  ExtrudeGeometry,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Shape,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const HEIGHT = 19.5 / 9;
const RADIUS = 0.12;

function roundedPlate(width: number, height: number, radius: number, depth: number, bevel: number) {
  const x = width / 2 - bevel;
  const y = height / 2 - bevel;
  const r = radius - bevel;
  const outline = new Shape();
  outline.moveTo(-x + r, -y);
  outline.lineTo(x - r, -y);
  outline.quadraticCurveTo(x, -y, x, -y + r);
  outline.lineTo(x, y - r);
  outline.quadraticCurveTo(x, y, x - r, y);
  outline.lineTo(-x + r, y);
  outline.quadraticCurveTo(-x, y, -x, y - r);
  outline.lineTo(-x, -y + r);
  outline.quadraticCurveTo(-x, -y, -x + r, -y);

  return new ExtrudeGeometry(outline, {
    depth: depth - 2 * bevel,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 3,
    curveSegments: 12,
  }).translate(0, 0, bevel - depth);
}

function createReflections(renderer: WebGLRenderer) {
  const studio = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(studio, 0.04);
  } finally {
    studio.dispose();
    pmrem.dispose();
  }
}

export function mountPhoneModel(canvas: HTMLCanvasElement, frame: HTMLElement, container: HTMLElement) {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!context) return null;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, 1, 4000);
  let reflections = createReflections(renderer);
  scene.environment = reflections.texture;

  const titanium = new MeshStandardMaterial({ color: 0x898176, metalness: 0.92, roughness: 0.29 });
  const details = new MeshStandardMaterial({ color: 0xa49b8d, metalness: 0.87, roughness: 0.24 });
  const glass = new MeshStandardMaterial({ color: 0x101215, metalness: 0.16, roughness: 0.32 });
  const chassis = roundedPlate(1, HEIGHT, RADIUS, 0.118, 0.013);
  const face = roundedPlate(0.977, HEIGHT - 0.024, RADIUS - 0.007, 0.015, 0.003);
  const longButton = roundedPlate(0.044, 0.24, 0.017, 0.022, 0.006);
  const shortButton = roundedPlate(0.044, 0.116, 0.017, 0.022, 0.006);
  const phone = new Group();
  phone.matrixAutoUpdate = false;
  const base = new Mesh(chassis, titanium);
  base.position.z = -0.01;
  phone.add(base, new Mesh(face, glass));

  const power = new Mesh(longButton, details);
  power.rotation.y = Math.PI / 2;
  power.position.set(0.514, 0.35, -0.066);
  phone.add(power);

  for (const y of [0.54, 0.36, 0.18]) {
    const control = new Mesh(shortButton, details);
    control.rotation.y = -Math.PI / 2;
    control.position.set(-0.514, y, -0.066);
    phone.add(control);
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
      for (const geometry of [chassis, face, longButton, shortButton]) geometry.dispose();
      for (const material of [titanium, details, glass]) material.dispose();
      reflections.dispose();
      renderer.dispose();
    },
  };
}
