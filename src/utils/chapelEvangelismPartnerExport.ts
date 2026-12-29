import * as XLSX from 'xlsx';
import {
  ChapelEvangelismPartnerRecord,
  ChurchMember,
  DepartmentMemberRecord,
  EvangelismPaymentPledgeRecord
} from '../types';
import {
  mapToOfficialChapel,
  normalizeAmharicSearchText,
  toAmharicConsonantSkeleton
} from './amharicSearchAndChapel';
import { generateUniqueId } from './idGenerator';
import { NameScriptMode, formatNameForScriptMode } from './amharicTransliterator';

export const REMARK_PAYING = 'እየከፈለ ነው';
export const REMARK_PLEDGED_ONLY = 'ቃል ብቻ';

const LEGACY_DEFAULT_REMARKS = new Set([
  'ከወንጌል አገልግሎት (እየከፈለ ያለ)',
  'ከወንጌል አገልግሎት (ቃል የገባ)'
]);

export function buildPartnerFormTitle(year: string, chapel?: string | null): string {
  const base = `የ${year} ዓ/ም ብርብር ከተማ ቃለ ሕይወት ቤተክርስቲያን ለወንጌል ማሕበርተኛ አባልነት መመዝገቢያ ቅጽ`;
  return chapel ? `${base} — ${chapel}` : base;
}

export function memberTypeLabel(type?: ChapelEvangelismPartnerRecord['memberType']): string {
  if (type === 'new') return 'አዲስ';
  if (type === 'existing') return 'ነባር';
  return '';
}

function hasAnyMonthlyPayment(rec: EvangelismPaymentPledgeRecord): boolean {
  const m = rec.monthlyPayments;
  if (!m) return false;
  return Object.values(m).some((v) => Number(v) > 0);
}

function isPayingStatusText(status?: string): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s.includes('እየከፈለ') || s.includes('paying');
}

function normGenderSimple(g?: string): '' | 'ወ' | 'ሴ' {
  const s = String(g || '').trim().toLowerCase();
  if (s === 'ሴ' || s.includes('ሴት') || s === 'f' || s === 'female') return 'ሴ';
  if (s === 'ወ' || s.includes('ወንድ') || s === 'm' || s === 'male') return 'ወ';
  return '';
}

function extractOfficialChapelFromText(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return mapToOfficialChapel(clean.replace(/^ከ/, '').replace(/ዋና\s*ቋት$/g, '').trim());
}

interface HomophoneMemberIndex {
  byId: Map<number, ChurchMember>;
  byExactNorm: Map<string, ChurchMember[]>;
  byFirst2Norm: Map<string, ChurchMember[]>;
  byFirst2Skel: Map<string, ChurchMember[]>;
}

function pushIdx(map: Map<string, ChurchMember[]>, key: string, member: ChurchMember) {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(member);
  else map.set(key, [member]);
}

function buildHomophoneMemberIndex(churchMembers: ChurchMember[]): HomophoneMemberIndex {
  const byId = new Map<number, ChurchMember>();
  const byExactNorm = new Map<string, ChurchMember[]>();
  const byFirst2Norm = new Map<string, ChurchMember[]>();
  const byFirst2Skel = new Map<string, ChurchMember[]>();

  for (let i = 0; i < churchMembers.length; i++) {
    const m = churchMembers[i];
    byId.set(m.id, m);
    const norm = normalizeAmharicSearchText(m.name);
    if (!norm) continue;
    pushIdx(byExactNorm, norm, m);
    const toks = norm.split(' ').filter(Boolean);
    if (toks.length >= 2) {
      pushIdx(byFirst2Norm, `${toks[0]} ${toks[1]}`, m);
      pushIdx(
        byFirst2Skel,
        `${toAmharicConsonantSkeleton(toks[0])} ${toAmharicConsonantSkeleton(toks[1])}`,
        m
      );
    }
  }
  return { byId, byExactNorm, byFirst2Norm, byFirst2Skel };
}

function pickBestCandidate(
  cands: ChurchMember[] | undefined,
  gender?: string,
  exactNorm?: string
): ChurchMember | undefined {
  if (!cands || cands.length === 0) return undefined;
  const g = normGenderSimple(gender);
  const gPool = g ? cands.filter((c) => !normGenderSimple(c.gender) || normGenderSimple(c.gender) === g) : cands;
  const pool = gPool.length > 0 ? gPool : cands;
  if (pool.length === 1) return pool[0];
  if (exactNorm) {
    const exact = pool.filter((c) => normalizeAmharicSearchText(c.name) === exactNorm);
    if (exact.length === 1) return exact[0];
  }
  return [...pool].sort((a, b) => {
    const aS = (a.chapel ? 4 : 0) + (a.phone ? 2 : 0) + (a.memberCode ? 1 : 0);
    const bS = (b.chapel ? 4 : 0) + (b.phone ? 2 : 0) + (b.memberCode ? 1 : 0);
    return bS - aS;
  })[0];
}

/**
 * Finds the best Church Master Database match using Amharic homophones
 * (ሀ/ሐ/ኀ/ኸ, ሰ/ሠ, አ/ዐ, ጸ/ፀ, ቀ/ቐ) and consonant-skeleton matching.
 */
function resolveMasterMemberFromIndex(
  idx: HomophoneMemberIndex,
  linkedMemberId?: number,
  name?: string,
  gender?: string
): ChurchMember | undefined {
  if (linkedMemberId !== undefined) {
    const direct = idx.byId.get(linkedMemberId);
    if (direct) return direct;
  }
  const norm = normalizeAmharicSearchText(name);
  if (!norm) return undefined;

  const exactHit = pickBestCandidate(idx.byExactNorm.get(norm), gender, norm);
  if (exactHit) return exactHit;

  const toks = norm.split(' ').filter(Boolean);
  if (toks.length >= 2) {
    const f2Hit = pickBestCandidate(idx.byFirst2Norm.get(`${toks[0]} ${toks[1]}`), gender, norm);
    if (f2Hit) return f2Hit;

    const skel2 = `${toAmharicConsonantSkeleton(toks[0])} ${toAmharicConsonantSkeleton(toks[1])}`;
    const skelCands = idx.byFirst2Skel.get(skel2);
    if (skelCands && skelCands.length > 0) {
      const g = normGenderSimple(gender);
      const filtered = g
        ? skelCands.filter((c) => !normGenderSimple(c.gender) || normGenderSimple(c.gender) === g)
        : skelCands;
      if (filtered.length > 0) {
        return pickBestCandidate(filtered, gender, norm);
      }
    }
  }
  return undefined;
}

export interface ReconcilePaymentsResult {
  nextRecords: EvangelismPaymentPledgeRecord[];
  changed: boolean;
  newlyLinkedCount: number;
  stillPendingCount: number;
}

/**
 * Links pending/unlinked Gospel Ministry payment records against the Church Master Database
 * using Amharic homophones (ሀ/ሐ/ኀ/ኸ, ሰ/ሠ, አ/ዐ, ጸ/ፀ) & consonant skeletons.
 * Unmatched records stay pending with empty chapel until matched later.
 */
export function reconcileEvangelismPaymentsWithMasterDB(params: {
  year: string;
  records: EvangelismPaymentPledgeRecord[];
  churchMembers: ChurchMember[];
}): ReconcilePaymentsResult {
  const { year, records, churchMembers } = params;
  const yearStr = String(year);
  const idx = buildHomophoneMemberIndex(churchMembers);
  const nowIso = new Date().toISOString();

  let changed = false;
  let newlyLinkedCount = 0;
  let stillPendingCount = 0;

  const nextRecords = records.map((rec) => {
    if (String(rec.year || yearStr) !== yearStr) return rec;
    const hasChapel = Boolean(String(rec.chapel || '').trim());
    if (rec.linkedMemberId !== undefined && idx.byId.has(rec.linkedMemberId) && hasChapel) {
      return rec;
    }
    const master = resolveMasterMemberFromIndex(idx, rec.linkedMemberId, rec.memberName, rec.gender);
    const masterChapel = String(master?.chapel || '').trim();
    if (master && masterChapel) {
      const officialChapel = mapToOfficialChapel(masterChapel);
      const cleanDbName = String(master.name || '').replace(/\s+/g, ' ').trim() || rec.memberName;
      const oldNotes = String(rec.notes || '')
        .replace(/\s*·?\s*ቋት ላይ አልተገኘም\s*\([^)]*\)/g, '')
        .replace(/\s*·?\s*እስኪገናኝ በመጠባበቅ ላይ/g, '')
        .trim();
      const spellNote =
        cleanDbName !== rec.memberName
          ? `ከቋት ጋር የተስተካከለ (መዝገብ ስም: ${rec.memberName})`
          : 'ከቋት ጋር የተረጋገጠ';
      const nextNotes = oldNotes
        ? oldNotes.includes('ከቋት ጋር')
          ? oldNotes
          : `${oldNotes} · ${spellNote}`
        : spellNote;

      changed = true;
      newlyLinkedCount++;
      return {
        ...rec,
        linkedMemberId: master.id,
        memberCode: master.memberCode || rec.memberCode,
        memberName: cleanDbName,
        gender: normGenderSimple(master.gender) || rec.gender,
        age: master.age ?? rec.age,
        chapel: officialChapel,
        phone: master.phone || rec.phone,
        notes: nextNotes,
        updatedAt: nowIso
      };
    }

    stillPendingCount++;
    return rec;
  });

  return { nextRecords, changed, newlyLinkedCount, stillPendingCount };
}

export interface SyncPayingToPartnerResult {
  nextRecords: ChapelEvangelismPartnerRecord[];
  changed: boolean;
  addedCount: number;
  updatedCount: number;
  pendingUnmatchedCount: number;
}

/**
 * Automatically dispatches Gospel Ministry members whose chapel is KNOWN
 * (matched against Church Master Database using Amharic homophones like ሐ/ሀ)
 * directly into their respective chapels' Gospel Partner Registration form.
 * Unmatched records without a known chapel are kept waiting/pending and are NOT sent to any chapel.
 */
export function syncPayingEvangelismToPartnerRecords(params: {
  year: string;
  records: ChapelEvangelismPartnerRecord[];
  evangPaymentRecords: EvangelismPaymentPledgeRecord[];
  churchMembers: ChurchMember[];
  evangMembers: DepartmentMemberRecord[];
  skipNormKeys?: Set<string>;
}): SyncPayingToPartnerResult {
  const {
    year,
    records,
    evangPaymentRecords,
    churchMembers,
    evangMembers,
    skipNormKeys
  } = params;

  const yearStr = String(year);
  const memberIdx = buildHomophoneMemberIndex(churchMembers);

  const nextRecords = records.map((r) => r);
  const idxByMemberId = new Map<number, number>();
  const idxByNormName = new Map<string, number>();

  nextRecords.forEach((r, idx) => {
    if (String(r.year || yearStr) !== yearStr) return;
    if (r.linkedMemberId !== undefined) idxByMemberId.set(r.linkedMemberId, idx);
    const norm = normalizeAmharicSearchText(r.memberName);
    if (norm) idxByNormName.set(norm, idx);
  });

  let changed = false;
  let addedCount = 0;
  let updatedCount = 0;
  let pendingUnmatchedCount = 0;
  const nowIso = new Date().toISOString();

  const upsertCandidate = (cand: {
    linkedMemberId?: number;
    memberCode?: string;
    memberName: string;
    pledgedAmount?: number;
    chapel?: string;
    phone?: string;
    defaultRemarks: string;
  }) => {
    const cleanName = String(cand.memberName || '').trim();
    if (!cleanName) return;
    const norm = normalizeAmharicSearchText(cleanName);
    if (!norm || skipNormKeys?.has(norm)) return;

    // Strictly require a real non-empty chapel before dispatching into any chapel form!
    const officialChapel = cand.chapel ? mapToOfficialChapel(cand.chapel) : '';
    if (!officialChapel) {
      pendingUnmatchedCount++;
      return;
    }

    const existingIdx =
      (cand.linkedMemberId !== undefined ? idxByMemberId.get(cand.linkedMemberId) : undefined) ??
      idxByNormName.get(norm);

    if (existingIdx !== undefined) {
      const existing = nextRecords[existingIdx];
      let patchNeeded = false;
      const patch: Partial<ChapelEvangelismPartnerRecord> = {};

      if (existing.linkedMemberId === undefined && cand.linkedMemberId !== undefined) {
        patch.linkedMemberId = cand.linkedMemberId;
        patchNeeded = true;
      }
      if (!existing.memberCode && cand.memberCode) {
        patch.memberCode = cand.memberCode;
        patchNeeded = true;
      }
      const existingPledgeNum = Number(existing.pledgedAmount) || 0;
      if (existingPledgeNum <= 0 && cand.pledgedAmount && cand.pledgedAmount > 0) {
        patch.pledgedAmount = cand.pledgedAmount;
        patchNeeded = true;
      }
      if (!existing.chapel && officialChapel) {
        patch.chapel = officialChapel;
        patchNeeded = true;
      }
      if (!existing.phone && cand.phone) {
        patch.phone = cand.phone;
        patchNeeded = true;
      }
      if (!existing.memberType) {
        patch.memberType = 'existing';
        patchNeeded = true;
      }
      const currentRemarks = String(existing.remarks || '').trim();
      if (
        !currentRemarks ||
        LEGACY_DEFAULT_REMARKS.has(currentRemarks) ||
        (currentRemarks === REMARK_PLEDGED_ONLY && cand.defaultRemarks === REMARK_PAYING)
      ) {
        if (currentRemarks !== cand.defaultRemarks) {
          patch.remarks = cand.defaultRemarks;
          patchNeeded = true;
        }
      }

      if (patchNeeded) {
        nextRecords[existingIdx] = { ...existing, ...patch, updatedAt: nowIso };
        if (patch.linkedMemberId !== undefined) idxByMemberId.set(patch.linkedMemberId, existingIdx);
        changed = true;
        updatedCount++;
      }
      return;
    }

    const newRec: ChapelEvangelismPartnerRecord = {
      id: generateUniqueId(),
      year: yearStr,
      linkedMemberId: cand.linkedMemberId,
      memberCode: cand.memberCode,
      memberName: cleanName,
      pledgedAmount: cand.pledgedAmount && cand.pledgedAmount > 0 ? cand.pledgedAmount : '',
      chapel: officialChapel,
      phone: cand.phone || '',
      memberType: 'existing',
      remarks: cand.defaultRemarks,
      updatedAt: nowIso
    };
    const newIdx = nextRecords.push(newRec) - 1;
    if (newRec.linkedMemberId !== undefined) idxByMemberId.set(newRec.linkedMemberId, newIdx);
    idxByNormName.set(norm, newIdx);
    changed = true;
    addedCount++;
  };

  // 1. Gospel Ministry payment & register records (send ALL known-chapel members; keep unmatched pending)
  evangPaymentRecords.forEach((pr) => {
    if (String(pr.year || yearStr) !== yearStr) return;
    const pledged = Math.max(0, Number(pr.pledgedAmount) || 0);
    const hasPaid = hasAnyMonthlyPayment(pr);
    const master = resolveMasterMemberFromIndex(memberIdx, pr.linkedMemberId, pr.memberName, pr.gender);
    const isPaying = hasPaid || master?.evangelismStatus === 'paying';
    const resolvedChapel = String(pr.chapel || master?.chapel || '').trim();

    if (!resolvedChapel) {
      pendingUnmatchedCount++;
      return;
    }

    upsertCandidate({
      linkedMemberId: master?.id ?? pr.linkedMemberId,
      memberCode: master?.memberCode || pr.memberCode,
      memberName: master?.name ? String(master.name).replace(/\s+/g, ' ').trim() : pr.memberName,
      pledgedAmount: pledged > 0 ? pledged : undefined,
      chapel: resolvedChapel,
      phone: pr.phone || master?.phone,
      defaultRemarks: isPaying ? REMARK_PAYING : REMARK_PLEDGED_ONLY
    });
  });

  // 2. Church Master Registry members marked as paying in Gospel Ministry
  churchMembers.forEach((cm) => {
    if (cm.evangelismStatus !== 'paying') return;
    if (!String(cm.chapel || '').trim()) return;
    upsertCandidate({
      linkedMemberId: cm.id,
      memberCode: cm.memberCode,
      memberName: cm.name,
      chapel: cm.chapel,
      phone: cm.phone,
      defaultRemarks: REMARK_PAYING
    });
  });

  // 3. Gospel Ministry members list rows marked as paying with known chapel
  evangMembers.forEach((em) => {
    if (!isPayingStatusText(em.status)) return;
    const master = resolveMasterMemberFromIndex(memberIdx, em.linkedMemberId, em.name, em.gender);
    const resolvedChapel = master?.chapel || extractOfficialChapelFromText(em.notes);
    if (!resolvedChapel) return;
    upsertCandidate({
      linkedMemberId: master?.id ?? em.linkedMemberId,
      memberCode: master?.memberCode || em.memberCode,
      memberName: master?.name ? String(master.name).replace(/\s+/g, ' ').trim() : em.name,
      chapel: resolvedChapel,
      phone: em.phone || master?.phone,
      defaultRemarks: REMARK_PAYING
    });
  });

  return { nextRecords, changed, addedCount, updatedCount, pendingUnmatchedCount };
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportPartnerRegistryToExcel(params: {
  year: string;
  chapel?: string | null;
  records: ChapelEvangelismPartnerRecord[];
  blankRows?: number;
  blankMode?: boolean;
  nameScriptMode?: NameScriptMode;
}): void {
  const { year, chapel, records, blankRows = 25, blankMode = false, nameScriptMode = 'en' } = params;
  const title = buildPartnerFormTitle(year, chapel);

  const dataRows: Array<Array<string | number>> = blankMode
    ? Array.from({ length: blankRows }, (_, i) => [i + 1, '', '', chapel || '', '', '', ''])
    : records.map((r, i) => [
        i + 1,
        formatNameForScriptMode(r.memberName, nameScriptMode),
        r.pledgedAmount !== '' && r.pledgedAmount !== undefined && Number(r.pledgedAmount) > 0
          ? Number(r.pledgedAmount)
          : String(r.pledgedAmount || ''),
        r.chapel || chapel || '',
        r.phone || '',
        memberTypeLabel(r.memberType),
        r.remarks || ''
      ]);

  const rows: Array<Array<string | number>> = [
    [title],
    [],
    ['ተ.ቁ', 'ስም', 'ቃል የተገባ', 'ቻፕል', 'ስልክ ቁጥር', 'አዲስ / ነባር', 'ምርመራ'],
    ...dataRows
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }];
  ws['!cols'] = [
    { wch: 7 },
    { wch: 30 },
    { wch: 15 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 24 }
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'የወንጌል_ማሕበርተኛ_ቅጽ');
  const safeChapel = chapel ? `_${chapel.replace(/\s+/g, '_')}` : '';
  const suffix = blankMode ? '_ባዶ_ቅጽ' : '';
  XLSX.writeFile(wb, `የወንጌል_ማሕበርተኛ_መመዝገቢያ${safeChapel}_${year}${suffix}.xlsx`);
}

export function exportPartnerRegistryToWord(params: {
  year: string;
  chapel?: string | null;
  records: ChapelEvangelismPartnerRecord[];
  blankRows?: number;
  blankMode?: boolean;
  nameScriptMode?: NameScriptMode;
}): void {
  const { year, chapel, records, blankRows = 25, blankMode = false, nameScriptMode = 'en' } = params;
  const title = buildPartnerFormTitle(year, chapel);

  const bodyRows = blankMode
    ? Array.from(
        { length: blankRows },
        (_, i) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td>&nbsp;</td>
        <td>&nbsp;</td>
        <td>${escapeHtml(chapel || '')}</td>
        <td>&nbsp;</td>
        <td>&nbsp;</td>
        <td>&nbsp;</td>
      </tr>`
      ).join('')
    : records
        .map(
          (r, i) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td>${escapeHtml(formatNameForScriptMode(r.memberName, nameScriptMode))}</td>
        <td style="text-align:right;">${escapeHtml(String(r.pledgedAmount ?? ''))}</td>
        <td>${escapeHtml(r.chapel || chapel || '')}</td>
        <td>${escapeHtml(r.phone || '')}</td>
        <td style="text-align:center;">${escapeHtml(memberTypeLabel(r.memberType))}</td>
        <td>${escapeHtml(r.remarks || '')}</td>
      </tr>`
        )
        .join('');

  const html = `
<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: 'Nyala', 'Ebrima', 'Noto Sans Ethiopic', Arial, sans-serif; color: #0f172a; margin: 0; }
    h2 { text-align: center; color: #1e3a8a; font-size: 15px; margin: 0 0 10px 0; border-bottom: 2.5px solid #1e3a8a; padding-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th { background: #1e3a8a; color: #ffffff; border: 1px solid #1e3a8a; padding: 7px 6px; font-weight: bold; }
    td { border: 1px solid #64748b; padding: 6px; height: 22px; }
    .footer { margin-top: 12px; font-size: 10px; color: #475569; border-top: 1px solid #cbd5e1; padding-top: 5px; }
  </style>
</head>
<body>
  <h2>${escapeHtml(title)}</h2>
  <table>
    <thead>
      <tr>
        <th style="width:7%;">ተ.ቁ</th>
        <th style="width:27%;">ስም</th>
        <th style="width:13%;">ቃል የተገባ</th>
        <th style="width:13%;">ቻፕል</th>
        <th style="width:14%;">ስልክ ቁጥር</th>
        <th style="width:11%;">አዲስ / ነባር</th>
        <th style="width:15%;">ምርመራ</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRows}
    </tbody>
  </table>
  <div class="footer">${escapeHtml(buildPartnerFormTitle(year, null))}</div>
</body>
</html>`.trim();

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeChapel = chapel ? `_${chapel.replace(/\s+/g, '_')}` : '';
  const suffix = blankMode ? '_ባዶ_ቅጽ' : '';
  a.href = url;
  a.download = `የወንጌል_ማሕበርተኛ_መመዝገቢያ${safeChapel}_${year}${suffix}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface NonIncludedMemberRow {
  memberId: number;
  memberCode?: string;
  memberName: string;
  gender: 'ወ' | 'ሴ' | '';
  age: number;
  chapel: string;
  phone?: string;
  familyCode?: string;
  evangelismStatus?: string;
  isIncluded?: boolean;
  pledgedAmount?: number | string;
  memberType?: 'new' | 'existing' | '';
  partnerRemarks?: string;
}

export type OverAgeStatusFilter = 'all' | 'excluded' | 'included';

export interface NonIncludedChapelGroup {
  chapel: string;
  totalAgeEligible: number;
  includedCount: number;
  excludedCount: number;
  maleCount: number;
  femaleCount: number;
  maleIncludedCount: number;
  femaleIncludedCount: number;
  missingAgeCount: number;
  members: NonIncludedMemberRow[];
  allMembers: NonIncludedMemberRow[];
}

export interface NonIncludedSummaryResult {
  groups: NonIncludedChapelGroup[];
  totalEligible: number;
  totalIncluded: number;
  totalExcluded: number;
  totalMaleExcluded: number;
  totalFemaleExcluded: number;
  totalMaleIncluded: number;
  totalFemaleIncluded: number;
  totalMissingAge: number;
}

const FAMILY_MEMBER_CODE_RE = /^(.*?)\s*(\d+)(?:\s*\/\s*(\d+))?\s*$/;

interface ParsedFamilyOrderKey {
  hasCode: boolean;
  prefix: string;
  familyNum: number;
  subNum: number;
}

function parseFamilyOrderKey(memberCode?: string, familyCode?: string): ParsedFamilyOrderKey {
  const candidates = [memberCode, familyCode];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const m = s.match(FAMILY_MEMBER_CODE_RE);
    if (m) {
      return {
        hasCode: true,
        prefix: m[1].trim(),
        familyNum: Number(m[2]),
        subNum: m[3] ? Number(m[3]) : 0
      };
    }
  }
  return {
    hasCode: false,
    prefix: '',
    familyNum: Number.MAX_SAFE_INTEGER,
    subNum: Number.MAX_SAFE_INTEGER
  };
}

export function compareByAmharicName(
  a: { memberName: string },
  b: { memberName: string }
): number {
  return String(a.memberName || '').localeCompare(String(b.memberName || ''), 'am');
}

export function compareByFamilyOrder(
  a: { memberCode?: string; familyCode?: string; memberName: string },
  b: { memberCode?: string; familyCode?: string; memberName: string }
): number {
  const ka = parseFamilyOrderKey(a.memberCode, a.familyCode);
  const kb = parseFamilyOrderKey(b.memberCode, b.familyCode);
  if (ka.hasCode !== kb.hasCode) return ka.hasCode ? -1 : 1;
  if (ka.hasCode && kb.hasCode) {
    const pCmp = ka.prefix.localeCompare(kb.prefix, 'am');
    if (pCmp !== 0) return pCmp;
    if (ka.familyNum !== kb.familyNum) return ka.familyNum - kb.familyNum;
    if (ka.subNum !== kb.subNum) return ka.subNum - kb.subNum;
  }
  return compareByAmharicName(a, b);
}

/**
 * Computes Church Master Database members aged >20 (or >=20 when inclusive),
 * classifying each as Included or Not Included in the selected year's Gospel Partner
 * Registration Form using Amharic homophones (ሀ/ሐ/ኀ/ኸ, ሰ/ሠ, አ/ዐ, ጸ/ፀ) & consonant skeletons,
 * grouped cleanly by official chapel.
 * - Individual chapel views (`lockedChapel`) sort in family order (`0001`, `0001/1`, `0002`, ...).
 * - Unified Gospel Partner view (`!lockedChapel`) sorts alphabetically in Amharic (`ሀ-ፐ`).
 */
export function computeNonIncludedOverAgeByChapel(params: {
  year: string;
  churchMembers: ChurchMember[];
  partnerRecords: ChapelEvangelismPartnerRecord[];
  chapelList: string[];
  lockedChapel?: string | null;
  ageCutoff?: number;
  inclusiveAge?: boolean;
}): NonIncludedSummaryResult {
  const {
    year,
    churchMembers,
    partnerRecords,
    chapelList,
    lockedChapel,
    ageCutoff = 20,
    inclusiveAge = false
  } = params;

  const yearStr = String(year);
  const strictChapel = lockedChapel ? mapToOfficialChapel(lockedChapel) : '';

  const includedById = new Map<number, ChapelEvangelismPartnerRecord>();
  const includedByExactNorm = new Map<string, ChapelEvangelismPartnerRecord>();
  const includedBySkel2 = new Map<string, ChapelEvangelismPartnerRecord>();

  for (let i = 0; i < partnerRecords.length; i++) {
    const r = partnerRecords[i];
    if (String(r.year || yearStr) !== yearStr) continue;
    if (r.linkedMemberId !== undefined && r.linkedMemberId !== null && !includedById.has(r.linkedMemberId)) {
      includedById.set(r.linkedMemberId, r);
    }
    const n = normalizeAmharicSearchText(r.memberName);
    if (n) {
      if (!includedByExactNorm.has(n)) includedByExactNorm.set(n, r);
      const toks = n.split(' ').filter(Boolean);
      if (toks.length >= 2) {
        const sk = `${toAmharicConsonantSkeleton(toks[0])} ${toAmharicConsonantSkeleton(toks[1])}`;
        if (!includedBySkel2.has(sk)) includedBySkel2.set(sk, r);
      }
    }
  }

  const groupMap = new Map<string, NonIncludedChapelGroup>();
  const ensureGroup = (chapel: string): NonIncludedChapelGroup => {
    let g = groupMap.get(chapel);
    if (!g) {
      g = {
        chapel,
        totalAgeEligible: 0,
        includedCount: 0,
        excludedCount: 0,
        maleCount: 0,
        femaleCount: 0,
        maleIncludedCount: 0,
        femaleIncludedCount: 0,
        missingAgeCount: 0,
        members: [],
        allMembers: []
      };
      groupMap.set(chapel, g);
    }
    return g;
  };

  if (strictChapel) {
    ensureGroup(strictChapel);
  } else {
    chapelList.forEach((ch) => {
      const off = mapToOfficialChapel(ch);
      if (off) ensureGroup(off);
    });
  }

  for (let i = 0; i < churchMembers.length; i++) {
    const cm = churchMembers[i];
    const cleanName = String(cm.name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) continue;
    const rawChapel = String(cm.chapel || '').trim();
    if (!rawChapel) continue;
    const officialChapel = mapToOfficialChapel(rawChapel);
    if (!officialChapel) continue;
    if (strictChapel && officialChapel !== strictChapel) continue;

    const grp = ensureGroup(officialChapel);
    const rawAge = cm.age;
    const ageNum =
      rawAge === undefined || rawAge === null || String(rawAge).trim() === ''
        ? NaN
        : Number(rawAge);
    if (!Number.isFinite(ageNum)) {
      grp.missingAgeCount++;
      continue;
    }

    const eligible = inclusiveAge ? ageNum >= ageCutoff : ageNum > ageCutoff;
    if (!eligible) continue;

    grp.totalAgeEligible++;

    const norm = normalizeAmharicSearchText(cleanName);
    const toks = norm.split(' ').filter(Boolean);
    const skel2 =
      toks.length >= 2
        ? `${toAmharicConsonantSkeleton(toks[0])} ${toAmharicConsonantSkeleton(toks[1])}`
        : '';

    const matchedPartner =
      includedById.get(cm.id) ||
      (norm !== '' ? includedByExactNorm.get(norm) : undefined) ||
      (skel2 !== '' ? includedBySkel2.get(skel2) : undefined);

    const g = normGenderSimple(cm.gender);
    const isIncluded = Boolean(matchedPartner);

    const row: NonIncludedMemberRow = {
      memberId: cm.id,
      memberCode: cm.memberCode,
      memberName: cleanName,
      gender: g,
      age: ageNum,
      chapel: officialChapel,
      phone: cm.phone || matchedPartner?.phone || undefined,
      familyCode: cm.familyCode,
      evangelismStatus: cm.evangelismStatus,
      isIncluded,
      pledgedAmount: matchedPartner?.pledgedAmount ?? '',
      memberType: matchedPartner?.memberType ?? '',
      partnerRemarks: matchedPartner?.remarks ?? ''
    };

    grp.allMembers.push(row);

    if (isIncluded) {
      grp.includedCount++;
      if (g === 'ሴ') grp.femaleIncludedCount++;
      else if (g === 'ወ') grp.maleIncludedCount++;
    } else {
      grp.excludedCount++;
      if (g === 'ሴ') grp.femaleCount++;
      else if (g === 'ወ') grp.maleCount++;
      grp.members.push(row);
    }
  }

  const rowSorter = strictChapel ? compareByFamilyOrder : compareByAmharicName;
  const orderedGroups = Array.from(groupMap.values()).map((g) => ({
    ...g,
    members: [...g.members].sort(rowSorter),
    allMembers: [...g.allMembers].sort(rowSorter)
  }));

  orderedGroups.sort((a, b) => b.totalAgeEligible - a.totalAgeEligible);

  let totalEligible = 0;
  let totalIncluded = 0;
  let totalExcluded = 0;
  let totalMaleExcluded = 0;
  let totalFemaleExcluded = 0;
  let totalMaleIncluded = 0;
  let totalFemaleIncluded = 0;
  let totalMissingAge = 0;

  for (const g of orderedGroups) {
    totalEligible += g.totalAgeEligible;
    totalIncluded += g.includedCount;
    totalExcluded += g.excludedCount;
    totalMaleExcluded += g.maleCount;
    totalFemaleExcluded += g.femaleCount;
    totalMaleIncluded += g.maleIncludedCount;
    totalFemaleIncluded += g.femaleIncludedCount;
    totalMissingAge += g.missingAgeCount;
  }

  return {
    groups: orderedGroups,
    totalEligible,
    totalIncluded,
    totalExcluded,
    totalMaleExcluded,
    totalFemaleExcluded,
    totalMaleIncluded,
    totalFemaleIncluded,
    totalMissingAge
  };
}

function buildOver20Title(
  year: string,
  chapel?: string | null,
  inclusiveAge = false,
  statusFilter: OverAgeStatusFilter = 'excluded'
): string {
  const ageLabel = inclusiveAge ? '20 ዓመትና በላይ' : 'ከ20 ዓመት በላይ';
  const statusPhrase =
    statusFilter === 'all'
      ? 'የተካተቱና ያልተካተቱ'
      : statusFilter === 'included'
        ? 'የተካተቱ'
        : 'ያልተካተቱ';
  const base = `በ${year} ዓ/ም ብርብር ከተማ ቃለ ሕይወት ቤተክርስቲያን ለወንጌል ማሕበርተኛ ቅጽ ${statusPhrase} ${ageLabel} አባላት ዝርዝር`;
  return chapel ? `${base} — ${chapel}` : base;
}

function safeExcelSheetName(raw: string, fallbackIdx: number): string {
  const cleaned = String(raw || '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sliced = cleaned.slice(0, 31);
  return sliced || `ቻፕል_${fallbackIdx + 1}`;
}

function getExportRowsForGroup(
  g: NonIncludedChapelGroup,
  statusFilter: OverAgeStatusFilter
): NonIncludedMemberRow[] {
  if (statusFilter === 'all') return g.allMembers ?? g.members;
  if (statusFilter === 'included') return (g.allMembers ?? []).filter((m) => m.isIncluded);
  return g.members;
}

function formatMemberTypeAm(t?: 'new' | 'existing' | ''): string {
  if (t === 'new') return 'አዲስ';
  if (t === 'existing') return 'ነባር';
  return '';
}

export function exportNonIncludedOver20ToExcel(params: {
  year: string;
  groups: NonIncludedChapelGroup[];
  chapel?: string | null;
  inclusiveAge?: boolean;
  statusFilter?: OverAgeStatusFilter;
  overrideRowsByChapel?: Record<string, NonIncludedMemberRow[]>;
  nameScriptMode?: NameScriptMode;
}): void {
  const {
    year,
    groups,
    chapel,
    inclusiveAge = false,
    statusFilter = 'excluded',
    overrideRowsByChapel,
    nameScriptMode = 'en'
  } = params;
  const wb = XLSX.utils.book_new();
  const ageLabel = inclusiveAge ? '20 ዓመትና በላይ' : 'ከ20 ዓመት በላይ';
  const showStatusCol = statusFilter !== 'excluded';

  if (groups.length > 1) {
    let sumElig = 0;
    let sumInc = 0;
    let sumExc = 0;
    let sumM = 0;
    let sumF = 0;
    let sumMInc = 0;
    let sumFInc = 0;
    let sumNoAge = 0;

    const summaryRows: Array<Array<string | number>> = [
      [buildOver20Title(year, null, inclusiveAge, statusFilter)],
      [],
      [
        'ተ.ቁ',
        'ቻፕል',
        `${ageLabel} ጠቅላላ`,
        'የተካተቱ',
        'ወንድ (የተካተቱ)',
        'ሴት (የተካተቱ)',
        'ያልተካተቱ',
        'ወንድ (ያልተካተቱ)',
        'ሴት (ያልተካተቱ)',
        'ሽፋን %',
        'ዕድሜ ያልተመዘገበ'
      ]
    ];

    groups.forEach((g, idx) => {
      sumElig += g.totalAgeEligible;
      sumInc += g.includedCount;
      sumExc += g.excludedCount;
      sumM += g.maleCount;
      sumF += g.femaleCount;
      sumMInc += g.maleIncludedCount ?? 0;
      sumFInc += g.femaleIncludedCount ?? 0;
      sumNoAge += g.missingAgeCount;
      const pct = g.totalAgeEligible > 0 ? `${((g.includedCount / g.totalAgeEligible) * 100).toFixed(1)}%` : '0.0%';
      summaryRows.push([
        idx + 1,
        g.chapel,
        g.totalAgeEligible,
        g.includedCount,
        g.maleIncludedCount ?? 0,
        g.femaleIncludedCount ?? 0,
        g.excludedCount,
        g.maleCount,
        g.femaleCount,
        pct,
        g.missingAgeCount
      ]);
    });

    const totalPct = sumElig > 0 ? `${((sumInc / sumElig) * 100).toFixed(1)}%` : '0.0%';
    summaryRows.push([
      '',
      'ጠቅላላ ድምር',
      sumElig,
      sumInc,
      sumMInc,
      sumFInc,
      sumExc,
      sumM,
      sumF,
      totalPct,
      sumNoAge
    ]);

    const sumWs = XLSX.utils.aoa_to_sheet(summaryRows);
    sumWs['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }];
    sumWs['!cols'] = [
      { wch: 6 },
      { wch: 18 },
      { wch: 16 },
      { wch: 11 },
      { wch: 14 },
      { wch: 14 },
      { wch: 11 },
      { wch: 15 },
      { wch: 15 },
      { wch: 10 },
      { wch: 16 }
    ];
    XLSX.utils.book_append_sheet(wb, sumWs, 'ማጠቃለያ');
  }

  const usedSheetNames = new Set<string>(['ማጠቃለያ']);
  groups.forEach((g, gIdx) => {
    const memberRows = overrideRowsByChapel?.[g.chapel] ?? getExportRowsForGroup(g, statusFilter);
    const headerRow = showStatusCol
      ? ['ተ.ቁ', 'መለያ ኮድ', 'ስም', 'ፆታ', 'ዕድሜ', 'ቻፕል', 'ስልክ ቁጥር', 'ሁኔታ', 'ቃል የተገባ', 'አዲስ / ነባር', 'ምርመራ']
      : ['ተ.ቁ', 'መለያ ኮድ', 'ስም', 'ፆታ', 'ዕድሜ', 'ቻፕል', 'ስልክ ቁጥር', 'ቃል የተገባ', 'አዲስ / ነባር', 'ምርመራ'];

    const rows: Array<Array<string | number>> = [
      [buildOver20Title(year, g.chapel, inclusiveAge, statusFilter)],
      [`${ageLabel} ጠቅላላ: ${g.totalAgeEligible}  |  የተካተቱ: ${g.includedCount} (ወ: ${g.maleIncludedCount ?? 0}, ሴ: ${g.femaleIncludedCount ?? 0})  |  ያልተካተቱ: ${g.excludedCount} (ወ: ${g.maleCount}, ሴ: ${g.femaleCount})`],
      headerRow
    ];

    memberRows.forEach((m, i) => {
      const pledged = m.isIncluded && m.pledgedAmount !== undefined && m.pledgedAmount !== '' ? m.pledgedAmount : '';
      const mType = m.isIncluded ? formatMemberTypeAm(m.memberType) : '';
      const remarks = m.isIncluded ? m.partnerRemarks || '' : '';
      const formattedName = formatNameForScriptMode(m.memberName, nameScriptMode);
      if (showStatusCol) {
        rows.push([
          i + 1,
          m.memberCode || '',
          formattedName,
          m.gender,
          m.age,
          m.chapel,
          m.phone || '',
          m.isIncluded ? 'ተካቷል' : 'አልተካተተም',
          pledged,
          mType,
          remarks
        ]);
      } else {
        rows.push([
          i + 1,
          m.memberCode || '',
          formattedName,
          m.gender,
          m.age,
          m.chapel,
          m.phone || '',
          pledged,
          mType,
          remarks
        ]);
      }
    });

    const lastCol = headerRow.length - 1;
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } }
    ];
    ws['!cols'] = showStatusCol
      ? [
          { wch: 6 },
          { wch: 22 },
          { wch: 28 },
          { wch: 6 },
          { wch: 7 },
          { wch: 15 },
          { wch: 15 },
          { wch: 13 },
          { wch: 13 },
          { wch: 13 },
          { wch: 18 }
        ]
      : [
          { wch: 6 },
          { wch: 22 },
          { wch: 28 },
          { wch: 6 },
          { wch: 7 },
          { wch: 15 },
          { wch: 15 },
          { wch: 13 },
          { wch: 13 },
          { wch: 18 }
        ];
    let sName = safeExcelSheetName(g.chapel, gIdx);
    if (usedSheetNames.has(sName)) sName = safeExcelSheetName(`${g.chapel}_${gIdx + 1}`, gIdx);
    usedSheetNames.add(sName);
    XLSX.utils.book_append_sheet(wb, ws, sName);
  });

  const safeCh = chapel ? `_${chapel.replace(/\s+/g, '_')}` : '_ሁሉም_ቻፕሎች';
  const ageFile = inclusiveAge ? '20_እና_በላይ' : 'ከ20_በላይ';
  const statusFile =
    statusFilter === 'all'
      ? 'የተካተቱና_ያልተካተቱ'
      : statusFilter === 'included'
        ? 'የተካተቱ'
        : 'ያልተካተቱ';
  XLSX.writeFile(wb, `${ageFile}_${statusFile}${safeCh}_${year}.xlsx`);
}

export function exportNonIncludedOver20ToWord(params: {
  year: string;
  groups: NonIncludedChapelGroup[];
  chapel?: string | null;
  inclusiveAge?: boolean;
  statusFilter?: OverAgeStatusFilter;
  overrideRowsByChapel?: Record<string, NonIncludedMemberRow[]>;
  nameScriptMode?: NameScriptMode;
}): void {
  const {
    year,
    groups,
    chapel,
    inclusiveAge = false,
    statusFilter = 'excluded',
    overrideRowsByChapel,
    nameScriptMode = 'en'
  } = params;
  const ageLabel = inclusiveAge ? '20 ዓመትና በላይ' : 'ከ20 ዓመት በላይ';
  const showStatusCol = statusFilter !== 'excluded';

  const summaryHtml =
    groups.length > 1
      ? `
    <div style="margin-bottom:18px;">
      <h2>${escapeHtml(buildOver20Title(year, null, inclusiveAge, statusFilter))} — ማጠቃለያ</h2>
      <table>
        <thead>
          <tr>
            <th>ተ.ቁ</th>
            <th>ቻፕል</th>
            <th>${escapeHtml(ageLabel)} ጠቅላላ</th>
            <th>የተካተቱ</th>
            <th>ያልተካተቱ</th>
            <th>ወንድ (ያልተካተቱ)</th>
            <th>ሴት (ያልተካተቱ)</th>
            <th>ሽፋን %</th>
          </tr>
        </thead>
        <tbody>
          ${groups
            .map((g, i) => {
              const pct = g.totalAgeEligible > 0 ? `${((g.includedCount / g.totalAgeEligible) * 100).toFixed(1)}%` : '0.0%';
              return `
          <tr>
            <td style="text-align:center;">${i + 1}</td>
            <td><strong>${escapeHtml(g.chapel)}</strong></td>
            <td style="text-align:right;"><strong>${g.totalAgeEligible}</strong></td>
            <td style="text-align:right;color:#065f46;"><strong>${g.includedCount}</strong></td>
            <td style="text-align:right;color:#9f1239;"><strong>${g.excludedCount}</strong></td>
            <td style="text-align:right;">${g.maleCount}</td>
            <td style="text-align:right;">${g.femaleCount}</td>
            <td style="text-align:right;">${pct}</td>
          </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`
      : '';

  const sectionsHtml = groups
    .map((g, idx) => {
      const memberRows = overrideRowsByChapel?.[g.chapel] ?? getExportRowsForGroup(g, statusFilter);
      return `
    <div style="${idx > 0 || groups.length > 1 ? 'page-break-before: always;' : ''}">
      <h2>${escapeHtml(buildOver20Title(year, g.chapel, inclusiveAge, statusFilter))}</h2>
      <p style="font-size:11px;margin:0 0 8px 0;color:#334155;">
        ${escapeHtml(ageLabel)} ጠቅላላ: <strong>${g.totalAgeEligible}</strong> &nbsp;|&nbsp;
        የተካተቱ: <strong style="color:#065f46;">${g.includedCount}</strong> &nbsp;|&nbsp;
        ያልተካተቱ: <strong style="color:#9f1239;">${g.excludedCount}</strong> (ወንድ: ${g.maleCount}፣ ሴት: ${g.femaleCount})
      </p>
      <table>
        <thead>
          <tr>
            <th style="width:5%;">ተ.ቁ</th>
            <th style="width:15%;">መለያ ኮድ</th>
            <th style="width:${showStatusCol ? '20%' : '24%'};">ስም</th>
            <th style="width:5%;">ፆታ</th>
            <th style="width:5%;">ዕድሜ</th>
            <th style="width:12%;">ስልክ ቁጥር</th>
            ${showStatusCol ? '<th style="width:10%;">ሁኔታ</th>' : ''}
            <th style="width:9%;">ቃል የተገባ</th>
            <th style="width:8%;">አዲስ/ነባር</th>
            <th style="width:${showStatusCol ? '11%' : '14%'};">ምርመራ</th>
          </tr>
        </thead>
        <tbody>
          ${memberRows
            .map((m, i) => {
              const incBg = m.isIncluded && showStatusCol ? 'background:#ecfdf5;' : '';
              const statusCell = showStatusCol
                ? `<td style="text-align:center;font-weight:bold;color:${m.isIncluded ? '#065f46' : '#9f1239'};">${
                    m.isIncluded ? 'ተካቷል' : 'አልተካተተም'
                  }</td>`
                : '';
              const pledgedStr =
                m.isIncluded && m.pledgedAmount !== undefined && m.pledgedAmount !== ''
                  ? escapeHtml(String(m.pledgedAmount))
                  : '&nbsp;';
              const typeStr = m.isIncluded ? escapeHtml(formatMemberTypeAm(m.memberType)) || '&nbsp;' : '&nbsp;';
              const remStr = m.isIncluded ? escapeHtml(m.partnerRemarks || '') || '&nbsp;' : '&nbsp;';
              return `
          <tr style="${incBg}">
            <td style="text-align:center;">${i + 1}</td>
            <td style="font-size:9px;">${escapeHtml(m.memberCode || '')}</td>
            <td>${escapeHtml(formatNameForScriptMode(m.memberName, nameScriptMode))}</td>
            <td style="text-align:center;">${escapeHtml(m.gender)}</td>
            <td style="text-align:center;">${m.age}</td>
            <td>${escapeHtml(m.phone || '')}</td>
            ${statusCell}
            <td style="text-align:right;">${pledgedStr}</td>
            <td style="text-align:center;">${typeStr}</td>
            <td>${remStr}</td>
          </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
    })
    .join('');

  const html = `
<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(buildOver20Title(year, chapel, inclusiveAge, statusFilter))}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: 'Nyala', 'Ebrima', 'Noto Sans Ethiopic', Arial, sans-serif; color: #0f172a; margin: 0; }
    h2 { text-align: center; color: #1e3a8a; font-size: 14px; margin: 0 0 8px 0; border-bottom: 2px solid #1e3a8a; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; font-size: 10px; }
    th { background: #1e3a8a; color: #ffffff; border: 1px solid #1e3a8a; padding: 5px 4px; font-weight: bold; }
    td { border: 1px solid #64748b; padding: 4px 4px; height: 19px; }
  </style>
</head>
<body>
  ${summaryHtml}
  ${sectionsHtml}
</body>
</html>`.trim();

  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeCh = chapel ? `_${chapel.replace(/\s+/g, '_')}` : '_ሁሉም_ቻፕሎች';
  const ageFile = inclusiveAge ? '20_እና_በላይ' : 'ከ20_በላይ';
  const statusFile =
    statusFilter === 'all'
      ? 'የተካተቱና_ያልተካተቱ'
      : statusFilter === 'included'
        ? 'የተካተቱ'
        : 'ያልተካተቱ';
  a.href = url;
  a.download = `${ageFile}_${statusFile}${safeCh}_${year}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

