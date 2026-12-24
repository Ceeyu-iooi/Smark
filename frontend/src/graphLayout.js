/** Logical SVG units. Relationship badges have their own rails, never a node midpoint. */
export const nodeWidth = 192, nodeHeight = 64;
const gap = 24, rowHeight = 96, labelHeight = 40;

export function timelineLayout(count, narrow = false, columns = Math.ceil(Math.sqrt(narrow ? count / 3.5 : count))) {
  columns = Math.max(1, columns);
  const rows = Math.ceil(count / columns);
  return {
    width: columns * 256 - 16,
    height: Math.max(0, rows * 128 - 16),
    positions: Array.from({ length: count }, (_, i) => {
      const row = Math.floor(i / columns);
      const column = row % 2 ? columns - 1 - i % columns : i % columns;
      return [gap + column * 256, gap + row * 128];
    }),
  };
}

/** Only an explicit date establishes chronology. Unknowns are a separate reading-order index. */
export function eventLayout(nodes, narrow) {
  if (!nodes.length) return { width: 0, height: 0, positions: [], groups: [] };
  const known = nodes.filter(node => node.dated).length;
  const columns = Math.min(narrow ? 2 : 6, Math.max(1, Math.ceil(Math.sqrt(nodes.length))));
  const lane = timelineLayout(known, narrow, columns);
  const positions = lane.positions.map(([x, y]) => [x, y + 28]);
  const groups = [];
  const width = Math.max(narrow ? 0 : 740, lane.width);
  const inset = (width - lane.width) / 2;
  if (known) groups.push({ label: "按日期排列", count: known, x: inset + gap, y: 29, sameDay: nodes.some((node, i) => i && node.dated && node.timestamp === nodes[i - 1].timestamp) });
  if (nodes.length > known) {
    const y = known ? lane.height + 36 : 0;
    groups.push({ label: "日期待定 · 按原文排列", count: nodes.length - known, x: inset + gap, y: y + 29 });
    for (let i = 0; i < nodes.length - known; i++)
      positions.push([gap + i % columns * 256, y + 52 + Math.floor(i / columns) * rowHeight]);
  }
  return {
    width, height: Math.max(narrow ? 0 : 210, positions.at(-1)[1] + nodeHeight + gap),
    positions: positions.map(([x, y]) => [x + inset, y]), groups,
  };
}

/** A stable two-bank layout. Start with the most connected entity in each component,
 * then place its neighbours opposite. Cycles and self-references use outer rails.
 * Sorting on the neighbours' centres reduces crossings without a force simulation. */
function partition(nodes, links) {
  const neighbors = new Map(nodes.map(node => [node.id, new Set()]));
  const active = new Set();
  for (const { from, to } of links) {
    active.add(from);
    active.add(to);
    if (from === to) continue;
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
  }
  const order = nodes.map(node => node.id);
  const banks = [[], []], side = new Map();
  const seeds = order.filter(id => active.has(id)).sort((a, b) => neighbors.get(b).size - neighbors.get(a).size);
  function place(id, bank) {
    banks[bank].push(id);
    side.set(id, bank);
  }
  for (const seed of seeds) {
    if (side.has(seed)) continue;
    place(seed, banks[0].length > banks[1].length ? 1 : 0);
    const queue = [seed];
    for (let i = 0; i < queue.length; i++) {
      for (const next of neighbors.get(queue[i])) {
        if (!side.has(next)) {
          place(next, 1 - side.get(queue[i]));
          queue.push(next);
        }
      }
    }
  }
  for (const bank of [1, 0, 1]) {
    const peer = new Map(banks[1 - bank].map((id, i) => [id, i]));
    const center = new Map();
    banks[bank].forEach((id, i) => {
      const positions = [...neighbors.get(id)].filter(n => peer.has(n)).map(n => peer.get(n));
      center.set(id, positions.length ? positions.reduce((a, b) => a + b) / positions.length : i);
    });
    banks[bank].sort((a, b) => center.get(a) - center.get(b));
  }
  return { banks, side, isolated: order.filter(id => !active.has(id)) };
}

/** Independent label slots and connection ports keep parallel, reciprocal and loop
 * edges distinct. The middle of each path is straight so the badge stays readable. */
export function relationshipLayout(nodes, links, narrow = false, isolatedLabel = "未关联的人名") {
  const { banks, side, isolated } = partition(nodes, links);
  const rails = [[], [], []];
  for (const link of links) {
    const bank = side.get(link.from);
    rails[bank !== side.get(link.to) ? 1 : bank * 2].push(link);
  }
  const outside = narrow ? 144 : 188, middle = narrow ? 256 : 392;
  const left = gap + (rails[0].length ? outside : 0);
  const right = left + nodeWidth + middle;
  const contentWidth = links.length ? (banks[1].length ? right : left) + nodeWidth + gap + (rails[2].length ? outside : 0)
    : Math.min(narrow ? 2 : 4, Math.max(nodes.length, 1)) * (nodeWidth + gap) + gap;
  const width = Math.max(narrow || links.length ? 0 : 740, contentWidth);
  const inset = (width - contentWidth) / 2;
  const height = Math.max(links.length ? 200 : 0, ...banks.map(bank => bank.length * rowHeight),
    ...rails.map(rail => rail.length * labelHeight + (rail.length ? 16 : 0)));
  const byId = new Map(), routes = new Map(), groups = [];
  banks.forEach((bank, i) => bank.forEach((id, index) => {
    byId.set(id, [i ? right : left, height * (index + .5) / bank.length - nodeHeight / 2 + gap]);
  }));
  const center = id => byId.get(id)[1] + nodeHeight / 2;
  rails.forEach((rail, index) => {
    if (!rail.length) return;
    const ideal = edge => (center(edge.from) + center(edge.to)) / 2;
    rail.sort((a, b) => ideal(a) - ideal(b));
    const ports = new Map();
    const port = id => {
      if (!ports.has(id)) ports.set(id, []);
      const end = {};
      ports.get(id).push(end);
      return end;
    };
    const slots = rail.map(edge => ({
      edge, from: port(edge.from), to: port(edge.to),
    }));
    for (const [id, ends] of ports) {
      ends.forEach((end, i) => {
        end.y = center(id) + ((i + .5) / ends.length - .5) * 44;
        end.x = byId.get(id)[0] + (index === 2 || (index === 1 && !side.get(id)) ? nodeWidth + 3 : -3);
      });
    }
    slots.forEach(({ edge, from, to }, i) => {
      const x = [left - outside + 60, (left + nodeWidth + right) / 2, right + nodeWidth + outside - 60][index];
      const y = gap + height * (i + .5) / rail.length;
      let path;
      if (index === 1) {
        const direction = Math.sign(to.x - from.x), a = x - direction * 56, b = x + direction * 56;
        const offset = (a - from.x) / 2;
        path = `M${from.x} ${from.y} C${from.x + offset} ${from.y} ${a - offset} ${y} ${a} ${y} H${b} C${b + offset} ${y} ${to.x - offset} ${to.y} ${to.x} ${to.y}`;
      } else {
        const bend = (x + from.x) / 2, sign = Math.sign(to.y - from.y) || 1;
        path = `M${from.x} ${from.y} C${bend} ${from.y} ${x} ${y - 36 * sign} ${x} ${y - 14 * sign} V${y + 14 * sign} C${x} ${y + 36 * sign} ${bend} ${to.y} ${to.x} ${to.y}`;
      }
      routes.set(edge.id, { path, x, y });
    });
  });
  const columns = Math.max(1, Math.floor((contentWidth - gap) / (nodeWidth + gap)));
  const top = links.length ? height + gap * 2 : 0;
  if (isolated.length) {
    groups.push({ label: isolatedLabel || "未关联的人名", count: isolated.length, x: gap + inset, y: top + 26 });
    isolated.forEach((id, i) => byId.set(id, [inset + gap + i % columns * (nodeWidth + gap), top + 46 + Math.floor(i / columns) * rowHeight]));
  }
  return {
    width, height: Math.max(narrow ? 0 : 210, top + (isolated.length ? 46 + Math.ceil(isolated.length / columns) * rowHeight : 0)),
    positions: nodes.map(node => byId.get(node.id)), routes, groups,
  };
}
