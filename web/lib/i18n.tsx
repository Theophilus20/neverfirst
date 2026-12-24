'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { storage } from './storage';
import { en, type Text } from './text.en';

export const LANGUAGES = {
  en: 'English', es: 'Español', fr: 'Français', pt: 'Português', zh: '中文', id: 'Indonesia', vi: 'Tiếng Việt', ar: 'العربية',
};
export type Lang = keyof typeof LANGUAGES;
/** Each language is fetched only when somebody uses it. */
const load: Record<Lang, () => Promise<Text>> = {
  en: async () => en,
  es: () => import('./text.es').then((m) => m.es),
  fr: () => import('./text.fr').then((m) => m.fr),
  pt: () => import('./text.pt').then((m) => m.pt),
  zh: () => import('./text.zh').then((m) => m.zh),
  id: () => import('./text.id').then((m) => m.id),
  vi: () => import('./text.vi').then((m) => m.vi),
  ar: () => import('./text.ar').then((m) => m.ar),
};
const KEY = 'neverfirst.lang';
const isLang = (value: string | null): value is Lang => !!value && Object.hasOwn(LANGUAGES, value);

const Context = createContext<{ lang: Lang; t: Text; setLang(lang: Lang): void }>({ lang: 'en', t: en, setLang() {} });

export function LangProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ lang: Lang; t: Text }>({ lang: 'en', t: en });
  const wanted = useRef<Lang>('en');
  const show = useCallback((lang: Lang) => {
    wanted.current = lang;
    load[lang]().then((t) => {
      // A slower answer to an earlier choice must not replace this one.
      if (wanted.current !== lang) return;
      document.documentElement.lang = lang;
      setState({ lang, t });
    }, () => {});
  }, []);
  useEffect(() => {
    const saved = storage.get(KEY);
    const first = isLang(saved) ? saved : navigator.languages.map((l) => l.slice(0, 2)).find(isLang);
    if (first && first !== 'en') show(first);
  }, [show]);
  const setLang = (lang: Lang) => {
    storage.set(KEY, lang);
    show(lang);
  };
  return <Context.Provider value={{ ...state, setLang }}>{children}</Context.Provider>;
}

export const useText = () => useContext(Context);
