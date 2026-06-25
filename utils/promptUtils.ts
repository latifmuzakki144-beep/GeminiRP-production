import { Character, Message } from '../types';

// ============================================================================
// MACRO ENGINE — SillyTavern-inspired, regex-based (covers 95% of cases)
// ============================================================================
//
// Supported macros (case-insensitive unless noted):
//   {{user}}                       — current user name
//   {{char}}                       — current character name
//   {{time}}                       — current time (HH:MM)
//   {{date}}                       — current date (YYYY-MM-DD)
//   {{weekday}}                    — weekday name
//   {{datetime}}                   — full ISO-ish date+time
//   {{newline}}                    — \n
//   {{noop}}                       — empty string (placeholder)
//   {{trim}}                       — empty string, signals surrounding trim
//   {{random:a,b,c}}               — random pick (re-rolled each call)
//   {{random::a::b::c}}            — SillyTavern-style delimiter
//   {{pick:a,b,c}}                 — deterministic per-chat pick (stub: random for now)
//   {{roll 2d6}} / {{roll 1d20}}   — dice roll
//   {{roll:d6}}                    — alias
//   {{lastMessage}}                — last message content (if context provided)
//   {{lastUserMessage}}            — last user message content
//   {{lastCharMessage}}            — last character message content
//
// Backward compat:
//   {{user}}, {{char}}, {{time}} — original GeminiRP macros, unchanged behavior.

export interface MacroContext {
  charName: string;
  userName: string;
  /** Optional chat context for {{lastMessage}}-style macros */
  messages?: Message[];
  /** Extra dynamic macros (key → value or function) */
  dynamicMacros?: Record<string, string | (() => string)>;
  /** Original content being substituted (for {{original}}) */
  original?: string;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Dice roller — supports `NdM` and `NM` (e.g. `2d6`, `20`)
function rollDice(spec: string): string {
  const cleaned = spec.trim().toLowerCase();
  const m = cleaned.match(/^(\d*)d(\d+)$/);
  if (m) {
    const count = parseInt(m[1] || '1', 10);
    const sides = parseInt(m[2], 10);
    if (count < 1 || count > 100 || sides < 2 || sides > 1000) return '0';
    let total = 0;
    for (let i = 0; i < count; i++) total += 1 + Math.floor(Math.random() * sides);
    return String(total);
  }
  // Pure integer — treat as 1dN
  const n = parseInt(cleaned, 10);
  if (!Number.isNaN(n) && n > 0) return String(1 + Math.floor(Math.random() * n));
  return '0';
}

function pickRandom(args: string[]): string {
  const cleaned = args
    .map(a => a.trim())
    .filter(a => a.length > 0);
  if (cleaned.length === 0) return '';
  return cleaned[Math.floor(Math.random() * cleaned.length)];
}

/**
 * Substitute macros in `text` using `ctx`.
 *
 * Example:
 *   substituteParams('Hi {{user}}, {{char}} rolls {{roll:1d20}}.', {
 *     charName: 'Aria', userName: 'Hero'
 *   })
 *   // → 'Hi Hero, Aria rolls 14.'
 */
export function substituteParams(text: string, ctx: MacroContext): string {
  if (!text) return '';
  let out = text;

  // Pre-strip backslash-escaped braces \{\{foo\}\} → {{foo}} (literal)
  // We do this by protecting them with a sentinel first.
  const SENTINEL = '\u0000ESC';
  const SENTINEL_END = '\u0000END';
  out = out.replace(/\\\{\\\{([^}]+?)\\\}\\\}/g, (_, p1) => `${SENTINEL}${p1}${SENTINEL_END}`);

  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toISOString().slice(0, 10);
  const weekdayStr = now.toLocaleDateString(undefined, { weekday: 'long' });
  const datetimeStr = `${dateStr} ${timeStr}`;

  // Static env macros
  const env: Record<string, string> = {
    user: ctx.userName,
    char: ctx.charName,
    time: timeStr,
    date: dateStr,
    weekday: weekdayStr,
    datetime: datetimeStr,
    isotime: now.toISOString(),
    isodate: dateStr,
    newline: '\n',
    noop: '',
    trim: '',
    // lastMessage-style macros (best-effort)
    lastMessage: ctx.messages && ctx.messages.length > 0
      ? ctx.messages[ctx.messages.length - 1].content
      : '',
    lastUserMessage: lastByRole(ctx.messages, 'user'),
    lastCharMessage: lastByRole(ctx.messages, 'model'),
    original: ctx.original ?? '',
  };

  // Apply dynamic macros first (so they take precedence over env)
  if (ctx.dynamicMacros) {
    for (const [k, v] of Object.entries(ctx.dynamicMacros)) {
      const value = typeof v === 'function' ? v() : v;
      const re = new RegExp(`{{\\s*${escapeRegex(k)}\\s*}}`, 'gi');
      out = out.replace(re, value);
    }
  }

  // Apply env macros
  for (const [k, v] of Object.entries(env)) {
    const re = new RegExp(`{{\\s*${escapeRegex(k)}\\s*}}`, 'gi');
    out = out.replace(re, v);
  }

  // {{random:...}} and {{random::...}} — both supported
  out = out.replace(/{{\s*random\s*::?\s*([^}]+?)\s*}}/gi, (_, args: string) => {
    const parts = args.split(args.includes('::') ? '::' : ',');
    return pickRandom(parts);
  });

  // {{pick:...}} — deterministic per-chat (for now, same as random — proper
  // deterministic pick would need chatId; we can add that later).
  out = out.replace(/{{\s*pick\s*::?\s*([^}]+?)\s*}}/gi, (_, args: string) => {
    const parts = args.split(args.includes('::') ? '::' : ',');
    return pickRandom(parts);
  });

  // {{roll NdM}} or {{roll:NdM}} or {{roll NdM +K}}
  out = out.replace(/{{\s*roll\s*[:\s]*([^}]+?)\s*}}/gi, (_, spec: string) => {
    // Take first dice spec — ignore modifiers for simplicity
    const m = spec.trim().match(/^(\d*d?\d+)/i);
    if (!m) return '0';
    return rollDice(m[1]);
  });

  // Restore escaped braces
  out = out.replace(/\u0000ESC([^\u0000]+?)\u0000END/g, (_, p1) => `{{${p1}}}`);

  // {{trim}} + surrounding whitespace cleanup
  out = out.replace(/^[ \t]*{{\s*trim\s*}}[ \t]*\r?\n?/gim, '');
  out = out.replace(/{{\s*trim\s*}}/gi, '');

  return out;
}

function lastByRole(messages: Message[] | undefined, role: 'user' | 'model'): string {
  if (!messages || messages.length === 0) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === role) return messages[i].content;
  }
  return '';
}

// ============================================================================
// Backward-compatible wrapper — old callers used `processPrompt(text, char, user)`
// ============================================================================

export const processPrompt = (
  text: string,
  charName: string,
  userName: string
): string => {
  return substituteParams(text, { charName, userName });
};
