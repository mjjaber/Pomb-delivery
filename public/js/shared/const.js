// Every tunable number in the game lives here, so balance changes never touch logic.
// Distances are in tiles, times in seconds, speeds in tiles per second.

export const PROTOCOL = 4;
export const SECRET = /^[a-z2-9]{10}$/; // the party in a link on a plain web host, see net/mesh.js

export const TICK = 1 / 60;
export const MAX_PLAYERS = 10;
export const MIN_PLAYERS = 2;

// --- match -----------------------------------------------------------------
export const MATCH_TIME = 60;
export const COUNTDOWN = 3;
export const RESULTS_TIME = 12;
export const OPEN_WAIT = 10; // an open room waits this long for company, then starts with bots
export const KEEP_SEAT = 75; // someone whose connection dropped keeps their place this long
export const RUSH_AFTER = 2.5; // once every person is out, the bots finish the match in fast forward
export const RUSH = 5;
export const SMALL = 3; // up to this many couriers everyone gets two stamps (lives), so one blast is not the whole match
export const BACK_TIME = 1.3; // how long you are gone after losing a stamp
export const GHOST_CD = 6; // a knocked-out courier may meddle with a door, tape or boxes this often
export const GHOST_CLEAR = 1.5; // but not this close to somebody

// --- courier ---------------------------------------------------------------
export const RADIUS = 0.36;
export const RUN_SPEED = 4.3;
export const HOLD_SPEED = 5.4; // with a cool bomb...
export const HOLD_PANIC = 1; // ...and this much more when it ticks its fastest
export const ACCEL = 15; // how fast velocity follows the stick (1/s)

export const DASH_SPEED = 14.5;
export const DASH_TIME = 0.2;
export const DASH_CD = 3;
export const DASH_CD_HOLD = 2.4;
export const DASH_HELP = 1.1; // a dash stretches this much further when that carries it through a box stack

// --- bomb ------------------------------------------------------------------
export const TOUCH = 0.94; // centre to centre distance that counts as a touch
export const PASS_STUN = 0.55;
export const NO_RETURN = 1.1;
export const BLAST_R = 2.2; // a giver who dashes away at once is always just outside it
export const BLAST_SLACK = 0.4; // news of couriers on other phones is a little old: give them the benefit of the doubt
export const SAFE = 0.9; // a bomb never goes off this soon after a hand-over, so the giver can run
export const FIZZ = 0.25; // the silent beat between the last tick and the blast; a touch still counts
export const FIZZ_MAX = 0.9; // a person's own page says when their beat is over; the referee waits this long to hear it
export const DROP_TIME = 1.4; // telegraph before a new bomb lands
export const BOMB_GAP = 1.1; // breathing space between a blast and the next telegraph
export const HEAT_TOP = 7; // ticking has 8 speeds, 0 to 7

// --- toys ------------------------------------------------------------------
export const DOOR_LOCK = 4.5;
export const DOOR_CD = 5;
export const DOOR_RANGE = 2.3; // how close you must be to lock one
export const DOOR_AHEAD = 3.2; // the button lights this early when you are running for the door
export const PAD_CD = 3; // a used pair is closed this long...
export const PAD_CHASE = 0.6; // ...but whoever carries a bomb can follow after this
export const PAD_R = 0.62;
export const TRAP_STUN = 1.4;
export const TRAP_CD = 4;
export const TRAP_LIFE = 15;
export const TRAP_RANGE = 2.4; // how close you must be to arm one
export const DECOY_CD = 9;
export const DECOY_LIFE = 5.5;
export const DECOY_SPEED = 4.1;
export const DECOY_STUN = 0.7;
export const CRATE_BACK = 9;
export const BELT_SPEED = 2;
export const SCAN_EVERY = 2; // the holder's scanner sweep
export const HIDE_AFTER = 0.8; // stand still this long out of sight and the scanner misses you...
export const HIDE_MAX = 7; // ...until you have stood there this long
export const HIDE_MAX_DUEL = 3; // with two left there is less patience for it

// --- power-ups -------------------------------------------------------------
export const POWER = { TURBO: 0, SHIELD: 1, FREEZE: 2 };
export const GIFT_FIRST = 4; // seconds into the match
export const GIFT_EVERY = 5.5;
export const GIFT_MAX = 2; // so many lie about at once
export const GIFT_R = 0.85; // how close is close enough
export const TURBO_TIME = 4;
export const TURBO = 1.3; // this much faster, and the dash comes back twice as fast
export const SHIELD_TIME = 8; // or until it has stopped one hand-over
export const SHIELD_SAFE = 0.9; // nobody gets through this soon after it broke
export const SHIELD_STUN = 0.45; // for whoever ran into it
export const FREEZE_R = 5;
export const FREEZE_TIME = 1.2;

export const EMOTES = 4;
export const EMOTE_GAP = 0.9; // seconds between two of one person

export const holdSpeed = (heat01) => HOLD_SPEED + HOLD_PANIC * heat01;

// --- cells -----------------------------------------------------------------
export const FLOOR = 0;
export const WALL = 1;
export const VOID = 2;

// --- phases ----------------------------------------------------------------
export const LOBBY = 0;
export const COUNT = 1;
export const PLAY = 2;
export const RESULTS = 3;

// --- things a courier does (client -> host) ---------------------------------
export const ACT = { DASH: 1, SMASH: 2, TP: 3, SNARE: 4, ARM: 5, LOCK: 6, DECOY: 7, CLAIM: 8, BASH: 9, GHOST: 10, BLOW: 11 };

// --- things that happened (host -> everyone) --------------------------------
export const EV = { GO: 1, PASS: 2, DROP: 3, LAND: 4, BOOM: 5, OUT: 6, DASH: 7, SMASH: 8, TP: 9, ARM: 10, SNARE: 11,
  LOCK: 12, UNLOCK: 13, DECOY: 14, POP: 15, WIN: 16, RESTOCK: 17, DUD: 18, BASH: 19, HURT: 20, BACK: 21,
  POWER: 22, BLOCK: 23, EMOTE: 24 };

// --- people ----------------------------------------------------------------
// Ten colours picked to stay apart from each other and from cardboard tan.
// Red is left out on purpose: red means bomb.
export const COLORS = [
  { name: 'Blue', hex: '#2f6bff' },
  { name: 'Green', hex: '#1fa85a' },
  { name: 'Pink', hex: '#ff5fae' },
  { name: 'Yellow', hex: '#ffd21f' },
  { name: 'Purple', hex: '#8b46f0' },
  { name: 'Aqua', hex: '#19c8e0' },
  { name: 'White', hex: '#f6f4ee' },
  { name: 'Black', hex: '#2c2f3a' },
  { name: 'Lime', hex: '#a6e22e' },
  { name: 'Orange', hex: '#ff7a1a' },
];

export const HATS = ['cap', 'beanie', 'hardhat', 'propeller', 'tophat', 'headphones', 'crown', 'chef', 'cone', 'cowboy'];

/** What a dash leaves behind. Everybody starts with the first, the rest is earned on this device. */
export const TRAILS = [
  { id: 'dust', name: 'Dust' },
  { id: 'stars', name: 'Stars', played: 2 },
  { id: 'bubbles', name: 'Bubbles', played: 5 },
  { id: 'fire', name: 'Fire', wins: 2 },
  { id: 'petals', name: 'Petals', played: 12 },
  { id: 'rainbow', name: 'Rainbow', wins: 8 },
];
export const earned = (i, { played, wins }) => played >= (TRAILS[i].played || 0) && wins >= (TRAILS[i].wins || 0);

export const BOT_NAMES = ['Parcel Pete', 'Stampy', 'Miss Labels', 'Sendalot', 'Bubble Rap', 'Tapeworm', 'Paige Post', 'Boxanne',
  'Flat Pat', 'Zip', 'Crate Dane', 'Mailissa', 'Dropoff Dan', 'Fragile Fay', 'Return Rita', 'Cardboardo'];

export const NAME_MAX = 12;
