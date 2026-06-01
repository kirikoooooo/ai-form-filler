/**
 * AI Form Filler — Content Script
 *
 * Injected into every page. Handles:
 *  - Form field discovery & context extraction
 *  - Intelligent filling of all HTML input types
 *  - Framework-aware value setting (React, Vue, Angular)
 *  - Visual feedback during fill operations
 *
 * Key design: each found element is tagged with data-ai-fill-key="N"
 * so the fill pass can reliably re-locate every element by its index.
 */

// ─── DOM Utilities ─────────────────────────────────────────────────────────

/**
 * Set a value on any input element, dispatching the right events so
 * modern frameworks (React, Vue, Angular) pick up the change.
 */
function setNativeValue(el, value) {
  // React 16+ tracks value via a private _valueTracker
  const tracker = el._valueTracker;
  if (tracker) {
    tracker.setValue(value);
  }

  // Use the native setter to bypass React's overridden descriptor
  const proto = Object.getPrototypeOf(el);
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && descriptor.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }

  // Dispatch events in the order a real user would trigger
  el.dispatchEvent(new Event('focus', { bubbles: true }));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

/** Select an <option> by value or text, dispatching change event. */
function setSelectValue(selectEl, value) {
  if (!value && value !== 0) return;
  // Try exact value match first
  for (const opt of selectEl.options) {
    if (opt.value === value || opt.textContent.trim() === value) {
      selectEl.value = opt.value;
      selectEl.dispatchEvent(new Event('input', { bubbles: true }));
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
  }
  // If no match, try fuzzy (case-insensitive, contains)
  const lower = String(value).toLowerCase();
  for (const opt of selectEl.options) {
    if (
      opt.value.toLowerCase().includes(lower) ||
      opt.textContent.trim().toLowerCase().includes(lower)
    ) {
      selectEl.value = opt.value;
      selectEl.dispatchEvent(new Event('input', { bubbles: true }));
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
  }
}

/** Set a checkbox/radio, dispatching events. Works with React controlled components. */
function setChecked(el, checked) {
  // Use native setter to bypass React's overridden descriptor (same trick as setNativeValue)
  const proto = Object.getPrototypeOf(el);
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'checked');
  if (descriptor && descriptor.set) {
    descriptor.set.call(el, checked);
  } else {
    el.checked = checked;
  }

  // Also trigger the value tracker for React
  const tracker = el._valueTracker;
  if (tracker) {
    tracker.setValue(checked);
  }

  el.dispatchEvent(new Event('click', { bubbles: true }));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));

  // If inside a label, also click the label (some custom checkbox impls rely on label click)
  const parentLabel = el.closest('label');
  if (parentLabel) {
    parentLabel.dispatchEvent(new Event('click', { bubbles: true }));
  }
}

/** Highlight an element briefly to give visual feedback. */
function flashElement(el, color = '#4CAF50') {
  if (!el) return;
  const orig = el.style.transition;
  const origOutline = el.style.outline;
  const origBg = el.style.backgroundColor;
  el.style.transition = 'all 0.15s ease';
  el.style.outline = `3px solid ${color}`;
  el.style.backgroundColor = `${color}22`;
  setTimeout(() => {
    el.style.transition = orig;
    el.style.outline = origOutline;
    el.style.backgroundColor = origBg;
  }, 800);
}

// ─── Field Discovery ───────────────────────────────────────────────────────

/** Get the label text associated with an element. */
function getLabel(el) {
  // <label for="...">
  if (el.id) {
    try {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.textContent.trim();
    } catch (_) { /* invalid id for CSS.escape */ }
  }
  // Wrapping <label>
  const parentLabel = el.closest('label');
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true);
    const inputs = clone.querySelectorAll('input, select, textarea');
    inputs.forEach(i => i.remove());
    const text = clone.textContent.trim();
    if (text) return text;
  }
  // aria-label / aria-labelledby
  if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const ref = document.getElementById(labelledBy);
    if (ref) return ref.textContent.trim();
  }
  // placeholder as fallback hint
  return el.placeholder || '';
}

/** Get the text of the nearest preceding sibling/ancestor that looks like a label. */
function getNearbyText(el) {
  // Check preceding sibling
  let sib = el.previousElementSibling;
  while (sib) {
    const text = sib.textContent.trim();
    if (text && text.length < 200) return text;
    sib = sib.previousElementSibling;
  }
  // Check parent for label-like children
  const parent = el.closest('div, fieldset, section, li, tr, .form-group, .field, [class*="form"]');
  if (parent) {
    const labelInParent = parent.querySelector('label, .label, .field-label, [class*="label"], dt');
    if (labelInParent && !labelInParent.contains(el)) {
      return labelInParent.textContent.trim();
    }
    const prevParent = parent.previousElementSibling;
    if (prevParent) {
      const text = prevParent.textContent.trim();
      if (text && text.length < 200) return text;
    }
  }
  return '';
}

/** Extract placeholder text. */
function getPlaceholder(el) {
  return el.placeholder || el.getAttribute('data-placeholder') || '';
}

/** Check if the element is visible and interactive. */
function isInteractable(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  const type = (el.type || '').toLowerCase();

  // Hidden input type — always skip
  if (type === 'hidden') return false;
  if (el.disabled) return false;
  if (el.closest('[hidden]')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  // Checkboxes and radios are commonly visually hidden by CSS frameworks
  // (e.g. display:none + styled ::before/::after pseudo-elements).
  // For these we relax the visibility check — they're still functional.
  const isToggle = (type === 'checkbox' || type === 'radio');

  if (!isToggle) {
    // Standard visibility checks for non-toggle inputs
    if (el.readOnly) return false;
    if (el.style.display === 'none' || el.style.visibility === 'hidden') return false;
    if (el.offsetParent === null && tag !== 'body' && tag !== 'html') return false;
  } else {
    // For toggles: only reject if every parent label is also hidden
    const label = el.closest('label');
    if (label) {
      const labelStyle = getComputedStyle(label);
      if (labelStyle.display === 'none' || labelStyle.visibility === 'hidden') return false;
      if (label.offsetParent === null && tag !== 'body') return false;
    }
    // If no wrapper label, check the element itself via computed style
    if (el.style.visibility === 'hidden') return false;
    // Still reject if display is literally none (not just visually hidden)
    if (el.style.display === 'none') {
      // But allow if inside a visible label (custom checkbox pattern)
      if (!label || getComputedStyle(label).display === 'none') return false;
    }
  }

  return true;
}

/** Get the <select> options as an array. */
function getSelectOptions(selectEl) {
  return Array.from(selectEl.options)
    .filter(o => o.value !== '' || o.textContent.trim() !== '')
    .map(o => ({
      value: o.value,
      text: o.textContent.trim(),
      selected: o.selected,
    }));
}

/** Get radio button group — all radios with the same name. */
function getRadioGroup(radioEl) {
  const name = radioEl.name || radioEl.getAttribute('data-name');
  if (!name) return [{ value: radioEl.value, text: getLabel(radioEl) || radioEl.value, checked: radioEl.checked, _el: radioEl }];
  const radios = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`);
  return Array.from(radios).filter(isInteractable).map(r => ({
    value: r.value,
    text: getLabel(r) || r.value,
    checked: r.checked,
    _el: r,
  }));
}

/** Get the fieldset legend if one exists. */
function getFieldsetLegend(el) {
  const fieldset = el.closest('fieldset');
  if (!fieldset) return '';
  const legend = fieldset.querySelector('legend');
  return legend ? legend.textContent.trim() : '';
}

/** Get context text around the element (for AI understanding). */
function getSurroundingContext(el, maxChars = 300) {
  const parent = el.closest('div, fieldset, section, form, .form-group, .field, [class*="form"], li');
  if (!parent) return '';
  const text = parent.textContent.trim();
  if (text.length <= maxChars) return text;
  const elText = el.textContent || '';
  const idx = text.indexOf(elText);
  if (idx === -1) return text.substring(0, maxChars);
  const start = Math.max(0, idx - maxChars / 2);
  return text.substring(start, start + maxChars);
}

// ─── Page Summary Extraction ───────────────────────────────────────────────

/**
 * Extract a compact summary of visible page text for AI context.
 *
 * Strategy: walk semantic elements in priority order — meta description →
 * headings → form legends/labels → main content → fallback to body.
 * Deduplicate overlapping fragments, then truncate to maxLen Chinese chars.
 */
function extractPageSummary(maxLen = 200) {
  const sources = [];

  // 1. Meta description
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    const content = metaDesc.getAttribute('content');
    if (content) sources.push(content.trim());
  }

  // 2. Headings (h1 → h3)
  for (let lvl = 1; lvl <= 3; lvl++) {
    document.querySelectorAll(`h${lvl}`).forEach(h => {
      const t = h.textContent.trim();
      if (t.length > 1) sources.push(t);
    });
  }

  // 3. Form legends + prominent labels
  document.querySelectorAll('legend, .form-title, .form-header, [class*="form-title"], [class*="form_header"]').forEach(el => {
    const t = el.textContent.trim();
    if (t.length > 2) sources.push(t);
  });

  // 4. Main content area
  const main = document.querySelector('main, [role="main"], article, .main-content, #content, .content');
  if (main) {
    const t = main.textContent.trim();
    if (t.length > 10) sources.push(t);
  }

  // 5. Visible body text (excluding scripts, styles, nav, footer)
  const bodyClone = document.body.cloneNode(true);
  // Remove noisy elements
  bodyClone.querySelectorAll(
    'script, style, noscript, nav, footer, .nav, .navbar, .footer, .sidebar, ' +
    '.menu, .header, [role="navigation"], [role="banner"], [role="contentinfo"], ' +
    'iframe, svg, img, [aria-hidden="true"]'
  ).forEach(el => el.remove());

  const bodyText = bodyClone.textContent || '';

  // 6. Assemble: deduplicate overlapping chunks, keep meaningful ones
  const allText = [...sources, bodyText].join('\n');

  // Normalize whitespace
  const normalized = allText.replace(/\s+/g, ' ').trim();

  // Split into sentences/phrases (by Chinese/English punctuation)
  const chunks = normalized
    .split(/[。！？，、；：\n.!?,;:]+\s*/)
    .map(s => s.trim())
    .filter(s => s.length > 2 && s.length < 500);

  // Deduplicate: remove shorter chunks fully contained in longer ones
  const unique = [];
  for (const chunk of chunks) {
    if (!unique.some(existing => existing.includes(chunk))) {
      unique.push(chunk);
    }
  }

  // Build summary, stop at maxLen
  let summary = '';
  for (const chunk of unique) {
    if (summary.length + chunk.length + 1 > maxLen) {
      // Try to fit partial
      const remaining = maxLen - summary.length - 1;
      if (remaining > 10) {
        summary += (summary ? '；' : '') + chunk.substring(0, remaining);
      }
      break;
    }
    summary += (summary ? '；' : '') + chunk;
  }

  return summary.substring(0, maxLen);
}

// ─── Main Field Extraction ─────────────────────────────────────────────────

/**
 * Extract all fillable fields from the current page.
 *
 * Each element is tagged with data-ai-fill-key="N" so that the fill pass
 * can reliably re-locate it — this is the core of the fix.
 */
function extractFormFields() {
  // 1. Clear any leftover markers from a previous run
  document.querySelectorAll('[data-ai-fill-key]').forEach(el => {
    delete el.dataset.aiFillKey;
  });

  const selectors = [
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',
    'textarea',
    'select',
  ];

  // 2. Collect all unique, interactable elements
  const seen = new Set();
  const elements = [];
  for (const sel of selectors) {
    document.querySelectorAll(sel).forEach(el => {
      if (!seen.has(el) && isInteractable(el)) {
        seen.add(el);
        elements.push(el);
      }
    });
  }

  // 3. Group radio buttons — one field per group
  const radioGroups = new Map();
  const nonRadioElements = [];

  for (const el of elements) {
    if (el.type === 'radio') {
      const groupName = el.name || el.getAttribute('data-name') || `__radio_grp_${el.value}`;
      if (!radioGroups.has(groupName)) {
        radioGroups.set(groupName, []);
      }
      radioGroups.get(groupName).push(el);
    } else {
      nonRadioElements.push(el);
    }
  }

  // 4. Tag every element with a unique index
  let idx = 0;
  const fields = [];

  // Helper to assign key and build basic field info
  function makeField(el) {
    const key = 'f' + idx;
    el.dataset.aiFillKey = String(idx);
    idx++;
    return { key, el };
  }

  // Process regular (non-radio) fields
  for (const el of nonRadioElements) {
    const { key } = makeField(el);
    const label = getLabel(el);
    const nearby = getNearbyText(el);
    const placeholder = getPlaceholder(el);
    const legend = getFieldsetLegend(el);
    const required = el.required || el.getAttribute('aria-required') === 'true';
    const type = el.type || el.tagName.toLowerCase();
    const name = el.name || '';

    const field = {
      key,
      type,
      tag: el.tagName.toLowerCase(),
      label: label || nearby || placeholder || name || key,
      name,
      placeholder,
      required,
      context: legend || getSurroundingContext(el),
      // Store ID/name as hints for the AI to understand the purpose
      id: el.id || '',
    };

    if (el.tagName === 'SELECT') {
      field.options = getSelectOptions(el);
      field.multiple = el.multiple;
    }

    if (type === 'checkbox') {
      field.checked = el.checked;
      field.value = el.value || 'on';
    }

    if (type === 'range') {
      field.min = el.min;
      field.max = el.max;
      field.step = el.step;
    }

    fields.push(field);
  }

  // Process radio groups
  for (const [groupName, radioEls] of radioGroups) {
    // Tag all radio elements
    const radioIndices = radioEls.map(el => {
      el.dataset.aiFillKey = String(idx);
      return idx++;
    });

    const firstEl = radioEls[0];
    const key = 'f' + radioIndices[0]; // use first radio's index as the group key
    const label = getLabel(firstEl);
    const nearby = getNearbyText(firstEl);
    const legend = getFieldsetLegend(firstEl);
    const required = firstEl.required;

    const options = radioEls.map((el, i) => ({
      value: el.value,
      text: getLabel(el) || el.value,
      checked: el.checked,
      _fillIndex: radioIndices[i], // for re-locating during fill
    }));

    fields.push({
      key,
      type: 'radio',
      tag: 'input',
      label: label || nearby || legend || groupName,
      name: groupName,
      required,
      context: legend || getSurroundingContext(firstEl),
      options,
    });
  }

  return {
    fields,
    pageInfo: {
      title: document.title,
      url: window.location.href,
      heading: (document.querySelector('h1') || document.querySelector('h2') || {}).textContent?.trim() || '',
      summary: extractPageSummary(200),
    },
  };
}

// ─── Apply Fill Values ─────────────────────────────────────────────────────

/**
 * Apply AI-generated values to the form.
 *
 * Primary lookup: data-ai-fill-key attribute (set during extraction).
 * Fallbacks: id, name, label fuzzy matching.
 */
function applyFieldValues(fieldValues) {
  const results = { filled: 0, skipped: 0, errors: [] };

  for (const [rawKey, fillData] of Object.entries(fieldValues)) {
    // Strip "f" prefix if present to get the numeric index
    const numStr = rawKey.startsWith('f') ? rawKey.slice(1) : rawKey;
    const index = parseInt(numStr, 10);

    let el = null;

    // --- Primary: find by data-ai-fill-key ---
    if (!isNaN(index)) {
      el = document.querySelector(`[data-ai-fill-key="${index}"]`);
    }

    // --- Fallback 1: by id ---
    if (!el && rawKey) {
      el = document.getElementById(rawKey);
    }

    // --- Fallback 2: by name attribute ---
    if (!el && rawKey) {
      try {
        el = document.querySelector(`[name="${CSS.escape(rawKey)}"]`);
      } catch (_) { /* invalid CSS selector */ }
    }

    // --- Fallback 3: fuzzy label match ---
    if (!el) {
      el = findElementByLabel(rawKey);
    }

    if (!el || !isInteractable(el)) {
      results.skipped++;
      continue;
    }

    try {
      const tag = el.tagName;
      const type = (el.type || '').toLowerCase();

      // ── Text-like inputs ──
      if (
        tag === 'TEXTAREA' ||
        (tag === 'INPUT' && !['checkbox', 'radio', 'submit', 'button', 'reset', 'image'].includes(type))
      ) {
        const val = (fillData && fillData.value != null) ? String(fillData.value) : String(fillData ?? '');
        if (val) {
          setNativeValue(el, val);
          flashElement(el, '#4CAF50');
          results.filled++;
        } else {
          results.skipped++;
        }
      }
      // ── Select ──
      else if (tag === 'SELECT') {
        const val = (fillData && fillData.value != null) ? String(fillData.value) : String(fillData ?? '');
        setSelectValue(el, val);
        flashElement(el, '#4CAF50');
        results.filled++;
      }
      // ── Checkbox ──
      else if (type === 'checkbox') {
        const shouldCheck = fillData.checked ?? fillData ?? true;
        if (Boolean(shouldCheck) !== el.checked) {
          setChecked(el, Boolean(shouldCheck));
          flashElement(el, shouldCheck ? '#4CAF50' : '#FF9800');
          results.filled++;
        } else {
          results.skipped++;
        }
      }
      // ── Radio ──
      else if (type === 'radio') {
        const val = (fillData && fillData.value != null) ? String(fillData.value) : String(fillData ?? '');
        const name = el.name;

        // Try exact value match first
        let targetRadio = null;
        try {
          targetRadio = name
            ? document.querySelector(`input[type="radio"][name="${CSS.escape(name)}"][value="${CSS.escape(val)}"]`)
            : null;
        } catch (_) { /* invalid selector */ }

        // If not found, try matching by label text within the group
        if (!targetRadio && name) {
          const allRadios = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`);
          for (const r of allRadios) {
            const rLabel = getLabel(r);
            if (rLabel.toLowerCase().includes(val.toLowerCase())) {
              targetRadio = r;
              break;
            }
          }
        }

        // Fallback: try matching by data-ai-fill-key of radio options
        if (!targetRadio && fillData && fillData._fillIndex != null) {
          targetRadio = document.querySelector(`[data-ai-fill-key="${fillData._fillIndex}"]`);
        }

        if (targetRadio && !targetRadio.checked) {
          setChecked(targetRadio, true);
          flashElement(targetRadio, '#4CAF50');
          results.filled++;
        } else if (targetRadio && targetRadio.checked) {
          results.skipped++; // already selected
        } else {
          results.skipped++;
        }
      }
    } catch (err) {
      results.errors.push({ key: rawKey, error: err.message });
    }
  }

  return results;
}

/** Find an element by fuzzy matching against labels. */
function findElementByLabel(labelText) {
  if (!labelText) return null;
  const lower = labelText.toLowerCase();

  // Search by data-ai-fill-key labels
  const tagged = document.querySelectorAll('[data-ai-fill-key]');
  for (const el of tagged) {
    const elLabel = getLabel(el);
    if (elLabel.toLowerCase().includes(lower)) return el;
  }

  // Search all labels
  const allLabels = document.querySelectorAll('label');
  for (const lbl of allLabels) {
    if (lbl.textContent.trim().toLowerCase().includes(lower)) {
      const forId = lbl.getAttribute('for');
      if (forId) {
        const el = document.getElementById(forId);
        if (el && isInteractable(el)) return el;
      }
      const wrapped = lbl.querySelector('input, select, textarea');
      if (wrapped && isInteractable(wrapped)) return wrapped;
    }
  }

  // Try placeholder match
  const inputs = document.querySelectorAll('input, textarea');
  for (const inp of inputs) {
    if ((inp.placeholder || '').toLowerCase().includes(lower)) {
      if (isInteractable(inp)) return inp;
    }
  }

  return null;
}

// ─── Message Handlers ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'extractFormFields': {
      const formData = extractFormFields();
      sendResponse({ success: true, data: formData });
      break;
    }

    case 'fillFields': {
      const results = applyFieldValues(message.fieldValues);
      sendResponse({ success: true, data: results });
      break;
    }

    case 'ping': {
      sendResponse({ success: true });
      break;
    }

    default: {
      sendResponse({ success: false, error: `Unknown action: ${message.action}` });
    }
  }
  return true; // keep channel open for async response
});
