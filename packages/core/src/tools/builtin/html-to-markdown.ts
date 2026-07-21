/**
 * Lightweight regex-based HTML to Markdown converter.
 *
 * Covers common HTML elements: headings, paragraphs, links, images,
 * bold/italic/strikethrough, inline code, code blocks, lists, blockquotes,
 * tables, horizontal rules, and HTML entity decoding.
 */

/** Remove all HTML tags (preserve text content). */
function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '');
}

/** Decode common HTML entities (named + numeric + hex). */
function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#34;/g, '"')
    .replace(/&#x22;/g, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

/** Convert <table> to Markdown table. */
function convertTables(s: string): string {
  return s.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_tableMatch, tableContent: string) => {
    const rows: string[][] = [];
    const rowMatches = tableContent.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
    for (const rowHtml of rowMatches) {
      const cells: string[] = [];
      const cellMatches = rowHtml.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || [];
      for (const cellHtml of cellMatches) {
        const content = cellHtml.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/i, '$1');
        cells.push(stripTags(content).trim());
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length === 0) return '';
    const header = rows[0]!;
    const separator = header.map(() => '---');
    const lines = [
      '| ' + header.join(' | ') + ' |',
      '| ' + separator.join(' | ') + ' |',
      ...rows.slice(1).map((r) => '| ' + r.join(' | ') + ' |'),
    ];
    return '\n' + lines.join('\n') + '\n';
  });
}

/** Convert <ul>/<ol> lists to Markdown lists. */
function convertLists(s: string): string {
  s = s.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_m, content: string) => {
    const items = content.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || [];
    const lines = items.map((item) => {
      const text = item.replace(/<li[^>]*>([\s\S]*?)<\/li>/i, '$1').trim();
      return '- ' + text;
    });
    return '\n' + lines.join('\n') + '\n';
  });
  s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_m, content: string) => {
    const items = content.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || [];
    const lines = items.map((item, i) => {
      const text = item.replace(/<li[^>]*>([\s\S]*?)<\/li>/i, '$1').trim();
      return `${i + 1}. ` + text;
    });
    return '\n' + lines.join('\n') + '\n';
  });
  return s;
}

/**
 * Convert HTML string to Markdown.
 *
 * Processing order: strip script/style/head/comment → tables → pre →
 * inline elements (a/img/strong/em/del/code) → block elements
 * (h/p/br/blockquote/hr/div) → lists → remaining tags → entity decode
 * → whitespace cleanup.
 */
export function htmlToMarkdown(html: string): string {
  if (!html) return '';

  let s = html;

  // 1. Remove script/style/head/comment + DOCTYPE/html/body tags
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '');
  s = s.replace(/<style[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<head[\s\S]*?<\/head>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<!DOCTYPE[^>]*>/gi, '');
  s = s.replace(/<\/?(html|body)[^>]*>/gi, '');

  // 2. Tables (before generic tag processing)
  s = convertTables(s);

  // 3. Pre code blocks
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, content: string) => {
    return '\n```\n' + stripTags(content).trim() + '\n```\n';
  });

  // 4. Inline elements
  s = s.replace(
    /<a[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, content: string) => {
      return `[${stripTags(content).trim()}](${href})`;
    },
  );
  s = s.replace(
    /<img[^>]*src=["']([^"']*)["'][^>]*alt=["']([^"']*)["'][^>]*>/gi,
    (_m, src: string, alt: string) => `![${alt}](${src})`,
  );
  s = s.replace(
    /<img[^>]*alt=["']([^"']*)["'][^>]*src=["']([^"']*)["'][^>]*>/gi,
    (_m, alt: string, src: string) => `![${alt}](${src})`,
  );
  s = s.replace(/<img[^>]*src=["']([^"']*)["'][^>]*>/gi, (_m, src: string) => `![](${src})`);
  s = s.replace(
    /<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi,
    (_m, _tag: string, content: string) => `**${stripTags(content).trim()}**`,
  );
  s = s.replace(
    /<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi,
    (_m, _tag: string, content: string) => `*${stripTags(content).trim()}*`,
  );
  s = s.replace(
    /<(del|s|strike)[^>]*>([\s\S]*?)<\/\1>/gi,
    (_m, _tag: string, content: string) => `~~${stripTags(content).trim()}~~`,
  );
  s = s.replace(
    /<code[^>]*>([\s\S]*?)<\/code>/gi,
    (_m, content: string) => '`' + stripTags(content) + '`',
  );

  // 5. Block elements
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, content: string) => {
    return '\n' + '#'.repeat(Number(level)) + ' ' + stripTags(content).trim() + '\n';
  });
  s = s.replace(
    /<p[^>]*>([\s\S]*?)<\/p>/gi,
    (_m, content: string) => '\n' + content.trim() + '\n\n',
  );
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, content: string) => {
    return '\n> ' + stripTags(content).trim().replace(/\n/g, '\n> ') + '\n';
  });
  s = s.replace(/<hr\s*\/?>/gi, '\n---\n');
  s = s.replace(/<\/?div[^>]*>/gi, '\n');

  // 6. Lists
  s = convertLists(s);

  // 7. Remove remaining unknown tags
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');

  // 8. Decode HTML entities
  s = decodeEntities(s);

  // 9. Cleanup whitespace
  s = s
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();

  return s;
}
