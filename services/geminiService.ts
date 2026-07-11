
import { GoogleGenAI } from "@google/genai";
import { AppSettings, Message, Character, LorebookEntry } from "../types";
import { substituteParams } from "../utils/promptUtils";
import { assemblePrompt, sanitizePresetSettings } from "../utils/presetManager";
import { globalEventBus, EVENT_TYPES } from "../utils/eventBus";
import { flushExtensionPromptsInto } from "../utils/extensionLoader";

// ============================================================================
// HELPERS — Token estimation
// ============================================================================

const prepareHistory = (history: Message[], newMessage: string, limit: number): Message[] => {
    const estimatedTokenLimit = limit;
    let currentTokenCount = 0;
    const historyToSend: Message[] = [];

    currentTokenCount += newMessage.length / 4;

    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        const estimatedTokens = msg.content.length / 4;

        if (currentTokenCount + estimatedTokens > estimatedTokenLimit) {
            break;
        }

        historyToSend.unshift(msg);
        currentTokenCount += estimatedTokens;
    }
    return historyToSend;
};

// ============================================================================
// Zhipu AI JWT Generator (unchanged from v1.2)
// ============================================================================

const generateZhipuToken = async (apiKey: string): Promise<string> => {
    try {
        const [id, secret] = apiKey.split('.');
        if (!id || !secret) return apiKey;

        const now = Date.now();
        const header = { alg: "HS256", sign_type: "SIGN" };
        const payload = {
            api_key: id,
            exp: now + 3600 * 1000,
            timestamp: now
        };

        const base64UrlEncode = (str: string) => {
            return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        };

        const encodedHeader = base64UrlEncode(JSON.stringify(header));
        const encodedPayload = base64UrlEncode(JSON.stringify(payload));
        const dataToSign = `${encodedHeader}.${encodedPayload}`;

        const encoder = new TextEncoder();
        const keyData = encoder.encode(secret);

        const cryptoKey = await crypto.subtle.importKey(
            "raw",
            keyData,
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["sign"]
        );

        const signature = await crypto.subtle.sign(
            "HMAC",
            cryptoKey,
            encoder.encode(dataToSign)
        );

        const signatureArray = new Uint8Array(signature);
        let signatureBinary = '';
        for (let i = 0; i < signatureArray.length; i++) {
            signatureBinary += String.fromCharCode(signatureArray[i]);
        }

        const encodedSignature = base64UrlEncode(signatureBinary);
        return `${encodedHeader}.${encodedPayload}.${encodedSignature}`;
    } catch (e) {
        console.warn("JWT Generation failed, falling back to raw key", e);
        return apiKey;
    }
};

// ============================================================================
// PROVIDER CONFIG RESOLUTION
// ============================================================================

interface ProviderConfig {
    endpoint: string;
    apiKey: string;
    providerName: string;
    modelId: string;
    temperature: number;
}

function resolveProviderConfig(settings: AppSettings): ProviderConfig {
    let endpoint = "";
    let apiKey = "";
    let providerName = "";
    let modelId = settings.model;

    if (settings.serviceProvider === 'sumopod') {
        endpoint = "https://ai.sumopod.com/v1/chat/completions";
        apiKey = settings.sumoPodApiKey;
        providerName = "SumoPod";
    } else if (settings.serviceProvider === 'electronhub') {
        endpoint = "https://api.electronhub.ai/v1/chat/completions";
        apiKey = settings.electronHubApiKey;
        providerName = "ElectronHub";
    } else if (settings.serviceProvider === 'glm') {
        endpoint = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
        providerName = "GLM";
        // GLM JWT generated synchronously is impossible without async; we
        // patch apiKey at request-time in the calling function.
    } else if (settings.serviceProvider === 'byteplus') {
        endpoint = "https://ark.byteplusapi.com/api/v3/chat/completions";
        apiKey = settings.byteplusApiKey;
        providerName = "BytePlus";
    } else if (settings.serviceProvider === 'nvidia') {
        endpoint = "https://integrate.api.nvidia.com/v1/chat/completions";
        apiKey = settings.nvidiaApiKey;
        providerName = "NVIDIA";
    } else if (settings.serviceProvider === 'custom') {
        let sanitizedUrl = settings.customEndpoint.trim();
        if (sanitizedUrl && !sanitizedUrl.startsWith('http://') && !sanitizedUrl.startsWith('https://')) {
            if (sanitizedUrl.startsWith('localhost') || sanitizedUrl.startsWith('127.0.0.1') || sanitizedUrl.startsWith('192.168.')) {
                sanitizedUrl = 'http://' + sanitizedUrl;
            } else {
                sanitizedUrl = 'https://' + sanitizedUrl;
            }
        }
        if (sanitizedUrl.includes('generativelanguage.googleapis.com') && !sanitizedUrl.includes('/openai/')) {
            sanitizedUrl = sanitizedUrl.replace('/v1beta/chat/completions', '/v1beta/openai/chat/completions');
        }
        // Auto-append /chat/completions if user only provided base URL (e.g. http://host/v1)
        if (!sanitizedUrl.includes('/chat/completions')) {
            sanitizedUrl = sanitizedUrl.replace(/\/+$/, '') + '/chat/completions';
        }
        endpoint = sanitizedUrl;
        apiKey = settings.customApiKey?.trim() || "";
        providerName = "Custom Provider";
    }

    // Failsafe: empty model or 'gemini-*' on non-google provider
    if (!modelId || (modelId.startsWith('gemini') && settings.serviceProvider !== 'custom' && settings.serviceProvider !== 'google')) {
        if (settings.serviceProvider === 'glm') modelId = 'glm-4-flash';
        else if (settings.serviceProvider === 'byteplus') modelId = 'doubao-pro-32k';
        else if (settings.serviceProvider === 'nvidia') modelId = 'meta/llama-3.1-405b-instruct';
        else modelId = 'gpt-4o-mini';
    }

    // Failsafe: temperature range (Zhipu < 1.0 strict)
    let temp = settings.temperature;
    if (settings.serviceProvider === 'glm') {
        if (temp >= 1.0) temp = 0.95;
        if (temp <= 0.0) temp = 0.01;
    }

    return { endpoint, apiKey, providerName, modelId, temperature: temp };
}

// ── Server-side proxy helper (bypasses CORS for custom/local endpoints) ──
const USE_PROXY_PROVIDERS = ['custom']; // providers that need server-side proxy

function needsProxy(settings: AppSettings): boolean {
    return USE_PROXY_PROVIDERS.includes(settings.serviceProvider);
}

async function proxyFetch(url: string, options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
} = {}): Promise<Response> {
    const res = await fetch('/api/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            url,
            method: options.method || 'POST',
            headers: options.headers || {},
            body: options.body,
        }),
    });

    // The proxy streams SSE responses directly, so we return the raw Response
    // so callers can use .json() or .body reader as needed.
    return res;
}

// ============================================================================
// NON-STREAMING REQUEST
// ============================================================================

export const makeLLMRequest = async (
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction?: string,
    jsonMode: boolean = false
): Promise<string> => {
    // GLM needs async JWT generation
    if (settings.serviceProvider === 'glm') {
        const jwt = await generateZhipuToken(settings.glmApiKey);
        return _makeOpenAICompatRequest(settings, messages, systemInstruction, jsonMode, jwt);
    }

    if (['sumopod', 'electronhub', 'byteplus', 'nvidia', 'custom'].includes(settings.serviceProvider)) {
        return _makeOpenAICompatRequest(settings, messages, systemInstruction, jsonMode);
    }

    // Google Gemini native
    return _makeGeminiRequest(settings, messages, systemInstruction, jsonMode);
};

async function _makeOpenAICompatRequest(
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction: string | undefined,
    jsonMode: boolean,
    jwtOverride?: string
): Promise<string> {
    const { endpoint, apiKey, providerName, modelId, temperature } = resolveProviderConfig(settings);
    const finalApiKey = jwtOverride || apiKey;

    const payloadMessages: any[] = [];
    if (systemInstruction) {
        payloadMessages.push({ role: "system", content: systemInstruction });
    }
    const safeMessages = messages.map(m => ({ ...m, content: m.content || " " }));
    payloadMessages.push(...safeMessages);

    const payload: any = {
        model: modelId,
        messages: payloadMessages,
        temperature,
        stream: false,
    };

    if (settings.serviceProvider === 'nvidia') {
        payload.max_tokens = 4096;
        payload.top_p = 1.0;
        if (modelId === 'z-ai/glm5') {
            payload.chat_template_kwargs = {
                enable_thinking: true,
                clear_thinking: false
            };
        }
    }

    if (jsonMode) {
        payload.response_format = { type: "json_object" };
    }

    try {
        const headers: any = {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        };
        if (finalApiKey) headers['Authorization'] = `Bearer ${finalApiKey}`;

        const useProxy = needsProxy(settings);
        let response: Response;

        if (useProxy) {
            response = await proxyFetch(endpoint, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
            });
        } else {
            response = await fetch(endpoint, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
                mode: 'cors'
            });
        }

        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            let errorMsg = err.error?.message || err.message || "";
            if (!errorMsg) {
                if (response.status === 502) {
                    errorMsg = "Bad Gateway (502) - Server/Proxy tidak dapat merespons atau sedang down. Periksa URL Endpoint Anda atau coba lagi nanti.";
                } else {
                    errorMsg = `Status ${response.status} ${response.statusText || 'Unknown Error'}`;
                }
            }
            throw new Error(`${providerName} Error: ${errorMsg}`);
        }

        const data = await response.json();
        const message = data.choices?.[0]?.message;
        let content = message?.content || "";

        if (message?.reasoning_content && !jsonMode) {
            content = `<think>${message.reasoning_content}</think>\n${content}`;
        }

        return content;
    } catch (error: any) {
        if (error.name === 'TypeError' && error.message === 'Failed to fetch') {
            throw new Error(`${providerName} Network Error. Kemungkinan CORS atau parameter max_tokens terlalu tinggi. Coba gunakan Proxy atau kurangi context.`);
        }
        throw error;
    }
}

/**
 * Gemini SDK does NOT support role: 'system' inside history or as the new
 * message. It only accepts ONE systemInstruction (set in config) and a
 * user/model alternating history.
 *
 * Our preset manager produces a trailing `system` message for the `jailbreak`
 * slot (Post-History Instructions). If we pass that to Gemini SDK naively,
 * `chat.sendMessage({ message: lastMsg.content })` would send the jailbreak
 * text as the new user message — completely wrong.
 *
 * Fix: extract ALL system messages from the array, merge their content into
 * `systemInstruction`, and return only user/assistant messages for the chat.
 *
 * To preserve the "post-history" semantic as much as possible, system
 * messages found AFTER any user/assistant message are appended at the END
 * of systemInstruction (so the model still sees them last in the system
 * block, before the chat).
 */
function normalizeMessagesForGemini(
    messages: { role: string; content: string }[],
    systemInstruction: string | undefined
): { messages: { role: string; content: string }[]; systemInstruction: string | undefined } {
    const leadingSystem: string[] = [];
    const trailingSystem: string[] = [];
    const conversation: { role: string; content: string }[] = [];
    let sawConversation = false;

    for (const m of messages) {
        if (m.role === 'system') {
            const content = (m.content || '').trim();
            if (!content) continue;
            if (sawConversation) {
                trailingSystem.push(content);
            } else {
                leadingSystem.push(content);
            }
        } else {
            sawConversation = true;
            conversation.push(m);
        }
    }

    // Build final system instruction:
    //   [original systemInstruction]
    //   + leading system messages
    //   + trailing system messages (post-history instructions like jailbreak)
    const parts: string[] = [];
    if (systemInstruction && systemInstruction.trim()) parts.push(systemInstruction);
    for (const s of leadingSystem) parts.push(s);
    for (const s of trailingSystem) parts.push(s);
    const finalSystemInstruction = parts.length > 0 ? parts.join('\n\n') : undefined;

    return { messages: conversation, systemInstruction: finalSystemInstruction };
}

async function _makeGeminiRequest(
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction: string | undefined,
    jsonMode: boolean
): Promise<string> {
    // Extract system messages → merge into systemInstruction
    const normalized = normalizeMessagesForGemini(messages, systemInstruction);
    const cleanMessages = normalized.messages;
    const finalSystemInstruction = normalized.systemInstruction;

    if (cleanMessages.length === 0) {
        // Edge case: only system messages, no user/assistant — bail gracefully
        return "[Peringatan: Tidak ada pesan user/assistant untuk dikirim ke Gemini.]";
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || process.env.API_KEY });

    const geminiConfig: any = {
        temperature: settings.temperature,
        safetySettings: [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
        ]
    };

    if (finalSystemInstruction) geminiConfig.systemInstruction = finalSystemInstruction;
    if (jsonMode) geminiConfig.responseMimeType = "application/json";

    try {
        // Gemini SDK requires alternating roles — merge adjacent same-role messages
        const rawHistory = cleanMessages.slice(0, -1);
        const alternatingHistory: any[] = [];

        for (let i = 0; i < rawHistory.length; i++) {
            const currentMsg = rawHistory[i];
            // Now only user/assistant remain, so mapping is straightforward
            const mappedRole = currentMsg.role === 'assistant' || currentMsg.role === 'model' ? 'model' : 'user';

            if (alternatingHistory.length > 0 && alternatingHistory[alternatingHistory.length - 1].role === mappedRole) {
                alternatingHistory[alternatingHistory.length - 1].parts[0].text += `\n\n${currentMsg.content}`;
            } else {
                alternatingHistory.push({
                    role: mappedRole,
                    parts: [{ text: currentMsg.content || " " }]
                });
            }
        }

        const chat = ai.chats.create({
            model: settings.model,
            config: geminiConfig,
            history: alternatingHistory
        });

        const lastMsg = cleanMessages[cleanMessages.length - 1];
        const response = await chat.sendMessage({
            message: lastMsg.content || "Lanjutkan"
        });

        const resultText = response?.text;
        if (!resultText || resultText.trim() === "") {
            return "[Peringatan: Model Gemini mengembalikan respons kosong. Hal ini biasanya terjadi jika pesan melanggar filter keamanan sisa server atau terjadi error internal API. Cobalah edit pesan terakhir Anda atau tekan 'Regenerate']";
        }
        return resultText;
    } catch (error: any) {
        console.error("Gemini SDK Error:", error);
        const errMsg = error.message || "";
        if (errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("quota")) {
            throw new Error("Telah mencapai batas kuota (Rate Limit/Token Per Minute). Pada API key gratis, jumlah teks yang dikirim tidak boleh melebihi batas. Solusi: Kurangi 'Batas Konteks' di pengaturan (misal: ubah ke 8000), atau gunakan model versi 'Flash' yang memiliki limit lebih besar. (Atau tunggu 1 menit lalu coba lagi).");
        }
        throw new Error(`Error: ${error.message || "Gagal menghubungi AI Service"}`);
    }
}

// ============================================================================
// STREAMING REQUEST — new in v1.3
// ============================================================================
// Yields incremental text chunks as they arrive. The caller is responsible
// for throttling renders (see ChatPage's useStreamingRenderer hook).
//
// Implementation notes:
//   - Google Gemini: uses `chat.sendMessageStream()` which returns an async
//     iterable of chunks. Each chunk has `.text` with the delta.
//   - OpenAI-compatible: uses `stream: true` and parses SSE manually.
//   - Reasoning content (GLM-5, DeepSeek) is wrapped in <think>...</think>
//     and yielded inline so the UI can show the thinking process live.

export async function* makeLLMRequestStream(
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction?: string,
    signal?: AbortSignal
): AsyncGenerator<string, void, unknown> {
    // GLM: async JWT first
    if (settings.serviceProvider === 'glm') {
        const jwt = await generateZhipuToken(settings.glmApiKey);
        yield* _streamOpenAICompat(settings, messages, systemInstruction, jwt, signal);
        return;
    }

    if (['sumopod', 'electronhub', 'byteplus', 'nvidia', 'custom'].includes(settings.serviceProvider)) {
        yield* _streamOpenAICompat(settings, messages, systemInstruction, undefined, signal);
        return;
    }

    yield* _streamGemini(settings, messages, systemInstruction, signal);
}

async function* _streamGemini(
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction: string | undefined,
    signal?: AbortSignal
): AsyncGenerator<string> {
    // Same fix as _makeGeminiRequest: peel off system messages and merge into
    // systemInstruction. Otherwise the jailbreak (trailing system message)
    // would be sent as the new user message via sendMessageStream.
    const normalized = normalizeMessagesForGemini(messages, systemInstruction);
    const cleanMessages = normalized.messages;
    const finalSystemInstruction = normalized.systemInstruction;

    if (cleanMessages.length === 0) {
        return;
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || process.env.API_KEY });

    const geminiConfig: any = {
        temperature: settings.temperature,
        safetySettings: [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" },
        ]
    };
    if (finalSystemInstruction) geminiConfig.systemInstruction = finalSystemInstruction;

    // Merge adjacent same-role messages for Gemini SDK
    const rawHistory = cleanMessages.slice(0, -1);
    const alternatingHistory: any[] = [];
    for (let i = 0; i < rawHistory.length; i++) {
        const currentMsg = rawHistory[i];
        const mappedRole = currentMsg.role === 'assistant' || currentMsg.role === 'model' ? 'model' : 'user';
        if (alternatingHistory.length > 0 && alternatingHistory[alternatingHistory.length - 1].role === mappedRole) {
            alternatingHistory[alternatingHistory.length - 1].parts[0].text += `\n\n${currentMsg.content}`;
        } else {
            alternatingHistory.push({
                role: mappedRole,
                parts: [{ text: currentMsg.content || " " }]
            });
        }
    }

    const chat = ai.chats.create({
        model: settings.model,
        config: geminiConfig,
        history: alternatingHistory
    });

    const lastMsg = cleanMessages[cleanMessages.length - 1];

    try {
        const stream = await chat.sendMessageStream({
            message: lastMsg.content || "Lanjutkan"
        });

        let openedThink = false;
        for await (const chunk of stream) {
            if (signal?.aborted) break;

            // Plain text delta
            const text = chunk?.text;
            if (text) yield text;

            // Reasoning parts — Gemini may surface them via parts with thought:true
            // (depends on SDK version). Wrap in <think> tags so the UI can
            // separate them from content.
            try {
                const parts = (chunk as any)?.candidates?.[0]?.content?.parts || [];
                for (const p of parts) {
                    if (p?.thought && p?.text) {
                        if (!openedThink) {
                            yield `<think>`;
                            openedThink = true;
                        }
                        yield p.text;
                    }
                }
            } catch {
                // ignore
            }
        }
        if (openedThink) yield `</think>\n`;
    } catch (error: any) {
        const errMsg = error.message || "";
        if (errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("quota")) {
            throw new Error("Telah mencapai batas kuota (Rate Limit/Token Per Minute). Pada API key gratis, jumlah teks yang dikirim tidak boleh melebihi batas. Solusi: Kurangi 'Batas Konteks' di pengaturan, atau gunakan model versi 'Flash'.");
        }
        throw error;
    }
}

async function* _streamOpenAICompat(
    settings: AppSettings,
    messages: { role: string; content: string }[],
    systemInstruction: string | undefined,
    jwtOverride: string | undefined,
    signal?: AbortSignal
): AsyncGenerator<string> {
    const { endpoint, apiKey, providerName, modelId, temperature } = resolveProviderConfig(settings);
    const finalApiKey = jwtOverride || apiKey;

    const payloadMessages: any[] = [];
    if (systemInstruction) {
        payloadMessages.push({ role: "system", content: systemInstruction });
    }
    const safeMessages = messages.map(m => ({ ...m, content: m.content || " " }));
    payloadMessages.push(...safeMessages);

    const payload: any = {
        model: modelId,
        messages: payloadMessages,
        temperature,
        stream: true,
    };

    if (settings.serviceProvider === 'nvidia') {
        payload.max_tokens = 4096;
        payload.top_p = 1.0;
        if (modelId === 'z-ai/glm5') {
            payload.chat_template_kwargs = {
                enable_thinking: true,
                clear_thinking: false
            };
        }
    }

    // Don't send `Accept: text/event-stream` — it can trigger CORS preflight
    // on some servers that don't whitelist it. The `stream: true` in the body
    // is what tells the server to stream, not the Accept header. Use a
    // permissive `*/*` so we also handle providers that ignore `stream: true`
    // and return a regular JSON response.
    const headers: any = {
        'Content-Type': 'application/json',
        'Accept': '*/*'
    };
    if (finalApiKey) headers['Authorization'] = `Bearer ${finalApiKey}`;

    let response: Response;
    try {
        const useProxy = needsProxy(settings);
        if (useProxy) {
            response = await proxyFetch(endpoint, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
            });
        } else {
            response = await fetch(endpoint, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
                mode: 'cors',
                signal
            });
        }
    } catch (error: any) {
        if (error.name === 'TypeError' && error.message === 'Failed to fetch') {
            throw new Error(`${providerName} Network Error. Kemungkinan CORS atau parameter max_tokens terlalu tinggi. Coba gunakan Proxy atau kurangi context.`);
        }
        throw error;
    }

    if (!response.ok) {
        // Some error responses are SSE-formatted, some are JSON — try both
        let errorMsg = "";
        try {
            const txt = await response.text();
            try {
                const err = JSON.parse(txt);
                errorMsg = err.error?.message || err.message || "";
            } catch {
                errorMsg = txt.slice(0, 500);
            }
        } catch {}
        if (!errorMsg) {
            if (response.status === 502) {
                errorMsg = "Bad Gateway (502) - Server/Proxy tidak dapat merespons atau sedang down.";
            } else {
                errorMsg = `Status ${response.status} ${response.statusText || 'Unknown Error'}`;
            }
        }
        throw new Error(`${providerName} Error: ${errorMsg}`);
    }

    // Check content-type — some providers ignore `stream: true` and return
    // a regular JSON response. In that case, parse it as JSON and yield the
    // full content as a single chunk.
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
        // Non-streaming JSON response despite stream:true
        try {
            const data = await response.json();
            const message = data.choices?.[0]?.message;
            let content = message?.content || "";
            if (message?.reasoning_content) {
                content = `<think>${message.reasoning_content}</think>\n${content}`;
            }
            if (content) yield content;
        } catch (err) {
            console.warn('Failed to parse JSON streaming fallback:', err);
        }
        return;
    }

    // Parse SSE stream
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Stream tidak tersedia di response ini.');

    const decoder = new TextDecoder();
    let buffer = '';
    let openedThink = false;
    let chunksYielded = 0;

    try {
        while (true) {
            if (signal?.aborted) break;
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            // SSE events are separated by \n\n
            const events = buffer.split('\n\n');
            buffer = events.pop() || ''; // keep the last partial event

            for (const evt of events) {
                const lines = evt.split('\n');
                for (const line of lines) {
                    if (!line.startsWith('data:')) continue;
                    const data = line.slice(5).trim();
                    if (!data) continue;
                    if (data === '[DONE]') return;
                    try {
                        const json = JSON.parse(data);
                        const delta = json.choices?.[0]?.delta;
                        if (!delta) continue;

                        // Content delta
                        if (delta.content) {
                            yield delta.content;
                            chunksYielded++;
                        }

                        // Reasoning delta (various provider conventions)
                        const reasoning =
                            delta.reasoning ||
                            delta.reasoning_content ||
                            delta.thinking;
                        if (reasoning) {
                            if (!openedThink) {
                                yield `<think>`;
                                openedThink = true;
                            }
                            yield reasoning;
                            chunksYielded++;
                        }
                    } catch {
                        // ignore non-JSON lines (e.g. keepalive comments)
                    }
                }
            }
        }
        if (openedThink) yield `</think>\n`;

        // Fallback: if we yielded nothing but the stream completed, the
        // provider may have sent a final non-SSE chunk. Try to parse the
        // remaining buffer as JSON.
        if (chunksYielded === 0 && buffer.trim()) {
            try {
                const json = JSON.parse(buffer.trim());
                const message = json.choices?.[0]?.message;
                let content = message?.content || "";
                if (message?.reasoning_content) {
                    content = `<think>${message.reasoning_content}</think>\n${content}`;
                }
                if (content) yield content;
            } catch {
                // Last resort: yield the raw buffer
                if (buffer.trim()) yield buffer.trim();
            }
        }
    } finally {
        try { reader.releaseLock(); } catch {}
    }
}

// ============================================================================
// MAIN GENERATION ENTRYPOINTS
// ============================================================================

/**
 * Build the full prompt (system + messages) using the new preset manager.
 * Returns the mutable messages array that will be sent to the LLM, after
 * running extension hooks (CHAT_COMPLETION_PROMPT_READY) that may modify it
 * in place.
 */
async function buildMutableMessages(
    history: Message[],
    newMessage: string,
    character: Character,
    settings: AppSettings,
    activeSummary?: { content: string; messageCount: number } | null
): Promise<{ mutableMessages: { role: string; content: string }[]; activeLoreIds: string[] }> {
    // Sanitize + migrate settings in-memory (does not mutate caller's settings)
    const sanitized = sanitizePresetSettings(settings);

    // Trim history by token budget
    let historyToSend = history;
    if (activeSummary && activeSummary.messageCount > 0 && history.length >= activeSummary.messageCount) {
        historyToSend = history.slice(activeSummary.messageCount);
    }
    historyToSend = prepareHistory(historyToSend, newMessage, settings.contextLimit);

    // Use the new preset manager to assemble the prompt
    const assembled = assemblePrompt({
        character,
        settings: sanitized,
        history: historyToSend,
        newMessage,
        activeSummary,
    });

    // Build mutable messages: systemInstruction as first system message,
    // then assembled.messages (which includes chat history + jailbreak).
    const mutableMessages: { role: string; content: string }[] = [];

    // Megumin macro payload (legacy v1.2 compatibility for Megumin-Suite extension)
    const meguminPayload = "\n\n[[main]]\n[[OOC]]\n[[control]]\n[[COT]]\n[[THINK]]\n[[aiprompt]]\n[[Language]]\n[[pronouns]]\n[[count]]\n[[DNRATIO]]\n[[onomato]]\n";

    if (assembled.systemInstruction) {
        mutableMessages.push({ role: "system", content: assembled.systemInstruction + meguminPayload });
    } else {
        mutableMessages.push({ role: "system", content: meguminPayload });
    }
    mutableMessages.push(...assembled.messages);

    // Flush extension prompts (setExtensionPrompt() registrations)
    try { flushExtensionPromptsInto(mutableMessages); } catch (e) { console.warn('flushExtensionPromptsInto failed', e); }

    // Notify generation_started
    try { await globalEventBus.emit(EVENT_TYPES.GENERATION_STARTED, { messages: mutableMessages }); } catch (e) { console.warn(e); }

    // Allow extensions to modify mutableMessages in place
    await globalEventBus.emit(EVENT_TYPES.CHAT_COMPLETION_PROMPT_READY, { messages: mutableMessages });

    // Re-extract system instruction after extensions modify it
    // (Megumin extension may rewrite [[main]] etc. — clean up unused macros here)
    return { mutableMessages, activeLoreIds: assembled.activeLoreIds };
}

function cleanupMeguminMacros(content: string): string {
    if (!content) return content;
    const macros = ["[[main]]", "[[OOC]]", "[[control]]", "[[COT]]", "[[THINK]]", "[[aiprompt]]", "[[Language]]", "[[pronouns]]", "[[count]]", "[[DNRATIO]]", "[[onomato]]"];
    for (const tr of macros) {
        const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        content = content.replace(new RegExp(`^[ \\t]*${escapeRegex(tr)}[ \\t]*\\r?\\n?`, 'gm'), "");
        content = content.replace(new RegExp(escapeRegex(tr), 'g'), "");
    }
    return content;
}

function splitSystemFromMessages(
    mutableMessages: { role: string; content: string }[]
): { finalSystemInstruction: string; finalMessages: { role: string; content: string }[] } {
    let finalSystemInstruction = "";
    const finalMessages: { role: string; content: string }[] = [];

    for (const m of mutableMessages) {
        const content = cleanupMeguminMacros(m.content || "");
        if (m.role === 'system' && finalMessages.length === 0) {
            finalSystemInstruction += (finalSystemInstruction ? "\n\n" : "") + content;
        } else {
            finalMessages.push({ ...m, content });
        }
    }
    return { finalSystemInstruction, finalMessages };
}

// ----------------------------------------------------------------------------
// Non-streaming reply
// ----------------------------------------------------------------------------

export const generateReply = async (
    history: Message[],
    newMessage: string,
    character: Character,
    settings: AppSettings,
    activeSummary?: { content: string, messageCount: number } | null
): Promise<{ content: string; activeLoreIds: string[] }> => {
    const { mutableMessages, activeLoreIds } = await buildMutableMessages(
        history, newMessage, character, settings, activeSummary
    );

    const { finalSystemInstruction, finalMessages } = splitSystemFromMessages(mutableMessages);

    try {
        const content = await makeLLMRequest(settings, finalMessages, finalSystemInstruction || undefined);
        return { content, activeLoreIds };
    } catch (error: any) {
        console.error("AI Generation Error:", error);
        throw new Error(error.message || "Gagal menghubungi AI Service.");
    }
};

// ----------------------------------------------------------------------------
// Streaming reply — yields incremental text chunks
// ----------------------------------------------------------------------------

export const generateReplyStream = async function* (
    history: Message[],
    newMessage: string,
    character: Character,
    settings: AppSettings,
    activeSummary?: { content: string, messageCount: number } | null,
    signal?: AbortSignal
): AsyncGenerator<{ chunk: string; activeLoreIds?: string[] }, void, unknown> {
    const { mutableMessages, activeLoreIds } = await buildMutableMessages(
        history, newMessage, character, settings, activeSummary
    );

    const { finalSystemInstruction, finalMessages } = splitSystemFromMessages(mutableMessages);

    // Emit a sentinel with activeLoreIds first so the caller can pick it up
    yield { chunk: '', activeLoreIds };

    try {
        for await (const chunk of makeLLMRequestStream(settings, finalMessages, finalSystemInstruction || undefined, signal)) {
            yield { chunk };
        }
    } catch (error: any) {
        console.error("AI Streaming Error:", error);
        throw new Error(error.message || "Gagal menghubungi AI Service.");
    }
};

// ============================================================================
// LORE EXTRACTION (unchanged from v1.2 — utility used by ChatPage)
// ============================================================================

export const extractNewLore = async (
    history: Message[],
    settings: AppSettings,
    character: Character
): Promise<Partial<LorebookEntry>[]> => {
    if (history.length < 2) return [];

    const lastMessages = history.slice(-4).map(m => `[${m.role.toUpperCase()}]: ${m.content}`).join('\n');
    const existingKeys = (character.lorebook || []).flatMap(e => e.keys).join(', ');

    const prompt = `
    Analisis potongan chat berikut antara User dan Karakter (${character.name}).
    Tentukan apakah ada informasi BARU yang permanen atau penting yang muncul (seperti: item baru yang didapat, fakta dunia baru, perubahan hubungan, lokasi baru yang ditemukan).

    Chat Terbaru:
    ${lastMessages}

    Kata Kunci Lorebook yang Sudah Ada:
    ${existingKeys}

    Instruksi:
    1. Identifikasi informasi yang belum ada di Lorebook.
    2. Jika ada, buatlah entri Lorebook baru.
    3. Kembalikan dalam format JSON ARRAY berisi objek: { keys: string[], entry: string }.
    4. "keys" harus berisi kata kunci utama untuk memicu lore ini di masa depan (bahasa Inggris & Indonesia).
    5. "entry" adalah penjelasan lore-nya secara singkat dan padat.
    6. JANGAN mengulang lore yang sudah ada. Jika tidak ada yang baru, kembalikan array kosong [].
    7. Kembalikan HANYA JSON array murni.

    Contoh Output:
    [
      { "keys": ["Pedang Naga", "Dragon Sword"], "entry": "Pedang legendaris yang ditemukan User di gua terlarang. Memiliki kekuatan api." }
    ]
    `;

    try {
        const responseText = await makeLLMRequest(
            settings,
            [{ role: 'user', content: prompt }],
            "You are a smart lore extractor. You identify new world building elements from a chat. You output ONLY a JSON array, or empty array [] if nothing new found.",
            true
        );

        let cleanText = responseText.trim();
        if (cleanText.startsWith('```')) {
            cleanText = cleanText.replace(/^```(json)?\n?/, '').replace(/\n?```$/, '');
        }

        const newEntries = JSON.parse(cleanText);
        if (Array.isArray(newEntries)) {
            return newEntries;
        }
        return [];
    } catch (e) {
        console.error("Lore Extraction Failed", e);
        return [];
    }
};

// ============================================================================
// LOREBOOK KEY TRANSLATION (unchanged from v1.2)
// ============================================================================

export const translateLorebookKeys = async (
    entries: LorebookEntry[],
    settings: AppSettings
): Promise<LorebookEntry[]> => {
    const allKeys = Array.from(new Set(entries.flatMap(e => e.keys)));
    if (allKeys.length === 0) return entries;

    const prompt = `
    Saya memiliki daftar kata kunci (keywords) untuk Lorebook Roleplay.
    Sebagian besar dalam Bahasa Inggris. Saya ingin kamu menambahkan terjemahan Bahasa Indonesia untuk setiap kata kunci agar lorebook ini bekerja saat saya chatting dalam bahasa Indonesia.

    Daftar Kata Kunci:
    ${JSON.stringify(allKeys)}

    Instruksi:
    1. Untuk setiap kata kunci, berikan terjemahan bahasa Indonesianya yang relevan.
    2. Kembalikan dalam format JSON Object murni. Jangan gunakan Markdown formatting.
    3. Key adalah kata kunci asli, Value adalah ARRAY string yang berisi kata kunci asli DAN terjemahannya (dan variasi sinonim umum jika perlu).
    4. JANGAN hapus kata kunci asli.

    Contoh Output JSON:
    {
       "Kingdom": ["Kingdom", "Kerajaan", "Kekaisaran"],
       "Excalibur": ["Excalibur", "Pedang Excalibur"],
       "School": ["School", "Sekolah", "Akademi"]
    }
    `;

    try {
        const responseText = await makeLLMRequest(
            settings,
            [{ role: 'user', content: prompt }],
            "You are a helpful translator assistant. You output only valid JSON. No Markdown.",
            true
        );

        let cleanText = responseText.trim();
        if (cleanText.startsWith('```')) {
            cleanText = cleanText.replace(/^```(json)?\n?/, '').replace(/\n?```$/, '');
        }

        const translationMap = JSON.parse(cleanText);

        const updatedEntries = entries.map(entry => {
            let newKeys = new Set<string>();
            entry.keys.forEach(k => {
                newKeys.add(k);
                if (translationMap[k] && Array.isArray(translationMap[k])) {
                    translationMap[k].forEach((translated: string) => newKeys.add(translated));
                }
            });
            return { ...entry, keys: Array.from(newKeys) };
        });

        return updatedEntries;
    } catch (e) {
        console.error("Translation Failed", e);
        throw new Error("Gagal menerjemahkan keys. Pastikan API Key valid dan model mendukung JSON.");
    }
};
