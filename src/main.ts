import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { sfx } from './client/audioSynth.ts';
import { BuildController } from './client/buildController.ts';
import { CameraRig } from './client/cameraRig.ts';
import { createInitialToolState, terrainHeightAt } from './client/clientTypes.ts';
import { FactoryMeshes } from './client/factoryMeshes.ts';
import { NetClient } from './client/netClient.ts';
import { HudController } from './client/ui/hud.ts';
import { TacticalMinimap } from './client/ui/minimap.ts';
import { StartScreenController } from './client/ui/startScreen.ts';
import { bakeInventoryThumbnails } from './client/ui/texturedThumbnails.ts';
import { WorldRenderer } from './client/worldRenderer.ts';
import { ZiplineAndCombatVfx } from './client/ziplineVfx.ts';

function resolveRoomAndPlayer(): { roomCode: string; playerName: string } {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = (params.get('room') ?? 'ALPHA')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  const roomCode = rawRoom.length >= 2 ? rawRoom : 'ALPHA';

  if (!params.get('room')) {
    try {
      params.set('room', roomCode);
      const nextUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history restrictions in sandboxed preview iframes
    }
  }

  let savedName: string | null = null;
  try {
    savedName = window.localStorage.getItem('anchorworks_name');
  } catch {
    // Ignore storage restrictions in cross-origin preview iframes
  }

  const paramName = params.get('name')?.trim().slice(0, 16);
  const playerName =
    paramName ||
    savedName ||
    `Pioneer-${Math.floor(10 + Math.random() * 89)}`;

  try {
    window.localStorage.setItem('anchorworks_name', playerName);
  } catch {
    // Ignore storage restrictions in cross-origin preview iframes
  }

  return { roomCode, playerName };
}

function createSafeRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const isCapture = new URLSearchParams(window.location.search).has('capture');
  try {
    return new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: isCapture,
    });
  } catch {
    return new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: isCapture });
  }
}

function bootstrap(): void {
  const canvas = document.getElementById('viewport-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Missing #viewport-canvas');

  const { roomCode, playerName } = resolveRoomAndPlayer();
  const net = new NetClient(roomCode, playerName);
  const tools = createInitialToolState();

  // Three.js Renderer, Shadows & PBR Environment
  const renderer = createSafeRenderer(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1018);
  // Push horizon fog beyond max Architect zoom (85m) so playable tiles never dim when zoomed out
  scene.fog = new THREE.Fog(0x0b1018, 114, 235);

  // Studio IBL Environment so anodized slate & brushed steel reflect crisp highlights
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.56;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    // Fallback gracefully if float/half-float PMREM is unsupported
  }

  // Industrial Sci-Fi Three-Point + Camera-Tracking Shadow Lighting
  const hemiLight = new THREE.HemisphereLight(0xd4e6ff, 0x33281e, 0.94);
  scene.add(hemiLight);

  const sunOffset = new THREE.Vector3(34, 58, 30);
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.78);
  sunLight.position.set(48 + sunOffset.x, sunOffset.y, 68 + sunOffset.z);
  sunLight.target.position.set(48, 0, 68);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.radius = 2.0;
  sunLight.shadow.camera.near = 8;
  sunLight.shadow.camera.far = 165;
  let currentShadowSpan = 30;
  sunLight.shadow.camera.left = -currentShadowSpan;
  sunLight.shadow.camera.right = currentShadowSpan;
  sunLight.shadow.camera.top = currentShadowSpan;
  sunLight.shadow.camera.bottom = -currentShadowSpan;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.028;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const rimLight = new THREE.DirectionalLight(0x5cc8ff, 0.58);
  rimLight.position.set(-40, 44, -38);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xffcf96, 0.34);
  fillLight.position.set(-24, 28, 42);
  scene.add(fillLight);

  const cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
  cameraRig.focusOn(48, 0, 68);

  // Subtle calibrated HDR Bloom Composer (only true HDR emissives > 1.22 bloom!)
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  try {
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(dpr);
    composer.setSize(window.innerWidth, window.innerHeight);
    const renderPass = new RenderPass(scene, cameraRig.camera);
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth * dpr, window.innerHeight * dpr),
      0.16,
      0.26,
      1.22
    );
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
  } catch {
    composer = null;
  }

  const worldRenderer = new WorldRenderer();
  worldRenderer.buildStaticTerrain(net.state);
  scene.add(worldRenderer.group);

  const factoryMeshes = new FactoryMeshes();
  scene.add(factoryMeshes.group);

  const ziplineVfx = new ZiplineAndCombatVfx();
  scene.add(ziplineVfx.group);

  const toggleCameraMode = (): void => {
    tools.cameraMode = tools.cameraMode === 'pioneer' ? 'architect' : 'pioneer';
    cameraRig.setMode(tools.cameraMode);
  };

  const hud = new HudController(net, tools, toggleCameraMode);

  const minimap = new TacticalMinimap((wx, wz) => {
    if (!tools.gameStarted) return;
    tools.cameraMode = 'architect';
    cameraRig.setMode('architect');
    cameraRig.focusOn(wx, terrainHeightAt(net.state, wx, wz), wz);
  });

  const startScreen = new StartScreenController({
    net,
    tools,
    initialRoomCode: roomCode,
    initialPlayerName: playerName,
    bakeThumbnails: () => bakeInventoryThumbnails(renderer),
    onGameStarted: () => {
      const me = net.state.players[net.playerId];
      const fx = me ? me.x : 48;
      const fz = me ? me.z : 71.5;
      const fy = terrainHeightAt(net.state, fx, fz);
      cameraRig.setMode(tools.cameraMode);
      cameraRig.focusOn(fx, fy, fz);
      hud.pushMilestoneToast(
        `Sector 01 Online [Room ${net.roomCode}] — Place Anchor Core [1] on flat ground!`
      );
    },
  });

  window.addEventListener('keydown', (e) => {
    if (!tools.gameStarted || tools.inventoryOpen) return;
    if (
      e.code === 'Space' &&
      !(
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      )
    ) {
      e.preventDefault();
      const me = net.state.players[net.playerId];
      if (me) {
        tools.cameraMode = 'pioneer';
        cameraRig.setMode('pioneer');
        cameraRig.focusOn(me.x, terrainHeightAt(net.state, me.x, me.z), me.z);
      }
    }
  });

  const buildController = new BuildController(
    canvas,
    net,
    cameraRig,
    tools,
    (msg) => hud.pushMilestoneToast(msg)
  );

  // Wire Simulation Events -> 3D VFX + WebAudio + Milestone Toasts
  let lastWeldSfxAt = 0;
  let lastLaserSfxAt = 0;
  net.onSimEvents((events) => {
    ziplineVfx.pushSimEvents(events, net.state);
    if (!tools.gameStarted) return;

    const now = performance.now();
    for (const ev of events) {
      if (ev.kind === 'milestone') {
        sfx.playMilestone();
        if (ev.text) hud.pushMilestoneToast(ev.text);
      } else if (ev.kind === 'wave_start') {
        sfx.playWaveAlert();
        if (ev.text) hud.pushMilestoneToast(ev.text);
      } else if (ev.kind === 'weld' && now - lastWeldSfxAt > 90) {
        lastWeldSfxAt = now;
        sfx.playWeldComplete();
      } else if ((ev.kind === 'laser' || ev.kind === 'turret_bolt') && now - lastLaserSfxAt > 110) {
        lastLaserSfxAt = now;
        sfx.playLaser();
      }
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(nextDpr);
    renderer.setSize(w, h);
    cameraRig.resize(w / h);
    if (composer) {
      composer.setPixelRatio(nextDpr);
      composer.setSize(w, h);
    }
    if (bloomPass) {
      bloomPass.resolution.set(w * nextDpr, h * nextDpr);
    }
  });

  // Expose debug handle for automated visual vetting & playtesting
  (window as unknown as Record<string, unknown>).__ANCHORWORKS__ = {
    net,
    tools,
    cameraRig,
    scene,
    renderer,
    factoryMeshes,
    worldRenderer,
    ziplineVfx,
    startScreen,
    hud,
  };

  const lightRight = new THREE.Vector3();
  const lightUp = new THREE.Vector3();
  const lightFwd = sunOffset.clone().normalize().negate();
  lightRight.crossVectors(lightFwd, new THREE.Vector3(0, 1, 0)).normalize();
  lightUp.crossVectors(lightRight, lightFwd).normalize();
  const focusVec = new THREE.Vector3();

  let prevTime = performance.now();
  const animate = (now: number): void => {
    requestAnimationFrame(animate);
    if ((window as unknown as Record<string, boolean>).__PAUSE_RAF__) {
      prevTime = now;
      return;
    }
    const dt = Math.min(0.1, Math.max(0.001, (now - prevTime) / 1000));
    prevTime = now;
    const elapsedSec = now * 0.001;

    const { panX, panZ } = buildController.updateFrame(dt);
    let camFocus: { x: number; z: number };

    if (!tools.gameStarted) {
      // Gently orbit around Safe Basin vista (48, 0, 68) at a scenic angle behind Start Screen
      const vistaX = 48;
      const vistaZ = 68;
      const vistaY = terrainHeightAt(net.state, vistaX, vistaZ);
      cameraRig.focusOn(vistaX, vistaY, vistaZ);

      const orbitAngle = elapsedSec * 0.11 + 0.42;
      const orbitRadius = 31;
      const camX = vistaX + Math.sin(orbitAngle) * orbitRadius;
      const camZ = vistaZ + Math.cos(orbitAngle) * orbitRadius;
      const camY = vistaY + 20.5 + Math.sin(elapsedSec * 0.24) * 1.1;

      cameraRig.camera.position.set(camX, camY, camZ);
      cameraRig.camera.up.set(0, 1, 0);
      cameraRig.camera.lookAt(vistaX, vistaY + 1.2, vistaZ - 2.5);
      cameraRig.camera.updateMatrixWorld();
      camFocus = { x: vistaX, z: vistaZ };
    } else {
      if (tools.cameraMode === 'architect' && (panX !== 0 || panZ !== 0)) {
        cameraRig.panArchitect(panX, panZ, dt);
      }

      const me = net.state.players[net.playerId];
      const followX = me ? me.x : 48;
      const followZ = me ? me.z : 71.5;
      const followY = terrainHeightAt(net.state, followX, followZ);

      cameraRig.update(dt, followX, followY, followZ);
      camFocus = cameraRig.getFocus();
    }

    const focusY = terrainHeightAt(net.state, camFocus.x, camFocus.z);

    // Zoom-adaptive shadow frustum + light-view-space texel snapping for razor-sharp, swim-free shadows
    const camDist = cameraRig.camera.position.distanceTo(focusVec.set(camFocus.x, focusY, camFocus.z));
    const desiredSpan = Math.round(THREE.MathUtils.clamp(camDist * 0.72 + 12, 26, 56));
    if (desiredSpan !== currentShadowSpan) {
      currentShadowSpan = desiredSpan;
      sunLight.shadow.camera.left = -currentShadowSpan;
      sunLight.shadow.camera.right = currentShadowSpan;
      sunLight.shadow.camera.top = currentShadowSpan;
      sunLight.shadow.camera.bottom = -currentShadowSpan;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
    const texelSize = (currentShadowSpan * 2) / 2048;
    const u = Math.round(focusVec.dot(lightRight) / texelSize) * texelSize;
    const v = Math.round(focusVec.dot(lightUp) / texelSize) * texelSize;
    const wProj = focusVec.dot(lightFwd);
    focusVec
      .set(0, 0, 0)
      .addScaledVector(lightRight, u)
      .addScaledVector(lightUp, v)
      .addScaledVector(lightFwd, wProj);
    sunLight.position.copy(focusVec).add(sunOffset);
    sunLight.target.position.copy(focusVec);
    sunLight.target.updateMatrixWorld();

    minimap.update(dt, net.state, camFocus.x, camFocus.z);

    worldRenderer.updateDynamicOverlays(net.state, tools, elapsedSec);
    factoryMeshes.update(net.state, tools.selectedBuildingId, elapsedSec, dt);
    const labels = ziplineVfx.update(net.state, net.playerId, elapsedSec, dt);
    hud.update(dt, cameraRig.camera, labels);

    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, cameraRig.camera);
    }
  };

  requestAnimationFrame(animate);
}

bootstrap();
