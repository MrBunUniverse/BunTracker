import { useEffect, useRef, useState } from 'react';
import { useConfig } from '@/hooks/config';
import {
  AmbientLight,
  ArrowHelper,
  AxesHelper,
  DirectionalLight,
  DoubleSide,
  Euler,
  Group,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { QuatObject } from '@/maths/quaternion';
import { Vector3Object, Vector3FromVec3fT } from '@/maths/vector3';
import { useSetAtom } from 'jotai';
import { livePreviewCountAtom } from '@/store/app-store';

// The colours of the scene. Bun gets its own: a coral model, and a cream grid and axes.
type IMUPalette = {
  model: number | null;
  ground: number;
  groundOpacity: number;
  accel: number;
  mag: number;
  axes: number | null;
  // Lighting and framing. The small (card) view uses the small values.
  ambient: number;
  gridSegments: number;
  smallModelScale: number;
  smallCameraZ: number;
};
const DEFAULT_PALETTE: IMUPalette = {
  model: null,
  ground: 0x2f5f86,
  groundOpacity: 0.2,
  accel: 0x00ffff,
  mag: 0xff00ff,
  axes: null,
  ambient: 0.5,
  gridSegments: 10,
  smallModelScale: 6.5,
  smallCameraZ: 4.8,
};
// Bun: less flat light so the model has shading, a deeper coral that stands off the dark card, a sparser grid, and a smaller model in the card.
const BUN_PALETTE: IMUPalette = {
  model: 0xc9654f,
  ground: 0xcdb999,
  groundOpacity: 0.07,
  accel: 0xf2b5a6,
  mag: 0xcdb999,
  axes: 0xefe6d6,
  ambient: 0.28,
  gridSegments: 5,
  smallModelScale: 7.2,
  smallCameraZ: 4.9,
};
// Fox and Dog: Bun's preview in their own coat colours.
const PAW_PALETTES: Record<string, IMUPalette> = {
  bun: BUN_PALETTE,
  fox: {
    ...BUN_PALETTE,
    model: 0xd9651e,
    ground: 0xd6c0a3,
    accel: 0xf2995a,
    mag: 0xd6c0a3,
    axes: 0xf7e6cc,
  },
  dog: {
    ...BUN_PALETTE,
    model: 0xd9a24a,
    ground: 0xd6c4a3,
    accel: 0xf2a39a,
    mag: 0xd6c4a3,
    axes: 0xf5e9d3,
  },
};
const MODEL_SCALE = 6.5;
const CANVAS_HEIGHT = 200;
const MAX_RENDER_PIXEL_RATIO = 1.25;
const DEMO_FRAME_INTERVAL = 1000 / 30;

// All demo previews animate from one shared loop at 30 fps, paused while the window is hidden.
const demoTickers = new Set<(now: number) => void>();
let demoFrame = 0;
let lastDemoTick = 0;
function runDemoTickers() {
  demoFrame = requestAnimationFrame(runDemoTickers);
  const now = performance.now();
  if (document.hidden || now - lastDemoTick < DEMO_FRAME_INTERVAL) return;
  lastDemoTick = now;
  demoTickers.forEach((tick) => tick(now));
}
function addDemoTicker(tick: (now: number) => void) {
  demoTickers.add(tick);
  if (!demoFrame) demoFrame = requestAnimationFrame(runDemoTickers);
  return () => {
    demoTickers.delete(tick);
    if (demoTickers.size === 0) {
      cancelAnimationFrame(demoFrame);
      demoFrame = 0;
    }
  };
}

// Each model file is fetched and parsed once; every preview clones its scene graph.
const modelCache = new Map<string, Promise<Group>>();
function loadModel(path: string) {
  let model = modelCache.get(path);
  if (!model) {
    model = new GLTFLoader().loadAsync(path).then((gltf) => gltf.scene);
    model.catch(() => modelCache.delete(path));
    modelCache.set(path, model);
  }
  return model;
}

// Three.js context - isolated from React
type IMUVisualizerContext = {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  trackerGroup: Group;
  accelArrow: ArrowHelper;
  magArrow: ArrowHelper;
  animationId: number | null;
  render: () => void;
  update: (quat: QuatObject, vec: Vector3Object, mag: Vector3Object) => void;
  dispose: () => void;
};

async function initializeIMUVisualizer(
  canvas: HTMLCanvasElement,
  modelPath: string,
  height = CANVAS_HEIGHT,
  palette: IMUPalette,
  performanceMode: boolean
): Promise<IMUVisualizerContext> {
  const scene = new Scene();

  const width = canvas.clientWidth || canvas.parentElement?.clientWidth || 200;

  const camera = new PerspectiveCamera(60, width / height, 0.1, 1000);
  camera.position.set(0, 0, height < 150 ? palette.smallCameraZ : 7);

  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'low-power',
    stencil: false,
  });
  renderer.setPixelRatio(
    Math.min(
      typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      performanceMode ? 1 : MAX_RENDER_PIXEL_RATIO
    )
  );
  renderer.setSize(width, height);

  const ambientLight = new AmbientLight(0xffffff, palette.ambient * Math.PI);
  scene.add(ambientLight);

  // A plain directional light where the old spot light stood, at the strength the spot gave the model.
  const keyLight = new DirectionalLight(0xffffff, 3.3);
  keyLight.position.set(20, 20, 20);
  scene.add(keyLight);

  const trackerGroup = new Group();
  scene.add(trackerGroup);

  const model = (await loadModel(modelPath)).clone(true);
  // Geometry is shared with the cached model and every other preview, so dispose() leaves it alone.
  const sharedGeometry = new Set<unknown>();
  const modelGroup = new Group();
  modelGroup.scale.setScalar(
    height < 150 ? palette.smallModelScale : MODEL_SCALE
  );
  modelGroup.rotation.x = Math.PI / 2;
  modelGroup.add(model);
  // Lambert shading is cheaper than the model's PBR material and looks the same on this matte case.
  model.traverse((node) => {
    if (node instanceof Mesh && !Array.isArray(node.material)) {
      sharedGeometry.add(node.geometry);
      const source = node.material as MeshStandardMaterial;
      node.material = new MeshLambertMaterial({
        color: palette.model ?? source.color,
        side: source.side,
      });
    }
  });
  trackerGroup.add(modelGroup);

  const axesHelper = new AxesHelper(height < 150 ? 3.2 : 10);
  // AxesHelper always builds a single LineBasicMaterial; the check narrows the typed union.
  if (
    palette.axes != null &&
    axesHelper.material instanceof LineBasicMaterial
  ) {
    axesHelper.material.vertexColors = false;
    axesHelper.material.color.setHex(palette.axes);
    axesHelper.material.needsUpdate = true;
  }
  trackerGroup.add(axesHelper);

  const accelArrow = new ArrowHelper(
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 0),
    1,
    palette.accel
  );
  scene.add(accelArrow);

  const magArrow = new ArrowHelper(
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 0),
    1,
    palette.mag
  );
  scene.add(magArrow);

  const groundGeometry = new PlaneGeometry(
    50,
    50,
    palette.gridSegments,
    palette.gridSegments
  );
  const groundMaterial = new MeshBasicMaterial({
    wireframe: true,
    color: palette.ground,
    transparent: true,
    opacity: palette.groundOpacity,
    side: DoubleSide,
  });
  const ground = new Mesh(groundGeometry, groundMaterial);
  ground.position.set(0, height < 150 ? -1.6 : -3, 0);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const renderScene = () => {
    if (renderer && scene && camera) {
      renderer.render(scene, camera);
    }
  };

  // Initial render
  renderScene();

  const update = (quat: QuatObject, vec: Vector3Object, mag: Vector3Object) => {
    trackerGroup.quaternion.set(quat.x, quat.y, quat.z, quat.w);

    const accelVec = Vector3FromVec3fT(vec);
    const accelLength = accelVec.length();
    if (accelLength > 0) {
      accelArrow.setDirection(accelVec.normalize());
      accelArrow.setLength(Math.sqrt(accelLength) * 2);
    }

    const magVec = Vector3FromVec3fT(mag);
    const magLen = magVec.length();
    const magMag = Math.sqrt(magLen / 100);
    if (magLen > 0) {
      if (magArrow.parent === null) scene.add(magArrow);

      const magDir = magVec.clone().normalize();
      magArrow.position.copy(magDir.clone().multiplyScalar(-magMag));
      magArrow.setDirection(magDir);
      magArrow.setLength(2 * magMag);
    } else {
      magArrow.removeFromParent();
    }
    renderScene();
  };

  const dispose = () => {
    trackerGroup.traverse((child) => {
      if (
        'geometry' in child &&
        child.geometry &&
        !sharedGeometry.has(child.geometry)
      )
        (child.geometry as any).dispose();
      if ('material' in child && child.material) {
        const mat = child.material as any;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
    renderer.dispose();
    groundGeometry.dispose();
    groundMaterial.dispose();
    scene.clear();
  };

  return {
    scene,
    camera,
    renderer,
    trackerGroup,
    accelArrow,
    magArrow,
    animationId: null,
    render: renderScene,
    update,
    dispose,
  };
}

export default function IMUVisualizerCanvas({
  quat,
  vec,
  mag,
  model,
  height = CANVAS_HEIGHT,
  className,
  animateDemo = false,
  demoPhase = 0,
}: {
  quat: QuatObject;
  vec: Vector3Object;
  mag: Vector3Object;
  model: string;
  height?: number;
  className?: string;
  animateDemo?: boolean;
  demoPhase?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contextRef = useRef<IMUVisualizerContext | null>(null);
  const isVisibleRef = useRef(true);
  const latestDataRef = useRef({ quat, vec, mag });
  const updateFrameRef = useRef<number | null>(null);
  const lastUpdateTimeRef = useRef(0);
  const smoothedQuatRef = useRef(new Quaternion());
  const targetQuatRef = useRef(new Quaternion());
  const smoothedReadyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);

  const { config } = useConfig();
  const performanceMode = !!config?.performanceMode;
  const palette = PAW_PALETTES[config?.theme ?? ''] ?? DEFAULT_PALETTE;

  latestDataRef.current = { quat, vec, mag };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        isVisibleRef.current = entry.isIntersecting;
      },
      { threshold: 0.01 }
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;

    let mounted = true;

    initializeIMUVisualizer(
      canvasRef.current,
      model,
      height,
      palette,
      performanceMode
    )
      .then((ctx) => {
        if (mounted) {
          contextRef.current = ctx;
          const latest = latestDataRef.current;
          ctx.update(latest.quat, latest.vec, latest.mag);
        } else {
          ctx.dispose();
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err);
        }
      });

    return () => {
      mounted = false;
      contextRef.current?.dispose();
      contextRef.current = null;
    };
  }, [model, height, palette, performanceMode]);

  // Real trackers: ask for a faster data feed while this preview is on screen.
  const setLivePreviewCount = useSetAtom(livePreviewCountAtom);
  useEffect(() => {
    if (animateDemo) return;
    setLivePreviewCount((count) => count + 1);
    return () => setLivePreviewCount((count) => Math.max(0, count - 1));
  }, [animateDemo, setLivePreviewCount]);

  // The feed arrives at 10-30 Hz. Instead of redrawing in steps, ease the
  // displayed rotation towards the newest sample every frame so motion looks
  // continuous. The loop stops once it has caught up, so an idle tracker costs
  // nothing, and it pauses while the canvas is off screen or the window hidden.
  useEffect(() => {
    if (animateDemo) return;

    if (performanceMode) {
      smoothedReadyRef.current = false;
      if (isVisibleRef.current && !document.hidden) {
        contextRef.current?.update(quat, vec, mag);
      }
      return;
    }

    const current = smoothedQuatRef.current;
    const target = targetQuatRef.current;
    const latestQuat = latestDataRef.current.quat;
    target.set(latestQuat.x, latestQuat.y, latestQuat.z, latestQuat.w);
    if (!smoothedReadyRef.current) {
      current.copy(target);
      smoothedReadyRef.current = true;
    }

    const step = () => {
      updateFrameRef.current = null;
      if (
        !isVisibleRef.current ||
        (typeof document !== 'undefined' && document.hidden)
      ) {
        return;
      }

      const now = performance.now();
      const dt = Math.min(now - lastUpdateTimeRef.current, 100);
      lastUpdateTimeRef.current = now;

      // Frame-rate independent easing (about 60 ms time constant).
      const alpha = 1 - Math.exp(-dt / 60);
      current.slerp(target, alpha);
      const settled = current.angleTo(target) < 0.0005;
      if (settled) current.copy(target);

      const latest = latestDataRef.current;
      contextRef.current?.update(
        { x: current.x, y: current.y, z: current.z, w: current.w },
        latest.vec,
        latest.mag
      );

      if (!settled) updateFrameRef.current = requestAnimationFrame(step);
    };

    if (updateFrameRef.current === null) {
      lastUpdateTimeRef.current = performance.now() - 16;
      updateFrameRef.current = requestAnimationFrame(step);
    }
  }, [quat, vec, mag, animateDemo, performanceMode]);

  useEffect(() => {
    return () => {
      if (updateFrameRef.current !== null) {
        cancelAnimationFrame(updateFrameRef.current);
        // Clear the handle as well: the update loop only restarts when it is
        // null, and React's development mode runs this cleanup once right
        // after mounting, which otherwise left the loop stopped for good.
        updateFrameRef.current = null;
      }
    };
  }, [performanceMode, animateDemo]);

  // Realistic IMU simulation: natural human pose shifts, micro-tremors, sensor noise, and linear accel kicks
  useEffect(() => {
    if (!animateDemo || performanceMode) return;

    const euler = new Euler();
    const demoQuat = new Quaternion();
    const accelVec = new Vector3();

    const tick = (now: number) => {
      if (!isVisibleRef.current) return;

      const ctx = contextRef.current;
      if (ctx) {
        const t = now * 0.001;

        // 1. Natural human body motion cadence (multi-frequency harmonic shifts)
        const primaryShift = Math.sin(t * 0.75 + demoPhase) * 0.38;
        const secondaryShift = Math.cos(t * 1.35 + demoPhase * 1.6) * 0.18;
        const bodyYaw =
          Math.sin(t * 0.45 + demoPhase) * 0.55 +
          Math.cos(t * 0.9 + demoPhase * 0.8) * 0.22;

        // 2. Realistic physiological micro-tremor (8-12 Hz muscle tremor characteristic of real IMUs strapped to a limb)
        const tremorFrequency1 =
          Math.sin(now * 0.055 + demoPhase * 3.7) * 0.012;
        const tremorFrequency2 =
          Math.cos(now * 0.072 + demoPhase * 5.1) * 0.008;

        // 3. Real sensor quantization / micro-jitter (white noise flutter typical of BMI160 / ICM-42688 sensors)
        const imuNoisePitch = (Math.random() - 0.5) * 0.006;
        const imuNoiseRoll = (Math.random() - 0.5) * 0.006;
        const imuNoiseYaw = (Math.random() - 0.5) * 0.008;

        // Combine for organic, alive IMU movement
        const pitch = primaryShift + tremorFrequency1 + imuNoisePitch;
        const yaw = bodyYaw + tremorFrequency2 + imuNoiseYaw;
        const roll = secondaryShift + tremorFrequency1 * 0.8 + imuNoiseRoll;

        euler.set(pitch, yaw, roll);
        demoQuat.setFromEuler(euler);
        ctx.trackerGroup.quaternion.copy(demoQuat);

        // 4. Slight physical inertia translation (tracker bouncing subtly on strap/fabric rather than rigid floating)
        const microPosX =
          Math.sin(t * 1.5 + demoPhase) * 0.04 + (Math.random() - 0.5) * 0.005;
        const microPosY =
          Math.cos(t * 1.8 + demoPhase) * 0.05 + (Math.random() - 0.5) * 0.005;
        const microPosZ = Math.sin(t * 1.1 + demoPhase) * 0.03;
        ctx.trackerGroup.position.set(microPosX, microPosY, microPosZ);

        // 5. Dynamic acceleration arrow reacting to directional velocity kicks
        if (ctx.accelArrow) {
          const accelLength =
            1.2 +
            Math.abs(Math.sin(t * 1.5 + demoPhase)) * 1.4 +
            Math.random() * 0.15;
          accelVec
            .set(
              Math.sin(t * 1.5 + demoPhase) * 0.6,
              1.0 + Math.cos(t * 1.8 + demoPhase) * 0.4,
              Math.cos(t * 1.1 + demoPhase) * 0.5
            )
            .normalize();
          ctx.accelArrow.setDirection(accelVec);
          ctx.accelArrow.setLength(accelLength);
        }

        ctx.render();
      }
    };

    const removeTicker = addDemoTicker(tick);
    return () => {
      removeTicker();
      if (contextRef.current?.trackerGroup) {
        contextRef.current.trackerGroup.position.set(0, 0, 0);
      }
    };
  }, [animateDemo, demoPhase, performanceMode]);

  if (error) {
    throw error;
  }

  return (
    <canvas
      ref={canvasRef}
      className={className ?? 'container'}
      style={{
        width: '100%',
        height: height,
        background: 'transparent',
      }}
    />
  );
}
