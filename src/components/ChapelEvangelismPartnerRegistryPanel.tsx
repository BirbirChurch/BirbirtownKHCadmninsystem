import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getAdaptivePageSize } from '../utils/devicePerformance';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
  X
} from 'lucide-react';
import {
  ChapelEvangelismPartnerRecord,
  ChurchMember,
  DepartmentMemberRecord,
  EvangelismPaymentPledgeRecord
} from '../types';
import { useLanguage } from '../context/LanguageContext';
import {
  mapToOfficialChapel,
  normalizeAmharicSearchText
} from '../utils/amharicSearchAndChapel';
import { generateUniqueId } from '../utils/idGenerator';
import {
  REMARK_PAYING,
  REMARK_PLEDGED_ONLY,
  NonIncludedMemberRow,
  OverAgeStatusFilter,
  buildPartnerFormTitle,
  compareByAmharicName,
  compareByFamilyOrder,
  computeNonIncludedOverAgeByChapel,
  exportPartnerRegistryToExcel,
  exportPartnerRegistryToWord,
  syncPayingEvangelismToPartnerRecords
} from '../utils/chapelEvangelismPartnerExport';
import { NonIncludedOver20PartnersPanel } from './NonIncludedOver20PartnersPanel';
import { ExportPhotoButton } from './ExportPhotoButton';

interface ChapelEvangelismPartnerRegistryPanelProps {
  currentYear: string;
  lockedChapel?: string | null;
  chapelList: string[];
  churchMembers: ChurchMember[];
  evangPaymentRecords?: EvangelismPaymentPledgeRecord[];
  evangMembers?: DepartmentMemberRecord[];
  records: ChapelEvangelismPartnerRecord[];
  onSaveRecords: (next: ChapelEvangelismPartnerRecord[]) => void;
}

interface IndexedMember {
  member: ChurchMember;
  normName: string;
  normFull: string;
  compactDigits: string;
  officialChapel: string;
}

const MIN_VISIBLE_ROWS = 20;

interface NameAutocompleteInputProps {
  value: string;
  placeholder?: string;
  className?: string;
  indexedMembers: IndexedMember[];
  preferredChapel?: string | null;
  onChangeText: (val: string) => void;
  onCommitText: (val: string) => void;
  onSelectMember: (m: ChurchMember) => void;
}

const NameAutocompleteInput: React.FC<NameAutocompleteInputProps> = memo(
  ({
    value,
    placeholder,
    className,
    indexedMembers,
    preferredChapel,
    onChangeText,
    onCommitText,
    onSelectMember
  }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const { personName } = useLanguage();
    const [open, setOpen] = useState(false);
    const [hiIdx, setHiIdx] = useState(0);
    const [dropdownRect, setDropdownRect] = useState<{
      top: number;
      left: number;
      width: number;
    } | null>(null);

    const updatePosition = useCallback(() => {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setDropdownRect({
        top: r.bottom + 2,
        left: Math.min(r.left, Math.max(8, window.innerWidth - 340)),
        width: Math.max(r.width, 290)
      });
    }, []);

    useEffect(() => {
      if (!open) return;
      updatePosition();
      const onScrollOrResize = () => updatePosition();
      window.addEventListener('scroll', onScrollOrResize, true);
      window.addEventListener('resize', onScrollOrResize);
      return () => {
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
      };
    }, [open, updatePosition]);

    const suggestions = useMemo(() => {
      if (!open) return [];
      const rawQ = value.trim();
      const normQ = normalizeAmharicSearchText(rawQ);
      const digitsQ = rawQ.replace(/[\s\-().+]/g, '');

      const matched: IndexedMember[] = [];
      for (let i = 0; i < indexedMembers.length; i++) {
        const entry = indexedMembers[i];
        if (!normQ) {
          if (!preferredChapel || entry.officialChapel === preferredChapel) {
            matched.push(entry);
            if (matched.length >= 25) break;
          }
          continue;
        }
        const hit =
          entry.normFull.includes(normQ) ||
          (digitsQ.length >= 3 && entry.compactDigits.includes(digitsQ));
        if (hit) {
          matched.push(entry);
          if (matched.length >= 60) break;
        }
      }

      if (normQ) {
        matched.sort((a, b) => {
          const aPref = preferredChapel && a.officialChapel === preferredChapel ? 0 : 1;
          const bPref = preferredChapel && b.officialChapel === preferredChapel ? 0 : 1;
          if (aPref !== bPref) return aPref - bPref;
          const aExact = a.normName === normQ ? 0 : a.normName.startsWith(normQ) ? 1 : 2;
          const bExact = b.normName === normQ ? 0 : b.normName.startsWith(normQ) ? 1 : 2;
          if (aExact !== bExact) return aExact - bExact;
          return a.member.name.localeCompare(b.member.name, 'am');
        });
      }

      return matched.slice(0, 25).map((e) => e.member);
    }, [open, value, indexedMembers, preferredChapel]);

    const isDropdownVisible = open && suggestions.length > 0 && dropdownRect !== null;

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (!isDropdownVisible) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHiIdx((p) => (p + 1) % suggestions.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHiIdx((p) => (p - 1 + suggestions.length) % suggestions.length);
      } else if (e.key === 'Enter') {
        const picked = suggestions[hiIdx];
        if (picked) {
          e.preventDefault();
          setOpen(false);
          onSelectMember(picked);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };

    return (
      <>
        <input
          ref={inputRef}
          type="text"
          value={value}
          data-arrow-nav={isDropdownVisible ? 'off' : undefined}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setHiIdx(0);
            updatePosition();
          }}
          onChange={(e) => {
            onChangeText(e.target.value);
            setOpen(true);
            setHiIdx(0);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 120);
            onCommitText(value);
          }}
          onKeyDown={handleKeyDown}
          className={className}
          autoComplete="off"
        />
        {isDropdownVisible &&
          createPortal(
            <div
              style={{
                position: 'fixed',
                top: dropdownRect.top,
                left: dropdownRect.left,
                width: Math.min(dropdownRect.width, window.innerWidth - 16),
                zIndex: 9999
              }}
              className="bg-white border border-blue-300 rounded-xl shadow-2xl max-h-64 overflow-y-auto py-1 text-xs"
            >
              <div className="px-2.5 py-1 text-[10px] font-extrabold text-blue-800 bg-blue-50 border-b border-blue-100 sticky top-0">
                ከቤተክርስቲያን መረጃ ቋት ይምረጡ ({suggestions.length}) — ↑↓ Enter
              </div>
              {suggestions.map((m, idx) => (
                <button
                  key={`partner_sug_${m.id}_${idx}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setOpen(false);
                    onSelectMember(m);
                  }}
                  onMouseEnter={() => setHiIdx(idx)}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    idx === hiIdx ? 'bg-blue-100/90 text-blue-950' : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-extrabold truncate">{personName(m.name)}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {m.chapel ? mapToOfficialChapel(m.chapel) : '—'}
                      {m.phone ? ` · ${m.phone}` : ''}
                    </div>
                  </div>
                  {m.memberCode && (
                    <span className="font-mono text-[10px] font-bold text-indigo-800 bg-indigo-50 px-1.5 py-0.5 rounded shrink-0">
                      {m.memberCode}
                    </span>
                  )}
                </button>
              ))}
            </div>,
            document.body
          )}
      </>
    );
  }
);

NameAutocompleteInput.displayName = 'NameAutocompleteInput';

interface SavedPartnerRowProps {
  index: number;
  record: ChapelEvangelismPartnerRecord;
  chapelList: string[];
  lockedChapel?: string | null;
  indexedMembers: IndexedMember[];
  confirmDelete: boolean;
  onUpdate: (next: ChapelEvangelismPartnerRecord) => void;
  onRequestDelete: (id: number | null) => void;
  onConfirmDelete: (id: number) => void;
}

const SavedPartnerRow: React.FC<SavedPartnerRowProps> = memo(
  ({
    index,
    record,
    chapelList,
    lockedChapel,
    indexedMembers,
    confirmDelete,
    onUpdate,
    onRequestDelete,
    onConfirmDelete
  }) => {
    const { personName, nameScriptMode } = useLanguage();
    const [nameDraft, setNameDraft] = useState(record.memberName);
    const [editingName, setEditingName] = useState(false);
    const [pledgeDraft, setPledgeDraft] = useState(String(record.pledgedAmount ?? ''));
    const [phoneDraft, setPhoneDraft] = useState(record.phone || '');
    const [remarksDraft, setRemarksDraft] = useState(record.remarks || '');

    useEffect(() => setNameDraft(record.memberName), [record.memberName]);
    useEffect(() => setPledgeDraft(String(record.pledgedAmount ?? '')), [record.pledgedAmount]);
    useEffect(() => setPhoneDraft(record.phone || ''), [record.phone]);
    useEffect(() => setRemarksDraft(record.remarks || ''), [record.remarks]);

    const commitField = (patch: Partial<ChapelEvangelismPartnerRecord>) => {
      onUpdate({ ...record, ...patch, updatedAt: new Date().toISOString() });
    };

    const handlePickMember = (m: ChurchMember) => {
      const pickedChapel = lockedChapel || (m.chapel ? mapToOfficialChapel(m.chapel) : record.chapel);
      setNameDraft(m.name);
      if (m.phone) setPhoneDraft(m.phone);
      onUpdate({
        ...record,
        linkedMemberId: m.id,
        memberCode: m.memberCode,
        memberName: m.name,
        chapel: pickedChapel,
        phone: m.phone || record.phone || '',
        memberType: record.memberType || 'existing',
        updatedAt: new Date().toISOString()
      });
    };

    return (
      <tr className="hover:bg-blue-50/30 transition-colors">
        <td className="border border-slate-300 px-2 py-1 text-center font-bold text-slate-600 tabular-nums w-11">
          {index + 1}
        </td>
        <td className="border border-slate-300 p-0 min-w-[190px]">
          <div className="flex items-center">
            {editingName || nameScriptMode === 'am' ? (
              <NameAutocompleteInput
                value={nameDraft}
                indexedMembers={indexedMembers}
                preferredChapel={lockedChapel || record.chapel || null}
                placeholder="ስም ይጻፉ..."
                onChangeText={setNameDraft}
                onCommitText={(val) => {
                  setEditingName(false);
                  if (val.trim() !== record.memberName) {
                    commitField({ memberName: val.trim() });
                  }
                }}
                onSelectMember={(m) => {
                  setEditingName(false);
                  handlePickMember(m);
                }}
                className="w-full px-2 py-1.5 text-xs font-bold text-slate-900 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingName(true)}
                className="w-full text-left px-2 py-1.5 text-xs font-bold text-slate-900 hover:bg-blue-50/50 truncate cursor-text"
                title={record.memberName}
              >
                {personName(record.memberName) || '—'}
              </button>
            )}
            {record.linkedMemberId !== undefined && (
              <span
                className="pr-1.5 text-emerald-700 shrink-0 print:hidden"
                title={record.memberCode || 'ከመረጃ ቋት ተገናኝቷል'}
              >
                <UserCheck className="w-3.5 h-3.5" />
              </span>
            )}
          </div>
        </td>
        <td className="border border-slate-300 p-0 w-28">
          <input
            type="number"
            min="0"
            step="any"
            value={pledgeDraft}
            placeholder="0"
            onChange={(e) => setPledgeDraft(e.target.value)}
            onBlur={() => {
              if (pledgeDraft !== String(record.pledgedAmount ?? '')) {
                commitField({ pledgedAmount: pledgeDraft === '' ? '' : Number(pledgeDraft) || pledgeDraft });
              }
            }}
            className="w-full px-2 py-1.5 text-xs text-right font-bold text-blue-950 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 tabular-nums"
          />
        </td>
        <td className="border border-slate-300 p-0 w-32">
          {lockedChapel ? (
            <div className="px-2 py-1.5 text-xs font-semibold text-slate-700 truncate">
              {lockedChapel}
            </div>
          ) : (
            <select
              value={record.chapel || ''}
              onChange={(e) => commitField({ chapel: e.target.value })}
              className="w-full px-1.5 py-1.5 text-xs font-semibold text-slate-800 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600"
            >
              <option value="">ቻፕል...</option>
              {chapelList.map((ch) => (
                <option key={`opt_${record.id}_${ch}`} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
          )}
        </td>
        <td className="border border-slate-300 p-0 w-32">
          <input
            type="tel"
            value={phoneDraft}
            placeholder="09..."
            onChange={(e) => setPhoneDraft(e.target.value)}
            onBlur={() => {
              if (phoneDraft.trim() !== (record.phone || '')) {
                commitField({ phone: phoneDraft.trim() });
              }
            }}
            className="w-full px-2 py-1.5 text-xs text-slate-800 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 tabular-nums"
          />
        </td>
        <td className="border border-slate-300 p-0 w-24">
          <select
            value={record.memberType || ''}
            onChange={(e) =>
              commitField({
                memberType: e.target.value as ChapelEvangelismPartnerRecord['memberType']
              })
            }
            className={`w-full px-1.5 py-1.5 text-xs font-extrabold text-center bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 ${
              record.memberType === 'new'
                ? 'text-emerald-800 bg-emerald-50/60'
                : record.memberType === 'existing'
                  ? 'text-blue-900 bg-blue-50/50'
                  : 'text-slate-400'
            }`}
          >
            <option value="">—</option>
            <option value="new">አዲስ</option>
            <option value="existing">ነባር</option>
          </select>
        </td>
        <td className="border border-slate-300 p-0 min-w-[140px]">
          <div className="flex items-center">
            <input
              type="text"
              list="partner-remarks-options"
              value={remarksDraft}
              placeholder={`${REMARK_PAYING} / ${REMARK_PLEDGED_ONLY}`}
              onChange={(e) => setRemarksDraft(e.target.value)}
              onBlur={() => {
                if (remarksDraft.trim() !== (record.remarks || '')) {
                  commitField({ remarks: remarksDraft.trim() });
                }
              }}
              className={`w-full px-2 py-1.5 text-xs focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 ${
                remarksDraft.trim() === REMARK_PAYING
                  ? 'text-emerald-800 bg-emerald-50/60 font-bold'
                  : remarksDraft.trim() === REMARK_PLEDGED_ONLY
                    ? 'text-amber-900 bg-amber-50/60 font-bold'
                    : 'text-slate-700 bg-transparent'
              }`}
            />
            <div className="pr-1 shrink-0 print:hidden">
              {confirmDelete ? (
                <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded px-1 py-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => onConfirmDelete(record.id)}
                    className="font-extrabold text-rose-700 cursor-pointer"
                  >
                    አጥፋ
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDelete(null)}
                    className="font-bold text-slate-500 cursor-pointer"
                  >
                    ተው
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onRequestDelete(record.id)}
                  className="p-1 text-slate-300 hover:text-rose-600 cursor-pointer"
                  title="ረድፉን ሰርዝ"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </td>
      </tr>
    );
  }
);

SavedPartnerRow.displayName = 'SavedPartnerRow';

interface BlankPartnerRowProps {
  displayNumber: number;
  chapelList: string[];
  lockedChapel?: string | null;
  indexedMembers: IndexedMember[];
  onCreateRecord: (draft: Omit<ChapelEvangelismPartnerRecord, 'id'>) => void;
  currentYear: string;
}

const BlankPartnerRow: React.FC<BlankPartnerRowProps> = memo(
  ({ displayNumber, chapelList, lockedChapel, indexedMembers, onCreateRecord, currentYear }) => {
    const [name, setName] = useState('');
    const [pledge, setPledge] = useState('');
    const [chapel, setChapel] = useState(lockedChapel || '');
    const [phone, setPhone] = useState('');
    const [memberType, setMemberType] = useState<'new' | 'existing' | ''>('');
    const [remarks, setRemarks] = useState('');

    useEffect(() => {
      if (lockedChapel) setChapel(lockedChapel);
    }, [lockedChapel]);

    const reset = () => {
      setName('');
      setPledge('');
      setChapel(lockedChapel || '');
      setPhone('');
      setMemberType('');
      setRemarks('');
    };

    const handlePickMember = (m: ChurchMember) => {
      const pickedChapel = lockedChapel || (m.chapel ? mapToOfficialChapel(m.chapel) : '');
      onCreateRecord({
        year: currentYear,
        linkedMemberId: m.id,
        memberCode: m.memberCode,
        memberName: m.name,
        pledgedAmount: pledge === '' ? '' : Number(pledge) || pledge,
        chapel: pickedChapel,
        phone: m.phone || phone.trim(),
        memberType: memberType || 'existing',
        remarks: remarks.trim(),
        updatedAt: new Date().toISOString()
      });
      reset();
    };

    const tryCommitManual = (overrideName?: string) => {
      const cleanName = (overrideName ?? name).trim();
      if (!cleanName) return;
      onCreateRecord({
        year: currentYear,
        memberName: cleanName,
        pledgedAmount: pledge === '' ? '' : Number(pledge) || pledge,
        chapel: lockedChapel || chapel,
        phone: phone.trim(),
        memberType: memberType || 'new',
        remarks: remarks.trim(),
        updatedAt: new Date().toISOString()
      });
      reset();
    };

    return (
      <tr className="hover:bg-amber-50/30 transition-colors">
        <td className="border border-slate-300 px-2 py-1 text-center text-slate-400 tabular-nums w-11">
          {displayNumber}
        </td>
        <td className="border border-slate-300 p-0 min-w-[190px]">
          <NameAutocompleteInput
            value={name}
            indexedMembers={indexedMembers}
            preferredChapel={lockedChapel || chapel || null}
            placeholder="ስም ይጻፉ ወይም ከቋት ይምረጡ..."
            onChangeText={setName}
            onCommitText={(val) => tryCommitManual(val)}
            onSelectMember={handlePickMember}
            className="w-full px-2 py-1.5 text-xs font-medium text-slate-800 placeholder:text-slate-300 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600"
          />
        </td>
        <td className="border border-slate-300 p-0 w-28">
          <input
            type="number"
            min="0"
            step="any"
            value={pledge}
            onChange={(e) => setPledge(e.target.value)}
            className="w-full px-2 py-1.5 text-xs text-right bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 tabular-nums"
          />
        </td>
        <td className="border border-slate-300 p-0 w-32">
          {lockedChapel ? (
            <div className="px-2 py-1.5 text-xs text-slate-400 truncate">{lockedChapel}</div>
          ) : (
            <select
              value={chapel}
              onChange={(e) => setChapel(e.target.value)}
              className="w-full px-1.5 py-1.5 text-xs text-slate-500 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600"
            >
              <option value="">ቻፕል...</option>
              {chapelList.map((ch) => (
                <option key={`bopt_${displayNumber}_${ch}`} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
          )}
        </td>
        <td className="border border-slate-300 p-0 w-32">
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full px-2 py-1.5 text-xs bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 tabular-nums"
          />
        </td>
        <td className="border border-slate-300 p-0 w-24">
          <select
            value={memberType}
            onChange={(e) =>
              setMemberType(e.target.value as 'new' | 'existing' | '')
            }
            className="w-full px-1.5 py-1.5 text-xs text-center text-slate-500 bg-transparent focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600"
          >
            <option value="">—</option>
            <option value="new">አዲስ</option>
            <option value="existing">ነባር</option>
          </select>
        </td>
        <td className="border border-slate-300 p-0 min-w-[140px]">
          <input
            type="text"
            list="partner-remarks-options"
            value={remarks}
            placeholder={`${REMARK_PAYING} / ${REMARK_PLEDGED_ONLY}`}
            onChange={(e) => setRemarks(e.target.value)}
            className={`w-full px-2 py-1.5 text-xs placeholder:text-slate-300 focus:bg-blue-50/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-600 ${
              remarks.trim() === REMARK_PAYING
                ? 'text-emerald-800 bg-emerald-50/60 font-bold'
                : remarks.trim() === REMARK_PLEDGED_ONLY
                  ? 'text-amber-900 bg-amber-50/60 font-bold'
                  : 'text-slate-700 bg-transparent'
            }`}
          />
        </td>
      </tr>
    );
  }
);

BlankPartnerRow.displayName = 'BlankPartnerRow';

export const ChapelEvangelismPartnerRegistryPanel: React.FC<
  ChapelEvangelismPartnerRegistryPanelProps
> = ({
  currentYear,
  lockedChapel,
  chapelList,
  churchMembers,
  evangPaymentRecords = [],
  evangMembers = [],
  records,
  onSaveRecords
}) => {
  const { t, chapelLabel, nameScriptMode } = useLanguage();
  const exportRef = useRef<HTMLDivElement>(null);
  const dismissedKeysRef = useRef<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'new' | 'existing'>('all');
  const [chapelFilter, setChapelFilter] = useState<string>('all');
  const [remarkFilter, setRemarkFilter] = useState<'all' | 'paying' | 'pledged'>('all');
  const [extraBlankRows, setExtraBlankRows] = useState<number>(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<number | 'all'>(() => getAdaptivePageSize(100, 30, 50));
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'included' | 'non_included_over20'>('included');
  const [over20Filter, setOver20Filter] = useState<OverAgeStatusFilter>('all');
  const [inclusiveAge, setInclusiveAge] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3500);
  }, []);

  // Automatically merge paying / pledged Gospel Ministry members directly into this form
  const autoSyncResult = useMemo(
    () =>
      syncPayingEvangelismToPartnerRecords({
        year: currentYear,
        records,
        evangPaymentRecords,
        churchMembers,
        evangMembers,
        skipNormKeys: dismissedKeysRef.current
      }),
    [currentYear, records, evangPaymentRecords, churchMembers, evangMembers]
  );

  const effectiveRecords = autoSyncResult.changed ? autoSyncResult.nextRecords : records;

  // Persist auto-synced paying/pledged rows cleanly in the background (non-blocking)
  useEffect(() => {
    if (!autoSyncResult.changed) return;
    const timer = window.setTimeout(() => {
      onSaveRecords(autoSyncResult.nextRecords);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [autoSyncResult, onSaveRecords]);

  const strictLockedChapel = useMemo(
    () => (lockedChapel ? mapToOfficialChapel(lockedChapel) : ''),
    [lockedChapel]
  );

  // Pre-index churchMembers once for instant autocomplete even with thousands of members;
  // when inside a specific chapel, strictly restrict suggestions to that chapel's own members.
  const indexedMembers = useMemo<IndexedMember[]>(() => {
    const out: IndexedMember[] = [];
    for (let i = 0; i < churchMembers.length; i++) {
      const m = churchMembers[i];
      const officialChapel = m.chapel ? mapToOfficialChapel(m.chapel) : '';
      if (strictLockedChapel && officialChapel !== strictLockedChapel) continue;
      const rawJoined = [m.name, m.memberCode, officialChapel, m.phone].filter(Boolean).join(' ');
      out.push({
        member: m,
        normName: normalizeAmharicSearchText(m.name),
        normFull: normalizeAmharicSearchText(rawJoined),
        compactDigits: rawJoined.replace(/[\s\-().+]/g, ''),
        officialChapel
      });
    }
    return out;
  }, [churchMembers, strictLockedChapel]);

  const scopedYearRecords = useMemo(() => {
    return effectiveRecords.filter((r) => {
      if (String(r.year || currentYear) !== String(currentYear)) return false;
      if (strictLockedChapel) {
        const recChapel = r.chapel ? mapToOfficialChapel(r.chapel) : '';
        return recChapel !== '' && recChapel === strictLockedChapel;
      }
      return true;
    });
  }, [effectiveRecords, currentYear, strictLockedChapel]);

  const memberCodeLookup = useMemo(() => {
    const byId = new Map<number, { memberCode?: string; familyCode?: string }>();
    const byNorm = new Map<string, { memberCode?: string; familyCode?: string }>();
    for (let i = 0; i < churchMembers.length; i++) {
      const m = churchMembers[i];
      const info = { memberCode: m.memberCode, familyCode: m.familyCode };
      if (!byId.has(m.id)) byId.set(m.id, info);
      const n = normalizeAmharicSearchText(m.name);
      if (n && !byNorm.has(n)) byNorm.set(n, info);
    }
    return { byId, byNorm };
  }, [churchMembers]);

  const filteredRecords = useMemo(() => {
    const q = normalizeAmharicSearchText(searchQuery);
    const officialChapelFilter =
      !strictLockedChapel && chapelFilter !== 'all' ? mapToOfficialChapel(chapelFilter) : '';
    const filtered = scopedYearRecords.filter((r) => {
      if (officialChapelFilter) {
        const recChapel = r.chapel ? mapToOfficialChapel(r.chapel) : '';
        if (recChapel !== officialChapelFilter) return false;
      }
      if (typeFilter !== 'all' && r.memberType !== typeFilter) return false;
      if (remarkFilter === 'paying' && String(r.remarks || '').trim() !== REMARK_PAYING) return false;
      if (remarkFilter === 'pledged' && String(r.remarks || '').trim() !== REMARK_PLEDGED_ONLY) return false;
      if (!q) return true;
      const joined = normalizeAmharicSearchText(
        [r.memberName, r.chapel, r.phone, r.memberCode, r.remarks].filter(Boolean).join(' ')
      );
      return joined.includes(q);
    });

    if (strictLockedChapel) {
      return [...filtered].sort((a, b) => {
        const infoA =
          (a.linkedMemberId !== undefined ? memberCodeLookup.byId.get(a.linkedMemberId) : undefined) ||
          memberCodeLookup.byNorm.get(normalizeAmharicSearchText(a.memberName));
        const infoB =
          (b.linkedMemberId !== undefined ? memberCodeLookup.byId.get(b.linkedMemberId) : undefined) ||
          memberCodeLookup.byNorm.get(normalizeAmharicSearchText(b.memberName));
        return compareByFamilyOrder(
          {
            memberCode: a.memberCode || infoA?.memberCode,
            familyCode: infoA?.familyCode,
            memberName: a.memberName
          },
          {
            memberCode: b.memberCode || infoB?.memberCode,
            familyCode: infoB?.familyCode,
            memberName: b.memberName
          }
        );
      });
    }

    return [...filtered].sort(compareByAmharicName);
  }, [scopedYearRecords, strictLockedChapel, chapelFilter, typeFilter, remarkFilter, searchQuery, memberCodeLookup]);

  const stats = useMemo(() => {
    let newCount = 0;
    let existingCount = 0;
    let totalPledge = 0;
    scopedYearRecords.forEach((r) => {
      if (r.memberType === 'new') newCount++;
      else if (r.memberType === 'existing') existingCount++;
      const p = Number(r.pledgedAmount);
      if (Number.isFinite(p) && p > 0) totalPledge += p;
    });
    return {
      total: scopedYearRecords.length,
      newCount,
      existingCount,
      totalPledge
    };
  }, [scopedYearRecords]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, typeFilter, chapelFilter, remarkFilter, pageSize, strictLockedChapel]);

  const totalPages = useMemo(() => {
    if (pageSize === 'all' || filteredRecords.length === 0) return 1;
    return Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  }, [filteredRecords.length, pageSize]);

  const safeCurrentPage = Math.min(currentPage, totalPages);

  const visibleRecords = useMemo(() => {
    if (pageSize === 'all') return { list: filteredRecords, startIndex: 0 };
    const start = (safeCurrentPage - 1) * pageSize;
    return {
      list: filteredRecords.slice(start, start + pageSize),
      startIndex: start
    };
  }, [filteredRecords, pageSize, safeCurrentPage]);

  const blankRowsCount = useMemo(() => {
    if (safeCurrentPage < totalPages) return 0;
    const minNeeded = Math.max(5, MIN_VISIBLE_ROWS - filteredRecords.length);
    return minNeeded + extraBlankRows;
  }, [filteredRecords.length, extraBlankRows, safeCurrentPage, totalPages]);

  const recordsRef = useRef(effectiveRecords);
  recordsRef.current = effectiveRecords;

  const handleCreateRecord = useCallback(
    (draft: Omit<ChapelEvangelismPartnerRecord, 'id'>) => {
      const norm = normalizeAmharicSearchText(draft.memberName);
      if (norm) dismissedKeysRef.current.delete(norm);
      const nextRec: ChapelEvangelismPartnerRecord = {
        ...draft,
        id: generateUniqueId()
      };
      onSaveRecords([...recordsRef.current, nextRec]);
      showToast(`✓ "${nextRec.memberName}" ተመዝግቧል።`);
    },
    [onSaveRecords, showToast]
  );

  const handleUpdateRecord = useCallback(
    (updated: ChapelEvangelismPartnerRecord) => {
      onSaveRecords(
        recordsRef.current.map((r) => (r.id === updated.id ? updated : r))
      );
    },
    [onSaveRecords]
  );

  const handleConfirmDelete = useCallback(
    (id: number) => {
      const target = recordsRef.current.find((r) => r.id === id);
      if (target) {
        const norm = normalizeAmharicSearchText(target.memberName);
        if (norm) dismissedKeysRef.current.add(norm);
      }
      onSaveRecords(recordsRef.current.filter((r) => r.id !== id));
      setConfirmDeleteId(null);
    },
    [onSaveRecords]
  );

  const handleManualSync = useCallback(() => {
    dismissedKeysRef.current.clear();
    const res = syncPayingEvangelismToPartnerRecords({
      year: currentYear,
      records: recordsRef.current,
      evangPaymentRecords,
      churchMembers,
      evangMembers
    });
    if (res.changed) {
      onSaveRecords(res.nextRecords);
      showToast(
        t(
          `✓ ቻፕላቸው የታወቀ ${res.addedCount} አዳዲስ ወደየቻፕላቸው ተልከዋል (${res.updatedCount} ተዘምነዋል)${res.pendingUnmatchedCount > 0 ? ` · ${res.pendingUnmatchedCount} ቋት ላይ እስኪገናኙ በመጠባበቅ ላይ ናቸው` : ''}።`,
          `Dispatched ${res.addedCount} new & updated ${res.updatedCount} known-chapel record(s)${res.pendingUnmatchedCount > 0 ? ` · ${res.pendingUnmatchedCount} pending match` : ''}.`
        )
      );
    } else {
      showToast(
        t(
          `✓ ሁሉም ቻፕላቸው የታወቀ አባላት ቀድሞውኑ ወደየቻፕላቸው ተልከዋል${res.pendingUnmatchedCount > 0 ? ` (${res.pendingUnmatchedCount} ቋት ላይ እስኪገናኙ በመጠባበቅ ላይ)` : ''}።`,
          `All known-chapel members are already synced${res.pendingUnmatchedCount > 0 ? ` (${res.pendingUnmatchedCount} pending match)` : ''}.`
        )
      );
    }
  }, [currentYear, evangPaymentRecords, churchMembers, evangMembers, onSaveRecords, showToast, t]);

  const nonIncludedSummary = useMemo(
    () =>
      computeNonIncludedOverAgeByChapel({
        year: currentYear,
        churchMembers,
        partnerRecords: effectiveRecords,
        chapelList,
        lockedChapel,
        ageCutoff: 20,
        inclusiveAge
      }),
    [currentYear, churchMembers, effectiveRecords, chapelList, lockedChapel, inclusiveAge]
  );

  const handleAddNonIncludedToForm = useCallback(
    (m: NonIncludedMemberRow) => {
      const norm = normalizeAmharicSearchText(m.memberName);
      if (norm) dismissedKeysRef.current.delete(norm);
      const nextRec: ChapelEvangelismPartnerRecord = {
        id: generateUniqueId(),
        year: String(currentYear),
        linkedMemberId: m.memberId,
        memberCode: m.memberCode,
        memberName: m.memberName,
        pledgedAmount: '',
        chapel: m.chapel,
        phone: m.phone || '',
        memberType: 'new',
        remarks: REMARK_PLEDGED_ONLY,
        updatedAt: new Date().toISOString()
      };
      onSaveRecords([...recordsRef.current, nextRec]);
      showToast(
        t(
          `✓ "${m.memberName}" ወደ ${chapelLabel(m.chapel)} የ2019 ቅጽ ተጨምሯል።`,
          `✓ Added "${m.memberName}" to ${chapelLabel(m.chapel)} 2019 form.`
        )
      );
    },
    [currentYear, onSaveRecords, showToast, t, chapelLabel]
  );

  const formTitle = buildPartnerFormTitle(
    currentYear,
    lockedChapel ? chapelLabel(lockedChapel) : null
  );

  return (
    <div className="space-y-4">
      {/* Mode Switcher: 2019 Form vs Combined Included+Excluded (>20) vs Not Included (>20) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-2 print:hidden">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('included')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              viewMode === 'included'
                ? 'bg-[#1e3a8a] text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {t(
              `በቅጹ የተካተቱ (${stats.total})`,
              `Included in Form (${stats.total})`
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setOver20Filter('all');
              setViewMode('non_included_over20');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              viewMode === 'non_included_over20' && over20Filter !== 'excluded'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-emerald-50 text-emerald-900 border border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            {t(
              `${inclusiveAge ? '20 ዓመትና በላይ' : 'ከ20 ዓመት በላይ'} የተካተቱና ያልተካተቱ (${nonIncludedSummary.totalEligible})`,
              `${inclusiveAge ? 'Age 20+' : 'Over 20'} Combined (${nonIncludedSummary.totalEligible})`
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setOver20Filter('excluded');
              setViewMode('non_included_over20');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
              viewMode === 'non_included_over20' && over20Filter === 'excluded'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'bg-rose-50 text-rose-900 border border-rose-200 hover:bg-rose-100'
            }`}
          >
            {t(
              `${inclusiveAge ? '20 ዓመትና በላይ' : 'ከ20 ዓመት በላይ'} ያልተካተቱ (${nonIncludedSummary.totalExcluded})`,
              `${inclusiveAge ? 'Age 20+' : 'Over 20'} Not Included (${nonIncludedSummary.totalExcluded})`
            )}
          </button>
        </div>
        {feedback && viewMode === 'non_included_over20' && (
          <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-extrabold flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
      </div>

      {viewMode === 'non_included_over20' ? (
        <NonIncludedOver20PartnersPanel
          currentYear={currentYear}
          lockedChapel={lockedChapel}
          summary={nonIncludedSummary}
          inclusiveAge={inclusiveAge}
          onToggleInclusiveAge={setInclusiveAge}
          onAddMemberToPartnerForm={handleAddNonIncludedToForm}
          statusFilter={over20Filter}
          onChangeStatusFilter={setOver20Filter}
        />
      ) : (
        <>
      {/* Controls & KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-blue-950 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-800 shrink-0" />
              <span>
                {lockedChapel
                  ? t('የወንጌል አገልግሎት ቋት — ማሕበርተኛ አባልነት መመዝገቢያ ቅጽ', 'Gospel Partner Membership Registry')
                  : buildPartnerFormTitle(currentYear, null)}
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              {lockedChapel
                ? t(
                    'በማንኛውም ባዶ «ስም» ሳጥን ላይ ሲጽፉ ከዚህ ቻፕል አባላት ቋት ስሞችን በማምጣት ያስመርጣል፤ በቀስቶች (↑ ↓ ← →) በፍጥነት መንቀሳቀስ ይችላሉ።',
                    'Type inside any blank Name cell to pick from this chapel’s members. Use arrow keys (↑ ↓ ← →) to navigate effortlessly.'
                  )
                : t(
                    'በሁሉም ቻፕሎች ቅጽ ላይ የተመዘገቡና በወንጌል አገልግሎት እየከፈሉ ያሉ/ቃል የገቡ አባላት ሁሉ እዚህ በቀጥታ ተሰብስበው ይታያሉ።',
                    'All members registered across all chapels and paying/pledged Gospel Ministry records appear here directly.'
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualSync}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-extrabold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('ከወንጌል አገልግሎት አድስ', 'Sync Gospel Members')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportPartnerRegistryToExcel({
                  year: currentYear,
                  chapel: lockedChapel,
                  records: filteredRecords,
                  nameScriptMode
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportPartnerRegistryToExcel({
                  year: currentYear,
                  chapel: lockedChapel,
                  records: [],
                  blankRows: Math.max(25, filteredRecords.length),
                  blankMode: true
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-extrabold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('ባዶ Excel', 'Blank Excel')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportPartnerRegistryToWord({
                  year: currentYear,
                  chapel: lockedChapel,
                  records: filteredRecords,
                  nameScriptMode
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-800 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Word</span>
            </button>
            <ExportPhotoButton
              targetRef={exportRef}
              fileName={`የወንጌል_ማሕበርተኛ_መመዝገቢያ_${lockedChapel || (chapelFilter !== 'all' ? chapelFilter : 'ሁሉም')}_${currentYear}`}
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
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
            <span className="px-3 py-1 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 tabular-nums">
              {t('ጠቅላላ፦', 'Total:')} {stats.total}
            </span>
            <span className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 tabular-nums">
              {t('አዲስ፦', 'New:')} {stats.newCount}
            </span>
            <span className="px-3 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 tabular-nums">
              {t('ነባር፦', 'Existing:')} {stats.existingCount}
            </span>
            <span className="px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 tabular-nums">
              {t('ቃል የተገባ ድምር፦', 'Pledged Sum:')} {stats.totalPledge.toLocaleString()} {t('ብር', 'ETB')}
            </span>
            {!lockedChapel && autoSyncResult.pendingUnmatchedCount > 0 && (
              <span
                className="px-3 py-1 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 tabular-nums"
                title={t(
                  'እነዚህ አባላት ቋት ላይ እስኪገናኙ ድረስ ወደ ማንኛውም ቻፕል ሳይላኩ በመጠባበቅ ላይ ናቸው።',
                  'Pending match in Church Master DB before dispatch to any chapel.'
                )}
              >
                {t('በመጠባበቅ ላይ (ያልተገናኙ)፦', 'Pending Match:')} {autoSyncResult.pendingUnmatchedCount}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!lockedChapel && (
              <select
                value={chapelFilter}
                onChange={(e) => setChapelFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-extrabold border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">{t('ሁሉም ቻፕሎች', 'All Chapels')}</option>
                {chapelList.map((ch) => (
                  <option key={`partner_filter_ch_${ch}`} value={ch}>
                    {chapelLabel(ch)}
                  </option>
                ))}
              </select>
            )}
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-extrabold">
              {(['all', 'new', 'existing'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTypeFilter(k)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    typeFilter === k ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {k === 'all' ? t('ሁሉም', 'All') : k === 'new' ? t('አዲስ', 'New') : t('ነባር', 'Existing')}
                </button>
              ))}
            </div>
            <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-extrabold">
              {(['all', 'paying', 'pledged'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRemarkFilter(k)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    remarkFilter === k ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {k === 'all' ? t('ሁሉም', 'All') : k === 'paying' ? REMARK_PAYING : REMARK_PLEDGED_ONLY}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('ስም፣ ስልክ፣ ቻፕል ፈልግ...', 'Search name, phone...')}
                className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 w-48 sm:w-56"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {feedback && (
          <div className="rounded-xl px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-extrabold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
      </section>

      {/* PDF-Faithful Printable Sheet */}
      <section
        ref={exportRef}
        className="bg-white border border-slate-300 rounded-2xl p-4 sm:p-6 shadow-xs print:border-0 print:shadow-none print:p-0"
      >
        <div className="text-center pb-3 mb-3 border-b-[3px] border-[#1e3a8a]">
          <h2 className="text-sm sm:text-lg font-black text-[#1e3a8a] tracking-tight">
            {formTitle}
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#1e3a8a] text-white font-extrabold">
                <th className="border border-[#1e3a8a] py-2.5 px-2 text-center w-11">ተ.ቁ</th>
                <th className="border border-[#1e3a8a] py-2.5 px-3 text-left min-w-[190px]">ስም</th>
                <th className="border border-[#1e3a8a] py-2.5 px-3 text-right w-28">ቃል የተገባ</th>
                <th className="border border-[#1e3a8a] py-2.5 px-2 text-left w-32">ቻፕል</th>
                <th className="border border-[#1e3a8a] py-2.5 px-2 text-left w-32">ስልክ ቁጥር</th>
                <th className="border border-[#1e3a8a] py-2.5 px-2 text-center w-24">አዲስ / ነባር</th>
                <th className="border border-[#1e3a8a] py-2.5 px-3 text-left min-w-[140px]">ምርመራ</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.list.map((rec, idx) => (
                <SavedPartnerRow
                  key={rec.id}
                  index={visibleRecords.startIndex + idx}
                  record={rec}
                  chapelList={chapelList}
                  lockedChapel={lockedChapel}
                  indexedMembers={indexedMembers}
                  confirmDelete={confirmDeleteId === rec.id}
                  onUpdate={handleUpdateRecord}
                  onRequestDelete={setConfirmDeleteId}
                  onConfirmDelete={handleConfirmDelete}
                />
              ))}

              {Array.from({ length: blankRowsCount }, (_, bi) => (
                <BlankPartnerRow
                  key={`blank_row_${lockedChapel || 'all'}_${bi}`}
                  displayNumber={filteredRecords.length + bi + 1}
                  chapelList={chapelList}
                  lockedChapel={lockedChapel}
                  indexedMembers={indexedMembers}
                  onCreateRecord={handleCreateRecord}
                  currentYear={currentYear}
                />
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <span>{buildPartnerFormTitle(currentYear, null)}</span>
            {filteredRecords.length > 30 && (
              <div className="inline-flex items-center gap-1.5 print:hidden ml-2">
                <select
                  value={String(pageSize)}
                  onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                  className="px-2 py-0.5 border border-slate-200 rounded bg-white text-slate-700 font-bold"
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
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      ‹
                    </button>
                    <span className="font-bold text-slate-700 tabular-nums">
                      {safeCurrentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      ›
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => setExtraBlankRows((n) => n + 5)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('+5 ባዶ ረድፍ ጨምር', '+5 Blank Rows')}</span>
            </button>
            <button
              type="button"
              onClick={() => setExtraBlankRows((n) => n + 10)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-900 font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('+10 ባዶ ረድፍ ጨምር', '+10 Blank Rows')}</span>
            </button>
          </div>
        </div>
      </section>
      <datalist id="partner-remarks-options">
        <option value={REMARK_PAYING} />
        <option value={REMARK_PLEDGED_ONLY} />
      </datalist>
        </>
      )}
    </div>
  );
};
