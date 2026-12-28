/**
 * The small Markdown subset AI answers use: paragraphs, "- " bullets and
 * **bold**. Parsed into plain data and rendered as React text, never as HTML.
 */
export type AiPart = { text: string; bold: boolean };
export type AiBlock = { type: "p" | "li"; parts: AiPart[] };

function inline(text: string): AiPart[] {
  const parts: AiPart[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), bold: false });
    parts.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), bold: false });
  return parts;
}

export function parseAiMarkdown(text: string): AiBlock[] {
  const blocks: AiBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "p", parts: inline(para.join("\n")) });
    para = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flush();
      blocks.push({ type: "li", parts: inline(bullet[1]) });
    } else if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return blocks;
}
