import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Fingerprint,
  ShieldCheck,
  Smartphone,
  Trash2,
  X
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  BiometricAccountRef,
  BiometricSupportStatus,
  StoredBiometricCredential,
  checkBiometricSupport,
  enrollBiometricCredential,
  getCredentialsForAccount,
  removeBiometricCredential,
  verifyBiometricAssertion
} from '../utils/biometricAuth';

interface FingerprintSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: BiometricAccountRef;
}

export const FingerprintSecurityModal: React.FC<FingerprintSecurityModalProps> = ({
  isOpen,
  onClose,
  account
}) => {
  const { t } = useLanguage();
  const [support, setSupport] = useState<BiometricSupportStatus | null>(null);
  const [creds, setCreds] = useState<StoredBiometricCredential[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const refreshState = useCallback(async () => {
    setCreds(getCredentialsForAccount(account.accountKey));
    const s = await checkBiometricSupport();
    setSupport(s);
  }, [account.accountKey]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setConfirmDeleteId(null);
    void refreshState();
  }, [isOpen, refreshState]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleEnroll = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await enrollBiometricCredential(account);
    setBusy(false);
    if (res.ok) {
      setCreds(getCredentialsForAccount(account.accountKey));
      setSuccessMsg(
        t(
          '✓ የጣት አሻራዎ በተሳካ ሁኔታ ተመዝግቧል! ከአሁን በኋላ ወደዚህ ገጽ በጣት አሻራዎ ወይም በPIN መግባት ይችላሉ።',
          '✓ Fingerprint registered! You can now sign in to this page with fingerprint or PIN.'
        )
      );
    } else {
      setErrorMsg(t(res.errorAm || 'ምዝገባ አልተሳካም።', res.errorEn || 'Enrollment failed.'));
    }
  };

  const handleTestVerify = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await verifyBiometricAssertion(creds);
    setBusy(false);
    if (res.ok) {
      setCreds(getCredentialsForAccount(account.accountKey));
      setSuccessMsg(
        t('✓ የጣት አሻራዎ በትክክል ተረጋግጧል!', '✓ Fingerprint verified successfully!')
      );
    } else if (!res.cancelled) {
      setErrorMsg(t(res.errorAm || 'ማረጋገጫ አልተሳካም።', res.errorEn || 'Verification failed.'));
    }
  };

  const handleDelete = (credId: string) => {
    removeBiometricCredential(credId);
    setCreds(getCredentialsForAccount(account.accountKey));
    setConfirmDeleteId(null);
    setSuccessMsg(
      t(
        'የጣት አሻራ መግቢያ ተወግዷል። በPIN መግባት ይቀጥላል።',
        'Fingerprint sign-in removed. PIN sign-in continues to work.'
      )
    );
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-indigo-950 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <Fingerprint className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                {t('የጣት አሻራ መግቢያ (በአማራጭ)', 'Fingerprint Sign-In (Optional)')}
              </h3>
              <p className="text-[11px] text-blue-100/85 truncate">{account.displayLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer shrink-0"
            aria-label={t('ዝጋ', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Device readiness note */}
          {support && (!support.supported || !support.platformAvailable) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{t(support.reasonAm || '', support.reasonEn || '')}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-800 shrink-0 mt-0.5" />
            <span>
              {t(
                'የጣት አሻራዎ መረጃ በስልክዎ ወይም ኮምፒውተርዎ ደህንነት ቺፕ ውስጥ ብቻ ይቀመጣል። ወደ ኢንተርኔት ወይም ዳታቤዝ አይላክም። ሁልጊዜም በPIN መግባት ይችላሉ።',
                'Your fingerprint stays exclusively inside your device security chip and is never sent to the server. PIN sign-in always remains available.'
              )}
            </span>
          </div>

          {/* Registered Fingerprint List */}
          {creds.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-800">
                {t('በዚህ መሣሪያ ላይ የተመዘገበ የጣት አሻራ', 'Registered on this device')}
              </div>
              {creds.map((c) => (
                <div
                  key={c.credentialId}
                  className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/60 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-emerald-950 truncate">
                        {c.deviceLabel}
                      </div>
                      <div className="text-[10px] text-emerald-800 font-semibold">
                        {t('ተመዝግቧል:', 'Added:')} {new Date(c.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  {confirmDeleteId === c.credentialId ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDelete(c.credentialId)}
                        className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold cursor-pointer"
                      >
                        {t('አስወግድ', 'Remove')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 rounded-lg bg-slate-200 text-slate-800 text-[10px] font-bold cursor-pointer"
                      >
                        {t('ተው', 'No')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.credentialId)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer shrink-0"
                      title={t('የጣት አሻራ አስወግድ', 'Remove fingerprint')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleEnroll}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition-colors"
            >
              <Fingerprint className="w-4 h-4" />
              <span>
                {busy
                  ? t('በመጠበቅ ላይ...', 'Waiting...')
                  : creds.length > 0
                    ? t('የጣት አሻራ አድስ', 'Update Fingerprint')
                    : t('የጣት አሻራ መዝግብ', 'Register Fingerprint')}
              </span>
            </button>
            {creds.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={handleTestVerify}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{t('ሙከራ አረጋግጥ', 'Test')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
