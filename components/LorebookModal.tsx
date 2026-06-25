
import React, { useState, useEffect, useRef } from 'react';
import {
  LorebookEntry,
  AppSettings,
  LorePosition,
  LoreSelectLogic,
} from '../types';
import { parseLorebook } from '../utils/parsers';
import { translateLorebookKeys } from '../services/geminiService';
import {
  BookOpen,
  Plus,
  Trash2,
  Download,
  Upload,
  Languages,
  Sparkles,
  ChevronUp,
  ChevronDown,
  Settings as SettingsIcon,
} from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  lorebook: LorebookEntry[];
  onSave: (newLorebook: LorebookEntry[]) => void;
  settings: AppSettings;
}

const POSITION_LABELS: Record<LorePosition, string> = {
  [LorePosition.BEFORE_CHAR]: 'Sebelum Karakter (↑Char)',
  [LorePosition.AFTER_CHAR]: 'Sesudah Karakter (↓Char)',
  [LorePosition.AT_DEPTH]: 'Pada Kedalaman (@D)',
};

const LOGIC_LABELS: Record<LoreSelectLogic, string> = {
  [LoreSelectLogic.AND_ANY]: 'AND ANY (utama DAN salah satu sekunder)',
  [LoreSelectLogic.NOT_ALL]: 'NOT ALL (utama DAN BUKAN semua sekunder)',
  [LoreSelectLogic.NOT_ANY]: 'NOT ANY (utama DAN BUKAN salah satu sekunder)',
  [LoreSelectLogic.AND_ALL]: 'AND ALL (utama DAN semua sekunder)',
};

const LorebookModal: React.FC<Props> = ({ isOpen, onClose, lorebook, onSave, settings }) => {
  const [entries, setEntries] = useState<LorebookEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
        // Clone + migrate to new schema
        const cloned: LorebookEntry[] = (lorebook ? JSON.parse(JSON.stringify(lorebook)) : []).map(e => ({
          ...e,
          order: e.order ?? 100,
          position: e.position ?? LorePosition.BEFORE_CHAR,
          depth: e.depth ?? 4,
          selectiveLogic: e.selectiveLogic ?? LoreSelectLogic.AND_ANY,
          probability: e.probability ?? 100,
          role: e.role || 'system',
          caseSensitive: e.caseSensitive ?? false,
          matchWholeWords: e.matchWholeWords ?? false,
        }));
        setEntries(cloned);
        if (cloned.length > 0 && !selectedId) setSelectedId(cloned[0].id);
    }
  }, [isOpen, lorebook]);

  if (!isOpen) return null;

  const handleAddNew = () => {
      const newEntry: LorebookEntry = {
          id: Date.now().toString(),
          keys: ['new keyword'],
          entry: '',
          enabled: true,
          order: 100,
          position: LorePosition.BEFORE_CHAR,
          depth: 4,
          selectiveLogic: LoreSelectLogic.AND_ANY,
          probability: 100,
          role: 'system',
          caseSensitive: false,
          matchWholeWords: false,
      };
      setEntries([...entries, newEntry]);
      setSelectedId(newEntry.id);
  };

  const handleDelete = (id: string) => {
      const newEntries = entries.filter(e => e.id !== id);
      setEntries(newEntries);
      if (selectedId === id) {
          setSelectedId(newEntries.length > 0 ? newEntries[0].id : null);
      }
  };

  const handleMove = (id: string, direction: 'up' | 'down') => {
    const idx = entries.findIndex(e => e.id === id);
    if (idx === -1) return;
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (swapWith < 0 || swapWith >= entries.length) return;
    const next = [...entries];
    [next[idx], next[swapWith]] = [next[swapWith], next[idx]];
    setEntries(next);
  };

  const handleUpdate = (id: string, field: keyof LorebookEntry, value: any) => {
      setEntries(entries.map(e => {
          if (e.id === id) {
              if ((field === 'keys' || field === 'secondaryKeys') && typeof value === 'string') {
                  return { ...e, [field]: value.split(',').map(k => k.trim()).filter(k => k) };
              }
              return { ...e, [field]: value };
          }
          return e;
      }));
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      try {
          const text = await file.text();
          const json = JSON.parse(text);
          const importedEntries = parseLorebook(json);

          if (importedEntries.length > 0) {
              const wantsTranslate = confirm(`Berhasil mengimpor ${importedEntries.length} entri!\n\nApakah Anda ingin AI otomatis menerjemahkan kata kunci (keywords) ke Bahasa Indonesia agar lebih mudah terdeteksi saat chat? (Disarankan jika lorebook berbahasa Inggris)`);

              let finalEntries = importedEntries;
              if (wantsTranslate) {
                  setIsTranslating(true);
                  try {
                      finalEntries = await translateLorebookKeys(importedEntries, settings);
                      alert("Terjemahan kata kunci berhasil!");
                  } catch (err: any) {
                      alert(`Gagal menerjemahkan: ${err.message}. Menggunakan kata kunci asli.`);
                  } finally {
                      setIsTranslating(false);
                  }
              }

              const newEntries = [...entries, ...finalEntries];
              setEntries(newEntries);
              setSelectedId(finalEntries[0].id);
          } else {
              alert('File valid, tetapi tidak ditemukan entri lorebook.');
          }
      } catch (err) {
          console.error(err);
          alert('Gagal membaca file JSON. Pastikan formatnya benar.');
      } finally {
          e.target.value = '';
      }
  };

  const handleExport = () => {
      const json = JSON.stringify(entries, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Lorebook_Export_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
  };

  const handleAutoTranslate = async () => {
      if (entries.length === 0) return;
      if (!confirm("AI akan membaca semua keys (Bahasa Inggris) dan menambahkan sinonim Bahasa Indonesia. Proses ini mungkin memakan waktu beberapa detik. Lanjutkan?")) return;

      setIsTranslating(true);
      try {
          const updatedEntries = await translateLorebookKeys(entries, settings);
          setEntries(updatedEntries);
          alert("Selesai! Keys telah diperbarui dengan Bahasa Indonesia.");
      } catch (e: any) {
          alert(`Gagal: ${e.message}`);
      } finally {
          setIsTranslating(false);
      }
  };

  const selectedEntry = entries.find(e => e.id === selectedId);

  const handleSaveAndClose = () => {
      onSave(entries);
      onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-gray-950 border border-gray-800 w-full max-w-5xl h-[85vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden">

        {/* Header */}
        <div className="flex justify-between items-center p-5 border-b border-gray-800 bg-gray-900/50">
          <h2 className="text-xl font-bold text-white flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-violet-500/20 flex items-center justify-center">
                <BookOpen size={16} className="text-violet-400" />
              </div>
              Lorebook Editor
              <span className="text-xs text-gray-500 font-normal">({entries.length} entri)</span>
          </h2>
          <div className="flex gap-2">
              <button onClick={onClose} className="px-4 py-2 text-gray-400 hover:text-white transition rounded-lg hover:bg-gray-800">Batal</button>
              <button onClick={handleSaveAndClose} className="px-6 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-lg font-bold shadow-lg shadow-violet-500/20 transition">
                Simpan
              </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 flex overflow-hidden">

            {/* Sidebar List */}
            <div className="w-1/3 border-r border-gray-800 bg-gray-900/30 flex flex-col">
                <div className="p-3 border-b border-gray-800 flex gap-2">
                    <button onClick={handleAddNew} className="flex-1 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg flex items-center justify-center gap-1.5 text-sm transition border border-gray-700">
                        <Plus size={14} /> Baru
                    </button>
                    <button onClick={() => fileInputRef.current?.click()} className="flex-1 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg flex items-center justify-center gap-1.5 text-sm transition border border-gray-700" title="Impor JSON">
                        <Upload size={14} /> Impor
                    </button>
                    <input type="file" ref={fileInputRef} onChange={handleImport} accept=".json,application/json,text/plain,*/*" className="hidden" />
                </div>

                {/* Tools Section */}
                <div className="p-3 border-b border-gray-800 space-y-2">
                    <button
                        onClick={handleAutoTranslate}
                        disabled={isTranslating}
                        className="w-full py-2 bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white rounded-lg flex items-center justify-center gap-2 text-xs font-bold transition shadow-lg disabled:opacity-50"
                    >
                         {isTranslating ? <Sparkles size={12} className="animate-spin" /> : <Languages size={12} />}
                         Terjemahkan Keys ke Indo
                    </button>
                    <button onClick={handleExport} className="w-full py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white rounded-lg flex items-center justify-center gap-2 text-xs transition border border-gray-700">
                         <Download size={12} /> Ekspor Semua
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
                    {entries.length === 0 && (
                        <p className="text-gray-500 text-xs text-center mt-10">Belum ada entry.</p>
                    )}
                    {entries.map(e => (
                        <button
                            key={e.id}
                            onClick={() => setSelectedId(e.id)}
                            className={`w-full text-left p-2.5 rounded-lg text-sm transition flex justify-between items-center group ${selectedId === e.id ? 'bg-violet-600/20 text-white border border-violet-500/50' : 'text-gray-400 hover:bg-gray-800 border border-transparent'}`}
                        >
                            <span className="truncate font-mono text-xs">{e.keys[0] || 'Untitled'}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] text-gray-500 uppercase">{e.position === LorePosition.AT_DEPTH ? `@${e.depth ?? 4}` : e.position === LorePosition.AFTER_CHAR ? '↓' : '↑'}</span>
                              <span className={`w-1.5 h-1.5 rounded-full ${e.enabled ? 'bg-green-500' : 'bg-gray-600'}`}></span>
                            </div>
                        </button>
                    ))}
                </div>
            </div>

            {/* Editor Area */}
            <div className="w-2/3 bg-gray-950 p-6 overflow-y-auto custom-scrollbar">
                {selectedEntry ? (
                    <div className="space-y-5 animate-fade-in">
                        <div className="flex justify-between items-start gap-3">
                             <div className="flex flex-wrap gap-3">
                                 <label className="flex items-center gap-2 cursor-pointer select-none" title="Aktif/Nonaktif">
                                     <div className={`w-9 h-5 rounded-full p-0.5 transition-colors duration-300 ${selectedEntry.enabled ? 'bg-green-600' : 'bg-gray-700'}`} onClick={() => handleUpdate(selectedEntry.id, 'enabled', !selectedEntry.enabled)}>
                                         <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-300 ${selectedEntry.enabled ? 'translate-x-4' : 'translate-x-0'}`}></div>
                                     </div>
                                     <span className="text-xs text-gray-300 font-bold">{selectedEntry.enabled ? 'Aktif' : 'Nonaktif'}</span>
                                 </label>
                                 <label className="flex items-center gap-2 cursor-pointer select-none" title="Jika aktif, lore ini akan selalu disuntikkan ke AI tanpa perlu memicu kata kunci.">
                                     <div className={`w-9 h-5 rounded-full p-0.5 transition-colors duration-300 ${selectedEntry.alwaysOn ? 'bg-blue-600' : 'bg-gray-700'}`} onClick={() => handleUpdate(selectedEntry.id, 'alwaysOn', !selectedEntry.alwaysOn)}>
                                         <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-300 ${selectedEntry.alwaysOn ? 'translate-x-4' : 'translate-x-0'}`}></div>
                                     </div>
                                     <span className="text-xs text-gray-300 font-bold">{selectedEntry.alwaysOn ? 'Selalu Disuntikkan' : 'Dengan Kata Kunci'}</span>
                                 </label>
                             </div>
                             <div className="flex items-center gap-1">
                                <button onClick={() => handleMove(selectedEntry.id, 'up')} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-800 rounded transition" title="Naik">
                                  <ChevronUp size={14} />
                                </button>
                                <button onClick={() => handleMove(selectedEntry.id, 'down')} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-800 rounded transition" title="Turun">
                                  <ChevronDown size={14} />
                                </button>
                                <button onClick={() => handleDelete(selectedEntry.id)} className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-900/20 rounded transition" title="Hapus">
                                    <Trash2 size={14} />
                                </button>
                             </div>
                        </div>

                        {!selectedEntry.alwaysOn && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="block text-xs font-bold text-gray-300 uppercase tracking-wide">
                                        Kata Kunci Utama
                                        <span className="block text-[10px] font-normal text-gray-500 mt-0.5 normal-case">Pisahkan dengan koma. Regex: /pola/i</span>
                                    </label>
                                    <input
                                        type="text"
                                        value={selectedEntry.keys.join(', ')}
                                        onChange={(e) => handleUpdate(selectedEntry.id, 'keys', e.target.value)}
                                        className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 outline-none font-mono text-xs"
                                        placeholder="contoh: kingdom, sword"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="block text-xs font-bold text-gray-300 uppercase tracking-wide">
                                        Kata Kunci Sekunder
                                        <span className="block text-[10px] font-normal text-gray-500 mt-0.5 normal-case">Dikombinasikan via Logic di bawah</span>
                                    </label>
                                    <input
                                        type="text"
                                        value={(selectedEntry.secondaryKeys || []).join(', ')}
                                        onChange={(e) => handleUpdate(selectedEntry.id, 'secondaryKeys', e.target.value)}
                                        className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 outline-none font-mono text-xs"
                                        placeholder="contoh: kerajaan, pedang"
                                    />
                                </div>
                            </div>
                        )}

                        {/* Selective Logic — only show if secondary keys exist */}
                        {!selectedEntry.alwaysOn && (selectedEntry.secondaryKeys || []).filter(k => k.trim()).length > 0 && (
                          <div className="space-y-2">
                              <label className="block text-xs font-bold text-gray-300 uppercase tracking-wide">
                                  Logika Selektif
                              </label>
                              <select
                                  value={selectedEntry.selectiveLogic ?? LoreSelectLogic.AND_ANY}
                                  onChange={(e) => handleUpdate(selectedEntry.id, 'selectiveLogic', parseInt(e.target.value))}
                                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 outline-none text-xs"
                              >
                                  {Object.entries(LOGIC_LABELS).map(([val, label]) => (
                                    <option key={val} value={val}>{label}</option>
                                  ))}
                              </select>
                          </div>
                        )}

                        <div className="space-y-2">
                            <label className="block text-xs font-bold text-gray-300 uppercase tracking-wide">
                                Konten / Fakta
                                <span className="block text-[10px] font-normal text-gray-500 mt-0.5 normal-case">Informasi yang akan diingat AI. Macros: <code className="text-violet-400">{`{{char}}`}</code>, <code className="text-violet-400">{`{{user}}`}</code>, <code className="text-violet-400">{`{{random:a,b}}`}</code>, <code className="text-violet-400">{`{{roll 1d6}}`}</code></span>
                            </label>
                            <textarea
                                value={selectedEntry.entry}
                                onChange={(e) => handleUpdate(selectedEntry.id, 'entry', e.target.value)}
                                rows={8}
                                className="w-full bg-gray-900 border border-gray-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 outline-none text-sm leading-relaxed custom-scrollbar"
                                placeholder="Tuliskan detail dunia, sejarah, atau fakta karakter di sini..."
                            />
                        </div>

                        {/* Advanced toggle */}
                        <button
                          onClick={() => setShowAdvanced(!showAdvanced)}
                          className="flex items-center gap-2 text-xs text-gray-400 hover:text-white transition"
                        >
                          <SettingsIcon size={12} />
                          {showAdvanced ? 'Sembunyikan' : 'Tampilkan'} pengaturan lanjutan
                          <ChevronDown size={12} className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
                        </button>

                        {showAdvanced && (
                          <div className="space-y-4 p-4 bg-gray-900/50 rounded-xl border border-gray-800 animate-fade-in">
                            {/* Position */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wide">Posisi Injeksi</label>
                                <select
                                    value={selectedEntry.position ?? LorePosition.BEFORE_CHAR}
                                    onChange={(e) => handleUpdate(selectedEntry.id, 'position', parseInt(e.target.value))}
                                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2 text-white focus:ring-2 focus:ring-violet-500/30 outline-none text-xs"
                                >
                                    {Object.entries(POSITION_LABELS).map(([val, label]) => (
                                      <option key={val} value={val}>{label}</option>
                                    ))}
                                </select>
                              </div>

                              {/* Depth — only show when position = AT_DEPTH */}
                              {selectedEntry.position === LorePosition.AT_DEPTH && (
                                <div className="space-y-2">
                                  <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wide">
                                    Kedalaman (pesan dari akhir)
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={50}
                                    value={selectedEntry.depth ?? 4}
                                    onChange={(e) => handleUpdate(selectedEntry.id, 'depth', parseInt(e.target.value) || 0)}
                                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2 text-white focus:ring-2 focus:ring-violet-500/30 outline-none text-xs"
                                  />
                                </div>
                              )}
                            </div>

                            {/* Order + Probability */}
                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wide" title="Prioritas urutan. Lebih tinggi = disuntikkan lebih dulu / lebih jauh dari chat.">
                                  Order (prioritas)
                                </label>
                                <input
                                  type="number"
                                  value={selectedEntry.order ?? 100}
                                  onChange={(e) => handleUpdate(selectedEntry.id, 'order', parseInt(e.target.value) || 0)}
                                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2 text-white focus:ring-2 focus:ring-violet-500/30 outline-none text-xs"
                                />
                              </div>
                              <div className="space-y-2">
                                <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wide">
                                  Probabilitas (%)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={selectedEntry.probability ?? 100}
                                  onChange={(e) => handleUpdate(selectedEntry.id, 'probability', parseInt(e.target.value) || 0)}
                                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2 text-white focus:ring-2 focus:ring-violet-500/30 outline-none text-xs"
                                />
                              </div>
                            </div>

                            {/* Role (for AT_DEPTH) */}
                            {selectedEntry.position === LorePosition.AT_DEPTH && (
                              <div className="space-y-2">
                                <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wide">Role (untuk injeksi @D)</label>
                                <select
                                    value={selectedEntry.role || 'system'}
                                    onChange={(e) => handleUpdate(selectedEntry.id, 'role', e.target.value)}
                                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2 text-white focus:ring-2 focus:ring-violet-500/30 outline-none text-xs"
                                >
                                    <option value="system">System</option>
                                    <option value="user">User</option>
                                    <option value="assistant">Assistant</option>
                                </select>
                              </div>
                            )}

                            {/* Toggles */}
                            <div className="flex flex-wrap gap-4 pt-1">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={selectedEntry.caseSensitive ?? false}
                                  onChange={(e) => handleUpdate(selectedEntry.id, 'caseSensitive', e.target.checked)}
                                  className="rounded"
                                />
                                <span className="text-xs text-gray-300">Case sensitive</span>
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={selectedEntry.matchWholeWords ?? false}
                                  onChange={(e) => handleUpdate(selectedEntry.id, 'matchWholeWords', e.target.checked)}
                                  className="rounded"
                                />
                                <span className="text-xs text-gray-300">Cocok kata utuh</span>
                              </label>
                            </div>
                          </div>
                        )}
                    </div>
                ) : (
                    <div className="h-full flex flex-col items-center justify-center text-gray-600">
                        <BookOpen size={48} className="mb-4 opacity-30" />
                        <p>Pilih atau buat entry baru untuk mulai mengedit.</p>
                    </div>
                )}
            </div>
        </div>

      </div>
    </div>
  );
};

export default LorebookModal;
