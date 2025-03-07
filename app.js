import * as THREE from "three";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";

// Player movement speed
const SPEED = 0.1;
// Random colors for player avatars - now using pastel colors
const COLORS = [
  "#FF9AA2", // Pastel red
  "#FFB7B2", // Pastel salmon
  "#FFDAC1", // Pastel orange
  "#E2F0CB", // Pastel green
  "#B5EAD7", // Pastel mint
  "#C7CEEA", // Pastel blue
  "#F2D5F8", // Pastel purple
  "#FDFFB6"  // Pastel yellow
];

// Gun variables
const RELOAD_TIME = 1000; // 1 second reload time
let lastShotTime = 0;
let isReloading = false;
let isImmune = false;
let immuneTimeStart = 0;
const IMMUNE_TIME = 5000; // 5 seconds of immunity
let isHit = false;
let hitTimeStart = 0;
const HIT_FLASH_TIME = 3000; // 3 seconds of red flash
// Shot line visualization variables
const shotLines = [];
const SHOT_LINE_DURATION = 500; // How long shot lines remain visible (ms)
// Muzzle flash variables
const muzzleFlashes = [];
const MUZZLE_FLASH_DURATION = 100; // How long muzzle flash remains visible (ms)
// Event log for kill messages
const eventLog = [];
const MAX_LOG_ENTRIES = 5; // Maximum number of log entries to display
// Kill tracking
const killCounts = new Map(); // Map to track kills by player name
// Rifle animation
let rifleGroup = null; // Reference to player's own rifle
const RELOAD_ANGLE = Math.PI / 3; // Angle to tilt rifle up during reload

// Load sound effects
const gunshot = new Audio('/single-pistol-gunshot-32-101873.mp3');
const reloadSound = new Audio('/reload1.wav');
// Maximum distance for audio to be heard
const MAX_AUDIO_DISTANCE = 30;

// Debug counters
let messagesSent = 0;
let messagesReceived = 0;
let lastDebugTime = 0;
let messagesSentThisPeriod = 0;
let messagesReceivedThisPeriod = 0;
// Track key presses
const keysPressed = new Set();
// Player physics values
const GRAVITY = 0.02;
const JUMP_FORCE = 0.25;
let velocity = new THREE.Vector3();
let canJump = true;

// Simple seeded random number generator
class MathRandom {
  constructor(seed) {
    this.seed = seed;
  }
  
  random() {
    const x = Math.sin(this.seed++) * 10000;
    return x - Math.floor(x);
  }
}

async function main() {
  // Get username from Websim API if available, otherwise generate random name
  let playerName = `Player${Math.floor(Math.random() * 1000)}`;
  
  try {
    const user = await window.websim?.getUser();
    if (user && user.username) {
      playerName = user.username;
    }
  } catch (error) {
    console.log("Could not get websim user, using random name");
  }
  
  // Generate random HSL color for this player
  const hue = Math.floor(Math.random() * 360);
  const saturation = 70 + Math.floor(Math.random() * 30); // 70-100%
  const lightness = 50 + Math.floor(Math.random() * 30); // 50-80%
  const playerColor = `hsl(${hue}, ${saturation}%, ${lightness}%)`;
  
  // Get player initial position
  const playerX = (Math.random() * 10) - 5;
  const playerZ = (Math.random() * 10) - 5;

  // Initialize WebsimSocket instead of liveblocks
  const room = new WebsimSocket();
  
  // Set initial presence
  room.party.updatePresence({
    x: playerX,
    y: 0.5, // Height of player (half of height)
    z: playerZ,
    quaternion: [0, 0, 0, 1],
    name: playerName,
    color: playerColor,
    message: "",
    messageTimestamp: 0,
    joinTime: Date.now(),
    immune: false,
    kills: 0, // Initialize kill count
    isDead: false,
    reloading: false
  });
  messagesSent++;
  messagesSentThisPeriod++;
  
  // Setup Three.js scene
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87CEEB); // Light sky blue background
  
  // Create barriers and walls
  function createBarriers() {
    // Use a deterministic random number generator based on a fixed seed
    const barrierSeed = 12345; // Fixed seed for deterministic generation
    let rng = new MathRandom(barrierSeed);
    
    // Wall material
    const wallMaterial = new THREE.MeshStandardMaterial({ 
      color: 0x888888,
      roughness: 0.7,
      metalness: 0.2
    });
    
    // Create some random barriers
    for (let i = 0; i < 15; i++) {
      const width = 1 + rng.random() * 3;
      const height = 1 + rng.random() * 3;
      const depth = 1 + rng.random() * 3;
      
      const wallGeometry = new THREE.BoxGeometry(width, height, depth);
      const wall = new THREE.Mesh(wallGeometry, wallMaterial);
      
      // Random position, but not too close to center
      const angle = rng.random() * Math.PI * 2;
      const distance = 5 + rng.random() * 15;
      wall.position.x = Math.cos(angle) * distance;
      wall.position.z = Math.sin(angle) * distance;
      wall.position.y = height / 2;
      
      wall.castShadow = true;
      wall.receiveShadow = true;
      wall.userData.isBarrier = true;
      
      scene.add(wall);
    }
    
    // Add some platform blocks at various heights
    for (let i = 0; i < 10; i++) {
      const platformGeo = new THREE.BoxGeometry(2, 0.5, 2);
      const platform = new THREE.Mesh(platformGeo, wallMaterial);
      
      const angle = rng.random() * Math.PI * 2;
      const distance = 5 + rng.random() * 15;
      platform.position.x = Math.cos(angle) * distance;
      platform.position.z = Math.sin(angle) * distance;
      platform.position.y = 1 + rng.random() * 3;
      
      platform.castShadow = true;
      platform.receiveShadow = true;
      platform.userData.isBlock = true;
      
      scene.add(platform);
    }
  }
  
  createBarriers();
  
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 1.7, 0); // Position at player eye level
  
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.getElementById('game-container').appendChild(renderer.domElement);
  
  // Set up PointerLockControls
  const controls = new PointerLockControls(camera, renderer.domElement);
  
  // Add rotation change listener to sync rotation even when not moving
  controls.addEventListener('change', () => {
    if (room) {
      room.party.updatePresence({ 
        quaternion: camera.quaternion.toArray()
      });
      messagesSent++;
      messagesSentThisPeriod++;
    }
  });
  
  // Check if device is mobile
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  // Add instructions for pointer lock
  const instructionsDiv = document.createElement("div");
  instructionsDiv.className = "instructions";
  if (isMobile) {
    instructionsDiv.innerHTML = "Tap to begin. <br>Use on-screen controls to move and shoot.<br>Swipe on screen to look around.";
  } else {
    instructionsDiv.innerHTML = "Click to lock controls. <br>Use WASD to move, Space to jump.<br>Left click to shoot, reload time is 1 second.";
  }
  document.getElementById('game-container').appendChild(instructionsDiv);

  // Lock controls on click
  document.addEventListener('click', () => {
    if (!controls.isLocked) {
      controls.lock();
    }
  });

  // Listen for pointer lock changes
  controls.addEventListener('lock', () => {
    instructionsDiv.style.display = 'none';
  });

  controls.addEventListener('unlock', () => {
    instructionsDiv.style.display = 'block';
  });
  
  // Ambient light
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
  scene.add(ambientLight);
  
  // Directional light (sun)
  const dirLight = new THREE.DirectionalLight(0xffffff, 1);
  dirLight.position.set(5, 10, 5);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  dirLight.shadow.camera.near = 0.5;
  dirLight.shadow.camera.far = 50;
  dirLight.shadow.camera.left = -25;
  dirLight.shadow.camera.right = 25;
  dirLight.shadow.camera.top = 25;
  dirLight.shadow.camera.bottom = -25;
  scene.add(dirLight);
  
  // Ground
  const groundGeometry = new THREE.PlaneGeometry(50, 50);
  const groundMaterial = new THREE.MeshStandardMaterial({ 
    color: 0x55aa55,
    roughness: 0.8,
    metalness: 0.2
  });
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.rotation.x = -Math.PI / 2; // Rotate to horizontal
  ground.receiveShadow = true;
  scene.add(ground);

  // Grid helper for better spatial awareness
  const gridHelper = new THREE.GridHelper(50, 50);
  scene.add(gridHelper);

  const textContainer = document.querySelector("#text");
  const chatInput = document.querySelector("#chat-input");
  const onlineUsers = document.querySelector("#online-users");

  if (textContainer) {
    textContainer.innerHTML = "Welcome to the 3D world! WASD to move, click to interact.";
  }

  // Add event log container to the page
  const eventLogContainer = document.createElement("div");
  eventLogContainer.className = "event-log";
  eventLogContainer.innerHTML = "<h3>Event Log</h3><div id='events'></div>";
  document.getElementById('game-container').appendChild(eventLogContainer);
  
  // Add leaderboard container to the page
  const leaderboardContainer = document.createElement("div");
  leaderboardContainer.className = "leaderboard";
  leaderboardContainer.innerHTML = "<h3>Leaderboard</h3><div id='leaderboard-entries'></div>";
  document.getElementById('game-container').appendChild(leaderboardContainer);

  // Map to store player objects in the scene
  const playerObjects = new Map();
  // Map to store player message and name HTML elements
  const playerLabels = new Map();

  // Function to create or update a player mesh
  function updatePlayerObject(user) {
    if (!user || !user.presence) return;
    
    const { presence, id } = user;
    
    // Additional safety check
    if (!presence || !id) return;
    
    // Ensure required presence properties exist with default values
    const safePresence = {
      x: 0,
      y: 0.5,
      z: 0,
      color: '#FFFFFF',
      name: 'Unknown',
      message: '',
      messageTimestamp: 0,
      quaternion: [0, 0, 0, 1],
      immune: false,
      kills: 0,
      isDead: false,
      reloading: false,
      ...presence
    };
    
    let playerObj = playerObjects.get(id);
    let playerLabelsObj = playerLabels.get(id);
    
    // Create player mesh if it doesn't exist
    if (!playerObj) {
      // Don't create visible body for own player in first person
      if (id === room.party.client.id) {
        const playerGroup = new THREE.Group();
        playerGroup.userData.id = id; // Store ID in userData
        
        // Add rifle for first-person view
        const rifleGeometry = new THREE.BoxGeometry(0.1, 0.1, 1);
        const rifleMaterial = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
        const rifle = new THREE.Mesh(rifleGeometry, rifleMaterial);
        
        // Position the rifle in front of camera, slightly to the right and down
        rifle.position.set(0.3, -0.2, -0.5);
        
        // Add muzzle flash light (initially disabled)
        const muzzleFlashLight = new THREE.PointLight(0xffff00, 500, 3);
        muzzleFlashLight.position.set(0.3, -0.2, -1.5);
        muzzleFlashLight.visible = false;
        muzzleFlashLight.name = "muzzleFlash";
        
        rifleGroup = new THREE.Group();
        rifleGroup.add(rifle);
        playerGroup.add(rifleGroup);
        playerGroup.add(muzzleFlashLight);
        
        scene.add(playerGroup);
        playerObjects.set(id, playerGroup);
        playerObj = playerGroup;
        
        // No visible labels for own player
        playerLabelsObj = { nameEl: null, messageEl: null };
        playerLabels.set(id, playerLabelsObj);
      } else {
        // Create body for other players - now wider and with eyes
        // Body - made wider in z axis
        const bodyGeometry = new THREE.BoxGeometry(0.6, 1, 0.8);
        const bodyMaterial = new THREE.MeshStandardMaterial({ color: safePresence.color });
        const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
        body.castShadow = true;
        
        // Head - also made wider in z axis
        const headGeometry = new THREE.BoxGeometry(0.5, 0.5, 0.6);
        const headMaterial = new THREE.MeshStandardMaterial({ color: safePresence.color });
        const head = new THREE.Mesh(headGeometry, headMaterial);
        head.position.y = 0.75;
        head.castShadow = true;
        head.name = "head";
        
        // Add eyes (with contrasting color based on player color)
        const eyeGeometry = new THREE.SphereGeometry(0.08, 8, 8);
        
        // Calculate contrasting eye color (invert lightness)
        let eyeColor;
        if (safePresence.color.startsWith('hsl')) {
          // Extract HSL values from the string
          const hslMatch = safePresence.color.match(/hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/);
          if (hslMatch) {
            const h = parseInt(hslMatch[1]);
            const s = parseInt(hslMatch[2]);
            const l = parseInt(hslMatch[3]);
            // Create contrasting color by shifting hue and inverting lightness
            eyeColor = `hsl(${(h + 180) % 360}, ${s}%, ${100 - l}%)`;
          } else {
            eyeColor = 0x000000;
          }
        } else {
          eyeColor = 0x000000; // Default to black for non-HSL colors
        }
        
        const eyeMaterial = new THREE.MeshBasicMaterial({ color: eyeColor });
        // Left eye - moved to back of head
        const leftEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
        leftEye.position.set(0.15, 0.75, -0.31);
        
        // Right eye - moved to back of head
        const rightEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
        rightEye.position.set(-0.15, 0.75, -0.31);
        
        // Add rifle
        const rifleGeometry = new THREE.BoxGeometry(0.1, 0.1, 1);
        const rifleMaterial = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
        const rifle = new THREE.Mesh(rifleGeometry, rifleMaterial);
        rifle.position.set(0.3, 0.3, -0.5);
        rifle.castShadow = true;
        rifle.name = "rifle";
        
        // Add muzzle flash light (initially disabled)
        const muzzleFlashLight = new THREE.PointLight(0xffff00, 500, 3);
        muzzleFlashLight.position.set(0.3, 0.3, -1.5);
        muzzleFlashLight.visible = false;
        muzzleFlashLight.name = "muzzleFlash";
        
        // Group all parts together
        const playerGroup = new THREE.Group();
        playerGroup.userData.id = id; // Store ID in userData
        playerGroup.add(body);
        playerGroup.add(head);
        playerGroup.add(leftEye);
        playerGroup.add(rightEye);
        playerGroup.add(rifle);
        playerGroup.add(muzzleFlashLight);
        
        // Scale the player based on kill count
        const killCount = safePresence.kills || 0;
        const heightScale = 1 + (killCount * 0.1); // Grow 10% per kill
        playerGroup.scale.y = heightScale;
        
        // Add to scene
        scene.add(playerGroup);
        playerObjects.set(id, playerGroup);
        playerObj = playerGroup;

        // Create HTML elements for name and message
        const nameEl = document.createElement("div");
        nameEl.className = "player-name";
        nameEl.innerText = safePresence.name;
        
        const messageEl = document.createElement("div");
        messageEl.className = "player-message";
        messageEl.style.display = "none";
        
        document.body.appendChild(nameEl);
        document.body.appendChild(messageEl);
        
        playerLabelsObj = { nameEl, messageEl };
        playerLabels.set(id, playerLabelsObj);
      }
    }
    
    // Update player position and rotation
    if (playerObj) {
      playerObj.position.set(safePresence.x, safePresence.y, safePresence.z);
      
      // Use quaternion if available, otherwise fall back to rotation.y
      if (safePresence.quaternion) {
        playerObj.quaternion.fromArray(safePresence.quaternion);
      } else if (safePresence.rotationY !== undefined) {
        playerObj.rotation.y = safePresence.rotationY;
      }
      
      // Tilt rifle up if player is reloading
      const rifle = playerObj.getObjectByName("rifle");
      if (rifle && id !== room.party.client.id) {
        if (safePresence.reloading) {
          rifle.rotation.x = -RELOAD_ANGLE;
        } else {
          rifle.rotation.x = 0;
        }
      }
      
      // Apply immunity visual effect
      if (safePresence.immune) {
        playerObj.children.forEach(child => {
          if (child.material) {
            child.material.transparent = true;
            child.material.opacity = 0.5;
          }
        });
      } else if (safePresence.isDead) {
        // Make the player bright red when dead
        playerObj.children.forEach(child => {
          if (child.material) {
            // Store original color if not already stored
            if (!child.userData.originalColor && child.material.color) {
              child.userData.originalColor = child.material.color.clone();
            }
            child.material.color.set(0xff0000); // Bright red
            child.material.transparent = false;
            child.material.opacity = 1;
          }
        });
      } else {
        // Restore original appearance
        playerObj.children.forEach(child => {
          if (child.material) {
            child.material.transparent = false;
            child.material.opacity = 1;
            // Restore original color if it was stored
            if (child.userData.originalColor) {
              child.material.color.copy(child.userData.originalColor);
            }
          }
        });
      }
      
      // Update player height based on kill count
      const killCount = safePresence.kills || 0;
      const heightScale = 1 + (killCount * 0.1); // Grow 10% per kill
      playerObj.scale.y = heightScale;
    }
    
    // Update name element
    if (playerLabelsObj) {
      const { nameEl, messageEl } = playerLabelsObj;
      
      // Update message if there is one and messageEl exists
      if (messageEl && safePresence.message && Date.now() - safePresence.messageTimestamp < 5000) {
        messageEl.innerText = safePresence.message;
        messageEl.style.display = "block";
      } else if (messageEl) {
        messageEl.style.display = "none";
      }
    }
  }

  // Function to create and update a shot line visualization
  function createShotLine(start, end, isHit = false) {
    const material = new THREE.LineBasicMaterial({ 
      color: isHit ? 0xff0000 : 0xffffff,
      transparent: true,
      opacity: isHit ? 0.8 : 0.3
    });
    
    const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
    const line = new THREE.Line(geometry, material);
    
    scene.add(line);
    shotLines.push({
      line,
      creationTime: Date.now(),
      isHit
    });
  }

  // Function to create and update a muzzle flash for a player
  function createMuzzleFlash(playerId) {
    const playerObj = playerObjects.get(playerId);
    if (!playerObj) return;
    
    const muzzleFlash = playerObj.getObjectByName("muzzleFlash");
    if (muzzleFlash) {
      muzzleFlash.visible = true;
      
      muzzleFlashes.push({
        light: muzzleFlash,
        creationTime: Date.now()
      });
    }
  }

  // Update shot lines opacity and remove old ones
  function updateShotLines() {
    const currentTime = Date.now();
    
    // Process all shot lines and fade them out over time
    for (let i = shotLines.length - 1; i >= 0; i--) {
      const { line, creationTime, isHit } = shotLines[i];
      const age = currentTime - creationTime;
      
      if (age > SHOT_LINE_DURATION) {
        // Remove line if it's too old
        scene.remove(line);
        shotLines.splice(i, 1);
      } else {
        // Fade out line based on age
        const opacity = isHit ? 
          0.8 * (1 - age / SHOT_LINE_DURATION) : 
          0.3 * (1 - age / SHOT_LINE_DURATION);
        line.material.opacity = opacity;
      }
    }
  }

  // Update muzzle flashes and remove old ones
  function updateMuzzleFlashes() {
    const currentTime = Date.now();
    
    for (let i = muzzleFlashes.length - 1; i >= 0; i--) {
      const { light, creationTime } = muzzleFlashes[i];
      const age = currentTime - creationTime;
      
      if (age > MUZZLE_FLASH_DURATION) {
        // Hide light if it's too old
        light.visible = false;
        muzzleFlashes.splice(i, 1);
      }
    }
  }

  // Function to update HTML labels position based on 3D position
  function updateLabels() {
    playerObjects.forEach((obj, connectionId) => {
      const labels = playerLabels.get(connectionId);
      if (!labels) return;
      
      // Get the world position for the label from the player's head if available
      const worldPos = new THREE.Vector3();
      const headObj = obj.getObjectByName("head");
      if (headObj) {
        headObj.getWorldPosition(worldPos);
      } else {
        obj.getWorldPosition(worldPos);
        worldPos.y += 1; // fallback offset if head not found
      }
      
      // Hide label if the player is too far away (to avoid ghost echoes)
      const distance = camera.position.distanceTo(worldPos);
      if (distance > 20) { // adjust threshold as needed
        if (labels.nameEl) labels.nameEl.style.display = "none";
        if (labels.messageEl) labels.messageEl.style.display = "none";
        return;
      }
      
      // Check if the object is behind the camera by getting the dot product
      // between camera forward direction and direction to object
      const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const dirToObject = worldPos.clone().sub(camera.position).normalize();
      const dotProduct = camForward.dot(dirToObject);
      
      // If the object is behind the camera (dot product < 0), hide the labels
      if (dotProduct < 0) {
        if (labels.nameEl) labels.nameEl.style.display = "none";
        if (labels.messageEl) labels.messageEl.style.display = "none";
        return;
      }
      
      // Project the world position to 2D screen space
      const projected = worldPos.clone();
      projected.project(camera);
      
      // Convert projected coordinates to CSS screen coordinates
      const x = (projected.x * 0.5 + 0.5) * window.innerWidth;
      const y = (-projected.y * 0.5 + 0.5) * window.innerHeight;
      
      // If position is off-screen, hide the labels; otherwise, update their positions
      if (x < 0 || x > window.innerWidth || y < 0 || y > window.innerHeight) {
        if (labels.nameEl) labels.nameEl.style.display = "none";
        if (labels.messageEl) labels.messageEl.style.display = "none";
      } else {
        if (labels.nameEl) {
          labels.nameEl.style.display = "block";
          labels.nameEl.style.left = `${x}px`;
          labels.nameEl.style.top = `${y}px`;
        }
        if (labels.messageEl) {
          if (labels.messageEl.innerText) {
            labels.messageEl.style.display = "block";
            labels.messageEl.style.left = `${x}px`;
            labels.messageEl.style.top = `${y - 20}px`;
          } else {
            labels.messageEl.style.display = "none";
          }
        }
      }
    });
  }

  // Remove disconnected players
  function removePlayerObject(connectionId) {
    const playerObj = playerObjects.get(connectionId);
    if (playerObj) {
      scene.remove(playerObj);
      playerObjects.delete(connectionId);
    }
    
    const labelObj = playerLabels.get(connectionId);
    if (labelObj) {
      document.body.removeChild(labelObj.nameEl);
      document.body.removeChild(labelObj.messageEl);
      playerLabels.delete(connectionId);
    }
  }

  // Update online user count with WebsimSocket
  room.party.subscribe((peers) => {
    onlineUsers.innerText = `Online: ${Object.keys(peers).length}`;
    
    // Create/update player meshes for all other users
    for (const clientId in peers) {
      if (clientId !== room.party.client.id) {
        updatePlayerObject({
          id: clientId,
          presence: room.party.presence[clientId]
        });
      }
    }
  });

  // Subscribe to presence changes
  room.party.subscribePresence((presence) => {
    // Handle presence updates
    for (const clientId in presence) {
      if (clientId !== room.party.client.id && presence[clientId]) {
        updatePlayerObject({
          id: clientId,
          presence: presence[clientId]
        });
      }
    }
  });

  // Handle user disconnections and other messages
  room.onmessage = (event) => {
    const data = event.data;
    messagesReceived++;
    messagesReceivedThisPeriod++;
    
    if (data.type === "disconnected") {
      removePlayerObject(data.clientId);
    } else if (data.type === "shot" && data.target === room.party.client.id) {
      // Player got shot
      if (!isImmune) {
        textContainer.innerHTML = `You were shot by ${data.shooter}!`;
        
        // Add to event log
        addEventLogEntry(`${data.shooter} killed ${room.party.client.username}`);
        console.log(`You were shot by ${data.shooter}!`);
        
        // Update shooter's kill count
        updateKillCount(data.shooter);
        
        // Set hit state
        isHit = true;
        hitTimeStart = Date.now();
        
        // Make player face upward
        room.party.updatePresence({
          quaternion: new THREE.Quaternion().setFromEuler(
            new THREE.Euler(-Math.PI / 2, 0, 0)).toArray(),
          isDead: true
        });
        messagesSent++;
        messagesSentThisPeriod++;
        
        // After flash time, respawn at random location
        setTimeout(() => {
          // Respawn at random location
          const newX = (Math.random() * 40) - 20;
          const newZ = (Math.random() * 40) - 20;
          camera.position.set(newX, 1.7, newZ);
          
          // Set immunity
          isImmune = true;
          immuneTimeStart = Date.now();
          
          // Update presence
          room.party.updatePresence({ 
            x: newX, 
            y: 0.5, 
            z: newZ,
            quaternion: camera.quaternion.toArray(),
            immune: true,
            isDead: false
          });
          messagesSent++;
          messagesSentThisPeriod++;
          
          // Reset hit state
          isHit = false;
        }, HIT_FLASH_TIME);
      }
    } else if (data.type === "playerShot") {
      // Show muzzle flash for shooter
      createMuzzleFlash(data.shooterId);
      
      // Only play sound if not from this player and has position data
      if (data.shooterId !== room.party.client.id && data.shooterPosition) {
        // Play gunshot sound with distance-based volume
        playPositionalSound(gunshot, new THREE.Vector3(
          data.shooterPosition.x,
          data.shooterPosition.y,
          data.shooterPosition.z
        ));
      }
    } else if (data.type === "playerReloaded") {
      // Only play sound if not from this player
      if (data.playerId !== room.party.client.id) {
        // Get player position from presence
        const playerPresence = room.party.presence[data.playerId];
        if (playerPresence) {
          playPositionalSound(reloadSound, new THREE.Vector3(
            playerPresence.x,
            playerPresence.y,
            playerPresence.z
          ));
        }
      }
    }
  };

  // Listen for key events
  document.addEventListener("keydown", (e) => {
    keysPressed.add(e.key.toLowerCase());
    
    // Handle jump with spacebar
    if (e.key === " " && canJump) {
      velocity.y = JUMP_FORCE;
      canJump = false;
    }
  });

  document.addEventListener("keyup", (e) => {
    keysPressed.delete(e.key.toLowerCase());
  });

  // Update chat message handling with WebsimSocket
  if (chatInput) {
    chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && chatInput.value.trim()) {
        room.party.updatePresence({ 
          message: chatInput.value.trim(),
          messageTimestamp: Date.now()
        });
        messagesSent++;
        messagesSentThisPeriod++;
        chatInput.value = "";
      }
    });
  }
  
  // Mobile touch controls
  let touchStartX = 0;
  let touchStartY = 0;
  let isTouching = false;
  
  // Track which mobile buttons are being pressed
  const mobilePresses = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false
  };
  
  if (isMobile) {
    // Handle touch for camera movement (looking around)
    document.addEventListener('touchstart', (e) => {
      // Ignore if touching controls
      if (e.target.closest('#mobile-controls') || e.target.closest('#chat-input')) {
        return;
      }
      
      const touch = e.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      isTouching = true;
      
      // Lock controls on first touch
      if (!controls.isLocked) {
        controls.lock();
      }
    }, { passive: false });
    
    document.addEventListener('touchmove', (e) => {
      if (!isTouching || !controls.isLocked) return;
      
      // Ignore if touching controls
      if (e.target.closest('#mobile-controls') || e.target.closest('#chat-input')) {
        return;
      }
      
      const touch = e.touches[0];
      const deltaX = touch.clientX - touchStartX;
      const deltaY = touch.clientY - touchStartY;
      
      // Adjust sensitivity for mobile
      const sensitivity = 0.1;
      
      // Update camera rotation
      controls.moveRight(deltaX * sensitivity);
      controls.getObject().rotation.x -= deltaY * sensitivity * 0.01;
      
      // Limit vertical look angle
      const maxLookAngle = Math.PI / 3;
      controls.getObject().rotation.x = Math.max(-maxLookAngle, Math.min(maxLookAngle, controls.getObject().rotation.x));
      
      // Update touch start position
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      
      // Prevent default to avoid scrolling
      e.preventDefault();
    }, { passive: false });
    
    document.addEventListener('touchend', () => {
      isTouching = false;
    });
    
    // Setup mobile control buttons
    const forwardBtn = document.getElementById('forward-button');
    const backwardBtn = document.getElementById('backward-button');
    const leftBtn = document.getElementById('left-button');
    const rightBtn = document.getElementById('right-button');
    const jumpBtn = document.getElementById('jump-button');
    const shootBtn = document.getElementById('shoot-button');
    
    // Helper for touch events on buttons
    const setupButtonTouch = (button, action) => {
      button.addEventListener('touchstart', (e) => {
        e.preventDefault();
        mobilePresses[action] = true;
      }, { passive: false });
      
      button.addEventListener('touchend', (e) => {
        e.preventDefault();
        mobilePresses[action] = false;
      }, { passive: false });
    };
    
    setupButtonTouch(forwardBtn, 'forward');
    setupButtonTouch(backwardBtn, 'backward');
    setupButtonTouch(leftBtn, 'left');
    setupButtonTouch(rightBtn, 'right');
    setupButtonTouch(jumpBtn, 'jump');
    
    // Shoot button
    shootBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      handleShoot();
    }, { passive: false });
  }
  
  // Update movement processing to handle both keyboard and mobile touch
  function processMovement() {
    if (!controls.isLocked) return;
    
    const presence = room.party.presence[room.party.client.id] || {};
    let { x, y, z } = presence;
    
    // Create movement vector based on key presses or mobile control
    const moveDirection = new THREE.Vector3(0, 0, 0);
    
    // Forward/backward movement
    if (keysPressed.has("w") || keysPressed.has("arrowup") || mobilePresses.forward) {
      moveDirection.z = -1;
    } else if (keysPressed.has("s") || keysPressed.has("arrowdown") || mobilePresses.backward) {
      moveDirection.z = 1;
    }
    
    // Swap left/right movement: 'a' and left arrow move right, 'd' and right arrow move left
    if (keysPressed.has("a") || keysPressed.has("arrowleft") || mobilePresses.left) {
      moveDirection.x = 1;
    } else if (keysPressed.has("d") || keysPressed.has("arrowright") || mobilePresses.right) {
      moveDirection.x = -1;
    }
    
    // Handle jump with spacebar or mobile jump button
    if ((keysPressed.has(" ") || mobilePresses.jump) && canJump) {
      velocity.y = JUMP_FORCE;
      canJump = false;
      
      // Reset jump button state to prevent continuous jumping
      mobilePresses.jump = false;
    }
    
    if (moveDirection.length() > 0) {
      moveDirection.normalize();
    }
    
    // Calculate camera-based movement vectors
    const cameraDirection = new THREE.Vector3();
    camera.getWorldDirection(cameraDirection);
    cameraDirection.y = 0; 
    cameraDirection.normalize();
    
    const rightVector = new THREE.Vector3();
    rightVector.crossVectors(camera.up, cameraDirection).normalize();
    
    const movement = new THREE.Vector3();
    if (moveDirection.z !== 0) {
      movement.add(cameraDirection.clone().multiplyScalar(-moveDirection.z));
    }
    if (moveDirection.x !== 0) {
      movement.add(rightVector.clone().multiplyScalar(moveDirection.x));
    }
    
    if (movement.length() > 0) {
      movement.normalize().multiplyScalar(SPEED);
    }
    
    // Apply gravity and vertical velocity (jump is handled separately on keydown)
    velocity.y -= GRAVITY;
    
    // Calculate new positions
    let newX = camera.position.x + movement.x;
    let newY = y + velocity.y;
    let newZ = camera.position.z + movement.z;
    
    // Get all blocks and barriers from the scene
    const blockMeshes = scene.children.filter(child => 
      child.userData.isBlock || child.userData.isBarrier);
    
    // Define collision parameters
    const playerRadius = 0.3;
    const playerHeight = 1.8;
    
    let standingOnBlock = false;
    blockMeshes.forEach(block => {
      // Get block dimensions from geometry
      const blockSize = new THREE.Vector3();
      if (block.geometry) {
        const boundingBox = new THREE.Box3().setFromObject(block);
        boundingBox.getSize(blockSize);
      } else {
        // Default size if geometry is not available
        blockSize.set(1, 1, 1);
      }

      const blockWidth = blockSize.x;
      const blockHeight = blockSize.y;
      const blockDepth = blockSize.z;
      
      // Allow jump from a block: improved block standing detection
      if (
        velocity.y <= 0 &&
        Math.abs(newX - block.position.x) < (blockWidth / 2 + playerRadius) &&
        Math.abs(newZ - block.position.z) < (blockDepth / 2 + playerRadius) &&
        Math.abs(y - (block.position.y + blockHeight / 2)) < 0.2 &&
        y >= block.position.y
      ) {
        standingOnBlock = true;
        newY = block.position.y + blockHeight / 2 + 0.01; // Place slightly above block
        velocity.y = 0;
        canJump = true;
      }
      // Horizontal collision detection with improved accuracy
      else if (
        Math.abs(newX - block.position.x) < (blockWidth / 2 + playerRadius) &&
        Math.abs(newZ - block.position.z) < (blockDepth / 2 + playerRadius) &&
        newY < block.position.y + blockHeight / 2 &&
        newY + playerHeight > block.position.y - blockHeight / 2
      ) {
        // Determine which side of the block was hit
        const xDist = Math.abs(camera.position.x - block.position.x);
        const zDist = Math.abs(camera.position.z - block.position.z);
        
        // Reset position based on which axis had greater movement
        if (xDist > zDist && Math.abs(movement.x) > 0) {
          newX = camera.position.x;
        } else if (Math.abs(movement.z) > 0) {
          newZ = camera.position.z;
        }
      }
    });
    
    // Ground check: keep the player on the ground unless jumping.
    if (newY <= 0.5 && !standingOnBlock) {
      newY = 0.5;
      velocity.y = 0;
      canJump = true;
    }
    
    // Check if immunity should end
    if (isImmune && Date.now() - immuneTimeStart > IMMUNE_TIME) {
      isImmune = false;
      room.party.updatePresence({ immune: false });
      messagesSent++;
      messagesSentThisPeriod++;
    }
    
    // Only update if position changed
    if (newX !== presence.x || newY !== presence.y || newZ !== presence.z) {
      // Update camera position; add eye offset of 1.2 above player center
      camera.position.set(newX, newY + 1.2, newZ);
      room.party.updatePresence({ 
        x: newX, 
        y: newY, 
        z: newZ,
        quaternion: camera.quaternion.toArray(),
        immune: isImmune
      });
      messagesSent++;
      messagesSentThisPeriod++;
    }
  }

  // Add reload and immunity UI updates
  function updateUI() {
    // Update reload indicator
    const reloadProgress = document.getElementById('reload-progress');
    const currentTime = Date.now();
    const reloadPercent = Math.min(100, ((currentTime - lastShotTime) / RELOAD_TIME) * 100);
    reloadProgress.style.width = `${reloadPercent}%`;
    
    // Play reload sound when finished reloading
    if (isReloading && currentTime - lastShotTime >= RELOAD_TIME) {
      reloadSound.currentTime = 0;
      reloadSound.play().catch(err => console.error("Error playing reload sound:", err));
      
      // Broadcast reload completion to other players
      room.send({
        type: "playerReloaded",
        playerId: room.party.client.id
      });
      messagesSent++;
      messagesSentThisPeriod++;
      
      isReloading = false;
      
      // Reset rifle rotation
      if (rifleGroup) {
        rifleGroup.rotation.x = 0;
      }
      
      // Update reloading state in presence
      room.party.updatePresence({ reloading: false });
      messagesSent++;
      messagesSentThisPeriod++;
    }
    
    // Update immunity indicator
    const immunityIndicator = document.getElementById('immunity-indicator');
    if (isImmune) {
      immunityIndicator.style.display = 'block';
      const timeLeft = Math.ceil((IMMUNE_TIME - (currentTime - immuneTimeStart)) / 1000);
      immunityIndicator.textContent = `IMMUNE (${timeLeft}s)`;
    } else {
      immunityIndicator.style.display = 'none';
    }
    
    // Add red flash overlay when hit
    if (isHit) {
      if (!document.getElementById('hit-overlay')) {
        const hitOverlay = document.createElement('div');
        hitOverlay.id = 'hit-overlay';
        hitOverlay.style.position = 'fixed';
        hitOverlay.style.top = '0';
        hitOverlay.style.left = '0';
        hitOverlay.style.width = '100%';
        hitOverlay.style.height = '100%';
        hitOverlay.style.backgroundColor = 'rgba(255, 0, 0, 0.3)';
        hitOverlay.style.pointerEvents = 'none';
        hitOverlay.style.zIndex = '9999';
        document.body.appendChild(hitOverlay);
      }
      
      // Calculate flash opacity based on time remaining
      const timeElapsed = currentTime - hitTimeStart;
      const opacity = 0.3 * (1 - (timeElapsed / HIT_FLASH_TIME));
      document.getElementById('hit-overlay').style.backgroundColor = `rgba(255, 0, 0, ${opacity})`;
    } else if (document.getElementById('hit-overlay')) {
      document.body.removeChild(document.getElementById('hit-overlay'));
    }
  }

  // Handle window resize
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Function to add entries to the event log
  function addEventLogEntry(message) {
    // Add timestamp to message
    const timestamp = new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', second:'2-digit'});
    const entry = `[${timestamp}] ${message}`;
    
    // Add to beginning of array so newest appears at top
    eventLog.unshift(entry);
    
    // Trim log to maximum size
    if (eventLog.length > MAX_LOG_ENTRIES) {
      eventLog.pop();
    }
    
    // Update the displayed log
    updateEventLog();
  }

  // Function to update a player's kill count
  function updateKillCount(shooterName) {
    const currentCount = killCounts.get(shooterName) || 0;
    killCounts.set(shooterName, currentCount + 1);
    updateLeaderboard();
  }

  // Function to update the leaderboard display
  function updateLeaderboard() {
    const leaderboardEl = document.getElementById('leaderboard-entries');
    if (leaderboardEl) {
      leaderboardEl.innerHTML = '';
      
      // Convert map to array and sort by kill count (descending)
      const sortedPlayers = Array.from(killCounts.entries())
        .sort((a, b) => b[1] - a[1]);
      
      sortedPlayers.forEach(([name, kills]) => {
        const entryEl = document.createElement('div');
        entryEl.className = 'leaderboard-entry';
        entryEl.textContent = `${name}: ${kills} kills`;
        leaderboardEl.appendChild(entryEl);
      });
    }
  }

  // Function to update the event log display
  function updateEventLog() {
    const eventsContainer = document.getElementById('events');
    if (eventsContainer) {
      eventsContainer.innerHTML = '';
      
      eventLog.forEach(entry => {
        const entryEl = document.createElement('div');
        entryEl.className = 'event-entry';
        entryEl.textContent = entry;
        eventsContainer.appendChild(entryEl);
      });
    }
  }

  // Function to play sound with volume based on distance
  function playPositionalSound(sound, position) {
    // Calculate distance between player and sound source
    const playerPosition = camera.position.clone();
    const distance = playerPosition.distanceTo(position);
    
    if (distance <= MAX_AUDIO_DISTANCE) {
      // Calculate volume based on distance (1.0 at distance 0, 0.0 at MAX_AUDIO_DISTANCE)
      const volume = Math.max(0, 1 - (distance / MAX_AUDIO_DISTANCE));
      
      // Clone the sound for simultaneous plays
      const soundClone = sound.cloneNode();
      soundClone.volume = volume;
      soundClone.play().catch(err => console.error("Error playing positional sound:", err));
    }
  }

  // Extract shooting logic to a separate function so it can be called from both mouse and touch events
  function handleShoot() {
    // Check if controls are locked
    if (!controls.isLocked) return;
    
    // Check reload time
    const currentTime = Date.now();
    if (currentTime - lastShotTime < RELOAD_TIME) {
      console.log(`Gun cooling down: ${Math.round((RELOAD_TIME - (currentTime - lastShotTime)) / 10) / 100}s remaining`);
      return;
    }
    
    // Shoot
    lastShotTime = currentTime;
    isReloading = true;
    
    // Show muzzle flash for own player
    createMuzzleFlash(room.party.client.id);
    
    // Update reloading state in presence
    room.party.updatePresence({ reloading: true });
    messagesSent++;
    messagesSentThisPeriod++;
    
    // Angle rifle upwards during reload
    if (rifleGroup) {
      rifleGroup.rotation.x = -RELOAD_ANGLE;
    }
    
    console.log(`Fired weapon!`);
    
    // Play gunshot sound
    gunshot.currentTime = 0;
    gunshot.play().catch(err => console.error("Error playing gunshot sound:", err));
    
    // Create raycaster for shooting
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera); // Center of screen
    
    // Get starting point of ray (camera position)
    const rayStart = camera.position.clone();
    
    // Send message that player shot (for sound effects for others)
    room.send({
      type: "playerShot",
      shooterId: room.party.client.id,
      shooterPosition: {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z
      }
    });
    messagesSent++;
    messagesSentThisPeriod++;
    
    // Get all obstacles and barriers that can block shots
    const barriers = scene.children.filter(obj => 
      obj.userData.isBlock || obj.userData.isBarrier);
    
    // Filter out player objects to check for hits
    const validTargets = [];
    playerObjects.forEach((obj, id) => {
      if (id !== room.party.client.id) validTargets.push(obj);
    });
    
    // First check if shot hits any obstacles
    const barrierHits = raycaster.intersectObjects(barriers, true);
    
    // Then check if shot hits any players
    const playerHits = raycaster.intersectObjects(validTargets, true);
    
    // Combine and sort hits by distance
    const allHits = [...barrierHits, ...playerHits].sort((a, b) => a.distance - b.distance);
    
    if (allHits.length > 0) {
      const hit = allHits[0];
      // Create shot line to hit point
      createShotLine(rayStart, hit.point, true);
      
      // Check if the hit was a player
      if (validTargets.some(obj => obj === hit.object || obj.children.includes(hit.object))) {
        // Get the root player object from the hit object
        let targetObj = hit.object;
        while (targetObj.parent && targetObj.parent !== scene) {
          targetObj = targetObj.parent;
        }
      
        // Get the target ID directly from userData
        const targetId = targetObj.userData.id;
      
        if (targetId) {
          // Check if target is immune
          const targetPresence = room.party.presence[targetId];
          if (targetPresence && !targetPresence.immune) {
            // Send shot message
            console.log(`Hit player: ${targetPresence.name || 'another player'} with ID: ${targetId}`);
            room.send({
              type: "shot",
              shooter: room.party.client.username,
              target: targetId,
              shooterId: room.party.client.id,
              shooterPosition: {
                x: camera.position.x,
                y: camera.position.y,
                z: camera.position.z
              }
            });
            messagesSent++;
            messagesSentThisPeriod++;
            textContainer.innerHTML = `You shot ${targetPresence.name || 'another player'}!`;
            
            // Add to event log
            addEventLogEntry(`${room.party.client.username} killed ${targetPresence.name || 'another player'}`);
            
            // Update own kill count if this is the local player
            if (room.party.client.username === room.party.client.username) {
              const currentKills = (room.party.presence[room.party.client.id]?.kills || 0) + 1;
              room.party.updatePresence({ kills: currentKills });
              messagesSent++;
              messagesSentThisPeriod++;
            }
          } else if (targetPresence && targetPresence.immune) {
            console.log(`Target is immune: ${targetPresence.name || 'another player'}`);
            textContainer.innerHTML = `Player is immune!`;
          }
        }
      } else {
        // Hit was an obstacle
        console.log("Shot hit obstacle!");
        textContainer.innerHTML = "Shot blocked by obstacle!";
      }
    } else {
      // No hit, create shot line to some distance in ray direction
      const rayEnd = rayStart.clone().add(raycaster.ray.direction.clone().multiplyScalar(100));
      createShotLine(rayStart, rayEnd, false);
      
      console.log(`Missed shot!`);
      textContainer.innerHTML = "Missed!";
    }
  }

  // Update mouse click listener for shooting to use the handleShoot function
  document.addEventListener("mousedown", (e) => {
    // Only handle left click
    if (e.button !== 0) return;
    handleShoot();
  });

  // Animation loop
  function animate() {
    requestAnimationFrame(animate);
    
    processMovement();
    updateLabels();
    updateUI();
    updateShotLines();
    updateMuzzleFlashes();
    
    renderer.render(scene, camera);
  }

  animate();

  // Cleanup on unmount
  window.addEventListener('beforeunload', () => {
    // Nothing to clean up anymore
  });
}
main();