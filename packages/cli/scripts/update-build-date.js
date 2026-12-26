const fs = require('fs');
const path = require('path');

const { copyDirRecursive } = require('./template-copy');

const packagePath = path.join(__dirname, '../package.json');
const distPath = path.join(__dirname, '../dist');
const buildPath = path.join(distPath, 'build.json');

if (!fs.existsSync(distPath)) {
    fs.mkdirSync(distPath, { recursive: true });
}

const today = new Date().toISOString();
const buildInfo = {
    buildDate: today,
};

fs.writeFileSync(buildPath, JSON.stringify(buildInfo, null, 4) + '\n', 'utf8');
console.log(`Updated buildDate to ${today} in ${buildPath}`);

const expScriptSource = path.join(__dirname, 'experimental-package-scripts.js');
const scriptsDistDir = path.join(distPath, 'scripts');
if (!fs.existsSync(scriptsDistDir)) {
    fs.mkdirSync(scriptsDistDir, { recursive: true });
}
const expScriptDest = path.join(
    scriptsDistDir,
    'experimental-package-scripts.js',
);
if (fs.existsSync(expScriptSource)) {
    fs.copyFileSync(expScriptSource, expScriptDest);
    console.log(`Copied experimental-package-scripts.js to ${expScriptDest}`);
}

function removeJsFromLib(dir) {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            removeJsFromLib(fullPath);
        } else if (entry.name.endsWith('.js')) {
            fs.unlinkSync(fullPath);
        }
    }
}
removeJsFromLib(path.join(distPath, 'lib'));
console.log('Removed tsc intermediate .js files from dist/lib/');
const templateLegacyCandidates = [
    path.join(__dirname, '../../../.template-legacy'),
    path.join(__dirname, '../../.template-legacy'),
];
const templateLegacySource = templateLegacyCandidates.find(
    (candidate) =>
        fs.existsSync(candidate) &&
        fs.existsSync(path.join(candidate, '.template-project')),
);
const templateLegacyDest = path.join(distPath, '.template-legacy');

if (templateLegacySource) {
    copyDirRecursive(templateLegacySource, templateLegacyDest, [
        '.git',
        '.github',
    ]);
    console.log(
        `Copied .template-legacy from ${templateLegacySource} to ${templateLegacyDest}`,
    );
    const version = JSON.parse(fs.readFileSync(packagePath, 'utf8')).version;
    if (typeof version !== 'string') {
        throw new Error(
            'Cannot stamp legacy templates: packages/cli/package.json has no version',
        );
    }
    const stampPath = path.join(templateLegacyDest, '.pzstudio-templates.json');
    fs.writeFileSync(
        stampPath,
        JSON.stringify({ version, buildDate: today }, null, 4) + '\n',
        'utf8',
    );
    console.log(
        `Stamped legacy templates (${version}, ${today}) in ${stampPath}`,
    );
} else {
    throw new Error(
        'No populated .template-legacy found (submodules not checked out?) — ' +
            'refusing to build: the artifact would not be able to bootstrap ' +
            'templates offline. Initialize the submodule first: ' +
            'git submodule update --init --depth 1',
    );
}
