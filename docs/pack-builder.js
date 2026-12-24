const el = id => document.getElementById(id);

function updateType() {
    const steam = el('type').value === 'steam';

    el('diesel').hidden = steam;
    el('steam').hidden = !steam;

    el('low').required = steam;
    el('low').disabled = !steam;
    el('medium').disabled = !steam;
    el('high').disabled = !steam;

    el('lifecycle-title').textContent = steam
        ? 'Steam sound start / stop (optional)'
        : 'Diesel engine start / stop (optional)';
}

async function wavBytes(file) {
    if (file.size > 64 * 1024 * 1024) {
        throw new Error(`${file.name}: WAV exceeds 64 MiB.`);
    }

    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);

    function text(offset, length) {
        return String.fromCharCode(
            ...new Uint8Array(buffer, offset, length)
        );
    }

    if (
        buffer.byteLength < 12 ||
        text(0, 4) !== 'RIFF' ||
        text(8, 4) !== 'WAVE'
    ) {
        throw new Error(`${file.name}: not a WAV file.`);
    }

    const end = view.getUint32(4, true) + 8;

    if (end < 12 || end > buffer.byteLength) {
        throw new Error(`${file.name}: truncated WAV.`);
    }

    let formatFound = false;
    let dataBytes = 0;

    for (let position = 12; position < end;) {
        if (position + 8 > end) {
            throw new Error(`${file.name}: truncated chunk header.`);
        }

        const id = text(position, 4);
        const size = view.getUint32(position + 4, true);
        const start = position + 8;
        const next = start + size + (size & 1);

        if (next > end) {
            throw new Error(`${file.name}: truncated WAV chunk.`);
        }

        if (id === 'fmt ') {
            if (
                formatFound ||
                size < 16 ||
                view.getUint16(start, true) !== 1 ||
                view.getUint16(start + 2, true) !== 1 ||
                view.getUint32(start + 4, true) !== 22050 ||
                view.getUint32(start + 8, true) !== 44100 ||
                view.getUint16(start + 12, true) !== 2 ||
                view.getUint16(start + 14, true) !== 16
            ) {
                throw new Error(
                    `${file.name}: export as WAV, 16-bit PCM, mono, 22,050 Hz.`
                );
            }

            formatFound = true;
        }

        if (id === 'data') {
            if (dataBytes || !size || (size & 1)) {
                throw new Error(`${file.name}: invalid WAV audio data.`);
            }

            dataBytes = size;
        }

        position = next;
    }

    if (!formatFound || !dataBytes) {
        throw new Error(`${file.name}: missing WAV format or audio data.`);
    }

    return dataBytes;
}

async function makePack(getFile, type, repeats) {
    if (type !== 'diesel' && type !== 'steam') {
        throw new Error('Choose Diesel or Steam.');
    }

    const assets = [];
    const lengths = [];
    const files = [];
    const filenames = new Map();

    const labels = {
        idle: 'an idle or steam background recording',
        low: 'a low-speed chuff recording',
        hornbody: 'a Horn/Whistle middle or single recording',
        bellbody: 'a Bell middle or single recording'
    };

    async function add(key, required = false) {
        const file = getFile(key);

        if (!file) {
            if (required) {
                throw new Error(`Choose ${labels[key] || key}.`);
            }

            return -1;
        }

        if (
            !file.name.endsWith('.wav') ||
            !/^[A-Za-z0-9 _().-]+$/.test(file.name) ||
            file.name.includes('..') ||
            file.name.length >= 160
        ) {
            throw new Error(
                `${file.name}: use a simple filename ending in lowercase .wav.`
            );
        }

        const filenameKey = file.name.toLowerCase();
        const existing = filenames.get(filenameKey);

        if (existing) {
            if (existing.file === file) {
                return existing.index;
            }

            const original = new Uint8Array(
                await existing.file.arrayBuffer()
            );

            const selected = new Uint8Array(
                await file.arrayBuffer()
            );

            const identical =
                original.length === selected.length &&
                original.every((value, index) => value === selected[index]);

            if (identical) {
                return existing.index;
            }

            throw new Error(
                `${file.name}: different recordings share this filename. ` +
                'Rename them so each recording has a unique filename.'
            );
        }

        const bytes = await wavBytes(file);
        const index = assets.length;

        assets.push({ path: file.name });
        lengths.push(bytes);
        files.push(file.name);

        filenames.set(filenameKey, {
            file,
            index
        });

        return index;
    }

    const idle = await add('idle', true);
    const loops = [idle];

    for (let notch = 1; notch <= 8; notch++) {
        const asset = type === 'diesel'
            ? await add(`notch${notch}`)
            : -1;

        loops.push(asset < 0 ? idle : asset);
    }

    const sounds = [];

    for (const id of ['horn', 'dynamo', 'notch', 'bell']) {
        if (id === 'notch') {
            sounds.push({
                id,
                entry: -1,
                states: []
            });

            continue;
        }

        const required = id === 'horn' || id === 'bell';

        const start = await add(`${id}start`);
        const body = await add(`${id}body`, required);
        const end = await add(`${id}end`);

        if (body < 0 && (start >= 0 || end >= 0)) {
            throw new Error(
                `${id}: choose a middle or single recording.`
            );
        }

        if (body < 0) {
            sounds.push({
                id,
                entry: -1,
                states: []
            });

            continue;
        }

        const states = [];

        if (start >= 0) {
            states.push({
                asset: start,
                next: 1,
                released: -1
            });
        }

        const middleState = states.length;

        states.push({
            asset: body,
            next: repeats(id) ? middleState : -1,
            released: -1
        });

        const endState = end >= 0 ? states.length : -1;

        if (end >= 0) {
            states.push({
                asset: end,
                next: -1,
                released: -1
            });
        }

        if (start >= 0) {
            states[0].released = endState;
        }

        states[middleState].released = endState;

        if (!repeats(id)) {
            states[middleState].next = endState;
        }

        sounds.push({
            id,
            entry: 0,
            states
        });
    }

    const startup = await add('startup');
    const shutdown = await add('shutdown');
    const apply = await add('apply');
    const release = await add('release');

    const pack = {
        schema: 1,
        profile: 'esprail-rc',
        sampleRate: 22050,
        locomotiveType: type,
        assets,
        sounds,
        engine: {
            loops,
            up: Array(8).fill(-1),
            down: Array(8).fill(-1),
            loopBoundaries: loops.map(asset => [lengths[asset]]),
            startup,
            shutdown
        },
        brakes: {
            apply,
            release
        }
    };

    if (type === 'steam') {
        const low = await add('low', true);
        const medium = await add('medium');
        const high = await add('high');

        pack.steam = {
            maxChuffsPerSecond: 12,
            bands: [
                [low],
                [medium < 0 ? low : medium],
                [high < 0 ? low : high]
            ]
        };
    }

    if (assets.length > 128) {
        throw new Error('The pack exceeds the 128-recording limit.');
    }

    const totalBytes = lengths.reduce((sum, bytes) => sum + bytes, 0);

    if (totalBytes > 512 * 1024 * 1024) {
        throw new Error('The pack exceeds the 512 MiB audio limit.');
    }

    return {
        pack,
        files
    };
}

async function downloadManifest(event) {
    event.preventDefault();

    const button = event.submitter ||
        el('builder').querySelector('button[type="submit"]');

    button.disabled = true;
    el('result').textContent = 'Checking recordings…';

    try {
        const { pack, files } = await makePack(
            id => el(id).files[0],
            el('type').value,
            id => el(`${id}Repeat`).checked
        );

        const json = JSON.stringify(pack, null, 2) + '\n';

        if (new TextEncoder().encode(json).length > 65536) {
            throw new Error('The manifest exceeds the 64 KiB limit.');
        }

        const blob = new Blob([json], {
            type: 'application/json'
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        link.href = url;
        link.download = 'manifest.json';

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 30000);

        el('result').textContent =
            'Manifest created. Copy manifest.json and these recordings ' +
            'into /audio on the microSD card: ' +
            files.join(', ');
    } catch (error) {
        el('result').textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

el('type').addEventListener('change', updateType);
el('builder').addEventListener('submit', downloadManifest);

updateType();