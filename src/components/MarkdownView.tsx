import type { ReactNode } from 'react';

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('**')) parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function MarkdownView({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let code: string[] | null = null;
  let list: string[] | null = null;
  let key = 0;

  const flushList = () => {
    if (list) {
      blocks.push(<ul key={key++}>{list.map((item, index) => <li key={index}>{inline(item)}</li>)}</ul>);
      list = null;
    }
  };

  for (const line of lines) {
    if (line.startsWith('```')) {
      if (code) { blocks.push(<pre key={key++}><code>{code.join('\n')}</code></pre>); code = null; }
      else { flushList(); code = []; }
      continue;
    }
    if (code) { code.push(line); continue; }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!list) list = [];
      list.push(line.slice(2));
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    if (line.startsWith('### ')) blocks.push(<h3 key={key++}>{inline(line.slice(4))}</h3>);
    else if (line.startsWith('## ')) blocks.push(<h2 key={key++}>{inline(line.slice(3))}</h2>);
    else if (line.startsWith('# ')) blocks.push(<h1 key={key++}>{inline(line.slice(2))}</h1>);
    else if (line.startsWith('> ')) blocks.push(<blockquote key={key++}>{inline(line.slice(2))}</blockquote>);
    else blocks.push(<p key={key++}>{inline(line)}</p>);
  }
  if (code) blocks.push(<pre key={key++}><code>{code.join('\n')}</code></pre>);
  flushList();
  return <div className="markdown">{blocks}</div>;
}
