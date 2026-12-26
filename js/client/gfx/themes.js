// What makes one arena look different from the next: colours only, so that menus and the plain renderer can use them too.
// How floors, walls and surroundings are painted is in decor.js; everything that matters for the rules (doors, pads, tape,
// boxes, couriers) looks the same everywhere.
//
//   floor, wall, side   the ground, tops of the walls, their sides (one colour, or one per block of wall)
//   ink, mark           what is printed on the ground: lettering, and lines as "r,g,b"
//   shade               what shadow does to the ground
//   trim, glow          line round the tops of the walls; light that falls from it on the ground (null: none)
//   lamp                colour of the pools of light overhead
//   around, sky         what the arena stands on (see AROUND in decor.js) and its colour
//   dark                tint of whatever you cannot see
//   face                kind of wall side (see FACE in decor.js)     tube: a glowing line along the walls
//   air                 what drifts through the air (see Fx.air)

import { WALL } from '../../shared/const.js';

export const THEMES = {
  mailroom: { floor: '#ffd98a', wall: ['#3f7bf2', '#ff9d3c', '#22b8a8', '#8f6bf0'], side: ['#2f5fd0', '#e07d22', '#178f86', '#6f4cd0'], ink: '#a8742a', mark: '255,255,255', shade: '#7a3f1c', trim: '#ffffff', glow: null, lamp: '#fffbe0', around: 'tiles', sky: '#5b46c9', dark: [0.86, 0.80, 1.36], face: 'panel', air: 'dust' },
  dock: { floor: '#cfe0e4', wall: ['#3c5f7d', '#f0703a', '#17a39a', '#f2b632', '#3f7fd0'], side: ['#31506b', '#d95a2b', '#12877f', '#d69a1e', '#326bb5'], ink: '#4d626d', mark: '255,205,60', shade: '#1c2f3d', trim: '#1d3344', glow: null, lamp: '#fff6dc', around: 'water', sky: '#1f8fb8', dark: [0.70, 0.98, 1.36], face: 'ribs', air: 'dust' },
  depot: { floor: '#4cc9b4', wall: '#fff3d8', side: '#f0dcb4', ink: '#1f6a62', mark: '255,250,228', shade: '#0c3f42', trim: '#f08a24', glow: null, lamp: '#eafff0', around: 'tiles', sky: '#f08a4a', dark: [0.66, 1.0, 1.24], face: 'panel', air: 'dust' },
  garden: { floor: '#a9e35c', wall: '#3fa04a', side: '#2f8740', ink: '#4c8a35', mark: '255,255,235', shade: '#1b4a2a', trim: '#1f6b38', glow: null, lamp: '#fff9b0', around: 'meadow', sky: '#57ad4e', dark: [0.70, 1.02, 1.22], face: 'leaf', air: 'petals' },
  cold: { floor: '#bfe8f7', wall: '#ffffff', side: '#7cc6ea', ink: '#4a9cc6', mark: '70,150,200', shade: '#1b5585', trim: '#5db6e2', glow: '#6fe0ff', lamp: '#ffffff', around: 'snow', sky: '#d4ecf8', dark: [0.62, 0.95, 1.44], face: 'ice', air: 'snow' },
  neon: { floor: '#4a3cae', wall: '#2c2464', side: '#40348c', ink: '#7e70d8', mark: '64,232,255', shade: '#0b0730', trim: '#ff4fc3', glow: '#ff3fb8', lamp: '#58d8ff', around: 'grid', sky: '#1a1046', dark: [0.90, 0.72, 1.62], face: 'panel', tube: '#ff6fd0', air: 'sparks' },
  boiler: { floor: '#6d5a78', wall: '#ff8a3d', side: '#d4552a', ink: '#4a3a34', mark: '255,186,60', shade: '#250f0a', trim: '#ffb03a', glow: '#ff7a1c', lamp: '#ffd08a', around: 'lava', sky: '#3a1512', dark: [1.02, 0.80, 1.24], face: 'plate', tube: '#ffb347', air: 'embers' },
  orbit: { floor: '#aebcf2', wall: '#f3f5ff', side: '#c4ccec', ink: '#6d79b4', mark: '92,110,190', shade: '#1a1f52', trim: '#38c8ff', glow: '#3fd2ff', lamp: '#e6f4ff', around: 'space', sky: '#0b0c2c', dark: [0.74, 0.86, 1.54], face: 'panel', tube: '#5fe0ff', air: 'stars' },
};

/** Each pair of pads has its own colour and its own symbol. */
export const PAIRS = ['#0b7fab', '#2c9150', '#7a43c9'];

export const themeOf = (L) => THEMES[L.id] || THEMES.mailroom;
/** One of a theme's wall colours, for the block of wall a cell belongs to. */
export const shadeOf = (list, block) => (Array.isArray(list) ? list[block % list.length] : list);

const known = new WeakMap();
/** Number of the block of wall each cell belongs to: 0 is the one all round, -1 no wall. */
export function blocksOf(L) {
  if (known.has(L)) return known.get(L);
  const n = L.w * L.h, out = new Int16Array(n).fill(-1), todo = [];
  let block = 0;
  for (let i = 0; i < n; i++) {
    if (out[i] >= 0 || L.cell[i] !== WALL) continue;
    todo.push(i); out[i] = block;
    while (todo.length) {
      const j = todo.pop(), x = j % L.w;
      for (const k of [x ? j - 1 : -1, x < L.w - 1 ? j + 1 : -1, j - L.w, j + L.w]) if (k >= 0 && k < n && out[k] < 0 && L.cell[k] === WALL) { out[k] = block; todo.push(k); }
    }
    block++;
  }
  known.set(L, out);
  return out;
}
