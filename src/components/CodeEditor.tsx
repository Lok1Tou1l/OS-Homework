import React, { useMemo, useRef } from 'react';

interface CodeEditorProps {
  code: string;
  onChange: (next: string) => void;
  activeLine: number | null;
  diagnosticLines: number[];
  language: 'python' | 'c';
  placeholder?: string;
  readOnly?: boolean;
}

export function CodeEditor({
  code,
  onChange,
  activeLine,
  diagnosticLines,
  language,
  placeholder,
  readOnly = false,
}: CodeEditorProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const lines = useMemo(() => code.split(/\r?\n/), [code]);
  const diagSet = useMemo(() => new Set(diagnosticLines), [diagnosticLines]);

  const handleScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab' && !readOnly) {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${code.slice(0, start)}    ${code.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 4;
      });
    }
  };

  return (
    <div className="relative flex h-[340px] w-full overflow-hidden rounded-lg border border-[#2a3140] bg-[#101319] font-mono text-[12.5px] leading-[1.6]">
      {/* Line number gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-11 shrink-0 select-none overflow-hidden border-r border-[#212734] bg-[#131720] py-3 text-right"
      >
        {lines.map((_, idx) => {
          const lineNum = idx + 1;
          const isActive = activeLine === lineNum;
          const hasDiag = diagSet.has(lineNum);
          return (
            <div
              key={lineNum}
              className={`h-[20px] pr-2.5 tabular-nums ${
                hasDiag
                  ? 'bg-[#e55b5b]/20 text-[#ff8787]'
                  : isActive
                    ? 'bg-[#e5a93b]/20 font-semibold text-[#f5c462]'
                    : 'text-[#5b6578]'
              }`}
            >
              {lineNum}
            </div>
          );
        })}
      </div>

      {/* Editor surface with subtle active-line indicator */}
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {activeLine !== null && activeLine >= 1 && activeLine <= lines.length && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 right-0 h-[20px] bg-[#e5a93b]/10 transition-transform duration-150"
            style={{
              transform: `translateY(${12 + (activeLine - 1) * 20}px)`,
            }}
          />
        )}
        <textarea
          ref={textareaRef}
          value={code}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          readOnly={readOnly}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={`${language === 'c' ? 'C' : 'Python'} source code editor`}
          className="code-editor relative z-10 h-full w-full resize-none overflow-auto bg-transparent px-3.5 py-3 text-[#e3e9f2] outline-none placeholder:text-[#5b667a] leading-[20px] whitespace-pre"
        />
      </div>
    </div>
  );
}
