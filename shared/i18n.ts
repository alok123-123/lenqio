import i18n from 'i18next';
import en from './locales/en.json';import hi from './locales/hi.json';import ta from './locales/ta.json';import te from './locales/te.json';import kn from './locales/kn.json';import ml from './locales/ml.json';import mr from './locales/mr.json';import bn from './locales/bn.json';
export const resources=Object.fromEntries(Object.entries({en,hi,ta,te,kn,ml,mr,bn}).map(([code,translation])=>[code,{translation}]));
export function makeI18n(lng='en'){const instance=i18n.createInstance();instance.init({resources,lng,fallbackLng:'en',interpolation:{escapeValue:false},initImmediate:false});return instance}
