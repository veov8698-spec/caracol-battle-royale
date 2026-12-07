import data from "../assets/models.json";

// Modelos 3D originais do repositório caracol-battle-royale (.obj com cores de vértice),
// convertidos para um formato compacto: pele, casco e equipamento separados.
export type GroupData = { n: number; pos: Float32Array; col: Float32Array; idx: Uint16Array };
export type ModelData = {
  id: string;
  name: string;
  shellCenter: [number, number, number];
  shellSize: [number, number, number];
  mount: [number, number, number];
  skin: GroupData;
  shell: GroupData;
  gear: GroupData;
};

function dec(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function group(g: any): GroupData {
  const pos = new Float32Array(dec(g.p));
  const c8 = new Uint8Array(dec(g.c));
  const col = new Float32Array(c8.length);
  for (let i = 0; i < c8.length; i++) col[i] = lin(c8[i] / 255);
  const idx = new Uint16Array(dec(g.i));
  return { n: g.n, pos, col, idx };
}

export const MODELS: ModelData[] = (data as any).models.map((m: any) => ({
  id: m.id,
  name: m.name,
  shellCenter: m.shellCenter,
  shellSize: m.shellSize,
  mount: m.mount,
  skin: group(m.groups.skin),
  shell: group(m.groups.shell),
  gear: group(m.groups.gear),
}));
