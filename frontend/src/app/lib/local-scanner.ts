export interface LocalScanTarget {
  label: string;
  category: string;
  rawValue: string;
  maskedValue: string;
  kind?: 'dob' | 'digits' | 'text';
}

export interface LocalLeakMatch {
  label: string;
  category: string;
  maskedValue: string;
  matchCount: number;
  snippets: string[];
}

export function maskLocalValue(
  raw: string,
  kind: 'ssn' | 'passport' | 'govId' | 'phone' | 'generic' = 'generic',
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (kind === 'ssn') {
    const digits = trimmed.replace(/\D/g, '');
    const last4 = digits.slice(-4) || trimmed.slice(-4);
    return `•••-••-${last4}`;
  }
  const clean = trimmed.replace(/\s+/g, '');
  if (clean.length <= 4) return '•'.repeat(clean.length);
  return `${'•'.repeat(Math.min(6, clean.length - 4))}${clean.slice(-4)}`;
}

function buildDobVariants(isoDob: string): string[] {
  const match = isoDob.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return [isoDob.trim()].filter(Boolean);
  const [, yyyy, mm, dd] = match;
  const mInt = String(Number(mm));
  const dInt = String(Number(dd));
  return Array.from(
    new Set([
      `${yyyy}-${mm}-${dd}`,
      `${mm}/${dd}/${yyyy}`,
      `${mInt}/${dInt}/${yyyy}`,
      `${dd}/${mm}/${yyyy}`,
      `${mm}-${dd}-${yyyy}`,
      `${yyyy}/${mm}/${dd}`,
    ]),
  );
}

/**
 * 100% browser-local sensitive leak scanner.
 * Uses longest-first matching, digit boundaries, non-overlapping spans,
 * and cross-snippet redaction so raw sensitive values never leak into previews.
 */
export function scanLocalTextForPii(corpusText: string, targets: LocalScanTarget[]): LocalLeakMatch[] {
  if (!corpusText.trim()) return [];
  const lowerCorpus = corpusText.toLowerCase();

  const spansByTarget: Array<Array<{ start: number; end: number }>> = [];
  const allRedactions: Array<{ start: number; end: number; maskedValue: string }> = [];

  for (const target of targets) {
    const raw = target.rawValue.trim();
    if (raw.length < 3) {
      spansByTarget.push([]);
      continue;
    }

    const needles: string[] = [];
    if (target.kind === 'dob') {
      needles.push(...buildDobVariants(raw));
    } else if (target.kind === 'digits') {
      const digits = raw.replace(/\D/g, '');
      if (digits.length >= 4) {
        needles.push(raw);
        if (digits !== raw) needles.push(digits);
        if (digits.length === 9) {
          needles.push(`${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`);
        } else if (digits.length === 10) {
          needles.push(`${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`);
          needles.push(`(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`);
        }
      }
    } else {
      needles.push(raw);
    }

    const uniqueNeedles = Array.from(
      new Set(needles.map((n) => n.toLowerCase()).filter((n) => n.length >= 3)),
    ).sort((a, b) => b.length - a.length);

    const foundSpans: Array<{ start: number; end: number }> = [];
    for (const needle of uniqueNeedles) {
      let searchFrom = 0;
      while (searchFrom < lowerCorpus.length) {
        const idx = lowerCorpus.indexOf(needle, searchFrom);
        if (idx === -1) break;
        const endIdx = idx + needle.length;
        const prevChar = idx > 0 ? lowerCorpus[idx - 1] : '';
        const nextChar = endIdx < lowerCorpus.length ? lowerCorpus[endIdx] : '';

        const boundaryOk =
          target.kind === 'dob' || target.kind === 'digits'
            ? !/\d/.test(prevChar) && !/\d/.test(nextChar)
            : true;

        const overlaps = foundSpans.some((s) => idx < s.end && endIdx > s.start);
        if (boundaryOk && !overlaps) {
          foundSpans.push({ start: idx, end: endIdx });
        }
        searchFrom = idx + 1;
      }
    }

    foundSpans.sort((a, b) => a.start - b.start);
    spansByTarget.push(foundSpans);

    const isHighRisk =
      target.kind === 'digits' ||
      target.kind === 'dob' ||
      /(ssn|passport|gov|license|tax|dob)/i.test(target.category);
    if (isHighRisk) {
      for (const span of foundSpans) {
        allRedactions.push({ start: span.start, end: span.end, maskedValue: target.maskedValue });
      }
    }
  }

  const renderMaskedSlice = (
    sliceStart: number,
    sliceEnd: number,
    primaryStart: number,
    primaryEnd: number,
    primaryMask: string,
  ): string => {
    const replacements: Array<{ start: number; end: number; text: string }> = [
      { start: primaryStart, end: primaryEnd, text: `[${primaryMask}]` },
    ];
    for (const red of allRedactions) {
      if (red.end <= sliceStart || red.start >= sliceEnd) continue;
      if (red.start < primaryEnd && red.end > primaryStart) continue;
      replacements.push({
        start: Math.max(sliceStart, red.start),
        end: Math.min(sliceEnd, red.end),
        text: `[${red.maskedValue}]`,
      });
    }
    replacements.sort((a, b) => a.start - b.start);

    let out = sliceStart > 0 ? '...' : '';
    let cursor = sliceStart;
    for (const rep of replacements) {
      if (rep.start < cursor) continue;
      out += corpusText.slice(cursor, rep.start).replace(/\s+/g, ' ');
      out += rep.text;
      cursor = rep.end;
    }
    out += corpusText.slice(cursor, sliceEnd).replace(/\s+/g, ' ');
    if (sliceEnd < corpusText.length) out += '...';
    return out;
  };

  const matches: LocalLeakMatch[] = [];
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    const spans = spansByTarget[i];
    if (spans.length === 0) continue;
    const snippets = spans.slice(0, 3).map((span) => {
      const start = Math.max(0, span.start - 28);
      const end = Math.min(corpusText.length, span.end + 28);
      return renderMaskedSlice(start, end, span.start, span.end, target.maskedValue);
    });
    matches.push({
      label: target.label,
      category: target.category,
      maskedValue: target.maskedValue,
      matchCount: spans.length,
      snippets,
    });
  }
  return matches;
}

export async function computeSha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function parsePwnedPasswordRange(sha1Suffix: string, rangeBody: string): number {
  const target = sha1Suffix.trim().toUpperCase();
  if (!/^[0-9A-F]{35}$/.test(target)) return 0;
  for (const line of rangeBody.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    if (line.slice(0, idx).trim().toUpperCase() === target) {
      const n = Number.parseInt(line.slice(idx + 1).trim(), 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }
  }
  return 0;
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
