import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { AuthUser, SmsVerificationProvider } from '../types/workflow';
import { fetchJsonSafe } from '../utils/apiClient';
import { isSafeBrowserAssetUrl } from '../utils/siteBranding';

interface ProfileViewProps {
  authToken: string;
  currentUser: AuthUser;
  twoFactorModuleEnabled?: boolean;
  smsEnabled?: boolean;
  smsProvider?: SmsVerificationProvider;
  onUserUpdated: (user: AuthUser) => void;
}

const MAX_AVATAR_BYTES = 400 * 1024;
const ALLOWED_AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  authToken,
  currentUser,
  twoFactorModuleEnabled = true,
  smsEnabled = false,
  smsProvider = 'verify_mn',
  onUserUpdated,
}) => {
  // Profile details state
  const [name, setName] = useState(currentUser.name);
  const [jobTitle, setJobTitle] = useState(currentUser.jobTitle ?? '');
  const [bio, setBio] = useState(currentUser.bio ?? '');
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl ?? '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Phone verification state
  const [phone, setPhone] = useState(currentUser.phone ?? '');
  const [phoneCode, setPhoneCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [sendingPhoneCode, setSendingPhoneCode] = useState(false);
  const [verifyingPhone, setVerifyingPhone] = useState(false);
  const [phoneNotice, setPhoneNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Two-Factor Authenticator state
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUri: string;
    issuer: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [disableModeOpen, setDisableModeOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableTotpCode, setDisableTotpCode] = useState('');
  const [busy2fa, setBusy2fa] = useState(false);
  const [twoFaNotice, setTwoFaNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setName(currentUser.name);
    setJobTitle(currentUser.jobTitle ?? '');
    setBio(currentUser.bio ?? '');
    setAvatarUrl(currentUser.avatarUrl ?? '');
    setPhone(currentUser.phone ?? '');
  }, [currentUser]);

  const safeAvatar = isSafeBrowserAssetUrl(avatarUrl);
  const providerLabel = smsProvider === 'twilio' ? 'Twilio' : 'Verify.mn';

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_AVATAR_TYPES.has(file.type.toLowerCase())) {
      setProfileNotice({ type: 'error', text: 'Upload a PNG, JPG, or WEBP profile image.' });
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setProfileNotice({ type: 'error', text: 'Profile image must be 400 KB or smaller.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
        setProfileNotice(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setProfileNotice({ type: 'error', text: 'Display name must be at least 2 characters.' });
      return;
    }
    setSavingProfile(true);
    try {
      const { data } = await fetchJsonSafe<{ user: AuthUser }>(
        '/api/profile',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            name: trimmedName,
            jobTitle: jobTitle.trim(),
            bio: bio.trim(),
            avatarUrl: avatarUrl.trim(),
            phone: phone.trim(),
          }),
        },
        { retries: 0 }
      );
      onUserUpdated(data.user);
      setProfileNotice({ type: 'success', text: 'Profile information saved.' });
    } catch (err) {
      setProfileNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save profile details.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePhoneOnly = async () => {
    setPhoneNotice(null);
    setSavingProfile(true);
    try {
      const { data } = await fetchJsonSafe<{ user: AuthUser }>(
        '/api/profile',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ phone: phone.trim() }),
        },
        { retries: 0 }
      );
      onUserUpdated(data.user);
      setPhoneNotice({ type: 'success', text: 'Phone number updated on your account.' });
    } catch (err) {
      setPhoneNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update phone number.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendPhoneCode = async () => {
    setPhoneNotice(null);
    if (!phone.trim()) {
      setPhoneNotice({ type: 'error', text: 'Enter your mobile number with country code first.' });
      return;
    }
    setSendingPhoneCode(true);
    try {
      const { data } = await fetchJsonSafe<{ ok: boolean; maskedPhone: string; provider: string }>(
        '/api/profile/phone/send-code',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ phone: phone.trim() }),
        },
        { retries: 0 }
      );
      setCodeSentTo(data.maskedPhone);
      setPhoneNotice({
        type: 'success',
        text: `Verification code sent to ${data.maskedPhone} via ${data.provider === 'twilio' ? 'Twilio' : 'Verify.mn'}.`,
      });
    } catch (err) {
      setPhoneNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to dispatch SMS code.',
      });
    } finally {
      setSendingPhoneCode(false);
    }
  };

  const handleVerifyPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneNotice(null);
    if (!phoneCode.trim()) {
      setPhoneNotice({ type: 'error', text: 'Enter the verification code sent to your phone.' });
      return;
    }
    setVerifyingPhone(true);
    try {
      const { data } = await fetchJsonSafe<{ user: AuthUser }>(
        '/api/profile/phone/verify',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ phone: phone.trim(), code: phoneCode.trim() }),
        },
        { retries: 0 }
      );
      onUserUpdated(data.user);
      setPhoneCode('');
      setCodeSentTo(null);
      setPhoneNotice({ type: 'success', text: 'Mobile phone verified and active for login checks.' });
    } catch (err) {
      setPhoneNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid SMS verification code.',
      });
    } finally {
      setVerifyingPhone(false);
    }
  };

  const handleBegin2faSetup = async () => {
    setTwoFaNotice(null);
    setRecoveryCodes(null);
    setBusy2fa(true);
    try {
      const { data } = await fetchJsonSafe<{
        secret: string;
        otpauthUri: string;
        issuer: string;
      }>(
        '/api/profile/2fa/setup',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        },
        { retries: 0 }
      );
      const qrDataUrl = await QRCode.toDataURL(data.otpauthUri, {
        width: 192,
        margin: 1,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      setSetupData({ ...data, qrDataUrl });
      setTotpConfirmCode('');
    } catch (err) {
      setTwoFaNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not initialize authenticator setup.',
      });
    } finally {
      setBusy2fa(false);
    }
  };

  const handleConfirm2faEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaNotice(null);
    if (!totpConfirmCode.trim()) {
      setTwoFaNotice({ type: 'error', text: 'Enter the 6-digit code from your authenticator app.' });
      return;
    }
    setBusy2fa(true);
    try {
      const { data } = await fetchJsonSafe<{ user: AuthUser; recoveryCodes: string[] }>(
        '/api/profile/2fa/enable',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ code: totpConfirmCode.trim() }),
        },
        { retries: 0 }
      );
      onUserUpdated(data.user);
      setSetupData(null);
      setTotpConfirmCode('');
      setRecoveryCodes(data.recoveryCodes);
      setTwoFaNotice({
        type: 'success',
        text: 'Two-Factor Authenticator is now active. Save your one-time recovery codes below.',
      });
    } catch (err) {
      setTwoFaNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid authenticator verification code.',
      });
    } finally {
      setBusy2fa(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaNotice(null);
    if (!disablePassword.trim() && !disableTotpCode.trim()) {
      setTwoFaNotice({
        type: 'error',
        text: 'Enter your current password or a 6-digit authenticator code to disable 2FA.',
      });
      return;
    }
    setBusy2fa(true);
    try {
      const { data } = await fetchJsonSafe<{ user: AuthUser }>(
        '/api/profile/2fa/disable',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            password: disablePassword || undefined,
            code: disableTotpCode || undefined,
          }),
        },
        { retries: 0 }
      );
      onUserUpdated(data.user);
      setDisableModeOpen(false);
      setDisablePassword('');
      setDisableTotpCode('');
      setRecoveryCodes(null);
      setTwoFaNotice({ type: 'success', text: 'Two-Factor Authenticator has been disabled.' });
    } catch (err) {
      setTwoFaNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to disable Two-Factor Authenticator.',
      });
    } finally {
      setBusy2fa(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordNotice(null);
    if (newPassword.length < 6) {
      setPasswordNotice({ type: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordNotice({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setSavingPassword(true);
    try {
      await fetchJsonSafe<{ updated: boolean }>(
        '/api/profile/password',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ currentPassword, newPassword }),
        },
        { retries: 0 }
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordNotice({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPasswordNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update password.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const copyText = (text: string, onDone: (val: boolean) => void) => {
    void navigator.clipboard.writeText(text).then(() => {
      onDone(true);
      window.setTimeout(() => onDone(false), 1800);
    });
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-[#242B3A] pb-5">
          <div className="flex items-center gap-4 min-w-0">
            {safeAvatar ? (
              <img
                src={safeAvatar}
                alt={currentUser.name}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-[#262D3D] shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] border border-[#2563EB]/25 flex items-center justify-center text-lg font-bold shrink-0">
                {getInitials(currentUser.name)}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
                {currentUser.name}
              </h1>
              <p data-no-translate className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {currentUser.email}
                {currentUser.jobTitle ? ` · ${currentUser.jobTitle}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] font-medium">
                <span className="text-slate-600 dark:text-slate-300 capitalize">
                  Role: {currentUser.role.replace('_', ' ')}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className={currentUser.twoFactorEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>
                  2FA {currentUser.twoFactorEnabled ? 'Active' : 'Off'}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className={currentUser.phoneVerified ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>
                  Phone {currentUser.phoneVerified ? 'Verified' : 'Unverified'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Profile Information + Password */}
          <div className="lg:col-span-7 space-y-6">
            <form
              onSubmit={handleSaveProfile}
              className="rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-slate-100 dark:border-[#202736] pb-3">
                <User className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Profile Information & Avatar
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Customize how your name, role title, and profile photo appear across workflows.
                  </p>
                </div>
              </div>

              {/* Avatar editor */}
              <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017]">
                {safeAvatar ? (
                  <img
                    src={safeAvatar}
                    alt="Profile preview"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-[#262D3D] shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] border border-[#2563EB]/25 flex items-center justify-center text-base font-bold shrink-0">
                    {getInitials(name || currentUser.name)}
                  </div>
                )}

                <div className="flex-1 min-w-[200px] space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Photo</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleAvatarUpload}
                        className="sr-only"
                      />
                    </label>
                    {avatarUrl && (
                      <button
                        type="button"
                        onClick={() => setAvatarUrl('')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#283042] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    placeholder={
                      avatarUrl.startsWith('data:')
                        ? 'Uploaded image stored · paste https:// URL to replace'
                        : 'Or paste image URL (https://...)'
                    }
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Job Title / Team Role
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="Automation Engineer"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Bio / Notes
                </label>
                <textarea
                  rows={3}
                  maxLength={320}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Short description of your automation focus..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              {profileNotice && (
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    profileNotice.type === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {profileNotice.text}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-55 cursor-pointer"
                >
                  {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Profile
                </button>
              </div>
            </form>

            {/* Change Password */}
            <form
              onSubmit={handleChangePassword}
              className="rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-slate-100 dark:border-[#202736] pb-3">
                <Lock className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Password Security
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Rotate your workspace password at any time.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Current Password
                  </label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              {passwordNotice && (
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    passwordNotice.type === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {passwordNotice.text}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-[#283042] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] disabled:opacity-55 cursor-pointer"
                >
                  {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Update Password
                </button>
              </div>
            </form>
          </div>

          {/* Right Column: Two-Factor Authenticator + Phone SMS Verification */}
          <div className="lg:col-span-5 space-y-6">
            {/* Two-Factor Authenticator Card */}
            <div className="rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-[#202736] pb-3">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Two-Factor Authenticator (2FA)
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Protect your sign-in with Google Authenticator, 1Password, or Authy (TOTP).
                    </p>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-semibold shrink-0 ${
                    currentUser.twoFactorEnabled
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {currentUser.twoFactorEnabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>

              {twoFaNotice && (
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    twoFaNotice.type === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {twoFaNotice.text}
                </div>
              )}

              {/* Recovery codes display immediately after activation */}
              {recoveryCodes && recoveryCodes.length > 0 && (
                <div className="p-3.5 rounded-lg border border-amber-500/40 bg-amber-500/10 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      One-Time Backup Recovery Codes
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(recoveryCodes.join('\n'), setCopiedRecovery)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 dark:text-amber-200 hover:underline cursor-pointer"
                    >
                      {copiedRecovery ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedRecovery ? 'Copied' : 'Copy All'}
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-200/90">
                    Store these codes somewhere safe. Each code can sign you in once if you lose your authenticator device.
                  </p>
                  <div
                    data-no-translate
                    className="grid grid-cols-2 gap-1.5 font-mono text-xs tabular-nums"
                  >
                    {recoveryCodes.map((rc) => (
                      <div
                        key={rc}
                        className="px-2.5 py-1.5 rounded border border-amber-500/25 bg-white/80 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 text-center"
                      >
                        {rc}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {currentUser.twoFactorEnabled ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 p-3 rounded-lg border border-emerald-500/25 bg-emerald-500/8">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Authenticator verification is required whenever you sign in.</span>
                  </div>

                  {!disableModeOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDisableModeOpen(true);
                        setTwoFaNotice(null);
                      }}
                      className="px-3.5 py-2 rounded-lg text-xs font-medium border border-red-500/35 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                    >
                      Disable Two-Factor Authenticator
                    </button>
                  ) : (
                    <form
                      onSubmit={handleDisable2fa}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] space-y-3"
                    >
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Confirm with your current password or a 6-digit code from your authenticator app:
                      </p>
                      <input
                        type="password"
                        value={disablePassword}
                        onChange={(e) => setDisablePassword(e.target.value)}
                        placeholder="Current password"
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      />
                      <input
                        type="text"
                        value={disableTotpCode}
                        onChange={(e) => setDisableTotpCode(e.target.value)}
                        placeholder="Or 6-digit authenticator code"
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB] font-mono tabular-nums"
                      />
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => setDisableModeOpen(false)}
                          className="px-3 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busy2fa}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-55 cursor-pointer"
                        >
                          {busy2fa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Confirm Disable
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : !twoFactorModuleEnabled ? (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-amber-500" />
                  <span>Two-Factor Authenticator setup is currently turned off by the Super Admin.</span>
                </div>
              ) : setupData ? (
                <form onSubmit={handleConfirm2faEnable} className="space-y-4">
                  <div className="flex flex-col items-center gap-2 p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white">
                    <img
                      src={setupData.qrDataUrl}
                      alt="Scan this QR code with your authenticator app"
                      className="w-44 h-44 rounded"
                    />
                    <span className="text-[11px] text-slate-600 font-medium">
                      Scan with Google Authenticator, 1Password, or Authy
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Manual Setup Secret Key</span>
                      <button
                        type="button"
                        onClick={() => copyText(setupData.secret, setCopiedSecret)}
                        className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedSecret ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div
                      data-no-translate
                      className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] font-mono text-xs text-slate-800 dark:text-slate-200 break-all select-all"
                    >
                      {setupData.secret}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Enter 6-Digit Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      value={totpConfirmCode}
                      onChange={(e) => setTotpConfirmCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums tracking-widest rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSetupData(null)}
                      className="px-3 py-2 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy2fa}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-55 cursor-pointer"
                    >
                      {busy2fa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Verify & Activate 2FA
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={busy2fa}
                  onClick={handleBegin2faSetup}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-55 cursor-pointer"
                >
                  {busy2fa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Enable Two-Factor Authenticator
                </button>
              )}
            </div>

            {/* Phone & Verify.mn / Twilio SMS Verification Card */}
            <div className="rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-[#202736] pb-3">
                <div className="flex items-start gap-2.5">
                  <Phone className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Phone & SMS Verification
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Active gateway: {providerLabel}
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                    currentUser.phoneVerified
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {currentUser.phoneVerified && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {currentUser.phoneVerified ? 'Verified' : 'Unverified'}
                </span>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Mobile Number
                </label>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+976 99112233 or +1 555 0100"
                    className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB] font-mono"
                  />
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={handleSavePhoneOnly}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#283042] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] shrink-0 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              {smsEnabled ? (
                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    disabled={sendingPhoneCode || !phone.trim()}
                    onClick={handleSendPhoneCode}
                    className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-[#2563EB]/40 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 disabled:opacity-50 cursor-pointer"
                  >
                    {sendingPhoneCode && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {codeSentTo ? `Resend Code via ${providerLabel}` : `Send Verification Code via ${providerLabel}`}
                  </button>

                  {codeSentTo && (
                    <form onSubmit={handleVerifyPhoneCode} className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        value={phoneCode}
                        onChange={(e) => setPhoneCode(e.target.value)}
                        placeholder="Enter SMS code"
                        className="flex-1 min-w-0 px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="submit"
                        disabled={verifyingPhone}
                        className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-55 shrink-0 cursor-pointer"
                      >
                        {verifyingPhone ? 'Checking...' : 'Verify Phone'}
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  SMS OTP verification is currently disabled in Super Admin → Platform Modules. You can still save your phone number here.
                </p>
              )}

              {phoneNotice && (
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    phoneNotice.type === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {phoneNotice.text}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
