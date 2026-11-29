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
import { STARTER_SPAWN_X, STARTER_SPAWN_Z } from './shared/constants.ts';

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
    `Engineer-${Math.floor(10 + Math.random() * 89)}`;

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
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151b);
  // Push horizon fog beyond max ultra-telephoto Architect zoom (258m) so playable tiles never dim
  scene.fog = new THREE.Fog(0x11151b, 480, 900);

  // Studio IBL Environment — subtle metallic sheen without washing out 3D cast shadows!
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.25;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    // Fallback gracefully if float/half-float PMREM is unsupported
  }

  // Factorio-Authentic Grazing NW (-X, -Z) Key Sun -> Casts Crisp Long SE (+X, +Z) 3D Shadows Across Dirt & Belts!
  const hemiLight = new THREE.HemisphereLight(0xdce6f2, 0x221a12, 0.46);
  scene.add(hemiLight);

  const sunOffset = new THREE.Vector3(-56, 36, -42);
  const sunLight = new THREE.DirectionalLight(0xfff0d4, 2.45);
  sunLight.position.set(STARTER_SPAWN_X + sunOffset.x, sunOffset.y, STARTER_SPAWN_Z + sunOffset.z);
  sunLight.target.position.set(STARTER_SPAWN_X, 0, STARTER_SPAWN_Z);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.radius = 1.05;
  sunLight.shadow.camera.near = 8;
  sunLight.shadow.camera.far = 210;
  let currentShadowSpan = 26;
  sunLight.shadow.camera.left = -currentShadowSpan;
  sunLight.shadow.camera.right = currentShadowSpan;
  sunLight.shadow.camera.top = currentShadowSpan;
  sunLight.shadow.camera.bottom = -currentShadowSpan;
  sunLight.shadow.bias = -0.00032;
  sunLight.shadow.normalBias = 0.018;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const rimLight = new THREE.DirectionalLight(0x8ab8de, 0.20);
  rimLight.position.set(42, 38, -36);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xffcf96, 0.10);
  fillLight.position.set(28, 26, 44);
  scene.add(fillLight);

  const cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
  cameraRig.focusOn(STARTER_SPAWN_X, 0, STARTER_SPAWN_Z - 2);

  // Subtle calibrated HDR Bloom Composer (only true HDR emissives > 1.24 bloom!)
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  try {
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(dpr);
    composer.setSize(window.innerWidth, window.innerHeight);
    const renderPass = new RenderPass(scene, cameraRig.camera);
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth * dpr, window.innerHeight * dpr),
      0.14,
      0.24,
      1.24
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
      const fx = me ? me.x : STARTER_SPAWN_X;
      const fz = me ? me.z : STARTER_SPAWN_Z;
      const fy = terrainHeightAt(net.state, fx, fz);
      cameraRig.setMode(tools.cameraMode);
      cameraRig.focusOn(fx, fy, fz);
      hud.pushMilestoneToast(
        `Landing Zone [Room ${net.roomCode}] — Deploy Command Hub [1] near the western Iron Seam!`
      );
    },
  });

  // H or Home recenters camera onto your Pioneer (Spacebar is now Jump / Ledge-Drop!)
  window.addEventListener('keydown', (e) => {
    if (!tools.gameStarted || tools.inventoryOpen) return;
    if (
      (e.code === 'KeyH' || e.code === 'Home') &&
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

    factoryMeshes.group.visible = tools.gameStarted;
    ziplineVfx.group.visible = tools.gameStarted;

    if (!tools.gameStarted) {
      // Gentle ±7° isometric sway framing the curved western Ferrium seam cleanly on the open left flank of .start-card!
      const vistaX = STARTER_SPAWN_X - 9.5;
      const vistaZ = STARTER_SPAWN_Z + 2.5;
      const vistaY = terrainHeightAt(net.state, vistaX, vistaZ);
      cameraRig.focusOn(vistaX, vistaY, vistaZ);

      const orbitAngle = Math.sin(elapsedSec * 0.18) * 0.12 - 0.05;
      const orbitRadius = 46;
      const camX = vistaX + Math.sin(orbitAngle) * orbitRadius;
      const camZ = vistaZ + Math.cos(orbitAngle) * orbitRadius;
      const camY = vistaY + 34.5 + Math.sin(elapsedSec * 0.24) * 1.0;

      cameraRig.camera.position.set(camX, camY, camZ);
      cameraRig.camera.up.set(0, 1, 0);
      cameraRig.camera.lookAt(vistaX, vistaY + 0.6, vistaZ - 1.5);
      cameraRig.camera.updateMatrixWorld();
      camFocus = { x: vistaX, z: vistaZ };
    } else {
      if (tools.cameraMode === 'architect' && (panX !== 0 || panZ !== 0)) {
        cameraRig.panArchitect(panX, panZ, dt);
      }

      const me = net.state.players[net.playerId];
      const followX = me ? me.x : STARTER_SPAWN_X;
      const followZ = me ? me.z : STARTER_SPAWN_Z;
      const groundFollowY = terrainHeightAt(net.state, followX, followZ);
      const airLift = me && me.y !== undefined ? Math.max(0, me.y - groundFollowY) * 0.38 : 0;
      const followY = groundFollowY + airLift;

      cameraRig.update(dt, followX, followY, followZ);
      camFocus = cameraRig.getFocus();
    }

    const focusY = terrainHeightAt(net.state, camFocus.x, camFocus.z);

    // FOV-aware 4096x4096 shadow frustum + light-view-space texel snapping for razor-sharp Factorio 3D shadows!
    const camDist = cameraRig.camera.position.distanceTo(focusVec.set(camFocus.x, focusY, camFocus.z));
    const halfVertSpan = camDist * Math.tan(THREE.MathUtils.degToRad(cameraRig.camera.fov * 0.5));
    const desiredSpan = Math.round(THREE.MathUtils.clamp(halfVertSpan * 1.9 + 6, 20, 52));
    if (desiredSpan !== currentShadowSpan) {
      currentShadowSpan = desiredSpan;
      sunLight.shadow.camera.left = -currentShadowSpan;
      sunLight.shadow.camera.right = currentShadowSpan;
      sunLight.shadow.camera.top = currentShadowSpan;
      sunLight.shadow.camera.bottom = -currentShadowSpan;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
    const texelSize = (currentShadowSpan * 2) / 4096;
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
    if (tools.gameStarted) {
      factoryMeshes.update(net.state, tools.selectedBuildingId, elapsedSec, dt, cameraRig.getCurrentPitch());
      const labels = ziplineVfx.update(net.state, net.playerId, elapsedSec, dt, tools.cameraMode);
      hud.update(dt, cameraRig.camera, labels);
    } else {
      hud.update(dt, cameraRig.camera, []);
    }

    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, cameraRig.camera);
    }
  };

  requestAnimationFrame(animate);
}

bootstrap();
