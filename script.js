
/* ── i18n helper (defined in index.html, fallback here) ── */
function _t(key) {
  return (typeof window.t === 'function') ? window.t(key) : key;
}

/* ============================================================
STATE & CONSTANTS
============================================================ */

// Default settings (overridden by localStorage)
const DEFAULT_SETTINGS = {
	pomoDuration: 50,
	shortDuration: 10,
	longDuration: 60,
	autoBreak: false,
	autoPomo: false,
	longInterval: 4,
	alarmSound: 'digital',
	alarmVolume: 0.6,
	alarmRepeat: 3,
	focusSound: 'none',
	theme: 'red',
	darkWhileRun: true,
	use24h: false,
};

let settings = loadSettings();
let tasks = loadTasks();

// Timer state
let mode = 'pomodoro'; // 'pomodoro' | 'short' | 'long'
let running = false;
let intervalId = null;
let totalSeconds = modeSeconds(mode);
let remainSeconds = totalSeconds;
let sessionCount = 0;  // completed pomodoro count
let pomosThisCycle = 0;  // towards long-break interval

// Web Audio context (lazy-init)
let audioCtx = null;
let ambientNode = null;
let ambientGain = null;

// Flip clock last-rendered digits (to detect changes)
const lastDigits = { m10: -1, m01: -1, s10: -1, s01: -1 };

/* ============================================================
INIT
============================================================ */
(function init() {
	applySettings(false);
	renderTasks();
	renderSessionDots();
	updateFlipClock(true); // force init
	renderSessionLabel();
	updateTabTitle();
	startLiveClock();
	updateFavicon(mode); // set initial favicon
	// Close dropdowns when clicking outside
	document.addEventListener('click', outsideClickHandler);
})();

/* ============================================================
SETTINGS — LOAD / SAVE / APPLY
============================================================ */
function loadSettings() {
	try {
		const s = JSON.parse(localStorage.getItem('pf_settings') || 'null');
		return s ? { ...DEFAULT_SETTINGS, ...s } : { ...DEFAULT_SETTINGS };
	} catch { return { ...DEFAULT_SETTINGS }; }
}

function saveSettings() {
	// Read all form values
	settings.pomoDuration = parseInt(document.getElementById('s-pomo-min').value) || 50;
	settings.shortDuration = parseInt(document.getElementById('s-short-min').value) || 10;
	settings.longDuration = parseInt(document.getElementById('s-long-min').value) || 60;
	settings.autoBreak = document.getElementById('s-auto-break').checked;
	settings.autoPomo = document.getElementById('s-auto-pomo').checked;
	settings.longInterval = parseInt(document.getElementById('s-long-interval').value) || 4;
	settings.alarmSound = document.getElementById('s-alarm-sound').value;
	settings.alarmVolume = parseFloat(document.getElementById('s-alarm-vol').value);
	settings.alarmRepeat = parseInt(document.getElementById('s-alarm-repeat').value) || 3;
	settings.focusSound = document.getElementById('s-focus-sound').value;
	settings.darkWhileRun = document.getElementById('s-dark-run').checked;
	settings.use24h = document.getElementById('s-24h').checked;

	localStorage.setItem('pf_settings', JSON.stringify(settings));

	// If timer not running, reset totalSeconds for current mode
	if (!running) {
		totalSeconds = modeSeconds(mode);
		remainSeconds = totalSeconds;
		updateFlipClock(true);
		updateTabTitle();
	}

	closeSettings();
	showToast(_t('settingsSaved'));
}

function applySettings(preserveTimer) {
	// Populate form fields
	document.getElementById('s-pomo-min').value = settings.pomoDuration;
	document.getElementById('s-short-min').value = settings.shortDuration;
	document.getElementById('s-long-min').value = settings.longDuration;
	document.getElementById('s-auto-break').checked = settings.autoBreak;
	document.getElementById('s-auto-pomo').checked = settings.autoPomo;
	document.getElementById('s-long-interval').value = settings.longInterval;
	document.getElementById('s-alarm-sound').value = settings.alarmSound;
	document.getElementById('s-alarm-vol').value = settings.alarmVolume;
	document.getElementById('s-alarm-repeat').value = settings.alarmRepeat;
	document.getElementById('s-focus-sound').value = settings.focusSound;
	document.getElementById('s-dark-run').checked = settings.darkWhileRun;
	document.getElementById('s-24h').checked = settings.use24h;

	// Theme
	applyTheme(settings.theme);

	if (!preserveTimer) {
		totalSeconds = modeSeconds(mode);
		remainSeconds = totalSeconds;
	}
}

function applyTheme(theme) {
	document.body.classList.remove('theme-white', 'theme-red', 'theme-yellow', 'theme-green', 'theme-blue', 'theme-purple');
	document.body.classList.add('theme-' + theme);
	settings.theme = theme;
	// Mark correct dot
	document.querySelectorAll('.theme-dot').forEach(d => {
		d.classList.toggle('selected', d.dataset.theme === theme);
	});
}

function setTheme(theme, el) {
	applyTheme(theme);
}

function openSettings() {
	applySettings(true);
	document.getElementById('settings-modal').classList.add('open');
}
function closeSettings() {
	document.getElementById('settings-modal').classList.remove('open');
}

/* ============================================================
TIMER ENGINE
============================================================ */
function modeSeconds(m) {
	const mins = m === 'pomodoro' ? settings.pomoDuration
		: m === 'short' ? settings.shortDuration
		: settings.longDuration;
	return mins * 60;
}

// Muda o modo atual (pomodoro, short break ou long break)
function switchMode(m) {
	// Se o modo selecionado já for o atual, não faz nada
	if (mode === m) {
		// Pausa o timer para evitar conflitos de estado durante a troca de modo
		pauseTimer();
		// Reseta o timer para o início do modo atual
		remainSeconds = totalSeconds;
		// Se for troca para pomodoro, mantém as tarefas. Se for troca para break, limpa as tarefas
		updateFlipClock(true);
		// Atualiza título da aba para refletir o novo modo
		updateTabTitle();
		// Avisa o usuário que o timer foi resetado
		showToast(_t('timerReset'));
		return;
	}
	pauseTimer();
	// Atualiza o modo atual
	mode = m;
	// Atualiza totalSeconds para o novo modo
	totalSeconds = modeSeconds(m);
	// Se não estiver rodando, reseta o timer para o início do novo modo.
	// Se estiver rodando, mantém o tempo restante (útil para mudanças manuais de modo durante a contagem).
	remainSeconds = totalSeconds;
	// Atualiza abas de modo
	document.querySelectorAll('.mode-tab').forEach(t => {
		t.classList.toggle('active', t.dataset.mode === m);
	});
	// Atualiza label, dots e tarefas conforme o modo
	renderSessionLabel();
	updateFlipClock(true);
	updateTabTitle();
	// Gerencia som ambiente
	stopAmbientSound();
	// Atualiza favicon conforme o modo
	updateFavicon(m);
}

function toggleTimer() {
	if (running) pauseTimer();
	else startTimer();
}

function startTimer() {
	if (remainSeconds <= 0) {
		remainSeconds = totalSeconds;
		updateFlipClock(true);
	}
	running = true;
	document.getElementById('btn-startstop').textContent = 'PAUSE';
	// Dark mode while running
	if (settings.darkWhileRun) document.body.classList.add('running-dark');
	// Start ambient sound if pomodoro
	if (mode === 'pomodoro') startAmbientSound();
	// Kick interval
	intervalId = setInterval(tick, 1000);
}

/* ============================================================
FLIP CLOCK RENDERER
============================================================ */
function updateFlipClock(force) {
	const mins = Math.floor(remainSeconds / 60);
	const secs = remainSeconds % 60;

	const m10 = Math.floor(mins / 10);
	const m01 = mins % 10;
	const s10 = Math.floor(secs / 10);
	const s01 = secs % 10;

	if (force || m10 !== lastDigits.m10) flipDigit('m10', m10, lastDigits.m10);
	if (force || m01 !== lastDigits.m01) flipDigit('m01', m01, lastDigits.m01);
	if (force || s10 !== lastDigits.s10) flipDigit('s10', s10, lastDigits.s10);
	if (force || s01 !== lastDigits.s01) flipDigit('s01', s01, lastDigits.s01);

	lastDigits.m10 = m10;
	lastDigits.m01 = m01;
	lastDigits.s10 = s10;
	lastDigits.s01 = s01;
}

function flipDigit(id, newVal, oldVal) {
	const upper = document.getElementById(`fc-${id}-upper`);
	const lower = document.getElementById(`fc-${id}-lower`);
	const leaf = document.getElementById(`fc-${id}-leaf`);
	const leafLower = document.getElementById(`fc-${id}-leaf-lower`);
	const leafDigit = document.getElementById(`fc-${id}-leaf-digit`);
	const leafLDigit = document.getElementById(`fc-${id}-leaf-lower-digit`);

	if (oldVal < 0 || oldVal === null || oldVal === undefined || oldVal === newVal) {
		upper.textContent = newVal;
		lower.textContent = newVal;
		return;
	}

	// Sincroniza os textos iniciais do flip
	upper.textContent = newVal;
	lower.textContent = oldVal;
	leafDigit.textContent = oldVal;
	leafLDigit.textContent = newVal;

	// Reseta classes de animação e força reflow estrutural
	leaf.classList.remove('animating');
	leafLower.classList.remove('animating');
	void leaf.offsetWidth;
	void leafLower.offsetWidth;

	// Dispara animação simultaneamente
	leaf.classList.add('animating');
	leafLower.classList.add('animating');

	// Ajustado para 480ms (0.16s delay + 0.32s duração exata do CSS)
	setTimeout(() => {
		lower.textContent = newVal;
		leaf.classList.remove('animating');
		leafLower.classList.remove('animating');
	}, 480);
}

function pauseTimer() {
	running = false;
	clearInterval(intervalId);
	intervalId = null;
	document.getElementById('btn-startstop').textContent = 'START';
	document.body.classList.remove('running-dark');
	stopAmbientSound();
}

function tick() {
	if (remainSeconds <= 0) {
		onSessionEnd();
		return;
	}
	remainSeconds--;
	updateFlipClock(false);
	updateTabTitle();
}

function onSessionEnd() {
	pauseTimer();
	playAlarm();

	if (mode === 'pomodoro') {
		sessionCount++;
		pomosThisCycle++;
		saveTasks();
		renderSessionDots();
		renderSessionLabel();
		const nextMode = (pomosThisCycle % settings.longInterval === 0) ? 'long' : 'short';
		if (settings.autoBreak) {
			setTimeout(() => { switchMode(nextMode); startTimer(); }, 600);
		} else {
			switchMode(nextMode);
		}
	} else {
		if (settings.autoPomo) {
			setTimeout(() => { switchMode('pomodoro'); startTimer(); }, 600);
		} else {
			switchMode('pomodoro');
		}
	}
}

function skipSession() {
	onSessionEnd();
}

/* ============================================================
TAB TITLE & LIVE CLOCK
============================================================ */
function updateTabTitle() {
	const mins = Math.floor(remainSeconds / 60).toString().padStart(2, '0');
	const secs = (remainSeconds % 60).toString().padStart(2, '0');
	const label = mode === 'pomodoro' ? _t('timeToFocus')
		: mode === 'short' ? _t('shortBreakLabel')
			: _t('longBreakLabel');
	document.title = `(${mins}:${secs}) ${label}`;
}

function startLiveClock() {
	function tick() {
		const el = document.getElementById('live-clock');
		const now = new Date();
		let h = now.getHours(), m = now.getMinutes();
		let str;
		if (settings.use24h) {
			str = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
		} else {
			const ampm = h >= 12 ? 'PM' : 'AM';
			h = h % 12 || 12;
			str = `${h}:${String(m).padStart(2, '0')} ${ampm}`;
		}
		el.textContent = str;
	}
	tick();
	setInterval(tick, 30000);
}

/* ============================================================
SESSION LABEL & DOTS
============================================================ */
function renderSessionLabel() {
	const n = sessionCount + 1;
	const label = mode === 'pomodoro' ? _t('timeToFocus')
		: mode === 'short' ? _t('shortBreakLabel')
			: _t('longBreakLabel');
	document.getElementById('session-label').textContent = `#${n} — ${label}`;
}

function renderSessionDots() {
	const container = document.getElementById('session-dots');
	const count = settings.longInterval || 4;
	container.innerHTML = '';
	for (let i = 0; i < count; i++) {
		const dot = document.createElement('div');
		dot.className = 'session-dot' + (i < (pomosThisCycle % count) ? ' done' : '');
		container.appendChild(dot);
	}
}

/* ============================================================
TASKS
============================================================ */
function loadTasks() {
	try {
		return JSON.parse(localStorage.getItem('pf_tasks') || '[]');
	} catch { return []; }
}

function saveTasks() {
	localStorage.setItem('pf_tasks', JSON.stringify(tasks));
}

function renderTasks() {
	const list = document.getElementById('task-list');
	list.innerHTML = '';

	const sorted = [...tasks].sort((a, b) => {
		if (a.done === b.done) return a.order - b.order;
		return a.done ? 1 : -1;
	});

	sorted.forEach(task => {
		const item = document.createElement('div');
		item.className = 'task-item' + (task.done ? ' completed' : '');
		item.dataset.id = task.id;

		const chk = document.createElement('div');
		chk.className = 'task-checkbox' + (task.done ? ' checked' : '');
		chk.setAttribute('aria-label', task.done ? _t('markIncomplete') : _t('markComplete'));
		chk.setAttribute('role', 'checkbox');
		chk.setAttribute('tabindex', '0');
		chk.onclick = () => toggleTask(task.id);
		chk.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') toggleTask(task.id); };

		const text = document.createElement('span');
		text.className = 'text-sm text-white/90 flex-1';
		text.textContent = task.text;

		const del = document.createElement('button');
		del.className = 'text-white/30 hover:text-white/70 transition text-lg leading-none ml-2';
		del.textContent = '×';
		del.setAttribute('aria-label', 'Delete task');
		del.onclick = () => deleteTask(task.id);

		item.appendChild(chk);
		item.appendChild(text);
		item.appendChild(del);
		list.appendChild(item);
	});
}

function showAddTask() {
	document.getElementById('add-task-area').classList.remove('hidden');
	document.getElementById('show-add-task-btn').classList.add('hidden');
	setTimeout(() => document.getElementById('task-input').focus(), 50);
}

function hideAddTask() {
	document.getElementById('add-task-area').classList.add('hidden');
	document.getElementById('show-add-task-btn').classList.remove('hidden');
	document.getElementById('task-input').value = '';
}

function handleTaskKey(e) {
	if (e.key === 'Enter') addTask();
	if (e.key === 'Escape') hideAddTask();
}

function addTask() {
	const input = document.getElementById('task-input');
	const text = input.value.trim();
	if (!text) return;
	const task = {
		id: Date.now(),
		text: text,
		done: false,
		order: tasks.length,
	};
	tasks.push(task);
	saveTasks();
	renderTasks();
	input.value = '';
	input.focus();
}

function toggleTask(id) {
	const task = tasks.find(t => t.id === id);
	if (!task) return;
	task.done = !task.done;
	saveTasks();
	renderTasks();
}

function deleteTask(id) {
	tasks = tasks.filter(t => t.id !== id);
	saveTasks();
	renderTasks();
}

function clearCompleted() {
	tasks = tasks.filter(t => !t.done);
	saveTasks();
	renderTasks();
	closeTaskMenu();
	showToast(_t('completedCleared'));
}

function clearAllTasks() {
	if (!confirm(_t('clearAllConfirm'))) return;
	tasks = [];
	saveTasks();
	renderTasks();
	closeTaskMenu();
	showToast(_t('allCleared'));
}

function toggleTaskMenu(e) {
	e.stopPropagation();
	document.getElementById('task-menu').classList.toggle('open');
}
function closeTaskMenu() {
	document.getElementById('task-menu').classList.remove('open');
}

function outsideClickHandler(e) {
	const menu = document.getElementById('task-menu');
	if (menu.classList.contains('open') && !menu.contains(e.target)) {
		closeTaskMenu();
	}
	const modal = document.getElementById('settings-modal');
	if (modal.classList.contains('open') && e.target === modal) {
		closeSettings();
	}
}

/* ============================================================
WEB AUDIO API — ALARM SOUNDS
============================================================ */
function getAudioCtx() {
	if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
	return audioCtx;
}

function playBeep(type, vol, whenOffset) {
	// 1. Mapeia o tipo escolhido para o arquivo correspondente na sua pasta
	const soundFiles = {
		digital: './sounds/digital.mp3',
		kitchen: './sounds/kitchen.mp3',
		soft: './sounds/soft.mp3',
	};

	// 2. Busca o caminho do arquivo (caso não encontre o tipo, usa o 'digital' de segurança)
	const soundPath = soundFiles[type] || soundFiles.digital;

	// 3. Instancia o áudio nativo do navegador
	const audio = new Audio(soundPath);
	audio.volume = vol; // Aplica o volume configurado no slider do site

	// 4. Executa o som respeitando o tempo de repetição
	setTimeout(() => {
		audio.play().catch(error => {
			console.error(`Erro ao tocar o áudio (${type}):`, error);
		});
	}, whenOffset * 1000);
}

function playAlarm() {
	const type = settings.alarmSound;
	const vol = settings.alarmVolume;
	const repeat = settings.alarmRepeat;
	const gap = 0.55;
	for (let i = 0; i < repeat; i++) {
		playBeep(type, vol, i * gap);
	}
}

function previewAlarm() {
	// Captura o som que está selecionado na tela AGORA, antes mesmo de salvar
	const selectedSound = document.getElementById('s-alarm-sound').value;
	// Captura o volume atual do slider da tela
	const currentVol = parseFloat(document.getElementById('s-alarm-vol').value) || 0.6;

	// Toca o som correto imediatamente
	playBeep(selectedSound, currentVol, 0);
}

/* ============================================================
AMBIENT SOUNDS (Web Audio API synthesis)
============================================================ */
function startAmbientSound() {
	stopAmbientSound(); // Garante que o som anterior pare antes de começar o novo
	const type = settings.focusSound;
	if (type === 'none') return;

	// 1. Mapeia o tipo de foco para o arquivo correspondente na sua pasta
	const focusFiles = {
		rain: './sounds/rain.mp3',
		white: './sounds/brown-noise.mp3'
	};

	const soundPath = focusFiles[type];
	if (!soundPath) return;

	// 2. Cria o objeto de áudio e ativa o looping infinito nativo do navegador
	ambientNode = new Audio(soundPath);
	ambientNode.loop = true;

	// 3. Define o volume
	ambientNode.volume = 0.4;

	// 4. Dá o Play no som ambiente
	ambientNode.play().catch(error => {
		console.error(`Erro ao tocar som ambiente (${type}):`, error);
	});
}

function stopAmbientSound() {
	if (ambientNode) {
		try {
			ambientNode.pause();        // Arquivos MP3 são pausados
			ambientNode.currentTime = 0; // Reseta o som para o início
		} catch (e) {
			console.error("Erro ao parar som ambiente:", e);
		}
		ambientNode = null;
	}

	// Limpa o ganho antigo do sintetizador, se ele ainda existir
	if (ambientGain) {
		ambientGain.disconnect();
		ambientGain = null;
	}
}

function changeFocusSound() {
	settings.focusSound = document.getElementById('s-focus-sound').value;
	if (running && mode === 'pomodoro') {
		stopAmbientSound();
		startAmbientSound();
	}
}

/* ============================================================
TOAST NOTIFICATIONS
============================================================ */
let toastTimeout;
function showToast(msg) {
	const t = document.getElementById('toast');
	t.textContent = msg;
	t.classList.add('show');
	clearTimeout(toastTimeout);
	toastTimeout = setTimeout(() => t.classList.remove('show'), 2500);
}

/* ============================================================
FAVICON — update based on current mode
============================================================ */
function updateFavicon(m) {
	const faviconMap = {
		pomodoro: './icos/ico-pomodoro.ico',
		short: './icos/ico-short-break.ico',
		long: './icos/ico-long-break.ico',
	};
	const href = faviconMap[m] || faviconMap.pomodoro;
	let link = document.getElementById('favicon');
	if (!link) {
		link = document.createElement('link');
		link.id = 'favicon';
		link.rel = 'icon';
		link.type = 'image/png';
		document.head.appendChild(link);
	}
	link.href = href;
}

/* ============================================================
HELPERS
============================================================ */
document.addEventListener('keydown', e => {
	if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
		e.preventDefault();
		toggleTimer();
	}
	if (e.key === 'Escape') closeSettings();
});