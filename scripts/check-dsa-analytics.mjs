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

    // 6. Invalid / out-of-range score strings never produce NaN, and SCORE variants clamp to 1-10
    const badScore = mod.parseDsaAiReport('SCORE: abc/10\nIMPROVE_NEXT:\n- Check bounds');
    assert.equal(badScore.aiScore, null);
    assert.ok(!Number.isNaN(badScore.aiScore));
    assert.equal(badScore.improveItems.length, 1);

    assert.equal(mod.parseDsaAiReport('Score - 7 out of 10').aiScore, 7);
    assert.equal(mod.parseDsaAiReport('SCORE: **9/10**').aiScore, 9);
    assert.equal(mod.parseDsaAiReport('SCORE: 0').aiScore, 1);
    assert.equal(mod.parseDsaAiReport('SCORE: 15/10').aiScore, 10);

    // 6b. Exact real-world AI output fixture with inline section headers (APPROACH, COMPLEXITY, CLARITY, DRILL mid-line)
    const realInlineReport = `SCORE: 5 APPROACH: Two-pass counting approach: count total nodes in the linked list using a traversal pointer, then advance a second pointer \`count / 2\` steps from \`head\` and return it. It is logically correct for finding the middle (second middle on even lengths), but not optimal because it makes two passes instead of a single-pass slow-and-fast pointer technique. COMPLEXITY: Claimed none; actual is $O(n)$ time (two passes) and $O(1)$ auxiliary space. MISSED:

* Edge cases such as an empty list (\`nullptr\`), a single-node list, and odd vs. even node counts.
* One-pass optimization using slow (\`+1\`) and fast (\`+2\`) pointers.
* Exact time and space complexity analysis. CLARITY: Understandable overall, but slowed down by long mid-sentence pauses and filler words. IMPROVE_NEXT:
* State the solution summary, time/space complexity, and the optimal one-pass slow/fast pointer alternative before or right after walking through the code.
* Use accurate pointer terminology (e.g., \`temp\` or \`curr\` pointer traversing nodes) instead of calling pointers "linked lists."
* Cut filler words and repeated phrasing by pausing briefly to structure the next sentence before speaking. DRILL: LeetCode #19 (Remove Nth Node From End of List)`;

    const pInline = mod.parseDsaAiReport(realInlineReport);
    assert.equal(pInline.found, true);
    assert.equal(pInline.aiScore, 5);
    assert.equal(pInline.improveItems.length, 3);
    assert.ok(pInline.improveItems[0].text.startsWith('State the solution summary'));
    assert.ok(pInline.improveItems[2].text.startsWith('Cut filler words'));
    assert.ok(!pInline.improveItems[2].text.includes('DRILL'));
    assert.ok(!pInline.improveItems[2].text.includes('LeetCode #19'));

    // Same report with proper line breaks
    const properLineBreaksReport = `SCORE: 5
APPROACH: Two-pass counting approach.
COMPLEXITY: Claimed none; actual is O(n) time and O(1) space.
MISSED:
* Edge cases
* One-pass optimization
CLARITY: Understandable overall.
IMPROVE_NEXT:
* State the solution summary, time/space complexity, and the optimal one-pass slow/fast pointer alternative.
* Use accurate pointer terminology.
* Cut filler words and repeated phrasing.
DRILL: LeetCode #19 (Remove Nth Node From End of List)`;
    const pProper = mod.parseDsaAiReport(properLineBreaksReport);
    assert.equal(pProper.aiScore, 5);
    assert.equal(pProper.improveItems.length, 3);
    assert.ok(pProper.improveItems[0].text.startsWith('State the solution summary'));
    assert.ok(pProper.improveItems[2].text.startsWith('Cut filler words'));
    assert.ok(!pProper.improveItems[2].text.includes('DRILL'));

    // Report with no IMPROVE_NEXT section
    const noImprove = `SCORE: 7/10 APPROACH: Optimal sliding window COMPLEXITY: O(n) time CLARITY: Clear DRILL: #3`;
    const pNoImprove = mod.parseDsaAiReport(noImprove);
    assert.equal(pNoImprove.found, true);
    assert.equal(pNoImprove.aiScore, 7);
    assert.deepEqual(pNoImprove.improveItems, []);
    assert.equal(pNoImprove.improveNext, '');

    // Report with **bold** headers and inline bullets / emphasis
    const boldHeaders = `**SCORE:** 8/10 **APPROACH:** Mono stack **IMPROVE NEXT:** 1. **State** edge cases first 2) _Trim_ filler pauses **DRILL:** #84`;
    const pBold = mod.parseDsaAiReport(boldHeaders);
    assert.equal(pBold.aiScore, 8);
    // Bold headers test
    assert.deepEqual(
      pBold.improveItems.map((i) => i.text),
      ['State edge cases first', 'Trim filler pauses']
    );

    // 6c. Prompt formatting + Gemini-style report with unknown headers (WHAT_I_SAID, BETTER_ANSWER) & inline headers
    const promptOut = mod.buildDsaAiPrompt({
      lcNumber: 876,
      title: 'Middle of the Linked List',
      attemptType: 'first',
    });
    assert.ok(promptOut.includes('LeetCode #876 Middle of the Linked List (First solve)'));
    assert.ok(promptOut.includes('\nSCORE: '));
    assert.ok(promptOut.includes('\nWHAT_I_SAID: '));
    assert.ok(promptOut.includes('\nAPPROACH: '));
    assert.ok(promptOut.includes('\nCOMPLEXITY: '));
    assert.ok(promptOut.includes('\nMISSED: '));
    assert.ok(promptOut.includes('\nCLARITY: '));
    assert.ok(promptOut.includes('\nIMPROVE_NEXT: '));
    assert.ok(promptOut.includes('\nBETTER_ANSWER: '));
    assert.ok(promptOut.includes('\nDRILL: '));

    const geminiReport = `Optimal approach: Use slow (+1) and fast (+2) pointers from head in O(n) time and O(1) extra space.
SCORE: 6/10 - Good intuition on counting length, but missed single-pass pointer technique and exact space analysis.
WHAT_I_SAID: You said "I will loop through the linked list once to count N elements, then start another loop from head to N/2 and return that node." You also hesitated for four seconds when asked about even lengths. APPROACH: Correct two-pass logic returning the second middle on even length, though not optimal.
COMPLEXITY: Claimed "probably O(n)"; actual is O(n) time (two passes) and O(1) space.
MISSED:
- Single-node and empty list guard
- Fast/slow pointer single-pass invariant CLARITY: Clear high-level idea, but said "like basically node thing" twice during pointer movement.
IMPROVE_NEXT:
- Replace vague "node thing" wording with slow and fast pointer names
- State the O(n) time and O(1) space complexity before coding
- Verify both 4-node and 5-node lists on a dry run BETTER_ANSWER: To find the middle in one pass, initialize two pointers, slow and fast, at head. Move slow by one step and fast by two steps while fast and fast.next are non-null. When fast reaches the end, slow points to the middle node (the second middle for even lengths). This runs in O(n) time and O(1) auxiliary space.
DRILL: LeetCode #19 Remove Nth Node From End of List (reinforces fixed-offset fast/slow pointers).`;

    const pGemini = mod.parseDsaAiReport(geminiReport);
    assert.equal(pGemini.found, true);
    assert.equal(pGemini.aiScore, 6);
    assert.equal(pGemini.drillSummary, '#19');
    assert.equal(pGemini.improveItems.length, 3);
    assert.deepEqual(
      pGemini.improveItems.map((i) => i.text),
      [
        'Replace vague "node thing" wording with slow and fast pointer names',
        'State the O(n) time and O(1) space complexity before coding',
        'Verify both 4-node and 5-node lists on a dry run',
      ]
    );
    assert.ok(!pGemini.improveNext.includes('BETTER_ANSWER'));
    assert.ok(!pGemini.improveNext.includes('WHAT_I_SAID'));

    const geminiSections = mod.splitDsaReportSections(geminiReport);
    assert.equal('WHAT_I_SAID' in geminiSections, false);
    assert.equal('BETTER_ANSWER' in geminiSections, false);
    assert.ok(geminiSections.SCORE?.startsWith('6/10'));

    // Problem label formatting & legacy pre-upgrade entry compatibility
    assert.equal(
      mod.formatDsaProblemLabel({ lcNumber: 876, title: 'Middle of the Linked List' }),
      '#876 Middle of the Linked List'
    );
    assert.equal(mod.formatDsaProblemLabel({ lcNumber: 876, title: '' }), '#876');
    assert.equal(mod.formatDsaProblemLabel({ title: 'Two Sum' }), 'Two Sum');
    assert.equal(mod.formatDsaProblemLabel({ title: '   ' }), 'Untitled problem');

    const legacyStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        '2026-12-10': [
          {
            id: 'legacy-1',
            date: '2026-12-10',
            lcNumber: 876,
            title: 'Middle of the Linked List',
            difficulty: 'Easy',
            topics: ['Linked List', 'Two Pointers'],
            attemptType: 'first',
            result: 'alone',
            minutes: 18,
            confidence: 4,
            mistakeTags: [],
            aiReport: '',
            improveNext: '',
            improveItems: [],
            createdAt: '2026-12-10T10:00:00.000Z',
            updatedAt: '2026-12-10T10:00:00.000Z',
          },
        ],
      },
    };
    const legacyDue = mod.computeDueForRevision(legacyStore, '2026-12-19');
    const legacyStreak = mod.computeDsaStreakAndGoal(legacyStore, '2026-12-19');
    const legacyStats = mod.computeDsaStatsSummary(legacyStore);
    const legacyHistory = mod.computeDsaHistoryReport(legacyStore, 'all', '2026-12-19');
    assert.equal(legacyDue.length, 1);
    assert.equal(legacyStats.totalProblems, 1);
    assert.equal(legacyStreak.loggedDaysTotal, 1);
    assert.equal(legacyHistory.entriesNewestFirst.length, 1);

    // Empty string case (no NaN, no crash)
    const pEmptyExact = mod.parseDsaAiReport('');
    assert.equal(pEmptyExact.found, false);
    assert.equal(pEmptyExact.aiScore, null);
    assert.ok(!Number.isNaN(pEmptyExact.aiScore));
    assert.deepEqual(pEmptyExact.improveItems, []);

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

    // 9. Phase 2 Item 1: Due for revision spaced repetition & Pick for me
    const makeEntry = (overrides) => {
      const entry = {
        id: overrides.id ?? 'x',
        date: overrides.date ?? '2026-12-01',
        title: overrides.title ?? 'Sample Problem',
        topics: overrides.topics ?? ['Array'],
        attemptType: overrides.attemptType ?? 'first',
        mistakeTags: overrides.mistakeTags ?? [],
        aiReport: overrides.aiReport ?? '',
        improveNext: overrides.improveNext ?? '',
        improveItems: overrides.improveItems ?? [],
        createdAt: overrides.createdAt ?? `${overrides.date ?? '2026-12-01'}T10:00:00Z`,
        updatedAt: overrides.updatedAt ?? `${overrides.date ?? '2026-12-01'}T10:00:00Z`,
      };
      if (overrides.lcNumber !== undefined) entry.lcNumber = overrides.lcNumber;
      if (overrides.url !== undefined) entry.url = overrides.url;
      if (overrides.difficulty !== undefined) entry.difficulty = overrides.difficulty;
      if (overrides.result !== undefined) entry.result = overrides.result;
      if (overrides.minutes !== undefined) entry.minutes = overrides.minutes;
      if (overrides.confidence !== undefined) entry.confidence = overrides.confidence;
      if (overrides.aiScore !== undefined) entry.aiScore = overrides.aiScore;
      if (overrides.appliedPrevious !== undefined) entry.appliedPrevious = overrides.appliedPrevious;
      return entry;
    };

    const dueStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        // Stage 2 problem logged 2026-12-01 -> interval[2] = 7d -> nextDue 2026-12-08 (not due on 2026-12-05)
        '2026-11-28': [
          makeEntry({ id: 'a1', date: '2026-11-28', lcNumber: 1, title: 'Two Sum', confidence: 4, result: 'alone' }),
        ],
        '2026-12-01': [
          makeEntry({ id: 'a2', date: '2026-12-01', lcNumber: 1, title: 'Two Sum', attemptType: 'revision', confidence: 5, result: 'alone' }),
          // Low confidence (stage resets to 0 -> +1d = 2026-12-02 -> 3d overdue on 2026-12-05)
          makeEntry({ id: 'b2', date: '2026-12-01', lcNumber: 15, title: '3Sum', attemptType: 'revision', confidence: 2, result: 'alone' }),
        ],
        '2026-11-25': [
          // Prior good attempt before Dec 1 low confidence
          makeEntry({ id: 'b1', date: '2026-11-25', lcNumber: 15, title: '3Sum', confidence: 4, result: 'alone' }),
        ],
        '2026-12-02': [
          // Unnumbered problem matched by title: 'solution' resets stage to 0 -> +1d = 2026-12-03 -> 2d overdue, conf 4
          makeEntry({ id: 'c1', date: '2026-12-02', title: 'Binary Search Template', confidence: 4, result: 'solution' }),
        ],
        '2026-12-04': [
          // Qualifying 1st attempt (+3d -> 2026-12-07? Wait: stage=1 -> intervals[1]=3 -> 2026-12-07 not due; test stage 0 -> +1d = 2026-12-05 due today)
          makeEntry({ id: 'd1', date: '2026-12-04', lcNumber: 53, title: 'Maximum Subarray', confidence: 1, result: 'failed' }),
        ],
        '2026-12-10': [
          // Future entry ignored
          makeEntry({ id: 'f1', date: '2026-12-10', lcNumber: 99, title: 'Recover BST', confidence: 1, result: 'failed' }),
        ],
      },
    };

    const dueList = mod.computeDueForRevision(dueStore, '2026-12-05');
    // Sorted by overdue days DESC, then lowest confidence ASC:
    // 3Sum (3d overdue, conf 2), Binary Search Template (2d overdue, conf 4), Maximum Subarray (0d due today, conf 1)
    assert.deepEqual(
      dueList.map((d) => [d.title, d.daysOverdue, d.lastConfidence, d.stage]),
      [
        ['3Sum', 3, 2, 0],
        ['Binary Search Template', 2, 4, 0],
        ['Maximum Subarray', 0, 1, 0],
      ]
    );
    assert.equal(dueList[0].isOverdue, true);
    assert.equal(dueList[2].isOverdue, false);

    // Pick for me: lowest confidence first (Maximum Subarray conf 1), then most overdue
    const weakest = mod.pickWeakestDueProblem(dueList);
    assert.equal(weakest?.title, 'Maximum Subarray');
    assert.equal(mod.pickWeakestDueProblem([]), null);

    // 10. Phase 2 Item 2: Streak & goal + interval parser
    const streakStore = {
      config: { weeklyGoal: 4, customTopics: ['Trie'], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        // Prior 4-day streak Nov 20..23
        '2026-11-20': [makeEntry({ id: 's1', date: '2026-11-20' })],
        '2026-11-21': [makeEntry({ id: 's2', date: '2026-11-21' })],
        '2026-11-22': [makeEntry({ id: 's3', date: '2026-11-22' })],
        '2026-11-23': [makeEntry({ id: 's4', date: '2026-11-23' })],
        // Current 3-day streak ending Dec 4 (yesterday relative to Dec 5 = still active!)
        // Week of Sat 2026-12-05 is Mon 2026-11-30 .. Sun 2026-12-06 -> 3 problems in week
        '2026-12-02': [makeEntry({ id: 's5', date: '2026-12-02' })],
        '2026-12-03': [makeEntry({ id: 's6', date: '2026-12-03' })],
        '2026-12-04': [makeEntry({ id: 's7', date: '2026-12-04' })],
        // Empty array should NOT count toward streak
        '2026-12-05': [],
      },
    };
    const streakSummary = mod.computeDsaStreakAndGoal(streakStore, '2026-12-05');
    assert.equal(streakSummary.currentStreak, 3);
    assert.equal(streakSummary.bestStreak, 4);
    assert.equal(streakSummary.weekStart, '2026-11-30');
    assert.equal(streakSummary.weekEnd, '2026-12-06');
    assert.equal(streakSummary.weekCount, 3);
    assert.equal(streakSummary.weeklyGoal, 4);
    assert.equal(streakSummary.weekRemaining, 1);
    assert.equal(streakSummary.weekProgressPct, 75);

    assert.deepEqual(mod.parseReviewIntervalsInput('1, 3, 7, 21'), [1, 3, 7, 21]);
    assert.equal(mod.parseReviewIntervalsInput('0, 3'), null);
    assert.equal(mod.parseReviewIntervalsInput('abc'), null);

    // 11. Phase 2 Item 3: Weak topics (min 2 entries, fail/solution rate, avgConfidence, never practised presets)
    const topicStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        '2026-12-01': [
          makeEntry({ id: 't1', topics: ['DP'], confidence: 2, result: 'failed' }),
          makeEntry({ id: 't2', topics: ['DP'], confidence: 1, result: 'solution' }),
          makeEntry({ id: 't3', topics: ['Graph'], confidence: 2, result: 'hint' }),
          makeEntry({ id: 't4', topics: ['Graph'], confidence: 3, result: 'solution' }),
        ],
        '2026-12-02': [
          makeEntry({ id: 't5', topics: ['Array'], confidence: 5, result: 'alone' }),
          makeEntry({ id: 't6', topics: ['Array'], confidence: 4, result: 'alone' }),
          // Only 1 entry for Tree -> should appear in allTopics, NOT in weakestTop5
          makeEntry({ id: 't7', topics: ['Tree'], confidence: 1, result: 'failed' }),
        ],
      },
    };
    const topicReport = mod.computeDsaWeakTopics(topicStore);
    assert.deepEqual(
      topicReport.weakestTop5.map((t) => [t.topic, t.count, t.failSolutionRatePct]),
      [
        ['DP', 2, 100],
        ['Graph', 2, 50],
        ['Array', 2, 0],
      ]
    );
    assert.equal(topicReport.weakestTop5[0].avgConfidence, 1.5);
    assert.ok(!topicReport.neverPractisedPreset.includes('DP'));
    assert.ok(!topicReport.neverPractisedPreset.includes('Tree'));
    assert.ok(topicReport.neverPractisedPreset.includes('Sliding Window'));

    // 12. Phase 2 Item 4: Stats summary strip (counts, unique, revisions, avg min, E/M/H, last 10 AI scores, advice applied rate)
    const statsEntries = [];
    for (let i = 1; i <= 12; i++) {
      const day = String(i).padStart(2, '0');
      statsEntries.push(
        makeEntry({
          id: `st${i}`,
          date: `2026-11-${day}`,
          lcNumber: i <= 10 ? i : 1, // 10 unique problems across 12 total entries
          title: `Problem ${i}`,
          difficulty: i % 3 === 0 ? 'Hard' : i % 2 === 0 ? 'Medium' : 'Easy',
          attemptType: i > 10 ? 'revision' : 'first',
          minutes: 30,
          aiScore: i <= 2 ? 2 : 8, // first 2 are 2, last 10 are 8 -> last 10 avg MUST be 8.0
          appliedPrevious: i === 1 ? 'yes' : i === 2 ? 'partly' : i === 3 ? 'no' : undefined,
        })
      );
    }
    const statsStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: Object.fromEntries(statsEntries.map((e) => [e.date, [e]])),
    };
    const stats = mod.computeDsaStatsSummary(statsStore);
    assert.equal(stats.totalProblems, 12);
    assert.equal(stats.uniqueProblems, 10);
    assert.equal(stats.revisionsDone, 2);
    assert.equal(stats.avgMinutes, 30);
    assert.deepEqual(stats.difficultySplit, { Easy: 4, Medium: 4, Hard: 4, Unspecified: 0 });
    assert.equal(stats.aiScoreSeries.length, 10);
    assert.equal(stats.avgAiScoreLast10, 8);
    // (1 + 0.5 + 0) / 3 = 0.5 -> 50%
    assert.equal(stats.adviceAppliedRatePct, 50);

    // 13. Phase 2 Item 5: History report (range filter, search across title/#num/topic/report, newest-first, 14d activity chart)
    const historyStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        '2026-10-01': [
          makeEntry({
            id: 'h0',
            date: '2026-10-01',
            lcNumber: 42,
            title: 'Trapping Rain Water',
            topics: ['Two Pointers'],
            confidence: 3,
            minutes: 40,
            aiScore: 7,
          }),
        ],
        '2026-11-28': [
          makeEntry({
            id: 'h1',
            date: '2026-11-28',
            lcNumber: 121,
            title: 'Best Time to Buy Stock',
            topics: ['Greedy'],
            confidence: 4,
            minutes: 20,
            aiScore: 8,
          }),
        ],
        '2026-12-05': [
          makeEntry({
            id: 'h2',
            date: '2026-12-05',
            lcNumber: 200,
            title: 'Number of Islands',
            topics: ['Graph'],
            attemptType: 'revision',
            confidence: 5,
            minutes: 25,
            aiScore: 9,
          }),
        ],
      },
    };
    const report30d = mod.computeDsaHistoryReport(historyStore, '30d', '2026-12-05', '');
    assert.deepEqual(
      report30d.entriesNewestFirst.map((e) => e.id),
      ['h2', 'h1']
    );
    assert.equal(report30d.revisionsCount, 1);
    assert.equal(report30d.totalMinutes, 45);
    assert.equal(report30d.chart14Days.length, 14);
    assert.equal(report30d.chart14Days[13].dateKey, '2026-12-05');
    assert.equal(report30d.chart14Days[13].revisionCount, 1);

    const searchByNumber = mod.computeDsaHistoryReport(historyStore, 'all', '2026-12-05', '#42');
    assert.deepEqual(searchByNumber.entriesNewestFirst.map((e) => e.id), ['h0']);

    // 14. Phase 2 Item 6: Edge cases & invariants
    const assertNoNaNOrUndefined = (val, path = 'root') => {
      if (val === undefined) {
        assert.fail(`Unexpected undefined at ${path}`);
      }
      if (typeof val === 'number') {
        assert.ok(!Number.isNaN(val), `Unexpected NaN at ${path}`);
        return;
      }
      if (Array.isArray(val)) {
        val.forEach((item, idx) => assertNoNaNOrUndefined(item, `${path}[${idx}]`));
        return;
      }
      if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val)) {
          assertNoNaNOrUndefined(v, `${path}.${k}`);
        }
      }
    };

    // (a) Same problem twice in one day: chronological tie-break via createdAt decides stage & due date
    const sameDayStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        '2026-12-03': [
          makeEntry({
            id: 'sd1',
            date: '2026-12-03',
            lcNumber: 70,
            title: 'Climbing Stairs',
            confidence: 4,
            result: 'alone',
            createdAt: '2026-12-03T09:00:00Z',
            updatedAt: '2026-12-03T09:00:00Z',
          }),
          makeEntry({
            id: 'sd2',
            date: '2026-12-03',
            lcNumber: 70,
            title: 'Climbing Stairs',
            attemptType: 'revision',
            confidence: 2,
            result: 'failed',
            createdAt: '2026-12-03T18:00:00Z',
            updatedAt: '2026-12-03T18:00:00Z',
          }),
        ],
      },
    };
    const sameDayDue = mod.computeDueForRevision(sameDayStore, '2026-12-05');
    // Latest on Dec 3 failed -> stage=0 -> +1d = 2026-12-04 -> 1d overdue on Dec 5, lastConfidence=2
    assert.equal(sameDayDue.length, 1);
    assert.equal(sameDayDue[0].stage, 0);
    assert.equal(sameDayDue[0].nextDue, '2026-12-04');
    assert.equal(sameDayDue[0].daysOverdue, 1);
    assert.equal(sameDayDue[0].lastConfidence, 2);

    // (b) Deleting the failed evening entry recalculates due date immediately (Dec 3 conf=4 alone -> stage=1 -> +3d = Dec 6 -> NOT due Dec 5)
    const afterDeleteStore = {
      ...sameDayStore,
      entries: {
        '2026-12-03': [sameDayStore.entries['2026-12-03'][0]],
      },
    };
    assert.equal(mod.computeDueForRevision(afterDeleteStore, '2026-12-05').length, 0);

    // (c) Entries without lcNumber grouped by case-insensitive normalized title across days
    const noNumberStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {
        '2026-12-01': [
          makeEntry({
            id: 'nn1',
            date: '2026-12-01',
            title: '  Merge   Intervals ',
            confidence: 3,
            result: 'hint',
          }),
        ],
        '2026-12-04': [
          makeEntry({
            id: 'nn2',
            date: '2026-12-04',
            title: 'merge intervals',
            attemptType: 'revision',
            confidence: 2,
            result: 'solution',
          }),
        ],
        // Future entry after todayKey='2026-12-05' must be ignored for due dates and streaks
        '2026-12-20': [
          makeEntry({
            id: 'fut1',
            date: '2026-12-20',
            title: 'Future Problem',
            confidence: 1,
            result: 'failed',
          }),
        ],
      },
    };
    const noNumStats = mod.computeDsaStatsSummary(noNumberStore);
    // nn1 + nn2 collapse into 1 unique problem, fut1 is 2nd unique -> 2 total unique
    assert.equal(noNumStats.uniqueProblems, 2);
    const noNumDue = mod.computeDueForRevision(noNumberStore, '2026-12-05');
    assert.equal(noNumDue.length, 1);
    assert.equal(noNumDue[0].problemKey, 'title:merge intervals');
    assert.equal(noNumDue[0].nextDue, '2026-12-05');
    assert.equal(noNumDue[0].daysOverdue, 0);
    const noNumStreak = mod.computeDsaStreakAndGoal(noNumberStore, '2026-12-05');
    assert.equal(noNumStreak.currentStreak, 1);
    assert.equal(noNumStreak.loggedDaysTotal, 2); // future 2026-12-20 ignored

    // (d) Timezone-safe date arithmetic across month/year boundaries
    assert.equal(mod.diffDateKeysDays('2027-01-01', '2026-12-31'), 1);
    assert.equal(mod.diffDateKeysDays('2026-03-10', '2026-03-07'), 3);

    // (e) Zero NaN / undefined anywhere on empty store AND populated store
    const emptyStore = {
      config: { weeklyGoal: 5, customTopics: [], reviewIntervals: [1, 3, 7, 21] },
      entries: {},
    };
    for (const targetStore of [emptyStore, dueStore, noNumberStore]) {
      assertNoNaNOrUndefined(mod.computeDueForRevision(targetStore, '2026-12-05'), 'due');
      assertNoNaNOrUndefined(mod.computeDsaStreakAndGoal(targetStore, '2026-12-05'), 'streakGoal');
      assertNoNaNOrUndefined(mod.computeDsaWeakTopics(targetStore), 'weakTopics');
      assertNoNaNOrUndefined(mod.computeDsaStatsSummary(targetStore), 'statsSummary');
      assertNoNaNOrUndefined(
        mod.computeDsaHistoryReport(targetStore, '30d', '2026-12-05', ''),
        'historyReport'
      );
    }

    console.log(
      'DSA analytics checks PASSED (all Phase 1 & Phase 2 analytics, edge cases, and zero NaN/undefined invariants).'
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
