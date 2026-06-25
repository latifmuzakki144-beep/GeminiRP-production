import {
  LorebookEntry,
  LorePosition,
  LoreSelectLogic,
  Message,
} from '../types';
import { substituteParams } from './promptUtils';

// ============================================================================
// LOREBOOK ENGINE — SillyTavern-inspired
// ============================================================================
//
// Activation model:
//   - Each entry has `keys` (primary) and optional `secondaryKeys`.
//   - Primary keys match via substring/regex/whole-word (case-insensitive
//     by default; configurable per-entry).
//   - If secondaryKeys exist, the `selectiveLogic` enum decides how they
//     combine with the primary match:
//        AND_ANY (default) — primary AND (any secondary)
//        NOT_ALL           — primary AND NOT (all secondary)
//        NOT_ANY           — primary AND NOT (any secondary)
//        AND_ALL           — primary AND (all secondary)
//   - `alwaysOn` short-circuits all matching — entry always activates.
//   - `probability` (0..100) is rolled once per scan.
//   - `disable`/`enabled=false` skips the entry entirely.
//
// Position model:
//   - BEFORE_CHAR (default) — text goes into `beforeChar` bucket, prepended
//     before character description in the system prompt.
//   - AFTER_CHAR — text goes into `afterChar` bucket, appended after
//     character description but before chat history.
//   - AT_DEPTH — entry is added to `atDepth` bucket with its `depth` value,
//     to be spliced into the chat history N messages from the end.
//
// Recursion:
//   - If `recursive` is enabled (default true), activated entries' content
//     is added to the scan buffer and a second scan pass runs. This lets
//     an entry that mentions another entry's keyword trigger that entry
//     too. We cap recursion at 3 levels to avoid runaway.

const MAX_RECURSION = 3;

export interface LoreScanResult {
  /** Text to inject BEFORE the character description (position=BEFORE_CHAR) */
  beforeChar: string;
  /** Text to inject AFTER the character description (position=AFTER_CHAR) */
  afterChar: string;
  /** Depth-keyed injections for AT_DEPTH entries */
  atDepth: { depth: number; role: 'system' | 'user' | 'assistant'; content: string }[];
  /** All matched entries (for UI display) */
  matchedEntries: LorebookEntry[];
  /** For back-compat: joined before+after text */
  loreText: string;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchKey(
  haystack: string,
  key: string,
  entry: LorebookEntry
): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;

  // Regex support: /pattern/flags
  if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
    const lastSlash = trimmed.lastIndexOf('/');
    const pattern = trimmed.slice(1, lastSlash);
    const flags = trimmed.slice(lastSlash + 1).includes('i') ? 'i' : '';
    try {
      return new RegExp(pattern, flags).test(haystack);
    } catch {
      return false;
    }
  }

  const caseSensitive = entry.caseSensitive ?? false;
  const wholeWords = entry.matchWholeWords ?? false;
  const hay = caseSensitive ? haystack : haystack.toLowerCase();
  const needle = caseSensitive ? trimmed : trimmed.toLowerCase();

  // Indonesian prefix/suffix handling for short keys (legacy behavior)
  if (needle.length <= 2 || wholeWords) {
    const re = new RegExp(`\\b${escapeRegex(needle)}\\b`, caseSensitive ? '' : 'i');
    return re.test(haystack);
  }

  // Indonesian affixes (me-, di-, ber-, ter-, pe-, ke-, se-, -nya, -kan, -i, -lah, -kah, -ku, -mu)
  const affixRe = new RegExp(
    `\\b(?:me|di|ber|ter|pe|ke|se)?${escapeRegex(needle)}(?:nya|kan|i|lah|kah|ku|mu)?\\b`,
    caseSensitive ? '' : 'i'
  );
  return affixRe.test(haystack);
}

function matchKeys(
  haystack: string,
  keys: string[],
  entry: LorebookEntry
): boolean {
  return keys.some(k => matchKey(haystack, k, entry));
}

function matchAllKeys(
  haystack: string,
  keys: string[],
  entry: LorebookEntry
): boolean {
  return keys.every(k => matchKey(haystack, k, entry));
}

/**
 * Run one activation pass over `entries` against `scanBuffer`.
 * Returns the entries that activated during this pass.
 */
function activationPass(
  entries: LorebookEntry[],
  scanBuffer: string,
  alreadyActivated: Set<string>
): LorebookEntry[] {
  const activated: LorebookEntry[] = [];
  for (const entry of entries) {
    if (alreadyActivated.has(entry.id)) continue;
    if (entry.enabled === false || entry.disable === true) continue;

    // Probability roll
    const prob = entry.probability ?? 100;
    if (prob < 100 && Math.random() * 100 >= prob) continue;

    // alwaysOn short-circuits matching
    let isMatch = false;
    if (entry.alwaysOn) {
      isMatch = true;
    } else {
      const primaryKeys = (entry.keys || []).filter(k => k.trim());
      if (primaryKeys.length === 0) continue; // no keys, not alwaysOn → skip

      const primaryMatch = matchKeys(scanBuffer, primaryKeys, entry);
      if (!primaryMatch) continue;

      const secondaryKeys = (entry.secondaryKeys || []).filter(k => k.trim());
      if (secondaryKeys.length === 0) {
        isMatch = true;
      } else {
        const logic = entry.selectiveLogic ?? LoreSelectLogic.AND_ANY;
        switch (logic) {
          case LoreSelectLogic.AND_ANY:
            isMatch = matchKeys(scanBuffer, secondaryKeys, entry);
            break;
          case LoreSelectLogic.AND_ALL:
            isMatch = matchAllKeys(scanBuffer, secondaryKeys, entry);
            break;
          case LoreSelectLogic.NOT_ANY:
            isMatch = !matchKeys(scanBuffer, secondaryKeys, entry);
            break;
          case LoreSelectLogic.NOT_ALL:
            isMatch = !matchAllKeys(scanBuffer, secondaryKeys, entry);
            break;
        }
      }
    }

    if (isMatch) {
      activated.push(entry);
      alreadyActivated.add(entry.id);
    }
  }
  return activated;
}

/**
 * Scan the lorebook against `textToScan` (typically recent history + new message).
 * Returns the assembled result with position-aware buckets.
 */
export function scanLorebook(
  textToScan: string,
  lorebook: LorebookEntry[] | undefined,
  charName: string,
  userName: string
): LoreScanResult {
  const empty: LoreScanResult = {
    beforeChar: '',
    afterChar: '',
    atDepth: [],
    matchedEntries: [],
    loreText: '',
  };
  if (!lorebook || lorebook.length === 0) return empty;

  const alreadyActivated = new Set<string>();
  const allMatched: LorebookEntry[] = [];

  // Initial scan
  let scanBuffer = textToScan;
  const initial = activationPass(lorebook, scanBuffer, alreadyActivated);
  allMatched.push(...initial);

  // Recursive passes — feed activated entries' content back into the scan buffer
  let recursionLevel = 0;
  let lastActivated = initial;
  while (recursionLevel < MAX_RECURSION && lastActivated.length > 0) {
    recursionLevel++;
    const recurseContent = lastActivated
      .map(e => substituteParams(e.entry, { charName, userName }))
      .join('\n');
    scanBuffer = scanBuffer + '\n' + recurseContent;
    lastActivated = activationPass(lorebook, scanBuffer, alreadyActivated);
    allMatched.push(...lastActivated);
  }

  // Sort by order (descending — higher order = injected first / further from chat)
  const sorted = [...allMatched].sort(
    (a, b) => (b.order ?? 100) - (a.order ?? 100)
  );

  // Bucket by position
  const beforeParts: string[] = [];
  const afterParts: string[] = [];
  const atDepthParts: LoreScanResult['atDepth'] = [];

  for (const entry of sorted) {
    const content = substituteParams(entry.entry, { charName, userName });
    if (!content.trim()) continue;

    const pos = entry.position ?? LorePosition.BEFORE_CHAR;
    switch (pos) {
      case LorePosition.BEFORE_CHAR:
        beforeParts.push(content);
        break;
      case LorePosition.AFTER_CHAR:
        afterParts.push(content);
        break;
      case LorePosition.AT_DEPTH: {
        const depth = Math.max(0, entry.depth ?? 4);
        const role = entry.role || 'system';
        atDepthParts.push({ depth, role, content });
        break;
      }
    }
  }

  const beforeChar = beforeParts.join('\n\n');
  const afterChar = afterParts.join('\n\n');

  return {
    beforeChar,
    afterChar,
    atDepth: atDepthParts,
    matchedEntries: allMatched,
    loreText: [beforeChar, afterChar].filter(Boolean).join('\n\n'),
  };
}

/**
 * Convenience helper for callers that only want the legacy flat loreText.
 * Kept for back-compat with any external callers (e.g. extensions).
 */
export function scanLorebookLegacy(
  textToScan: string,
  lorebook: LorebookEntry[] | undefined,
  charName: string,
  userName: string
): { loreText: string; matchedEntries: LorebookEntry[] } {
  const result = scanLorebook(textToScan, lorebook, charName, userName);
  return {
    loreText: result.loreText,
    matchedEntries: result.matchedEntries,
  };
}
