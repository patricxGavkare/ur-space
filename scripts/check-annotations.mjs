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

    console.log(
      'Annotation checks PASSED (transforms, sub-px filtering, segment eraser hit/miss, resize scaling, JSON round-trip, corrupt input & zero NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
