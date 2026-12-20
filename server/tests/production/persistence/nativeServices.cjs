const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const server = path.resolve(__dirname, '../../..');
const fromServer = createRequire(path.join(server, 'package.json'));
function native(file, imports) {
  const filename = path.join(server, 'src', file);
  const compiled = fromServer('typescript-legacy').transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: fromServer('typescript-legacy').ModuleKind.CommonJS, target: fromServer('typescript-legacy').ScriptTarget.ES2022 }, fileName: filename,
  }).outputText;
  const exports = {};
  vm.runInThisContext(`(function(require,exports){${compiled}\n})`, { filename })(id => {
    if (!Object.hasOwn(imports, id)) throw new Error(`Unexpected production import: ${id}`);
    return imports[id];
  }, exports);
  return exports;
}
function timeline() {
  const repo = native('modules/timeline/timeline.repository.ts', { '../../db/prisma': { prisma: {} } });
  const services = native('modules/timeline/timeline.service.ts', { './timeline.repository': repo });
  return tx => { const repository = new repo.PrismaTimelineRepository(tx); return { repository, service: new services.StoryTimelineService(repository) }; };
}
function resources() {
  const shared = fromServer('./dist/services/novel/characterResource/characterResourceShared');
  const ledger = native('services/novel/characterResource/CharacterResourceLedgerService.ts', {
    '../../../db/prisma': { prisma: {} }, '../runtime/artifactSync/contracts': {}, './characterResourceShared': shared,
  });
  const canonical = native('services/novel/state/CanonicalStateService.ts', {
    '@ai-novel/shared/characters': fromServer('@ai-novel/shared/characters'),
    '@ai-novel/shared/types/bookContractRedLines': fromServer('@ai-novel/shared/types/bookContractRedLines'),
    './chapterRedLines': fromServer('./dist/services/novel/state/chapterRedLines'),
    '../../../db/prisma': { prisma: {} }, '../characterResource/CharacterResourceLedgerService': ledger,
    '../characters/forwardAdjustments/chapterFields': fromServer('./dist/services/novel/characters/forwardAdjustments/chapterFields'),
  });
  const versions = native('services/novel/state/StateVersionLog.ts', { '../../../db/prisma': { prisma: {} } });
  return { canonical: new canonical.CanonicalStateService(), versions: new versions.StateVersionLog() };
}
module.exports = { timeline, resources };
