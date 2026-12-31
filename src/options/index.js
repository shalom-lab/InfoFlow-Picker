import { getSettings } from '../utils/storage.js';
import { mountSettings } from './settings.js';
import { t } from '../i18n/index.js';

init();
async function init() {
  mountSettings(await getSettings(), (language) => {
    document.documentElement.lang = language;
    document.title = document.getElementById('options-title').textContent = t(language, 'optionsTitle');
  });
}
