import React, { useMemo, useRef, useState } from 'react';
import { getAdaptivePageSize } from '../utils/devicePerformance';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Printer,
  Search,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { normalizeAmharicSearchText } from '../utils/amharicSearchAndChapel';
import { transliterateAmharicToEnglish } from '../utils/amharicTransliterator';
import {
  NonIncludedChapelGroup,
  NonIncludedMemberRow,
  NonIncludedSummaryResult,
  OverAgeStatusFilter,
  compareByAmharicName,
  compareByFamilyOrder,
  exportNonIncludedOver20ToExcel,
  exportNonIncludedOver20ToWord
} from '../utils/chapelEvangelismPartnerExport';
import { ExportPhotoButton } from './ExportPhotoButton';

interface NonIncludedOver20PartnersPanelProps {
  currentYear: string;
  lockedChapel?: string | null;
  summary: NonIncludedSummaryResult;
  inclusiveAge: boolean;
  onToggleInclusiveAge: (inclusive: boolean) => void;
  onAddMemberToPartnerForm: (member: NonIncludedMemberRow) => void;
  statusFilter: OverAgeStatusFilter;
  onChangeStatusFilter: (next: OverAgeStatusFilter) => void;
}

const DEFAULT_EXPANDED_PREVIEW_ROWS = 40;

type SortMode = 'name' | 'included_first' | 'excluded_first';

export const NonIncludedOver20PartnersPanel: React.FC<NonIncludedOver20PartnersPanelProps> = ({
  currentYear,
  lockedChapel,
  summary,
  inclusiveAge,
  onToggleInclusiveAge,
  onAddMemberToPartnerForm,
  statusFilter,
  onChangeStatusFilter
}) => {
  const { t, chapelLabel, personName, nameScriptMode } = useLanguage();
  const exportRef = useRef<HTMLDivElement>(null);

  const [selectedChapel, setSelectedChapel] = useState<string>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | 'ወ' | 'ሴ'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('name');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedChapels, setExpandedChapels] = useState<Record<string, boolean>>({});
  const [collapsedChapels, setCollapsedChapels] = useState<Record<string, boolean>>({});
  const [pageSize, setPageSize] = useState<number | 'all'>(() => getAdaptivePageSize(100, 30, 50));
  const [currentPage, setCurrentPage] = useState<number>(1);

  const activeChapelFilter = lockedChapel ? 'all' : selectedChapel;
  const ageLabelAm = inclusiveAge ? '20 ዓመትና በላይ (≥20)' : 'ከ20 ዓመት በላይ (>20)';
  const ageLabelEn = inclusiveAge ? 'Age 20+' : 'Over Age 20';
  const showStatusCols = statusFilter !== 'excluded';

  const statusPhraseAm =
    statusFilter === 'all'
      ? 'የተካተቱና ያልተካተቱ'
      : statusFilter === 'included'
        ? 'የተካተቱ'
        : 'ያልተካተቱ';
  const statusPhraseEn =
    statusFilter === 'all'
      ? 'Included & Not Included'
      : statusFilter === 'included'
        ? 'Included'
        : 'Not Included';

  const filteredGroups = useMemo<Array<{ group: NonIncludedChapelGroup; rows: NonIncludedMemberRow[] }>>(() => {
    const q = normalizeAmharicSearchText(searchQuery);
    return summary.groups
      .filter((g) => activeChapelFilter === 'all' || g.chapel === activeChapelFilter)
      .map((g) => {
        const source =
          statusFilter === 'all'
            ? g.allMembers
            : statusFilter === 'included'
              ? g.allMembers.filter((m) => m.isIncluded)
              : g.members;

        const filtered = source.filter((m) => {
          if (genderFilter !== 'all' && m.gender !== genderFilter) return false;
          if (!q) return true;
          const qLower = searchQuery.trim().toLowerCase();
          const enName = transliterateAmharicToEnglish(m.memberName).toLowerCase();
          if (qLower && enName.includes(qLower)) return true;
          const joined = normalizeAmharicSearchText(
            [
              m.memberName,
              m.memberCode,
              m.phone,
              m.chapel,
              m.partnerRemarks,
              m.isIncluded ? 'ተካቷል የተካተተ included' : 'አልተካተተም ያልተካተተ excluded'
            ]
              .filter(Boolean)
              .join(' ')
          );
          return joined.includes(q);
        });

        const tieBreaker = lockedChapel ? compareByFamilyOrder : compareByAmharicName;
        const sorted =
          sortMode === 'name'
            ? filtered
            : [...filtered].sort((a, b) => {
                const ai = a.isIncluded ? 1 : 0;
                const bi = b.isIncluded ? 1 : 0;
                if (ai !== bi) {
                  return sortMode === 'included_first' ? bi - ai : ai - bi;
                }
                return tieBreaker(a, b);
              });

        return { group: g, rows: sorted };
      });
  }, [summary.groups, activeChapelFilter, statusFilter, genderFilter, searchQuery, sortMode, lockedChapel]);

  const overrideRowsByChapel = useMemo(() => {
    const map: Record<string, NonIncludedMemberRow[]> = {};
    filteredGroups.forEach(({ group, rows }) => {
      map[group.chapel] = rows;
    });
    return map;
  }, [filteredGroups]);

  const totalFilteredCount = useMemo(
    () => filteredGroups.reduce((s, item) => s + item.rows.length, 0),
    [filteredGroups]
  );

  const isSingleChapelView = Boolean(lockedChapel) || activeChapelFilter !== 'all';
  const singleItem = isSingleChapelView ? filteredGroups[0] : undefined;
  const totalPages = useMemo(() => {
    if (!singleItem || pageSize === 'all' || singleItem.rows.length === 0) return 1;
    return Math.max(1, Math.ceil(singleItem.rows.length / pageSize));
  }, [singleItem, pageSize]);
  const safePage = Math.min(currentPage, totalPages);

  const toggleCollapse = (ch: string) => {
    setCollapsedChapels((prev) => ({ ...prev, [ch]: !prev[ch] }));
  };

  const toggleExpandAllRows = (ch: string) => {
    setExpandedChapels((prev) => ({ ...prev, [ch]: !prev[ch] }));
  };

  const exportGroups = useMemo(
    () =>
      filteredGroups
        .filter((item) => item.rows.length > 0 || activeChapelFilter !== 'all')
        .map((item) => item.group),
    [filteredGroups, activeChapelFilter]
  );

  const activeScopeChapel = lockedChapel || (activeChapelFilter !== 'all' ? activeChapelFilter : null);
  const statusFileTag =
    statusFilter === 'all'
      ? 'የተካተቱና_ያልተካተቱ'
      : statusFilter === 'included'
        ? 'የተካተቱ'
        : 'ያልተካተቱ';

  return (
    <div className="space-y-4">
      {/* Header Controls & Filters */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-blue-950 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#1e3a8a] shrink-0" />
              <span>
                {activeScopeChapel
                  ? t(
                      `በ${currentYear} ቅጽ ${statusPhraseAm} ${ageLabelAm} አባላት — ${chapelLabel(activeScopeChapel)}`,
                      `${statusPhraseEn} (${ageLabelEn}) — ${chapelLabel(activeScopeChapel)}`
                    )
                  : t(
                      `በ${currentYear} የወንጌል ማሕበርተኛ ቅጽ ${statusPhraseAm} ${ageLabelAm} አባላት (በየቻፕሉ)`,
                      `${statusPhraseEn} (${ageLabelEn}) — By Chapel`
                    )}
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              {t(
                'በተመሳሳይ የአማርኛ ፊደላት (ሐ/ሀ፣ ሠ/ሰ፣ ዐ/አ፣ ፀ/ጸ) ተመሳስሎ ከ2019 ዓ/ም የወንጌል ማሕበርተኛ መመዝገቢያ ቅጽ ጋር የተካተቱትንና ያልተካተቱትን አንድ ላይ ያሳያል።',
                'Matched using Amharic homophones to show both included and not-yet-included members together by chapel.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                exportNonIncludedOver20ToExcel({
                  year: currentYear,
                  groups: exportGroups,
                  chapel: activeScopeChapel,
                  inclusiveAge,
                  statusFilter,
                  overrideRowsByChapel,
                  nameScriptMode
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
              title={
                exportGroups.length > 1
                  ? t('ማጠቃለያ እና 10 የተለያዩ የቻፕል ገጾች ያለው Excel አውርድ', 'Export Excel with Summary + 1 sheet per chapel')
                  : t('በExcel አውርድ', 'Export Excel')
              }
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>
                {exportGroups.length > 1
                  ? t(`Excel (ማጠቃለያ + ${exportGroups.length} ቻፕል)`, `Excel (${exportGroups.length} sheets)`)
                  : 'Excel'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportNonIncludedOver20ToWord({
                  year: currentYear,
                  groups: exportGroups,
                  chapel: activeScopeChapel,
                  inclusiveAge,
                  statusFilter,
                  overrideRowsByChapel,
                  nameScriptMode
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-800 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{t('Word (በየቻፕሉ)', 'Word')}</span>
            </button>
            <ExportPhotoButton
              targetRef={exportRef}
              fileName={`ከ20_በላይ_${statusFileTag}_${activeScopeChapel || 'ሁሉም_ቻፕሎች'}_${currentYear}`}
              labelAm="በፎቶ"
            />
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-extrabold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t('አትም / PDF', 'Print / PDF')}</span>
            </button>
          </div>
        </div>

        {/* KPIs + Filters */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
            <span className="px-3 py-1 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 tabular-nums">
              {t('ጠቅላላ:', 'Total:')} {summary.totalEligible}
            </span>
            <span className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 tabular-nums">
              {t('የተካተቱ:', 'Included:')} {summary.totalIncluded} ({t('ወ:', 'M:')} {summary.totalMaleIncluded}፣ {t('ሴ:', 'F:')} {summary.totalFemaleIncluded})
            </span>
            <span className="px-3 py-1 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 tabular-nums">
              {t('ያልተካተቱ:', 'Not Included:')} {summary.totalExcluded} ({t('ወ:', 'M:')} {summary.totalMaleExcluded}፣ {t('ሴ:', 'F:')} {summary.totalFemaleExcluded})
            </span>
            {summary.totalMissingAge > 0 && (
              <span
                className="px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 tabular-nums"
                title={t('ዕድሜያቸው ያልተመዘገበ አባላት', 'Members without a recorded age')}
              >
                {t('ዕድሜ የሌላቸው:', 'No Age:')} {summary.totalMissingAge}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status Filter: All Combined / Excluded / Included */}
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-extrabold">
              <button
                type="button"
                onClick={() => {
                  onChangeStatusFilter('all');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  statusFilter === 'all' ? 'bg-[#1e3a8a] text-white shadow-xs' : 'text-slate-600'
                }`}
              >
                {t(`ሁሉም (${summary.totalEligible})`, `All (${summary.totalEligible})`)}
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeStatusFilter('excluded');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  statusFilter === 'excluded' ? 'bg-rose-700 text-white shadow-xs' : 'text-slate-600'
                }`}
              >
                {t(`ያልተካተቱ (${summary.totalExcluded})`, `Excluded (${summary.totalExcluded})`)}
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeStatusFilter('included');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  statusFilter === 'included' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600'
                }`}
              >
                {t(`የተካተቱ (${summary.totalIncluded})`, `Included (${summary.totalIncluded})`)}
              </button>
            </div>

            {/* Age Cutoff Toggle */}
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-extrabold">
              <button
                type="button"
                onClick={() => {
                  onToggleInclusiveAge(false);
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  !inclusiveAge ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('ከ20 በላይ (>20)', '>20')}
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleInclusiveAge(true);
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  inclusiveAge ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('20 እና በላይ (≥20)', '≥20')}
              </button>
            </div>

            {/* Gender Filter */}
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-extrabold">
              {(['all', 'ወ', 'ሴ'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    setGenderFilter(g);
                    setCurrentPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    genderFilter === g ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {g === 'all' ? t('ሁሉም', 'All') : g}
                </button>
              ))}
            </div>

            {/* Sort order when viewing combined */}
            {statusFilter === 'all' && (
              <select
                value={sortMode}
                onChange={(e) => {
                  setSortMode(e.target.value as SortMode);
                  setCurrentPage(1);
                }}
                className="px-2 py-1.5 text-[11px] font-extrabold border border-slate-200 rounded-xl bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="name">
                  {lockedChapel
                    ? t('ቅደም ተከተል: በቤተሰብ', 'Sort: Family Order')
                    : t('ቅደም ተከተል: በስም (ሀ-ፐ)', 'Sort: Name (A-Z)')}
                </option>
                <option value="included_first">{t('ቅደም ተከተል: የተካተቱ በፊት', 'Sort: Included first')}</option>
                <option value="excluded_first">{t('ቅደም ተከተል: ያልተካተቱ በፊት', 'Sort: Excluded first')}</option>
              </select>
            )}

            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder={t('ስም፣ ኮድ፣ ስልክ ፈልግ...', 'Search name, code, phone...')}
                className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 w-44 sm:w-52"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Clickable Per-Chapel Summary Grid (Unified view only) */}
        {!lockedChapel && (
          <div className="pt-2 border-t border-slate-100">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedChapel('all');
                  setCurrentPage(1);
                }}
                className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                  selectedChapel === 'all'
                    ? 'bg-blue-900 text-white border-blue-900 shadow-xs'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                }`}
              >
                <div className={`text-[11px] font-bold truncate ${selectedChapel === 'all' ? 'text-blue-100' : 'text-slate-500'}`}>
                  {t('ሁሉም ቻፕሎች', 'All Chapels')}
                </div>
                <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
                  {statusFilter === 'all'
                    ? summary.totalEligible
                    : statusFilter === 'included'
                      ? summary.totalIncluded
                      : summary.totalExcluded}
                </div>
                <div className={`text-[10px] font-semibold tabular-nums ${selectedChapel === 'all' ? 'text-blue-200' : 'text-slate-500'}`}>
                  {t('ተካት:', 'Inc:')} {summary.totalIncluded} · {t('ቀሪ:', 'Exc:')} {summary.totalExcluded}
                </div>
              </button>

              {summary.groups.map((g) => {
                const active = selectedChapel === g.chapel;
                const pct = g.totalAgeEligible > 0 ? Math.round((g.includedCount / g.totalAgeEligible) * 100) : 0;
                const primaryCount =
                  statusFilter === 'all'
                    ? g.totalAgeEligible
                    : statusFilter === 'included'
                      ? g.includedCount
                      : g.excludedCount;
                return (
                  <button
                    key={g.chapel}
                    type="button"
                    onClick={() => {
                      setSelectedChapel(g.chapel);
                      setCurrentPage(1);
                    }}
                    className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1e3a8a] text-white border-[#1e3a8a] shadow-xs'
                        : 'bg-white hover:bg-blue-50/60 border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className={`text-[11px] font-bold truncate ${active ? 'text-blue-100' : 'text-slate-600'}`}>
                      {chapelLabel(g.chapel)}
                    </div>
                    <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
                      {primaryCount}
                    </div>
                    <div className={`text-[10px] font-semibold tabular-nums ${active ? 'text-blue-200' : 'text-slate-500'}`}>
                      {t('ተካት:', 'Inc:')} {g.includedCount} · {t('ቀሪ:', 'Exc:')} {g.excludedCount} ({pct}%)
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Printable Per-Chapel Tables */}
      <div ref={exportRef} className="space-y-4">
        {totalFilteredCount === 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm font-bold text-slate-500">
            {t('ከማጣሪያዎ ጋር የሚዛመድ አባል አልተገኘም።', 'No members found matching your filter.')}
          </div>
        )}

        {filteredGroups.map(({ group: g, rows }) => {
          if (rows.length === 0 && !isSingleChapelView) return null;
          const isCollapsed = !isSingleChapelView && Boolean(collapsedChapels[g.chapel]);
          const isExpandedAll = Boolean(expandedChapels[g.chapel]);

          let displayedMembers = rows;
          let rowOffset = 0;
          if (isSingleChapelView) {
            if (pageSize !== 'all') {
              rowOffset = (safePage - 1) * pageSize;
              displayedMembers = rows.slice(rowOffset, rowOffset + pageSize);
            }
          } else if (!isExpandedAll && rows.length > DEFAULT_EXPANDED_PREVIEW_ROWS) {
            displayedMembers = rows.slice(0, DEFAULT_EXPANDED_PREVIEW_ROWS);
          }

          return (
            <section
              key={`over20_${statusFilter}_${g.chapel}`}
              className="bg-white border border-slate-300 rounded-2xl p-4 sm:p-5 shadow-xs print:border-0 print:shadow-none print:p-0 print:break-before-page"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b-[2.5px] border-[#1e3a8a]">
                <button
                  type="button"
                  onClick={() => !isSingleChapelView && toggleCollapse(g.chapel)}
                  className={`flex items-center gap-2 text-left ${isSingleChapelView ? 'cursor-default' : 'cursor-pointer'}`}
                >
                  {!isSingleChapelView &&
                    (isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-[#1e3a8a] shrink-0 print:hidden" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#1e3a8a] shrink-0 print:hidden" />
                    ))}
                  <div>
                    <h4 className="text-sm sm:text-base font-black text-[#1e3a8a]">
                      {chapelLabel(g.chapel)} — {t(`${statusPhraseAm} ${ageLabelAm}`, `${statusPhraseEn} (${ageLabelEn})`)}
                    </h4>
                    <p className="text-[11px] font-bold text-slate-600 tabular-nums">
                      {t('ጠቅላላ:', 'Total:')} {g.totalAgeEligible} ·{' '}
                      <span className="text-emerald-800">{t('የተካተቱ:', 'Included:')} {g.includedCount}</span> ·{' '}
                      <span className="text-rose-700">{t('ያልተካተቱ:', 'Not Included:')} {g.excludedCount}</span> ·{' '}
                      {t('እየታየ:', 'Shown:')} {rows.length} ·{' '}
                      <span className="text-blue-900">
                        {lockedChapel
                          ? t('በቤተሰብ ቅደም ተከተል', 'Family order')
                          : t('በፊደል ቅደም ተከተል (ሀ-ፐ)', 'Alphabetical')}
                      </span>
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 print:hidden">
                  <button
                    type="button"
                    onClick={() =>
                      exportNonIncludedOver20ToExcel({
                        year: currentYear,
                        groups: [g],
                        chapel: g.chapel,
                        inclusiveAge,
                        statusFilter,
                        overrideRowsByChapel: { [g.chapel]: rows },
                        nameScriptMode
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-[11px] font-extrabold cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportNonIncludedOver20ToWord({
                        year: currentYear,
                        groups: [g],
                        chapel: g.chapel,
                        inclusiveAge,
                        statusFilter,
                        overrideRowsByChapel: { [g.chapel]: rows },
                        nameScriptMode
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 text-[11px] font-extrabold cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    <span>Word</span>
                  </button>
                </div>
              </div>

              {!isCollapsed && (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#1e3a8a] text-white font-extrabold">
                          <th className="border border-[#1e3a8a] py-2 px-2 text-center w-11">ተ.ቁ</th>
                          <th className="border border-[#1e3a8a] py-2 px-2 text-left w-36">መለያ ኮድ</th>
                          <th className="border border-[#1e3a8a] py-2 px-3 text-left min-w-[170px]">ስም</th>
                          <th className="border border-[#1e3a8a] py-2 px-2 text-center w-11">ፆታ</th>
                          <th className="border border-[#1e3a8a] py-2 px-2 text-center w-12">ዕድሜ</th>
                          <th className="border border-[#1e3a8a] py-2 px-2 text-left w-28">ቻፕል</th>
                          <th className="border border-[#1e3a8a] py-2 px-2 text-left w-28">ስልክ ቁጥር</th>
                          {showStatusCols && (
                            <>
                              <th className="border border-[#1e3a8a] py-2 px-2 text-center w-24">ሁኔታ</th>
                              <th className="border border-[#1e3a8a] py-2 px-2 text-right w-20">ቃል የተገባ</th>
                              <th className="border border-[#1e3a8a] py-2 px-2 text-center w-20">አዲስ/ነባር</th>
                              <th className="border border-[#1e3a8a] py-2 px-2 text-left min-w-[110px]">ምርመራ</th>
                            </>
                          )}
                          <th className="border border-[#1e3a8a] py-2 px-2 text-center w-32 print:hidden">ተግባር</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedMembers.map((m, i) => (
                          <tr
                            key={`over20_row_${m.memberId}`}
                            className={`border-b border-slate-200 ${
                              showStatusCols && m.isIncluded
                                ? 'bg-emerald-50/45 hover:bg-emerald-50/80'
                                : 'hover:bg-blue-50/40'
                            }`}
                          >
                            <td className="border border-slate-300 py-1.5 px-2 text-center font-bold text-slate-600 tabular-nums">
                              {rowOffset + i + 1}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2 text-[11px] font-semibold text-slate-600 tabular-nums">
                              {m.memberCode || '—'}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-3 font-extrabold text-slate-900">
                              {personName(m.memberName)}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2 text-center font-bold text-slate-700">
                              {m.gender || '—'}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2 text-center font-extrabold text-blue-950 tabular-nums">
                              {m.age}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2 font-semibold text-slate-700">
                              {chapelLabel(m.chapel)}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2 font-semibold text-slate-700 tabular-nums">
                              {m.phone || '—'}
                            </td>
                            {showStatusCols && (
                              <>
                                <td className="border border-slate-300 py-1 px-2 text-center">
                                  {m.isIncluded ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[10px] font-extrabold whitespace-nowrap">
                                      ተካቷል
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-900 text-[10px] font-extrabold whitespace-nowrap">
                                      አልተካተተም
                                    </span>
                                  )}
                                </td>
                                <td className="border border-slate-300 py-1.5 px-2 text-right font-bold text-blue-950 tabular-nums">
                                  {m.isIncluded && m.pledgedAmount !== undefined && m.pledgedAmount !== ''
                                    ? m.pledgedAmount
                                    : '—'}
                                </td>
                                <td className="border border-slate-300 py-1.5 px-2 text-center font-bold text-slate-700">
                                  {m.isIncluded
                                    ? m.memberType === 'new'
                                      ? 'አዲስ'
                                      : m.memberType === 'existing'
                                        ? 'ነባር'
                                        : '—'
                                    : '—'}
                                </td>
                                <td className="border border-slate-300 py-1.5 px-2 font-semibold text-slate-700">
                                  {m.isIncluded ? m.partnerRemarks || '—' : '—'}
                                </td>
                              </>
                            )}
                            <td className="border border-slate-300 py-1 px-2 text-center print:hidden">
                              {m.isIncluded ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-800 whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>{t('በቅጹ አለ', 'Enrolled')}</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onAddMemberToPartnerForm(m)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold cursor-pointer transition-colors"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  <span>{t('ወደ ቅጹ ጨምር', 'Add')}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination (Single Chapel) or Expand All (All Chapels) */}
                  {isSingleChapelView && rows.length > 30 && (
                    <div className="mt-3 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs print:hidden">
                      <span className="text-slate-500 font-semibold tabular-nums">
                        {rowOffset + 1}–{Math.min(rowOffset + displayedMembers.length, rows.length)} / {rows.length}
                      </span>
                      <div className="inline-flex items-center gap-2">
                        <select
                          value={String(pageSize)}
                          onChange={(e) => {
                            setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value));
                            setCurrentPage(1);
                          }}
                          className="px-2 py-1 border border-slate-200 rounded-lg bg-white text-slate-700 font-bold"
                        >
                          <option value="30">30 / ገጽ</option>
                          <option value="50">50 / ገጽ</option>
                          <option value="100">100 / ገጽ</option>
                          <option value="200">200 / ገጽ</option>
                          <option value="all">{t('ሁሉንም አሳይ', 'Show All')}</option>
                        </select>
                        {pageSize !== 'all' && totalPages > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={safePage <= 1}
                              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
                            >
                              ‹
                            </button>
                            <span className="font-extrabold text-slate-700 tabular-nums">
                              {safePage} / {totalPages}
                            </span>
                            <button
                              type="button"
                              disabled={safePage >= totalPages}
                              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-40 cursor-pointer"
                            >
                              ›
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {!isSingleChapelView && rows.length > DEFAULT_EXPANDED_PREVIEW_ROWS && (
                    <div className="mt-2.5 flex items-center justify-between text-xs print:hidden">
                      <span className="text-slate-500 font-semibold tabular-nums">
                        {displayedMembers.length} / {rows.length} {t('እየታየ ነው', 'shown')}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleExpandAllRows(g.chapel)}
                        className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold cursor-pointer"
                      >
                        {isExpandedAll
                          ? t('አሳጥር', 'Show Less')
                          : t(`ሁሉንም አሳይ (${rows.length})`, `Show All (${rows.length})`)}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
