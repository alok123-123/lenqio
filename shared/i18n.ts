import i18n from 'i18next';
import {resources} from './resources';
export {resources} from './resources';
export function makeI18n(lng='en'){const instance=i18n.createInstance();instance.init({resources,lng,fallbackLng:'en',interpolation:{escapeValue:false},initAsync:false});return instance}
