'use strict';

const el = id => document.getElementById(id);
let state = freshState();
let dirty = false;
let busy = false;
let audio = null;
let audioURL = null;
let epoch = 0;
let released = false;

function freshState() {
	return {
		name: 'My Locomotive', type: 'diesel', files: Object.create(null),
		repeat: Object.fromEntries(PackCore.sets.map(([id, , repeat]) => [id, repeat]))
	};
}

function message(text) {
	el('result').textContent = text;
}

function changed() {
	dirty = true;
	el('project-status').textContent = 'Unsaved Changes';
}

function filename() {
	return state.name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'ArduRail-Pack';
}

function download(blob, name) {
	const url = URL.createObjectURL(blob), link = document.createElement('a');
	link.href = url;
	link.download = name;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function operation(task) {
	if (busy) return;
	busy = true;
	const controls = [...document.querySelectorAll('main input, main select, main button')];
	const previous = controls.map(control => control.disabled);
	controls.forEach(control => { control.disabled = true; });
	stopPreview();
	try {
		await task();
	} catch (error) {
		message(error.message || 'The operation could not finish.');
	} finally {
		controls.forEach((control, index) => { control.disabled = previous[index]; });
		busy = false;
		updateType();
	}
}

function stopPreview() {
	epoch++;
	if (audio) { audio.pause(); audio.onended = null; }
	if (audioURL) URL.revokeObjectURL(audioURL);
	audio = null;
	audioURL = null;
	released = false;
	el('preview-status').textContent = 'Preview Stopped';
}

function playFile(file, next, token) {
	if (token !== epoch) return;
	if (audio) audio.pause();
	if (audioURL) URL.revokeObjectURL(audioURL);
	audioURL = URL.createObjectURL(file);
	audio = new Audio(audioURL);
	audio.volume = 0.25;
	audio.onended = () => { if (token === epoch) next(); };
	audio.onerror = () => {
		if (token === epoch) { stopPreview(); message('Preview could not play this WAV.'); }
	};
	audio.play().catch(error => {
		if (token === epoch) { stopPreview(); message('Preview: ' + error.message); }
	});
}

async function previewSlot(id) {
	const files = state.files[id] || [];
	if (!files.length) { message('Choose a recording first.'); return; }
	stopPreview();
	const token = epoch;
	try {
		for (const file of files) await PackCore.inspect(file);
		if (token !== epoch) return;
		let index = 0;
		const next = () => {
			if (token !== epoch) return;
			if (index === files.length) { stopPreview(); return; }
			const file = files[index++];
			el('preview-status').textContent = 'Playing: ' + file.name;
			playFile(file, next, token);
		};
		next();
	} catch (error) {
		if (token === epoch) message(error.message);
	}
}

async function previewSet(id) {
	const clips = Object.fromEntries(['start', 'body', 'end'].map(phase => [phase, state.files[id + phase]?.[0]]));
	if (!clips.body) { message('Choose a Middle / Single recording first.'); return; }
	stopPreview();
	const token = epoch, repeat = !!state.repeat[id];
	try {
		for (const file of Object.values(clips)) if (file) await PackCore.inspect(file);
		if (token !== epoch) return;
		const play = phase => {
			if (token !== epoch) return;
			if (!phase) { stopPreview(); return; }
			el('preview-status').textContent = 'Playing ' + phase + ': ' + clips[phase].name;
			playFile(clips[phase], () => play(PackCore.previewOrder(repeat, released, phase, !!clips.end)), token);
		};
		play(clips.start ? 'start' : 'body');
	} catch (error) {
		if (token === epoch) message(error.message);
	}
}

function fileRow(id, title) {
	const slot = PackCore.slots.find(item => item.id === id);
	const row = document.createElement('div');
	row.className = 'file-row';
	const label = document.createElement('label');
	label.htmlFor = id;
	label.textContent = title;
	const input = document.createElement('input');
	input.type = 'file';
	input.id = id;
	input.accept = '.wav';
	input.multiple = !!slot.multiple;
	input.addEventListener('change', () => {
		stopPreview();
		const files = [...input.files];
		if (files.length > (slot.multiple ? 8 : 1)) {
			input.value = '';
			message('Select at most eight chuffs in each band.');
			return;
		}
		state.files[id] = files;
		refreshName(id);
		changed();
	});
	const names = document.createElement('span');
	names.id = id + '-name';
	names.className = 'filename';
	const actions = document.createElement('div');
	actions.className = 'file-actions';
	for (const text of ['Play', 'Clear']) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = text;
		button.setAttribute('aria-label', text + ' ' + title);
		button.addEventListener('click', () => {
			if (text === 'Play') { previewSlot(id); return; }
			stopPreview();
			delete state.files[id];
			input.value = '';
			refreshName(id);
			changed();
		});
		actions.append(button);
	}
	row.append(label, input, actions, names);
	return row;
}

function refreshName(id) {
	const files = state.files[id] || [];
	el(id + '-name').textContent = files.length ? files.map(file => file.name).join(', ') : 'No Recording Selected';
}

function section(parent, id, title, folded = false) {
	const box = document.createElement(folded ? 'details' : 'fieldset');
	box.id = id;
	const heading = document.createElement(folded ? 'summary' : 'legend');
	heading.textContent = title;
	box.append(heading);
	parent.append(box);
	return box;
}

function render() {
	const fields = el('fields');
	fields.replaceChildren();
	section(fields, 'background', 'Background Sound — Required').append(fileRow('idle', 'Idle / Steam Background — Required'));
	const diesel = section(fields, 'diesel', 'Diesel Notches — Optional');
	for (let n = 1; n <= 8; n++) diesel.append(fileRow('notch' + n, 'Notch ' + n));
	const transitions = section(diesel, 'transitions', 'Notch Transitions — Optional', true);
	for (let n = 1; n <= 8; n++) {
		transitions.append(fileRow('up' + n, 'Up to Notch ' + n), fileRow('down' + n, 'Down from Notch ' + n));
	}
	const steam = section(fields, 'steam', 'Steam Chuffs');
	const help = document.createElement('p');
	help.textContent = 'Choose one to eight individual chuffs per speed band. Chuffs play in selection order. Missing faster bands reuse Low Speed. Adjust chuff rate in the locomotive app.';
	steam.append(help, fileRow('low', 'Low Speed — Required'), fileRow('medium', 'Medium Speed — Optional'), fileRow('high', 'High Speed — Optional'));
	const effects = section(fields, 'standard-effects', 'Standard Effects — Optional');
	const effectsHelp = document.createElement('p');
	effectsHelp.textContent = 'Choose an effect below to add a single recording or a Start / Middle / End set. Standard effects are saved under audio/effects/ and do not use custom-function slots. Steam-only effects appear when Steam is selected. Missing optional effects stay greyed out in the throttle.';
	effects.append(effectsHelp);
	effects.remove();
	for (const [id, label, canLoop, steamOnly] of PackCore.sets) {
		const required = id === 'horn' || id === 'bell';
		const standard = PackCore.effects.some(effect => effect[0] === id);
		if (standard && !effects.isConnected) fields.append(effects);
		const box = section(standard ? effects : fields, 'set-' + id, label + (required ? ' — Required' : ' — Optional'), !required && id !== 'dynamo');
		if (steamOnly) box.dataset.steam = 'true';
		if (['waterFill', 'coalLoad', 'ashDump'].includes(id)) {
			const note = document.createElement('p');
			note.textContent = 'Manual servicing function. This effect does not run as an automatic ambient event.';
			box.append(note);
		}
		if (canLoop) {
			const label = document.createElement('label'), input = document.createElement('input');
			input.type = 'checkbox';
			input.id = id + '-repeat';
			input.checked = state.repeat[id];
			input.addEventListener('change', () => { state.repeat[id] = input.checked; changed(); });
			label.append(input, ' Repeat Middle While Enabled');
			box.append(label);
		}
		box.append(fileRow(id + 'start', 'Start — Optional'));
		box.append(fileRow(id + 'body', 'Middle / Single Recording' + (required ? ' — Required' : '')));
		box.append(fileRow(id + 'end', 'End — Optional'));
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = 'Play Full Sequence';
		button.addEventListener('click', () => previewSet(id));
		box.append(button);
	}
	const lifecycle = section(fields, 'lifecycle', 'Engine Start / Stop — Optional');
	const help2 = document.createElement('p');
	help2.textContent = 'These recordings play when engine sound switches on or off, for both Steam and Diesel.';
	lifecycle.append(help2, fileRow('startup', 'Start Recording'), fileRow('shutdown', 'Stop Recording'));
	section(fields, 'brakes', 'Brake Sounds — Optional').append(fileRow('apply', 'Brake Application'), fileRow('release', 'Brake Release'));
	el('pack-name').value = state.name;
	el('type').value = state.type;
	for (const slot of PackCore.slots) refreshName(slot.id);
	updateType();
}

function updateType() {
	const steam = state.type === 'steam';
	el('diesel').hidden = steam;
	el('steam').hidden = !steam;
	for (const box of document.querySelectorAll('[data-steam]')) box.hidden = !steam;
	el('lifecycle').querySelector('legend').textContent = steam
		? 'Steam Sound Start / Stop — Optional' : 'Diesel Engine Start / Stop — Optional';
}

async function saveProject() {
	const meta = { format: 'ArduRail Sound Pack Project', version: 1, name: state.name, type: state.type, repeat: state.repeat, files: {} };
	const entries = [];
	let total = 0;
	for (const slot of PackCore.slots) {
		meta.files[slot.id] = [];
		for (const [index, file] of (state.files[slot.id] || []).entries()) {
			total += file.size;
			if (total > PackArchive.LIMIT) throw Error('Project exceeds 128 MiB.');
			const path = 'recordings/' + slot.id + '-' + index + '.wav';
			meta.files[slot.id].push({ path, name: file.name });
			entries.push({ path, blob: file });
		}
	}
	entries.unshift({ path: 'project.json', blob: new Blob([JSON.stringify(meta, null, '\t')]) });
	download(await PackArchive.create(entries), filename() + '.ardurail.zip');
	dirty = false;
	el('project-status').textContent = 'Project Saved';
	message('Project saved with its original recordings. Open this project ZIP here to continue editing.');
}

async function openProject(file) {
	const entries = await PackArchive.open(file), json = entries.get('project.json');
	if (!json || json.size > 65536) throw Error('Choose a saved project ZIP, not an exported SD sound pack.');
	const meta = JSON.parse(await json.text());
	if (meta.format !== 'ArduRail Sound Pack Project' || meta.version !== 1 ||
		!['steam', 'diesel'].includes(meta.type) || typeof meta.name !== 'string' || meta.name.length > 100 ||
		!meta.files || typeof meta.files !== 'object' || !meta.repeat || typeof meta.repeat !== 'object') throw Error('Invalid project settings.');
	const next = freshState();
	next.name = meta.name;
	next.type = meta.type;
	for (const [id] of PackCore.sets) {
		// Older projects omit effects added after they were saved; retain their defaults.
		if (Object.prototype.hasOwnProperty.call(meta.repeat, id)) {
			if (typeof meta.repeat[id] !== 'boolean') throw Error('Invalid project repeat setting.');
			next.repeat[id] = meta.repeat[id];
		}
	}
	for (const slot of PackCore.slots) {
		const files = meta.files[slot.id] || [];
		if (!Array.isArray(files) || files.length > (slot.multiple ? 8 : 1)) throw Error('Invalid project recordings.');
		next.files[slot.id] = [];
		for (const item of files) {
			if (!item || typeof item.name !== 'string' || item.name.length > 255 ||
				typeof item.path !== 'string' || !item.path.startsWith('recordings/') || !entries.has(item.path)) throw Error('Missing project recording.');
			next.files[slot.id].push(new File([entries.get(item.path)], item.name, { type: 'audio/wav' }));
		}
	}
	if (dirty && !confirm('Replace the current unsaved project?')) return;
	state = next;
	dirty = false;
	render();
	el('project-status').textContent = 'Project Opened';
	message('Project opened with all recordings restored.');
}

el('pack-name').addEventListener('input', event => { state.name = event.target.value; changed(); });
el('type').addEventListener('change', event => {
	stopPreview();
	state.type = event.target.value;
	updateType();
	changed();
});
el('new-project').addEventListener('click', () => {
	if (dirty && !confirm('Discard unsaved changes and start a new project?')) return;
	stopPreview();
	state = freshState();
	dirty = false;
	render();
	el('project-status').textContent = 'New Project';
	message('Choose your recordings to begin.');
});
el('save-project').addEventListener('click', () => operation(saveProject));
el('open-project').addEventListener('click', () => el('project-file').click());
el('project-file').addEventListener('change', event => {
	const file = event.target.files[0];
	if (file) operation(() => openProject(file));
	event.target.value = '';
});
el('export-pack').addEventListener('click', () => operation(async () => {
	message('Validating recordings and creating ZIP…');
	const { pack, entries, total } = await PackCore.build(state);
	download(await PackArchive.create(entries), filename() + '-Sound-Pack.zip');
	message('Exported ' + pack.assets.length + ' recordings (' + (total / 1048576).toFixed(1) + ' MiB). Copy the audio folder to the microSD root; preserve existing audio/custom recordings. Save Project separately to keep editable selections.');
}));
el('validate-pack').addEventListener('click', () => operation(async () => {
	const { pack } = await PackCore.build(state);
	message('Pack validated: ' + pack.assets.length + ' recordings. Ready to export.');
}));
el('release-preview').addEventListener('click', () => {
	if (!audio) return;
	released = true;
	el('preview-status').textContent = 'Release Requested — Finishing Current Clip';
});
el('stop-preview').addEventListener('click', stopPreview);
window.addEventListener('beforeunload', event => {
	if (dirty) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('pagehide', stopPreview);
render();
