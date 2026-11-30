import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { WebSocket, WebSocketServer } from 'ws';
import {
    WORLD, STEP_MS, ROUND_TICKS, MAX_PLAYERS, INPUT, THROW_SPEED,
    COLORS, FOODS, movePlayer, firstImpact
} from './shared.js';

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT ?? 3000);
const { version } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'));
const PICKUP_COUNT = 30;
const CUSTOMER_COUNT = 8;
const MAX_QUEUED_INPUTS = 30;
const ITEM_RADIUS_SQUARED = 34 ** 2;
const DELIVERY_RADIUS_SQUARED = 53 ** 2;
const random = length => Math.floor(Math.random() * length);
const distanceSquared = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

const players = new Map();
const food = [];
const customers = [];
const projectiles = [];
const events = [];
let entityId = 0;
let round = 0;
let playerId = 0;
let tick = 0;
let endTick = 0;
let phase = 'waiting';

const assets = new Map(await Promise.all([
    ['/', 'index.html', 'text/html'],
    ['/style.css', 'style.css', 'text/css'],
    ['/client.js', 'client.js', 'text/javascript'],
    ['/render.js', 'render.js', 'text/javascript'],
    ['/shared.js', 'shared.js', 'text/javascript']
].map(async ([route, file, type]) => [
    route, { type, data: await readFile(new URL(file, import.meta.url)) }
])));

function lanAddresses(port) {
    return Object.values(networkInterfaces()).flat()
        .filter(entry => entry.family === 'IPv4' && !entry.internal)
        .map(entry => `http://${entry.address}:${port}`);
}

const server = createServer((request, response) => {
    const route = request.url.split('?')[0];
    const asset = assets.get(route);
    const canRead = request.method === 'GET' || request.method === 'HEAD';
    if (canRead && (route === '/api/lan' || route === '/api/version')) {
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        const data = route === '/api/version' ? { version } : { addresses: lanAddresses(server.address().port) };
        response.end(JSON.stringify(data));
    } else if (canRead && asset) {
        response.writeHead(200, {
            'Content-Type': asset.type + '; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff'
        });
        response.end(asset.data);
    } else {
        response.writeHead(404).end();
    }
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 512, perMessageDeflate: false });
server.on('upgrade', (request, socket, head) => {
    // 只有从游戏页面同源发起的浏览器连接才可进入房间。
    if (request.url !== '/play' ||
        (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
    }
    sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws));
});

function pointAwayFrom(occupied, spacing) {
    let bestPoint;
    let bestDistance = -1;
    for (let attempt = 0; attempt < 48; attempt++) {
        const point = { x: 85 + random(WORLD.width - 170), y: 85 + random(WORLD.height - 170) };
        let clearance = Infinity;
        for (const entity of occupied) clearance = Math.min(clearance, distanceSquared(point, entity));
        if (clearance >= spacing ** 2) return point;
        if (clearance > bestDistance) {
            bestDistance = clearance;
            bestPoint = point;
        }
    }
    return bestPoint;
}

function resetPlayer(player, occupied) {
    Object.assign(player, pointAwayFrom(occupied, 125), { score: 0, dx: 0, dy: 1 });
    player.bag.length = 0;
    player.ack = player.received;
    player.inputs.length = 0;
}

function addFood(type = random(FOODS.length)) {
    food.push({ id: ++entityId, type, ...pointAwayFrom([...food, ...customers, ...players.values()], 50) });
}

function chooseOrder(exclude = -1) {
    const availableTypes = [...new Set(food.map(item => item.type))].filter(type => type !== exclude);
    if (availableTypes.length) return availableTypes[random(availableTypes.length)];
    const index = random(FOODS.length - (exclude >= 0 ? 1 : 0));
    return exclude >= 0 && index >= exclude ? index + 1 : index;
}

function addCustomer() {
    customers.push({
        id: ++entityId, face: random(8), type: chooseOrder(), activeAt: tick,
        ...pointAwayFrom([...customers, ...players.values(), ...food], 95)
    });
}

function startRound() {
    round++;
    endTick = tick + ROUND_TICKS;
    phase = 'playing';
    food.length = 0;
    customers.length = 0;
    events.length = 0;
    projectiles.length = 0;
    const placed = [];
    for (const player of players.values()) {
        resetPlayer(player, placed);
        placed.push(player);
    }
    for (let i = 0; i < PICKUP_COUNT; i++) addFood(i < FOODS.length ? i : undefined);
    for (let i = 0; i < CUSTOMER_COUNT; i++) addCustomer();
}

function throwFood(player, seq) {
    if (!player.bag.length) return;
    projectiles.push({
        id: `${player.id}:${seq}`, owner: player.id, seq, type: player.bag.pop(),
        x: player.x, y: player.y, dx: player.dx, dy: player.dy
    });
}

function collectAndDeliver(player) {
    for (let i = 0; i < food.length && player.bag.length < 2; i++) {
        if (distanceSquared(player, food[i]) > ITEM_RADIUS_SQUARED) continue;
        const [item] = food.splice(i--, 1);
        player.bag.push(item.type);
        addFood();
    }
    for (const customer of customers) {
        if (customer.activeAt > tick || distanceSquared(player, customer) > DELIVERY_RADIUS_SQUARED) continue;
        const bagIndex = player.bag.indexOf(customer.type);
        if (bagIndex < 0) continue;

        player.bag.splice(bagIndex, 1);
        player.score += 10;
        customer.activeAt = tick + 54;
        events.push({ kind: 'delivery', player: player.id, x: customer.x, y: customer.y });
    }
}

function advanceProjectiles(activeCustomers) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
        const projectile = projectiles[i];
        const hit = firstImpact(projectile, THROW_SPEED, activeCustomers);
        const travel = hit?.distance ?? THROW_SPEED;
        projectile.x += projectile.dx * travel;
        projectile.y += projectile.dy * travel;

        const { id, type, x, y, dx, dy } = projectile;
        if (hit) {
            hit.customer.type = chooseOrder(hit.customer.type);
            events.push({ kind: 'impact', id, type, x, y });
            projectiles.splice(i, 1);
        } else if (x < 0 || x > WORLD.width || y < 0 || y > WORLD.height) {
            // Each browser finishes drawing the flight through its own viewport margins.
            events.push({ kind: 'exit', id, type, x, y, dx, dy });
            projectiles.splice(i, 1);
        }
    }
}

function step() {
    tick++;
    if (phase !== 'playing') return;
    if (tick >= endTick) {
        phase = 'ended';
        projectiles.length = 0;
        return;
    }
    for (const player of players.values()) {
        const input = player.inputs.shift();
        if (input) {
            movePlayer(player, input.mask);
            if (input.mask & INPUT.throw) throwFood(player, input.seq);
            player.ack = input.seq;
        }
        collectAndDeliver(player);
    }
    for (const customer of customers) {
        if (customer.activeAt === tick) {
            Object.assign(customer, pointAwayFrom([...food, ...customers, ...players.values()], 95));
            customer.type = chooseOrder();
        }
    }
    advanceProjectiles(customers.filter(customer => customer.activeAt <= tick));
}

function send(ws, data) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 128 * 1024) {
        ws.terminate();
        return;
    }
    ws.send(typeof data === 'string' ? data : JSON.stringify(data));
}

function snapshot() {
    const data = players.size ? JSON.stringify({
        kind: 'state', phase, round, tick, endTick, count: players.size,
        players: [...players.values()].map(({ id, name, color, x, y, dx, dy, bag, score, ack }) =>
            ({ id, name, color, x, y, dx, dy, bag, score, ack })),
        food, customers: customers.filter(customer => customer.activeAt <= tick), projectiles, events
    }) : null;
    for (const ws of sockets.clients) {
        if (ws.player && data) send(ws, data);
        if (!ws.player && ws.lobbyCount !== players.size) snapshotToLobby(ws);
    }
    events.length = 0;
}

function join(ws, message) {
    if (ws.player) return;
    if (players.size >= MAX_PLAYERS) {
        send(ws, { kind: 'error', message: '房间已满（最多 8 人）。' });
        return;
    }
    if (!Number.isInteger(message.color) || !COLORS[message.color]) return;

    const id = ++playerId;
    const rawName = typeof message.name === 'string' ? message.name.slice(0, 60) : '';
    const name = [...rawName.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, 12).join('') || `玩家 ${id}`;
    const player = { id, name, color: message.color, bag: [], inputs: [], ack: 0, received: 0 };
    resetPlayer(player, [...players.values(), ...customers, ...food]);
    ws.player = player;
    players.set(id, player);
    if (phase === 'waiting') startRound();
    send(ws, { kind: 'joined', id });
    snapshot();
}

sockets.on('connection', ws => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, binary) => {
        if (binary) return;
        let message;
        try { message = JSON.parse(data.toString()); } catch { return; }
        if (!message || typeof message !== 'object') return;

        if (message.kind === 'join') join(ws, message);
        if (message.kind === 'ping' && Number.isFinite(message.time)) send(ws, { kind: 'pong', time: message.time });

        const player = ws.player;
        if (!player) return;
        if (message.kind === 'restart' && phase === 'ended') startRound();
        if (message.kind !== 'input' || phase !== 'playing' || message.round !== round) return;
        const { seq, mask } = message;
        if (!Number.isSafeInteger(seq) || seq <= player.received || !Number.isInteger(mask) || mask < 0 || mask > 31) return;
        player.received = seq;
        if (player.inputs.length >= MAX_QUEUED_INPUTS) {
            // Catch up after a brief network stall without stacking half a second of movement.
            player.inputs.splice(0, player.inputs.length - 3);
        }
        player.inputs.push({ seq, mask });
    });
    ws.on('close', () => {
        if (!ws.player) return;
        players.delete(ws.player.id);
        if (players.size === 0) {
            phase = 'waiting';
            endTick = tick;
            food.length = customers.length = projectiles.length = events.length = 0;
        }
        snapshot();
    });
    snapshotToLobby(ws);
});

function snapshotToLobby(ws) {
    ws.lobbyCount = players.size;
    send(ws, { kind: 'lobby', count: players.size, version });
}

const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
        if (!ws.alive) {
            ws.terminate();
            continue;
        }
        ws.alive = false;
        ws.ping();
    }
}, 10000);
heartbeat.unref();

let lastUpdate = performance.now();
let lag = 0;
let lastSnapshot = 0;
const simulation = setInterval(() => {
    const now = performance.now();
    lag += Math.min(now - lastUpdate, STEP_MS * 5);
    lastUpdate = now;
    while (lag >= STEP_MS) {
        step();
        lag -= STEP_MS;
    }
    if (tick - lastSnapshot >= 2) {
        lastSnapshot = tick;
        snapshot();
    }
}, 4);
simulation.unref();

server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用。可以用 PORT=3001 npm start 更换端口。` : error);
    process.exitCode = 1;
});
server.listen(PORT, HOST, () => {
    const { port } = server.address();
    for (const address of [`http://127.0.0.1:${port}`, ...lanAddresses(port)]) console.log(address);
    console.log(`NoodleForSpeed 后端 v${version}`);
});
