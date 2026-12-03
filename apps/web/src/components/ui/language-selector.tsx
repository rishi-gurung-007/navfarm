'use client';

import type { CSSProperties } from 'react';
import { Globe, ChevronDown } from 'lucide-react';
import { useLanguage } from '../../hooks/useLanguage';
import { Select } from './select';

// Each language's own name, in its own script — not the English name and
// not a 2-letter code — so a reader who can't read English can still find
// their language in the list.
const NATIVE_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'हिन्दी',
  mr: 'मराठी',
  es: 'Español',
  fr: 'Français',
  bn: 'বাংলা',
  te: 'తెలుగు',
  ta: 'தமிழ்',
};

/**
 * The shared <Select> trigger writes its background, border and text colour
 * inline (an opaque input fill). This pill is transparent and changes colour on
 * hover, open and focus, so it hands those three back as CSS variables that the
 * `.nf-lang` rules in global.css set per state — never JS hover handlers, which
 * left a stuck accent border when the dropdown swallowed the mouseleave.
 */
const TRIGGER_STYLE: CSSProperties = {
  backgroundColor: 'var(--nf-lang-bg)',
  borderColor: 'var(--nf-lang-border)',
  color: 'var(--nf-lang-fg)',
};

export function LanguageSelector() {
  const { language, setLanguage, t } = useLanguage();
  return (
    <div className="nf-lang">
      <Globe size={14} className="nf-lang-icon" aria-hidden="true" />
      <Select
        value={language}
        fullWidth={false}
        onChange={(e) => setLanguage(e.target.value as any)}
        aria-label={t('settingsLanguage')}
        className="nf-lang-select"
        style={TRIGGER_STYLE}
      >
        {Object.entries(NATIVE_NAMES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </Select>
      <ChevronDown size={13} className="nf-lang-chevron" aria-hidden="true" />
    </div>
  );
}

export default LanguageSelector;
