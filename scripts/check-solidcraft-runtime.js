#!/usr/bin/env node
'use strict';
// Static preflight only. Never execute, unpack or publish candidate code.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const runtime = path.resolve(__dirname, '../apps/solidcraft/runtime');
const upstream = '9c2a8c1eb42c49932fe9fa2313230494e6b29f265a5b2d32e5f5fa811887b74e';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function read(root, name, limit = 4 * 1024 * 1024) {
    assert(typeof name === 'string' && !/[\\:\x00-\x1f]/.test(name), 'Invalid asset path');
    let file = root;
    for (const part of name.split('/')) {
        assert(part && !/[. ]$/.test(part), 'Invalid asset path');
        file = path.join(file, part);
        assert(!fs.lstatSync(file).isSymbolicLink(), 'Linked asset rejected');
    }
    const stat = fs.statSync(file);
    assert(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid file or size: ' + name);
    return fs.readFileSync(file);
}

function assets(root) {
    const build = JSON.parse(read(root, 'build.json'));
    assert(typeof build.version === 'string' && build.version && Array.isArray(build.files), 'Invalid build.json');
    const names = new Set();
    let total = 0;
    for (const {file, size, sha256} of build.files) {
        assert(Number.isSafeInteger(size) && size > 0 && (total += size) <= 1024 ** 3, 'Invalid size or candidate exceeds 1 GiB');
        assert(!names.has(file), 'Duplicate manifest asset');
        const bytes = read(root, file, size);
        assert(bytes.length === size && hash(bytes) === sha256, 'Size or SHA-256 mismatch: ' + file);
        if (file.endsWith('.wasm')) assert.equal(bytes.subarray(0, 8).toString('hex'), '0061736d01000000', 'Invalid WASM header');
        names.add(file);
    }
    for (const file of ['index.html', 'compute-worker.js']) assert(names.has(file), 'Missing manifest entry: ' + file);
    assert([...names].some(n => n.endsWith('.wasm')), 'No WASM asset');
    assert([...names].some(n => n.endsWith('.js') && n !== 'compute-worker.js'), 'No JavaScript loader');
    return names.size;
}

function host(root) {
    read(root, 'index.php');
    const html = read(root, 'host.html').toString();
    const bridge = read(root, 'host-bridge.js').toString();
    assert(/<script\b[^>]*\bsrc=["'](?:\.\/)?host-bridge\.js(?:\?[^"']*)?["']/i.test(html), 'Missing host bridge script');
    for (const marker of ['.solidcraft', 'craft:flush', 'craft:saved', 'craft:file-result', 'ready', 'result']) {
        assert(bridge.includes(marker), 'Missing bridge marker: ' + marker);
    }
}

function fixtures() {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'solidcraft-check-'));
    try {
        const put = (file, data) => fs.writeFileSync(path.join(dir, file), data);
        const files = ['index.html', 'compute-worker.js', 'loader.js', 'model.wasm'].map(file => {
            const bytes = file.endsWith('.wasm') ? Buffer.from('0061736d01000000','hex') : Buffer.from(file);
            put(file, bytes);
            return {file, size: bytes.length, sha256: hash(bytes)};
        });
        const manifest = () => put('build.json', JSON.stringify({version:'fixture', files}));
        manifest();
        assert.equal(assets(dir), 4);
        assert.throws(() => host(dir), /index.php/);
        put('index.php', 'fixture');
        put('host.html', '<script src="./host-bridge.js"></script>');
        put('host-bridge.js', 'ready');
        assert.throws(() => host(dir), /solidcraft/);
        put('host-bridge.js', '.solidcraft craft:flush craft:saved craft:file-result ready result');
        host(dir);
        put('loader.js', 'loader.jx');
        assert.throws(() => assets(dir), /mismatch/);
        files[0].file = '../outside';
        manifest();
        assert.throws(() => assets(dir), /Invalid asset path/);
        console.log('PASS: synthetic build, missing host, incomplete bridge, corrupt loader and path traversal.');
    } finally { fs.rmSync(dir, {recursive:true, force:true}); }
}

const [candidate, stagedHost, archive] = process.argv.slice(2);
if (candidate === '--self-test') fixtures();
else {
    function check(label, task) {
        try { console.log(label, task() || 'static markers present'); }
        catch (error) { console.error(label, error.message); process.exitCode = 1; }
    }
    if (archive) check('Archive', () => {
        const file = path.resolve(archive);
        const bytes = read(path.dirname(file), path.basename(file), 132058448);
        assert.equal(hash(bytes), upstream, 'Unexpected v0.78.0 archive SHA-256');
        return 'matches published v0.78.0 SHA-256';
    });
    else console.log('Archive provenance unchecked.');
    check('Upstream', () => assets(path.resolve(candidate || runtime)) + ' manifest files verified');
    check('Host', () => host(path.resolve(stagedHost || runtime)));
    console.log('Static checks only. Native launch, save, transfer and reopen remain required.');
}
