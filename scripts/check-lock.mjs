import assert from 'node:assert/strict';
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

function boxesOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const layout = await server.ssrLoadModule('/src/utils/canvasLayout.ts');
    const fullBackup = await server.ssrLoadModule('/src/services/fullBackup.ts');

    // 1. isNodeMovable(node, globalLock) & withSyncedDraggables
    const unlockedNode = {
      id: 'n1',
      type: 'sticky',
      position: { x: 80, y: 120 },
      style: { width: 216, height: 136 },
      data: { title: 'Note', content: 'Open' },
    };
    const lockedNode = {
      id: 'n2',
      type: 'todo',
      position: { x: 80, y: 120 },
      style: { width: 288, height: 270 },
      data: { title: 'Locked Tasks', items: [], positionLocked: true },
    };

    assert.equal(layout.isNodeMovable(null, false), false);
    assert.equal(layout.isNodeMovable(undefined, false), false);
    assert.equal(layout.isNodeMovable(unlockedNode, false), true);
    assert.equal(layout.isNodeMovable(unlockedNode, true), false);
    assert.equal(layout.isNodeMovable(lockedNode, false), false);
    assert.equal(layout.isNodeMovable(lockedNode, true), false);

    // Turning global lock ON then OFF must preserve individual positionLocked
    const globallyLocked = layout.withSyncedDraggables([unlockedNode, lockedNode], true);
    assert.equal(globallyLocked[0].draggable, false);
    assert.equal(globallyLocked[1].draggable, false);
    assert.equal(globallyLocked[1].data.positionLocked, true);

    const globallyUnlocked = layout.withSyncedDraggables(globallyLocked, false);
    assert.equal(globallyUnlocked[0].draggable, true);
    assert.equal(globallyUnlocked[1].draggable, false);
    assert.equal(globallyUnlocked[1].data.positionLocked, true);

    // 2. Snapshot round trip & Export/Import ALL preserve positionLocked
    const snap = layout.cloneCanvasSnapshot([unlockedNode, lockedNode], []);
    assert.equal(snap.nodes[0].data.positionLocked, undefined);
    assert.equal(snap.nodes[1].data.positionLocked, true);
    // Mutation isolation
    snap.nodes[1].data.title = 'Changed in snap';
    assert.equal(lockedNode.data.title, 'Locked Tasks');

    const jsonSnap = JSON.parse(JSON.stringify(snap));
    assert.equal(jsonSnap.nodes[1].data.positionLocked, true);

    const wsStore = {
      activeWorkspaceId: 'ws-1',
      workspaces: [
        {
          id: 'ws-1',
          name: 'Main',
          nodes: [unlockedNode, lockedNode],
          edges: [],
          activityLogs: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    const backupJson = fullBackup.exportAllDataJson(wsStore, null, null, null, null);
    const parsedBackup = fullBackup.parseAndValidateFullBackup(backupJson);
    assert.equal(parsedBackup.workspaces.workspaces[0].nodes[1].data.positionLocked, true);
    assert.equal(parsedBackup.workspaces.workspaces[0].nodes[0].data.positionLocked, undefined);

    // 3. Duplicate resets positionLocked without mutating original
    const duplicated = layout.duplicateNodeForCanvas(lockedNode, 'n2-copy', { x: 40, y: 30 });
    assert.equal(duplicated.id, 'n2-copy');
    assert.equal(duplicated.data.positionLocked, undefined);
    assert.equal(duplicated.draggable, true);
    assert.deepEqual(duplicated.position, { x: 120, y: 150 });
    assert.equal(lockedNode.data.positionLocked, true);

    // 4. Layout helpers skip locked nodes & locked zones
    // 4a. applyZoneContainment does not attach locked free node or detach locked child
    const zone1 = {
      id: 'zone-1',
      type: 'groupZone',
      position: { x: 0, y: 0 },
      style: { width: 500, height: 400 },
      data: { label: 'Zone 1', fontSize: 14 },
    };
    const lockedFreeInsideZone = {
      id: 'free-locked',
      type: 'sticky',
      position: { x: 100, y: 100 },
      style: { width: 180, height: 120 },
      data: { title: 'Locked Free', positionLocked: true },
    };
    const lockedChildOutsideZone = {
      id: 'child-locked',
      type: 'sticky',
      parentId: 'zone-1',
      position: { x: 700, y: 100 },
      style: { width: 180, height: 120 },
      data: { title: 'Locked Child', positionLocked: true },
    };
    const afterContainmentFree = layout.applyZoneContainment(
      [zone1, lockedFreeInsideZone],
      'free-locked'
    );
    assert.equal(afterContainmentFree.find((n) => n.id === 'free-locked').parentId, undefined);

    const afterContainmentChild = layout.applyZoneContainment(
      [zone1, lockedChildOutsideZone],
      'child-locked'
    );
    assert.equal(afterContainmentChild.find((n) => n.id === 'child-locked').parentId, 'zone-1');
    assert.deepEqual(
      afterContainmentChild.find((n) => n.id === 'child-locked').position,
      { x: 700, y: 100 }
    );

    // 4b. fitZoneToContents skips locked zone completely
    const lockedZone = {
      id: 'zone-locked',
      type: 'groupZone',
      position: { x: 50, y: 60 },
      style: { width: 900, height: 700 },
      data: { label: 'Locked Zone', fontSize: 14, positionLocked: true },
    };
    const insideLockedZone = {
      id: 'child-in-locked-zone',
      type: 'sticky',
      parentId: 'zone-locked',
      position: { x: 80, y: 100 },
      style: { width: 200, height: 140 },
      data: { title: 'Child' },
    };
    const afterFitLocked = layout.fitZoneToContents([lockedZone, insideLockedZone], 'zone-locked');
    const fittedLockedZone = afterFitLocked.find((n) => n.id === 'zone-locked');
    assert.deepEqual(fittedLockedZone.position, { x: 50, y: 60 });
    assert.equal(fittedLockedZone.style.width, 900);
    assert.equal(fittedLockedZone.style.height, 700);

    // 4c. tidyImagesInZone skips locked image cards and avoids overlapping them
    const tidyZone = {
      id: 'tidy-zone',
      type: 'groupZone',
      position: { x: 0, y: 0 },
      style: { width: 520, height: 420 },
      data: { label: 'Photos', fontSize: 14, positionLocked: true },
    };
    const imgLocked = {
      id: 'img-locked',
      type: 'fileLink',
      parentId: 'tidy-zone',
      position: { x: 30, y: 80 },
      style: { width: 320, height: 220 },
      data: { fileName: 'pinned.png', fileType: 'image', positionLocked: true },
    };
    const imgFree1 = {
      id: 'img-free-1',
      type: 'fileLink',
      parentId: 'tidy-zone',
      position: { x: 10, y: 70 },
      style: { width: 320, height: 200 },
      data: { fileName: 'a.png', fileType: 'image' },
    };
    const imgFree2 = {
      id: 'img-free-2',
      type: 'fileLink',
      parentId: 'tidy-zone',
      position: { x: 20, y: 90 },
      style: { width: 320, height: 200 },
      data: { fileName: 'b.png', fileType: 'image' },
    };
    const afterTidy = layout.tidyImagesInZone([tidyZone, imgLocked, imgFree1, imgFree2], 'tidy-zone');
    const tidiedZone = afterTidy.find((n) => n.id === 'tidy-zone');
    const tidiedLocked = afterTidy.find((n) => n.id === 'img-locked');
    const tidiedFree1 = afterTidy.find((n) => n.id === 'img-free-1');
    const tidiedFree2 = afterTidy.find((n) => n.id === 'img-free-2');

    // Locked zone and locked image kept exact position/dimensions
    assert.equal(tidiedZone.style.width, 520);
    assert.equal(tidiedZone.style.height, 420);
    assert.deepEqual(tidiedLocked.position, { x: 30, y: 80 });

    const boxLocked = {
      x: tidiedLocked.position.x,
      y: tidiedLocked.position.y,
      width: tidiedLocked.style.width,
      height: tidiedLocked.style.height,
    };
    const boxFree1 = {
      x: tidiedFree1.position.x,
      y: tidiedFree1.position.y,
      width: tidiedFree1.style.width,
      height: tidiedFree1.style.height,
    };
    const boxFree2 = {
      x: tidiedFree2.position.x,
      y: tidiedFree2.position.y,
      width: tidiedFree2.style.width,
      height: tidiedFree2.style.height,
    };
    assert.equal(boxesOverlap(boxLocked, boxFree1), false);
    assert.equal(boxesOverlap(boxLocked, boxFree2), false);
    assert.equal(boxesOverlap(boxFree1, boxFree2), false);

    // 4d. autoArrangeNodes skips locked top-level node & locked child & locked zone
    const arrangeNodesInput = [
      lockedNode,
      {
        id: 'top-free',
        type: 'sticky',
        position: { x: 80, y: 120 },
        style: { width: 216, height: 136 },
        data: { title: 'Movable' },
      },
      lockedZone,
      {
        ...insideLockedZone,
        position: { x: 40, y: 90 },
      },
      {
        id: 'locked-child-in-locked-zone',
        type: 'sticky',
        parentId: 'zone-locked',
        position: { x: 500, y: 400 },
        style: { width: 200, height: 140 },
        data: { title: 'Pinned inside', positionLocked: true },
      },
    ];
    const arranged = layout.autoArrangeNodes(arrangeNodesInput);
    const arrangedLockedTop = arranged.find((n) => n.id === 'n2');
    const arrangedFreeTop = arranged.find((n) => n.id === 'top-free');
    const arrangedLockedZone = arranged.find((n) => n.id === 'zone-locked');
    const arrangedLockedChild = arranged.find((n) => n.id === 'locked-child-in-locked-zone');

    assert.deepEqual(arrangedLockedTop.position, { x: 80, y: 120 });
    assert.deepEqual(arrangedLockedZone.position, { x: 50, y: 60 });
    assert.equal(arrangedLockedZone.style.width, 900);
    assert.equal(arrangedLockedZone.style.height, 700);
    assert.deepEqual(arrangedLockedChild.position, { x: 500, y: 400 });

    // Free top-level card should not overlap locked top-level card or locked zone
    assert.equal(
      boxesOverlap(
        {
          x: arrangedFreeTop.position.x,
          y: arrangedFreeTop.position.y,
          width: arrangedFreeTop.style.width,
          height: arrangedFreeTop.style.height,
        },
        {
          x: arrangedLockedTop.position.x,
          y: arrangedLockedTop.position.y,
          width: arrangedLockedTop.style.width,
          height: arrangedLockedTop.style.height,
        }
      ),
      false
    );

    assertNoNaN(arranged, 'autoArrangeNodes');
    assertNoNaN(afterTidy, 'tidyImagesInZone');

    console.log(
      'Lock checks PASSED (isNodeMovable, global lock independence, snapshot & backup round-trip, duplicate unlock, zone containment, tidyImages, fitZoneToContents, autoArrange).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
