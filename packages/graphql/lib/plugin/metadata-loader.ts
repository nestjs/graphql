import { METADATA_FACTORY_NAME } from './plugin-constants.js';

export class MetadataLoader {
  private static readonly refreshHooks = new Array<() => void>();

  static addRefreshHook(hook: () => void) {
    // Hooks must run in registration (insertion) order so that nested mapped
    // type compositions (e.g. PartialType(OmitType(Foo))) refresh their inner
    // wrappers before the outer wrappers read fields from them.
    return MetadataLoader.refreshHooks.push(hook);
  }

  async load(metadata: Record<string, any>) {
    const pkgMetadata = metadata['@nestjs/graphql'];
    if (!pkgMetadata) {
      return;
    }
    const { models } = pkgMetadata;
    if (models) {
      await this.applyMetadata(models);
    }
    this.runHooks();
  }

  private runHooks() {
    MetadataLoader.refreshHooks.forEach((hook) => hook());
  }

  private async applyMetadata(
    meta: Array<[Promise<unknown>, Record<string, any>]>,
  ) {
    const loadPromises = meta.map(async ([fileImport, fileMeta]) => {
      const fileRef = (await fileImport) as Record<string, any>;
      Object.keys(fileMeta).map((key) => {
        const clsRef =
          fileRef[key] ??
          (fileRef.default?.name === key ? fileRef.default : undefined);
        if (!clsRef) {
          return;
        }
        clsRef[METADATA_FACTORY_NAME] = () => fileMeta[key];
      });
    });
    await Promise.all(loadPromises);
  }
}
