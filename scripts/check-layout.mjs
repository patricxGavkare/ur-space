import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

function assertNoNaN(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `Expected finite number at ${path}, got ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoNaN(item, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaN(v, `${path}.${k}`);
    }
  }
}

function boxesOverlapWithMargin(a, b, margin = 0) {
  return (
    a.x - margin < b.x + b.width &&
    a.x + a.width + margin > b.x &&
    a.y - margin < b.y + b.height &&
    a.y + a.height + margin > b.y
  );
}

function getAbsRect(node, nodeMap) {
  let x = node.position.x;
  let y = node.position.y;
  let pid = node.parentId;
  while (pid) {
    const parent = nodeMap.get(pid);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    pid = parent.parentId;
  }
  return {
    x,
    y,
    width: node.style?.width ?? 260,
    height: node.style?.height ?? 200,
  };
}

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const layout = await server.ssrLoadModule('/src/utils/canvasLayout.ts');

    const vp = { x: 100, y: 50, width: 1200, height: 800 };

    // 1. Empty canvas => viewport center
    const emptySpot = layout.findFreeSpot([], { width: 216, height: 136 }, vp);
    assert.deepEqual(emptySpot, {
      x: 100 + 600 - 108,
      y: 50 + 400 - 68,
      strategy: 'viewport-free',
    });

    // 2. Card(s) in center => nearest free spot in viewport, no overlap with 24px margin
    const centerCard = {
      id: 'c1',
      type: 'sticky',
      position: { x: emptySpot.x, y: emptySpot.y },
      style: { width: 216, height: 136 },
      data: { title: 'Center' },
    };
    const spot2 = layout.findFreeSpot([centerCard], { width: 216, height: 136 }, vp);
    assert.equal(spot2.strategy, 'viewport-free');
    assert.equal(
      boxesOverlapWithMargin(
        { x: spot2.x, y: spot2.y, width: 216, height: 136 },
        { x: centerCard.position.x, y: centerCard.position.y, width: 216, height: 136 },
        24
      ),
      false
    );

    // Deterministic check
    const spot2Repeat = layout.findFreeSpot([centerCard], { width: 216, height: 136 }, vp);
    assert.deepEqual(spot2, spot2Repeat);

    // 3. Completely full viewport => beyond-view (rightmost + 60 gap, same row)
    const crowdedVp = { x: 0, y: 0, width: 1000, height: 700 };
    const packedNodes = [];
    let pid = 0;
    for (let x = 0; x < 1000; x += 240) {
      for (let y = 0; y < 700; y += 220) {
        packedNodes.push({
          id: `packed-${pid++}`,
          type: 'sticky',
          position: { x, y },
          style: { width: 216, height: 196 },
          data: {},
        });
      }
    }
    const packedMap = new Map(packedNodes.map((n) => [n.id, n]));
    const rightmostPackedEdge = Math.max(
      ...packedNodes.map((n) => n.position.x + n.style.width)
    );
    const beyondTodo = layout.findFreeSpot(packedNodes, { width: 288, height: 270 }, crowdedVp);
    assert.equal(beyondTodo.strategy, 'beyond-view');
    assert.ok(beyondTodo.x >= rightmostPackedEdge + 60);
    for (const n of packedNodes) {
      assert.equal(
        boxesOverlapWithMargin(
          { x: beyondTodo.x, y: beyondTodo.y, width: 288, height: 270 },
          getAbsRect(n, packedMap),
          24
        ),
        false
      );
    }

    // 4. Huge card (Journal 1100x760) in a crowded canvas => beyond-view, no overlap
    const hugeCanvasNodes = [
      {
        id: 'left-1',
        type: 'todo',
        position: { x: 100, y: 120 },
        style: { width: 288, height: 270 },
        data: {},
      },
      {
        id: 'mid-1',
        type: 'habit',
        position: { x: 460, y: 100 },
        style: { width: 520, height: 380 },
        data: {},
      },
    ];
    const hugeSpot = layout.findFreeSpot(
      hugeCanvasNodes,
      { width: 1100, height: 760 },
      { x: 0, y: 0, width: 1280, height: 800 }
    );
    assert.equal(hugeSpot.strategy, 'beyond-view');
    assert.ok(hugeSpot.x >= 460 + 520 + 60);
    for (const n of hugeCanvasNodes) {
      assert.equal(
        boxesOverlapWithMargin(
          { x: hugeSpot.x, y: hugeSpot.y, width: 1100, height: 760 },
          { x: n.position.x, y: n.position.y, width: n.style.width, height: n.style.height },
          24
        ),
        false
      );
    }

    // 5. Zones:
    // 5a. Card prefers outside zone if free space exists in viewport
    const smallZone = {
      id: 'z-small',
      type: 'groupZone',
      position: { x: 450, y: 250 },
      style: { width: 420, height: 300 },
      data: { label: 'Z1', fontSize: 14 },
    };
    const cardWithZone = layout.findFreeSpot([smallZone], { width: 216, height: 136 }, vp);
    assert.equal(cardWithZone.strategy, 'viewport-free');
    assert.equal(
      boxesOverlapWithMargin(
        { x: cardWithZone.x, y: cardWithZone.y, width: 216, height: 136 },
        { x: smallZone.position.x, y: smallZone.position.y, width: 420, height: 300 },
        24
      ),
      false
    );

    // 5b. Card falls back inside a viewport-filling empty zone ('viewport-in-zone') when outside has no room
    const hugeEmptyZone = {
      id: 'z-huge',
      type: 'groupZone',
      position: { x: -200, y: -200 },
      style: { width: 2000, height: 1600 },
      data: { label: 'All Space', fontSize: 14 },
    };
    const inZoneFallback = layout.findFreeSpot([hugeEmptyZone], { width: 216, height: 136 }, vp);
    assert.equal(inZoneFallback.strategy, 'viewport-in-zone');

    // 5c. Dropped onto a zone (preferZoneId) lands inside zone without overlapping existing cards inside zone
    const cardInsideZone = {
      id: 'z-child-card',
      type: 'sticky',
      parentId: 'z-small',
      position: { x: 102, y: 82 },
      style: { width: 216, height: 136 },
      data: {},
    };
    const zoneDrop = layout.findFreeSpot(
      [smallZone, cardInsideZone],
      { width: 160, height: 120 },
      vp,
      {
        preferZoneId: 'z-small',
        confineToZone: true,
        startPoint: { x: 660, y: 400 },
      }
    );
    assert.equal(zoneDrop.strategy, 'zone-free');
    const zNodesMap = new Map([
      [smallZone.id, smallZone],
      [cardInsideZone.id, cardInsideZone],
    ]);
    assert.equal(
      boxesOverlapWithMargin(
        { x: zoneDrop.x, y: zoneDrop.y, width: 160, height: 120 },
        getAbsRect(cardInsideZone, zNodesMap),
        24
      ),
      false
    );

    // 5d. New zone (isZone: true) never overlaps other zones even if empty zone fills viewport
    const newZoneSpot = layout.findFreeSpot([smallZone], { width: 420, height: 300 }, vp, {
      isZone: true,
    });
    assert.equal(
      boxesOverlapWithMargin(
        { x: newZoneSpot.x, y: newZoneSpot.y, width: 420, height: 300 },
        { x: smallZone.position.x, y: smallZone.position.y, width: 420, height: 300 },
        24
      ),
      false
    );
    const zoneOverHuge = layout.findFreeSpot([hugeEmptyZone], { width: 420, height: 300 }, vp, {
      isZone: true,
    });
    assert.equal(zoneOverHuge.strategy, 'beyond-view');
    assert.ok(zoneOverHuge.x >= 1800 + 60);

    // 6. Locked nodes still count as obstacles
    const lockedCenterCard = {
      id: 'locked-center',
      type: 'todo',
      draggable: false,
      position: { x: 556, y: 315 },
      style: { width: 288, height: 270 },
      data: { title: 'Pinned', positionLocked: true },
    };
    const aroundLocked = layout.findFreeSpot([lockedCenterCard], { width: 216, height: 136 }, vp);
    assert.equal(
      boxesOverlapWithMargin(
        { x: aroundLocked.x, y: aroundLocked.y, width: 216, height: 136 },
        { x: 556, y: 315, width: 288, height: 270 },
        24
      ),
      false
    );

    // 7. Duplicate helper places copy at free non-overlapping spot
    const dup = layout.duplicateNodeInFreeSpot([lockedCenterCard], lockedCenterCard, 'dup-1', vp);
    assert.equal(dup.node.data.positionLocked, undefined);
    assert.equal(
      boxesOverlapWithMargin(
        { x: dup.node.position.x, y: dup.node.position.y, width: 288, height: 270 },
        { x: 556, y: 315, width: 288, height: 270 },
        24
      ),
      false
    );

    // 8. 2000 nodes performance (< 50 ms) & non-overlap
    const stressNodes = [];
    for (let i = 0; i < 2000; i++) {
      const col = i % 50;
      const row = Math.floor(i / 50);
      if (i % 40 === 0) {
        stressNodes.push({
          id: `sz-${i}`,
          type: 'groupZone',
          position: { x: col * 260, y: row * 220 },
          style: { width: 320, height: 260 },
          data: { label: `Zone ${i}`, fontSize: 14 },
        });
      } else {
        stressNodes.push({
          id: `sc-${i}`,
          type: 'sticky',
          position: { x: col * 260, y: row * 220 },
          style: { width: 216, height: 136 },
          data: { positionLocked: i % 5 === 0 },
        });
      }
    }
    const stressVp = { x: 0, y: 0, width: 1280, height: 800 };
    const t0 = performance.now();
    const stressSpot = layout.findFreeSpot(stressNodes, { width: 288, height: 270 }, stressVp);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 50, `Expected findFreeSpot on 2000 nodes < 50ms, took ${elapsedMs.toFixed(2)}ms`);

    const stressMap = new Map(stressNodes.map((n) => [n.id, n]));
    for (const n of stressNodes) {
      assert.equal(
        boxesOverlapWithMargin(
          { x: stressSpot.x, y: stressSpot.y, width: 288, height: 270 },
          getAbsRect(n, stressMap),
          24
        ),
        false
      );
    }

    // 9. NaN / malformed inputs produce finite output
    const dirtySpot = layout.findFreeSpot(
      [
        {
          id: 'bad',
          type: 'sticky',
          position: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
          style: { width: Number.NaN, height: -50 },
          data: {},
        },
      ],
      { width: Number.NaN, height: 0 },
      { x: Number.NaN, y: 0, width: -10, height: Number.NaN }
    );
    assertNoNaN(dirtySpot, 'dirtySpot');
    assertNoNaN(emptySpot, 'emptySpot');
    assertNoNaN(beyondTodo, 'beyondTodo');
    assertNoNaN(hugeSpot, 'hugeSpot');
    assertNoNaN(zoneDrop, 'zoneDrop');
    assertNoNaN(stressSpot, 'stressSpot');

    console.log(
      `Layout checks PASSED (empty center, crowded spiral, beyond-view, huge card, zones/sub-zones, locked obstacles, duplicate, 2000-node stress in ${elapsedMs.toFixed(1)}ms, deterministic, zero NaN).`
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
