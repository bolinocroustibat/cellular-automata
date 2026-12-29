/**
 * lowbias32 integer hash (WGSL). Turns a u32 into a well-mixed u32, for random choices in shaders.
 * Shared by the GPU automata, e.g. Entropy's random tie-break.
 */
export const LOWBIAS32_WGSL = /* wgsl */ `
fn lowbias32(value: u32) -> u32 {
  var x = value;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}
`
