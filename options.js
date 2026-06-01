/**
 * AI Form Filler — Options Page Controller
 */

// ─── DOM Elements ──────────────────────────────────────────────────────────

const apiKeyInput = document.getElementById('apiKeyInput');
const toggleKeyBtn = document.getElementById('toggleKeyBtn');
const apiKeyStatus = document.getElementById('apiKeyStatus');
const testKeyBtn = document.getElementById('testKeyBtn');
const defaultLanguage = document.getElementById('defaultLanguage');
const defaultStyle = document.getElementById('defaultStyle');
const personaGroup = document.getElementById('personaGroup');
const personaInput = document.getElementById('personaInput');
const saveBtn = document.getElementById('saveBtn');
const saveStatus = document.getElementById('saveStatus');
const modelRadios = document.querySelectorAll('input[name="model"]');

// ─── Initialization ────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', loadSettings);

// ─── Load Settings ─────────────────────────────────────────────────────────

async function loadSettings() {
  const defaults = {
    apiKey: '',
    model: 'deepseek-v4-flash',
    language: 'zh-CN',
    fillStyle: 'realistic',
    customPersona: '',
  };

  try {
    const settings = await chrome.storage.sync.get(defaults);
    apiKeyInput.value = settings.apiKey || '';
    defaultLanguage.value = settings.language || 'zh-CN';
    defaultStyle.value = settings.fillStyle || 'realistic';
    personaInput.value = settings.customPersona || '';

    // Set model radio
    const selectedModel = settings.model || 'deepseek-v4-flash';
    modelRadios.forEach(r => {
      r.checked = r.value === selectedModel;
    });

    // Toggle persona visibility
    togglePersonaField();
  } catch (err) {
    showApiKeyStatus('error', 'Failed to load settings');
  }
}

// ─── Save Settings ─────────────────────────────────────────────────────────

saveBtn.addEventListener('click', async () => {
  const settings = {
    apiKey: apiKeyInput.value.trim(),
    model: document.querySelector('input[name="model"]:checked')?.value || 'deepseek-v4-flash',
    language: defaultLanguage.value,
    fillStyle: defaultStyle.value,
    customPersona: personaInput.value.trim(),
  };

  try {
    await chrome.storage.sync.set(settings);
    showSaveStatus('✅ 设置已保存');
  } catch (err) {
    showSaveStatus('❌ 保存失败: ' + err.message);
  }
});

// ─── Toggle API Key Visibility ────────────────────────────────────────────

toggleKeyBtn.addEventListener('click', () => {
  const isPassword = apiKeyInput.type === 'password';
  apiKeyInput.type = isPassword ? 'text' : 'password';
  toggleKeyBtn.textContent = isPassword ? '🙈' : '👁️';
});

// ─── Test API Key ──────────────────────────────────────────────────────────

testKeyBtn.addEventListener('click', async () => {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    showApiKeyStatus('warning', '请先输入 API Key');
    return;
  }

  testKeyBtn.disabled = true;
  testKeyBtn.textContent = '⏳ 测试中...';
  showApiKeyStatus('info', '正在测试连接...');

  try {
    const url = 'https://api.deepseek.com/v1/chat/completions';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-v4-flash',
        messages: [{ role: 'user', content: 'Reply with just: OK' }],
        max_tokens: 10,
      }),
    });

    if (response.ok) {
      showApiKeyStatus('success', '✅ API Key 有效，连接成功！');
    } else {
      const errData = await response.json().catch(() => ({}));
      const msg = errData?.error?.message || `HTTP ${response.status}`;
      showApiKeyStatus('error', `❌ 连接失败: ${msg}`);
    }
  } catch (err) {
    showApiKeyStatus('error', `❌ 网络错误: ${err.message}`);
  } finally {
    testKeyBtn.disabled = false;
    testKeyBtn.textContent = '🧪 测试连接';
  }
});

// ─── Persona Toggle ────────────────────────────────────────────────────────

defaultStyle.addEventListener('change', togglePersonaField);

function togglePersonaField() {
  personaGroup.style.display = defaultStyle.value === 'custom' ? 'block' : 'none';
}

// ─── UI Helpers ────────────────────────────────────────────────────────────

function showApiKeyStatus(type, text) {
  apiKeyStatus.textContent = text;
  apiKeyStatus.className = `status-msg status-${type}`;
  apiKeyStatus.classList.remove('hidden');
  setTimeout(() => apiKeyStatus.classList.add('hidden'), 5000);
}

function showSaveStatus(text) {
  saveStatus.textContent = text;
  saveStatus.classList.remove('hidden');
  setTimeout(() => saveStatus.classList.add('hidden'), 3000);
}
