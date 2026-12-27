(function (root) {
	'use strict';
	const effects = [
		['coupler', 'Coupler', false, false],
		['couple', 'Coupling', false, false],
		['uncouple', 'Uncoupling', false, false],
		['sand', 'Sanding Valve', true, false],
		['airpump', 'Air Pump — Slow', true, true],
		['airpumpFast', 'Air Pump — Fast', true, true],
		['cylinders', 'Cylinder Cocks', true, true],
		['safety', 'Safety Valve', true, true],
		['drain', 'Drain Valve', true, true],
		['blowdown', 'Blowdown', true, true],
		['firebox', 'Coal Shoveling / Oil Burner', true, true],
		['boiler', 'Boiler / Stationary Steam', true, true],
		['blower', 'Blower', true, true],
		['injector', 'Injector', true, true],
		['waterFill', 'Water Fill', true, true],
		['coalLoad', 'Coal Loading', true, true],
		['ashDump', 'Ash Dump', true, true],
		['radiatorFan', 'Radiator Fan', true, false],
		['airLetOff', 'Short Air Let-Off', false, false],
		['compressor', 'Air Compressor', true, false],
		['spitterValve', 'Spitter Valve', true, false],
		['shutters', 'Shutters', false, false]
	];
	const sets = [
		['horn', 'Horn/Whistle', true, false],
		['bell', 'Bell', true, false],
		['dynamo', 'Dynamo', true, false],
		...effects
	];
	const slots = [{ id: 'idle', label: 'Idle / Steam Background', folder: 'notch' }];
	for (let n = 1; n <= 8; n++) {
		for (const bank of ['notch', 'up', 'down']) {
			slots.push({ id: bank + n, label: bank + ' ' + n, folder: 'notch', diesel: true });
		}
	}
	for (const band of ['low', 'medium', 'high']) {
		slots.push({ id: band, label: band + ' Chuffs', folder: 'chuffs', steam: true, multiple: true });
	}
	for (const [id, label, , steam] of sets) {
		for (const phase of ['start', 'body', 'end']) {
			slots.push({ id: id + phase, label: label + ' ' + phase, folder: effects.some(effect => effect[0] === id) ? 'effects/' + id : id, steam });
		}
	}
	for (const id of ['startup', 'shutdown', 'apply', 'release']) {
		slots.push({ id, label: id, folder: ['apply', 'release'].includes(id) ? 'brake' : 'notch' });
	}
	async function wavBytes(file) {
		if (file.size > 64 * 1024 * 1024) throw Error(file.name + ': exceeds 64 MiB.');
		const buffer = await file.arrayBuffer(), view = new DataView(buffer);
		const text = (p, n) => String.fromCharCode(...new Uint8Array(buffer, p, n));
		if (buffer.byteLength < 12 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') {
			throw Error(file.name + ': not a WAV file.');
		}
		const end = view.getUint32(4, true) + 8;
		if (end > buffer.byteLength || end < 12) throw Error(file.name + ': truncated WAV.');
		let formatFound = false, bytes = 0;
		for (let pos = 12; pos < end;) {
			if (pos + 8 > end) throw Error(file.name + ': truncated chunk header.');
			const size = view.getUint32(pos + 4, true), start = pos + 8;
			const next = start + size + (size & 1), id = text(pos, 4);
			if (next > end) throw Error(file.name + ': truncated chunk.');
			if (id === 'fmt ') {
				if (formatFound || size < 16 || view.getUint16(start, true) !== 1 ||
					view.getUint16(start + 2, true) !== 1 || view.getUint32(start + 4, true) !== 22050 ||
					view.getUint32(start + 8, true) !== 44100 || view.getUint16(start + 12, true) !== 2 ||
					view.getUint16(start + 14, true) !== 16) {
					throw Error(file.name + ': use WAV, 16-bit PCM, mono, 22,050 Hz.');
				}
				formatFound = true;
			} else if (id === 'data') {
				if (bytes || !size || (size & 1)) throw Error(file.name + ': invalid audio data.');
				bytes = size;
			}
			pos = next;
		}
		if (!formatFound || !bytes) throw Error(file.name + ': missing format or audio data.');
		return bytes;
	}

	function applicable(slot, type) {
		return (!slot.steam || type === 'steam') && (!slot.diesel || type === 'diesel');
	}

	function previewOrder(repeat, released, phase, hasEnd) {
		if (phase === 'end') return null;
		if (released) return hasEnd ? 'end' : null;
		if (phase === 'start') return 'body';
		return repeat ? 'body' : hasEnd ? 'end' : null;
	}

	async function build(state) {
		if (!['diesel', 'steam'].includes(state.type)) throw Error('Choose Steam or Diesel.');
		const assets = [], entries = [], lengths = [], indexes = {};
		let total = 0;
		for (const slot of slots) {
			if (!applicable(slot, state.type)) continue;
			const files = state.files[slot.id] || [];
			if (files.length > (slot.multiple ? 8 : 1)) throw Error(slot.label + ': too many recordings.');
			indexes[slot.id] = [];
			for (const file of files) {
				if (file.size > 64 * 1024 * 1024) throw Error(file.name + ': exceeds 64 MiB.');
				total += file.size;
				if (total > 128 * 1024 * 1024) throw Error('The browser maker supports up to 128 MiB per pack.');
				const bytes = await wavBytes(file), asset = assets.length;
				const path = slot.folder + '/' + slot.id + '-' + (indexes[slot.id].length + 1) + '.wav';
				assets.push({ path });
				lengths.push(bytes);
				indexes[slot.id].push(asset);
				entries.push({ path: 'audio/' + path, blob: file });
			}
		}
		function get(id, required = false) {
			const asset = indexes[id]?.[0] ?? -1;
			if (required && asset < 0) throw Error('Choose ' + (slots.find(s => s.id === id)?.label || id) + '.');
			return asset;
		}
		const idle = get('idle', true), loops = [idle], up = [], down = [];
		for (let n = 1; n <= 8; n++) {
			loops.push(get('notch' + n) < 0 ? idle : get('notch' + n));
			up.push(get('up' + n));
			down.push(get('down' + n));
		}
		const sounds = [];
		for (const id of ['horn', 'dynamo', 'notch', 'bell']) {
			if (id === 'notch') { sounds.push({ id, entry: -1, states: [] }); continue; }
			const start = get(id + 'start'), body = get(id + 'body', id === 'horn' || id === 'bell');
			const end = get(id + 'end'), states = [];
			if (body < 0 && (start >= 0 || end >= 0)) throw Error(id + ': choose a Middle / Single recording.');
			if (body >= 0) {
				if (start >= 0) states.push({ asset: start, next: 1, released: -1 });
				const middle = states.length;
				states.push({ asset: body, next: middle, released: -1 });
				const ending = end >= 0 ? states.length : -1;
				if (end >= 0) states.push({ asset: end, next: -1, released: -1 });
				if (start >= 0) states[0].released = ending;
				states[middle].released = ending;
				if (!state.repeat[id]) states[middle].next = ending;
			}
			sounds.push({ id, entry: states.length ? 0 : -1, states });
		}
		const pack = {
			schema: 1,
			profile: 'esprail-rc',
			sampleRate: 22050,
			locomotiveType: state.type,
			assets,
			sounds,
			engine: {
				loops, up, down,
				loopBoundaries: loops.map(a => [lengths[a]]),
				startup: get('startup'), shutdown: get('shutdown')
			},
			brakes: { apply: get('apply'), release: get('release') },
			effects: []
		};
		if (state.type === 'steam') {
			get('low', true);
			pack.steam = {
				maxChuffsPerSecond: 12,
				bands: ['low', 'medium', 'high'].map(id => indexes[id]?.length ? indexes[id] : indexes.low)
			};
		}
		for (const [id, label, canLoop, steam] of effects) {
			if (steam && state.type !== 'steam') continue;
			const start = get(id + 'start'), body = get(id + 'body'), end = get(id + 'end');
			if (body < 0 && (start >= 0 || end >= 0)) throw Error(label + ': choose a Middle / Single recording.');
			if (body >= 0) pack.effects.push({ id, start, body, end, loop: canLoop && !!state.repeat[id] });
		}
		if (assets.length > 128) throw Error('The firmware supports at most 128 pack recordings.');
		const json = JSON.stringify(pack, null, '\t') + '\n';
		if (new TextEncoder().encode(json).length > 65536) throw Error('Manifest exceeds 64 KiB.');
		entries.unshift({ path: 'audio/manifest.json', blob: new Blob([json], { type: 'application/json' }) });
		entries.push({ path: 'audio/custom/', blob: new Blob([]) });
		entries.push({ path: 'READ-ME.txt', blob: new Blob(['Copy the audio folder to the microSD root. Preserve existing recordings in audio/custom/. Restart the locomotive after inserting the card.\n']) });
		return { pack, entries, total };
	}

	root.PackCore = { effects, sets, slots, inspect: wavBytes, build, applicable, previewOrder };
	if (typeof module !== 'undefined') module.exports = root.PackCore;
})(globalThis);
