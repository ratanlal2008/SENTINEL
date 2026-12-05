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
    <div className="my-3 rounded-[12px] border border-slate-800 bg-[#0B1220] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-[#0D1524] border-b border-slate-800/80">
        <span className="font-mono text-[12px] text-[#94A3B8]">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${language || 'code'} snippet`}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-slate-300 hover:text-white hover:bg-[#17243A] rounded-[8px] transition-colors"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-4 text-[13px] font-mono text-slate-200 overflow-x-auto leading-relaxed whitespace-pre">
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
          className="px-1.5 py-0.5 mx-0.5 rounded-[6px] bg-[#121D30] border border-slate-800 font-mono text-[13px] text-[#16B9F4]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-[#F1F5FA]">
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
            className="inline-flex items-center font-mono text-[13px] font-medium text-[#16B9F4] hover:text-sky-300 underline underline-offset-2 mx-0.5 transition-colors"
          >
            {token}
          </button>
        );
      } else {
        nodes.push(
          <span key={k} className="font-mono text-[#16B9F4] font-medium">
            {token}
          </span>
        );
      }
    } else if (token === 'CRITICAL') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-red-400">
          CRITICAL
        </span>
      );
    } else if (token === 'HIGH') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-orange-400">
          HIGH
        </span>
      );
    } else if (token === 'MEDIUM') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-amber-300">
          MEDIUM
        </span>
      );
    } else if (token === 'LOW') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-[#16B9F4]">
          LOW
        </span>
      );
    } else if (token === 'VERIFIED') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-emerald-400">
          VERIFIED
        </span>
      );
    } else if (token === 'ROLLED_BACK') {
      nodes.push(
        <span key={k} className="font-mono text-[13px] font-semibold text-amber-300">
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
    <div className="space-y-3 text-[14.5px] leading-[1.68] text-[#E2E8F0] break-words">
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

          // Markdown Table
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
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) {
              rows.push(parseRow(lines[i]));
              i += 1;
            }

            elements.push(
              <div key={`tbl_${segIdx}_${i}`} className="my-3 overflow-x-auto rounded-[10px] border border-slate-800">
                <table className="w-full text-[13px] text-left border-collapse">
                  <thead className="bg-[#0D1524] text-[#94A3B8] border-b border-slate-800">
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th key={hIdx} className="px-3.5 py-2.5 font-medium whitespace-nowrap">
                          {renderInlineTokens(h, onSelectIncident, `th_${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 bg-[#0B1220]">
                    {rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[#121D30]/60">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3.5 py-2.5 text-slate-200 align-top">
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

          if (/^[-*_]{2,}\s*$/.test(trimmed)) {
            elements.push(<hr key={`hr_${segIdx}_${i}`} className="border-slate-800/80 my-3" />);
            i += 1;
            continue;
          }

          const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
          if (headingMatch) {
            const level = headingMatch[1].length;
            const headingText = headingMatch[2];
            const cls =
              level <= 2
                ? 'text-[16px] font-semibold text-[#F1F5FA] pt-2'
                : 'text-[14.5px] font-semibold text-[#16B9F4] pt-1.5';
            elements.push(
              <div key={`h_${segIdx}_${i}`} className={cls}>
                {renderInlineTokens(headingText, onSelectIncident, `h_${i}`)}
              </div>
            );
            i += 1;
            continue;
          }

          if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
              i += 1;
            }
            elements.push(
              <ul key={`ul_${segIdx}_${i}`} className="list-disc pl-5 space-y-1.5 text-[#E2E8F0]">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineTokens(item, onSelectIncident, `li_${i}_${idx}`)}</li>
                ))}
              </ul>
            );
            continue;
          }

          if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
              i += 1;
            }
            elements.push(
              <ol key={`ol_${segIdx}_${i}`} className="list-decimal pl-5 space-y-1.5 text-[#E2E8F0]">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineTokens(item, onSelectIncident, `oli_${i}_${idx}`)}</li>
                ))}
              </ol>
            );
            continue;
          }

          elements.push(
            <p key={`p_${segIdx}_${i}`} className="text-[#E2E8F0]">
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
