import { useState, type FormEvent } from 'react';
import type { UserDTO } from '@peerlink/shared-types';
import { ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../services/api';

interface AuthScreenProps {
  onAuthenticated: (user: UserDTO) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res =
        mode === 'register'
          ? await api.register({ email, password, displayName })
          : await api.login({ email, password });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-5">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-[#3B82F6]/15 p-2.5 text-[#3B82F6]">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <div>
          <h3 className="text-lg font-semibold">
            {mode === 'login' ? 'Sign in to PeerLink' : 'Create your PeerLink Identity'}
          </h3>
          <p className="text-xs text-[#9CA3AF]">
            Generates a unique <span className="font-mono">PL-XXXX-XXXX</span> peer identifier
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#0B1120] p-1 border border-[#1F2937]">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`rounded-md py-1.5 text-sm font-medium transition-colors ${
            mode === 'login' ? 'bg-[#3B82F6] text-white' : 'text-[#9CA3AF] hover:text-white'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className={`rounded-md py-1.5 text-sm font-medium transition-colors ${
            mode === 'register' ? 'bg-[#3B82F6] text-white' : 'text-[#9CA3AF] hover:text-white'
          }`}
        >
          Register
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {mode === 'register' && (
          <div>
            <label htmlFor="auth-display-name" className="block text-xs font-medium text-[#9CA3AF]">
              Display Name
            </label>
            <input
              id="auth-display-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex"
              className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-xs font-medium text-[#9CA3AF]">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@example.com"
            className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-xs font-medium text-[#9CA3AF]">
            Password
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={mode === 'register' ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Your password'}
            className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[#F87171]/30 bg-[#F87171]/10 px-3 py-2 text-xs text-[#F87171]"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-lg bg-[#3B82F6] px-4 py-2 text-sm font-medium text-white hover:bg-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#3B82F6] disabled:opacity-60"
        >
          {submitting
            ? 'Working...'
            : mode === 'login'
              ? 'Sign In'
              : 'Create PeerLink Account'}
        </button>
      </form>
    </div>
  );
}
