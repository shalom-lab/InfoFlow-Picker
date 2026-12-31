import './settings.css';
import { t } from '../i18n/index.js';
import { DEFAULT_CATEGORIES, saveSettings } from '../utils/storage.js';

// The extension options tab and the popup share one form and one settings contract.
export function mountSettings(settings, onLanguage, onSaved) {
  const form = document.getElementById('settings-view');
  const controls = {};
  const labels = [];
  const github = settings.github;
  function field(id, key, value, type = 'text', options = []) {
    const label = document.createElement('label');
    const caption = document.createElement('span');
    labels.push([caption, key]);
    const control = document.createElement(options.length ? 'select' : type === 'textarea' ? 'textarea' : 'input');
    if (control.tagName === 'INPUT') control.type = type;
    control.autocomplete = 'off';
    control.spellcheck = false;
    control.id = id;
    for (const [code, name] of options) control.add(new Option(name, code));
    control.value = value;
    label.append(caption, control);
    form.append(label);
    controls[id] = control;
    return control;
  }
  const language = field('language', 'languageLabel', settings.language, '', [['zh','中文'],['en','English']]);
  const format = field('format', 'formatLabel', settings.outputFormats, '', [['json+md',''], ['json',''], ['md','']]);
  field('github-token', 'githubTokenLabel', github.token, 'password').parentElement.className = 'wide';
  field('github-owner', 'githubOwnerLabel', github.owner);
  field('github-repo', 'githubRepoLabel', github.repo);
  field('github-branch', 'githubBranchLabel', github.branch).placeholder = 'master';
  field('github-base-path', 'githubBasePathLabel', github.basePath).placeholder = 'infoflow-data';
  const categories = field('categories', 'categoriesLabel', settings.categories.join('\n'), 'textarea');
  categories.parentElement.className = 'wide';
  const hint = document.createElement('small');
  hint.className = 'wide';
  const status = document.createElement('div');
  status.id = 'options-status';
  status.setAttribute('role', 'status');
  status.className = 'wide';
  const project = document.createElement('a');
  project.href = 'https://github.com/shalom-lab/InfoFlow-Picker';
  project.target = '_blank';
  project.rel = 'noreferrer';
  project.textContent = '☆ Star InfoFlow';
  const save = document.createElement('button');
  save.id = 'save-settings';
  save.className = 'primary';
  form.append(hint, status, project, save);
  labels.push([hint, 'tokenSafetyHint'], [save, 'settingsSaveButton']);
  ['formatJsonMd','formatJson','formatMd'].forEach((key, i) => labels.push([format.options[i], key]));
  function translate() {
    for (const [node, key] of labels) node.textContent = t(language.value, key);
    onLanguage(language.value);
  }
  translate();
  language.onchange = translate;
  form.oninput = () => { status.textContent = ''; };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    const list = [...new Set(categories.value.split('\n').map(s => s.trim()).filter(Boolean))];
    const value = id => controls['github-' + id].value.trim();
    const next = {
      language: language.value, outputFormats: format.value,
      categories: list.length ? list : DEFAULT_CATEGORIES,
      github: {
        token: value('token'), owner: value('owner'), repo: value('repo'),
        branch: value('branch') || 'master', basePath: value('base-path') || 'infoflow-data',
      },
    };
    try {
      await saveSettings(next);
      categories.value = next.categories.join('\n');
      status.dataset.tone = 'success';
      status.textContent = t(language.value, 'settingsSaved');
      onSaved?.(next);
    } catch {
      status.dataset.tone = 'error';
      status.textContent = t(language.value, 'settingsError');
    } finally {
      save.disabled = false;
    }
  };
}
