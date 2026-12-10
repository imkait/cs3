import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinnedModel } from "three/addons/utils/SkeletonUtils.js";

const ARENA_SIZE = 72;
const PLAYER_HEIGHT = 1.7;
const ENEMY_COUNT = 5;
const ENEMY_HEIGHT = 2.4;
const ENEMY_ATTACK_RANGE = 30;
const ENEMY_STOP_DISTANCE = 9;
const ENEMY_RETREAT_DISTANCE = 5;
const ENEMY_FIRE_INTERVAL = 1.8;
const ENEMY_ARROW_SPEED = 18;
const ENEMY_ARROW_DAMAGE = 8;
const ENEMY_ARROW_LIFETIME = 2.5;
const ENEMY_ASSET = "./assets/emey.glb";
const ASSET_BASE = "./assets/kenney_blaster-kit_2.1/Models/GLB format/";
const ROADS_ASSET_BASE = "./assets/kenney_city-kit-roads/Models/GLB format/";
const SUBURBAN_ASSET_BASE = "./assets/kenney_city-kit-suburban_20/Models/GLB format/";
const CAR_ASSET_BASE = "./assets/kenney_car-kit/Models/GLB format/";

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87939a);
scene.fog = new THREE.Fog(0x87939a, 25, 70);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, PLAYER_HEIGHT, 12);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.querySelector("#game").appendChild(renderer.domElement);

const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const gltfLoader = new GLTFLoader();
let enemyAssetPromise;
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
  const hemisphere = new THREE.HemisphereLight(0xdce9ed, 0x394047, 2.2);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight(0xffe6c2, 2.5);
  sun.position.set(-12, 24, 10);
  sun.castShadow = true;
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE),
    new THREE.MeshStandardMaterial({ color: 0x7a7a70, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  addWall(0, 2, -ARENA_SIZE / 2, ARENA_SIZE, 4, 1);
  addWall(0, 2, ARENA_SIZE / 2, ARENA_SIZE, 4, 1);
  addWall(-ARENA_SIZE / 2, 2, 0, 1, 4, ARENA_SIZE);
  addWall(ARENA_SIZE / 2, 2, 0, 1, 4, ARENA_SIZE);

  buildCity();

  addAmmoPickup(-10, 0.75, 3);
  addAmmoPickup(10, 0.75, -8);
  loadWeaponModels();
}

function addWall(x, y, z, width, height, depth) {
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({ color: 0x424b4d, roughness: 0.8 }),
  );
  wall.position.set(x, y, z);
  wall.castShadow = true;
  wall.receiveShadow = true;
  scene.add(wall);
  obstacles.push(wall);
}

function addObstacle(x, y, z, width, height, depth) {
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitbox.position.set(x, y, z);
  obstacles.push(hitbox);

  const crateNames = ["crate-medium.glb", "crate-wide.glb", "crate-small.glb"];
  const crateName = crateNames[obstacles.length % crateNames.length];
  gltfLoader.load(`${ASSET_BASE}${crateName}`, (gltf) => {
    const crate = gltf.scene;
    crate.position.set(x, 0, z);
    crate.scale.set(width / 2, height / 1.8, depth / 2);
    crate.traverse((object) => {
      if (object.isMesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    scene.add(crate);
  });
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

async function loadCityGlb(base, name) {
  const gltf = await gltfLoader.loadAsync(`${base}${name}`);
  const model = gltf.scene;
  model.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  return model;
}

function fitCityModel(model, targetWidth, targetHeight, targetDepth) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const scale = Math.min(
    targetWidth / Math.max(size.x, 0.001),
    targetHeight / Math.max(size.y, 0.001),
    targetDepth / Math.max(size.z, 0.001),
  );
  model.scale.multiplyScalar(scale);
  model.updateMatrixWorld(true);
  const fittedBox = new THREE.Box3().setFromObject(model);
  const fittedCenter = fittedBox.getCenter(new THREE.Vector3());
  model.position.x -= fittedCenter.x;
  model.position.z -= fittedCenter.z;
  model.position.y -= fittedBox.min.y;
  return model;
}

async function addCityRoad(x, z, name = "road-straight.glb", rotation = 0) {
  const model = await loadCityGlb(ROADS_ASSET_BASE, name);
  fitCityModel(model, 6, 0.35, 6);
  model.position.set(x, 0.015, z);
  model.rotation.y = rotation;
  scene.add(model);
}

async function addCityBuilding(x, z, name, width, depth, rotation = 0) {
  const model = await loadCityGlb(SUBURBAN_ASSET_BASE, name);
  fitCityModel(model, width * 1.35, 10.5, depth * 1.35);
  model.position.set(x, 0, z);
  model.rotation.y = rotation;
  scene.add(model);

  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(width * 1.35, 10.5, depth * 1.35),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitbox.position.set(x, 5.25, z);
  hitbox.updateMatrixWorld(true);
  obstacles.push(hitbox);
}

async function addCityProp(x, z, name, scale = 1, rotation = 0) {
  const model = await loadCityGlb(ROADS_ASSET_BASE, name);
  model.position.set(x, 0, z);
  model.rotation.y = rotation;
  model.scale.setScalar(scale);
  scene.add(model);
}

async function addCityCar(x, z, name, rotation = 0) {
  const model = await loadCityGlb(CAR_ASSET_BASE, name);
  fitCityModel(model, 7.2, 3.3, 3.6);
  model.position.set(x, 0, z);
  model.rotation.y = rotation;
  scene.add(model);

  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 3.3, 3.6),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitbox.position.set(x, 1.65, z);
  hitbox.rotation.y = rotation;
  hitbox.updateMatrixWorld(true);
  obstacles.push(hitbox);
}

async function buildCity() {
  for (let z = -30; z <= 30; z += 6) {
    await addCityRoad(0, z, "road-straight.glb", Math.PI / 2);
    await addCityRoad(-18, z, "road-straight.glb", Math.PI / 2);
    await addCityRoad(18, z, "road-straight.glb", Math.PI / 2);
  }
  await addCityRoad(-18, 0, "road-crossroad.glb");
  await addCityRoad(0, 0, "road-crossroad.glb");
  await addCityRoad(18, 0, "road-crossroad.glb");

  await addCityBuilding(-9, -24, "building-type-a.glb", 12, 10);
  await addCityBuilding(-9, -12, "building-type-c.glb", 12, 10);
  await addCityBuilding(9, -24, "building-type-f.glb", 12, 10);
  await addCityBuilding(9, -12, "building-type-h.glb", 12, 10);
  await addCityBuilding(-27, -24, "building-type-k.glb", 12, 10);
  await addCityBuilding(-27, 12, "building-type-m.glb", 12, 10);
  await addCityBuilding(27, 24, "building-type-r.glb", 12, 10);
  await addCityBuilding(27, 12, "building-type-u.glb", 12, 10);
  await addCityBuilding(-9, 24, "building-type-d.glb", 12, 10);
  await addCityBuilding(9, 24, "building-type-i.glb", 12, 10);

  const trees = [
    [-14, -5], [-14, 5], [14, -5], [14, 5],
    [-30, -5], [30, 5], [-30, 18], [30, -18],
    [-5, 29], [5, -29], [-5, 14], [5, -14],
  ];
  for (const [x, z] of trees) {
    const model = await loadCityGlb(SUBURBAN_ASSET_BASE, "tree-large.glb");
    fitCityModel(model, 2.4, 5.5, 2.4);
    model.position.set(x, 0, z);
    scene.add(model);
  }

  await addCityProp(-5, -7, "light-square.glb", 1);
  await addCityProp(5, 7, "light-square.glb", 1);
  await addCityProp(-5, 7, "construction-barrier.glb", 1);
  await addCityProp(5, -7, "construction-barrier.glb", 1);

  await addCityCar(-18, -5, "police.glb", Math.PI / 2);
  await addCityCar(-18, 7, "taxi.glb", Math.PI / 2);
  await addCityCar(18, -8, "sedan.glb", -Math.PI / 2);
  await addCityCar(18, 11, "van.glb", -Math.PI / 2);
  await addCityCar(0, 18, "suv.glb", 0);
  await addCityCar(0, -18, "sedan-sports.glb", Math.PI);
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
  enemy.position.set(Math.cos(angle) * 24, 0, Math.sin(angle) * 24);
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
  const hits = raycaster.intersectObjects(enemies, true);
  if (hits.length > 0) {
    const enemy = hits[0].object.userData.enemyRoot;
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
  const playerRadius = 0.65;

  function isBlocked(x, z) {
    for (const obstacle of obstacles) {
      obstacle.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obstacle);
      if (
        x + playerRadius > box.min.x &&
        x - playerRadius < box.max.x &&
        z + playerRadius > box.min.z &&
        z - playerRadius < box.max.z
      ) {
        return true;
      }
    }
    return false;
  }

  const nextX = THREE.MathUtils.clamp(
    camera.position.x + movement.x,
    -ARENA_SIZE / 2 + 1.5,
    ARENA_SIZE / 2 - 1.5,
  );
  if (!isBlocked(nextX, camera.position.z)) {
    camera.position.x = nextX;
  }

  const nextZ = THREE.MathUtils.clamp(
    camera.position.z + movement.z,
    -ARENA_SIZE / 2 + 1.5,
    ARENA_SIZE / 2 - 1.5,
  );
  if (!isBlocked(camera.position.x, nextZ)) {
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
    arrow.position.addScaledVector(arrow.userData.direction, ENEMY_ARROW_SPEED * delta);
    arrow.userData.age += delta;

    const closestPoint = new THREE.Line3(previousPosition, arrow.position).closestPointToPoint(
      camera.position,
      true,
      new THREE.Vector3(),
    );
    if (closestPoint.distanceTo(camera.position) < 0.65) {
      scene.remove(arrow);
      enemyArrows.splice(index, 1);
      damagePlayer(ENEMY_ARROW_DAMAGE);
      if (!state.playing) {
        return;
      }
    } else if (arrow.userData.age > ENEMY_ARROW_LIFETIME) {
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

    if (distance > ENEMY_STOP_DISTANCE) {
      enemy.position.addScaledVector(toPlayer.normalize(), delta * enemy.userData.speed);
    } else if (distance < ENEMY_RETREAT_DISTANCE) {
      enemy.position.addScaledVector(toPlayer.normalize(), -delta * enemy.userData.speed);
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
  ui.startButton.textContent = "載入敵人中…";
  try {
    requestGamePointerLock();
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
    camera.position.set(0, PLAYER_HEIGHT, 12);
    camera.rotation.set(0, 0, 0);
    setWeapon("pistol");
    updateHud();
    ui.message.classList.add("hidden");
  } catch (error) {
    console.error(`無法載入敵人模型 ${ENEMY_ASSET}`, error);
    document.exitPointerLock();
    ui.message.querySelector("h1").textContent = "敵人載入失敗";
    ui.message.querySelector("p").textContent = "請確認 assets/emey.glb 存在且包含 walk、attack 動畫。";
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
