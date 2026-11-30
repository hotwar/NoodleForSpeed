export const WORLD = { width: 1440, height: 900, border: 34 };
export const STEP_MS = 1000 / 60;
export const ROUND_TICKS = 60 * 120;
export const MAX_PLAYERS = 8;
export const INPUT = { up: 1, down: 2, left: 4, right: 8, throw: 16 };
export const THROW_SPEED = 11;
export const COLORS = [
    ['芒果', '#f5b44d'], ['番茄', '#f77978'], ['薄荷', '#5cdbad'],
    ['汽水', '#69c6f5'], ['芋泥', '#bca2fa'], ['柚子', '#f4a4c7'],
    ['青柠', '#bad96b'], ['冰沙', '#89dfdb']
];
export const FOODS = [
    ['汉堡', '🍔'], ['披萨', '🍕'], ['寿司', '🍣'], ['拉面', '🍜'],
    ['甜甜圈', '🍩'], ['奶茶', '🧋'], ['炸薯条', '🍟'], ['热狗', '🌭'],
    ['墨西哥卷饼', '🌮'], ['饺子', '🥟'], ['饭团', '🍙'], ['咖喱饭', '🍛'],
    ['烤串', '🍢'], ['炸虾', '🍤'], ['意大利面', '🍝'], ['沙拉', '🥗'],
    ['三明治', '🥪'], ['牛角包', '🥐'], ['椒盐卷饼', '🥨'], ['松饼', '🥞'],
    ['冰淇淋', '🍦'], ['纸杯蛋糕', '🧁'], ['草莓', '🍓'], ['西瓜', '🍉']
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function movePlayer(player, input, fraction = 1) {
    const x = Number(Boolean(input & INPUT.right)) - Number(Boolean(input & INPUT.left));
    const y = Number(Boolean(input & INPUT.down)) - Number(Boolean(input & INPUT.up));
    if (x === 0 && y === 0) return;
    const length = Math.hypot(x, y);
    player.dx = x / length;
    player.dy = y / length;
    const travel = 4.5 * fraction;
    player.x = clamp(player.x + player.dx * travel, WORLD.border, WORLD.width - WORLD.border);
    player.y = clamp(player.y + player.dy * travel, WORLD.border, WORLD.height - WORLD.border);
}

export function firstImpact(projectile, distance, customers) {
    let hit = null;
    for (const customer of customers) {
        const x = customer.x - projectile.x;
        const y = customer.y - projectile.y;
        const along = x * projectile.dx + y * projectile.dy;
        const across = x * projectile.dy - y * projectile.dx;
        const chordSquared = 30 ** 2 - across ** 2;
        if (chordSquared < 0) continue;
        const halfChord = Math.sqrt(chordSquared);
        if (along + halfChord < 0) continue;
        const entry = Math.max(0, along - halfChord);
        if (entry <= distance && (!hit || entry < hit.distance)) {
            hit = { customer, distance: entry };
        }
    }
    return hit;
}
