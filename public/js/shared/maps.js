// Arenas as text. Legend is in level.js. Every arena is symmetric under a half turn, so no corner is better.
// The tests hold them to a few rules: passages two tiles wide or more, no deep blind alley, a way round every door, room to
// start, and pads clear of walls, because a wall hides the floor behind it from the camera.
// `best` is the player range the arena suits when the map choice is Auto.

import { parseLevel } from './level.js';

const SOURCES = [
  {
    id: 'mailroom', name: 'Mail room', best: [2, 5],
    rows: [
      '###############',
      '#..S.#...#.S..#',
      '#.A..D.S.D..B.#',
      '#....D...D....#',
      '#....#...#....#',
      '#S.###TTT###.S#',
      '#....>>>>>....#',
      '#.............#',
      '##..##xxx##..##',
      '##.S##xxx##S.##',
      '##..##xxx##..##',
      '#.............#',
      '#....<<<<<....#',
      '#S.###TTT###.S#',
      '#....#...#....#',
      '#....D...D....#',
      '#.B..D.S.D..A.#',
      '#..S.#...#.S..#',
      '###############',
    ],
  },
  {
    id: 'dock', name: 'Loading dock', best: [4, 10],
    rows: [
      '#########################',
      '#..######..###..######..#',
      '#S.######S.###.S######.S#',
      '#.......D...T...D.......#',
      '#.......D...T...D.......#',
      '#TT##..####...####..##TT#',
      '#.......................#',
      '#...S...............S...#',
      '#..####.>>>>>>>vv.####..#',
      '#..##...>>>>>>>vv...##..#',
      '#..x..A.^^#xxx#vv.B..x..#',
      '#..x....^^#xxx#vv....x..#',
      '#..x..B.^^#xxx#vv.A..x..#',
      '#..##...^^<<<<<<<...##..#',
      '#..####.^^<<<<<<<.####..#',
      '#...S...............S...#',
      '#.......................#',
      '#TT##..####...####..##TT#',
      '#.......D...T...D.......#',
      '#.......D...T...D.......#',
      '#S.######S.###.S######.S#',
      '#..######..###..######..#',
      '#########################',
    ],
  },
  {
    id: 'depot', name: 'Sorting depot', best: [6, 10],
    rows: [
      '#######################',
      '#...S###...S...###S...#',
      '#.A..###.......###..B.#',
      '#.....D...###...D.....#',
      '#.....D.........D.....#',
      '#.....##.S...S.##.....#',
      '#xx#..##TT###TT##..#xx#',
      '#..........T..........#',
      '#..........T..........#',
      '#^^##..###...###..##vv#',
      '#^^##S.#.......#.S##vv#',
      '#^^##..x.......#..##vv#',
      '#^^....x..###..D..xxvv#',
      '#^^....#..###..D..xxvv#',
      '#^^##..#.S###S.#..##vv#',
      '#^^xx..D..###..#....vv#',
      '#^^xx..D..###..x....vv#',
      '#^^##..#.......x..##vv#',
      '#^^##S.#.......#.S##vv#',
      '#^^##..###...###..##vv#',
      '#..........T..........#',
      '#..........T..........#',
      '#xx#..##TT###TT##..#xx#',
      '#.....##.S...S.##.....#',
      '#.....D.........D.....#',
      '#.....D...###...D.....#',
      '#.B..###.......###..A.#',
      '#...S###...S...###S...#',
      '#######################',
    ],
  },
];

export const LEVELS = SOURCES.map(parseLevel);
export const levelById = (id) => LEVELS.find(l => l.id === id) || LEVELS[0];

/** Pick an arena for this many players; `turn` rotates through the ones that fit. */
export function autoLevel(count, turn = 0) {
  const fit = LEVELS.filter(l => count >= l.best[0] && count <= l.best[1]);
  const list = fit.length ? fit : LEVELS;
  return list[turn % list.length];
}

/** The arena a match with this setting is played in: the one asked for, or the next in the rotation. */
export const nextLevel = (map, count, turn) => (map === 'auto' ? autoLevel(count, turn) : levelById(map));
