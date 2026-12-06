/** Plan geometry shared by the light generator and the field. Internal to this folder: exact operations only. */

/** True if the plan segments a-b and c-d properly cross. */
export function crosses(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const ux = bx - ax, uz = bz - az, vx = dx - cx, vz = dz - cz;
  const s1 = ux * (cz - az) - uz * (cx - ax), s2 = ux * (dz - az) - uz * (dx - ax); if (s1 * s2 >= 0) return false;
  const s3 = vx * (az - cz) - vz * (ax - cx), s4 = vx * (bz - cz) - vz * (bx - cx); return s3 * s4 < 0;
}
