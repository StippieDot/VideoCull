const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateStoreVersion } = require('./store-version');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const product = JSON.parse(fs.readFileSync(path.join(root, 'product.json'), 'utf8'));
const store = product.microsoftStore;
const appx = packageJson.build?.appx;

assert.ok(store, 'product.json must define microsoftStore metadata');
assert.ok(appx, 'package.json must define build.appx');
assert.equal(appx.identityName, store.identityName, 'AppX identity must match product metadata');
assert.equal(appx.publisher, store.publisher, 'AppX publisher must match product metadata');
assert.equal(appx.publisherDisplayName, store.publisherDisplayName, 'AppX publisher display name must match product metadata');
assert.equal(appx.displayName, product.displayName, 'AppX display name must match product identity');
assert.equal(appx.applicationId, 'VideoCull', 'AppX application ID must remain stable');
assert.deepEqual(appx.languages, ['en-US', 'ja-JP'], 'Store package must declare every language the app offers');
assert.deepEqual(
  appx.capabilities,
  ['runFullTrust', 'unvirtualizedResources'],
  'Store package must request runFullTrust and unvirtualizedResources',
);
assert.equal(
  appx.customManifestPath,
  'appx/AppxManifest.xml',
  'Store package must use the validated AppX manifest template',
);
assert.equal(appx.minVersion, '10.0.19045.0', 'Store package must require Windows 10 22H2 or newer');
assert.equal(appx.setBuildNumber, false, 'Store revision must remain zero');
assert.equal(appx.artifactName, 'VideoCull.Store.${version}.x64.${ext}', 'Store artifact name must identify x64 AppX');

const manifestTemplate = fs.readFileSync(
  path.join(root, 'build', appx.customManifestPath),
  'utf8',
);
assert.match(
  manifestTemplate,
  /<desktop6:FileSystemWriteVirtualization>disabled<\/desktop6:FileSystemWriteVirtualization>/,
  'Store manifest must disable filesystem write virtualization',
);
assert.doesNotMatch(
  manifestTemplate,
  /<desktop6:RegistryWriteVirtualization>/,
  'Store manifest must leave registry write virtualization enabled by default',
);

const strict = process.argv.includes('--strict');
const candidate = validateStoreVersion(packageJson.version, store.lastSubmittedVersion, { strict });
const expected = process.argv.includes('--expected')
  ? process.argv[process.argv.indexOf('--expected') + 1]
  : null;
if (expected) assert.equal(candidate, expected, 'Store tag/version does not match package.json');

function pngDimensions(filePath) {
  const data = fs.readFileSync(filePath);
  assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG', `${filePath} must be a PNG file`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

for (const [asset, width, height] of [
  ['StoreLogo.png', 50, 50],
  ['Square44x44Logo.png', 44, 44],
  ['Square150x150Logo.png', 150, 150],
  ['Wide310x150Logo.png', 310, 150],
]) {
  const assetPath = path.join(root, 'build', 'appx', asset);
  assert.ok(fs.existsSync(assetPath), `Missing AppX asset: ${asset}`);
  assert.deepEqual(pngDimensions(assetPath), { width, height }, `${asset} dimensions must be ${width}x${height}`);
}

for (const targetSize of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
  for (const altForm of ['unplated', 'lightunplated']) {
    const asset = `Square44x44Logo.targetsize-${targetSize}_altform-${altForm}.png`;
    const assetPath = path.join(root, 'build', 'appx', asset);
    assert.ok(fs.existsSync(assetPath), `Missing AppX target-size asset: ${asset}`);
    assert.deepEqual(
      pngDimensions(assetPath),
      { width: targetSize, height: targetSize },
      `${asset} dimensions must be ${targetSize}x${targetSize}`,
    );
  }
}

console.log(`Store configuration OK (${strict ? 'strict release' : 'configuration'} mode). Candidate version: ${candidate}; baseline: ${store.lastSubmittedVersion}.`);
