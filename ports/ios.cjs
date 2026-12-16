const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, 'stage/ios/App');
const assets = path.join(root, 'App/Assets.xcassets');
const version = require('../web/package.json').version;
function patch(file, regex, replacement) {
  const full = path.join(root,file);
  const old = fs.readFileSync(full,'utf8');
  fs.writeFileSync(full,old.replace(regex,replacement));
}
fs.copyFileSync(path.join(__dirname,'../icons/android-1024.png'),path.join(assets,'AppIcon.appiconset/AppIcon-512@2x.png'));
for (const image of require(path.join(assets,'Splash.imageset/Contents.json')).images) {
  fs.copyFileSync(path.join(__dirname,'../icons/icon-192.png'),path.join(assets,'Splash.imageset',image.filename));
}
patch('App/Base.lproj/LaunchScreen.storyboard',/contentMode="scaleAspectFill"/g,'contentMode="center"');
patch('App.xcodeproj/project.pbxproj',/MARKETING_VERSION = [^;]+;/g,'MARKETING_VERSION = '+version+';');
if (!fs.existsSync(path.join(root,'App/public/index.html'))) throw Error('Missing player');
