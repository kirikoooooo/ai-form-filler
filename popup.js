/**
 * AI Form Filler — Popup UI Controller
 */

// ─── DOM Elements ──────────────────────────────────────────────────────────

const fillBtn = document.getElementById('fillBtn');
const clearBtn = document.getElementById('clearBtn');
const statusArea = document.getElementById('statusArea');
const statusIcon = document.getElementById('statusIcon');
const statusText = document.getElementById('statusText');
const progressBar = document.getElementById('progressBar');
const progressFill = document.getElementById('progressFill');
const stats = document.getElementById('stats');
const fieldCount = document.getElementById('fieldCount');
const filledCount = document.getElementById('filledCount');
const skippedCount = document.getElementById('skippedCount');
const languageSelect = document.getElementById('languageSelect');
const styleSelect = document.getElementById('styleSelect');
const optionsLink = document.getElementById('optionsLink');
const reloadLink = document.getElementById('reloadLink');

let currentFormData = null;
let isFilling = false;

// ─── Initialization ────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  // Load saved settings
  await loadSettings();
  // Scan the current page for form fields
  await scanPage();
});

// ─── Settings ──────────────────────────────────────────────────────────────

async function loadSettings() {
  try {
    const settings = await chrome.runtime.sendMessage({ action: 'getSettings' });
    if (settings.success) {
      languageSelect.value = settings.data.language || 'zh-CN';
      styleSelect.value = settings.data.fillStyle || 'realistic';
    }
  } catch (err) {
    // Settings not loaded — defaults will be used
  }
}

async function saveSettings() {
  await chrome.storage.sync.set({
    language: languageSelect.value,
    fillStyle: styleSelect.value,
  });
}

languageSelect.addEventListener('change', saveSettings);
styleSelect.addEventListener('change', saveSettings);

// ─── Page Scanning ─────────────────────────────────────────────────────────

async function scanPage() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      showStatus('error', '无法获取当前页面');
      return;
    }

    const response = await chrome.tabs.sendMessage(tab.id, { action: 'extractFormFields' });

    if (response && response.success && response.data) {
      currentFormData = response.data;
      const totalFields = currentFormData.fields.length;
      fieldCount.textContent = totalFields;

      if (totalFields === 0) {
        showStatus('warning', '当前页面未检测到表单字段');
        fillBtn.disabled = true;
      } else {
        showStatus('success', `检测到 ${totalFields} 个表单字段`);
        fillBtn.disabled = false;
        stats.classList.remove('hidden');
      }
    } else {
      showStatus('error', '无法解析页面表单');
      fillBtn.disabled = true;
    }
  } catch (err) {
    // Retry: inject content script if not present
    await ensureContentScriptInjected();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'extractFormFields' });
      if (response && response.success && response.data) {
        currentFormData = response.data;
        const totalFields = currentFormData.fields.length;
        fieldCount.textContent = totalFields;
        showStatus('success', `检测到 ${totalFields} 个表单字段`);
        fillBtn.disabled = totalFields === 0;
        if (totalFields > 0) stats.classList.remove('hidden');
        return;
      }
    } catch (err2) {
      showStatus('error', '请刷新页面后重试');
      fillBtn.disabled = true;
    }
  }
}

async function ensureContentScriptInjected() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
  } catch (e) {
    // Best effort
  }
}

// ─── Fill Form ─────────────────────────────────────────────────────────────

fillBtn.addEventListener('click', async () => {
  if (isFilling) return;
  if (!currentFormData || currentFormData.fields.length === 0) return;

  isFilling = true;
  fillBtn.disabled = true;
  clearBtn.disabled = true;
  showProgress(true);
  showStatus('info', '正在调用 AI 分析表单...');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // 1. Send form data to background for AI processing
    const aiResponse = await chrome.runtime.sendMessage({
      action: 'fillForm',
      formData: currentFormData,
    });

    if (!aiResponse.success) {
      if (aiResponse.needsConfig) {
        showStatus('error', '请先设置 DeepSeek API Key');
        // Open options page
        chrome.runtime.openOptionsPage();
      } else {
        showStatus('error', aiResponse.error || 'AI 处理失败');
      }
      return;
    }

    showStatus('info', 'AI 分析完成，正在填写表单...');

    // 2. Send the field values to content script to fill
    const fillResponse = await chrome.tabs.sendMessage(tab.id, {
      action: 'fillFields',
      fieldValues: aiResponse.data.fieldValues,
    });

    if (fillResponse.success) {
      const { filled, skipped, errors } = fillResponse.data;
      filledCount.textContent = filled;
      skippedCount.textContent = skipped;
      stats.classList.remove('hidden');

      if (errors && errors.length > 0) {
        showStatus('warning', `填写完成：${filled} 成功, ${skipped} 跳过, ${errors.length} 错误`);
      } else {
        showStatus('success', `✅ 表单填写完成！已填写 ${filled} 个字段`);
      }

      // Flash the stats
      stats.classList.add('highlight');
      setTimeout(() => stats.classList.remove('highlight'), 2000);
    } else {
      showStatus('error', '字段填充失败');
    }
  } catch (err) {
    showStatus('error', `错误: ${err.message}`);
    console.error('Fill error:', err);
  } finally {
    isFilling = false;
    fillBtn.disabled = false;
    clearBtn.disabled = false;
    showProgress(false);
  }
});

// ─── Clear Form ────────────────────────────────────────────────────────────

clearBtn.addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Use content script to clear all fields
    await chrome.tabs.sendMessage(tab.id, {
      action: 'fillFields',
      fieldValues: buildClearValues(currentFormData),
    });

    filledCount.textContent = '0';
    skippedCount.textContent = '0';
    showStatus('info', '表单已清空');
  } catch (err) {
    showStatus('error', `清空失败: ${err.message}`);
  }
});

function buildClearValues(formData) {
  if (!formData) return {};
  const values = {};
  for (const f of formData.fields) {
    if (f.type === 'checkbox') {
      values[f.key] = { checked: false };
    } else if (f.type === 'radio') {
      values[f.key] = { value: '' };
    } else {
      values[f.key] = { value: '' };
    }
  }
  return values;
}

// ─── UI Helpers ────────────────────────────────────────────────────────────

function showStatus(type, text) {
  statusArea.classList.remove('hidden');
  statusArea.className = `status-area status-${type}`;
  statusText.textContent = text;

  const icons = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: '🔵',
  };
  statusIcon.textContent = icons[type] || '';
}

function showProgress(visible) {
  if (visible) {
    progressBar.classList.remove('hidden');
    progressFill.style.width = '0%';
    // Animate
    requestAnimationFrame(() => {
      progressFill.style.width = '90%';
    });
  } else {
    progressFill.style.width = '100%';
    setTimeout(() => {
      progressBar.classList.add('hidden');
      progressFill.style.width = '0%';
    }, 300);
  }
}

// ─── Footer Links ──────────────────────────────────────────────────────────

optionsLink.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

reloadLink.addEventListener('click', async (e) => {
  e.preventDefault();
  stats.classList.add('hidden');
  showStatus('info', '正在重新检测...');
  await scanPage();
});
