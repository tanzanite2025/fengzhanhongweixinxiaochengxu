import { useMemo, useState } from 'react';
import {
  ALL_PROVINCE_NAMES,
  CHINA_REGION_GROUPS,
  HMT_PROVINCES,
  REMOTE_PROVINCES,
  normalizeExcludedSelections,
  type ProvinceDef
} from '../lib/chinaRegions';

interface RegionPickerModalProps {
  initialSelected: string[];
  onClose: () => void;
  onConfirm: (nextSelected: string[]) => void;
}

export function RegionPickerModal({
  initialSelected,
  onClose,
  onConfirm
}: RegionPickerModalProps) {
  const [selected, setSelected] = useState<string[]>(() =>
    normalizeExcludedSelections(initialSelected)
  );
  const [keyword, setKeyword] = useState('');
  const [expandedProvince, setExpandedProvince] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const isProvinceWholeSelected = (provName: string): boolean => selectedSet.has(provName);

  const getSelectedCityCount = (prov: ProvinceDef): number => {
    if (selectedSet.has(prov.name)) return prov.cities.length;
    return prov.cities.filter((c) => selectedSet.has(`${prov.name}/${c}`)).length;
  };

  const toggleWholeProvince = (prov: ProvinceDef) => {
    const withoutProv = selected.filter(
      (item) => item !== prov.name && !item.startsWith(`${prov.name}/`)
    );
    if (isProvinceWholeSelected(prov.name)) {
      setSelected(normalizeExcludedSelections(withoutProv));
    } else {
      setSelected(normalizeExcludedSelections([...withoutProv, prov.name]));
    }
  };

  const toggleCity = (prov: ProvinceDef, cityName: string) => {
    const entry = `${prov.name}/${cityName}`;
    if (isProvinceWholeSelected(prov.name)) {
      // Uncheck one city from a fully selected province -> switch to remaining cities
      const remainingCities = prov.cities
        .filter((c) => c !== cityName)
        .map((c) => `${prov.name}/${c}`);
      const others = selected.filter(
        (item) => item !== prov.name && !item.startsWith(`${prov.name}/`)
      );
      setSelected(normalizeExcludedSelections([...others, ...remainingCities]));
      return;
    }

    if (selectedSet.has(entry)) {
      setSelected(normalizeExcludedSelections(selected.filter((item) => item !== entry)));
    } else {
      setSelected(normalizeExcludedSelections([...selected, entry]));
    }
  };

  const toggleRegionGroup = (groupProvinces: ProvinceDef[]) => {
    const allWholeSelected = groupProvinces.every((p) => isProvinceWholeSelected(p.name));
    const names = new Set(groupProvinces.map((p) => p.name));
    const withoutGroup = selected.filter((item) => {
      const base = item.includes('/') ? item.slice(0, item.indexOf('/')) : item;
      return !names.has(base);
    });
    if (allWholeSelected) {
      setSelected(normalizeExcludedSelections(withoutGroup));
    } else {
      setSelected(normalizeExcludedSelections([...withoutGroup, ...groupProvinces.map((p) => p.name)]));
    }
  };

  const handleSelectAll = () => {
    setSelected(normalizeExcludedSelections(ALL_PROVINCE_NAMES));
  };

  const handleInvertAll = () => {
    const nextProvinces = ALL_PROVINCE_NAMES.filter((name) => !isProvinceWholeSelected(name));
    setSelected(normalizeExcludedSelections(nextProvinces));
  };

  const handleAddPreset = (preset: string[]) => {
    setSelected(normalizeExcludedSelections([...selected, ...preset]));
  };

  const filteredGroups = useMemo(() => {
    const kw = keyword.trim();
    if (!kw) return CHINA_REGION_GROUPS;
    return CHINA_REGION_GROUPS.map((g) => ({
      ...g,
      provinces: g.provinces.filter(
        (p) => p.name.includes(kw) || p.cities.some((c) => c.includes(kw))
      )
    })).filter((g) => g.provinces.length > 0);
  }, [keyword]);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="w-full max-w-4xl rounded-[32px] bg-white p-8 shadow-2xl flex flex-col max-h-[88vh] space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="admin-h2">选择不发货省份 / 城市</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              支持整省勾选、按大区全选或展开省份精准勾选特定城市，系统自动去重
            </p>
          </div>
          <span className="admin-badge bg-slate-900 text-white tabular-nums">
            已选 {selected.length} 项
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索省份或城市名称（如：新疆、舟山、深圳）"
            className="admin-input flex-1 min-w-[220px] h-10"
          />
          <button type="button" onClick={handleSelectAll} className="admin-btn-secondary h-9 px-3.5 text-xs">
            全选全国
          </button>
          <button type="button" onClick={handleInvertAll} className="admin-btn-secondary h-9 px-3.5 text-xs">
            反选
          </button>
          <button
            type="button"
            onClick={() => handleAddPreset(REMOTE_PROVINCES)}
            className="admin-btn-secondary h-9 px-3.5 text-xs"
          >
            + 偏远6省
          </button>
          <button
            type="button"
            onClick={() => handleAddPreset(HMT_PROVINCES)}
            className="admin-btn-secondary h-9 px-3.5 text-xs"
          >
            + 港澳台
          </button>
          <button
            type="button"
            onClick={() => setSelected([])}
            className="admin-btn-danger h-9 px-3.5 text-xs"
          >
            清空全部
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          {filteredGroups.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              未找到匹配的省市，请尝试缩短搜索关键词
            </div>
          ) : (
            filteredGroups.map((g) => {
              const allGroupSelected = g.provinces.every((p) => isProvinceWholeSelected(p.name));
              return (
                <div
                  key={g.group}
                  className="rounded-[24px] border border-dashed border-slate-200 bg-slate-50/70 p-4 space-y-3"
                >
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-slate-900">{g.group}</span>
                    <button
                      type="button"
                      onClick={() => toggleRegionGroup(g.provinces)}
                      className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      {allGroupSelected ? '取消全选本区' : '全选本区'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {g.provinces.map((prov) => {
                      const whole = isProvinceWholeSelected(prov.name);
                      const count = getSelectedCityCount(prov);
                      const partial = !whole && count > 0;
                      const isExpanded = expandedProvince === prov.name;

                      return (
                        <div
                          key={prov.name}
                          className={`rounded-2xl border px-3 py-2 flex items-center justify-between gap-1.5 transition ${
                            whole
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : partial
                                ? 'border-amber-400 bg-amber-500/10 text-slate-900'
                                : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer flex-1 truncate">
                            <input
                              type="checkbox"
                              checked={whole}
                              onChange={() => toggleWholeProvince(prov)}
                              className="cursor-pointer"
                            />
                            <span className="truncate">{prov.name}</span>
                            {partial && (
                              <span className="text-xs font-bold text-amber-700 shrink-0">
                                ({count})
                              </span>
                            )}
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedProvince(isExpanded ? null : prov.name)
                            }
                            className={`text-xs font-bold px-1.5 py-0.5 rounded-lg cursor-pointer shrink-0 ${
                              whole
                                ? 'text-slate-200 hover:bg-white/10'
                                : 'text-slate-500 hover:bg-slate-100'
                            }`}
                          >
                            {isExpanded ? '收起' : '选市'}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {expandedProvince &&
                    g.provinces.some((p) => p.name === expandedProvince) && (() => {
                      const prov = g.provinces.find((p) => p.name === expandedProvince)!;
                      const kw = keyword.trim();
                      const visibleCities =
                        kw && !prov.name.includes(kw)
                          ? prov.cities.filter((c) => c.includes(kw))
                          : prov.cities;
                      return (
                        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-slate-700">
                              {prov.name} · 下属城市/区多选（全选所有城市将自动归并为整省）
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleWholeProvince(prov)}
                              className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              {isProvinceWholeSelected(prov.name) ? '取消全选' : '全选本省城市'}
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {visibleCities.map((city) => {
                              const checked =
                                isProvinceWholeSelected(prov.name) ||
                                selectedSet.has(`${prov.name}/${city}`);
                              return (
                                <label
                                  key={city}
                                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer inline-flex items-center gap-1.5 ${
                                    checked
                                      ? 'border-slate-900 bg-slate-900 text-white'
                                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleCity(prov, city)}
                                    className="sr-only"
                                  />
                                  <span>{city}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap justify-between items-center gap-3 pt-2 border-t border-dashed border-slate-200">
          <div className="text-xs text-slate-500 flex-1 truncate">
            {selected.length > 0
              ? `已选：${selected.join('、')}`
              : '未选择任何地区（代表全国均可发货）'}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="admin-btn-secondary">
              取消
            </button>
            <button
              type="button"
              onClick={() => onConfirm(normalizeExcludedSelections(selected))}
              className="admin-btn-primary"
            >
              确认选择（{selected.length}）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
