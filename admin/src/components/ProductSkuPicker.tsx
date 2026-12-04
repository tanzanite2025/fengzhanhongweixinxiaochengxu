import { useEffect, useMemo, useRef, useState } from 'react';
import { formatYuan } from '../lib/api';
import { getProductStatusMeta } from '../lib/labels';
import type { PromotionProductOption } from '../types';

export interface VisualOption {
  value: number;
  title: string;
  subtitle: string;
  imageUrl: string;
  badgeText?: string;
  badgeClassName?: string;
  searchText: string;
}

interface VisualSelectDropdownProps {
  options: VisualOption[];
  selectedValue: number;
  placeholder: string;
  searchPlaceholder: string;
  onSelect: (value: number) => void;
}

function VisualSelectDropdown({
  options,
  selectedValue,
  placeholder,
  searchPlaceholder,
  onSelect
}: VisualSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selected = useMemo(
    () => options.find((opt) => opt.value === selectedValue) ?? null,
    [options, selectedValue]
  );

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return options;
    return options.filter((opt) => opt.searchText.toLowerCase().includes(kw));
  }, [options, keyword]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          setKeyword('');
        }}
        className="w-full min-h-12 rounded-2xl border border-transparent bg-slate-100 hover:bg-slate-200/70 px-3 py-1.5 flex items-center justify-between gap-2.5 text-left cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-slate-900/20"
      >
        {selected ? (
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <img
              src={selected.imageUrl}
              alt={selected.title}
              className="w-9 h-9 rounded-xl object-cover bg-white border border-slate-200 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-900 truncate">{selected.title}</div>
              <div className="text-xs text-slate-500 truncate tabular-nums">
                {selected.subtitle}
              </div>
            </div>
          </div>
        ) : (
          <span className="text-sm text-slate-400 px-1 truncate">{placeholder}</span>
        )}
        <span className="text-xs font-bold text-slate-500 shrink-0 px-1">
          {open ? '▲' : '▼'}
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-2 z-40 rounded-[24px] border border-slate-200 bg-white shadow-2xl p-3 space-y-2.5 min-w-[300px]">
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={searchPlaceholder}
            className="admin-input w-full h-10"
            autoFocus
          />
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-0.5">
            {filtered.length === 0 ? (
              <div className="py-6 text-center text-sm text-slate-500">没有匹配的商品</div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === selectedValue;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onSelect(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full rounded-2xl p-2 flex items-center gap-3 text-left cursor-pointer transition ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'hover:bg-slate-100 text-slate-900'
                    }`}
                  >
                    <img
                      src={opt.imageUrl}
                      alt={opt.title}
                      className="w-12 h-12 rounded-xl object-cover bg-slate-100 border border-slate-200/70 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold truncate">{opt.title}</span>
                        {opt.badgeText && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-bold shrink-0 ${
                              isSelected
                                ? 'bg-white/20 text-white'
                                : opt.badgeClassName ?? 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {opt.badgeText}
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-xs truncate mt-0.5 tabular-nums ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {opt.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface ProductPickerProps {
  products: PromotionProductOption[];
  selectedProductId: number;
  onChange: (productId: number) => void;
}

export function ProductPicker({
  products,
  selectedProductId,
  onChange
}: ProductPickerProps) {
  const options = useMemo<VisualOption[]>(
    () =>
      products.map((p) => {
        const minPrice =
          p.skus.length > 0 ? Math.min(...p.skus.map((s) => s.priceCents)) : 0;
        const statusMeta = getProductStatusMeta(p.status);
        return {
          value: p.id,
          title: p.title,
          subtitle: `${p.skus.length} 个规格 · 售价 ¥${formatYuan(minPrice)} 起`,
          imageUrl: p.coverUrl,
          badgeText: statusMeta.label,
          badgeClassName: statusMeta.className,
          searchText: `${p.title} ${p.skus.map((s) => `${s.specName} ${s.skuCode}`).join(' ')}`
        };
      }),
    [products]
  );

  return (
    <VisualSelectDropdown
      options={options}
      selectedValue={selectedProductId}
      placeholder="请选择商品"
      searchPlaceholder="搜索商品名称 / 规格 / SKU编码"
      onSelect={onChange}
    />
  );
}

interface SkuPickerProps {
  products: PromotionProductOption[];
  selectedSkuId: number;
  showCost?: boolean;
  onChange: (skuId: number) => void;
}

export function SkuPicker({
  products,
  selectedSkuId,
  showCost = false,
  onChange
}: SkuPickerProps) {
  const options = useMemo<VisualOption[]>(
    () =>
      products.flatMap((p) => {
        const statusMeta = getProductStatusMeta(p.status);
        return p.skus.map((s) => ({
          value: s.id,
          title: `${p.title} · ${s.specName}`,
          subtitle: showCost
            ? `原价 ¥${formatYuan(s.priceCents)} / ${
                s.costPriceCents !== null ? `成本 ¥${formatYuan(s.costPriceCents)}` : '未录成本'
              } · ${s.skuCode}`
            : `原价 ¥${formatYuan(s.priceCents)} · ${s.skuCode}`,
          imageUrl: s.specImageUrl || p.coverUrl,
          badgeText: s.isActive ? statusMeta.label : '规格已停用',
          badgeClassName: s.isActive ? statusMeta.className : 'bg-slate-200 text-slate-600',
          searchText: `${p.title} ${s.specName} ${s.skuCode}`
        }));
      }),
    [products, showCost]
  );

  return (
    <VisualSelectDropdown
      options={options}
      selectedValue={selectedSkuId}
      placeholder="请选择商品与 SKU 规格"
      searchPlaceholder="搜索商品名称 / 规格 / SKU编码"
      onSelect={onChange}
    />
  );
}
