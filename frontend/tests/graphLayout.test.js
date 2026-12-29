import test from "node:test";
import assert from "node:assert/strict";
import { eventLayout, relationshipLayout, nodeWidth, nodeHeight } from "../src/graphLayout.js";
import { directedRelationships, orderedEvents, eventSequenceLinks, relationshipGraph } from "../src/graphPresentation.js";

const relation = (from, to, label, itemId) => ({
  itemId, label, subject: { itemText: from }, object: { itemText: to }, itemText: from + label + to,
});

test("directed labels preserve opposite, repeated and reflexive records without double-counting a loop", () => {
  const graph = relationshipGraph([
    relation("叶青", "许舟", "邀请", 1), relation("许舟", "叶青", "回复", 2),
    relation("叶青", "许舟", "邀请", 3), relation("叶青", "许舟", "委托", 4), relation("叶青", "叶青", "自述", 5),
  ]);
  const links = directedRelationships(graph.edges);
  assert.deepEqual(links.map(link => [link.label, link.records.map(record => record.itemId)]),
    [["邀请、委托", [1, 3, 4]], ["回复", [2]], ["自述", [5]]]);
  assert.equal(graph.nodes[0].facts.length, 5);
});

function checkBoxes({ width, height, positions, routes = new Map() }) {
  const boxes = positions.map(([x, y]) => [x, y, nodeWidth, nodeHeight]);
  for (const { x, y, path } of routes.values()) {
    assert.doesNotMatch(path, /NaN|Infinity|undefined/);
    boxes.push([x - 55, y - 13, 110, 26]);
  }
  for (const [i, [x, y, w, h]] of boxes.entries()) {
    assert.ok(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
    for (const [left, top, bw, bh] of boxes.slice(i + 1))
      assert.ok(x + w <= left || left + bw <= x || y + h <= top || top + bh <= y);
  }
}

test("independent label rails avoid overlaps across hubs, reciprocal edges, cycles, loops and isolates", () => {
  for (const narrow of [true, false]) {
    for (const count of [1, 2, 7, 18, 32]) {
      const nodes = Array.from({ length: count }, (_, id) => ({ id }));
      const links = [];
      const connect = (from, to) => links.push({ id: "a" + links.length, from, to });
      checkBoxes(relationshipLayout(nodes, links, narrow));
      connect(0, 0);
      for (let i = 1; i < count - 1; i++) {
        connect(0, i);
        connect(i, 0);
        if (i > 1) connect(i - 1, i);
      }
      const layout = relationshipLayout(nodes, links, narrow);
      assert.equal(layout.routes.size, links.length);
      assert.equal(new Set([...layout.routes.values()].map(entry => entry.path)).size, links.length);
      assert.deepEqual(layout, relationshipLayout(nodes, links, narrow));
      checkBoxes(layout);
    }
  }
  const eventIsolated = relationshipLayout([{ id: "e1" }], [], false, "未关联的事件");
  assert.equal(eventIsolated.groups[0].label, "未关联的事件");
});

test("dated passages anchor one narrative; undated passages stay with their source instead of gaining dates", () => {
  const event = (start, ...dates) => ({
    spans: [{ start }], roles: { time: dates.map(itemText => ({ itemText })) },
  });
  const items = [
    event(10, "2024年4月6日"), event(4, "同年三月"), event(15, "2024/02/29"),
    event(6, "2024-04-06"), event(24, "2024.04.061"), event(8, "2024年1月1日", "2024年2月1日"),
    event(12, "2023年2月29日"), event(22), event(14, "2024年2月27日至2024年2月28日"),
  ];
  assert.equal(orderedEvents([event(1, "2024-03-01 27:30")])[0].timestamp, null);
  assert.equal(orderedEvents([event(1, "2024年3月1日下午3点")])[0].timestamp, Date.UTC(2024, 2, 1));
  const ordered = orderedEvents(items);
  assert.deepEqual(ordered.map(entry => entry.item.spans[0].start), [15, 22, 24, 4, 6, 8, 10, 12, 14]);
  const layout = eventLayout(ordered.map(entry => ({ ...entry, dated: entry.timestamp !== null })));
  assert.deepEqual(layout.groups.map(group => group.count), [9]);
  assert.equal(layout.groups[0].readingOrder,true);
  assert.equal(ordered.filter(row=>row.timestamp===null).length,6);
  assert.equal(eventSequenceLinks(ordered).length,8);
  assert.ok(eventSequenceLinks(ordered).every(link=>link.readingOrder && !link.sameDay));
  assert.deepEqual(eventSequenceLinks([event(1),event(2)].map(()=>({timestamp:1})))[0].sameDay,true);
  assert.deepEqual(orderedEvents([event(10),event(2)]).map(e=>e.item.spans[0].start),[2,10]);
});

test("timeline has bounded, disjoint slots for every date/unknown split at desktop and narrow widths", () => {
  for (const narrow of [true, false]) {
    for (const count of [0, 1, 2, 3, 8, 14, 26])
      for (let known = 0; known <= count; known++) {
        const nodes = Array.from({ length: count }, (_, i) => ({ dated: i < known, timestamp: i }));
        const layout = eventLayout(nodes, narrow);
        assert.equal(layout.positions.length, count);
        checkBoxes(layout);
      }
  }
});
