const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../web/package.json');
const version = require('./maintenance.cjs').newer(pkg.windowsVersion, pkg.version) ? pkg.windowsVersion : pkg.version;
process.env.PURO_WINDOWS_VERSION = version;
require('../web/build.js');
const packagePath = path.join(__dirname, 'package.json');
const metadata = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
if (metadata.version !== version) {
  metadata.version = version;
  fs.writeFileSync(packagePath, JSON.stringify(metadata, null, 2) + '\n');
}
fs.cpSync(path.join(__dirname, '../app'), path.join(__dirname, 'renderer'), { recursive: true });
console.log(`Windows renderer: ${version}`);
