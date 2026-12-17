import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinnedModel } from "three/addons/utils/SkeletonUtils.js";

const ARENA_SIZE = 72;
const ENVIRONMENT_SCALE = 1.6;
const PLAYER_HEIGHT = 1.7;
const PLAYER_RADIUS = 0.65;
const PLAYER_SPAWN = new THREE.Vector3(10, 0, 3);
const ENEMY_COUNT = 5;
const ENEMY_HEIGHT = 1.8;
const ENEMY_RADIUS = 0.55;
const ENEMY_ATTACK_RANGE = 30;
const ENEMY_STOP_DISTANCE = 9;
const ENEMY_RETREAT_DISTANCE = 5;
const ENEMY_FIRE_INTERVAL = 1.8;
const ENEMY_ARROW_SPEED = 18;
const ENEMY_ARROW_DAMAGE = 8;
const ENEMY_ARROW_LIFETIME = 2.5;
const ENEMY_ASSET = "./assets/emey.glb";
const HORROR_ASSET = "./assets/horror.glb";
const ASSET_BASE = "./assets/kenney_blaster-kit_2.1/Models/GLB format/";

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x10131a);
scene.fog = new THREE.Fog(0x10131a, 45, 140);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 180);
camera.position.set(PLAYER_SPAWN.x, PLAYER_HEIGHT, PLAYER_SPAWN.z);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.querySelector("#game").appendChild(renderer.domElement);

const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const arrowRaycaster = new THREE.Raycaster();
const gltfLoader = new GLTFLoader();
let enemyAssetPromise;
let environmentPromise;
let environmentModel;
const keys = new Set();
const enemies = [];
const enemyArrows = [];
const obstacles = [];
const ammoPickups = [];
const weaponRig = new THREE.Group();
const weaponModels = {};
const enemyArrowShaftGeometry = new THREE.CylinderGeometry(0.018, 0.018, 0.7, 6);
const enemyArrowHeadGeometry = new THREE.ConeGeometry(0.075, 0.18, 6);
const enemyArrowFeatherGeometry = new THREE.PlaneGeometry(0.12, 0.18);
const enemyArrowShaftMaterial = new THREE.MeshStandardMaterial({ color: 0x80552f, roughness: 0.8 });
const enemyArrowHeadMaterial = new THREE.MeshStandardMaterial({ color: 0xb9c2c7, metalness: 0.7, roughness: 0.35 });
const enemyArrowFeatherMaterial = new THREE.MeshStandardMaterial({
  color: 0x9b3024,
  side: THREE.DoubleSide,
  roughness: 0.8,
});
const weaponTypes = {
  pistol: { label: "手槍", magazine: 12, damage: 50, cooldown: 0.32 },
  rifle: { label: "步槍", magazine: 30, damage: 25, cooldown: 0.1 },
};

const state = {
  playing: false,
  health: 100,
  weapon: "pistol",
  ammo: weaponTypes.pistol.magazine,
  lastShot: -Infinity,
  yaw: 0,
  pitch: 0,
  loading: false,
};

const ui = {
  message: document.querySelector("#message"),
  startButton: document.querySelector("#start-button"),
  health: document.querySelector("#health"),
  weapon: document.querySelector("#weapon"),
  ammo: document.querySelector("#ammo"),
  enemies: document.querySelector("#enemies"),
  hitMarker: document.querySelector("#hit-marker"),
  damageFlash: document.querySelector("#damage-flash"),
};

function createArena() {
  const hemisphere = new THREE.HemisphereLight(0xd6e0ee, 0x484238, 2.7);
  scene.add(hemisphere);

  const moonlight = new THREE.DirectionalLight(0xe1e5f0, 2.5);
  moonlight.position.set(-12, 24, 10);
  moonlight.castShadow = true;
  scene.add(moonlight);

  environmentPromise = loadHorrorScene();
  environmentPromise.catch((error) => {
    console.error(`無法載入場景模型 ${HORROR_ASSET}`, error);
  });

  addAmmoPickup(-10, 0.75, 3);
  addAmmoPickup(10, 0.75, -8);
  loadWeaponModels();
}

async function loadGlb(name) {
  const gltf = await gltfLoader.loadAsync(`${ASSET_BASE}${name}`);
  const model = gltf.scene;
  model.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  return model;
}

async function loadHorrorScene() {
  const gltf = await gltfLoader.loadAsync(HORROR_ASSET);
  const environment = gltf.scene;
  environment.scale.setScalar(ENVIRONMENT_SCALE);
  scene.add(environment);
  environment.updateMatrixWorld(true);
  environment.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  environmentModel = environment;

  environment.traverse((object) => {
    if (object.name.startsWith("Arbol") && object.children.length > 0) {
      const trunkBounds = new THREE.Box3().setFromObject(object.children[0]);
      const trunkSize = trunkBounds.getSize(new THREE.Vector3());
      const center = trunkBounds.getCenter(new THREE.Vector3());
      obstacles.push({
        x: center.x,
        z: center.z,
        radius: THREE.MathUtils.clamp(Math.max(trunkSize.x, trunkSize.z) * 0.16, 0.55, 1.2),
      });
    }
  });

  const cabin = environment.getObjectByName("Cabin8_5");
  if (cabin) {
    const bounds = new THREE.Box3().setFromObject(cabin);
    obstacles.push({
      minX: bounds.min.x,
      maxX: bounds.max.x,
      minZ: bounds.min.z,
      maxZ: bounds.max.z,
    });
  }
}

function isPositionBlocked(x, z, radius) {
  for (const obstacle of obstacles) {
    if (obstacle.radius !== undefined) {
      const dx = x - obstacle.x;
      const dz = z - obstacle.z;
      const combinedRadius = radius + obstacle.radius;
      if (dx * dx + dz * dz < combinedRadius * combinedRadius) {
        return true;
      }
    } else if (
      x + radius > obstacle.minX &&
      x - radius < obstacle.maxX &&
      z + radius > obstacle.minZ &&
      z - radius < obstacle.maxZ
    ) {
      return true;
    }
  }
  return false;
}

async function loadWeaponModels() {
  weaponRig.position.set(0.38, -0.35, -0.72);
  camera.add(weaponRig);
  scene.add(camera);

  const [pistol, rifle] = await Promise.all([
    loadGlb("blaster-a.glb"),
    loadGlb("blaster-r.glb"),
  ]);
  pistol.scale.setScalar(0.75);
  pistol.rotation.set(0, Math.PI, 0);
  rifle.scale.setScalar(0.75);
  rifle.rotation.set(0, Math.PI, 0);
  weaponModels.pistol = pistol;
  weaponModels.rifle = rifle;
  setWeapon("pistol");
}

async function addAmmoPickup(x, y, z) {
  const pickup = new THREE.Group();
  const model = await loadGlb("clip-large.glb");
  model.scale.setScalar(1.25);
  pickup.add(model);
  pickup.position.set(x, y, z);
  pickup.userData = { baseY: y, active: true };
  scene.add(pickup);
  ammoPickups.push(pickup);
}

function createEnemy(index, template, animations) {
  const enemy = new THREE.Group();
  const model = cloneSkinnedModel(template);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = ENEMY_HEIGHT / Math.max(size.y, 0.001);
  const center = bounds.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(scale);
  model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
  model.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      object.userData.enemyRoot = enemy;
    }
  });
  enemy.add(model);
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, ENEMY_HEIGHT, 0.9),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, colorWrite: false, depthWrite: false }),
  );
  hitbox.position.y = ENEMY_HEIGHT / 2;
  hitbox.userData.enemyRoot = enemy;
  enemy.add(hitbox);

  const angle = (index / ENEMY_COUNT) * Math.PI * 2;
  const spawnPosition = new THREE.Vector3(
    camera.position.x + Math.cos(angle) * 24,
    0,
    camera.position.z + Math.sin(angle) * 24,
  );
  if (isPositionBlocked(spawnPosition.x, spawnPosition.z, ENEMY_RADIUS)) {
    let foundOpenPosition = false;
    for (let distance = 0.75; distance <= 6 && !foundOpenPosition; distance += 0.75) {
      for (let direction = 0; direction < 16; direction += 1) {
        const offsetAngle = (direction / 16) * Math.PI * 2;
        const candidateX = spawnPosition.x + Math.cos(offsetAngle) * distance;
        const candidateZ = spawnPosition.z + Math.sin(offsetAngle) * distance;
        if (!isPositionBlocked(candidateX, candidateZ, ENEMY_RADIUS)) {
          spawnPosition.set(candidateX, 0, candidateZ);
          foundOpenPosition = true;
          break;
        }
      }
    }
    if (!foundOpenPosition) {
      throw new Error("找不到不與樹木或房屋重疊的敵人出生點。");
    }
  }
  enemy.position.copy(spawnPosition);
  const mixer = new THREE.AnimationMixer(model);
  const walkAction = mixer.clipAction(animations.walk);
  const attackAction = mixer.clipAction(animations.attack);
  walkAction.play();
  enemy.userData = {
    health: 100,
    speed: 0.8 + index * 0.08,
    model,
    groundingTimer: 0,
    fireTimer: 0.4 + index * 0.3,
    mixer,
    walkAction,
    attackAction,
    activeAction: walkAction,
  };
  scene.add(enemy);
  enemies.push(enemy);
}

function updateHud() {
  const weapon = weaponTypes[state.weapon];
  ui.health.textContent = Math.max(0, Math.ceil(state.health));
  ui.weapon.textContent = weapon.label;
  ui.ammo.textContent = `${state.ammo} / ${weapon.magazine}`;
  ui.enemies.textContent = enemies.length;
}

function setWeapon(name) {
  state.weapon = name;
  state.ammo = weaponTypes[name].magazine;
  weaponRig.clear();
  if (weaponModels[name]) {
    weaponRig.add(weaponModels[name]);
  }
  updateHud();
}

function requestGamePointerLock() {
  const request = renderer.domElement.requestPointerLock();
  if (request && typeof request.catch === "function") {
    request.catch((error) => console.error("無法啟用滑鼠鎖定", error));
  }
}

function shoot() {
  if (!state.playing || document.pointerLockElement !== renderer.domElement) {
    return;
  }

  const weapon = weaponTypes[state.weapon];
  const now = clock.getElapsedTime();
  if (now - state.lastShot < weapon.cooldown) {
    return;
  }
  if (state.ammo === 0) {
    reload();
    return;
  }

  state.lastShot = now;
  state.ammo -= 1;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const hits = raycaster.intersectObjects([environmentModel, ...enemies], true);
  if (hits.length > 0) {
    const enemy = hits[0].object.userData.enemyRoot;
    if (enemy) {
      enemy.userData.health -= weapon.damage;
      showHitMarker();
      if (enemy.userData.health <= 0) {
        scene.remove(enemy);
        enemies.splice(enemies.indexOf(enemy), 1);
        if (enemies.length === 0) {
          endGame("MISSION COMPLETE", "所有敵人已被擊倒。");
        }
      }
    }
  }
  updateHud();
}

function reload() {
  state.ammo = weaponTypes[state.weapon].magazine;
  updateHud();
}

function showHitMarker() {
  ui.hitMarker.classList.remove("visible");
  void ui.hitMarker.offsetWidth;
  ui.hitMarker.classList.add("visible");
}

function damagePlayer(amount) {
  state.health -= amount;
  ui.damageFlash.classList.remove("visible");
  void ui.damageFlash.offsetWidth;
  ui.damageFlash.classList.add("visible");
  updateHud();
  if (state.health <= 0) {
    endGame("MISSION FAILED", "你已被敵人擊倒。");
  }
}

function updatePlayer(delta) {
  const direction = new THREE.Vector3(
    Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
    0,
    Number(keys.has("KeyS")) - Number(keys.has("KeyW")),
  );
  if (direction.lengthSq() === 0) {
    return;
  }

  direction.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), state.yaw);
  const movement = direction.multiplyScalar(delta * 8);

  const nextX = THREE.MathUtils.clamp(
    camera.position.x + movement.x,
    -ARENA_SIZE / 2 + 1.5,
    ARENA_SIZE / 2 - 1.5,
  );
  if (!isPositionBlocked(nextX, camera.position.z, PLAYER_RADIUS)) {
    camera.position.x = nextX;
  }

  const nextZ = THREE.MathUtils.clamp(
    camera.position.z + movement.z,
    -ARENA_SIZE / 2 + 1.5,
    ARENA_SIZE / 2 - 1.5,
  );
  if (!isPositionBlocked(camera.position.x, nextZ, PLAYER_RADIUS)) {
    camera.position.z = nextZ;
  }
  camera.position.y = PLAYER_HEIGHT;

  for (const pickup of ammoPickups) {
    if (!pickup.userData.active) {
      continue;
    }
    const distance = pickup.position.distanceTo(camera.position);
    if (distance < 1.8) {
      pickup.userData.active = false;
      pickup.visible = false;
      state.ammo = weaponTypes[state.weapon].magazine;
      updateHud();
    }
  }
}

function updateAmmoPickups(time) {
  for (const pickup of ammoPickups) {
    if (!pickup.userData.active) {
      continue;
    }
    pickup.position.y = pickup.userData.baseY + Math.sin(time * 2.4) * 0.12;
    pickup.rotation.y = time * 0.8;
  }
}

function fireEnemyArrow(enemy) {
  const origin = enemy.position.clone();
  origin.y += ENEMY_HEIGHT * 0.7;
  const target = camera.position.clone();
  target.y -= 0.25;
  const direction = target.sub(origin).normalize();
  origin.addScaledVector(direction, 0.25);

  const arrow = new THREE.Group();
  const shaft = new THREE.Mesh(enemyArrowShaftGeometry, enemyArrowShaftMaterial);
  const head = new THREE.Mesh(enemyArrowHeadGeometry, enemyArrowHeadMaterial);
  head.position.y = 0.42;
  arrow.add(shaft, head);
  for (let index = 0; index < 3; index += 1) {
    const feather = new THREE.Mesh(enemyArrowFeatherGeometry, enemyArrowFeatherMaterial);
    feather.position.y = -0.25;
    feather.rotation.y = (index * Math.PI * 2) / 3;
    arrow.add(feather);
  }
  arrow.position.copy(origin);
  arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  arrow.userData = { direction, age: 0 };
  scene.add(arrow);
  enemyArrows.push(arrow);
}

function clearEnemyArrows() {
  for (const arrow of enemyArrows) {
    scene.remove(arrow);
  }
  enemyArrows.length = 0;
}

function updateEnemyArrows(delta) {
  for (let index = enemyArrows.length - 1; index >= 0; index -= 1) {
    const arrow = enemyArrows[index];
    const previousPosition = arrow.position.clone();
    const stepDistance = ENEMY_ARROW_SPEED * delta;
    const nextPosition = previousPosition.clone().addScaledVector(arrow.userData.direction, stepDistance);

    const closestPoint = new THREE.Line3(previousPosition, nextPosition).closestPointToPoint(
      camera.position,
      true,
      new THREE.Vector3(),
    );
    arrowRaycaster.set(previousPosition, arrow.userData.direction);
    arrowRaycaster.far = stepDistance;
    const environmentHits = arrowRaycaster.intersectObject(environmentModel, true);
    const playerDistance = previousPosition.distanceTo(closestPoint);
    if (environmentHits.length > 0 && environmentHits[0].distance < playerDistance) {
      scene.remove(arrow);
      enemyArrows.splice(index, 1);
      continue;
    }

    if (closestPoint.distanceTo(camera.position) < 0.65) {
      scene.remove(arrow);
      enemyArrows.splice(index, 1);
      damagePlayer(ENEMY_ARROW_DAMAGE);
      if (!state.playing) {
        return;
      }
    } else {
      arrow.position.copy(nextPosition);
      arrow.userData.age += delta;
    }
    if (enemyArrows[index] === arrow && arrow.userData.age > ENEMY_ARROW_LIFETIME) {
      scene.remove(arrow);
      enemyArrows.splice(index, 1);
    }
  }
}

function updateEnemies(delta) {
  for (const enemy of enemies) {
    const toPlayer = camera.position.clone().sub(enemy.position);
    toPlayer.y = 0;
    const distance = toPlayer.length();
    const inAttackRange = distance <= ENEMY_ATTACK_RANGE;
    const nextAction = inAttackRange ? enemy.userData.attackAction : enemy.userData.walkAction;
    if (nextAction !== enemy.userData.activeAction) {
      enemy.userData.activeAction.fadeOut(0.15);
      nextAction.reset().fadeIn(0.15).play();
      enemy.userData.activeAction = nextAction;
    }
    enemy.userData.mixer.update(delta);
    enemy.userData.groundingTimer += delta;
    if (enemy.userData.groundingTimer >= 0.1) {
      enemy.userData.groundingTimer = 0;
      enemy.updateMatrixWorld(true);
      enemy.userData.model.traverse((object) => {
        if (object.isSkinnedMesh) {
          object.skeleton.update();
        }
      });
      const bounds = new THREE.Box3().setFromObject(enemy.userData.model, true);
      const groundOffset = bounds.min.y - enemy.position.y;
      if (Number.isFinite(groundOffset)) {
        enemy.userData.model.position.y -= groundOffset;
      }
    }

    let movementDirection = null;
    if (distance > ENEMY_STOP_DISTANCE) {
      movementDirection = toPlayer.clone().normalize();
    } else if (distance < ENEMY_RETREAT_DISTANCE) {
      movementDirection = toPlayer.clone().normalize().negate();
    }
    if (movementDirection) {
      const movement = movementDirection.multiplyScalar(delta * enemy.userData.speed);
      const nextX = THREE.MathUtils.clamp(
        enemy.position.x + movement.x,
        -ARENA_SIZE / 2 + 1.5,
        ARENA_SIZE / 2 - 1.5,
      );
      if (!isPositionBlocked(nextX, enemy.position.z, ENEMY_RADIUS)) {
        enemy.position.x = nextX;
      }
      const nextZ = THREE.MathUtils.clamp(
        enemy.position.z + movement.z,
        -ARENA_SIZE / 2 + 1.5,
        ARENA_SIZE / 2 - 1.5,
      );
      if (!isPositionBlocked(enemy.position.x, nextZ, ENEMY_RADIUS)) {
        enemy.position.z = nextZ;
      }
    }
    if (inAttackRange) {
      enemy.userData.fireTimer -= delta;
      if (enemy.userData.fireTimer <= 0) {
        fireEnemyArrow(enemy);
        enemy.userData.fireTimer = ENEMY_FIRE_INTERVAL;
      }
    }
    enemy.lookAt(camera.position.x, 1.2, camera.position.z);
  }
}

function endGame(title, description) {
  state.playing = false;
  clearEnemyArrows();
  document.exitPointerLock();
  ui.message.querySelector("h1").textContent = title;
  ui.message.querySelector("p").textContent = description;
  ui.startButton.textContent = "重新開始";
  ui.message.classList.remove("hidden");
}

async function startGame() {
  if (state.loading) {
    return;
  }

  state.loading = true;
  ui.startButton.disabled = true;
  ui.startButton.textContent = "載入場景與敵人中…";
  let loadingAsset = HORROR_ASSET;
  try {
    requestGamePointerLock();
    if (!environmentPromise) {
      environmentPromise = loadHorrorScene();
    }
    await environmentPromise;

    loadingAsset = ENEMY_ASSET;
    if (!enemyAssetPromise) {
      enemyAssetPromise = gltfLoader.loadAsync(ENEMY_ASSET).catch((error) => {
        enemyAssetPromise = null;
        throw error;
      });
    }
    const gltf = await enemyAssetPromise;
    const animations = Object.fromEntries(gltf.animations.map((clip) => [clip.name, clip]));
    if (!animations.walk || !animations.attack) {
      throw new Error("emey.glb 必須包含 walk 與 attack 動畫。");
    }

    for (const enemy of enemies) {
      scene.remove(enemy);
    }
    enemies.length = 0;
    clearEnemyArrows();
    camera.position.set(PLAYER_SPAWN.x, PLAYER_HEIGHT, PLAYER_SPAWN.z);
    camera.rotation.set(0, 0, 0);
    for (let index = 0; index < ENEMY_COUNT; index += 1) {
      createEnemy(index, gltf.scene, animations);
    }
    for (const pickup of ammoPickups) {
      pickup.userData.active = true;
      pickup.visible = true;
    }
    state.playing = true;
    state.health = 100;
    state.yaw = 0;
    state.pitch = 0;
    state.lastShot = -Infinity;
    setWeapon("pistol");
    updateHud();
    ui.message.classList.add("hidden");
  } catch (error) {
    console.error(`無法載入模型 ${loadingAsset}`, error);
    document.exitPointerLock();
    if (loadingAsset === HORROR_ASSET) {
      environmentPromise = null;
      ui.message.querySelector("h1").textContent = "場景載入失敗";
      ui.message.querySelector("p").textContent = "請確認 assets/horror.glb 存在且為有效的 GLB 場景。";
    } else {
      ui.message.querySelector("h1").textContent = "敵人載入失敗";
      ui.message.querySelector("p").textContent = "請確認 assets/emey.glb 存在且包含 walk、attack 動畫。";
    }
    ui.message.classList.remove("hidden");
    ui.startButton.textContent = "重試";
  } finally {
    state.loading = false;
    ui.startButton.disabled = false;
  }
}

function handleMouseMove(event) {
  if (!state.playing || document.pointerLockElement !== renderer.domElement) {
    return;
  }
  state.yaw -= event.movementX * 0.002;
  state.pitch -= event.movementY * 0.002;
  state.pitch = THREE.MathUtils.clamp(state.pitch, -Math.PI / 2.1, Math.PI / 2.1);
  camera.rotation.set(state.pitch, state.yaw, 0, "YXZ");
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;
  if (state.playing) {
    updatePlayer(delta);
    updateEnemies(delta);
    updateEnemyArrows(delta);
  }
  updateAmmoPickups(time);
  renderer.render(scene, camera);
}

createArena();
updateHud();
ui.startButton.addEventListener("click", startGame);
renderer.domElement.addEventListener("click", () => {
  if (state.playing) {
    requestGamePointerLock();
  }
});
document.addEventListener("mousemove", handleMouseMove);
document.addEventListener("mousedown", (event) => {
  if (event.button === 0) {
    shoot();
  }
});
document.addEventListener("keydown", (event) => {
  keys.add(event.code);
  if (event.code === "Digit1") {
    setWeapon("pistol");
  }
  if (event.code === "Digit2") {
    setWeapon("rifle");
  }
  if (event.code === "KeyR") {
    reload();
  }
});
document.addEventListener("keyup", (event) => keys.delete(event.code));
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

animate();
