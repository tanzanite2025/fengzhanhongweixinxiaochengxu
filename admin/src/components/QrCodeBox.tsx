import { useMemo, useState } from 'react';
import { generateQrMatrix } from '../lib/qrcode';

interface QrCodeBoxProps {
  value: string;
  size?: number;
  hint?: string;
}

export function QrCodeBox({ value, size = 188, hint }: QrCodeBoxProps) {
  const [copied, setCopied] = useState(false);

  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  const count = matrix.length;
  const quiet = 3;
  const total = count + quiet * 2;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-4 shadow-sm">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${total} ${total}`}
          shapeRendering="crispEdges"
          aria-label={value}
        >
          <rect width={total} height={total} fill="#ffffff" />
          {matrix.map((row, r) =>
            row.map((dark, c) =>
              dark ? (
                <rect
                  key={`${r}-${c}`}
                  x={c + quiet}
                  y={r + quiet}
                  width={1}
                  height={1}
                  fill="#0f172a"
                />
              ) : null
            )
          )}
        </svg>
      </div>

      <div className="flex items-center gap-2 rounded-2xl bg-slate-100 px-3.5 py-2">
        <span className="font-mono text-xs font-bold text-slate-800 select-all">{value}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          {copied ? '已复制' : '复制口令'}
        </button>
      </div>

      {hint && <p className="text-xs text-slate-500 text-center">{hint}</p>}
    </div>
  );
}
