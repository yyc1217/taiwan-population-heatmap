// Entry point: styles and start-up.
import './style.css';
import { init } from './app.js';
import { $ } from './state.js';

init().catch((e) => { $('loading').textContent = `載入失敗：${e.message}`; });
