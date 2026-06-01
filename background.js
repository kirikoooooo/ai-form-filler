/**
 * AI Form Filler — Background Service Worker
 *
 * Responsible for:
 *  - Calling the DeepSeek API on behalf of the content script
 *  - Building the AI prompt from extracted form structure
 *  - Parsing & validating the AI response
 */

// ─── Configuration ─────────────────────────────────────────────────────────

const DEEPSEEK_API_BASE = 'https://api.deepseek.com/v1/chat/completions';
const DEFAULT_MODEL = 'deepseek-v4-flash';

/** Get stored settings. */
async function getSettings() {
  const defaults = {
    apiKey: '',
    model: DEFAULT_MODEL,
    language: 'zh-CN',
    fillStyle: 'realistic', // realistic | random | custom
    customPersona: '',
  };
  const result = await chrome.storage.sync.get(defaults);
  return result;
}

// ─── AI Prompt Builder ─────────────────────────────────────────────────────

/**
 * Build the system prompt that instructs the AI how to fill forms.
 */
function buildSystemPrompt(language, fillStyle, customPersona) {
  const langMap = {
    'zh-CN': 'Chinese (Simplified)',
    'en-US': 'English (US)',
    'ja-JP': 'Japanese',
    'ko-KR': 'Korean',
  };
  const langName = langMap[language] || 'Chinese';

  let persona = '';
  if (fillStyle === 'custom' && customPersona) {
    persona = `\nPersona: ${customPersona}`;
  } else if (fillStyle === 'realistic') {
    persona = `\nGenerate realistic, plausible values as if a real person is filling out the form.`;
  } else if (fillStyle === 'random') {
    persona = `\nGenerate random but valid test data.`;
  }

  return `You are an expert web form filling assistant. Your task is to analyze a web form's structure and return appropriate fill values.

${persona}

All text content should be in ${langName}.

## Rules for filling fields:

1. **Text inputs** (text, email, password, url, tel, number, search, date, time, datetime-local, month, week, color, range, textarea):
   - Match the field label/placeholder/name to determine the content type
   - For personal info: use realistic but fictitious data (never real personal data)
   - Email: use example.com domain
   - Phone: use format appropriate to locale
   - Password: generate a plausible strong password (8+ chars, mixed case, numbers, symbols)
   - URLs: use example.com
   - Numbers: use reasonable values within any specified min/max

2. **Select dropdowns**:
   - Choose the most common/reasonable option unless the label suggests otherwise
   - For country: match the language locale
   - For state/province: match the country

3. **Checkboxes**:
   - Check "agree to terms", "subscribe", "I consent" type checkboxes — always true
   - For optional preferences: check about 50% of them
   - If multiple checkboxes exist (e.g., interests), select 2-3 reasonable ones

4. **Radio buttons**:
   - Select the most reasonable/common option
   - For gender: prefer "Prefer not to say" unless required
   - For yes/no: prefer "Yes" for positive questions, "No" for negative ones

5. **Textareas**:
   - Provide 1-3 sentences of coherent, relevant text
   - Match the topic implied by the label

6. **Special fields**:
   - Date of birth: generate an adult age (25-45 years old)
   - Credit card: NEVER generate real-looking credit card numbers
   - SSN / ID numbers: use obvious placeholder patterns like "000-00-0000"

## Output format:

Return ONLY valid JSON (no markdown, no code fences) in exactly this structure:

{
  "fields": {
    "element_key_1": { "value": "filled value" },
    "checkbox_key": { "checked": true },
    "radio_key": { "value": "option_value" },
    "select_key": { "value": "option_value" }
  }
}`;
}

/**
 * Build the user prompt containing the actual form structure.
 */
function buildUserPrompt(formData) {
  const { fields, pageInfo } = formData;

  let prompt = `## Page Information
- Title: ${pageInfo.title}
- URL: ${pageInfo.url}
- Heading: ${pageInfo.heading}
- Page Summary: ${pageInfo.summary || '(none)'}

## Form Fields (${fields.length} total)

`;

  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    prompt += `### Field ${i + 1}: \`${f.key}\`\n`;
    prompt += `- Type: ${f.type} (${f.tag})\n`;
    prompt += `- Label: "${f.label}"\n`;
    if (f.name) prompt += `- Name attribute: "${f.name}"\n`;
    if (f.placeholder) prompt += `- Placeholder: "${f.placeholder}"\n`;
    if (f.required) prompt += `- Required: yes\n`;
    if (f.context) prompt += `- Surrounding context: "${f.context.substring(0, 300)}"\n`;

    if (f.options && f.options.length > 0) {
      prompt += `- Available options:\n`;
      for (const opt of f.options) {
        const sel = opt.selected ? ' [currently selected]' : '';
        prompt += `  * "${opt.value}" — "${opt.text}"${sel}\n`;
      }
    }

    if (f.type === 'checkbox') {
      prompt += `- Currently checked: ${f.checked ? 'yes' : 'no'}\n`;
    }

    if (f.min !== undefined) prompt += `- Min: ${f.min}\n`;
    if (f.max !== undefined) prompt += `- Max: ${f.max}\n`;

    prompt += '\n';
  }

  prompt += `\nFill in ALL ${fields.length} fields. Return the JSON now.`;
  return prompt;
}

// ─── DeepSeek API Call ──────────────────────────────────────────────────────

/**
 * Call the DeepSeek API (OpenAI-compatible format).
 */
async function callDeepSeekAPI(apiKey, model, formData, language, fillStyle, customPersona) {
  const systemPrompt = buildSystemPrompt(language, fillStyle, customPersona);
  const userPrompt = buildUserPrompt(formData);

  const url = DEEPSEEK_API_BASE;

  const body = {
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.4,
    top_p: 0.95,
    max_tokens: 8192,
    // V4: use non-thinking for fast form filling
    thinking_mode: 'non-thinking',
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`DeepSeek API error (${response.status}): ${errorText}`);
  }

  const data = await response.json();

  // Extract the text response (OpenAI-compatible format)
  const text = data?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('No text in DeepSeek response: ' + JSON.stringify(data));
  }

  return text;
}

/**
 * Parse the AI response, handling markdown fences and other wrappers.
 */
function parseAIResponse(text) {
  // Strip markdown code fences if present
  let cleaned = text.trim();

  // Remove ```json ... ``` wrapper
  const fenceMatch = cleaned.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  // Try to find JSON object in the text
  const jsonMatch = cleaned.match(/\{[\s\S]*"fields"[\s\S]*\}/);
  if (jsonMatch) {
    cleaned = jsonMatch[0];
  }

  try {
    return JSON.parse(cleaned);
  } catch (e) {
    // Last resort: try to fix common JSON issues
    cleaned = cleaned
      .replace(/,\s*}/g, '}')
      .replace(/,\s*]/g, ']')
      .replace(/[“”]/g, '"') // smart quotes
      .replace(/[‘’]/g, "'"); // smart single quotes
    return JSON.parse(cleaned);
  }
}

// ─── Message Handlers ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'fillForm') {
    handleFillForm(message.formData, sender)
      .then(sendResponse)
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // Keep channel open for async
  }

  if (message.action === 'getSettings') {
    getSettings()
      .then(settings => sendResponse({ success: true, data: settings }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  return false;
});

/**
 * Main handler: extract fields → call AI → return fill values.
 */
async function handleFillForm(formData, sender) {
  const settings = await getSettings();

  if (!settings.apiKey) {
    return {
      success: false,
      error: 'API key not configured. Please set your DeepSeek API key in the extension options.',
      needsConfig: true,
    };
  }

  // 1. Call DeepSeek
  const aiResponseText = await callDeepSeekAPI(
    settings.apiKey,
    settings.model,
    formData,
    settings.language,
    settings.fillStyle,
    settings.customPersona,
  );

  // 2. Parse the response
  const parsed = parseAIResponse(aiResponseText);

  if (!parsed.fields) {
    return {
      success: false,
      error: 'AI response did not contain field values. Raw: ' + aiResponseText.substring(0, 500),
      raw: aiResponseText,
    };
  }

  return {
    success: true,
    data: {
      fieldValues: parsed.fields,
      rawResponse: aiResponseText,
    },
  };
}
