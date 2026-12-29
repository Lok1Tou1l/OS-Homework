import { useEffect, useRef } from 'react';
import {
  ProblemId,
  ProcessRuntimeState,
  SimulationEvent,
  SimulationSnapshot,
} from '../../shared/ir.ts';

interface PixelStageProps {
  problem: ProblemId;
  snapshot: SimulationSnapshot | null;
  activeEvent: SimulationEvent | null;
  isPlaying: boolean;
}

const VW = 320;
const VH = 192;

const PHIL_COLORS = [
  { robe: '#4c6ef5', trim: '#bac8ff', hair: '#3b2416', skin: '#f1c29b' }, // Ada
  { robe: '#2b8a5a', trim: '#96f2d7', hair: '#c9a66b', skin: '#e8b48a' }, // Edsger
  { robe: '#d98a1c', trim: '#ffe0a3', hair: '#5c3a21', skin: '#d89b72' }, // Grace
  { robe: '#7c4ab8', trim: '#d0bfff', hair: '#251a14', skin: '#f0c7a4' }, // Leslie
  { robe: '#c94545', trim: '#ffc9c9', hair: '#4a3525', skin: '#c6865e' }, // Alan
];

function r(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawWoodFloor(ctx: CanvasRenderingContext2D, baseA: string, baseB: string, line: string) {
  for (let y = 0; y < VH; y += 12) {
    for (let x = 0; x < VW; x += 24) {
      const alt = ((x / 24 + y / 12) % 2) === 0;
      r(ctx, x, y, 24, 12, alt ? baseA : baseB);
      r(ctx, x, y + 11, 24, 1, line);
      r(ctx, x + (y % 24 === 0 ? 12 : 0), y, 1, 12, line);
    }
  }
}

function drawPixelEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string
) {
  ctx.fillStyle = color;
  for (let y = -ry; y <= ry; y++) {
    const ratio = (y * y) / (ry * ry);
    if (ratio > 1) continue;
    const hw = Math.round(rx * Math.sqrt(1 - ratio));
    ctx.fillRect(Math.round(cx - hw), Math.round(cy + y), hw * 2, 1);
  }
}

function drawPixelCharacter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  robe: string,
  trim: string,
  hair: string,
  skin: string,
  bob: number,
  state: ProcessRuntimeState['activity']
) {
  const py = Math.round(y + bob);
  // Shadow
  drawPixelEllipse(ctx, x, y + 10, 7, 3, 'rgba(10,12,16,0.45)');
  // Body / robe
  r(ctx, x - 5, py - 2, 10, 10, robe);
  r(ctx, x - 6, py + 1, 12, 6, robe);
  // Trim collar / hem
  r(ctx, x - 3, py - 2, 6, 2, trim);
  r(ctx, x - 5, py + 6, 10, 2, trim);
  // Hands
  const handOffset = state === 'EATING' || state === 'CUTTING' || state === 'WRITING' ? -2 : 0;
  r(ctx, x - 7, py + 1 + handOffset, 2, 3, skin);
  r(ctx, x + 5, py + 1 + handOffset, 2, 3, skin);
  // Head
  r(ctx, x - 4, py - 10, 8, 8, skin);
  // Hair
  r(ctx, x - 5, py - 12, 10, 4, hair);
  r(ctx, x - 5, py - 9, 2, 4, hair);
  r(ctx, x + 3, py - 9, 2, 4, hair);
  // Eyes
  if (state === 'SLEEPING') {
    r(ctx, x - 3, py - 6, 2, 1, '#1d1e24');
    r(ctx, x + 1, py - 6, 2, 1, '#1d1e24');
  } else if (state === 'DEADLOCKED') {
    r(ctx, x - 3, py - 7, 2, 2, '#e55b5b');
    r(ctx, x + 1, py - 7, 2, 2, '#e55b5b');
  } else {
    r(ctx, x - 2, py - 7, 1, 2, '#1d1e24');
    r(ctx, x + 1, py - 7, 1, 2, '#1d1e24');
  }
}

function drawForkSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  held: boolean,
  conflict: boolean
) {
  const fx = Math.round(x);
  const fy = Math.round(y);
  const metal = conflict ? '#ff6b6b' : held ? '#f6d57a' : '#c6d0e0';
  const dark = conflict ? '#992222' : held ? '#a8741a' : '#6c778b';
  // Shadow
  r(ctx, fx - 1, fy + 6, 4, 1, 'rgba(0,0,0,0.35)');
  // Handle
  r(ctx, fx, fy, 2, 6, metal);
  r(ctx, fx + 1, fy + 1, 1, 5, dark);
  // Prongs
  r(ctx, fx - 1, fy - 4, 4, 2, metal);
  r(ctx, fx - 1, fy - 6, 1, 2, metal);
  r(ctx, fx + 2, fy - 6, 1, 2, metal);
}

function drawRamenBowl(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  eating: boolean,
  tick: number
) {
  const bx = Math.round(x);
  const by = Math.round(y);
  drawPixelEllipse(ctx, bx, by + 3, 7, 3, 'rgba(0,0,0,0.32)');
  drawPixelEllipse(ctx, bx, by + 1, 6, 4, '#243044');
  drawPixelEllipse(ctx, bx, by, 6, 3, '#e9ecef');
  drawPixelEllipse(ctx, bx, by, 5, 2, '#d9a441');
  // Noodles / garnish
  r(ctx, bx - 3, by - 1, 2, 1, '#f4e0a1');
  r(ctx, bx + 1, by, 2, 1, '#4ca66f');
  r(ctx, bx - 1, by + 1, 2, 1, '#e85d5d');
  if (eating) {
    const s = Math.floor(tick / 12) % 3;
    r(ctx, bx - 2, by - 5 - s, 1, 2, 'rgba(255,255,255,0.75)');
    r(ctx, bx + 2, by - 6 - ((s + 1) % 3), 1, 2, 'rgba(255,255,255,0.65)');
  }
}

function drawMiniLock(ctx: CanvasRenderingContext2D, x: number, y: number, locked: boolean) {
  const lx = Math.round(x);
  const ly = Math.round(y);
  const body = locked ? '#e55b5b' : '#2fb380';
  // Shackle
  r(ctx, lx - 2, ly - 5, 4, 1, '#d8dee9');
  r(ctx, lx - 2, ly - 4, 1, 2, '#d8dee9');
  r(ctx, lx + 1, ly - 4, 1, 2, '#d8dee9');
  // Body
  r(ctx, lx - 3, ly - 2, 6, 5, body);
  r(ctx, lx, ly, 1, 2, '#12151b');
}

function drawDiningScene(
  ctx: CanvasRenderingContext2D,
  labelCtx: CanvasRenderingContext2D,
  scale: number,
  snapshot: SimulationSnapshot | null,
  tick: number
) {
  // Warm tiled atelier floor
  drawWoodFloor(ctx, '#241e1b', '#2a231f', '#1a1513');
  // Subtle woven carpet under table
  drawPixelEllipse(ctx, 160, 100, 118, 74, '#362326');
  drawPixelEllipse(ctx, 160, 100, 112, 68, '#2b1b1e');
  drawPixelEllipse(ctx, 160, 100, 109, 65, '#472a2f');

  // Round oak banquet table
  drawPixelEllipse(ctx, 160, 103, 58, 37, '#16110e'); // Table shadow
  drawPixelEllipse(ctx, 160, 100, 56, 36, '#3d2517'); // Rim
  drawPixelEllipse(ctx, 160, 96, 54, 34, '#6b4226');  // Wood top
  drawPixelEllipse(ctx, 160, 96, 48, 29, '#7a4d2e');  // Highlight
  // Table runner cross
  r(ctx, 152, 64, 16, 64, 'rgba(229,169,59,0.16)');

  // Center flickering candle
  r(ctx, 156, 94, 8, 4, '#c89b3c');
  r(ctx, 158, 88, 4, 6, '#f6f0de');
  const flicker = Math.floor(tick / 10) % 2;
  drawPixelEllipse(ctx, 160, 86, 10 + flicker * 2, 7 + flicker, 'rgba(245,180,65,0.14)');
  r(ctx, 159, 84 - flicker, 2, 4 + flicker, '#f5a623');
  r(ctx, 160, 85, 1, 2, '#fff7cc');

  const phils = snapshot?.processes.filter((p) => p.role === 'philosopher') ?? [];
  const count = phils.length || 5;
  const cx = 160;
  const cy = 96;
  const seatRx = 82;
  const seatRy = 55;
  const bowlRx = 40;
  const bowlRy = 24;
  const forkRx = 44;
  const forkRy = 26;

  // Draw seats + philosophers
  const positions = Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / count;
    return {
      seatX: cx + Math.cos(angle) * seatRx,
      seatY: cy + Math.sin(angle) * seatRy,
      bowlX: cx + Math.cos(angle) * bowlRx,
      bowlY: cy + Math.sin(angle) * bowlRy,
      angle,
    };
  });

  // Bowls on table
  positions.forEach((pos, i) => {
    const p = phils[i];
    drawRamenBowl(ctx, pos.bowlX, pos.bowlY, p?.activity === 'EATING', tick);
  });

  // Draw forks (either on table between seats OR lifted near owner!)
  for (let i = 0; i < count; i++) {
    const forkId = `fork_${i}`;
    const ownerId = snapshot?.fork_owners[forkId] ?? null;
    const ownerIdx = ownerId ? phils.findIndex((p) => p.id === ownerId) : -1;
    const conflict = snapshot?.violations.some((v) => v.resource_id === forkId) ?? false;

    const midAngle = -Math.PI / 2 + ((i - 0.5) * Math.PI * 2) / count;
    let fx = cx + Math.cos(midAngle) * forkRx;
    let fy = cy + Math.sin(midAngle) * forkRy;

    if (ownerIdx >= 0) {
      const ownerPos = positions[ownerIdx];
      // Pull fork noticeably toward owner
      fx = ownerPos.seatX + (fx - ownerPos.seatX) * 0.25;
      fy = ownerPos.seatY + (fy - ownerPos.seatY) * 0.25 - 2;
    }

    drawForkSprite(ctx, fx, fy, ownerIdx >= 0, conflict);

    // Fork ID label on high-DPI layer
    labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.textAlign = 'center';
    labelCtx.fillStyle = conflict ? '#ff8787' : ownerIdx >= 0 ? '#ffd87a' : '#8b95a7';
    labelCtx.fillText(`F${i}`, fx * scale, (fy + 11) * scale);
  }

  // Draw philosopher sprites & sharp labels
  positions.forEach((pos, i) => {
    const p = phils[i];
    const palette = PHIL_COLORS[i % PHIL_COLORS.length];
    const act = p?.activity ?? 'THINKING';
    const bob =
      act === 'EATING'
        ? Math.sin(tick * 0.25 + i) * 1.4
        : act === 'DEADLOCKED'
          ? (tick % 4 < 2 ? -0.6 : 0.6)
          : Math.sin(tick * 0.08 + i * 1.7) * 0.7;

    drawPixelCharacter(
      ctx,
      pos.seatX,
      pos.seatY,
      palette.robe,
      palette.trim,
      palette.hair,
      palette.skin,
      bob,
      act
    );

    // Small pixel state indicator bubble above head
    const bubX = Math.round(pos.seatX + 8);
    const bubY = Math.round(pos.seatY - 14 + bob);
    if (act === 'EATING') {
      r(ctx, bubX - 4, bubY - 4, 9, 7, '#2fb380');
      r(ctx, bubX - 2, bubY - 2, 5, 3, '#e8fdf4');
    } else if (act === 'DEADLOCKED') {
      drawMiniLock(ctx, bubX, bubY, true);
    } else if (act === 'HUNGRY' && p?.state === 'BLOCKED') {
      r(ctx, bubX - 3, bubY - 4, 7, 7, '#e55b5b');
      r(ctx, bubX, bubY - 3, 1, 3, '#fff');
      r(ctx, bubX, bubY + 1, 1, 1, '#fff');
    } else if (act === 'THINKING') {
      const dot = Math.floor(tick / 15 + i) % 3;
      r(ctx, bubX - 4, bubY - 3, 9, 6, '#394152');
      for (let d = 0; d < 3; d++) {
        r(ctx, bubX - 2 + d * 2, bubY - (d === dot ? 1 : 0), 1, 1, '#cbd5e1');
      }
    }

    // Crisp name & state label
    const name = p?.display_name ?? `Phil ${i}`;
    const stateTag =
      act === 'DEADLOCKED'
        ? 'DEADLOCK'
        : p?.state === 'BLOCKED'
          ? `WAIT ${p.blocked_on ?? ''}`
          : act === 'EATING'
            ? `EAT (${p?.meals_or_ops ?? 0})`
            : act === 'HUNGRY'
              ? `HOLD (${p?.held_resources.length ?? 0})`
              : p?.state === 'EXITED'
                ? 'DONE'
                : 'THINK';

    const lx = pos.seatX * scale;
    const ly = (pos.seatY + 17) * scale;
    labelCtx.textAlign = 'center';
    labelCtx.font = `600 ${Math.round(10 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
    labelCtx.fillStyle = '#f1f5f9';
    labelCtx.fillText(name, lx, ly);

    labelCtx.font = `500 ${Math.round(8.5 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle =
      act === 'DEADLOCKED'
        ? '#ff7a7a'
        : act === 'EATING'
          ? '#4be0a3'
          : p?.state === 'BLOCKED'
            ? '#f59f5b'
            : '#94a3b8';
    labelCtx.fillText(stateTag, lx, ly + 5.2 * scale);
  });

  // Deadlock banner overlay on canvas
  if (snapshot?.deadlocked) {
    r(ctx, 84, 6, 152, 16, 'rgba(130,28,28,0.92)');
    r(ctx, 84, 21, 152, 1, '#ff7a7a');
    labelCtx.textAlign = 'center';
    labelCtx.font = `700 ${Math.round(10.5 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle = '#fff1f1';
    labelCtx.fillText('CIRCULAR WAIT DEADLOCK', 160 * scale, 17 * scale);
  }
}

function drawBarberScene(
  ctx: CanvasRenderingContext2D,
  labelCtx: CanvasRenderingContext2D,
  scale: number,
  snapshot: SimulationSnapshot | null,
  tick: number
) {
  // Checkered retro barbershop floor
  for (let y = 40; y < VH; y += 16) {
    for (let x = 0; x < VW; x += 16) {
      const dark = ((x / 16 + y / 16) % 2) === 0;
      r(ctx, x, y, 16, 16, dark ? '#1f232c' : '#2c3240');
    }
  }
  // Back wall wainscot
  r(ctx, 0, 0, VW, 44, '#362d2a');
  r(ctx, 0, 32, VW, 12, '#4a3529');
  r(ctx, 0, 44, VW, 2, '#1d1612');

  // Mirror on back wall
  r(ctx, 64, 10, 68, 22, '#694a34');
  r(ctx, 67, 12, 62, 18, '#3f5c73');
  r(ctx, 71, 14, 10, 14, '#5a809e');

  // Spinning barber pole (left)
  r(ctx, 22, 16, 10, 3, '#c8ccd4');
  r(ctx, 22, 54, 10, 3, '#c8ccd4');
  r(ctx, 23, 19, 8, 35, '#f4f6fa');
  const shift = Math.floor(tick / 4) % 8;
  for (let i = -8; i < 40; i += 8) {
    const sy = 19 + i + shift;
    if (sy >= 19 && sy < 51) {
      r(ctx, 23, sy, 8, 3, '#d94848');
    }
    const sy2 = 19 + i + shift + 4;
    if (sy2 >= 19 && sy2 < 51) {
      r(ctx, 23, sy2, 8, 2, '#3b6cc9');
    }
  }

  // Barber chair (center-left)
  r(ctx, 84, 96, 28, 8, '#666e7d'); // base
  r(ctx, 94, 86, 8, 12, '#8b95a7'); // post
  r(ctx, 82, 74, 32, 14, '#7d2f2f'); // cushion
  r(ctx, 84, 58, 28, 18, '#913838'); // backrest
  r(ctx, 80, 72, 4, 12, '#c8ccd4'); // arm
  r(ctx, 112, 72, 4, 12, '#c8ccd4');

  // Waiting room sofa / chairs (right side)
  const chairCount = 3;
  const waitingQueue = snapshot?.waiting_room_queue ?? [];
  const waitingCount = snapshot?.shared_vars['waiting'] ?? waitingQueue.length;
  for (let c = 0; c < chairCount; c++) {
    const cx = 194 + c * 36;
    const cy = 86;
    r(ctx, cx, cy, 24, 14, '#4e3c2f');
    r(ctx, cx + 2, cy - 10, 20, 12, '#3e5c4c');
    r(ctx, cx + 2, cy + 2, 20, 8, '#4f7360');
    const occupied = c < waitingQueue.length || (waitingQueue.length === 0 && c < Math.min(waitingCount, chairCount));
    if (occupied) {
      const custId = waitingQueue[c];
      const cust = snapshot?.processes.find((p) => p.id === custId);
      const pal = PHIL_COLORS[(c + 1) % PHIL_COLORS.length];
      drawPixelCharacter(ctx, cx + 12, cy - 2, pal.robe, pal.trim, pal.hair, pal.skin, Math.sin(tick * 0.08 + c) * 0.5, 'WAITING_CHAIR');
      labelCtx.textAlign = 'center';
      labelCtx.font = `600 ${Math.round(8.5 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
      labelCtx.fillStyle = '#e2e8f0';
      labelCtx.fillText(cust?.display_name ?? 'Wait', (cx + 12) * scale, (cy + 24) * scale);
    } else {
      labelCtx.textAlign = 'center';
      labelCtx.font = `500 ${Math.round(8 * scale / 2)}px "JetBrains Mono", monospace`;
      labelCtx.fillStyle = '#64748b';
      labelCtx.fillText(`Chair ${c + 1}`, (cx + 12) * scale, (cy + 24) * scale);
    }
  }

  // Barber character
  const barber = snapshot?.processes.find((p) => p.role === 'barber');
  const cutting = barber?.activity === 'CUTTING';
  const barberBob = cutting ? Math.sin(tick * 0.35) * 1.6 : Math.sin(tick * 0.06) * 0.6;
  drawPixelCharacter(
    ctx,
    126,
    76,
    '#f1f3f5',
    '#e55b5b',
    '#3b2820',
    '#efc09a',
    barberBob,
    cutting ? 'CUTTING' : 'SLEEPING'
  );
  if (!cutting) {
    const zShift = Math.floor(tick / 12) % 3;
    labelCtx.textAlign = 'left';
    labelCtx.font = `700 ${Math.round(10 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle = '#93c5fd';
    labelCtx.fillText('Zzz', (134 + zShift) * scale, (58 - zShift * 2) * scale);
  } else {
    // Scissors snip flash
    r(ctx, 114, 65 + (Math.floor(tick / 5) % 2) * 2, 6, 1, '#e2e8f0');
  }

  // Customer currently in barber chair
  const occupantId = snapshot?.barber_chair_occupant;
  if (occupantId) {
    const occ = snapshot?.processes.find((p) => p.id === occupantId);
    const pal = PHIL_COLORS[0];
    drawPixelCharacter(ctx, 98, 72, pal.robe, pal.trim, pal.hair, pal.skin, 0, 'CUTTING');
    labelCtx.textAlign = 'center';
    labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
    labelCtx.fillStyle = '#ffd87a';
    labelCtx.fillText(occ?.display_name ?? 'Guest', 98 * scale, 116 * scale);
  }

  // Overflow warning if waiting > chairCount
  if (waitingCount > chairCount) {
    r(ctx, 194, 52, 108, 15, 'rgba(130,28,28,0.9)');
    labelCtx.textAlign = 'center';
    labelCtx.font = `700 ${Math.round(9 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle = '#ffe3e3';
    labelCtx.fillText(`OVERFLOW ${waitingCount}/${chairCount}`, 248 * scale, 62 * scale);
  }

  // Shop floor status plaques
  const customers = snapshot?.processes.filter((p) => p.role === 'customer') ?? [];
  customers.forEach((c, idx) => {
    const px = 26 + idx * 58;
    const py = 152;
    r(ctx, px, py, 52, 26, '#181c24');
    r(ctx, px, py, 52, 1, '#2c3444');
    labelCtx.textAlign = 'center';
    labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
    labelCtx.fillStyle = '#f1f5f9';
    labelCtx.fillText(c.display_name, (px + 26) * scale, (py + 10) * scale);
    labelCtx.font = `500 ${Math.round(7.5 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle =
      c.activity === 'SERVED'
        ? '#4be0a3'
        : c.activity === 'LEFT_FULL'
          ? '#ff8787'
          : c.activity === 'CUTTING'
            ? '#ffd87a'
            : '#94a3b8';
    labelCtx.fillText(
      c.activity === 'WAITING_CHAIR'
        ? 'WAITING'
        : c.activity === 'LEFT_FULL'
          ? 'LEFT FULL'
          : c.activity,
      (px + 26) * scale,
      (py + 21) * scale
    );
  });

  labelCtx.textAlign = 'center';
  labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "JetBrains Mono", monospace`;
  labelCtx.fillStyle = '#cbd5e1';
  labelCtx.fillText(
    `WAITING: ${waitingCount}/${chairCount}`,
    248 * scale,
    136 * scale
  );
  labelCtx.fillText(cutting ? 'BARBER: CUTTING' : 'BARBER: SLEEPING', 102 * scale, 136 * scale);
}

function drawReadersWritersScene(
  ctx: CanvasRenderingContext2D,
  labelCtx: CanvasRenderingContext2D,
  scale: number,
  snapshot: SimulationSnapshot | null,
  tick: number
) {
  drawWoodFloor(ctx, '#1e2128', '#232730', '#16191f');

  // Back library bookshelves
  r(ctx, 0, 0, VW, 42, '#2b201b');
  for (let bx = 12; bx < VW - 12; bx += 52) {
    r(ctx, bx, 6, 44, 34, '#4a3325');
    r(ctx, bx + 2, 16, 40, 2, '#2e1e15');
    r(ctx, bx + 2, 28, 40, 2, '#2e1e15');
    const bookColors = ['#b84a4a', '#3b6ea5', '#3d8b65', '#d49a38', '#7a52a3'];
    for (let k = 0; k < 7; k++) {
      r(ctx, bx + 4 + k * 5, 8, 4, 8, bookColors[(k + bx) % bookColors.length]);
      r(ctx, bx + 4 + k * 5, 19, 4, 9, bookColors[(k + 2) % bookColors.length]);
      r(ctx, bx + 4 + k * 5, 31, 4, 8, bookColors[(k + 4) % bookColors.length]);
    }
  }

  const activeReaders = snapshot?.active_readers ?? [];
  const activeWriter = snapshot?.active_writer ?? null;
  const raceViolation = snapshot?.violations.some((v) => v.code === 'MUTUAL_EXCLUSION') ?? false;
  const wrtSem = snapshot?.semaphores.find((s) => /wrt|rw|write/i.test(s.id));

  // Central illuminated archive ledger pedestal
  const glow = raceViolation
    ? 'rgba(229,91,91,0.3)'
    : activeWriter
      ? 'rgba(229,169,59,0.28)'
      : activeReaders.length > 0
        ? 'rgba(91,158,229,0.28)'
        : 'rgba(148,163,184,0.12)';
  drawPixelEllipse(ctx, 160, 102, 42, 24, glow);
  r(ctx, 134, 84, 52, 26, '#5c3c24');
  r(ctx, 138, 78, 44, 18, '#7a5031');
  // Open illuminated ledger book
  r(ctx, 144, 72, 32, 14, '#e9e2cc');
  r(ctx, 159, 72, 2, 14, '#c7bea2');
  r(ctx, 147, 76, 10, 1, '#5a6270');
  r(ctx, 147, 79, 8, 1, '#5a6270');
  r(ctx, 163, 76, 10, 1, activeWriter ? '#d98a1c' : '#5a6270');
  r(ctx, 163, 79, 9, 1, activeWriter ? '#d98a1c' : '#5a6270');

  // Lock badge on pedestal
  drawMiniLock(ctx, 160, 62, (wrtSem?.value ?? 1) === 0 || Boolean(activeWriter));

  // Readers on the left
  const readers = snapshot?.processes.filter((p) => p.role === 'reader') ?? [];
  readers.forEach((rd, idx) => {
    const rx = 56;
    const ry = 70 + idx * 42;
    const isReading = rd.activity === 'READING' || activeReaders.includes(rd.id);
    // Reading desk
    r(ctx, rx + 18, ry - 4, 24, 12, '#4a3628');
    if (isReading) {
      r(ctx, rx + 24, ry - 6, 12, 6, '#e9e2cc');
      r(ctx, rx + 29, ry - 6, 1, 6, '#3b6ea5');
    }
    const pal = PHIL_COLORS[0];
    drawPixelCharacter(
      ctx,
      rx,
      ry,
      pal.robe,
      pal.trim,
      pal.hair,
      pal.skin,
      isReading ? Math.sin(tick * 0.16 + idx) * 1 : 0,
      isReading ? 'READING' : rd.state === 'BLOCKED' ? 'HUNGRY' : 'IDLE'
    );
    labelCtx.textAlign = 'center';
    labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
    labelCtx.fillStyle = '#f1f5f9';
    labelCtx.fillText(rd.display_name, rx * scale, (ry + 17) * scale);
    labelCtx.font = `500 ${Math.round(8 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle = isReading ? '#60a5fa' : rd.state === 'BLOCKED' ? '#f59f5b' : '#94a3b8';
    labelCtx.fillText(
      isReading ? 'READING' : rd.state === 'BLOCKED' ? `WAIT ${rd.blocked_on}` : 'IDLE',
      rx * scale,
      (ry + 25) * scale
    );
  });

  // Writers on the right
  const writers = snapshot?.processes.filter((p) => p.role === 'writer') ?? [];
  writers.forEach((wr, idx) => {
    const wx = 264;
    const wy = 88 + idx * 52;
    const isWriting = wr.activity === 'WRITING' || activeWriter === wr.id;
    r(ctx, wx - 42, wy - 4, 24, 12, '#4a3628');
    if (isWriting) {
      r(ctx, wx - 36, wy - 6, 12, 6, '#f6e7c4');
      // Animated quill
      const qx = wx - 32 + (Math.floor(tick / 6) % 4);
      r(ctx, qx, wy - 11, 2, 6, '#f5c542');
    }
    const pal = PHIL_COLORS[4];
    drawPixelCharacter(
      ctx,
      wx,
      wy,
      pal.robe,
      pal.trim,
      pal.hair,
      pal.skin,
      isWriting ? Math.sin(tick * 0.28 + idx) * 1.3 : 0,
      isWriting ? 'WRITING' : wr.state === 'BLOCKED' ? 'HUNGRY' : 'IDLE'
    );
    labelCtx.textAlign = 'center';
    labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "Plus Jakarta Sans", sans-serif`;
    labelCtx.fillStyle = '#f1f5f9';
    labelCtx.fillText(wr.display_name, wx * scale, (wy + 17) * scale);
    labelCtx.font = `500 ${Math.round(8 * scale / 2)}px "JetBrains Mono", monospace`;
    labelCtx.fillStyle = isWriting ? '#f5b742' : wr.state === 'BLOCKED' ? '#f59f5b' : '#94a3b8';
    labelCtx.fillText(
      isWriting ? 'WRITING' : wr.state === 'BLOCKED' ? `WAIT ${wr.blocked_on}` : 'IDLE',
      wx * scale,
      (wy + 25) * scale
    );
  });

  // Center archive status readout
  labelCtx.textAlign = 'center';
  labelCtx.font = `600 ${Math.round(9 * scale / 2)}px "JetBrains Mono", monospace`;
  labelCtx.fillStyle = raceViolation ? '#ff8787' : '#e2e8f0';
  labelCtx.fillText(
    raceViolation
      ? 'DATA RACE DETECTED'
      : `read_count: ${snapshot?.shared_vars['read_count'] ?? activeReaders.length}`,
    160 * scale,
    126 * scale
  );
  labelCtx.font = `500 ${Math.round(8.5 * scale / 2)}px "JetBrains Mono", monospace`;
  labelCtx.fillStyle = (wrtSem?.value ?? 1) === 0 ? '#f59f5b' : '#4be0a3';
  labelCtx.fillText(`wrt = ${wrtSem?.value ?? 1}`, 160 * scale, 138 * scale);
}

export function PixelStage({ problem, snapshot, activeEvent, isPlaying }: PixelStageProps) {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ problem, snapshot, activeEvent, isPlaying });

  stateRef.current = { problem, snapshot, activeEvent, isPlaying };

  useEffect(() => {
    if (!bufferCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = VW;
      c.height = VH;
      bufferCanvasRef.current = c;
    }

    let frameId = 0;
    let tick = 0;

    const render = () => {
      const canvas = displayCanvasRef.current;
      const buf = bufferCanvasRef.current;
      if (!canvas || !buf) {
        frameId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(320, Math.round(rect.width * dpr));
      const targetH = Math.max(192, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const bCtx = buf.getContext('2d');
      const dCtx = canvas.getContext('2d');
      if (!bCtx || !dCtx) return;

      bCtx.imageSmoothingEnabled = false;
      dCtx.imageSmoothingEnabled = false;

      const scaleX = targetW / VW;
      const { problem: curProblem, snapshot: curSnap } = stateRef.current;

      // Clear display label layer by blitting buffer after drawing pixel art
      // First draw pixel art onto buffer, then draw onto display canvas, then crisp labels!
      const tempLabels: Array<() => void> = [];
      const proxyLabelCtx = new Proxy(dCtx, {
        get(target, prop) {
          if (prop === 'fillText') {
            return (text: string, x: number, y: number) => {
              const font = target.font;
              const align = target.textAlign;
              const fill = target.fillStyle;
              tempLabels.push(() => {
                dCtx.font = font;
                dCtx.textAlign = align;
                dCtx.fillStyle = 'rgba(10,12,16,0.75)';
                dCtx.fillText(text, x + 1, y + 1);
                dCtx.fillStyle = fill;
                dCtx.fillText(text, x, y);
              });
            };
          }
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, prop, value) {
          return Reflect.set(target, prop, value);
        },
      });

      if (curProblem === 'dining_philosophers') {
        drawDiningScene(bCtx, proxyLabelCtx, scaleX, curSnap, tick);
      } else if (curProblem === 'sleeping_barber') {
        drawBarberScene(bCtx, proxyLabelCtx, scaleX, curSnap, tick);
      } else {
        drawReadersWritersScene(bCtx, proxyLabelCtx, scaleX, curSnap, tick);
      }

      // Blit pixel buffer cleanly scaled
      dCtx.clearRect(0, 0, targetW, targetH);
      dCtx.drawImage(buf, 0, 0, VW, VH, 0, 0, targetW, targetH);

      // Draw crisp text labels above pixel art
      for (const fn of tempLabels) fn();

      tick += 1;
      frameId = requestAnimationFrame(render);
    };

    frameId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frameId);
  }, []);

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-[#2a3140] bg-[#161922]">
      <canvas
        ref={displayCanvasRef}
        className="pixel-canvas block aspect-[320/192] w-full"
        aria-label={`Pixel-art simulation stage for ${problem.replace('_', ' ')}`}
      />
      {/* Clean single-line event caption bar below pixel viewport */}
      <div className="flex items-center justify-between gap-4 border-t border-[#262d3b] bg-[#151821] px-4 py-2 text-xs">
        <span className="truncate font-mono text-[#d5dce6]">
          {activeEvent?.summary || 'Press Play or Step to run the deterministic simulation.'}
        </span>
        <span className="shrink-0 font-mono tabular-nums text-[#8d98ac]">
          {snapshot ? `Step ${snapshot.step}` : 'Step 0'}
        </span>
      </div>
    </div>
  );
}
