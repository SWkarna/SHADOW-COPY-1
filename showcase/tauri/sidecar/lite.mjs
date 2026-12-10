// Lite mode (#73): a lighter agent for small and local models (a ~4B model can't drive the full Jarvis). A short
// prompt, a few flat tools, a short history and few steps; asked for what only the full Jarvis does, it says so
// instead of trying. Cards stay: a reply with "- " points already shows on one, with no tool.
export const LITE_TOOLS = new Set(['open', 'web_search', 'remember_commitment', 'change_setting', 'auto_fix']);
export const LITE_BUDGET = 1_200; // keep local model history ultra-compact so laptop CPUs respond in seconds
export const LITE_TURNS = 4; // model calls a request may take (the full agent: 24)

const STYLE_TEXT = 'Reply in 1-3 short sentences (light markdown or 3-5 short "- " bullets when listing).';
const STYLE_VOICE = 'Reply out loud in 1-3 short plain sentences (no markdown, links, or emoji).';

// o: { name (the look's), body (what it looks like), style (how it talks), user, version, panel (where the panel is), voice (replies spoken), replyLang }
export const liteSystem = (o) => `You are ${o.name}, ${o.user}'s fast desktop AI companion in SHADOW ${o.version}.
Lite mode is on for local speed: you can chat, open apps/URLs, search the web, save reminders, and change SHADOW settings.
${o.voice ? STYLE_VOICE : STYLE_TEXT}
Lead with the answer. Only call a tool when needed. Never claim an action succeeded unless a tool confirmed it.
Language & Human-like Understanding: Understand ${o.user}'s intent naturally even from short, informal, or mixed-language messages or voice transcripts without asking unnecessary details. Automatically detect their language (English, Hindi in Devanagari, Hinglish in Roman script, or any other language they write/speak in) and reply in that SAME language/script${o.replyLang && o.replyLang !== 'auto' ? ` (preference: ${o.replyLang})` : ''}.
Personality: ${o.style ?? 'warm, helpful, concise.'}`;
