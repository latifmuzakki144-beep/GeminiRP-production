import React, { useState, useEffect, useMemo } from 'react';
import { LogIn, KeyRound, Sparkles, ArrowRight, Shield, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface LoginScreenProps {
  onLogin: (key: string) => void;
  error?: string | null;
}

// --- Subtle animated aurora background (pure CSS, no heavy GPU cost) ---
const AuroraBackground: React.FC = () => {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {/* Mesh gradient blobs */}
      <motion.div
        className="absolute -top-40 -left-40 w-[600px] h-[600px] rounded-full blur-[120px] opacity-30"
        style={{ background: 'radial-gradient(circle, #8b5cf6, transparent 70%)' }}
        animate={{ x: [0, 60, 0], y: [0, 40, 0], scale: [1, 1.1, 1] }}
        transition={{ duration: 20, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute top-1/3 -right-40 w-[500px] h-[500px] rounded-full blur-[120px] opacity-25"
        style={{ background: 'radial-gradient(circle, #3b82f6, transparent 70%)' }}
        animate={{ x: [0, -50, 0], y: [0, 60, 0], scale: [1, 1.15, 1] }}
        transition={{ duration: 25, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute -bottom-40 left-1/3 w-[550px] h-[550px] rounded-full blur-[120px] opacity-20"
        style={{ background: 'radial-gradient(circle, #ec4899, transparent 70%)' }}
        animate={{ x: [0, 40, 0], y: [0, -30, 0], scale: [1, 1.1, 1] }}
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
      />

      {/* Grid overlay for tech texture */}
      <div
        className="absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Noise overlay for grain */}
      <div
        className="absolute inset-0 opacity-[0.015] mix-blend-overlay"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
        }}
      />
    </div>
  );
};

// --- Floating particles ---
const Particles: React.FC = () => {
  const particles = useMemo(
    () =>
      Array.from({ length: 18 }).map((_, i) => ({
        id: i,
        x: Math.random() * 100,
        y: Math.random() * 100,
        size: 1 + Math.random() * 2.5,
        delay: Math.random() * 6,
        duration: 6 + Math.random() * 8,
      })),
    []
  );

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {particles.map(p => (
        <motion.div
          key={p.id}
          className="absolute rounded-full bg-white/30"
          style={{ left: `${p.x}%`, top: `${p.y}%`, width: p.size, height: p.size }}
          animate={{ y: [0, -30, 0], opacity: [0, 0.6, 0] }}
          transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: 'easeInOut' }}
        />
      ))}
    </div>
  );
};

const LoginScreen: React.FC<LoginScreenProps> = ({ onLogin, error }) => {
  const [keyInput, setKeyInput] = useState('');
  const [isHovering, setIsHovering] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Auto-focus on mount
  useEffect(() => {
    const t = setTimeout(() => {
      document.getElementById('login-key-input')?.focus();
    }, 600);
    return () => clearTimeout(t);
  }, []);

  const handleRandomKey = () => {
    const randomKey = Array.from({ length: 4 }, () =>
      Math.random().toString(36).substring(2, 6)
    ).join('-');
    setKeyInput(randomKey);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (keyInput.trim().length > 0) {
      setIsSubmitting(true);
      onLogin(keyInput.trim());
    }
  };

  return (
    <div className="relative min-h-screen bg-[#050507] flex items-center justify-center p-4 overflow-hidden font-sans">
      <AuroraBackground />
      <Particles />

      {/* Top-left brand mark */}
      <motion.div
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.2, duration: 0.6 }}
        className="absolute top-6 left-6 flex items-center gap-2.5 z-20"
      >
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-blue-500 flex items-center justify-center shadow-lg shadow-violet-500/30">
          <span className="text-white font-bold text-lg">G</span>
        </div>
        <div className="leading-none">
          <div className="text-white font-bold tracking-tight text-sm">GeminiRP</div>
          <div className="text-[10px] text-gray-500 tracking-wider uppercase mt-0.5">v1.3 · Roleplay Hub</div>
        </div>
      </motion.div>

      {/* Feature pills (top right) */}
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.4, duration: 0.6 }}
        className="absolute top-6 right-6 hidden md:flex items-center gap-2 z-20"
      >
        {[
          { icon: <Zap size={12} />, label: 'Streaming' },
          { icon: <Shield size={12} />, label: 'Anti-Refusal' },
          { icon: <Sparkles size={12} />, label: 'Lorebook AI' },
        ].map((pill, i) => (
          <div
            key={i}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/5 backdrop-blur-md text-[11px] text-gray-400 font-medium"
          >
            <span className="text-violet-400">{pill.icon}</span>
            {pill.label}
          </div>
        ))}
      </motion.div>

      {/* Main card */}
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="relative max-w-md w-full z-10"
      >
        {/* Glow halo behind card */}
        <div
          className="absolute -inset-1 rounded-[2rem] opacity-50 blur-2xl"
          style={{
            background:
              'linear-gradient(135deg, rgba(139, 92, 246, 0.4), rgba(59, 130, 246, 0.3), rgba(236, 72, 153, 0.3))',
          }}
        />

        <div className="relative bg-gray-950/70 backdrop-blur-2xl border border-white/[0.07] rounded-[1.75rem] p-8 shadow-2xl">
          {/* Floating icon orb */}
          <motion.div
            initial={{ scale: 0, rotate: -30 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ delay: 0.3, type: 'spring', stiffness: 200, damping: 18 }}
            className="relative w-20 h-20 mx-auto mb-6"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-violet-500 via-fuchsia-500 to-blue-500 rounded-2xl shadow-xl shadow-violet-500/40" />
            <div className="absolute inset-0 bg-gradient-to-br from-violet-500 via-fuchsia-500 to-blue-500 rounded-2xl blur-md opacity-60" />
            <div className="relative w-full h-full flex items-center justify-center">
              <KeyRound size={32} className="text-white" strokeWidth={1.5} />
            </div>
            {/* Animated ring */}
            <motion.div
              className="absolute -inset-2 rounded-3xl border border-violet-400/30"
              animate={{ scale: [1, 1.08, 1], opacity: [0.5, 0.2, 0.5] }}
              transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
            />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.45 }}
            className="text-center mb-8"
          >
            <h1 className="text-[28px] font-bold text-white mb-2 tracking-tight leading-tight">
              Selamat Datang Kembali
            </h1>
            <p className="text-gray-500 text-sm leading-relaxed px-2">
              Masukkan kunci identitas untuk masuk ke ruang roleplay pribadi Anda. Riwayat dan karakter tersinkron antar perangkat.
            </p>
          </motion.div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginBottom: 16 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  className="bg-red-500/10 border border-red-500/30 text-red-400 px-4 py-3 rounded-xl text-sm font-medium flex items-start gap-2"
                >
                  <span className="text-red-400 mt-0.5">⚠</span>
                  <span>{error}</span>
                </motion.div>
              )}
            </AnimatePresence>

            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.55 }}
            >
              <label className="flex items-center justify-between text-xs font-medium text-gray-400 mb-2 ml-1">
                <span>Kunci Identifikasi</span>
                <span className="text-gray-600 font-mono">{keyInput.length}/32</span>
              </label>
              <div className="relative group">
                <input
                  id="login-key-input"
                  type="text"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                  placeholder="abcd-efgh-ijkl-mnop"
                  className="w-full bg-black/40 border border-white/[0.06] rounded-2xl px-5 py-4 pl-14 text-white focus:outline-none focus:border-violet-500/60 focus:ring-4 focus:ring-violet-500/10 transition-all font-mono tracking-wider placeholder:text-gray-700"
                />
                <div className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-600 group-focus-within:text-violet-400 transition-colors">
                  <KeyRound size={18} strokeWidth={2} />
                </div>
                {/* Focus glow */}
                <div className="absolute inset-0 rounded-2xl pointer-events-none opacity-0 group-focus-within:opacity-100 transition-opacity"
                  style={{ boxShadow: '0 0 0 1px rgba(139, 92, 246, 0.4), 0 0 24px rgba(139, 92, 246, 0.15)' }}
                />
              </div>
              <p className="text-[11px] text-gray-600 mt-2.5 ml-1 flex items-center gap-1.5">
                <span className="w-1 h-1 rounded-full bg-gray-700" />
                Hanya huruf, angka, tanda hubung, dan garis bawah
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.65 }}
              className="flex flex-col sm:flex-row gap-3 pt-1"
            >
              <button
                type="button"
                onClick={handleRandomKey}
                className="flex-1 px-5 py-3.5 rounded-2xl font-medium text-gray-300 bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] hover:border-white/10 transition-all flex items-center justify-center gap-2 group"
              >
                <Sparkles size={16} className="text-gray-500 group-hover:text-violet-400 group-hover:rotate-12 transition-all" />
                <span className="text-sm">Buat Acak</span>
              </button>
              <button
                type="submit"
                disabled={keyInput.length < 3 || isSubmitting}
                onMouseEnter={() => setIsHovering(true)}
                onMouseLeave={() => setIsHovering(false)}
                className="flex-1 relative px-5 py-3.5 rounded-2xl font-semibold text-white overflow-hidden group disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                {/* Animated gradient background */}
                <div className="absolute inset-0 bg-gradient-to-r from-violet-600 via-fuchsia-600 to-blue-600 transition-transform group-hover:scale-110 group-disabled:scale-100" />
                <div className="absolute inset-0 bg-gradient-to-r from-violet-500 via-fuchsia-500 to-blue-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                {/* Shine sweep */}
                <motion.div
                  className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent -skew-x-12"
                  animate={{ x: isHovering ? '200%' : '-200%' }}
                  transition={{ duration: 0.8, ease: 'easeInOut' }}
                />
                <span className="relative z-10 flex items-center justify-center gap-2 text-sm">
                  {isSubmitting ? (
                    <>
                      <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                        className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full"
                      />
                      Memuat...
                    </>
                  ) : (
                    <>
                      Masuk
                      <motion.div
                        animate={{ x: isHovering ? 4 : 0 }}
                        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                      >
                        <ArrowRight size={16} strokeWidth={2.5} />
                      </motion.div>
                    </>
                  )}
                </span>
              </button>
            </motion.div>
          </form>

          {/* Footer hint */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.85 }}
            className="mt-7 pt-6 border-t border-white/[0.05] text-center"
          >
            <p className="text-[11px] text-gray-600 leading-relaxed">
              Tidak punya kunci? Gunakan <button type="button" onClick={handleRandomKey} className="text-violet-400 hover:text-violet-300 underline underline-offset-2 transition">Buat Acak</button> untuk membuat kunci baru.
              <br />
              Simpan kunci Anda di tempat aman untuk masuk kembali di perangkat lain.
            </p>
          </motion.div>
        </div>
      </motion.div>

      {/* Bottom version + tagline */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1 }}
        className="absolute bottom-6 left-0 right-0 text-center z-20"
      >
        <p className="text-[10px] text-gray-700 tracking-widest uppercase">
          Immersive Roleplay · Streaming Responses · Smart Lorebook
        </p>
      </motion.div>
    </div>
  );
};

export default LoginScreen;
