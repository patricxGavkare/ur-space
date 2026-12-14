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

    // 1. Aspect-based card sizing (portrait, square, wide, extreme, invalid)
    const portrait = layout.computeImageCardSize(0.625);
    assert.deepEqual(portrait, { width: 320, height: 512 });

    const veryTall = layout.computeImageCardSize(0.2);
    assert.deepEqual(veryTall, { width: 320, height: 520 });

    const wide = layout.computeImageCardSize(2.0);
    assert.deepEqual(wide, { width: 320, height: 200 });

    const square = layout.computeImageCardSize(1.0);
    assert.deepEqual(square, { width: 320, height: 320 });

    const invalidAspect = layout.computeImageCardSize(0);
    assertNoNaN(invalidAspect, 'computeImageCardSize(0)');
    assert.ok(invalidAspect.width > 0 && invalidAspect.height >= 200);

    // 2. Fewer than 2 images in a zone leaves nodes unchanged
    const singleImgNodes = [
      { id: 'z1', type: 'groupZone', position: { x: 0, y: 0 }, data: { label: 'Z' }, style: { width: 500, height: 400 } },
      { id: 'img1', type: 'fileLink', parentId: 'z1', position: { x: 40, y: 90 }, data: { fileType: 'image' }, style: { width: 320, height: 240 } },
    ];
    assert.equal(layout.tidyImagesInZone(singleImgNodes, 'z1'), singleImgNodes);

    // 3. 30 mixed-aspect images inside a zone + 1 sticky note -> zero overlaps, equal spacing, parent precedes children
    const nodes30 = [
      { id: 'outer', type: 'groupZone', position: { x: 0, y: 0 }, data: { label: 'Outer', fontSize: 14 }, style: { width: 600, height: 500 } },
      { id: 'z-mix', type: 'groupZone', parentId: 'outer', position: { x: 30, y: 70 }, data: { label: 'Mandala & Pages', fontSize: 14 }, style: { width: 400, height: 350 } },
      { id: 'sticky-1', type: 'sticky', parentId: 'z-mix', position: { x: 24, y: 66 }, data: { content: 'Notes' }, style: { width: 256, height: 180 } },
    ];
    for (let i = 0; i < 30; i += 1) {
      const isPortrait = i % 3 === 0;
      const isCustomWidth = i === 4;
      nodes30.push({
        id: `img-${i}`,
        type: 'fileLink',
        parentId: 'z-mix',
        position: { x: (i % 5) * 90 + 10, y: Math.floor(i / 5) * 70 + 100 },
        data: { fileType: 'image', title: `Image ${i}` },
        style: {
          width: isCustomWidth ? 480 : 320,
          height: isPortrait ? 460 : 200,
        },
      });
    }

    const arranged = layout.tidyImagesInZone(nodes30, 'z-mix');
    assertNoNaN(arranged, 'tidyImagesInZone(30)');

    // Zones precede children in topological order
    const firstNonZoneIdx = arranged.findIndex((n) => n.type !== 'groupZone');
    assert.ok(firstNonZoneIdx >= 2, 'Both zones should precede non-zone children');

    const zoneAfter = arranged.find((n) => n.id === 'z-mix');
    const outerAfter = arranged.find((n) => n.id === 'outer');
    const childrenAfter = arranged.filter((n) => n.parentId === 'z-mix');

    const boxes = childrenAfter.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width: Number(n.style?.width ?? 320),
      height: Number(n.style?.height ?? 240),
    }));

    // Zero overlaps between any two children (sticky note or any of the 30 images)
    for (let i = 0; i < boxes.length; i += 1) {
      assert.ok(boxes[i].x >= 24, `${boxes[i].id} left padding`);
      assert.ok(
        boxes[i].x + boxes[i].width + 24 <= Number(zoneAfter.style.width),
        `${boxes[i].id} fits inside zone width`
      );
      assert.ok(
        boxes[i].y + boxes[i].height + 24 <= Number(zoneAfter.style.height),
        `${boxes[i].id} fits inside zone height`
      );
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.equal(
          boxesOverlap(boxes[i], boxes[j]),
          false,
          `Overlap detected between ${boxes[i].id} and ${boxes[j].id}`
        );
      }
    }

    // Outer enclosing zone should also expand to fit expanded inner sub-zone
    assert.ok(
      zoneAfter.position.x + Number(zoneAfter.style.width) + 24 <= Number(outerAfter.style.width),
      'Outer zone expanded horizontally'
    );
    assert.ok(
      zoneAfter.position.y + Number(zoneAfter.style.height) + 24 <= Number(outerAfter.style.height),
      'Outer zone expanded vertically'
    );

    // 4. fitZoneToContents shrinks oversized zone cleanly while preserving absolute child coordinates
    const looseNodes = [
      { id: 'z-fit', type: 'groupZone', position: { x: 100, y: 100 }, data: { label: 'Fit', fontSize: 14 }, style: { width: 1400, height: 1200 } },
      { id: 'c1', type: 'sticky', parentId: 'z-fit', position: { x: 200, y: 200 }, style: { width: 216, height: 136 } },
      { id: 'c2', type: 'sticky', parentId: 'z-fit', position: { x: 450, y: 260 }, style: { width: 216, height: 136 } },
    ];
    const fitted = layout.fitZoneToContents(looseNodes, 'z-fit');
    assertNoNaN(fitted, 'fitZoneToContents');
    const fittedZone = fitted.find((n) => n.id === 'z-fit');
    const fittedC1 = fitted.find((n) => n.id === 'c1');
    const fittedC2 = fitted.find((n) => n.id === 'c2');
    assert.equal(fittedZone.position.x + fittedC1.position.x, 300, 'c1 absolute x preserved');
    assert.equal(fittedZone.position.y + fittedC1.position.y, 300, 'c1 absolute y preserved');
    assert.equal(fittedZone.position.x + fittedC2.position.x, 550, 'c2 absolute x preserved');
    assert.equal(fittedZone.position.y + fittedC2.position.y, 360, 'c2 absolute y preserved');
    assert.ok(Number(fittedZone.style.width) < 1400 && Number(fittedZone.style.height) < 1200, 'Zone shrank tightly');

    console.log(
      'Image card checks PASSED (aspect sizing portrait/wide/tall/invalid, <2 no-op, 30-image zone grid zero overlaps & ancestor expansion, fitZoneToContents, no NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
