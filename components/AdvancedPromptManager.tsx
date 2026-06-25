import React, { useState, useRef } from 'react';
import {
  PromptEntry,
  AppSettings,
  InjectionPosition,
} from '../types';
import {
  movePrompt,
  togglePrompt,
  updatePrompt,
  addPrompt,
  deletePrompt,
  getPromptOrderForCharacter,
  sanitizePresetSettings,
} from '../utils/presetManager';
import {
  Plus,
  Trash2,
  Upload,
  Download,
  ChevronUp,
  ChevronDown,
  Cog,
  User,
  Bot,
  Lock,
  Pin,
  Eye,
  EyeOff,
} from 'lucide-react';

interface Props {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
}

const AdvancedPromptManager: React.FC<Props> = ({ settings, onChange }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Use sanitized settings so missing markers/orders are auto-filled
  const sanitized = sanitizePresetSettings(settings);
  const order = getPromptOrderForCharacter(sanitized);

  // Ordered list of prompts based on prompt_order
  const orderedPrompts: { prompt: PromptEntry; enabled: boolean }[] = order
    .map(o => {
      const p = sanitized.promptEntries.find(e => e.identifier === o.identifier);
      return p ? { prompt: p, enabled: o.enabled } : null;
    })
    .filter((x): x is { prompt: PromptEntry; enabled: boolean } => x !== null);

  const handleAdd = () => {
    const newSettings = addPrompt(sanitized, {
      name: 'Custom Prompt',
      content: '',
      role: 'system',
      enabled: true,
    });
    onChange(newSettings);
    // Expand the new one
    const last = newSettings.promptEntries[newSettings.promptEntries.length - 1];
    if (last) setExpandedId(last.identifier || last.id);
  };

  const handleUpdate = (identifier: string, field: keyof PromptEntry, value: any) => {
    onChange(updatePrompt(sanitized, identifier, { [field]: value } as any));
  };

  const handleDelete = (identifier: string) => {
    if (confirm('Hapus prompt ini?')) {
      onChange(deletePrompt(sanitized, identifier));
    }
  };

  const handleMove = (identifier: string, direction: 'up' | 'down') => {
    onChange(movePrompt(sanitized, identifier, direction));
  };

  const handleToggle = (identifier: string) => {
    onChange(togglePrompt(sanitized, identifier));
  };

  const handleExport = () => {
    // Export in SillyTavern preset format for compatibility
    const exportData = {
      prompts: sanitized.promptEntries.map(p => ({
        identifier: p.identifier,
        name: p.name,
        content: p.content,
        role: p.role,
        enabled: p.enabled,
        injection_position: p.injection_position,
        injection_depth: p.injectionDepth,
        injection_order: p.injection_order,
        forbid_overrides: p.forbid_overrides,
        system_prompt: p.system_prompt,
        marker: p.marker,
      })),
      prompt_order: sanitized.promptOrder,
    };
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportData, null, 2));
    const a = document.createElement('a');
    a.setAttribute("href", dataStr);
    a.setAttribute("download", "geminirp_preset.json");
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const imported = JSON.parse(event.target?.result as string);
        let importedPrompts: any[] = [];
        let importedOrder: any[] | null = null;

        if (Array.isArray(imported)) {
          importedPrompts = imported;
        } else if (imported.prompts && Array.isArray(imported.prompts)) {
          importedPrompts = imported.prompts;
          if (imported.prompt_order && Array.isArray(imported.prompt_order)) {
            importedOrder = imported.prompt_order;
          }
        } else {
          alert('Format file tidak didukung.');
          return;
        }

        // Merge with existing — preserve built-in markers, add new custom prompts
        const existingById = new Map(sanitized.promptEntries.map(p => [p.identifier, p]));
        for (const p of importedPrompts) {
          const id = p.identifier || p.id;
          if (!id) continue;
          existingById.set(id, {
            id: id,
            identifier: id,
            name: p.name || 'Imported',
            content: p.content || '',
            role: p.role || 'system',
            enabled: p.enabled !== false,
            injectionPosition: p.injection_position || p.injectionPosition || 0,
            injection_position: p.injection_position ?? InjectionPosition.RELATIVE,
            injectionDepth: p.injection_depth ?? p.injectionDepth,
            injection_order: p.injection_order ?? 100,
            forbid_overrides: p.forbid_overrides ?? false,
            system_prompt: p.system_prompt ?? false,
            marker: p.marker ?? false,
          });
        }

        const newEntries = Array.from(existingById.values());
        let newOrder = sanitized.promptOrder ?? [];
        if (importedOrder && importedOrder.length > 0) {
          // Use imported order if it has the global list
          const globalList = importedOrder.find((o: any) => o.character_id === 100000);
          if (globalList && Array.isArray(globalList.order)) {
            newOrder = [{
              character_id: 100000,
              order: globalList.order.map((e: any) => ({
                identifier: e.identifier,
                enabled: e.enabled !== false,
              })),
            }];
          }
        } else {
          // Ensure all imported prompts are in the order list
          const globalList = newOrder.find(o => o.character_id === 100000);
          if (globalList) {
            const orderedIds = new Set(globalList.order.map(o => o.identifier));
            for (const e of newEntries) {
              if (!orderedIds.has(e.identifier!)) {
                globalList.order.push({ identifier: e.identifier!, enabled: e.enabled });
              }
            }
          }
        }

        onChange({ ...sanitized, promptEntries: newEntries, promptOrder: newOrder });
        alert('Preset berhasil diimpor!');
      } catch (err) {
        console.error(err);
        alert('Gagal membaca file JSON.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const roleIcon = (role: string) => {
    if (role === 'system') return <Cog size={12} className="text-gray-400" />;
    if (role === 'user') return <User size={12} className="text-blue-400" />;
    return <Bot size={12} className="text-green-400" />;
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <div>
          <label className="block text-sm font-medium text-gray-300">Advanced Prompts (SillyTavern Style)</label>
          <p className="text-[11px] text-gray-500 mt-0.5">
            Susun urutan prompt dengan tombol ↑↓. Marker (abu-abu) adalah slot khusus yang diisi otomatis.
            <code className="text-violet-400 ml-1">jailbreak</code> selalu di akhir untuk anti-refusal.
          </p>
        </div>
        <div className="flex gap-1.5">
            <button onClick={() => fileInputRef.current?.click()} className="p-2 bg-gray-800 hover:bg-gray-700 rounded text-gray-400 hover:text-white transition" title="Import Preset (ST format)">
                <Upload size={14} />
            </button>
            <input type="file" ref={fileInputRef} onChange={handleImport} accept=".json,application/json,text/plain,*/*" className="hidden" />

            <button onClick={handleExport} className="p-2 bg-gray-800 hover:bg-gray-700 rounded text-gray-400 hover:text-white transition" title="Export Preset">
                <Download size={14} />
            </button>

            <button onClick={handleAdd} className="p-2 bg-violet-600 hover:bg-violet-500 rounded text-white transition" title="Tambah Custom Prompt">
                <Plus size={14} />
            </button>
        </div>
      </div>

      <div className="space-y-1.5 max-h-[450px] overflow-y-auto custom-scrollbar pr-1">
        {orderedPrompts.map(({ prompt, enabled }, index) => {
          const isExpanded = expandedId === prompt.identifier;
          const isMarker = prompt.marker === true;
          const isSystem = prompt.system_prompt === true;

          return (
            <div
              key={prompt.identifier}
              className={`border rounded-lg overflow-hidden transition-colors ${
                isExpanded
                  ? 'border-violet-500 bg-gray-900/80'
                  : isMarker
                  ? 'border-gray-800 bg-gray-900/30'
                  : 'border-gray-750 bg-gray-900/40'
              }`}
            >
              {/* Header Row */}
              <div className="flex items-center p-2.5 gap-2">
                  <div className="flex flex-col gap-0.5">
                      <button
                        onClick={() => handleMove(prompt.identifier!, 'up')}
                        disabled={index === 0}
                        className="text-gray-500 hover:text-white disabled:opacity-20 transition"
                      >
                        <ChevronUp size={12} />
                      </button>
                      <button
                        onClick={() => handleMove(prompt.identifier!, 'down')}
                        disabled={index === orderedPrompts.length - 1}
                        className="text-gray-500 hover:text-white disabled:opacity-20 transition"
                      >
                        <ChevronDown size={12} />
                      </button>
                  </div>

                  <div
                    className="flex-1 cursor-pointer flex items-center gap-2.5 min-w-0"
                    onClick={() => !isMarker && setExpandedId(isExpanded ? null : prompt.identifier)}
                  >
                    {isMarker ? (
                      <Pin size={12} className="text-gray-600 shrink-0" />
                    ) : (
                      roleIcon(prompt.role)
                    )}
                    <span className={`font-medium text-sm truncate ${enabled ? 'text-gray-200' : 'text-gray-600 line-through'}`}>
                      {prompt.name || 'Unnamed'}
                    </span>
                    {isMarker && (
                      <span className="text-[9px] text-gray-600 uppercase tracking-wide px-1.5 py-0.5 bg-gray-800/50 rounded">marker</span>
                    )}
                    {prompt.forbid_overrides && (
                      <Lock size={11} className="text-amber-500 shrink-0" title="Forbid overrides" />
                    )}
                    {prompt.identifier === 'jailbreak' && (
                      <span className="text-[9px] text-amber-500 uppercase tracking-wide px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/20 rounded">post-history</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Toggle (eye icon for markers, switch for prompts) */}
                    <button
                      onClick={() => handleToggle(prompt.identifier!)}
                      className={`p-1 rounded transition ${enabled ? 'text-violet-400 hover:bg-violet-500/10' : 'text-gray-600 hover:bg-gray-800'}`}
                      title={enabled ? 'Nonaktifkan' : 'Aktifkan'}
                    >
                      {enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>

                    {!isSystem && (
                      <button
                        onClick={() => handleDelete(prompt.identifier!)}
                        className="text-gray-500 hover:text-red-400 transition p-1"
                        title="Hapus"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
              </div>

              {/* Expanded Content (only for non-markers) */}
              {isExpanded && !isMarker && (
                  <div className="p-3 border-t border-gray-800 bg-gray-950/50 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                              <label className="text-[10px] text-gray-400 uppercase tracking-wide">Name</label>
                              <input
                                  type="text"
                                  value={prompt.name}
                                  onChange={(e) => handleUpdate(prompt.identifier!, 'name', e.target.value)}
                                  className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-xs text-white outline-none focus:border-violet-500"
                              />
                          </div>
                          <div className="space-y-1">
                              <label className="text-[10px] text-gray-400 uppercase tracking-wide">Role</label>
                              <select
                                  value={prompt.role}
                                  onChange={(e) => handleUpdate(prompt.identifier!, 'role', e.target.value)}
                                  className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-xs text-white outline-none focus:border-violet-500"
                              >
                                  <option value="system">System</option>
                                  <option value="user">User</option>
                                  <option value="assistant">Assistant</option>
                              </select>
                          </div>
                      </div>

                      {/* Injection position */}
                      <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                              <label className="text-[10px] text-gray-400 uppercase tracking-wide">Injection Position</label>
                              <select
                                  value={prompt.injection_position ?? InjectionPosition.RELATIVE}
                                  onChange={(e) => handleUpdate(prompt.identifier!, 'injection_position', parseInt(e.target.value))}
                                  className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-xs text-white outline-none focus:border-violet-500"
                              >
                                  <option value={InjectionPosition.RELATIVE}>Relative (follow order)</option>
                                  <option value={InjectionPosition.ABSOLUTE}>Absolute (at depth)</option>
                              </select>
                          </div>
                          {prompt.injection_position === InjectionPosition.ABSOLUTE && (
                              <div className="space-y-1">
                                  <label className="text-[10px] text-gray-400 uppercase tracking-wide">Depth (from end)</label>
                                  <input
                                      type="number"
                                      min={0}
                                      max={50}
                                      value={prompt.injectionDepth ?? 4}
                                      onChange={(e) => handleUpdate(prompt.identifier!, 'injectionDepth', parseInt(e.target.value) || 0)}
                                      className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-xs text-white outline-none focus:border-violet-500"
                                  />
                              </div>
                          )}
                      </div>

                      <div className="space-y-1">
                          <label className="text-[10px] text-gray-400 uppercase tracking-wide">
                              Content (Macros: <code className="text-violet-400">{`{{char}}`}</code>, <code className="text-violet-400">{`{{user}}`}</code>, <code className="text-violet-400">{`{{random:a,b}}`}</code>, <code className="text-violet-400">{`{{roll 2d6}}`}</code>, <code className="text-violet-400">{`{{lastMessage}}`}</code>)
                          </label>
                          <textarea
                              value={prompt.content}
                              onChange={(e) => handleUpdate(prompt.identifier!, 'content', e.target.value)}
                              rows={6}
                              className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-xs text-gray-300 font-mono outline-none focus:border-violet-500 resize-y custom-scrollbar"
                          />
                      </div>

                      {/* Forbid overrides toggle (only for main/jailbreak) */}
                      {(prompt.identifier === 'main' || prompt.identifier === 'jailbreak') && (
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prompt.forbid_overrides ?? false}
                            onChange={(e) => handleUpdate(prompt.identifier!, 'forbid_overrides', e.target.checked)}
                            className="rounded"
                          />
                          <span className="text-xs text-gray-400 flex items-center gap-1">
                            <Lock size={10} /> Forbid overrides (karakter tidak bisa menimpa)
                          </span>
                        </label>
                      )}
                  </div>
              )}
            </div>
          );
        })}
        {orderedPrompts.length === 0 && (
            <div className="text-center p-8 border border-dashed border-gray-750 rounded-xl text-gray-500">
                Belum ada prompt. Klik tombol + untuk menambahkan.
            </div>
        )}
      </div>

      {/* Hint footer */}
      <div className="text-[11px] text-gray-600 leading-relaxed pt-2 border-t border-gray-800">
        <strong className="text-gray-500">Tip:</strong> Aktifkan <code className="text-violet-400">jailbreak</code> (Post-History Instructions) untuk mengurangi penolakan model —
        ia disuntikkan sebagai pesan system terakhir, tepat sebelum balasan AI, sehingga paling kuat mempengaruhi perilaku.
      </div>
    </div>
  );
};

export default AdvancedPromptManager;
