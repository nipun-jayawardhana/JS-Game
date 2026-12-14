const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const ui = Object.fromEntries(
    Array.from(document.querySelectorAll('[id]'), element => [element.id, element])
);
const controls = Array.from(document.querySelectorAll('[data-control]'));

const modes = {
    campaign: { name: 'Campaign', description: 'Complete missions to unlock new areas.' },
    classic: { name: 'Classic', description: 'Dodge stones as the pace picks up.' },
    time: { name: 'Time Attack', description: 'Clear as many stones as you can in 60 seconds.' },
    practice: { name: 'Practice', description: 'Choose a speed and keep going after a hit.' }
};
const levels = [
    { name: 'Forest Trail', mission: 'Clear 5 hazards', goal: 5, metric: 'cleared', speed: 280, tint: '#96c96720', pattern: ['stone', 'dog', 'trap', 'zombie'] },
    { name: 'Ruined Outpost', mission: 'Defeat 4 zombies', goal: 4, metric: 'zombies', speed: 350, tint: '#ed9a5b40', pattern: ['zombie', 'dog', 'zombie', 'trap'] },
    { name: 'Midnight Crossing', mission: 'Earn 20 points', goal: 20, metric: 'score', speed: 420, tint: '#29417d73', pattern: ['dragon', 'zombie', 'dog', 'trap'] }
];
const roads = [
    { name: 'Old Road', detail: 'Steady pace', pace: 1, lanes: [220, 245, 270, 290], tint: '#2c392d' },
    { name: 'Ridge Path', detail: 'Fast & winding', pace: 1.16, lanes: [195, 290, 210, 305], tint: '#7b6442' }
];
const characters = { ranger: 'none', scout: 'hue-rotate(100deg) saturate(0.85)', warden: 'hue-rotate(245deg) saturate(1.3)' };

function loadImage(src) {
    const image = new Image();
    image.src = src;
    return image;
}

const background = loadImage('bg/bg.png');
const stones = Array.from({ length: 4 }, (_, i) => loadImage('Stone/Stone ' + (i + 1) + '.png'));
const sprites = Object.fromEntries(['Idle', 'Run', 'Jump', 'Dead'].map(name => [
    name, Array.from({ length: 15 }, (_, i) => loadImage('player/' + name + ' (' + (i + 1) + ').png'))
]));

const sounds = {};
for (const name of ['running', 'jump', 'dead']) {
    sounds[name] = new Audio('sounds/' + name + '.mp3');
    sounds[name].volume = name === 'running' ? 0.3 : 0.65;
}
sounds.running.loop = true;

const storageKey = 'stone-runner:';
function readSetting(key) {
    try {
        return localStorage.getItem(storageKey + key);
    } catch {
        return null;
    }
}

function saveSetting(key, value) {
    try {
        localStorage.setItem(storageKey + key, value);
    } catch {
        // The game also works when browser storage is disabled.
    }
}

let muted = readSetting('muted') === 'true';
function playSound(name) {
    if (!muted) sounds[name].play().catch(() => {});
}

function updateMute() {
    ui.mute.textContent = muted ? 'Unmute' : 'Mute';
    ui.mute.setAttribute('aria-pressed', String(muted));
    if (muted) Object.values(sounds).forEach(sound => sound.pause());
    else if (state === 'playing') playSound('running');
}

const held = new Set();
const activePointers = new Map();
const keyActions = {
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', Space: 'jump', KeyF: 'fire'
};
const powers = {
    shield: { name: 'Shield', color: '#e3f8a5' },
    pistol: { name: 'Pistol', color: '#ffcc80', charges: 14, cooldown: 0.19, speed: 1100, damage: 1, angles: [0], size: 16 },
    shotgun: { name: 'Shotgun', color: '#ff9a56', charges: 7, cooldown: 0.55, speed: 920, damage: 1, angles: [-230, -115, 0, 115, 230], size: 10, distance: 430 },
    rifle: { name: 'Pulse rifle', color: '#99d9ff', charges: 9, cooldown: 0.32, speed: 1250, damage: 2, angles: [0], size: 34 }
};
const bow = { color: '#fff1bb', cooldown: 0.23, speed: 830, damage: 1, angles: [0], size: 30 };
const enemies = {
    zombie: { health: 2, speed: 55, score: 3 },
    dog: { health: 1, speed: 115, score: 2 },
    dragon: { health: 3, speed: 85, score: 5 }
};
let state = 'menu';
let mode = 'campaign';
let unlockedLevel = Math.max(0, Math.min(levels.length - 1, Number.parseInt(readSetting('unlocked-level'), 10) || 0));
let selectedLevel = unlockedLevel;
let selectedRoad = 0;
let run;
let previousTime;
const jumpDuration = 0.68;
const playerX = 100;

function makeRun() {
    const level = mode === 'campaign' ? levels[selectedLevel] : null;
    return {
        level,
        road: roads[selectedRoad],
        character: ui.character.value,
        cleared: 0,
        zombies: 0,
        y: 100,
        jump: 0,
        score: 0,
        best: mode === 'practice' ? 0 : Number(readSetting(bestKey())) || 0,
        time: 60,
        speed: (level ? level.speed : mode === 'practice' ? Number(ui['practice-speed'].value) : 300) * roads[selectedRoad].pace,
        scroll: 0,
        animationTime: 0,
        health: 3,
        shield: false,
        flash: 0,
        obstacle: makeObstacle(level ? level.pattern[0] : 'stone', 240),
        obstaclesSeen: 0,
        shots: [],
        sparks: [],
        fireCooldown: 0,
        shotFlash: 0,
        firedWeapon: null,
        power: null,
        charges: 0,
        pickup: null,
        nextPickup: 3,
        pickupIndex: 0
    };
}

function bestKey() {
    const key = 'best:' + (mode === 'campaign' ? 'campaign:' + selectedLevel : mode);
    return selectedRoad === 0 ? key : key + ':ridge';
}

function makeObstacle(kind, y) {
    const image = Math.floor(Math.random() * stones.length);
    return {
        kind, y, x: canvas.width, hit: false, destroyed: false, image,
        health: kind === 'zombie' && image === 3 ? 3 : (enemies[kind]?.health ?? 1)
    };
}

function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
}

function updateHud() {
    ui['mode-name'].textContent = run.level ? run.level.name : modes[mode].name;
    ui['road-name'].textContent = run.road.name;
    ui.score.textContent = 'Score ' + run.score;
    ui.best.hidden = mode === 'practice';
    ui.best.textContent = 'Best ' + run.best;
    ui.clock.hidden = mode !== 'time';
    ui.clock.textContent = Math.ceil(run.time) + 's';
    ui.shield.hidden = !run.shield;
    setText(ui.health, mode === 'practice' ? 'Health ∞' : 'Health ' + run.health + '/3');
    setText(ui.power, 'Power ' + (run.power ? powers[run.power].name + ' ×' + run.charges : 'Bow'));
    ui.mission.hidden = !run.level;
    if (run.level) setText(ui.mission, run.level.mission + ' · ' + run[run.level.metric] + '/' + run.level.goal);
}

function clearInput() {
    held.clear();
    activePointers.clear();
}

function setState(next) {
    state = next;
    clearInput();
    const playing = state === 'playing';
    const paused = state === 'paused';
    const ended = state === 'over';
    const completed = state === 'complete';
    ui.overlay.hidden = playing;
    ui.settings.hidden = state !== 'menu';
    ui.result.hidden = !ended && !completed;
    ui.restart.hidden = !paused;
    ui.modes.hidden = !paused && !ended && !completed;
    ui.modes.textContent = paused ? 'End run' : 'Start menu';
    ui.pause.disabled = !playing && !paused;
    ui.pause.textContent = paused ? 'Resume' : 'Pause';
    ui['menu-title'].textContent = completed ? (selectedLevel < levels.length - 1 ? 'Mission complete' : 'Campaign complete') : paused ? 'Paused' : ended
        ? (run.time === 0 ? 'Time up' : 'Game over')
        : 'Choose a mode';
    ui.start.textContent = completed ? (selectedLevel < levels.length - 1 ? 'Next level' : 'Replay level') : paused ? 'Resume' : ended ? 'Play again' : 'Play';
    controls.forEach(button => { button.disabled = !playing; });
    if (playing) {
        canvas.focus({ preventScroll: true });
        playSound('running');
    } else {
        sounds.running.pause();
        if (paused || ended || completed) ui.start.focus({ preventScroll: true });
    }
}

function startRun() {
    mode = ui.mode.value;
    run = makeRun();
    sounds.running.currentTime = 0;
    updateHud();
    setState('playing');
}

function endRun(collision) {
    run.animationTime = 0;
    ui.result.textContent = 'Score ' + run.score + ' · Best ' + run.best;
    setState('over');
    if (collision) playSound('dead');
}

function completeMission() {
    unlockedLevel = Math.max(unlockedLevel, Math.min(selectedLevel + 1, levels.length - 1));
    saveSetting('unlocked-level', unlockedLevel);
    const next = levels[selectedLevel + 1];
    ui.result.textContent = 'Score ' + run.score + (next ? ' · Next area: ' + next.name : ' · All missions complete');
    setState('complete');
}

function togglePause() {
    if (state === 'playing') setState('paused');
    else if (state === 'paused') setState('playing');
}

function jump() {
    if (state !== 'playing' || run.jump > 0) return;
    run.jump = jumpDuration;
    run.animationTime = 0;
    sounds.jump.currentTime = 0;
    playSound('jump');
}

function pressed(action) {
    return Array.from(held).some(code => keyActions[code] === action)
        || Array.from(activePointers.values()).includes(action);
}

function playerPose() {
    const size = 150 + run.y / 2;
    const lift = run.jump > 0 ? Math.sin(Math.PI * run.jump / jumpDuration) * 85 : 0;
    return { size, y: run.y - lift };
}

function overlaps(a, b) {
    return a.x < b.x + b.width && a.x + a.width > b.x
        && a.y < b.y + b.height && a.y + a.height > b.y;
}

function fire() {
    if (state !== 'playing' || run.fireCooldown > 0) return;
    const { size, y } = playerPose();
    const power = run.power;
    const weapon = power ? powers[power] : bow;
    const muzzle = weaponMuzzle(power, size, y);
    for (const verticalSpeed of weapon.angles) {
        run.shots.push({
            x: muzzle.x, y: muzzle.y - 4, remaining: weapon.distance ?? canvas.width,
            verticalSpeed, power, weapon, width: weapon.size, height: 8
        });
    }
    run.fireCooldown = weapon.cooldown;
    run.firedWeapon = power;
    run.shotFlash = power ? 0.11 : 0.06;
    if (power && --run.charges === 0) run.power = null;
}

function weaponMuzzle(power, size, y) {
    return { x: playerX + size * 0.43 + (power === 'pistol' ? 24 : power ? 46 : 18), y: y + size * 0.82 };
}

function obstacleY(obstacle) {
    if (obstacle.kind === 'dragon') return obstacle.y - 25 + Math.sin(run.animationTime * 6) * 21;
    if (obstacle.kind === 'dog') return obstacle.y + 31 - Math.abs(Math.sin(run.animationTime * 16)) * 9;
    return obstacle.y;
}

function obstacleBounds(obstacle) {
    if (obstacle.kind === 'zombie') return { x: obstacle.x + 14, y: obstacle.y + 8, width: 54, height: 87 };
    if (obstacle.kind === 'dog') return { x: obstacle.x + 8, y: obstacleY(obstacle) + 28, width: 81, height: 35 };
    if (obstacle.kind === 'dragon') return { x: obstacle.x + 12, y: obstacleY(obstacle) + 22, width: 101, height: 52 };
    if (obstacle.kind === 'trap') return { x: obstacle.x + 5, y: obstacle.y + 56, width: 90, height: 37 };
    return { x: obstacle.x + 10, y: obstacle.y + 25, width: 78, height: 69 };
}

function addScore(points) {
    run.score += points;
    if (mode !== 'practice' && run.score > run.best) {
        run.best = run.score;
        saveSetting(bestKey(), run.best);
    }
}

function burst(x, y, color) {
    for (let i = 0; i < 9; i++) {
        const angle = i * Math.PI * 2 / 9;
        run.sparks.push({ x, y, color, vx: Math.cos(angle) * 135, vy: Math.sin(angle) * 135, life: 0.32 });
    }
}

function update(dt) {
    if (mode === 'time') {
        run.time = Math.max(0, run.time - dt);
        if (run.time === 0) {
            updateHud();
            endRun(false);
            return;
        }
    }

    const direction = Number(pressed('down')) - Number(pressed('up'));
    run.y = Math.min(185, Math.max(40, run.y + direction * 235 * dt));
    run.jump = Math.max(0, run.jump - dt);
    run.flash = Math.max(0, run.flash - dt);
    run.animationTime += dt;
    for (const spark of run.sparks) {
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
        spark.life -= dt;
    }
    run.sparks = run.sparks.filter(spark => spark.life > 0);
    run.scroll = (run.scroll + run.speed * dt) % canvas.width;

    const { size, y } = playerPose();
    const hitbox = { x: playerX + 12, y: y + size * 0.75, width: size * 0.31, height: size * 0.16 };
    run.fireCooldown = Math.max(0, run.fireCooldown - dt);
    run.shotFlash = Math.max(0, run.shotFlash - dt);
    if (pressed('fire')) fire();
    const obstacle = run.obstacle;
    obstacle.x -= (run.speed + (enemies[obstacle.kind]?.speed ?? 0)) * dt;
    const bounds = obstacleBounds(obstacle);
    for (const shot of run.shots) {
        const distance = Math.min(shot.remaining, shot.weapon.speed * dt);
        if (!obstacle.destroyed && overlaps({ ...shot, width: shot.width + distance }, bounds)) {
            shot.spent = true;
            burst(bounds.x, shot.y, shot.weapon.color);
            obstacle.health -= shot.weapon.damage;
            if (obstacle.health <= 0) {
                obstacle.destroyed = true;
                if (!obstacle.hit) run.cleared++;
                if (obstacle.kind === 'zombie') run.zombies++;
                addScore(enemies[obstacle.kind]?.score ?? 2);
            }
        }
        shot.x += distance;
        shot.y += shot.verticalSpeed * dt;
        shot.remaining -= distance;
    }
    run.shots = run.shots.filter(shot => !shot.spent && shot.remaining > 0 && shot.x < canvas.width && shot.y > -10 && shot.y < canvas.height);
    if (run.pickup) {
        const pickup = run.pickup;
        pickup.x -= run.speed * dt;
        if (overlaps(hitbox, { ...pickup, width: 44, height: 44 })) {
            burst(pickup.x + 22, pickup.y + 22, powers[pickup.kind].color);
            if (pickup.kind === 'shield') run.shield = true;
            else {
                run.power = pickup.kind;
                run.charges = powers[pickup.kind].charges;
            }
            run.pickup = null;
        } else if (pickup.x < -44) {
            run.pickup = null;
        }
    }

    if (!obstacle.hit && !obstacle.destroyed && overlaps(hitbox, bounds)) {
        obstacle.hit = true;
        if (run.shield) {
            run.shield = false;
            run.flash = 0.5;
            burst(hitbox.x, hitbox.y, powers.shield.color);
        } else {
            run.flash = 0.65;
            if (mode !== 'practice') {
                run.health--;
                if (run.health === 0) {
                    run.jump = 0;
                    updateHud();
                    endRun(true);
                    return;
                }
            }
        }
    }

    if (obstacle.x < -100) {
        if (!obstacle.destroyed && !obstacle.hit) {
            addScore(1);
            run.cleared++;
        }
        if (mode === 'classic' && !obstacle.hit) run.speed = Math.min(690, run.speed + 16);
        const pattern = run.level ? run.level.pattern : ['stone', 'zombie', 'dog', 'trap', 'dragon'];
        run.obstaclesSeen++;
        const lanes = run.road.lanes;
        run.obstacle = makeObstacle(pattern[run.obstaclesSeen % pattern.length], lanes[Math.floor(Math.random() * lanes.length)]);
    }

    run.nextPickup -= dt;
    if (run.nextPickup <= 0 && !run.pickup) {
        const sequence = ['pistol', 'shotgun', 'shield', 'rifle'];
        const kind = sequence[run.pickupIndex % sequence.length];
        run.pickup = { kind, x: canvas.width, y: 218 + Math.floor(Math.random() * 90) };
        run.pickupIndex++;
        run.nextPickup = 5;
    }
    updateHud();
    if (run.level && run[run.level.metric] >= run.level.goal) completeMission();
}

function drawImage(image, x, y, width, height) {
    if (image.complete && image.naturalWidth) ctx.drawImage(image, x, y, width, height);
}

function shape(color, points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fill();
}

function drawDog() {
    const stride = Math.sin(run.animationTime * 17) * 17;
    shape('#473123', [[29, 41], [45, 45], [36 + stride, 66], [28 + stride, 66]]);
    shape('#68472e', [[64, 41], [78, 40], [75 - stride, 63], [66 - stride, 63]]);
    shape('#805438', [[16, 34], [28, 25], [48, 33], [76, 32], [93, 20], [87, 37], [70, 50], [38, 49], [21, 43], [8, 45], [7, 38]]);
    shape('#412d24', [[24, 33], [24, 17], [37, 30], [31, 39]]);
    ctx.fillStyle = '#ffd179';
    ctx.fillRect(18, 34, 4, 2);
}

function drawDragon() {
    const wing = Math.sin(run.animationTime * 12) * 24;
    shape('#3f2f58', [[49, 42], [68, 27 - wing], [110, 18 - wing], [94, 41], [75, 48]]);
    shape('#8d4350', [[16, 47], [29, 30], [47, 40], [66, 36], [86, 43], [114, 32], [95, 51], [68, 61], [40, 55], [27, 56], [10, 52]]);
    shape('#b66164', [[52, 43], [61, 13 - wing], [99, 7 - wing], [86, 28], [76, 28], [67, 48]]);
    shape('#d49566', [[29, 34], [35, 24], [38, 40]]);
    ctx.fillStyle = '#ffe1a5';
    ctx.fillRect(20, 46, 5, 2);
}

function drawObstacle(obstacle) {
    const { x, y, kind } = obstacle;
    if (kind === 'stone') {
        drawImage(stones[obstacle.image], x, y, 100, 100);
    } else if (kind === 'trap') {
        ctx.fillStyle = '#252c2b';
        ctx.fillRect(x + 4, y + 86, 92, 10);
        ctx.fillStyle = '#d6e0d7';
        for (let i = 0; i < 4; i++) {
            const base = x + 6 + i * 22;
            ctx.beginPath();
            ctx.moveTo(base, y + 89);
            ctx.lineTo(base + 11, y + 54);
            ctx.lineTo(base + 21, y + 89);
            ctx.fill();
        }
    } else if (kind === 'dog' || kind === 'dragon') {
        ctx.save();
        ctx.translate(x, obstacleY(obstacle));
        if (kind === 'dog') drawDog();
        else drawDragon();
        ctx.restore();
    } else {
        const stride = Math.sin(run.animationTime * 12) * 8;
        ctx.save();
        ctx.translate(x, y);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const limb = (color, width, ax, ay, bx, by, cx, cy) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.lineTo(cx, cy);
            ctx.stroke();
        };
        limb('#222324', 10, 56, 58, 62, 77, 52 - stride, 92);
        limb('#3e3a32', 11, 52, 58, 42, 77, 37 + stride, 92);
        limb('#292e26', 8, 50, 32, 29, 41, 16, 36);
        const jacket = ctx.createLinearGradient(28, 26, 67, 66);
        jacket.addColorStop(0, ['#8c8763', '#8d5a57', '#617b72', '#9b8c62'][obstacle.image]);
        jacket.addColorStop(1, '#353528');
        ctx.fillStyle = jacket;
        ctx.beginPath();
        ctx.moveTo(35, 25);
        ctx.quadraticCurveTo(55, 22, 62, 38);
        ctx.lineTo(64, 62);
        ctx.lineTo(45, 65);
        ctx.lineTo(36, 48);
        ctx.closePath();
        ctx.fill();
        limb(['#68674e', '#635250', '#445b59', '#755d42'][obstacle.image], 9, 46, 34, 32, 48, 20, 43 + stride * 0.25);
        limb('#a2a17b', 5, 24, 45, 16, 42 + stride * 0.25, 11, 43 + stride * 0.25);
        ctx.fillStyle = '#a1a382';
        ctx.beginPath();
        ctx.ellipse(35, 16, 9, 12, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#414738';
        ctx.fillRect(27, 15, 5, 3);
        ctx.fillRect(27, 22, 6, 2);
        if (obstacle.image === 3) {
            shape('#65584a', [[24, 13], [25, 7], [32, 3], [43, 6], [46, 14]]);
            shape('#5a5145', [[37, 29], [51, 28], [56, 41], [42, 46]]);
        }
        ctx.restore();
    }
}

function drawWeapon(kind, x, y, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const metal = ctx.createLinearGradient(0, -8, 0, 8);
    metal.addColorStop(0, '#c8d0d0');
    metal.addColorStop(0.35, '#718084');
    metal.addColorStop(1, '#262e30');
    if (kind === 'pistol') {
        shape('#524033', [[3, -1], [13, 0], [10, 12], [1, 12]]);
        shape(metal, [[0, -8], [23, -8], [26, -5], [25, 0], [0, 1]]);
    } else if (kind === 'shotgun') {
        shape('#9c633b', [[-12, -5], [3, -4], [11, 1], [0, 4], [-12, 9]]);
        shape(metal, [[1, -7], [45, -7], [46, -3], [13, -1], [8, 3], [1, 2]]);
        ctx.fillStyle = '#ad7449';
        ctx.fillRect(18, -2, 16, 4);
    } else {
        shape(metal, [[-8, -4], [3, -7], [16, -8], [21, -5], [46, -5], [46, -1], [28, 2], [20, 6], [4, 4], [-8, 6]]);
        shape('#232f36', [[8, 2], [19, 2], [16, 12], [10, 12]]);
        ctx.fillStyle = '#99d9ff';
        ctx.fillRect(14, -5, 13, 2);
    }
    ctx.restore();
}

function drawPickup({ x, y, kind }) {
    y += Math.sin(run.animationTime * 7) * 4;
    ctx.fillStyle = '#213f38';
    ctx.strokeStyle = powers[kind].color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(x + 22, y + 22, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (kind === 'shield') {
        shape('#e3f8a5', [[x + 12, y + 12], [x + 32, y + 12], [x + 30, y + 26], [x + 22, y + 33], [x + 14, y + 26]]);
        shape('#557d61', [[x + 22, y + 15], [x + 28, y + 15], [x + 27, y + 24], [x + 22, y + 29]]);
    } else {
        drawWeapon(kind, x + (kind === 'pistol' ? 12 : 10), y + 22, kind === 'pistol' ? 0.8 : 0.66);
    }
}

function drawLevelScenery() {
    ctx.fillStyle = run.road.tint + '78';
    ctx.fillRect(0, 440, canvas.width, 4);
    const markerOffset = run.scroll % 125;
    for (let x = -markerOffset; x < canvas.width; x += 125) {
        ctx.fillRect(x, 453, 48, run.road === roads[1] ? 5 : 2);
    }
    if (!run.level) return;
    ctx.fillStyle = run.level.tint;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const offset = (run.scroll / 4) % 250;
    if (selectedLevel === 1) {
        ctx.fillStyle = '#33271b8c';
        for (let x = -offset - 20; x < canvas.width; x += 250) {
            ctx.fillRect(x + 24, 114, 110, 62);
            for (let i = 0; i < 4; i++) ctx.fillRect(x + 24 + i * 30, 101, 20, 16);
            ctx.fillRect(x + 8, 78, 35, 98);
        }
    } else if (selectedLevel === 2) {
        ctx.fillStyle = '#fff4c3d9';
        ctx.beginPath();
        ctx.arc(784, 91, 36, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 18; i++) {
            ctx.fillRect((i * 137 + 38) % canvas.width, 20 + (i * 29) % 115, 2, 2);
        }
    }
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawImage(background, -run.scroll, 0, canvas.width, canvas.height);
    drawImage(background, canvas.width - run.scroll, 0, canvas.width, canvas.height);
    drawLevelScenery();
    if (!run.obstacle.destroyed) drawObstacle(run.obstacle);
    if (run.pickup) drawPickup(run.pickup);
    for (const shot of run.shots) {
        ctx.fillStyle = shot.weapon.color;
        if (shot.power) {
            const trail = shot.power === 'rifle' ? 46 : shot.width;
            ctx.globalAlpha = 0.4;
            ctx.fillRect(shot.x - trail, shot.y + 2, trail, shot.power === 'rifle' ? 8 : 4);
            ctx.globalAlpha = 1;
            ctx.fillRect(shot.x - 5, shot.y + 3, shot.width, shot.power === 'rifle' ? 5 : 3);
            continue;
        }
        ctx.fillRect(shot.x, shot.y + 3, 23, 3);
        ctx.beginPath();
        ctx.moveTo(shot.x + 22, shot.y);
        ctx.lineTo(shot.x + 30, shot.y + 4);
        ctx.lineTo(shot.x + 22, shot.y + 8);
        ctx.closePath();
        ctx.fill();
    }
    for (const spark of run.sparks) {
        ctx.globalAlpha = spark.life / 0.32;
        ctx.fillStyle = spark.color;
        ctx.fillRect(spark.x, spark.y, 5, 5);
    }
    ctx.globalAlpha = 1;

    const { y, size } = playerPose();
    let animation = 'Run';
    if (state === 'menu') animation = 'Idle';
    else if (state === 'over' && run.time > 0) animation = 'Dead';
    else if (run.jump > 0) animation = 'Jump';

    const elapsedFrames = Math.floor(run.animationTime * 24);
    const frame = animation === 'Dead' || animation === 'Jump'
        ? Math.min(14, elapsedFrames)
        : elapsedFrames % 15;
    if (run.flash > 0) ctx.globalAlpha = 0.45 + Math.abs(Math.cos(run.flash * 24)) * 0.55;
    ctx.filter = characters[run.character] || 'none';
    drawImage(sprites[animation][frame], playerX, y, size, size);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    const heldWeapon = run.shotFlash > 0 ? run.firedWeapon : run.power;
    if (heldWeapon && state !== 'over') {
        const kick = run.shotFlash > 0 ? run.shotFlash * (heldWeapon === 'shotgun' ? 110 : 65) : 0;
        drawWeapon(heldWeapon, playerX + size * 0.43 - kick, y + size * 0.82 + 4);
        if (run.shotFlash > 0) {
            const muzzle = weaponMuzzle(heldWeapon, size, y);
            const reach = heldWeapon === 'shotgun' ? 29 : 19;
            ctx.globalAlpha = Math.min(1, run.shotFlash * 11);
            shape(powers[heldWeapon].color, [[muzzle.x - kick, muzzle.y], [muzzle.x + 12, muzzle.y - 9], [muzzle.x + 16, muzzle.y - 3], [muzzle.x + reach, muzzle.y], [muzzle.x + 13, muzzle.y + 4], [muzzle.x + 9, muzzle.y + 9]]);
            ctx.globalAlpha = 1;
        }
    } else if (run.fireCooldown > 0.08 && (state === 'playing' || state === 'paused')) {
        const x = playerX + size * 0.44;
        const gripY = y + size * 0.82;
        const recoil = run.fireCooldown > 0.18 ? 7 : 0;
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#7a4b31';
        ctx.beginPath();
        ctx.moveTo(x - recoil, gripY - 21);
        ctx.quadraticCurveTo(x + 27 - recoil, gripY, x - recoil, gripY + 21);
        ctx.stroke();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffe8ac';
        ctx.beginPath();
        ctx.moveTo(x - recoil, gripY - 21);
        ctx.lineTo(x - recoil * 2, gripY);
        ctx.lineTo(x - recoil, gripY + 21);
        ctx.stroke();
    }
}

function loop(now) {
    const dt = previousTime === undefined ? 0 : Math.min((now - previousTime) / 1000, 0.05);
    previousTime = now;
    if (state === 'playing') update(dt);
    else if (state === 'menu' || state === 'over') run.animationTime += dt;
    draw();
    requestAnimationFrame(loop);
}

function updateModeDescription() {
    ui.description.textContent = modes[ui.mode.value].description;
    ui['practice-setting'].hidden = ui.mode.value !== 'practice';
    ui.route.hidden = ui.mode.value !== 'campaign';
    for (const [index, button] of Array.from(ui.route.children).entries()) {
        button.disabled = index > unlockedLevel;
        button.setAttribute('aria-pressed', String(index === selectedLevel));
    }
    if (ui.mode.value === 'campaign') ui.description.textContent = levels[selectedLevel].mission;
    for (const [index, button] of Array.from(ui.roads.children).entries()) {
        button.setAttribute('aria-pressed', String(index === selectedRoad));
    }
}

function refreshMenu() {
    mode = ui.mode.value;
    run = makeRun();
    updateModeDescription();
    updateHud();
}

function chooseRoute(setChoice) {
    if (state !== 'menu') return;
    setChoice();
    refreshMenu();
}

for (const [index, level] of levels.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = level.name;
    button.addEventListener('click', () => chooseRoute(() => { selectedLevel = index; }));
    ui.route.append(button);
}

for (const [index, road] of roads.entries()) {
    const button = document.createElement('button');
    const detail = document.createElement('small');
    button.type = 'button';
    button.textContent = road.name;
    detail.textContent = road.detail;
    button.append(detail);
    button.addEventListener('click', () => chooseRoute(() => { selectedRoad = index; }));
    ui.roads.append(button);
}

ui.mode.addEventListener('change', () => { if (state === 'menu') refreshMenu(); });
ui.character.addEventListener('change', () => { if (state === 'menu') refreshMenu(); });
ui.start.addEventListener('click', () => {
    if (state === 'paused') togglePause();
    else {
        if (state === 'complete' && selectedLevel < levels.length - 1) selectedLevel++;
        startRun();
    }
});
ui.pause.addEventListener('click', togglePause);
ui.restart.addEventListener('click', startRun);
ui.modes.addEventListener('click', () => {
    refreshMenu();
    setState('menu');
    ui.mode.focus({ preventScroll: true });
});
ui.mute.addEventListener('click', () => {
    muted = !muted;
    saveSetting('muted', muted);
    updateMute();
});

document.addEventListener('keydown', event => {
    if (event.code === 'Escape' && (state === 'playing' || state === 'paused')) {
        event.preventDefault();
        if (!event.repeat) togglePause();
        return;
    }
    if (state !== 'playing' || !keyActions[event.code]) return;
    if (event.code === 'Space' && event.target.closest('button, select')) return;
    event.preventDefault();
    held.add(event.code);
    if (event.code === 'Space' && !event.repeat) jump();
    if (event.code === 'KeyF' && !event.repeat) fire();
});
document.addEventListener('keyup', event => held.delete(event.code));

for (const button of controls) {
    button.addEventListener('pointerdown', event => {
        if (state !== 'playing' || event.button !== 0) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        activePointers.set(event.pointerId, button.dataset.control);
        if (button.dataset.control === 'jump') jump();
        if (button.dataset.control === 'fire') fire();
    });
    for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        button.addEventListener(eventName, event => activePointers.delete(event.pointerId));
    }
    button.addEventListener('click', event => {
        if (event.detail === 0 && button.dataset.control === 'jump') jump();
        if (event.detail === 0 && button.dataset.control === 'fire') fire();
    });
}

window.addEventListener('blur', () => {
    if (state === 'playing') setState('paused');
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') setState('paused');
});

refreshMenu();
updateMute();
requestAnimationFrame(loop);
