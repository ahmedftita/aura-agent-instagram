import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { TRANSLATIONS } from './translations';

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [lang, setLang] = useState(() => localStorage.getItem('aura_lang') || 'fr');

  useEffect(() => {
    localStorage.setItem('aura_lang', lang);
    const isRtl = lang === 'ar' || lang === 'tn';
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = lang === 'tn' ? 'ar-TN' : lang;
  }, [lang]);

  const value = useMemo(() => {
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.fr;
    const t = (path, fallback = '') => {
      const parts = path.split('.');
      let cur = dict;
      for (const p of parts) {
        cur = cur?.[p];
        if (cur === undefined) return fallback || path;
      }
      return cur;
    };
    return { lang, setLang, t, isRtl: lang === 'ar' || lang === 'tn', dict };
  }, [lang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
