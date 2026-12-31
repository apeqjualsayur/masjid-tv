// JAKIM zones, a bundled copy of GET https://api.waktusolat.app/zones (fetched 2026-10-18).
// Sarawak: the 12 zones in force from 1 Jan 2027 (Jabatan Mufti Sarawak; JAKIM e-Solat data), which replace
// the 9 old ones. waktusolat.app's zone list and GPS lookup still used the old 9 on 31 Dec 2026.
import zones from "./zones.json";

export interface Zone {
  jakimCode: string;
  negeri: string;
  daerah: string;
}

export const ZONES: readonly Zone[] = zones;

export function findZone(code: string): Zone | undefined {
  const c = code.trim().toUpperCase();
  return ZONES.find((z) => z.jakimCode === c);
}
