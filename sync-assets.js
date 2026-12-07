const fs = require('fs');
const path = require('path');

const rootDir = __dirname;
const assetsTarget = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'www');
const resTarget = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');

// Create destination directories
if (!fs.existsSync(assetsTarget)) {
  fs.mkdirSync(assetsTarget, { recursive: true });
}

// Copy web files
const filesToCopy = ['index.html', 'style.css', 'cloud-sync.js', 'qr-offline.js', 'visual-guides.js', 'app.js', 'pro-coach.js', 'habits-tracker.js', 'room-fitness.js', 'ota-updater.js', 'ota-manifest.json', 'manifest.json', 'sw.js'];
filesToCopy.forEach(file => {
  const src = path.join(rootDir, file);
  const dest = path.join(assetsTarget, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`Copied: ${file} -> assets/www/`);
  }
});

// Copy icons directory to assets/www/icons/
const iconsSrcDir = path.join(rootDir, 'icons');
const iconsDestDir = path.join(assetsTarget, 'icons');
if (!fs.existsSync(iconsDestDir)) {
  fs.mkdirSync(iconsDestDir, { recursive: true });
}
if (fs.existsSync(iconsSrcDir)) {
  fs.readdirSync(iconsSrcDir).forEach(f => {
    fs.copyFileSync(path.join(iconsSrcDir, f), path.join(iconsDestDir, f));
    console.log(`Copied icon: ${f}`);
  });
}

// Copy images directory recursively to assets/www/images/
const imgSrcDir = path.join(rootDir, 'images');
const imgDestDir = path.join(assetsTarget, 'images');
function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  fs.readdirSync(src).forEach(entry => {
    const srcPath = path.join(src, entry);
    const destPath = path.join(dest, entry);
    if (fs.statSync(srcPath).isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
      console.log(`Copied image: ${path.relative(imgSrcDir, srcPath)}`);
    }
  });
}
copyDirRecursive(imgSrcDir, imgDestDir);

// Also sync Unpro & Pro Member Logos into root icons/, drawable/, and Android mipmaps
const unproLogoDir = path.join(imgSrcDir, 'unpro members logo');
const proLogoDir = path.join(imgSrcDir, 'pro members logo');
const unpro192 = path.join(unproLogoDir, 'android-chrome-192x192.png');
const unpro512 = path.join(unproLogoDir, 'android-chrome-512x512.png');
const pro192 = path.join(proLogoDir, 'android-chrome-192x192.png');
const pro512 = path.join(proLogoDir, 'android-chrome-512x512.png');

// Update PWA / web icons from Unpro Member Logo so even web/notification icons match
if (fs.existsSync(unpro192)) {
  fs.copyFileSync(unpro192, path.join(iconsSrcDir, 'icon-192.png'));
  fs.copyFileSync(unpro192, path.join(iconsDestDir, 'icon-192.png'));
}
if (fs.existsSync(unpro512)) {
  fs.copyFileSync(unpro512, path.join(iconsSrcDir, 'icon-512.png'));
  fs.copyFileSync(unpro512, path.join(iconsDestDir, 'icon-512.png'));
}

// Copy foreground bitmaps for Android Adaptive Icons (mipmap-anydpi-v26)
const drawableDir = path.join(resTarget, 'drawable');
if (!fs.existsSync(drawableDir)) {
  fs.mkdirSync(drawableDir, { recursive: true });
}
if (fs.existsSync(unpro512)) {
  fs.copyFileSync(unpro512, path.join(drawableDir, 'ic_launcher_unpro_bitmap.png'));
}
if (fs.existsSync(pro512)) {
  fs.copyFileSync(pro512, path.join(drawableDir, 'ic_launcher_pro_bitmap.png'));
}

const mipmapDirs = [
  'mipmap-mdpi',
  'mipmap-hdpi',
  'mipmap-xhdpi',
  'mipmap-xxhdpi',
  'mipmap-xxxhdpi'
];

mipmapDirs.forEach(dir => {
  const fullDir = path.join(resTarget, dir);
  if (!fs.existsSync(fullDir)) {
    fs.mkdirSync(fullDir, { recursive: true });
  }
  const use512 = (dir === 'mipmap-xxhdpi' || dir === 'mipmap-xxxhdpi');
  const unproCandidate = use512 ? unpro512 : unpro192;
  const fallbackCandidate = path.join(iconsSrcDir, use512 ? 'icon-512.png' : 'icon-192.png');
  const srcUnpro = fs.existsSync(unproCandidate) ? unproCandidate : fallbackCandidate;
  if (fs.existsSync(srcUnpro)) {
    fs.copyFileSync(srcUnpro, path.join(fullDir, 'ic_launcher.png'));
    fs.copyFileSync(srcUnpro, path.join(fullDir, 'ic_launcher_round.png'));
  }

  const proCandidate = use512 ? pro512 : pro192;
  if (fs.existsSync(proCandidate)) {
    fs.copyFileSync(proCandidate, path.join(fullDir, 'ic_launcher_pro.png'));
    fs.copyFileSync(proCandidate, path.join(fullDir, 'ic_launcher_pro_round.png'));
  }
});

console.log('✅ All Android assets & app icons synced successfully!');
