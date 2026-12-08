import { useEffect, useRef } from "react";
import { hud } from "../game/store";

const SIZE = 168;
const WORLD = 140; // metros mostrados (±70)

/** Minimapa tático: zona, caracóis, sapos e direção da câmera. Desenhado em canvas (barato). */
export default function Minimap({ tick }: { tick: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== SIZE * dpr) {
      c.width = SIZE * dpr;
      c.height = SIZE * dpr;
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sc = SIZE / WORLD;
    const cx = SIZE / 2, cy = SIZE / 2;
    const X = (x: number) => cx + x * sc;
    const Y = (z: number) => cy + z * sc;
    g.clearRect(0, 0, SIZE, SIZE);
    g.save();
    g.beginPath();
    g.arc(cx, cy, SIZE / 2 - 1, 0, Math.PI * 2);
    g.clip();
    // terreno: campo claro, mata escura
    g.fillStyle = "#16210f";
    g.fillRect(0, 0, SIZE, SIZE);
    const grd = g.createRadialGradient(X(6), Y(8), 30 * sc, X(6), Y(8), 52 * sc);
    grd.addColorStop(0, "#3f5a26");
    grd.addColorStop(0.72, "#34501f");
    grd.addColorStop(1, "#0d170a");
    g.fillStyle = grd;
    g.fillRect(0, 0, SIZE, SIZE);
    // riacho (aprox.)
    g.strokeStyle = "rgba(90,150,200,.55)";
    g.lineWidth = 3;
    g.beginPath();
    for (let x = -70; x <= 70; x += 5) {
      const z = -27 + 4.2 * Math.sin(x * 0.07 + 0.6) + 1.8 * Math.sin(x * 0.19 + 1.0);
      x === -70 ? g.moveTo(X(x), Y(z)) : g.lineTo(X(x), Y(z));
    }
    g.stroke();
    // casa e horta
    g.fillStyle = "rgba(190,150,110,.8)";
    g.fillRect(X(7.5) - 5, Y(-8.5) - 4, 10, 8);
    g.fillStyle = "rgba(110,80,50,.7)";
    g.fillRect(X(15.5), Y(-5), 13.5 * sc, 15 * sc);
    // zona
    g.strokeStyle = hud.zoneShrinking ? "#ff4a36" : "#ffd24a";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(X(hud.zoneCx), Y(hud.zoneCz), hud.zoneR * sc, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "rgba(255,40,20,.16)";
    g.beginPath();
    g.rect(0, 0, SIZE, SIZE);
    g.arc(X(hud.zoneCx), Y(hud.zoneCz), hud.zoneR * sc, 0, Math.PI * 2, true);
    g.fill("evenodd");
    // entidades
    for (const m of hud.map) {
      if (m.k === 3) {
        g.fillStyle = "#6be04f";
        g.fillRect(X(m.x) - 1.3, Y(m.z) - 1.3, 2.6, 2.6);
      } else if (m.k === 0) {
        g.fillStyle = "#ff5a4a";
        g.beginPath();
        g.arc(X(m.x), Y(m.z), 2.7, 0, Math.PI * 2);
        g.fill();
      }
    }
    const me = hud.map.find((m) => m.k === 1);
    if (me) {
      g.save();
      g.translate(X(me.x), Y(me.z));
      g.rotate(Math.PI - hud.yaw); // frente da câmera = (-sin yaw, -cos yaw)
      g.fillStyle = "#d9f94e";
      g.strokeStyle = "#000";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, -6);
      g.lineTo(4.2, 4);
      g.lineTo(0, 1.6);
      g.lineTo(-4.2, 4);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
    g.restore();
    g.strokeStyle = "rgba(255,255,255,.22)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(cx, cy, SIZE / 2 - 1, 0, Math.PI * 2);
    g.stroke();
  }, [tick]);

  return (
    <div className="relative">
      <canvas ref={ref} style={{ width: SIZE, height: SIZE }} className="rounded-full shadow-[0_4px_18px_rgba(0,0,0,.5)]" />
      <span className="absolute left-1/2 top-0.5 -translate-x-1/2 font-mono text-[8px] font-bold text-white/70">N</span>
    </div>
  );
}
