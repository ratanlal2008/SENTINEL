import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownMessageProps {
  content: string;
  onSelectIncident?: (incidentId: string) => void;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <div className="my-2.5 rounded-lg border border-slate-700/90 bg-[#060B15] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#0D1628] border-b border-slate-800">
        <span className="font-mono text-[11px] uppercase tracking-wider text-sky-400">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${language || 'code'} snippet`}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy Code'}
        </button>
      </div>
      <pre className="p-3 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInlineTokens(
  text: string,
  onSelectIncident?: (incidentId: string) => void,
  keyPrefix = 'in'
): React.ReactNode[] {
  // Tokenize inline code, bold, incident IDs, and severity keywords safely
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|\bINC-(?:DEMO|LIVE)-\d+\b|\b(?:CRITICAL|HIGH|MEDIUM|LOW|VERIFIED|ROLLED_BACK)\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}_${seq++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-800/90 border border-slate-700/80 font-mono text-[12px] text-sky-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-slate-100">
          {renderInlineTokens(token.slice(2, -2), onSelectIncident, `${k}_b`)}
        </strong>
      );
    } else if (/^INC-(?:DEMO|LIVE)-\d+$/.test(token)) {
      if (onSelectIncident) {
        nodes.push(
          <button
            key={k}
            type="button"
            onClick={() => onSelectIncident(token)}
            className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 font-mono text-[11px] font-semibold text-sky-300 transition-colors"
          >
            {token}
          </button>
        );
      } else {
        nodes.push(
          <span key={k} className="font-mono text-sky-300 font-semibold">
            {token}
          </span>
        );
      }
    } else if (token === 'CRITICAL') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-red-500/20 border border-red-500/40 font-mono text-[11px] font-semibold text-red-300"
        >
          CRITICAL
        </span>
      );
    } else if (token === 'HIGH') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-amber-500/20 border border-amber-500/40 font-mono text-[11px] font-semibold text-amber-300"
        >
          HIGH
        </span>
      );
    } else if (token === 'MEDIUM') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-sky-500/15 border border-sky-500/35 font-mono text-[11px] font-semibold text-sky-300"
        >
          MEDIUM
        </span>
      );
    } else if (token === 'LOW') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-slate-700/70 border border-slate-600 font-mono text-[11px] font-semibold text-slate-300"
        >
          LOW
        </span>
      );
    } else if (token === 'VERIFIED') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 font-mono text-[11px] font-semibold text-emerald-300"
        >
          VERIFIED
        </span>
      );
    } else if (token === 'ROLLED_BACK') {
      nodes.push(
        <span
          key={k}
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-amber-500/20 border border-amber-500/40 font-mono text-[11px] font-semibold text-amber-300"
        >
          ROLLED_BACK
        </span>
      );
    } else {
      nodes.push(token);
    }

    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

export const MarkdownMessage: React.FC<MarkdownMessageProps> = ({ content, onSelectIncident }) => {
  // Split fenced code blocks first so code is never misparsed as markdown headings or lists
  const segments: Array<{ type: 'code' | 'text'; content: string; language?: string }> = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', content: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: match[1] || 'text',
      content: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    segments.push({ type: 'text', content: content.slice(lastIndex) });
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-200 break-words">
      {segments.map((seg, segIdx) => {
        if (seg.type === 'code') {
          return <CodeBlock key={`code_${segIdx}`} language={seg.language ?? 'code'} code={seg.content} />;
        }

        const lines = seg.content.split('\n');
        const elements: React.ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
          const line = lines[i];
          const trimmed = line.trim();

          if (!trimmed) {
            i += 1;
            continue;
          }

          // Markdown Table detection
          if (
            trimmed.startsWith('|') &&
            i + 1 < lines.length &&
            /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
          ) {
            const parseRow = (r: string) =>
              r
                .trim()
                .replace(/^\||\|$/g, '')
                .split('|')
                .map((c) => c.trim());

            const headers = parseRow(line);
            i += 2; // skip header + separator
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) {
              rows.push(parseRow(lines[i]));
              i += 1;
            }

            elements.push(
              <div key={`tbl_${segIdx}_${i}`} className="my-2.5 overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-[#0D1628] text-slate-300 border-b border-slate-800">
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th key={hIdx} className="px-3 py-2 font-semibold whitespace-nowrap">
                          {renderInlineTokens(h, onSelectIncident, `th_${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-[#080F1E]">
                    {rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-800/30">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3 py-2 text-slate-300 align-top">
                            {renderInlineTokens(cell, onSelectIncident, `td_${rIdx}_${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            continue;
          }

          // Horizontal rules
          if (/^[-*_]{2,}\s*$/.test(trimmed)) {
            elements.push(<hr key={`hr_${segIdx}_${i}`} className="border-slate-800 my-2" />);
            i += 1;
            continue;
          }

          // Headings
          const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
          if (headingMatch) {
            const level = headingMatch[1].length;
            const headingText = headingMatch[2];
            const cls =
              level <= 2
                ? 'text-base font-semibold text-white pt-1.5'
                : 'text-sm font-semibold text-sky-300 pt-1';
            elements.push(
              <div key={`h_${segIdx}_${i}`} className={cls}>
                {renderInlineTokens(headingText, onSelectIncident, `h_${i}`)}
              </div>
            );
            i += 1;
            continue;
          }

          // Bullet lists
          if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
              i += 1;
            }
            elements.push(
              <ul key={`ul_${segIdx}_${i}`} className="list-disc pl-5 space-y-1 text-slate-200">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineTokens(item, onSelectIncident, `li_${i}_${idx}`)}</li>
                ))}
              </ul>
            );
            continue;
          }

          // Ordered lists
          if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
              i += 1;
            }
            elements.push(
              <ol key={`ol_${segIdx}_${i}`} className="list-decimal pl-5 space-y-1 text-slate-200">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineTokens(item, onSelectIncident, `oli_${i}_${idx}`)}</li>
                ))}
              </ol>
            );
            continue;
          }

          // Standard paragraph
          elements.push(
            <p key={`p_${segIdx}_${i}`} className="text-slate-200">
              {renderInlineTokens(trimmed, onSelectIncident, `p_${i}`)}
            </p>
          );
          i += 1;
        }

        return <React.Fragment key={`seg_${segIdx}`}>{elements}</React.Fragment>;
      })}
    </div>
  );
};
