const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, 'stage');
const version = require('../web/package.json').version;
fs.mkdirSync(dir, {recursive:true});
fs.cpSync(path.join(__dirname, '../app'), path.join(dir,'renderer'), {recursive:true});
function save(file, value) {
  fs.writeFileSync(path.join(dir,file), JSON.stringify(value,null,2)+'\n');
}
if (process.argv[2] === 'ios') {
  save('package.json', {name:'puro-cielo-ios',version,private:true,dependencies:{
    '@capacitor/core':'8.0.0','@capacitor/ios':'8.0.0','@capacitor/cli':'8.0.0'
  }});
  save('capacitor.config.json',{appId:'com.purocielo.player',appName:'Puro Cielo',webDir:'renderer'});
} else {
  const {name,author,description,devDependencies} = require('../windows/package.json');
  fs.copyFileSync(path.join(__dirname,'main.cjs'),path.join(dir,'main.cjs'));
  fs.copyFileSync(path.join(__dirname,'../icons/icon-512.png'),path.join(dir,'icon.png'));
  const lock = require('../windows/package-lock.json');
  lock.version = lock.packages[''].version = version;
  save('package-lock.json',lock);
  save('package.json',{name,version,private:true,author,description,devDependencies,main:'main.cjs',
    build:{appId:'com.purocielo.player',productName:'Puro Cielo',icon:'icon.png',
      files:['main.cjs','renderer/**/*','package.json'],mac:{target:'zip',identity:null},linux:{target:'AppImage',category:'AudioVideo'}}});
}
