import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  Phone,
  Server,
  ShieldCheck,
  Smartphone,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { useI18n } from '../i18n/I18nContext';

import { AuthUser, SmsVerificationConfig, WebsitePlatformSettings } from '../types/workflow';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'register';
  onClose: () => void;
  onAuthenticated: (user: AuthUser, token: string) => Promise<void>;
}

interface LoginChallengeState {
  challengeToken: string;
  methods: ('totp' | 'phone')[];
  activeMethod: 'totp' | 'phone';
  maskedPhone?: string;
  provider?: string;
  smsDispatched?: boolean;
  smsError?: string;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode = 'login',
  onClose,
  onAuthenticated,
}) => {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [registerOtpCode, setRegisterOtpCode] = useState('');
  const [registerOtpSentTo, setRegisterOtpSentTo] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);

  const [challenge, setChallenge] = useState<LoginChallengeState | null>(null);
  const [challengeCode, setChallengeCode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [hasSuperAdmin, setHasSuperAdmin] = useState<boolean | null>(null);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [smsConfig, setSmsConfig] = useState<SmsVerificationConfig | null>(null);
  const [platformName, setPlatformName] = useState('A2U');
  const [providers,setProviders]=useState({google:false,firebase:false});

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setInfoNotice(null);
      setChallenge(null);
      setChallengeCode('');
      setRegisterOtpSentTo(null);
      setRegisterOtpCode('');
      fetch('/api/auth/providers',{credentials:'include'}).then(r=>r.json()).then(v=>setProviders({google:v.google===true,firebase:v.firebase===true})).catch(()=>setProviders({google:false,firebase:false}));
      fetch('/api/platform/public')
        .then((r) => r.json())
        .then(
          (data: {
            hasSuperAdmin?: boolean;
            settings?: {
              registrationEnabled?: boolean;
              smsVerification?: SmsVerificationConfig;
              websiteSettings?: WebsitePlatformSettings;
            };
          }) => {
            setHasSuperAdmin(Boolean(data.hasSuperAdmin));
            setRegistrationEnabled(data.settings?.registrationEnabled !== false);
            setSmsConfig(data.settings?.smsVerification ?? null);
            const brand = data.settings?.websiteSettings?.platformName?.trim();
            if (brand) setPlatformName(brand);
          }
        )
        .catch(() => {
          // Ignore network probe failures
        });
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const requireSmsOnRegister = Boolean(smsConfig?.enabled && smsConfig?.requireOnRegister);
  const smsProviderLabel = smsConfig?.provider === 'twilio' ? 'Twilio' : 'Verify.mn';

  const handleSendRegisterOtp = async () => {
    setError(null);
    setInfoNotice(null);
    if (!phone.trim()) {
      setError('Enter your mobile phone number with country code first.');
      return;
    }
    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/phone/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'register', phone: phone.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        maskedPhone?: string;
        provider?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not send verification SMS.');
        return;
      }
      setRegisterOtpSentTo(data.maskedPhone || phone.trim());
      setInfoNotice(`SMS verification code sent to ${data.maskedPhone || phone.trim()} via ${data.provider === 'twilio' ? 'Twilio' : 'Verify.mn'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification SMS.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSendLoginSmsOtp = async () => {
    if (!challenge) return;
    setError(null);
    setInfoNotice(null);
    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/phone/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'login', challengeToken: challenge.challengeToken }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        maskedPhone?: string;
        provider?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Failed to dispatch login SMS code.');
        return;
      }
      setChallenge((prev) => (prev ? { ...prev, smsDispatched: true, smsError: undefined } : prev));
      setInfoNotice(`SMS verification code sent to ${data.maskedPhone || challenge.maskedPhone} via ${data.provider === 'twilio' ? 'Twilio' : 'Verify.mn'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send login SMS code.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyChallengeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'A2U' },
        body: JSON.stringify({
          challengeToken: challenge.challengeToken,
          method: challenge.activeMethod,
          code: challengeCode.trim(),
        }),
      });
      const data = (await res.json()) as {
        user?: AuthUser;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.user || !data.token) {
        setError(data.error || 'Invalid verification code. Please try again.');
        setLoading(false);
        return;
      }
      await onAuthenticated(data.user, data.token);
      setPassword('');
      setChallenge(null);
      setChallengeCode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoNotice(null);
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        mode === 'register'
          ? {
              name: name.trim(),
              email: email.trim(),
              password,
              preferredLocale: locale,
              ...(phone.trim() ? { phone: phone.trim() } : {}),
              ...(registerOtpCode.trim() ? { otpCode: registerOtpCode.trim() } : {}),
            }
          : { email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'A2U' },
        body: JSON.stringify(body),
      });

      const data = (await res.json()) as {
        user?: AuthUser;
        token?: string;
        error?: string;
        requiresVerification?: boolean;
        challengeToken?: string;
        methods?: ('totp' | 'phone')[];
        maskedPhone?: string;
        provider?: string;
        smsDispatched?: boolean;
        smsError?: string;
      };

      if (res.ok && data.requiresVerification && data.challengeToken && Array.isArray(data.methods) && data.methods.length > 0) {
        const defaultMethod: 'totp' | 'phone' = data.methods.includes('totp') ? 'totp' : 'phone';
        setChallenge({
          challengeToken: data.challengeToken,
          methods: data.methods,
          activeMethod: defaultMethod,
          maskedPhone: data.maskedPhone,
          provider: data.provider,
          smsDispatched: data.smsDispatched,
          smsError: data.smsError,
        });
        if (data.smsError) {
          setError(data.smsError);
        } else if (data.smsDispatched && data.maskedPhone) {
          setInfoNotice(`SMS verification code sent to ${data.maskedPhone}.`);
        }
        setLoading(false);
        return;
      }

      if (!res.ok || !data.user || !data.token) {
        setError(data.error || 'Authentication failed. Please check your details.');
        setLoading(false);
        return;
      }

      await onAuthenticated(data.user, data.token);
      setPassword('');
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to reach the authentication server. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (providers.google) { window.location.assign('/api/auth/google/start'); return; }
    setError(null);
    setInfoNotice(null);
    setLoading(true);
    try {
      const { firebaseAuth, googleAuthProvider } = await import('../lib/firebase');
      const cred = await signInWithPopup(firebaseAuth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/firebase', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'A2U' },
        body: JSON.stringify({ idToken, preferredLocale: locale }),
      });
      const data = (await res.json()) as {
        user?: AuthUser;
        token?: string;
        error?: string;
        requiresVerification?: boolean;
        challengeToken?: string;
        methods?: ('totp' | 'phone')[];
        maskedPhone?: string;
        provider?: string;
        smsDispatched?: boolean;
        smsError?: string;
      };
      if (res.ok && data.requiresVerification && data.challengeToken && Array.isArray(data.methods) && data.methods.length > 0) {
        const defaultMethod: 'totp' | 'phone' = data.methods.includes('totp') ? 'totp' : 'phone';
        setChallenge({
          challengeToken: data.challengeToken,
          methods: data.methods,
          activeMethod: defaultMethod,
          maskedPhone: data.maskedPhone,
          provider: data.provider,
          smsDispatched: data.smsDispatched,
          smsError: data.smsError,
        });
        setLoading(false);
        return;
      }
      if (!res.ok || !data.user || !data.token) {
        setError(data.error || 'Google sign-in failed.');
        setLoading(false);
        return;
      }
      await onAuthenticated(data.user, data.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        data-testid="auth-modal"
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
              {challenge ? (
                <KeyRound className="w-4 h-4" />
              ) : mode === 'login' ? (
                <LogIn className="w-4 h-4" />
              ) : (
                <UserPlus className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {challenge
                  ? `Verify Sign-In · ${platformName}`
                  : mode === 'login'
                  ? t('auth.signin_title')
                  : t('auth.register_title')}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {challenge
                  ? 'Complete your second-step verification to enter the workspace'
                  : t('auth.signin_sub')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Challenge Verification View (2FA TOTP / Recovery or Verify.mn / Twilio SMS) */}
        {challenge ? (
          <form onSubmit={handleVerifyChallengeSubmit} className="p-6 space-y-4">
            {challenge.methods.length > 1 && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]">
                <button
                  type="button"
                  onClick={() => {
                    setChallenge((c) => (c ? { ...c, activeMethod: 'totp' } : c));
                    setError(null);
                    setInfoNotice(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                    challenge.activeMethod === 'totp'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Authenticator App</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChallenge((c) => (c ? { ...c, activeMethod: 'phone' } : c));
                    setError(null);
                    setInfoNotice(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                    challenge.activeMethod === 'phone'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>SMS ({challenge.provider === 'twilio' ? 'Twilio' : 'Verify.mn'})</span>
                </button>
              </div>
            )}

            {challenge.activeMethod === 'totp' ? (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Authenticator 6-Digit Code or Backup Recovery Code
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={challengeCode}
                  onChange={(e) => setChallengeCode(e.target.value)}
                  placeholder="123456 or ABCD-EFGH"
                  className="w-full px-3 py-2.5 text-sm font-mono tabular-nums tracking-wider rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Open Google Authenticator, 1Password, or Authy on your device, or enter a saved recovery code.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    Verify phone: <strong className="font-mono">{challenge.maskedPhone || 'registered phone'}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={sendingOtp}
                    onClick={handleSendLoginSmsOtp}
                    className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {sendingOtp
                      ? 'Sending...'
                      : challenge.smsDispatched
                      ? 'Resend SMS'
                      : `Send Code (${challenge.provider === 'twilio' ? 'Twilio' : 'Verify.mn'})`}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  autoFocus
                  value={challengeCode}
                  onChange={(e) => setChallengeCode(e.target.value)}
                  placeholder="Enter SMS OTP code"
                  className="w-full px-3 py-2.5 text-sm font-mono tabular-nums tracking-wider rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}

            {infoNotice && (
              <div className="p-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
                {infoNotice}
              </div>
            )}

            {error && (
              <div className="p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
                {error}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setChallenge(null);
                  setChallengeCode('');
                  setError(null);
                  setInfoNotice(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-[#262D3D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="submit"
                disabled={loading || !challengeCode.trim()}
                className="flex-1 py-2.5 px-4 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Verify & Sign In
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Mode Switch */}
            <div className="px-6 pt-5">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]">
                <button
                  type="button"
                  data-testid="auth-login-tab"
                  aria-pressed={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfoNotice(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t('auth.tab.signin')}
                </button>
                <button
                  type="button"
                  data-testid="auth-register-tab"
                  aria-pressed={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setInfoNotice(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t('auth.tab.register')}
                </button>
              </div>
            </div>

            <form data-testid="auth-form" onSubmit={handleSubmit} className="p-6 space-y-4">
              {mode === 'register' && hasSuperAdmin === false && (
                <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                    Public registration creates standard member workspaces. Administrator access is provisioned explicitly via your server bootstrap token.
                  </p>
                </div>
              )}

              {mode === 'register' && hasSuperAdmin && !registrationEnabled && (
                <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
                  Public registration is currently disabled by the Super Admin.
                </div>
              )}

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('auth.name')}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      data-testid="auth-name"
                    placeholder="Alex Rivera"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    data-testid="auth-email"
                    placeholder="you@company.com"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              {mode === 'register' && requireSmsOnRegister && (
                <div className="space-y-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#0D1017]">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Mobile Number ({smsProviderLabel} Verification)
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+976 99112233"
                        className="w-full pl-8 pr-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={sendingOtp || !phone.trim()}
                      onClick={handleSendRegisterOtp}
                      className="px-3 py-2 rounded-lg text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] border border-[#2563EB]/40 hover:bg-[#2563EB]/10 disabled:opacity-50 shrink-0 cursor-pointer"
                    >
                      {sendingOtp ? 'Sending...' : registerOtpSentTo ? 'Resend' : 'Send Code'}
                    </button>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      SMS Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={registerOtpCode}
                      onChange={(e) => setRegisterOtpCode(e.target.value)}
                      placeholder="Enter code received via SMS"
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    data-testid="auth-password"
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              {infoNotice && (
                <div className="p-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
                  {infoNotice}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
                  {error}
                </div>
              )}

              <div className="p-3 rounded-lg border border-emerald-500/25 bg-emerald-500/8 flex items-start gap-2.5">
                <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  {t('auth.sync_note')}
                </p>
              </div>

              <button
                type="submit"
                data-testid="auth-submit"
                disabled={loading || (mode === 'register' && hasSuperAdmin === true && !registrationEnabled)}
                className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {mode === 'login' ? t('auth.submit_signin') : t('auth.submit_register')}
              </button>

              {(providers.google || providers.firebase) && <>
              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-200 dark:border-[#262D3D]" />
                <span className="px-2.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">or</span>
                <div className="flex-grow border-t border-slate-200 dark:border-[#262D3D]" />
              </div>

              <button
                type="button"
                disabled={loading || (mode === 'register' && hasSuperAdmin === true && !registrationEnabled)}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191F2C] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
                <span>Continue with Google</span>
              </button>
              </> }
            </form>
          </>
        )}
      </div>
    </div>
  );
};
