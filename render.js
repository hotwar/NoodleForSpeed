import { COLORS, FOODS, WORLD, clamp } from './shared.js';

const EXPRESSIONS = ['😀', '😋', '😺', '😊', '😄', '😎', '🤩', '😉'];
const preview = {
    players: [
        { id: 1, name: '芒果', color: 0, x: 833, y: 535, dx: 1, dy: 0 },
        { id: 2, name: '薄荷', color: 2, x: 1175, y: 450, dx: -1, dy: 0 }
    ],
    customers: [
        { id: 1, x: 1033, y: 352, type: 3, face: 1 },
        { id: 2, x: 1240, y: 616, type: 5, face: 6 },
        { id: 3, x: 755, y: 675, type: 1, face: 3 }
    ],
    food: [
        { x: 874, y: 364, type: 5 }, { x: 1213, y: 313, type: 2 },
        { x: 985, y: 565, type: 0 }, { x: 1080, y: 700, type: 22 },
        { x: 1331, y: 505, type: 4 }, { x: 733, y: 466, type: 6 },
        { x: 1161, y: 782, type: 15 }, { x: 974, y: 242, type: 9 },
        { x: 531, y: 540, type: 1 }, { x: 631, y: 280, type: 13 },
        { x: 327, y: 440, type: 12 }, { x: 688, y: 808, type: 20 }
    ],
    projectiles: []
};

function disc(ctx, x, y, radius, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke();
    }
}

function rounded(ctx, x, y, width, height, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
}

function ellipse(ctx, x, y, width, height, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, 0, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
}

function label(ctx, value, x, y, size, color, weight = 500) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
}

function drawAwning(ctx, x, y, width, tint) {
    rounded(ctx, x + 4, y + 9, width, 54, 9, '#14251f');
    rounded(ctx, x + 6, y, width - 12, 57, 6, '#4d362b');
    rounded(ctx, x, y, width, 32, 5, tint);
    for (let offset = 0; offset < width - 10; offset += 24) {
        rounded(ctx, x + offset + 3, y + 1, 10, 29, 3, '#ffead05b');
    }
    rounded(ctx, x + 11, y + 39, width - 22, 9, 4, '#e3af6b');
}

function mapTexture() {
    const texture = document.createElement('canvas');
    texture.width = WORLD.width;
    texture.height = WORLD.height;
    const ctx = texture.getContext('2d');
    ctx.fillStyle = '#243e33';
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    const glow = ctx.createRadialGradient(920, 380, 110, 800, 430, 790);
    glow.addColorStop(0, '#4b4d35');
    glow.addColorStop(1, '#20382f');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);

    for (let y = 10; y < WORLD.height; y += 36) {
        for (let x = y % 72 === 10 ? 7 : -11; x < WORLD.width; x += 37) {
            rounded(ctx, x, y, 33, 31, 4, (x + y) % 3 ? '#e8d7ad06' : '#111f1a22', '#142e2844');
        }
    }

    for (const [x, y, width, height] of [[290, 0, 154, 900], [1007, 0, 154, 900], [0, 469, 1440, 132]]) {
        ctx.fillStyle = '#b3996530';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = '#e4bd6d45';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, width, height);
    }

    for (const [x, y, width, tint] of [
        [49, 10, 136, '#d9735b'], [458, 8, 165, '#b3ab62'], [640, 9, 117, '#da995d'],
        [1185, 8, 177, '#6b9d8a'], [75, 831, 146, '#688f86'], [476, 837, 117, '#d28a60'],
        [767, 835, 162, '#aa7f68'], [1207, 835, 144, '#bc8c59']
    ]) drawAwning(ctx, x, y, width, tint);

    ctx.strokeStyle = '#d1ad7545';
    ctx.lineWidth = 1.5;
    for (const base of [85, 811]) {
        ctx.beginPath();
        ctx.moveTo(20, base);
        ctx.quadraticCurveTo(720, base + 43, 1420, base);
        ctx.stroke();
        for (let i = 0; i < 28; i++) {
            const t = i / 27;
            const x = 20 + 1400 * t;
            const y = base + 86 * t * (1 - t);
            disc(ctx, x, y + 5, 10, '#ffce681e');
            disc(ctx, x, y + 5, 4.2, i % 4 ? '#e6b669' : '#ff947b');
        }
    }
    return texture;
}

function drawFood(ctx, item, now, throwing = false) {
    const y = item.y + (throwing ? 0 : Math.sin(now / 310 + item.x) * 2);
    if (throwing) {
        ctx.beginPath();
        ctx.moveTo(item.x - item.dx * 29, y - item.dy * 29);
        ctx.lineTo(item.x - item.dx * 9, y - item.dy * 9);
        ctx.strokeStyle = '#ffe3a58a';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.stroke();
    }
    ellipse(ctx, item.x, y + 13, 16, 6, '#15272075');
    disc(ctx, item.x, y, 16, '#f8ead3', '#a6855d', 1.5);
    label(ctx, FOODS[item.type][1], item.x, y + 1, 20, '#242d24');
}

function drawCustomer(ctx, customer, now) {
    const { x, y } = customer;
    const bob = Math.sin(now / 300 + customer.id) * 3;
    ellipse(ctx, x, y + 16, 24, 8, '#17261eb0');
    disc(ctx, x, y + bob, 21, '#a786dc', '#dfbdff', 2);
    label(ctx, EXPRESSIONS[customer.face], x, y + bob + 1, 23, '#302338');
    rounded(ctx, x - 20, y - 59 + bob, 40, 30, 9, '#fff0d3', '#cda97a');
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 30 + bob);
    ctx.lineTo(x, y - 25 + bob);
    ctx.lineTo(x + 5, y - 30 + bob);
    ctx.fillStyle = '#fff0d3';
    ctx.fill();
    label(ctx, FOODS[customer.type][1], x, y - 43 + bob, 20, '#242d24');
}

function drawPlayer(ctx, player, own, now) {
    const { x, y } = player;
    ellipse(ctx, x, y + 21, 25, 8, '#12261eb0');
    if (own) disc(ctx, x, y, 28, '#ffffff17', '#fff2ca', 2);
    disc(ctx, x, y, 23, COLORS[player.color][1], '#192821', 2.5);
    const blink = ((now + player.id * 179) % 3200) > 3100;
    for (const eye of [-8, 8]) {
        ellipse(ctx, x + eye, y - 4, 5.6, blink ? 1.2 : 6.5, '#fff3df');
        if (!blink) disc(ctx, x + eye + player.dx * 1.8, y - 4 + player.dy * 2, 2.7, '#24342c');
    }
    ctx.beginPath();
    ctx.arc(x, y + 5, 4, 0.15, Math.PI - 0.15);
    ctx.strokeStyle = '#23332a';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = '650 14px system-ui, sans-serif';
    const width = ctx.measureText(player.name).width + 16;
    rounded(ctx, x - width / 2, y + 26, width, 21, 6, '#142920e8');
    label(ctx, player.name, x, y + 37, 14, own ? '#ffe6a6' : '#f7efd8', 650);
}

function drawEffect(ctx, effect, now) {
    const progress = (now - effect.birth) / (effect.kind === 'delivery' ? 850 : 245);
    if (progress >= 1) return;
    ctx.save();
    ctx.globalAlpha = 1 - progress;
    if (effect.kind === 'delivery') {
        label(ctx, '+10', effect.x, effect.y - 14 - progress * 43, 25, '#ffd473', 900);
    } else {
        disc(ctx, effect.x, effect.y, 9 + 24 * progress, '#ffdb8528', '#ffdf87', 2);
        label(ctx, FOODS[effect.type][1], effect.x, effect.y - progress * 12, 18, '#fff1d1');
    }
    ctx.restore();
}

export function createRenderer(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    const map = mapTexture();
    let width = 1;
    let height = 1;
    let pixelRatio = 1;
    function resize() {
        width = canvas.clientWidth || 1;
        height = canvas.clientHeight || 1;
        pixelRatio = Math.min(devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
    }
    resize();
    new ResizeObserver(resize).observe(canvas);
    function viewport(self) {
        const fit = Math.min(width / WORLD.width, height / WORLD.height);
        const scale = Math.max(.6, fit, width < 620 ? height / WORLD.height : 0);
        const worldWidth = width / scale;
        const worldHeight = height / scale;
        const focusX = self?.x ?? WORLD.width / 2;
        const focusY = self?.y ?? WORLD.height / 2;
        const left = worldWidth >= WORLD.width ? (WORLD.width - worldWidth) / 2 :
            clamp(focusX - worldWidth / 2, 0, WORLD.width - worldWidth);
        const top = worldHeight >= WORLD.height ? (WORLD.height - worldHeight) / 2 :
            clamp(focusY - worldHeight / 2, 0, WORLD.height - worldHeight);
        return { left, top, right: left + worldWidth, bottom: top + worldHeight, scale };
    }

    function draw(scene, self, effects, now, previewColor, { left, top, scale }) {
        ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        ctx.fillStyle = '#1c332a';
        ctx.fillRect(0, 0, width, height);
        ctx.scale(scale, scale);
        ctx.translate(-left, -top);
        ctx.drawImage(map, 0, 0);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const world = scene || preview;
        if (!scene) preview.players[0].color = previewColor;
        for (const item of world.food) drawFood(ctx, item, now);
        for (const customer of world.customers) drawCustomer(ctx, customer, now);
        for (const projectile of world.projectiles) drawFood(ctx, projectile, now, true);
        for (const player of world.players) drawPlayer(ctx, player, false, now);
        if (self) drawPlayer(ctx, self, true, now);
        for (const effect of effects) drawEffect(ctx, effect, now);
    }
    return { viewport, draw };
}
