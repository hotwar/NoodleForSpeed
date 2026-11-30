import {
    STEP_MS, MAX_PLAYERS, INPUT, COLORS, FOODS, THROW_SPEED, clamp, movePlayer, firstImpact
} from './shared.js';
import { createRenderer } from './render.js';

const $ = id => document.getElementById(id);
const renderer = createRenderer($('field'));
const movementKeys = new Map([
    ['ArrowUp', INPUT.up], ['KeyW', INPUT.up], ['ArrowDown', INPUT.down], ['KeyS', INPUT.down],
    ['ArrowLeft', INPUT.left], ['KeyA', INPUT.left], ['ArrowRight', INPUT.right], ['KeyD', INPUT.right]
]);
const pointerIsCoarse = matchMedia('(pointer: coarse)');
const keys = new Set();
const buffered = [];
const pendingInputs = [];
const localThrows = new Map();
const resolvedThrows = new Map();
const departingThrows = new Map();
let queuedEvents = [];
let effects = [];
let selectedColor = 0;
let selfId = null;
let socket;
let reconnectAttempts = 0;
let pingTimer;
let lastMessage = 0;
let state;
let predicted;
let correction = { x: 0, y: 0 };
let seq = 0;
let renderTick = 0;
let finger;
let touchMask = 0;
let throwPressed = false;
let accumulator = 0;
let lastFrame = performance.now();
let lastRanking = '';
let joining = false;
let retryingRound = false;
let lastHud = {};

function notice(text) {
    $('notice').textContent = text;
    $('notice').hidden = !text;
}

function online(value, message) {
    $('status-dot').classList.toggle('online', value);
    $('connection').textContent = message;
    $('join').disabled = !value || joining;
}

function selectColor(index, focus = false) {
    selectedColor = (index + COLORS.length) % COLORS.length;
    for (const [i, option] of [...$('palette').children].entries()) {
        const selected = i === selectedColor;
        option.setAttribute('aria-checked', selected);
        option.tabIndex = selected ? 0 : -1;
    }
    if (focus) $('palette').children[selectedColor].focus();
}

COLORS.forEach(([name, color], index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-label', name);
    button.title = name;
    const face = document.createElement('span');
    face.className = 'face';
    face.style.setProperty('--color', color);
    button.append(face);
    button.addEventListener('click', () => selectColor(index));
    $('palette').append(button);
});
$('palette').setAttribute('role', 'radiogroup');
$('palette').setAttribute('aria-label', '角色颜色');
$('palette').addEventListener('keydown', event => {
    const direction = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    selectColor(selectedColor + direction, true);
});
try {
    $('name').value = localStorage.getItem('market-name') || '';
    selectColor(Number(localStorage.getItem('market-color')) || 0);
} catch {
    selectColor(0);
}

fetch('/api/lan').then(response => response.json()).then(({ addresses }) => {
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    const address = local ? addresses[0] : location.origin;
    if (address) {
        $('address').value = address;
        $('address-block').hidden = false;
    }
}).catch(() => {});
$('copy').addEventListener('click', async () => {
    const address = $('address');
    let copied = false;
    try {
        if (navigator.clipboard) {
            await navigator.clipboard.writeText(address.value);
            copied = true;
        }
    } catch {
        // http:// LAN pages can fall back to selecting the address.
    }
    if (!copied) {
        address.focus();
        address.select();
        address.setSelectionRange(0, address.value.length);
        copied = document.execCommand('copy');
    }
    $('copy').textContent = copied ? '已复制' : '已选中';
    setTimeout(() => { $('copy').textContent = '复制'; }, 1300);
});

function send(message) {
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 16 * 1024) return false;
    socket.send(JSON.stringify(message));
    return true;
}

$('join-form').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('name').value.trim();
    if (!send({ kind: 'join', name, color: selectedColor })) return;
    joining = true;
    $('join').disabled = true;
    notice('');
    try {
        localStorage.setItem('market-name', name);
        localStorage.setItem('market-color', selectedColor);
    } catch {}
});
$('restart').addEventListener('click', () => {
    retryingRound = send({ kind: 'restart' });
    $('restart').disabled = retryingRound;
});

function clearControls() {
    keys.clear();
    throwPressed = false;
    finger = undefined;
    touchMask = 0;
    $('stick-knob').style.transform = '';
}

function resetRound() {
    buffered.length = 0;
    pendingInputs.length = 0;
    localThrows.clear();
    resolvedThrows.clear();
    departingThrows.clear();
    queuedEvents = [];
    effects = [];
    predicted = undefined;
    renderTick = 0;
    accumulator = 0;
    correction = { x: 0, y: 0 };
    retryingRound = false;
    $('restart').disabled = false;
    clearControls();
}

function connect() {
    const client = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/play`);
    socket = client;
    client.addEventListener('open', () => {
        reconnectAttempts = 0;
        lastMessage = performance.now();
        online(true, '局域网已连接');
        clearInterval(pingTimer);
        const ping = () => {
            if (performance.now() - lastMessage > 11000) client.close();
            else send({ kind: 'ping', time: performance.now() });
        };
        pingTimer = setInterval(ping, 2000);
        ping();
    });
    client.addEventListener('message', event => {
        lastMessage = performance.now();
        const message = JSON.parse(event.data);
        switch (message.kind) {
            case 'joined':
                selfId = message.id;
                joining = false;
                notice('');
                break;
            case 'lobby': {
                updateCount(message.count);
                const badge = $('backend-version');
                const label = message.version ? `后端 v${message.version}` : '后端版本未知';
                if (badge.textContent !== label) badge.textContent = label;
                break;
            }
            case 'state':
                receiveState(message, lastMessage);
                break;
            case 'pong':
                online(true, `局域网 · ${Math.max(1, Math.round(performance.now() - message.time))} ms`);
                break;
            case 'error':
                joining = false;
                $('join').disabled = false;
                notice(message.message);
                break;
        }
    });
    client.addEventListener('close', () => {
        clearInterval(pingTimer);
        if (selfId !== null || joining) notice('联机已中断。连接恢复后可重新加入。');
        joining = false;
        selfId = null;
        state = undefined;
        resetRound();
        showScreen();
        updateCount(0);
        online(false, '正在重连');
        $('backend-version').textContent = '后端未连接';
        const wait = Math.min(5000, 450 * 2 ** reconnectAttempts++);
        setTimeout(connect, wait);
    });
    client.addEventListener('error', () => client.close());
}

function updateCount(count) {
    const value = `${count} / ${MAX_PLAYERS} 人`;
    if ($('people').textContent !== value) $('people').textContent = value;
}

function showScreen() {
    const playing = Boolean(state && selfId !== null && state.players.some(player => player.id === selfId));
    $('lobby').hidden = playing;
    $('hud').hidden = !playing;
    $('touch').hidden = !playing || state.phase !== 'playing' || !pointerIsCoarse.matches;
    $('result-shade').hidden = !playing || state.phase !== 'ended';
}

function receiveState(message, now) {
    updateCount(message.count);
    if (selfId === null) return;
    if (state && message.tick < state.tick) return;
    const own = message.players.find(player => player.id === selfId);
    if (!own) return;

    const newRound = state?.round !== message.round;
    const phaseChanged = state?.phase !== message.phase;
    if (newRound) resetRound();
    if (phaseChanged && message.phase === 'ended') clearControls();

    message.arrivedAt = now;
    message.playerById = new Map(message.players.map(player => [player.id, player]));
    message.flightById = new Map(message.projectiles.map(flight => [flight.id, flight]));
    const previous = buffered.at(-1);
    if (previous?.tick === message.tick) buffered.pop();
    buffered.push(message);
    if (buffered.length > 16) buffered.shift();
    state = message;
    reconcile(own);

    for (const event of message.events) {
        const ownEvent = event.player === selfId || event.id?.startsWith(selfId + ':');
        if (ownEvent) {
            presentEvent(event, now);
            if (event.id) {
                localThrows.delete(event.id);
                resolvedThrows.set(event.id, message.tick);
            }
        } else {
            queuedEvents.push({ ...event, tick: message.tick });
        }
    }
    for (const [id, flight] of localThrows) {
        if (flight.seq <= own.ack && !message.flightById.has(id)) {
            localThrows.delete(id);
            resolvedThrows.set(id, message.tick);
        }
    }
    for (const [id, tick] of resolvedThrows) if (tick <= buffered[0].tick) resolvedThrows.delete(id);

    if (newRound || phaseChanged) showScreen();
    updateHud(own);
}

function reconcile(own) {
    // Replay only inputs the host has not acknowledged yet.
    while (pendingInputs.length && pendingInputs[0].seq <= own.ack) pendingInputs.shift();
    if (state.phase !== 'playing') pendingInputs.length = 0;
    const next = { ...own, bag: [...own.bag] };
    for (const input of pendingInputs) {
        movePlayer(next, input.mask);
        if (input.mask & INPUT.throw) next.bag.pop();
    }
    if (predicted) {
        correction.x += predicted.x - next.x;
        correction.y += predicted.y - next.y;
        if (Math.hypot(correction.x, correction.y) > 48) correction = { x: 0, y: 0 };
    }
    predicted = next;
}

function updateHud(own) {
    const seconds = Math.max(0, Math.ceil((state.endTick - state.tick) / 60));
    const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (lastHud.clock !== clock) $('clock').textContent = clock;
    if (lastHud.score !== own.score) $('score').textContent = own.score;
    lastHud = { clock, score: own.score };
    updateBag();
    const ranked = [...state.players].sort((a, b) => b.score - a.score || a.id - b.id);
    const signature = JSON.stringify(ranked.map(player => [player.id, player.score]));
    if (lastRanking !== signature) {
        lastRanking = signature;
        $('scores').replaceChildren(...ranked.map(player => {
            const row = document.createElement('li');
            if (player.id === selfId) row.className = 'self';
            const swatch = document.createElement('span');
            swatch.style.backgroundColor = COLORS[player.color][1];
            const name = document.createElement('span');
            name.textContent = player.name;
            const score = document.createElement('strong');
            score.textContent = player.score;
            row.append(swatch, name, score);
            return row;
        }));
    }
    if (state.phase === 'ended') {
        const leaders = ranked.filter(player => player.score === ranked[0].score).map(player => player.name);
        $('result-text').textContent = `你获得了 ${own.score} 金币。\n${leaders.length === 1 ? '第一名' : '并列第一'}  ${leaders.join('、')}`;
    }
}

function updateBag() {
    for (let i = 0; i < 2; i++) {
        const slot = $('slot-' + i);
        const type = FOODS[predicted.bag[i]];
        const icon = type?.[1] ?? '·';
        if (slot.textContent !== icon) {
            slot.textContent = icon;
            slot.title = type?.[0] ?? '空位';
        }
    }
}

function isPlaying() {
    return predicted && state?.phase === 'playing';
}

window.addEventListener('keydown', event => {
    if (!isPlaying() || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) throwPressed = true;
    } else if (movementKeys.has(event.code)) {
        event.preventDefault();
        keys.add(event.code);
    }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearControls);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearControls(); });
pointerIsCoarse.addEventListener('change', showScreen);

function nudgeStick(event) {
    const rect = $('stick').getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    const scale = Math.min(1, 32 / (Math.hypot(x, y) || 1));
    $('stick-knob').style.transform = `translate(${x * scale}px, ${y * scale}px)`;
    const threshold = Math.max(8, Math.hypot(x, y) * .30);
    touchMask = (x > threshold ? INPUT.right : 0) | (x < -threshold ? INPUT.left : 0) |
        (y > threshold ? INPUT.down : 0) | (y < -threshold ? INPUT.up : 0);
}
$('stick').addEventListener('pointerdown', event => {
    if (finger !== undefined) return;
    finger = event.pointerId;
    $('stick').setPointerCapture(finger);
    nudgeStick(event);
});
$('stick').addEventListener('pointermove', event => { if (event.pointerId === finger) nudgeStick(event); });
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    $('stick').addEventListener(type, event => {
        if (event.pointerId !== finger) return;
        finger = undefined;
        touchMask = 0;
        $('stick-knob').style.transform = '';
    });
}
$('toss').addEventListener('pointerdown', event => {
    event.preventDefault();
    if (isPlaying()) throwPressed = true;
});

function simulateInput(move, now) {
    const mask = move | (throwPressed ? INPUT.throw : 0);
    if (!mask) return;
    const input = { kind: 'input', round: state.round, seq: seq + 1, mask };
    if (pendingInputs.length >= 32 || !send(input)) return;
    seq = input.seq;
    pendingInputs.push(input);
    movePlayer(predicted, mask);
    throwPressed = false;
    if (!(mask & INPUT.throw) || !predicted.bag.length) return;
    const id = `${selfId}:${seq}`;
    localThrows.set(id, {
        id, seq, type: predicted.bag.pop(), x: predicted.x, y: predicted.y,
        dx: predicted.dx, dy: predicted.dy, birth: now
    });
    updateBag();
}

function fly(flight, distance) {
    return { ...flight, x: flight.x + flight.dx * distance, y: flight.y + flight.dy * distance };
}

function presentEvent(event, now) {
    if (event.kind !== 'exit') {
        effects.push({ ...event, birth: now });
        return;
    }
    const predictedFlight = localThrows.get(event.id);
    let lead = 0;
    if (predictedFlight) {
        const position = fly(predictedFlight, THROW_SPEED * (1 + (now - predictedFlight.birth) / STEP_MS));
        lead = Math.max(0, (position.x - event.x) * event.dx + (position.y - event.y) * event.dy);
    }
    departingThrows.set(event.id, { ...event, birth: now - lead / THROW_SPEED * STEP_MS });
}

function appendDepartingThrows(projectiles, view, now) {
    // Keep the food and its entire trail visible until they leave this canvas.
    const margin = 32;
    for (const [id, flight] of departingThrows) {
        const position = fly(flight, (now - flight.birth) / STEP_MS * THROW_SPEED);
        const { x, y, dx, dy } = position;
        if ((dx > 0 && x > view.right + margin) || (dx < 0 && x < view.left - margin) ||
            (dy > 0 && y > view.bottom + margin) || (dy < 0 && y < view.top - margin)) {
            departingThrows.delete(id);
        } else {
            projectiles.push(position);
        }
    }
}

function animateLocalThrows(now) {
    const result = [];
    for (const flight of localThrows.values()) {
        const distance = THROW_SPEED * (1 + (now - flight.birth) / STEP_MS);
        const hit = firstImpact(flight, distance, state.customers);
        result.push(fly(flight, hit?.distance ?? distance));
    }
    return result;
}

function interpolate(entity, next, ratio) {
    if (!next) return entity;
    return {
        ...entity, x: entity.x + (next.x - entity.x) * ratio, y: entity.y + (next.y - entity.y) * ratio
    };
}

function sampleScene(now) {
    // A few frames of history smooth out uneven arrival times for remote players.
    const target = state.tick + Math.min(3, (now - state.arrivedAt) / STEP_MS) - 3;
    renderTick = Math.max(renderTick, target);
    const afterIndex = buffered.findIndex(snapshot => snapshot.tick > renderTick);
    const before = afterIndex === -1 ? buffered.at(-1) : buffered[Math.max(0, afterIndex - 1)];
    const after = afterIndex > 0 ? buffered[afterIndex] : before;
    const interval = after.tick - before.tick;
    const elapsed = interval ? clamp(renderTick - before.tick, 0, interval) : 0;
    const ratio = interval ? elapsed / interval : 0;
    const players = before.players.filter(player => player.id !== selfId)
        .map(player => interpolate(player, after.playerById.get(player.id), ratio));
    const projectiles = before.projectiles.filter(flight =>
        !localThrows.has(flight.id) && !resolvedThrows.has(flight.id)
    ).map(flight => {
        const next = after.flightById.get(flight.id);
        if (next) return interpolate(flight, next, ratio);
        const terminal = queuedEvents.find(event => event.id === flight.id);
        if (terminal) return interpolate(flight, terminal, ratio);
        return fly(flight, elapsed * THROW_SPEED);
    });
    return { food: before.food, customers: before.customers, players, projectiles };
}

function frame(now) {
    const elapsed = Math.min(5 * STEP_MS, now - lastFrame);
    lastFrame = now;
    if (state && predicted) {
        let move = touchMask;
        for (const key of keys) move |= movementKeys.get(key);
        accumulator += elapsed;
        while (accumulator >= STEP_MS) {
            if (isPlaying()) simulateInput(move, now);
            accumulator -= STEP_MS;
        }
        const decay = Math.exp(-elapsed / 60);
        correction.x *= decay;
        correction.y *= decay;
        const view = { ...predicted, x: predicted.x + correction.x, y: predicted.y + correction.y };
        if (isPlaying()) movePlayer(view, move, accumulator / STEP_MS);
        const viewport = renderer.viewport(view);
        const scene = sampleScene(now);
        scene.projectiles.push(...animateLocalThrows(now));
        queuedEvents = queuedEvents.filter(event => {
            if (event.tick > renderTick) return true;
            presentEvent(event, now);
            return false;
        });
        appendDepartingThrows(scene.projectiles, viewport, now);
        effects = effects.filter(effect => now - effect.birth < 850);
        renderer.draw(scene, view, effects, now, selectedColor, viewport);
    } else {
        renderer.draw(undefined, undefined, [], now, selectedColor, renderer.viewport());
    }
    requestAnimationFrame(frame);
}

connect();
requestAnimationFrame(frame);
