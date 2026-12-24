(function (root) {
	'use strict';
	const LIMIT = 128 * 1024 * 1024;
	const encoder = new TextEncoder();
	const decoder = new TextDecoder('utf-8', { fatal: true });
	const table = Array.from({ length: 256 }, (_, n) => {
		for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
		return n >>> 0;
	});

	function crc32(bytes) {
		let n = 0xffffffff;
		for (const b of bytes) n = table[(n ^ b) & 255] ^ (n >>> 8);
		return (n ^ 0xffffffff) >>> 0;
	}

	function safePath(path) {
		return typeof path === 'string' && path.length > 0 && path.length < 240 &&
			!path.startsWith('/') && !/[\\:\x00-\x1f]/.test(path) &&
			!path.split('/').some(p => p === '..' || p === '.');
	}

	async function create(entries) {
		if (entries.length > 512) throw Error('Too many archive entries.');
		const chunks = [], directory = [], seen = new Set();
		let offset = 0, total = 0;
		for (const entry of entries) {
			if (!safePath(entry.path) || seen.has(entry.path)) throw Error('Invalid archive path.');
			seen.add(entry.path);
			const bytes = new Uint8Array(await entry.blob.arrayBuffer());
			total += bytes.length;
			if (total > LIMIT) throw Error('Archives are limited to 128 MiB in this browser maker.');
			const name = encoder.encode(entry.path), crc = crc32(bytes);
			const local = new Uint8Array(30), lv = new DataView(local.buffer);
			lv.setUint32(0, 0x04034b50, true);
			lv.setUint16(4, 20, true);
			lv.setUint16(6, 0x800, true);
			lv.setUint16(12, 33, true);
			lv.setUint32(14, crc, true);
			lv.setUint32(18, bytes.length, true);
			lv.setUint32(22, bytes.length, true);
			lv.setUint16(26, name.length, true);
			const central = new Uint8Array(46), cv = new DataView(central.buffer);
			cv.setUint32(0, 0x02014b50, true);
			cv.setUint16(4, 20, true);
			cv.setUint16(6, 20, true);
			cv.setUint16(8, 0x800, true);
			cv.setUint16(14, 33, true);
			cv.setUint32(16, crc, true);
			cv.setUint32(20, bytes.length, true);
			cv.setUint32(24, bytes.length, true);
			cv.setUint16(28, name.length, true);
			cv.setUint32(42, offset, true);
			chunks.push(local, name, bytes);
			directory.push(central, name);
			offset += 30 + name.length + bytes.length;
		}
		const end = new Uint8Array(22), ev = new DataView(end.buffer);
		ev.setUint32(0, 0x06054b50, true);
		ev.setUint16(8, entries.length, true);
		ev.setUint16(10, entries.length, true);
		ev.setUint32(12, directory.reduce((sum, b) => sum + b.length, 0), true);
		ev.setUint32(16, offset, true);
		return new Blob([...chunks, ...directory, end], { type: 'application/zip' });
	}

	async function open(blob) {
		if (blob.size > LIMIT + 1048576) throw Error('Project exceeds the browser size limit.');
		const buffer = await blob.arrayBuffer(), bytes = new Uint8Array(buffer);
		const v = new DataView(buffer), files = new Map();
		let end = -1;
		for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
			if (v.getUint32(p, true) === 0x06054b50 && p + 22 + v.getUint16(p + 20, true) === bytes.length) {
				end = p;
				break;
			}
		}
		if (end < 0) throw Error('Not a valid project ZIP.');
		const count = v.getUint16(end + 10, true), start = v.getUint32(end + 16, true);
		if (v.getUint16(end + 4, true) || v.getUint16(end + 6, true) ||
			v.getUint16(end + 8, true) !== count || count > 512 ||
			start + v.getUint32(end + 12, true) !== end) throw Error('Unsupported archive.');
		let pos = start, total = 0;
		for (let i = 0; i < count; i++) {
			if (pos + 46 > end || v.getUint32(pos, true) !== 0x02014b50) throw Error('Invalid directory.');
			const size = v.getUint32(pos + 24, true), n = v.getUint16(pos + 28, true);
			const extra = v.getUint16(pos + 30, true), comment = v.getUint16(pos + 32, true);
			const local = v.getUint32(pos + 42, true), flags = v.getUint16(pos + 8, true);
			if (pos + 46 + n + extra + comment > end || v.getUint16(pos + 10, true) !== 0 ||
				(flags & ~0x800) || size !== v.getUint32(pos + 20, true)) {
				throw Error('Open an unmodified project ZIP saved by this maker.');
			}
			const path = decoder.decode(bytes.subarray(pos + 46, pos + 46 + n));
			if (!safePath(path) || files.has(path) || local + 30 > start ||
				v.getUint32(local, true) !== 0x04034b50) throw Error('Invalid file entry.');
			const ln = v.getUint16(local + 26, true), lx = v.getUint16(local + 28, true);
			const first = local + 30 + ln + lx;
			if (first + size > start || decoder.decode(bytes.subarray(local + 30, local + 30 + ln)) !== path ||
				v.getUint16(local + 8, true) !== 0 || v.getUint32(local + 22, true) !== size) throw Error('Invalid file data.');
			total += size;
			if (total > LIMIT) throw Error('Project exceeds 128 MiB.');
			const data = bytes.subarray(first, first + size);
			if (crc32(data) !== v.getUint32(pos + 16, true)) throw Error('Damaged project recording: ' + path);
			files.set(path, new Blob([data]));
			pos += 46 + n + extra + comment;
		}
		if (pos !== end) throw Error('Invalid directory length.');
		return files;
	}

	root.PackArchive = { create, open, crc32, LIMIT };
	if (typeof module !== 'undefined') module.exports = root.PackArchive;
})(globalThis);
