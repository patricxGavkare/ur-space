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

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const geom = await server.ssrLoadModule('/src/utils/annotationGeometry.ts');
    const storeMod = await server.ssrLoadModule('/src/services/annotationStorage.ts');
    const typesMod = await server.ssrLoadModule('/src/types/annotations.ts');
    const exportMod = await server.ssrLoadModule('/src/utils/annotationExport.ts');

    // 1. Screen <-> image coordinate transforms at multiple zoom/pan values
    const viewCases = [
      { zoom: 0.1, panX: 40, panY: 25, sx: 140, sy: 225 },
      { zoom: 0.5, panX: -120, panY: 80, sx: 280, sy: 330 },
      { zoom: 1, panX: 0, panY: 0, sx: 512.5, sy: 384.2 },
      { zoom: 2.5, panX: 150, panY: -90, sx: 650, sy: 410 },
      { zoom: 16, panX: -2400, panY: -1200, sx: 800, sy: 600 },
    ];
    for (const vc of viewCases) {
      const img = geom.screenToImagePoint(vc.sx, vc.sy, vc.panX, vc.panY, vc.zoom);
      assertNoNaN(img, 'screenToImagePoint');
      const back = geom.imageToScreenPoint(img.x, img.y, vc.panX, vc.panY, vc.zoom);
      assertNoNaN(back, 'imageToScreenPoint');
      assert.ok(Math.abs(back.x - vc.sx) < 1e-6, `Round-trip X mismatch for zoom ${vc.zoom}`);
      assert.ok(Math.abs(back.y - vc.sy) < 1e-6, `Round-trip Y mismatch for zoom ${vc.zoom}`);
    }
    const zeroZoom = geom.screenToImagePoint(100, 100, 10, 20, 0);
    assertNoNaN(zeroZoom, 'zeroZoom');

    // 2. Point rounding & dropping points closer than 1 image px
    let pts = [];
    pts = geom.appendFilteredAnnoPoint(pts, 10.26, 20.14, 0.5564, 1);
    assert.deepEqual(pts, [[10.3, 20.1, 0.556]]);

    // Sub-1px movement should be dropped
    pts = geom.appendFilteredAnnoPoint(pts, 10.6, 20.5, 0.5, 1);
    assert.equal(pts.length, 1, 'Movement < 1 image px must be dropped');

    // >= 1px movement should be kept & rounded to 1 decimal
    pts = geom.appendFilteredAnnoPoint(pts, 11.44, 20.98, undefined, 1);
    assert.equal(pts.length, 2);
    assert.deepEqual(pts[1], [11.4, 21]);
    assertNoNaN(pts, 'filteredPoints');

    // 3. Segment eraser hit-testing (including fast long diagonal crossing thin horizontal stroke)
    const thinStroke = {
      id: 's1',
      kind: 'pen',
      color: '#ef4444',
      width: 2,
      opacity: 1,
      points: [
        [100, 200],
        [300, 200],
      ],
    };
    // Fast mouse sweep crossing from (190, 50) -> (210, 350): endpoints far away, crosses midpoint
    assert.equal(
      geom.doesSegmentTouchAnnoItem(190, 50, 210, 350, thinStroke, 6),
      true,
      'Fast diagonal eraser segment crossing thin stroke must hit'
    );
    // Parallel segment far above stroke must miss
    assert.equal(
      geom.doesSegmentTouchAnnoItem(100, 150, 300, 150, thinStroke, 6),
      false,
      'Non-intersecting segment must miss'
    );
    // Single-point dot stroke hit & miss
    const dotStroke = {
      id: 's2',
      kind: 'highlighter',
      color: '#eab308',
      width: 20,
      opacity: 0.35,
      points: [[500, 500]],
    };
    assert.equal(geom.doesSegmentTouchAnnoItem(492, 505, 493, 505, dotStroke, 4), true);
    assert.equal(geom.doesSegmentTouchAnnoItem(450, 450, 460, 460, dotStroke, 4), false);

    // 4. Resize scaling when image dimensions change
    const origDoc = {
      cardId: 'card-1',
      imageWidth: 1000,
      imageHeight: 500,
      items: [
        {
          id: 'p1',
          kind: 'pen',
          color: '#3b82f6',
          width: 4,
          opacity: 1,
          points: [
            [100, 50, 0.5],
            [500, 250, 0.8],
          ],
        },
      ],
      view: { zoom: 1, panX: 0, panY: 0 },
      updatedAt: '2026-12-08T10:00:00.000Z',
    };

    const doubled = geom.scaleAnnotationDocToDimensions(origDoc, 2000, 1000);
    assert.equal(doubled.imageWidth, 2000);
    assert.equal(doubled.imageHeight, 1000);
    assert.equal(doubled.items[0].width, 8);
    assert.deepEqual(doubled.items[0].points[0], [200, 100, 0.5]);
    assert.deepEqual(doubled.items[0].points[1], [1000, 500, 0.8]);
    assertNoNaN(doubled, 'scaledDoc');

    // Degenerate zero dimensions safely keep valid coordinates without NaN
    const invalidScaled = geom.scaleAnnotationDocToDimensions(origDoc, 0, -50);
    assert.deepEqual(invalidScaled.items, origDoc.items);
    assertNoNaN(invalidScaled, 'invalidScaled');

    // 5. Serialization / normalization round trip & corrupt/empty input safety
    const storeInput = typesMod.createDefaultAnnotationsStore();
    storeInput.docs['card-1'] = {
      ...origDoc,
      prefs: { ...typesMod.DEFAULT_PEN_PREFS },
    };
    const serialized = JSON.stringify(storeInput);
    const parsed = JSON.parse(serialized);
    const normalized = storeMod.normalizeAnnotationsStore(parsed);
    assert.equal(normalized.version, 1);
    assert.equal(normalized.docs['card-1'].items.length, 1);
    assert.deepEqual(normalized.docs['card-1'].items[0].points[0], [100, 50, 0.5]);
    assertNoNaN(normalized, 'normalizedValidStore');

    // Non-store / corrupt top-level inputs must return null so backup recovery can trigger
    const nonStoreInputs = [null, undefined, {}, 'broken', 42];
    for (let i = 0; i < nonStoreInputs.length; i++) {
      assert.equal(
        storeMod.normalizeAnnotationsStore(nonStoreInputs[i]),
        null,
        `Non-store input case ${i} should normalize to null`
      );
    }

    // Corrupt inner fields inside an otherwise valid docs map must sanitize cleanly without throwing or NaN
    const partialCorrupt = {
      version: 'bad',
      docs: {
        brokenCard: {
          imageWidth: Number.NaN,
          imageHeight: -10,
          items: [
            null,
            { id: 'x', kind: 'invalid', points: [[Number.NaN, 10]] },
            {
              id: 'good',
              kind: 'pen',
              color: '',
              width: Number.NaN,
              opacity: 99,
              points: [
                [10, 20],
                ['bad', 30],
              ],
            },
            {
              id: 'kept',
              kind: 'highlighter',
              color: '#eab308',
              width: 18,
              opacity: 99,
              points: [
                [10.26, 20.14],
                [Number.NaN, 30],
                [40, 50],
              ],
            },
          ],
          view: { zoom: Number.NaN, panX: Infinity, panY: 12 },
        },
      },
    };
    const sanitized = storeMod.normalizeAnnotationsStore(partialCorrupt);
    assert.ok(sanitized !== null);
    assert.equal(sanitized.version, 1);
    assert.equal(sanitized.docs.brokenCard.imageWidth, 0);
    assert.equal(sanitized.docs.brokenCard.imageHeight, 0);
    assert.equal(sanitized.docs.brokenCard.items.length, 1);
    assert.equal(sanitized.docs.brokenCard.items[0].id, 'kept');
    assert.equal(sanitized.docs.brokenCard.items[0].opacity, 1);
    assert.deepEqual(sanitized.docs.brokenCard.items[0].points, [
      [10.3, 20.1],
      [40, 50],
    ]);
    assert.equal(sanitized.docs.brokenCard.view, undefined);
    assertNoNaN(sanitized, 'sanitizedCorruptStore');

    // 6. Shape hit-testing (line, arrow, rect hollow vs filled, ellipse hollow vs filled)
    const arrowShape = {
      id: 'sh-arrow',
      kind: 'arrow',
      x1: 50,
      y1: 50,
      x2: 250,
      y2: 250,
      color: '#ef4444',
      width: 4,
      opacity: 1,
    };
    assert.equal(geom.doesSegmentTouchAnnoItem(100, 200, 200, 100, arrowShape, 5), true);
    assert.equal(geom.doesSegmentTouchAnnoItem(10, 200, 40, 220, arrowShape, 5), false);

    const hollowRect = {
      id: 'sh-rect-hollow',
      kind: 'rect',
      x1: 100,
      y1: 100,
      x2: 300,
      y2: 240,
      color: '#22c55e',
      width: 4,
      opacity: 1,
      fill: false,
    };
    // Hollow center point must miss, edge hit must pass
    assert.equal(geom.hitTestAnnoItemAtPoint(200, 170, hollowRect, 5), false);
    assert.equal(geom.hitTestAnnoItemAtPoint(100, 170, hollowRect, 5), true);

    const filledRect = { ...hollowRect, id: 'sh-rect-filled', fill: true };
    assert.equal(geom.hitTestAnnoItemAtPoint(200, 170, filledRect, 5), true);

    const hollowEllipse = {
      id: 'sh-ell-hollow',
      kind: 'ellipse',
      x1: 400,
      y1: 100,
      x2: 600,
      y2: 300,
      color: '#3b82f6',
      width: 4,
      opacity: 1,
      fill: false,
    };
    // Center (500, 200) misses hollow interior; rightmost perimeter point (600, 200) hits
    assert.equal(geom.hitTestAnnoItemAtPoint(500, 200, hollowEllipse, 5), false);
    assert.equal(geom.hitTestAnnoItemAtPoint(600, 200, hollowEllipse, 5), true);
    assert.equal(
      geom.hitTestAnnoItemAtPoint(500, 200, { ...hollowEllipse, fill: true }, 5),
      true
    );

    // 7. Shift-constraint math for squares, circles, and 45-degree lines/arrows
    const sqPos = geom.applyShapeShiftConstraint('rect', 100, 100, 180, 130, true);
    assert.deepEqual(sqPos, { x2: 180, y2: 180 });
    const sqNeg = geom.applyShapeShiftConstraint('ellipse', 100, 100, 40, 80, true);
    assert.deepEqual(sqNeg, { x2: 40, y2: 40 });
    const line45 = geom.applyShapeShiftConstraint('line', 0, 0, 100, 35, true);
    const line45AngleDeg = (Math.atan2(line45.y2, line45.x2) * 180) / Math.PI;
    assert.ok(Math.abs(line45AngleDeg - 0) < 0.2 || Math.abs(line45AngleDeg - 45) < 0.2);
    const diagArrow = geom.applyShapeShiftConstraint('arrow', 0, 0, 90, 100, true);
    assert.ok(Math.abs(diagArrow.x2 - diagArrow.y2) <= 0.2, 'Near-45 drag should snap to x2 == y2');
    assertNoNaN(geom.applyShapeShiftConstraint('arrow', 10, 20, 10, 20, true), 'zeroDragShift');

    // 8. Text bounds, text eraser/hit-test & whitespace normalization
    const textItem = {
      id: 'txt-1',
      kind: 'text',
      x: 120,
      y: 80,
      text: 'Hello\nWorld wide line',
      color: '#ef4444',
      fontSize: 20,
      opacity: 1,
    };
    const tb = geom.getTextItemBounds(textItem);
    assertNoNaN(tb, 'textBounds');
    assert.equal(tb.minX, 120);
    assert.equal(tb.minY, 80);
    assert.ok(tb.width > 100 && tb.height > 40);
    assert.equal(geom.hitTestAnnoItemAtPoint(135, 95, textItem, 4), true);
    assert.equal(geom.doesSegmentTouchAnnoItem(100, 95, 160, 95, textItem, 4), true);
    assert.equal(geom.doesSegmentTouchAnnoItem(0, 0, 50, 50, textItem, 4), false);

    // Empty text must be dropped by store normalizer, non-empty preserved
    const textStoreCheck = storeMod.normalizeAnnotationsStore({
      version: 1,
      docs: {
        c1: {
          cardId: 'c1',
          imageWidth: 800,
          imageHeight: 600,
          items: [
            textItem,
            { ...textItem, id: 'txt-empty', text: '   \n  ' },
          ],
        },
      },
    });
    assert.equal(textStoreCheck.docs.c1.items.length, 1);
    assert.equal(textStoreCheck.docs.c1.items[0].id, 'txt-1');

    // 9. Selection, union bounds, marquee overlap, translate, 8-handle resize & duplicate
    const topHit = geom.findTopmostItemAtPoint([hollowRect, filledRect, textItem], 130, 110, 6);
    assert.equal(topHit.id, 'txt-1');

    const movedText = geom.translateAnnoItem(textItem, 15.5, -10.2);
    assert.equal(movedText.x, 135.5);
    assert.equal(movedText.y, 69.8);

    const unionBounds = geom.getCombinedAnnoBounds([hollowRect, textItem]);
    assertNoNaN(unionBounds, 'unionBounds');
    assert.equal(unionBounds.minX, 100);
    assert.equal(unionBounds.minY, 80);
    assert.equal(
      geom.doesBoundsIntersectRect(unionBounds, { minX: 50, minY: 50, maxX: 110, maxY: 90, width: 60, height: 40 }),
      true
    );
    assert.equal(
      geom.doesBoundsIntersectRect(unionBounds, { minX: 10, minY: 10, maxX: 50, maxY: 50, width: 40, height: 40 }),
      false
    );

    const rectBounds = geom.getAnnoItemBounds(hollowRect);
    const resizedRect = geom.resizeAnnoItemByHandle(hollowRect, rectBounds, 'se', 50, 60, false);
    assert.equal(resizedRect.x2, 350);
    assert.equal(resizedRect.y2, 300);

    // Reverse arrow retains directional head/tail relationship cleanly when resized via NW handle
    const revArrow = { ...arrowShape, x1: 250, y1: 250, x2: 50, y2: 50 };
    const revArrowResized = geom.resizeAnnoItemByHandle(
      revArrow,
      geom.getAnnoItemBounds(revArrow),
      'nw',
      -20,
      -20,
      false
    );
    assert.equal(revArrowResized.x2, 30);
    assert.equal(revArrowResized.x1, 250);

    const resizedText = geom.resizeAnnoItemByHandle(textItem, tb, 'se', 40, tb.height, false);
    assert.ok(resizedText.fontSize > textItem.fontSize, 'Vertical resize increases text fontSize');
    assertNoNaN(resizedText, 'resizedText');

    const duplicated = geom.duplicateAnnoItems([hollowRect, textItem], 25);
    assert.equal(duplicated.length, 2);
    assert.notEqual(duplicated[0].id, hollowRect.id);
    assert.equal(duplicated[0].x1, 125);
    assert.equal(duplicated[1].x, 145);

    // 10. Export dimension calculations & default filenames
    assert.equal(exportMod.buildAnnotatedDefaultFileName('architecture.v2.png'), 'architecture.v2_annotated.png');
    assert.equal(exportMod.buildAnnotatedDefaultFileName('C:\\shots\\diagram.jpg'), 'diagram_annotated.png');
    assert.equal(exportMod.buildAnnotatedDefaultFileName(''), 'image_annotated.png');

    assert.deepEqual(exportMod.computeExportDimensions(1920, 1080), {
      width: 1920,
      height: 1080,
      scale: 1,
    });
    const clampedExport = exportMod.computeExportDimensions(20000, 10000, 64_000_000);
    assertNoNaN(clampedExport, 'clampedExport');
    assert.ok(clampedExport.width * clampedExport.height <= 64_000_000);
    assert.ok(clampedExport.scale < 1 && Math.abs(clampedExport.width / clampedExport.height - 2) < 0.01);
    assert.deepEqual(exportMod.computeExportDimensions(Number.NaN, -10), {
      width: 0,
      height: 0,
      scale: 1,
    });

    // 11. 600-item mixed batch geometry & normalization check
    const largeBatch = [];
    for (let i = 0; i < 600; i++) {
      if (i % 3 === 0) {
        largeBatch.push({
          id: `b-${i}`,
          kind: 'pen',
          color: '#ef4444',
          width: 3,
          opacity: 1,
          points: [
            [i % 1000, (i * 7) % 800],
            [(i % 1000) + 15, ((i * 7) % 800) + 10],
          ],
        });
      } else if (i % 3 === 1) {
        largeBatch.push({
          id: `b-${i}`,
          kind: 'rect',
          x1: i % 900,
          y1: (i * 5) % 700,
          x2: (i % 900) + 40,
          y2: ((i * 5) % 700) + 30,
          color: '#3b82f6',
          width: 2,
          opacity: 1,
        });
      } else {
        largeBatch.push({
          id: `b-${i}`,
          kind: 'text',
          x: i % 850,
          y: (i * 9) % 750,
          text: `Item ${i}`,
          color: '#22c55e',
          fontSize: 16,
          opacity: 1,
        });
      }
    }
    const batchDoc = geom.scaleAnnotationDocToDimensions(
      { cardId: 'stress', imageWidth: 1000, imageHeight: 800, items: largeBatch, updatedAt: '2026-12-08T00:00:00Z' },
      1500,
      1200
    );
    assert.equal(batchDoc.items.length, 600);
    assertNoNaN(batchDoc, 'largeBatchScaled');

    console.log(
      'Annotation checks PASSED (transforms, sub-px filtering, shapes/text bounds & hit-testing, Shift constraint, selection/resize/duplicate, export sizing, corrupt input & zero NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
