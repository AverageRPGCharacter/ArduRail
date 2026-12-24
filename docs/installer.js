const info = document.getElementById('firmware-version');

try {
	const response = await fetch('firmware/manifest.json', { cache: 'no-store' });
	if (!response.ok) throw new Error('Firmware is unavailable.');
	const manifest = await response.json();
	info.textContent = 'Firmware ' + manifest.version;
} catch {
	info.textContent = 'Firmware is not published yet. Ask the maintainer to publish a release with ArduRail-Firmware.zip.';
	document.querySelector('esp-web-install-button').remove();
}

try {
	await import('https://unpkg.com/esp-web-tools@10.1.1/dist/web/install-button.js?module');
} catch {
	document.getElementById('load-status').textContent = 'The USB installer could not load. Check your connection and reload.';
}
