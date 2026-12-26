/**
 * @mentions are stored inside comment bodies as `@[Name](member:<id>)`.
 * Bodies are always displayed as text plus mention chips, never as HTML.
 */
export const MENTION_RE = /@\[([^\]\n]{1,60})\]\(member:([0-9a-zA-Z-]{1,64})\)/g;

export function mentionToken(m: { id: string; name: string }) {
  return `@[${m.name.replace(/[[\]()\n]/g, "")}](member:${m.id})`;
}

export function mentionIds(body: string): string[] {
  return [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[2]))];
}

export type BodyPart = { text: string } | { mention: { id: string; name: string } };

export function splitBody(body: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION_RE)) {
    if (m.index! > last) parts.push({ text: body.slice(last, m.index) });
    parts.push({ mention: { id: m[2], name: m[1] } });
    last = m.index! + m[0].length;
  }
  if (last < body.length || parts.length === 0) parts.push({ text: body.slice(last) });
  return parts;
}

type Picked = { id: string; name: string };

/** Comment box text → stored body: each picked "@Name" becomes a token (longest names first). */
export function toStored(text: string, picked: Picked[]): string {
  let out = text;
  for (const p of [...picked].sort((a, b) => b.name.length - a.name.length)) {
    out = out.split(`@${p.name}`).join(`\u0000${p.id}\u0000`);
  }
  for (const p of picked) out = out.split(`\u0000${p.id}\u0000`).join(mentionToken(p));
  return out;
}

/** Stored body → comment box text plus the people it mentions (for editing). */
export function fromStored(body: string): { text: string; picked: Picked[] } {
  const picked = new Map<string, Picked>();
  const text = body.replace(MENTION_RE, (_m, name: string, id: string) => {
    picked.set(id, { id, name });
    return `@${name}`;
  });
  return { text, picked: [...picked.values()] };
}
