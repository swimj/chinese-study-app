// A synthetic 1x1 grayscale baseline JPEG. Distinct comment bytes let tests
// distinguish screenshots without relying on a learner's files or a decoder.
export function image(marker: number) {
  const table = [1, ...Array(15).fill(0), 0];
  return Buffer.from([
    255,216, 255,254,0,3,marker,
    255,219,0,67,0,...Array(64).fill(1),
    255,192,0,11,8,0,1,0,1,1,1,17,0,
    255,196,0,38,0,...table,16,...table,
    255,218,0,8,1,1,0,0,63,0,63,255,217,
  ]);
}
