// 白昼港. Shared by the renderer, simulation and minimap. Coordinates are
// metres from the centre of the control tower, y=0 at the quay surface.
export const HALF_X = 26;
export const HALF_Z = 24;

const half = [
  // x, z, width, depth, height, asset
  [-11,   13.5,  10,   7,   6.2, 'shed'],
  [ 10,   14.25,  8,   3.5, 3,   'deck'],
  [ -5.35, 6,     2.4, 2.4, 2.4, 'case'],
  [  5.65, 8.5,   4.2, 1.5, 0.95,'wall'],
  [ 20.3, 11,     3,   8,   3,   'cargo'],
  [-20,   16,     2.4, 2.4, 2.4, 'case'],
  [-22,    5.8,   3.5, 1.5, 0.95,'wall'],
  [-13,    1.4,   4,   8,   3.5, 'power'],
  [ 20,    0.8,   2.6, 2.6, 2.6, 'case'],
];

export const boxes = [
  { x: 0, z: 0, w: 6.4, d: 5, h: 6.8, bottom: 0, kind: 'hub' },
  ...[1, -1].flatMap(sign => half.map(([x,z,w,d,h,kind]) =>
    ({ x: x*sign, z: z*sign, w, d, h, bottom: 0, kind })))
];

export const spawns = [1, -1].map(sign =>
  [[0,21], [-5,21.7], [5,21.7], [-15,21], [16.5,20.5]]
    .map(([x,z]) => ({ x: x*sign, z: z*sign })));
