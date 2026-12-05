import assert from 'node:assert/strict';
import { createServer } from 'vite';

async function main() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = await server.ssrLoadModule('/src/utils/dsaAnalytics.ts');

    // 1. Plain format with X/10 score and bullet list
    const plainReport = `SCORE: 7/10
APPROACH: Hash map single pass, optimal O(n) time and O(n) space.
COMPLEXITY: Claimed O(n)/O(n), actual O(n)/O(n).
MISSED:
- Empty array edge case
CLARITY: Good structure, slight pause before complexity.
IMPROVE_NEXT:
- State input constraints up front
- Dry-run negative numbers aloud
- Keep pauses under 2 seconds
DRILL: LeetCode #167 Two Sum II`;

    const p1 = mod.parseDsaAiReport(plainReport);
    assert.equal(p1.found, true);
    assert.equal(p1.aiScore, 7);
    assert.ok(!Number.isNaN(p1.aiScore));
    assert.equal(p1.improveItems.length, 3);
    assert.deepEqual(
      p1.improveItems.map((i) => i.text),
      [
        'State input constraints up front',
        'Dry-run negative numbers aloud',
        'Keep pauses under 2 seconds',
      ]
    );
    assert.equal(p1.improveItems.every((i) => i.done === false), true);
    assert.ok(p1.improveNext.includes('- State input constraints up front'));

    // 2. Markdown bold, headings, lowercase, numbered list, and decimal score
    const mdReport = `### **score:** **8.5/10**
**approach:** Two pointers sorted array
**IMPROVE_NEXT:**
1. Clarify duplicates handling
2. Practice binary search invariant
* **DRILL:** #15 3Sum`;

    const p2 = mod.parseDsaAiReport(mdReport);
    assert.equal(p2.found, true);
    assert.equal(p2.aiScore, 8.5);
    assert.deepEqual(
      p2.improveItems.map((i) => i.text),
      ['Clarify duplicates handling', 'Practice binary search invariant']
    );

    // 3. Missing IMPROVE_NEXT section -> score only, empty improveItems
    const scoreOnly = `**SCORE:** 6\nAPPROACH: Brute force O(n^2)`;
    const p3 = mod.parseDsaAiReport(scoreOnly);
    assert.equal(p3.found, true);
    assert.equal(p3.aiScore, 6);
    assert.deepEqual(p3.improveItems, []);
    assert.equal(p3.improveNext, '');

    // 4. Missing SCORE section -> improveItems only, null score (never NaN)
    const improveOnly = `IMPROVE NEXT:\n- Trace recursion stack depth\n- Name base case first`;
    const p4 = mod.parseDsaAiReport(improveOnly);
    assert.equal(p4.found, true);
    assert.equal(p4.aiScore, null);
    assert.equal(p4.improveItems.length, 2);

    // 5. Empty text & unrecognized text -> found=false, no NaN
    for (const badInput of ['', '   \n\t ', 'Great job explaining today! No formatted fields.']) {
      const pEmpty = mod.parseDsaAiReport(badInput);
      assert.equal(pEmpty.found, false);
      assert.equal(pEmpty.aiScore, null);
      assert.deepEqual(pEmpty.improveItems, []);
      assert.equal(pEmpty.improveNext, '');
    }

    // 6. Invalid / out-of-range score strings never produce NaN
    const badScore = mod.parseDsaAiReport('SCORE: abc/10\nIMPROVE_NEXT:\n- Check bounds');
    assert.equal(badScore.aiScore, null);
    assert.ok(!Number.isNaN(badScore.aiScore));
    assert.equal(badScore.improveItems.length, 1);

    // 7. Carry-over reminder matching (lcNumber / normalized title) and most-recent fallback
    const entriesMap = {
      '2026-12-01': [
        {
          id: 'e1',
          date: '2026-12-01',
          lcNumber: 1,
          title: 'Two Sum',
          topics: ['Array'],
          attemptType: 'first',
          confidence: 3,
          mistakeTags: [],
          aiReport: '',
          improveNext: '- Use hash map from start',
          improveItems: [{ id: 'i1', text: 'Use hash map from start', done: false }],
          createdAt: '2026-12-01T10:00:00Z',
          updatedAt: '2026-12-01T10:00:00Z',
        },
      ],
      '2026-12-03': [
        {
          id: 'e2',
          date: '2026-12-03',
          lcNumber: 20,
          title: 'Valid Parentheses',
          topics: ['Stack'],
          attemptType: 'first',
          confidence: 4,
          mistakeTags: [],
          aiReport: '',
          improveNext: 'Check stack empty before pop',
          improveItems: [],
          createdAt: '2026-12-03T10:00:00Z',
          updatedAt: '2026-12-03T10:00:00Z',
        },
      ],
    };
    const matchByTitle = mod.findCarryOverImproveContext(entriesMap, {
      id: 'e3',
      date: '2026-12-05',
      title: '  two   sum ',
      topics: [],
      attemptType: 'revision',
      mistakeTags: [],
      aiReport: '',
      improveNext: '',
      improveItems: [],
      createdAt: '2026-12-05T10:00:00Z',
      updatedAt: '2026-12-05T10:00:00Z',
    });
    assert.equal(matchByTitle.matchedProblem, true);
    assert.equal(matchByTitle.date, '2026-12-01');
    assert.equal(matchByTitle.confidence, 3);
    assert.equal(matchByTitle.improveItemsText, 'Use hash map from start');

    const fallbackMostRecent = mod.findCarryOverImproveContext(entriesMap, {
      id: 'e4',
      date: '2026-12-05',
      lcNumber: 999,
      title: 'Brand New Problem',
      topics: [],
      attemptType: 'first',
      mistakeTags: [],
      aiReport: '',
      improveNext: '',
      improveItems: [],
      createdAt: '2026-12-05T11:00:00Z',
      updatedAt: '2026-12-05T11:00:00Z',
    });
    assert.equal(fallbackMostRecent.matchedProblem, false);
    assert.equal(fallbackMostRecent.date, '2026-12-03');
    assert.equal(fallbackMostRecent.improveItemsText, 'Check stack empty before pop');

    // 8. Minimal Markdown preview escaping (headings, bullets, bold, inline code, code blocks + XSS escaping)
    const rawMd = `# Verdict <script>alert(1)</script>
**SCORE:** 8/10 with \`O(n)\` time & <img src=x onerror=alert(1)>
- Handle \`null\` & empty array
\`\`\`ts
const x = "<script>";
\`\`\``;
    const html = mod.renderEscapedMarkdownHtml(rawMd);
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img '));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('<strong>SCORE:</strong>'));
    assert.ok(html.includes('<code>O(n)</code>'));
    assert.ok(html.includes('<ul><li>'));
    assert.ok(html.includes('<pre><code>const x = &quot;&lt;script&gt;&quot;;</code></pre>'));

    console.log(
      'DSA analytics parser, carry-over & markdown checks PASSED (plain & markdown ** formats, X/10, missing sections, empty/invalid input, carry-over match & fallback, escaped markdown preview, no NaN).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
